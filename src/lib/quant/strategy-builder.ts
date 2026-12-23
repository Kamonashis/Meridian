import type { OptionContract } from './types';
import { blackScholesGreeks, timeToExpiryYears } from './options';
import { normalCdf } from './stats';

export type StrategyPresetId =
  | 'long_call'
  | 'long_put'
  | 'straddle'
  | 'strangle'
  | 'bull_call_spread'
  | 'bear_put_spread'
  | 'iron_condor'
  | 'butterfly';

export interface StrategyLeg {
  id: string;
  type: 'call' | 'put';
  side: 'buy' | 'sell';
  qty: number; // contracts (100 shares each)
  strike: number;
  expiration: string;
  premium: number; // per-share entry price
  iv: number; // decimal volatility (e.g. 0.28)
}

export interface StrategyScenario {
  daysPassed: number; // 0 = today (T+0)
  ivShockPts: number; // e.g. -5 = -5 vol pts (-0.05)
  rangePct?: number; // +/- % around spot for payoff curve (default 25)
  steps?: number; // default 121
  nowMs?: number;
}

export interface StrategyGreeks {
  delta: number; // share-equivalents (qty * 100 * delta)
  gamma: number; // share-equivalents per $1 move
  theta: number; // $ per calendar day
  vega: number; // $ per +1 vol pt
  vanna: number; // delta-shares per +1 vol pt
  charm: number; // delta-shares per calendar day
}

export interface StrategyEvaluation {
  spots: number[];
  expiryPnL: number[]; // total $ P&L at earliest expiration
  currentPnL: number[]; // total $ P&L at scenario T+days & IV shock
  netDebit: number; // positive = debit paid, negative = credit received ($)
  maxProfit: number | null; // null = unlimited
  maxLoss: number | null; // null = unlimited
  breakevens: number[]; // linear-interpolated spot prices where expiryPnL crosses 0
  probabilityOfProfit: number | null; // log-normal probability expiryPnL > 0
  greeks: StrategyGreeks;
  minDaysToExpiry: number;
  atmIV: number;
}

function legMidOrModel(
  type: 'call' | 'put',
  strike: number,
  spot: number,
  T: number,
  r: number,
  q: number,
  chain: OptionContract[],
): { premium: number; iv: number } {
  const match = chain.find((c) => Math.abs(c.strike - strike) < 1e-6);
  const iv = match && match.impliedVolatility > 0.02 && match.impliedVolatility < 4 ? match.impliedVolatility : 0.28;
  if (match) {
    const mid =
      match.bid > 0 && match.ask > 0 && match.ask >= match.bid
        ? 0.5 * (match.bid + match.ask)
        : match.mid > 0
          ? match.mid
          : match.lastPrice;
    if (mid > 0) return { premium: Number(mid.toFixed(2)), iv };
  }
  const model = blackScholesGreeks(type, spot, strike, T, r, iv, q).price;
  return { premium: Number(Math.max(0.05, model).toFixed(2)), iv };
}

function nearestStrike(strikes: number[], target: number): number {
  if (strikes.length === 0) return Math.round(target);
  let best = strikes[0];
  let bestDiff = Math.abs(best - target);
  for (let i = 1; i < strikes.length; i++) {
    const d = Math.abs(strikes[i] - target);
    if (d < bestDiff) {
      bestDiff = d;
      best = strikes[i];
    }
  }
  return best;
}

function nextStrikeOffset(strikes: number[], base: number, deltaIdx: number): number {
  const idx = strikes.indexOf(base);
  if (idx < 0) return base;
  const clamped = Math.max(0, Math.min(strikes.length - 1, idx + deltaIdx));
  return strikes[clamped];
}

