import { OptionContract, OptionsResponse } from './types';
import { blackScholesGreeks, timeToExpiryYears } from './options';
import type { GEXRangeFilter, GEXWeightMode } from './gex-heatmap';

export type GEXProfileScope = 'all' | 'selected';
export type GEXProfileView = 'net' | 'split';

export interface GEXProfileConfig {
  scope: GEXProfileScope;
  weight: GEXWeightMode;
  rangePct: GEXRangeFilter;
  maxBars?: number;
  nowMs?: number;
}

export interface GEXProfileBar {
  strike: number;
  label: string;
  moneynessPct: number;
  callGEX: number; // $M per 1% move (>= 0)
  putGEX: number; // $M per 1% move (<= 0)
  netGEX: number; // callGEX + putGEX ($M)
  absGEX: number; // callGEX + |putGEX| ($M)
  cumNetGEX: number; // running sum from lowest visible strike upward
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  isCallWall: boolean;
  isPutWall: boolean;
  isMaxAbs: boolean;
  isSpotNearest: boolean;
}

export interface InterpolatedAxisPos {
  loIdx: number;
  hiIdx: number;
  frac: number;
  price: number;
}

export interface GEXProfileResult {
  spot: number;
  currency: string;
  scope: GEXProfileScope;
  weight: GEXWeightMode;
  rangePct: GEXRangeFilter;
  expirationCount: number;
  scopeLabel: string;
  bucketed: boolean;
  bucketStep: number;
  bars: GEXProfileBar[];
  totalNetGEX: number;
  totalCallGEX: number;
  totalPutGEX: number;
  totalGrossGEX: number;
  netAboveSpot: number;
  netBelowSpot: number;
  totalCallOI: number;
  totalPutOI: number;
  totalCallVolume: number;
  totalPutVolume: number;
  putCallRatio: number;
  callWall: number | null;
  callWallGEX: number;
  putWall: number | null;
  putWallGEX: number;
  maxMagnetStrike: number | null;
  zeroGammaFlip: number | null;
  spotPos: InterpolatedAxisPos | null;
  flipPos: InterpolatedAxisPos | null;
  gammaRegime: 'LONG' | 'SHORT' | 'NEUTRAL';
  hasData: boolean;
}

