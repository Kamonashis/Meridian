import { OptionContract } from './types';
import { blackScholesGreeks, RNDResult, timeToExpiryYears } from './options';
import { fitGPD } from './evt';
import { mean, normalPdf, stdDev } from './stats';

export interface StrategyLeg {
  id: string;
  type: 'call' | 'put';
  side: 'long' | 'short';
  strike: number;
  expiration: string;
  quantity: number;
  entryPrice: number;
  iv: number;
}

export interface StrategyScenario {
  spotShockPct: number; // -30 to +30
  ivShiftVolPts: number; // -20 to +20 (in percentage points)
  skewTiltVolPts: number; // -15 to +15 (put vs call tilt per 10% moneyness)
  daysForward: number;
}

export interface AggregateGreeks {
  netPremium: number; // positive = credit, negative = debit (per share * 100)
  delta: number; // share-equiv
  dollarGamma: number; // $ per 1% move
  vega: number; // $ per 1 vol pt
  theta: number; // $ per calendar day
  vanna: number; // $ delta change per 1 vol pt
  charm: number; // share delta change per day
  vomma: number; // vega change per 1 vol pt
}

export interface StrategyPayoffBundle {
  spotGrid: number[];
  expiryPnL: number[];
  theoPnL: number[];
  rndDensity: number[];
  evtDensity: number[];
  maxProfit: number;
  maxLoss: number;
  breakevens: number[];
  rnProbProfit: number;
  greeks: AggregateGreeks;
}

function legIVWithScenario(leg: StrategyLeg, spot: number, scen: StrategyScenario): number {
  const moneyness = (leg.strike - spot) / Math.max(spot, 1); // negative for OTM puts
  // Positive skew tilt raises OTM put IV and lowers OTM call IV
  const skewAdj = (-moneyness * 10) * (scen.skewTiltVolPts / 100);
  return Math.max(0.03, Math.min(3.5, leg.iv + scen.ivShiftVolPts / 100 + skewAdj));
}