export function buildPresetLegs(
  preset: StrategyPresetId,
  spot: number,
  expiration: string,
  calls: OptionContract[],
  puts: OptionContract[],
  r = 0.043,
  q = 0,
  nowMs = Date.now(),
): StrategyLeg[] {
  const T = timeToExpiryYears(expiration, nowMs);
  const strikeSet = new Set<number>();
  for (const c of calls) if (c.strike > 0) strikeSet.add(c.strike);
  for (const p of puts) if (p.strike > 0) strikeSet.add(p.strike);
  const strikes = Array.from(strikeSet).sort((a, b) => a - b);

  const atm = nearestStrike(strikes, spot);
  const step = Math.max(1, Math.round(strikes.length > 1 ? Math.max(1, strikes.length * 0.04) : 1));
  const up1 = nearestStrike(strikes, spot * 1.04) === atm ? nextStrikeOffset(strikes, atm, step) : nearestStrike(strikes, spot * 1.04);
  const dn1 = nearestStrike(strikes, spot * 0.96) === atm ? nextStrikeOffset(strikes, atm, -step) : nearestStrike(strikes, spot * 0.96);
  const up2 = nearestStrike(strikes, spot * 1.08) === up1 ? nextStrikeOffset(strikes, up1, step) : nearestStrike(strikes, spot * 1.08);
  const dn2 = nearestStrike(strikes, spot * 0.92) === dn1 ? nextStrikeOffset(strikes, dn1, -step) : nearestStrike(strikes, spot * 0.92);

  const make = (idx: number, type: 'call' | 'put', side: 'buy' | 'sell', strike: number, qty = 1): StrategyLeg => {
    const chain = type === 'call' ? calls : puts;
    const { premium, iv } = legMidOrModel(type, strike, spot, T, r, q, chain);
    return {
      id: `leg-${preset}-${idx}-${type}-${strike}`,
      type,
      side,
      qty,
      strike,
      expiration,
      premium,
      iv,
    };
  };

  switch (preset) {
    case 'long_call':
      return [make(1, 'call', 'buy', atm)];
    case 'long_put':
      return [make(1, 'put', 'buy', atm)];
    case 'straddle':
      return [make(1, 'call', 'buy', atm), make(2, 'put', 'buy', atm)];
    case 'strangle':
      return [make(1, 'call', 'buy', up1), make(2, 'put', 'buy', dn1)];
    case 'bull_call_spread':
      return [make(1, 'call', 'buy', atm), make(2, 'call', 'sell', up1)];
    case 'bear_put_spread':
      return [make(1, 'put', 'buy', atm), make(2, 'put', 'sell', dn1)];
    case 'iron_condor':
      return [
        make(1, 'put', 'buy', dn2),
        make(2, 'put', 'sell', dn1),
        make(3, 'call', 'sell', up1),
        make(4, 'call', 'buy', up2),
      ];
    case 'butterfly':
      return [
        make(1, 'call', 'buy', dn1, 1),
        make(2, 'call', 'sell', atm, 2),
        make(3, 'call', 'buy', up1, 1),
      ];
  }
}

function legExpiryPayoff(leg: StrategyLeg, S: number): number {
  const intrinsic = leg.type === 'call' ? Math.max(0, S - leg.strike) : Math.max(0, leg.strike - S);
  const sign = leg.side === 'buy' ? 1 : -1;
  return sign * (intrinsic - leg.premium) * leg.qty * 100;
}

/**
 * Evaluates a multi-leg options strategy across spot prices for both expiration P&L
 * (at the earliest leg expiration, valuing later-dated legs with remaining BS value)
 * and scenario T+days theoretical P&L with IV shock.
 */