function formatStrikeTick(strike: number, step: number): string {
  if (step >= 1 && Math.abs(strike - Math.round(strike)) < 1e-6) {
    return `${Math.round(strike)}`;
  }
  if (step >= 0.5 && Math.abs(strike * 2 - Math.round(strike * 2)) < 1e-6) {
    return strike.toFixed(1).replace(/\.0$/, '');
  }
  return strike.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function computeNiceStep(span: number, targetBins: number): number {
  if (span <= 0 || targetBins <= 0) return 1;
  const raw = span / targetBins;
  const nice = [0.25, 0.5, 1, 2, 2.5, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000];
  for (const s of nice) {
    if (s >= raw * 0.92) return s;
  }
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  return Math.ceil(raw / mag) * mag;
}

function interpolatePriceOnBars(bars: GEXProfileBar[], target: number): InterpolatedAxisPos | null {
  if (bars.length === 0 || !Number.isFinite(target)) return null;
  if (bars.length === 1) {
    return { loIdx: 0, hiIdx: 0, frac: 0, price: target };
  }
  if (target <= bars[0].strike) {
    return { loIdx: 0, hiIdx: 0, frac: 0, price: target };
  }
  const last = bars.length - 1;
  if (target >= bars[last].strike) {
    return { loIdx: last, hiIdx: last, frac: 0, price: target };
  }
  for (let i = 0; i < last; i++) {
    const a = bars[i].strike;
    const b = bars[i + 1].strike;
    if (target >= a && target <= b) {
      const frac = (target - a) / Math.max(b - a, 1e-9);
      return { loIdx: i, hiIdx: i + 1, frac, price: target };
    }
  }
  return null;
}

/**
 * Pure computation engine for the dedicated Net Gamma Exposure (GEX) Profile bar chart.
 * Supports Aggregate All-Expiries vs. Primary Expiry scope, OI vs. Volume weighting,
 * exact-conserving strike bucketing for dense chains, and exact spot / flip interpolation.
 */
export function buildGEXStrikeProfile(
  options: OptionsResponse,
  config: GEXProfileConfig,
): GEXProfileResult {
  const { scope, weight, rangePct, maxBars = 48, nowMs = Date.now() } = config;
  const spot = options.spot;
  const r = options.riskFreeRate;
  const q = options.dividendYield;

  // Resolve active chains for requested scope
  const chains: { exp: string; calls: OptionContract[]; puts: OptionContract[] }[] = [];
  if (scope === 'selected') {
    const selectedChain = options.selectedExpiration
      ? options.chainsByExpiration?.[options.selectedExpiration]
      : undefined;
    const calls = selectedChain?.calls ?? options.calls;
    const puts = selectedChain?.puts ?? options.puts;
    if (options.selectedExpiration && (calls.length > 0 || puts.length > 0)) {
      chains.push({ exp: options.selectedExpiration, calls, puts });
    }
  } else {
    if (options.chainsByExpiration) {
      for (const [exp, ch] of Object.entries(options.chainsByExpiration)) {
        if (ch && (ch.calls.length > 0 || ch.puts.length > 0)) {
          chains.push({ exp, calls: ch.calls, puts: ch.puts });
        }
      }
      chains.sort((a, b) => a.exp.localeCompare(b.exp));
    }
    if (chains.length === 0 && options.selectedExpiration && (options.calls.length > 0 || options.puts.length > 0)) {
      chains.push({ exp: options.selectedExpiration, calls: options.calls, puts: options.puts });
    }
  }

  const scopeLabel =
    scope === 'selected'
      ? options.selectedExpiration || 'Primary Expiry'
      : `${chains.length} loaded ${chains.length === 1 ? 'expiry' : 'expiries'}`;

  const empty: GEXProfileResult = {
    spot,
    currency: options.currency,
    scope,
    weight,
    rangePct,
    expirationCount: chains.length,
    scopeLabel,
    bucketed: false,
    bucketStep: 1,
    bars: [],
    totalNetGEX: 0,
    totalCallGEX: 0,
    totalPutGEX: 0,
    totalGrossGEX: 0,
    netAboveSpot: 0,
    netBelowSpot: 0,
    totalCallOI: 0,
    totalPutOI: 0,
    totalCallVolume: 0,
    totalPutVolume: 0,
    putCallRatio: 0,
    callWall: null,
    callWallGEX: 0,
    putWall: null,
    putWallGEX: 0,
    maxMagnetStrike: null,
    zeroGammaFlip: null,
    spotPos: null,
    flipPos: null,
    gammaRegime: 'NEUTRAL',
    hasData: false,
  };

  if (spot <= 0 || chains.length === 0) return empty;

  // Aggregate raw exposure by exact strike across selected chain(s)
  interface RawAgg {
    strike: number;
    callGEX: number;
    putGEX: number;
    netGEX: number;
    absGEX: number;
    callOI: number;
    putOI: number;
    callVolume: number;
    putVolume: number;
  }

  const aggMap = new Map<number, RawAgg>();
  const gammaFactor = (100 * spot * spot * 0.01) / 1e6;

  for (const ch of chains) {
    const T = timeToExpiryYears(ch.exp, nowMs);
    const byStrike = new Map<number, { call?: OptionContract; put?: OptionContract }>();
    for (const c of ch.calls) {
      if (!Number.isFinite(c.strike) || c.strike <= 0) continue;
      const e = byStrike.get(c.strike) ?? {};
      e.call = c;
      byStrike.set(c.strike, e);
    }
    for (const p of ch.puts) {
      if (!Number.isFinite(p.strike) || p.strike <= 0) continue;
      const e = byStrike.get(p.strike) ?? {};
      e.put = p;
      byStrike.set(p.strike, e);
    }

    for (const [strike, entry] of byStrike.entries()) {
      const c = entry.call;
      const p = entry.put;
      const cIV = c && c.impliedVolatility > 0.01 && c.impliedVolatility < 4 ? c.impliedVolatility : 0;
      const pIV = p && p.impliedVolatility > 0.01 && p.impliedVolatility < 4 ? p.impliedVolatility : 0;
      const refIV = cIV || pIV || 0.25;

      const cg = blackScholesGreeks('call', spot, strike, T, r, cIV || refIV, q);
      const pg = blackScholesGreeks('put', spot, strike, T, r, pIV || refIV, q);

      const callOI = Math.max(0, c?.openInterest ?? 0);
      const putOI = Math.max(0, p?.openInterest ?? 0);
      const callVolume = Math.max(0, c?.volume ?? 0);
      const putVolume = Math.max(0, p?.volume ?? 0);

      const cW = weight === 'volume' ? callVolume : callOI;
      const pW = weight === 'volume' ? putVolume : putOI;

      const callGEX = cW * cg.gamma * gammaFactor;
      const putGEX = -(pW * pg.gamma * gammaFactor);
      const netGEX = callGEX + putGEX;
      const absGEX = callGEX + Math.abs(putGEX);

      const prev = aggMap.get(strike) ?? {
        strike,
        callGEX: 0,
        putGEX: 0,
        netGEX: 0,
        absGEX: 0,
        callOI: 0,
        putOI: 0,
        callVolume: 0,
        putVolume: 0,
      };
      prev.callGEX += callGEX;
      prev.putGEX += putGEX;
      prev.netGEX += netGEX;
      prev.absGEX += absGEX;
      prev.callOI += callOI;
      prev.putOI += putOI;
      prev.callVolume += callVolume;
      prev.putVolume += putVolume;
      aggMap.set(strike, prev);
    }
  }

  const allSorted = Array.from(aggMap.values()).sort((a, b) => a.strike - b.strike);
  if (allSorted.length === 0) return empty;

  // Apply spot-relative strike filter with graceful fallback
  let filtered = allSorted;
  if (rangePct !== 'all') {
    const pct = Number(rangePct) / 100;
    const minK = spot * (1 - pct);
    const maxK = spot * (1 + pct);
    const inWin = allSorted.filter((x) => x.strike >= minK && x.strike <= maxK);
    if (inWin.length >= 3) {
      filtered = inWin;
    } else {
      filtered = [...allSorted]
        .sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))
        .slice(0, Math.min(16, allSorted.length))
        .sort((a, b) => a.strike - b.strike);
    }
  }

  // Exact strikes when count fits cleanly, otherwise exact-conserving uniform buckets
  let bucketed = false;
  let bucketStep = 1;
  let rawBars: RawAgg[] = [];

  if (filtered.length <= maxBars) {
    let minGap = Infinity;
    for (let i = 1; i < filtered.length; i++) {
      const gap = filtered[i].strike - filtered[i - 1].strike;
      if (gap > 1e-6 && gap < minGap) minGap = gap;
    }
    bucketStep = Number.isFinite(minGap) ? minGap : 1;
    rawBars = filtered;
  } else {
    bucketed = true;
    const minK = filtered[0].strike;
    const maxK = filtered[filtered.length - 1].strike;
    bucketStep = computeNiceStep(maxK - minK, maxBars - 1);
    const binMap = new Map<number, RawAgg>();
    for (const item of filtered) {
      const center = Number((Math.round(item.strike / bucketStep) * bucketStep).toFixed(6));
      const acc = binMap.get(center) ?? {
        strike: center,
        callGEX: 0,
        putGEX: 0,
        netGEX: 0,
        absGEX: 0,
        callOI: 0,
        putOI: 0,
        callVolume: 0,
        putVolume: 0,
      };
      acc.callGEX += item.callGEX;
      acc.putGEX += item.putGEX;
      acc.netGEX += item.netGEX;
      acc.absGEX += item.absGEX;
      acc.callOI += item.callOI;
      acc.putOI += item.putOI;
      acc.callVolume += item.callVolume;
      acc.putVolume += item.putVolume;
      binMap.set(center, acc);
    }
    rawBars = Array.from(binMap.values()).sort((a, b) => a.strike - b.strike);
  }

  // Build final bars and compute walls, flip, and summary stats
  let cum = 0;
  let totalNetGEX = 0;
  let totalCallGEX = 0;
  let totalPutGEX = 0;
  let totalGrossGEX = 0;
  let netAboveSpot = 0;
  let netBelowSpot = 0;
  let totalCallOI = 0;
  let totalPutOI = 0;
  let totalCallVolume = 0;
  let totalPutVolume = 0;

  let callWallIdx = -1;
  let maxCallGEX = -Infinity;
  let putWallIdx = -1;
  let minPutGEX = Infinity;
  let maxAbsIdx = -1;
  let maxAbsVal = -Infinity;
  let spotNearestIdx = -1;
  let bestSpotDist = Infinity;
  let zeroGammaFlip: number | null = null;

  const bars: GEXProfileBar[] = rawBars.map((item, i) => {
    cum += item.netGEX;
    totalNetGEX += item.netGEX;
    totalCallGEX += item.callGEX;
    totalPutGEX += item.putGEX;
    totalGrossGEX += item.absGEX;
    totalCallOI += item.callOI;
    totalPutOI += item.putOI;
    totalCallVolume += item.callVolume;
    totalPutVolume += item.putVolume;

    if (item.strike >= spot) netAboveSpot += item.netGEX;
    else netBelowSpot += item.netGEX;

    if (item.callGEX > maxCallGEX && item.callGEX > 0) {
      maxCallGEX = item.callGEX;
      callWallIdx = i;
    }
    if (item.putGEX < minPutGEX && item.putGEX < 0) {
      minPutGEX = item.putGEX;
      putWallIdx = i;
    }
    if (item.absGEX > maxAbsVal && item.absGEX > 0) {
      maxAbsVal = item.absGEX;
      maxAbsIdx = i;
    }
    const dSpot = Math.abs(item.strike - spot);
    if (dSpot < bestSpotDist) {
      bestSpotDist = dSpot;
      spotNearestIdx = i;
    }

    return {
      strike: item.strike,
      label: formatStrikeTick(item.strike, bucketStep),
      moneynessPct: ((item.strike / spot) - 1) * 100,
      callGEX: item.callGEX,
      putGEX: item.putGEX,
      netGEX: item.netGEX,
      absGEX: item.absGEX,
      cumNetGEX: cum,
      callOI: item.callOI,
      putOI: item.putOI,
      callVolume: item.callVolume,
      putVolume: item.putVolume,
      isCallWall: false,
      isPutWall: false,
      isMaxAbs: false,
      isSpotNearest: false,
    };
  });

  if (callWallIdx >= 0) bars[callWallIdx].isCallWall = true;
  if (putWallIdx >= 0) bars[putWallIdx].isPutWall = true;
  if (maxAbsIdx >= 0) bars[maxAbsIdx].isMaxAbs = true;
  if (spotNearestIdx >= 0) bars[spotNearestIdx].isSpotNearest = true;

  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].cumNetGEX;
    const cur = bars[i].cumNetGEX;
    if ((prev < 0 && cur >= 0) || (prev > 0 && cur <= 0)) {
      const w = Math.abs(prev) / Math.max(Math.abs(prev) + Math.abs(cur), 1e-9);
      zeroGammaFlip = bars[i - 1].strike + w * (bars[i].strike - bars[i - 1].strike);
      break;
    }
  }

  const totalCallW = weight === 'volume' ? totalCallVolume : totalCallOI;
  const totalPutW = weight === 'volume' ? totalPutVolume : totalPutOI;
  const putCallRatio = totalCallW > 0 ? totalPutW / totalCallW : 0;

  const gammaRegime: 'LONG' | 'SHORT' | 'NEUTRAL' =
    totalGrossGEX <= 1e-9
      ? 'NEUTRAL'
      : totalNetGEX > totalGrossGEX * 0.02
        ? 'LONG'
        : totalNetGEX < -totalGrossGEX * 0.02
          ? 'SHORT'
          : 'NEUTRAL';

  return {
    spot,
    currency: options.currency,
    scope,
    weight,
    rangePct,
    expirationCount: chains.length,
    scopeLabel,
    bucketed,
    bucketStep,
    bars,
    totalNetGEX,
    totalCallGEX,
    totalPutGEX,
    totalGrossGEX,
    netAboveSpot,
    netBelowSpot,
    totalCallOI,
    totalPutOI,
    totalCallVolume,
    totalPutVolume,
    putCallRatio,
    callWall: callWallIdx >= 0 ? bars[callWallIdx].strike : null,
    callWallGEX: callWallIdx >= 0 ? bars[callWallIdx].callGEX : 0,
    putWall: putWallIdx >= 0 ? bars[putWallIdx].strike : null,
    putWallGEX: putWallIdx >= 0 ? bars[putWallIdx].putGEX : 0,
    maxMagnetStrike: maxAbsIdx >= 0 ? bars[maxAbsIdx].strike : null,
    zeroGammaFlip,
    spotPos: interpolatePriceOnBars(bars, spot),
    flipPos: zeroGammaFlip !== null ? interpolatePriceOnBars(bars, zeroGammaFlip) : null,
    gammaRegime,
    hasData: totalGrossGEX > 1e-9,
  };
}