export function evaluateStrategy(
  legs: StrategyLeg[],
  baseSpot: number,
  r: number,
  q: number,
  scen: StrategyScenario,
  rnd: RNDResult | null,
  histDailyReturns: number[],
): StrategyPayoffBundle {
  const shockedSpot = baseSpot * (1 + scen.spotShockPct / 100);
  const M = 101;
  const minS = baseSpot * 0.7;
  const maxS = baseSpot * 1.3;
  const dS = (maxS - minS) / (M - 1);
  const spotGrid = Array.from({ length: M }, (_, i) => minS + i * dS);

  const expiryPnL = new Array<number>(M).fill(0);
  const theoPnL = new Array<number>(M).fill(0);

  let netPremium = 0;
  let aggDelta = 0;
  let aggGamma = 0;
  let aggVega = 0;
  let aggTheta = 0;
  let aggVanna = 0;
  let aggCharm = 0;
  let aggVomma = 0;

  let minHorizonDays = 30;
  for (const leg of legs) {
    const sign = leg.side === 'long' ? 1 : -1;
    const mult = sign * leg.quantity * 100;
    const tFull = timeToExpiryYears(leg.expiration);
    const legDays = tFull * 365;
    if (legDays < minHorizonDays) minHorizonDays = legDays;
    const tRem = Math.max(1 / 3650, (legDays - scen.daysForward) / 365);
    const adjIV = legIVWithScenario(leg, shockedSpot, scen);

    // Entry cashflow: short receives +, long pays -
    netPremium += -mult * leg.entryPrice;

    const g = blackScholesGreeks(leg.type, shockedSpot, leg.strike, tRem, r, adjIV, q);
    aggDelta += mult * g.delta;
    aggGamma += mult * g.gamma * shockedSpot * shockedSpot * 0.01;
    aggVega += mult * g.vega * 0.01;
    aggTheta += mult * (g.theta / 365);
    aggVanna += mult * g.vanna;
    aggCharm += mult * g.charm;
    aggVomma += mult * g.vomma * 0.0001;

    for (let i = 0; i < M; i++) {
      const s = spotGrid[i];
      const intrinsic = leg.type === 'call' ? Math.max(0, s - leg.strike) : Math.max(0, leg.strike - s);
      expiryPnL[i] += mult * (intrinsic - leg.entryPrice);

      const theoPrice = blackScholesGreeks(leg.type, s, leg.strike, tRem, r, adjIV, q).price;
      theoPnL[i] += mult * (theoPrice - leg.entryPrice);
    }
  }

  // Max profit/loss & breakevens
  let maxProfit = -Infinity;
  let maxLoss = Infinity;
  const breakevens: number[] = [];
  for (let i = 0; i < M; i++) {
    if (expiryPnL[i] > maxProfit) maxProfit = expiryPnL[i];
    if (expiryPnL[i] < maxLoss) maxLoss = expiryPnL[i];
    if (i > 0) {
      const p0 = expiryPnL[i - 1];
      const p1 = expiryPnL[i];
      if ((p0 < 0 && p1 >= 0) || (p0 > 0 && p1 <= 0)) {
        const w = Math.abs(p0) / Math.max(Math.abs(p0) + Math.abs(p1), 1e-6);
        breakevens.push(spotGrid[i - 1] + w * dS);
      }
    }
  }
  if (!Number.isFinite(maxProfit)) maxProfit = 0;
  if (!Number.isFinite(maxLoss)) maxLoss = 0;

  // Interpolate Risk-Neutral Density onto spotGrid
  const rndDensity = spotGrid.map((s) => {
    if (!rnd || rnd.strikes.length < 3) {
      const sig = 0.25 * Math.sqrt(Math.max(1, minHorizonDays) / 365);
      const z = (Math.log(s / baseSpot)) / sig;
      return normalPdf(z) / (s * sig);
    }
    if (s <= rnd.strikes[0] || s >= rnd.strikes[rnd.strikes.length - 1]) return 0;
    let idx = 0;
    while (idx < rnd.strikes.length - 2 && s > rnd.strikes[idx + 1]) idx++;
    const w = (s - rnd.strikes[idx]) / Math.max(1e-6, rnd.strikes[idx + 1] - rnd.strikes[idx]);
    return Math.max(0, rnd.density[idx] * (1 - w) + rnd.density[idx + 1] * w);
  });

  // Normalize RND and compute Risk-Neutral Probability of Profit
  let rndArea = 0;
  let probProfit = 0;
  for (let i = 1; i < M; i++) {
    const seg = 0.5 * (rndDensity[i - 1] + rndDensity[i]) * dS;
    rndArea += seg;
    if (expiryPnL[i] > 0) probProfit += seg;
  }
  const rnProbProfit = rndArea > 1e-6 ? Math.max(0, Math.min(1, probProfit / rndArea)) : 0.5;
  const rndNorm = rndArea > 1e-6 ? rndDensity.map((d) => d / rndArea) : rndDensity;

  // Empirical EVT-GPD horizon-scaled density
  const cleanRets = histDailyReturns.filter(Number.isFinite);
  const dailyMu = cleanRets.length > 5 ? mean(cleanRets) : 0;
  const dailySig = cleanRets.length > 5 ? stdDev(cleanRets) : 0.015;
  const hDays = Math.max(1, minHorizonDays);
  const sqrtH = Math.sqrt(hDays);
  const gpd = fitGPD(cleanRets.map((x) => -x), 0.93);
  const tailXi = Math.max(0.01, Math.min(0.45, gpd.xi));

  const evtRaw = spotGrid.map((s) => {
    const logR = Math.log(s / baseSpot);
    const z = (logR - dailyMu * hDays) / Math.max(1e-5, dailySig * sqrtH);
    // Student-t-like heavy tail proxy parameterized by GPD shape ξ (nu ≈ 1/ξ clamped to [3, 30])
    const nu = Math.max(3, Math.min(30, 1 / tailXi));
    const leftExtra = z < -1.5 ? 1 + 0.18 * Math.abs(z + 1.5) : 1;
    return (Math.pow(1 + (z * z) / nu, -(nu + 1) / 2) * leftExtra) / Math.max(1e-3, s);
  });
  let evtArea = 0;
  for (let i = 1; i < M; i++) evtArea += 0.5 * (evtRaw[i - 1] + evtRaw[i]) * dS;
  const evtDensity = evtArea > 1e-6 ? evtRaw.map((d) => d / evtArea) : evtRaw;

  return {
    spotGrid,
    expiryPnL,
    theoPnL,
    rndDensity: rndNorm,
    evtDensity,
    maxProfit,
    maxLoss,
    breakevens,
    rnProbProfit,
    greeks: {
      netPremium,
      delta: aggDelta,
      dollarGamma: aggGamma,
      vega: aggVega,
      theta: aggTheta,
      vanna: aggVanna,
      charm: aggCharm,
      vomma: aggVomma,
    },
  };
}

export type RiskHeatmapMetric = 'pnl' | 'delta' | 'gamma' | 'vanna';

export function buildRiskSurfaceHeatmap(
  legs: StrategyLeg[],
  baseSpot: number,
  r: number,
  q: number,
  daysForward: number,
  metric: RiskHeatmapMetric,
): { spots: number[]; ivShifts: number[]; data: [number, number, number][] } {
  const spots: number[] = [];
  const ivShifts = [-15, -10, -5, 0, 5, 10, 15];
  for (let pct = -20; pct <= 20; pct += 4) {
    spots.push(Number((baseSpot * (1 + pct / 100)).toFixed(1)));
  }

  const data: [number, number, number][] = [];
  ivShifts.forEach((ivShift, yIdx) => {
    spots.forEach((s, xIdx) => {
      let val = 0;
      for (const leg of legs) {
        const sign = leg.side === 'long' ? 1 : -1;
        const mult = sign * leg.quantity * 100;
        const tRem = Math.max(1 / 3650, timeToExpiryYears(leg.expiration) - daysForward / 365);
        const iv = Math.max(0.03, Math.min(3.5, leg.iv + ivShift / 100));
        const g = blackScholesGreeks(leg.type, s, leg.strike, tRem, r, iv, q);
        if (metric === 'pnl') val += mult * (g.price - leg.entryPrice);
        else if (metric === 'delta') val += mult * g.delta;
        else if (metric === 'gamma') val += mult * g.gamma * s * s * 0.01;
        else val += mult * g.vanna;
      }
      data.push([xIdx, yIdx, Number(val.toFixed(1))]);
    });
  });

  return { spots, ivShifts, data };
}