export function evaluateStrategyPayoff(
  legs: StrategyLeg[],
  spot: number,
  r = 0.043,
  q = 0,
  scenario: StrategyScenario = { daysPassed: 0, ivShockPts: 0 },
): StrategyEvaluation {
  const validLegs = legs.filter((l) => Number.isFinite(l.strike) && l.strike > 0 && l.qty > 0);
  if (validLegs.length === 0 || !Number.isFinite(spot) || spot <= 0) {
    return {
      spots: [],
      expiryPnL: [],
      currentPnL: [],
      netDebit: 0,
      maxProfit: 0,
      maxLoss: 0,
      breakevens: [],
      probabilityOfProfit: null,
      greeks: { delta: 0, gamma: 0, theta: 0, vega: 0, vanna: 0, charm: 0 },
      minDaysToExpiry: 0,
      atmIV: 0.25,
    };
  }

  const nowMs = scenario.nowMs ?? Date.now();
  const rangePct = (scenario.rangePct ?? 25) / 100;
  const steps = Math.max(41, scenario.steps ?? 121);
  const ivShift = scenario.ivShockPts / 100;

  // Determine earliest expiration among legs (supports calendar spreads cleanly)
  const legTs = validLegs.map((l) => timeToExpiryYears(l.expiration, nowMs));
  const minT = Math.min(...legTs);
  const minDaysToExpiry = Math.max(0, Math.round(minT * 365));

  // Ensure strike bounds are well inside the evaluated spot grid
  const maxStrike = Math.max(...validLegs.map((l) => l.strike));
  const minStrike = Math.min(...validLegs.map((l) => l.strike));
  const minSpot = Math.max(0.01, Math.min(spot * (1 - rangePct), minStrike * 0.85));
  const maxSpot = Math.max(spot * (1 + rangePct), maxStrike * 1.15);
  const dS = (maxSpot - minSpot) / (steps - 1);

  const spots: number[] = [];
  const expiryPnL: number[] = [];
  const currentPnL: number[] = [];

  for (let i = 0; i < steps; i++) {
    const s = minSpot + i * dS;
    spots.push(Number(s.toFixed(4)));

    let expSum = 0;
    let curSum = 0;

    for (let j = 0; j < validLegs.length; j++) {
      const leg = validLegs[j];
      const sign = leg.side === 'buy' ? 1 : -1;
      const mult = sign * leg.qty * 100;
      const T0 = legTs[j];
      const vol = Math.max(0.01, leg.iv + ivShift);

      // Value at earliest expiration: expired legs use intrinsic, later legs use residual BS price
      const remExpT = T0 - minT;
      if (remExpT <= 1 / 3650) {
        expSum += legExpiryPayoff(leg, s);
      } else {
        const resPrice = blackScholesGreeks(leg.type, s, leg.strike, remExpT, r, vol, q).price;
        expSum += mult * (resPrice - leg.premium);
      }

      // Value at scenario T + daysPassed
      const remCurT = T0 - scenario.daysPassed / 365;
      if (remCurT <= 1 / 3650) {
        curSum += legExpiryPayoff(leg, s);
      } else {
        const curPrice = blackScholesGreeks(leg.type, s, leg.strike, remCurT, r, vol, q).price;
        curSum += mult * (curPrice - leg.premium);
      }
    }

    expiryPnL.push(expSum);
    currentPnL.push(curSum);
  }

  // Net debit (+ paid, - credit)
  const netDebit = validLegs.reduce(
    (sum, leg) => sum + (leg.side === 'buy' ? 1 : -1) * leg.premium * leg.qty * 100,
    0,
  );

  // Portfolio Greeks at current spot & scenario
  const greeks: StrategyGreeks = { delta: 0, gamma: 0, theta: 0, vega: 0, vanna: 0, charm: 0 };
  let ivSum = 0;
  let ivW = 0;
  for (let j = 0; j < validLegs.length; j++) {
    const leg = validLegs[j];
    const sign = leg.side === 'buy' ? 1 : -1;
    const mult = sign * leg.qty * 100;
    const T0 = Math.max(1 / 3650, legTs[j] - scenario.daysPassed / 365);
    const vol = Math.max(0.01, leg.iv + ivShift);
    const g = blackScholesGreeks(leg.type, spot, leg.strike, T0, r, vol, q);
    greeks.delta += mult * g.delta;
    greeks.gamma += mult * g.gamma;
    greeks.theta += mult * (g.theta / 365);
    greeks.vega += mult * (g.vega / 100);
    greeks.vanna += mult * g.vanna;
    greeks.charm += mult * g.charm;
    ivSum += vol * leg.qty;
    ivW += leg.qty;
  }
  const atmIV = ivW > 0 ? ivSum / ivW : 0.25;

  // Exact terminal checks at S = 0 and S -> infinity
  const netCallQty = validLegs.reduce(
    (sum, l) => sum + (l.type === 'call' ? (l.side === 'buy' ? l.qty : -l.qty) : 0),
    0,
  );
  const unlimitedUpsideProfit = netCallQty > 0;
  const unlimitedUpsideLoss = netCallQty < 0;

  let minPnL = Infinity;
  let maxPnL = -Infinity;
  const breakevens: number[] = [];

  for (let i = 0; i < expiryPnL.length; i++) {
    const v = expiryPnL[i];
    if (v < minPnL) minPnL = v;
    if (v > maxPnL) maxPnL = v;
    if (i > 0) {
      const prev = expiryPnL[i - 1];
      if ((prev < 0 && v >= 0) || (prev > 0 && v <= 0)) {
        const w = Math.abs(prev) / Math.max(Math.abs(prev) + Math.abs(v), 1e-9);
        breakevens.push(spots[i - 1] + w * (spots[i] - spots[i - 1]));
      }
    }
  }

  // Also include S = 0 boundary for exact put max profit/loss
  const zeroSpotPnL = validLegs.reduce((sum, l) => {
    const sign = l.side === 'buy' ? 1 : -1;
    const intrinsic = l.type === 'put' ? l.strike : 0;
    return sum + sign * (intrinsic - l.premium) * l.qty * 100;
  }, 0);
  if (zeroSpotPnL < minPnL) minPnL = zeroSpotPnL;
  if (zeroSpotPnL > maxPnL) maxPnL = zeroSpotPnL;

  const maxProfit = unlimitedUpsideProfit ? null : maxPnL;
  const maxLoss = unlimitedUpsideLoss ? null : minPnL;

  // Log-normal Probability of Profit over the profitable intervals of expiryPnL
  let pop: number | null = null;
  if (minT > 0 && atmIV > 0.01) {
    const mu = Math.log(spot) + (r - q - 0.5 * atmIV * atmIV) * minT;
    const sigma = atmIV * Math.sqrt(minT);
    const cdfAt = (s: number) => (s <= 0 ? 0 : normalCdf((Math.log(s) - mu) / sigma));

    let prob = 0;
    for (let i = 1; i < spots.length; i++) {
      if (0.5 * (expiryPnL[i - 1] + expiryPnL[i]) > 0) {
        prob += cdfAt(spots[i]) - cdfAt(spots[i - 1]);
      }
    }
    if (expiryPnL[0] > 0) prob += cdfAt(spots[0]);
    if (expiryPnL[spots.length - 1] > 0) prob += 1 - cdfAt(spots[spots.length - 1]);
    pop = Math.max(0, Math.min(1, prob));
  }

  return {
    spots,
    expiryPnL,
    currentPnL,
    netDebit,
    maxProfit,
    maxLoss,
    breakevens,
    probabilityOfProfit: pop,
    greeks,
    minDaysToExpiry,
    atmIV,
  };
}