function findByDelta(
  contracts: OptionContract[],
  type: 'call' | 'put',
  targetAbsDelta: number,
  spot: number,
  T: number,
  r: number,
  q: number,
): OptionContract | null {
  let best: OptionContract | null = null;
  let bestDiff = Infinity;
  for (const c of contracts) {
    if (c.impliedVolatility <= 0.02 || c.strike <= 0) continue;
    const d = Math.abs(blackScholesGreeks(type, spot, c.strike, T, r, c.impliedVolatility, q).delta);
    const diff = Math.abs(d - targetAbsDelta);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return best;
}

export type PresetKey =
  | 'risk_reversal'
  | 'jade_lizard'
  | 'iron_condor'
  | 'strangle'
  | 'calendar'
  | 'vertical_debit';

export function buildPresetLegs(
  preset: PresetKey,
  calls: OptionContract[],
  puts: OptionContract[],
  expiration: string,
  farExpiration: string,
  spot: number,
  r: number,
  q: number,
): StrategyLeg[] {
  const T = timeToExpiryYears(expiration);
  const mk = (c: OptionContract, type: 'call' | 'put', side: 'long' | 'short', idx: number, exp = expiration): StrategyLeg => ({
    id: `${preset}-${idx}-${c.strike}`,
    type,
    side,
    strike: c.strike,
    expiration: exp,
    quantity: 1,
    entryPrice: Math.max(0.05, c.mid || c.lastPrice || blackScholesGreeks(type, spot, c.strike, T, r, c.impliedVolatility || 0.25, q).price),
    iv: Math.max(0.05, c.impliedVolatility || 0.25),
  });

  const sortedCalls = [...calls].filter((c) => c.strike > 0).sort((a, b) => a.strike - b.strike);
  const sortedPuts = [...puts].filter((c) => c.strike > 0).sort((a, b) => a.strike - b.strike);

  const pickNeighbor = (arr: OptionContract[], base: OptionContract, step: number): OptionContract => {
    const idx = arr.findIndex((c) => c.strike === base.strike);
    if (idx === -1) return base;
    const target = Math.max(0, Math.min(arr.length - 1, idx + step));
    return arr[target];
  };

  let c25 = findByDelta(sortedCalls, 'call', 0.25, spot, T, r, q);
  let p25 = findByDelta(sortedPuts, 'put', 0.25, spot, T, r, q);
  let c15 = findByDelta(sortedCalls, 'call', 0.15, spot, T, r, q);
  let p15 = findByDelta(sortedPuts, 'put', 0.15, spot, T, r, q);
  let c30 = findByDelta(sortedCalls, 'call', 0.30, spot, T, r, q);
  const c50 = findByDelta(sortedCalls, 'call', 0.50, spot, T, r, q);

  // Guard against ultra-short DTE chains where two delta targets collapse onto the same strike
  if (p25 && p15 && p15.strike >= p25.strike) {
    p15 = pickNeighbor(sortedPuts, p25, -2);
  }
  if (c25 && c15 && c15.strike <= c25.strike) {
    c15 = pickNeighbor(sortedCalls, c25, 2);
  }
  if (c30 && c15 && c15.strike <= c30.strike) {
    c15 = pickNeighbor(sortedCalls, c30, 2);
  }
  if (c50 && c25 && c25.strike <= c50.strike) {
    c25 = pickNeighbor(sortedCalls, c50, 2);
  }
  if (p25 && c25 && c25.strike <= p25.strike) {
    c25 = pickNeighbor(sortedCalls, p25, 2);
  }

  if (preset === 'risk_reversal' && c25 && p25) {
    return [mk(c25, 'call', 'long', 1), mk(p25, 'put', 'short', 2)];
  }
  if (preset === 'jade_lizard' && p25 && c30 && c15) {
    return [mk(p25, 'put', 'short', 1), mk(c30, 'call', 'short', 2), mk(c15, 'call', 'long', 3)];
  }
  if (preset === 'iron_condor' && p25 && p15 && c25 && c15) {
    return [
      mk(p15, 'put', 'long', 1),
      mk(p25, 'put', 'short', 2),
      mk(c25, 'call', 'short', 3),
      mk(c15, 'call', 'long', 4),
    ];
  }
  if (preset === 'strangle' && p25 && c25) {
    return [mk(p25, 'put', 'short', 1), mk(c25, 'call', 'short', 2)];
  }
  if (preset === 'calendar' && c50) {
    return [
      mk(c50, 'call', 'short', 1, expiration),
      mk(c50, 'call', 'long', 2, farExpiration || expiration),
    ];
  }
  if (preset === 'vertical_debit' && c50 && c25) {
    return [mk(c50, 'call', 'long', 1), mk(c25, 'call', 'short', 2)];
  }
  return c50 ? [mk(c50, 'call', 'long', 1)] : [];
}
