import { OptionContract, OptionsResponse } from './types';
import { blackScholesGreeks, timeToExpiryYears } from './options';

export type GEXMetricMode = 'net' | 'call' | 'put' | 'abs';
export type GEXGreekMode = 'gamma' | 'vanna' | 'charm';
export type GEXWeightMode = 'oi' | 'volume';
export type GEXRangeFilter = '5' | '10' | '15' | '25' | 'all';

export interface GEXHeatmapConfig {
  metric: GEXMetricMode;
  greek?: GEXGreekMode;
  weight: GEXWeightMode;
  rangePct: GEXRangeFilter;
  maxStrikeBins?: number;
  nowMs?: number;
}

export interface GEXHeatmapCell {
  expIndex: number;
  strikeIndex: number;
  exp: string;
  strike: number;
  strikeLabel: string;
  callGEX: number; // $M per 1% spot move (>= 0)
  putGEX: number; // $M per 1% spot move (<= 0)
  netGEX: number; // callGEX + putGEX ($M)
  absGEX: number; // callGEX + |putGEX| ($M)
  value: number; // selected metric value ($M)
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  avgIV: number; // weighted or simple average IV (0..n), 0 if unavailable
  contractCount: number;
  isKingNode: boolean;
}

export interface GEXStrikeSummary {
  strike: number;
  strikeLow: number;
  strikeHigh: number;
  label: string;
  moneynessPct: number; // (strike/spot - 1) * 100
  callGEX: number;
  putGEX: number;
  netGEX: number;
  absGEX: number;
  metricTotal: number;
  cumNetGEX: number;
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  isCallWall: boolean;
  isPutWall: boolean;
  isSpotNearest: boolean;
}

export interface GEXExpirySummary {
  exp: string;
  label: string; // e.g. "Dec 26 (3d)"
  shortLabel: string; // e.g. "12/26\n3d"
  dte: number;
  callGEX: number;
  putGEX: number;
  netGEX: number;
  absGEX: number;
  metricTotal: number;
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  isSelected: boolean;
}

export interface GEXHeatmapMatrix {
  spot: number;
  currency: string;
  metric: GEXMetricMode;
  greek: GEXGreekMode;
  weight: GEXWeightMode;
  rangePct: GEXRangeFilter;
  bucketed: boolean;
  bucketStep: number;
  expirations: GEXExpirySummary[];
  strikes: GEXStrikeSummary[]; // sorted ascending (bottom -> top on heatmap y-axis)
  cells: GEXHeatmapCell[];
  cellLookup: Map<string, GEXHeatmapCell>; // `${expIndex}:${strikeIndex}`
  colorMin: number;
  colorMax: number;
  maxAbsCell: number;
  totalNetGEX: number;
  totalCallGEX: number;
  totalPutGEX: number;
  totalGrossGEX: number;
  totalCallOI: number;
  totalPutOI: number;
  totalCallVolume: number;
  totalPutVolume: number;
  callWall: number | null;
  putWall: number | null;
  maxMagnetStrike: number | null;
  zeroGammaFlip: number | null;
  kingNode: GEXHeatmapCell | null;
  spotStrikeIndex: number;
  gammaRegime: 'LONG' | 'SHORT' | 'NEUTRAL';
  hasExposureData: boolean;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatExpLabels(iso: string, dte: number): { label: string; shortLabel: string } {
  const parts = iso.split('-');
  if (parts.length === 3) {
    const mm = Number(parts[1]);
    const dd = Number(parts[2]);
    const yy = parts[0].slice(2);
    const mName = MONTH_SHORT[mm - 1] ?? parts[1];
    const showYear = dte > 300;
    const label = showYear ? `${mName} '${yy} (${dte}d)` : `${mName} ${dd} (${dte}d)`;
    const shortLabel = showYear ? `${mName}'${yy}\n${dte}d` : `${mm}/${dd}\n${dte}d`;
    return { label, shortLabel };
  }
  return { label: `${iso} (${dte}d)`, shortLabel: `${iso}\n${dte}d` };
}

function formatStrikeLabel(strike: number, step: number): string {
  if (step >= 1 && Math.abs(strike - Math.round(strike)) < 1e-6) {
    return `${Math.round(strike)}`;
  }
  if (step >= 0.5 && Math.abs(strike * 2 - Math.round(strike * 2)) < 1e-6) {
    return strike.toFixed(1).replace(/\.0$/, '');
  }
  return strike.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function pickMetricValue(
  metric: GEXMetricMode,
  callGEX: number,
  putGEX: number,
  netGEX: number,
  absGEX: number,
): number {
  switch (metric) {
    case 'call':
      return callGEX;
    case 'put':
      return putGEX;
    case 'abs':
      return absGEX;
    case 'net':
    default:
      return netGEX;
  }
}

interface RawStrikeExp {
  exp: string;
  strike: number;
  callGEX: number;
  putGEX: number;
  netGEX: number;
  absGEX: number;
  callOI: number;
  putOI: number;
  callVolume: number;
  putVolume: number;
  ivSum: number;
  ivWeight: number;
}

function computeNiceBucketStep(span: number, targetBins: number): number {
  if (span <= 0 || targetBins <= 0) return 1;
  const raw = span / targetBins;
  const niceSteps = [0.25, 0.5, 1, 2, 2.5, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000];
  for (const s of niceSteps) {
    if (s >= raw * 0.92) return s;
  }
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  return Math.ceil(raw / mag) * mag;
}

function extractRawChainEntries(
  calls: OptionContract[],
  puts: OptionContract[],
  spot: number,
  T: number,
  r: number,
  q: number,
  exp: string,
  weight: GEXWeightMode,
  greek: GEXGreekMode,
): RawStrikeExp[] {
  const byStrike = new Map<number, { call?: OptionContract; put?: OptionContract }>();
  for (const c of calls) {
    if (!Number.isFinite(c.strike) || c.strike <= 0) continue;
    const prev = byStrike.get(c.strike) ?? {};
    prev.call = c;
    byStrike.set(c.strike, prev);
  }
  for (const p of puts) {
    if (!Number.isFinite(p.strike) || p.strike <= 0) continue;
    const prev = byStrike.get(p.strike) ?? {};
    prev.put = p;
    byStrike.set(p.strike, prev);
  }

  const out: RawStrikeExp[] = [];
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

    // Dealer delta-hedge exposure expressed in $ Millions:
    // - Gamma (GEX): $M per 1% spot move (dealer long calls +, short puts -)
    // - Vanna (VEX): $M per +1 vol pt IV move (cg.vanna/pg.vanna already per 0.01 IV)
    // - Charm (CEX): $M per calendar day of time decay (cg.charm/pg.charm already per day)
    let callGEX = 0;
    let putGEX = 0;
    if (greek === 'vanna') {
      const vannaFactor = (100 * spot) / 1e6;
      callGEX = cW * cg.vanna * vannaFactor;
      putGEX = -(pW * pg.vanna * vannaFactor);
    } else if (greek === 'charm') {
      const charmFactor = (100 * spot) / 1e6;
      callGEX = cW * cg.charm * charmFactor;
      putGEX = -(pW * pg.charm * charmFactor);
    } else {
      const gammaFactor = (100 * spot * spot * 0.01) / 1e6;
      callGEX = cW * cg.gamma * gammaFactor;
      putGEX = -(pW * pg.gamma * gammaFactor);
    }
    const netGEX = callGEX + putGEX;
    const absGEX = Math.abs(callGEX) + Math.abs(putGEX);

    let ivSum = 0;
    let ivWeight = 0;
    if (cIV > 0) {
      const w = Math.max(1, cW);
      ivSum += cIV * w;
      ivWeight += w;
    }
    if (pIV > 0) {
      const w = Math.max(1, pW);
      ivSum += pIV * w;
      ivWeight += w;
    }

    out.push({
      exp,
      strike,
      callGEX,
      putGEX,
      netGEX,
      absGEX,
      callOI,
      putOI,
      callVolume,
      putVolume,
      ivSum,
      ivWeight,
    });
  }
  return out;
}

/**
 * Builds a complete Strike × Expiration Dealer Gamma Exposure (GEX) matrix
 * across all loaded option chains, with exact conservation under strike bucketing
 * and pixel-aligned marginal profiles.
 */
export function buildGEXHeatmapMatrix(
  options: OptionsResponse,
  config: GEXHeatmapConfig,
): GEXHeatmapMatrix {
  const { metric, greek = 'gamma', weight, rangePct, maxStrikeBins = 32, nowMs = Date.now() } = config;
  const spot = options.spot;
  const r = options.riskFreeRate;
  const q = options.dividendYield;

  // Gather all available expiration chains sorted chronologically
  const chainMap = new Map<string, { calls: OptionContract[]; puts: OptionContract[] }>();
  if (options.chainsByExpiration) {
    for (const [exp, ch] of Object.entries(options.chainsByExpiration)) {
      if (ch && (ch.calls.length > 0 || ch.puts.length > 0)) {
        chainMap.set(exp, ch);
      }
    }
  }
  if (chainMap.size === 0 && options.selectedExpiration && (options.calls.length > 0 || options.puts.length > 0)) {
    chainMap.set(options.selectedExpiration, { calls: options.calls, puts: options.puts });
  }

  const sortedExps = Array.from(chainMap.keys()).sort();

  const emptyResult: GEXHeatmapMatrix = {
    spot,
    currency: options.currency,
    metric,
    greek,
    weight,
    rangePct,
    bucketed: false,
    bucketStep: 1,
    expirations: [],
    strikes: [],
    cells: [],
    cellLookup: new Map(),
    colorMin: -1,
    colorMax: 1,
    maxAbsCell: 0,
    totalNetGEX: 0,
    totalCallGEX: 0,
    totalPutGEX: 0,
    totalGrossGEX: 0,
    totalCallOI: 0,
    totalPutOI: 0,
    totalCallVolume: 0,
    totalPutVolume: 0,
    callWall: null,
    putWall: null,
    maxMagnetStrike: null,
    zeroGammaFlip: null,
    kingNode: null,
    spotStrikeIndex: -1,
    gammaRegime: 'NEUTRAL',
    hasExposureData: false,
  };

  if (spot <= 0 || sortedExps.length === 0) {
    return emptyResult;
  }

  // Extract raw per-(exp, strike) exposures across all loaded expirations
  const rawByExp = new Map<string, RawStrikeExp[]>();
  const allUniqueStrikes = new Set<number>();

  for (const exp of sortedExps) {
    const ch = chainMap.get(exp)!;
    const T = timeToExpiryYears(exp, nowMs);
    const entries = extractRawChainEntries(ch.calls, ch.puts, spot, T, r, q, exp, weight, greek);
    rawByExp.set(exp, entries);
    for (const e of entries) allUniqueStrikes.add(e.strike);
  }

  const sortedAllStrikes = Array.from(allUniqueStrikes).sort((a, b) => a - b);
  if (sortedAllStrikes.length === 0) return emptyResult;

  // Apply spot-relative strike range filter (fall back gracefully if too few strikes match)
  let filteredStrikes = sortedAllStrikes;
  if (rangePct !== 'all') {
    const pct = Number(rangePct) / 100;
    const minK = spot * (1 - pct);
    const maxK = spot * (1 + pct);
    const inRange = sortedAllStrikes.filter((k) => k >= minK && k <= maxK);
    if (inRange.length >= 3) {
      filteredStrikes = inRange;
    } else {
      // Keep closest strikes around spot when the requested window is very tight
      const byDist = [...sortedAllStrikes].sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot));
      filteredStrikes = byDist.slice(0, Math.min(12, byDist.length)).sort((a, b) => a - b);
    }
  }

  // Determine whether exact strikes fit cleanly or if exact-conserving uniform bucketing is needed
  let bucketed = false;
  let bucketStep = 1;
  let strikeBins: { strike: number; low: number; high: number; label: string }[] = [];

  if (filteredStrikes.length <= maxStrikeBins) {
    // Infer smallest positive spacing for crisp formatting
    let minGap = Infinity;
    for (let i = 1; i < filteredStrikes.length; i++) {
      const gap = filteredStrikes[i] - filteredStrikes[i - 1];
      if (gap > 1e-6 && gap < minGap) minGap = gap;
    }
    bucketStep = Number.isFinite(minGap) ? minGap : 1;
    strikeBins = filteredStrikes.map((k) => ({
      strike: k,
      low: k - bucketStep / 2,
      high: k + bucketStep / 2,
      label: formatStrikeLabel(k, bucketStep),
    }));
  } else {
    bucketed = true;
    const minK = filteredStrikes[0];
    const maxK = filteredStrikes[filteredStrikes.length - 1];
    bucketStep = computeNiceBucketStep(maxK - minK, maxStrikeBins - 1);
    const startCenter = Math.floor(minK / bucketStep) * bucketStep;
    const endCenter = Math.ceil(maxK / bucketStep) * bucketStep;
    for (let c = startCenter; c <= endCenter + bucketStep * 0.01; c += bucketStep) {
      const rounded = Number(c.toFixed(6));
      strikeBins.push({
        strike: rounded,
        low: rounded - bucketStep / 2,
        high: rounded + bucketStep / 2,
        label: formatStrikeLabel(rounded, bucketStep),
      });
    }
  }

  const binIndexForStrike = (k: number): number => {
    if (!bucketed) {
      // Exact lookup via binary search
      let lo = 0;
      let hi = strikeBins.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const diff = strikeBins[mid].strike - k;
        if (Math.abs(diff) < 1e-6) return mid;
        if (diff < 0) lo = mid + 1;
        else hi = mid - 1;
      }
      return -1;
    }
    const base = strikeBins[0].strike;
    const idx = Math.round((k - base) / bucketStep);
    if (idx < 0 || idx >= strikeBins.length) return -1;
    return idx;
  };

  // Accumulate matrix cells
  interface MutableCell {
    callGEX: number;
    putGEX: number;
    netGEX: number;
    absGEX: number;
    callOI: number;
    putOI: number;
    callVolume: number;
    putVolume: number;
    ivSum: number;
    ivWeight: number;
    contractCount: number;
  }

  const grid: MutableCell[][] = sortedExps.map(() =>
    strikeBins.map(() => ({
      callGEX: 0,
      putGEX: 0,
      netGEX: 0,
      absGEX: 0,
      callOI: 0,
      putOI: 0,
      callVolume: 0,
      putVolume: 0,
      ivSum: 0,
      ivWeight: 0,
      contractCount: 0,
    })),
  );

  const visibleLow = strikeBins[0].low - 1e-6;
  const visibleHigh = strikeBins[strikeBins.length - 1].high + 1e-6;

  // Populate grid (only strikes inside the selected visible window)
  for (let expIdx = 0; expIdx < sortedExps.length; expIdx++) {
    const entries = rawByExp.get(sortedExps[expIdx]) ?? [];
    for (const e of entries) {
      if (e.strike < visibleLow || e.strike > visibleHigh) continue;
      const sIdx = binIndexForStrike(e.strike);
      if (sIdx < 0) continue;
      const acc = grid[expIdx][sIdx];
      acc.callGEX += e.callGEX;
      acc.putGEX += e.putGEX;
      acc.netGEX += e.netGEX;
      acc.absGEX += e.absGEX;
      acc.callOI += e.callOI;
      acc.putOI += e.putOI;
      acc.callVolume += e.callVolume;
      acc.putVolume += e.putVolume;
      acc.ivSum += e.ivSum;
      acc.ivWeight += e.ivWeight;
      acc.contractCount += 1;
    }
  }

  // Build strike summaries & expiration summaries
  const strikeSummaries: GEXStrikeSummary[] = strikeBins.map((bin, sIdx) => {
    let callGEX = 0;
    let putGEX = 0;
    let netGEX = 0;
    let absGEX = 0;
    let callOI = 0;
    let putOI = 0;
    let callVolume = 0;
    let putVolume = 0;
    for (let eIdx = 0; eIdx < sortedExps.length; eIdx++) {
      const c = grid[eIdx][sIdx];
      callGEX += c.callGEX;
      putGEX += c.putGEX;
      netGEX += c.netGEX;
      absGEX += c.absGEX;
      callOI += c.callOI;
      putOI += c.putOI;
      callVolume += c.callVolume;
      putVolume += c.putVolume;
    }
    return {
      strike: bin.strike,
      strikeLow: bin.low,
      strikeHigh: bin.high,
      label: bin.label,
      moneynessPct: ((bin.strike / spot) - 1) * 100,
      callGEX,
      putGEX,
      netGEX,
      absGEX,
      metricTotal: pickMetricValue(metric, callGEX, putGEX, netGEX, absGEX),
      cumNetGEX: 0,
      callOI,
      putOI,
      callVolume,
      putVolume,
      isCallWall: false,
      isPutWall: false,
      isSpotNearest: false,
    };
  });

  // Prune completely empty outer edge buckets when bucketed (keeps chart tight)
  let firstNonEmpty = 0;
  let lastNonEmpty = strikeSummaries.length - 1;
  if (bucketed) {
    while (firstNonEmpty < lastNonEmpty && strikeSummaries[firstNonEmpty].absGEX === 0 && strikeSummaries[firstNonEmpty].callOI === 0 && strikeSummaries[firstNonEmpty].putOI === 0 && strikeSummaries[firstNonEmpty].callVolume === 0 && strikeSummaries[firstNonEmpty].putVolume === 0) {
      firstNonEmpty++;
    }
    while (lastNonEmpty > firstNonEmpty && strikeSummaries[lastNonEmpty].absGEX === 0 && strikeSummaries[lastNonEmpty].callOI === 0 && strikeSummaries[lastNonEmpty].putOI === 0 && strikeSummaries[lastNonEmpty].callVolume === 0 && strikeSummaries[lastNonEmpty].putVolume === 0) {
      lastNonEmpty--;
    }
  }

  const activeStrikes = strikeSummaries.slice(firstNonEmpty, lastNonEmpty + 1);
  const strikeOffset = firstNonEmpty;

  // Compute Call Wall, Put Wall, Max Magnet, Spot Nearest, and Zero-Gamma Flip
  let maxCallGEX = -Infinity;
  let callWallIdx = -1;
  let minPutGEX = Infinity;
  let putWallIdx = -1;
  let maxMagnetVal = -Infinity;
  let maxMagnetIdx = -1;
  let bestSpotDist = Infinity;
  let spotStrikeIndex = -1;
  let cum = 0;
  let zeroGammaFlip: number | null = null;

  for (let i = 0; i < activeStrikes.length; i++) {
    const s = activeStrikes[i];
    cum += s.netGEX;
    s.cumNetGEX = cum;

    if (i > 0 && zeroGammaFlip === null) {
      const prev = activeStrikes[i - 1].cumNetGEX;
      if ((prev < 0 && cum >= 0) || (prev > 0 && cum <= 0)) {
        const w = Math.abs(prev) / Math.max(Math.abs(prev) + Math.abs(cum), 1e-9);
        zeroGammaFlip = activeStrikes[i - 1].strike + w * (s.strike - activeStrikes[i - 1].strike);
      }
    }

    if (s.callGEX > maxCallGEX && s.callGEX > 0) {
      maxCallGEX = s.callGEX;
      callWallIdx = i;
    }
    if (s.putGEX < minPutGEX && s.putGEX < 0) {
      minPutGEX = s.putGEX;
      putWallIdx = i;
    }
    if (s.absGEX > maxMagnetVal && s.absGEX > 0) {
      maxMagnetVal = s.absGEX;
      maxMagnetIdx = i;
    }
    const dist = Math.abs(s.strike - spot);
    if (dist < bestSpotDist) {
      bestSpotDist = dist;
      spotStrikeIndex = i;
    }
  }

  if (callWallIdx >= 0) activeStrikes[callWallIdx].isCallWall = true;
  if (putWallIdx >= 0) activeStrikes[putWallIdx].isPutWall = true;
  if (spotStrikeIndex >= 0) activeStrikes[spotStrikeIndex].isSpotNearest = true;

  // Expiration summaries
  const expirations: GEXExpirySummary[] = sortedExps.map((exp, expIdx) => {
    const dte = Math.max(0, Math.round(timeToExpiryYears(exp, nowMs) * 365));
    const { label, shortLabel } = formatExpLabels(exp, dte);
    let callGEX = 0;
    let putGEX = 0;
    let netGEX = 0;
    let absGEX = 0;
    let callOI = 0;
    let putOI = 0;
    let callVolume = 0;
    let putVolume = 0;
    for (let sIdx = 0; sIdx < activeStrikes.length; sIdx++) {
      const c = grid[expIdx][sIdx + strikeOffset];
      callGEX += c.callGEX;
      putGEX += c.putGEX;
      netGEX += c.netGEX;
      absGEX += c.absGEX;
      callOI += c.callOI;
      putOI += c.putOI;
      callVolume += c.callVolume;
      putVolume += c.putVolume;
    }
    return {
      exp,
      label,
      shortLabel,
      dte,
      callGEX,
      putGEX,
      netGEX,
      absGEX,
      metricTotal: pickMetricValue(metric, callGEX, putGEX, netGEX, absGEX),
      callOI,
      putOI,
      callVolume,
      putVolume,
      isSelected: exp === options.selectedExpiration,
    };
  });

  // Flatten cells and locate King Node + color domain
  const cells: GEXHeatmapCell[] = [];
  const cellLookup = new Map<string, GEXHeatmapCell>();
  let kingNode: GEXHeatmapCell | null = null;
  let kingScore = -Infinity;
  let maxAbsCell = 0;
  let totalNetGEX = 0;
  let totalCallGEX = 0;
  let totalPutGEX = 0;
  let totalGrossGEX = 0;
  let totalCallOI = 0;
  let totalPutOI = 0;
  let totalCallVolume = 0;
  let totalPutVolume = 0;

  for (let expIdx = 0; expIdx < sortedExps.length; expIdx++) {
    for (let sIdx = 0; sIdx < activeStrikes.length; sIdx++) {
      const raw = grid[expIdx][sIdx + strikeOffset];
      const strikeInfo = activeStrikes[sIdx];
      const value = pickMetricValue(metric, raw.callGEX, raw.putGEX, raw.netGEX, raw.absGEX);
      const absVal = Math.abs(value);
      if (absVal > maxAbsCell) maxAbsCell = absVal;

      totalCallGEX += raw.callGEX;
      totalPutGEX += raw.putGEX;
      totalNetGEX += raw.netGEX;
      totalGrossGEX += raw.absGEX;
      totalCallOI += raw.callOI;
      totalPutOI += raw.putOI;
      totalCallVolume += raw.callVolume;
      totalPutVolume += raw.putVolume;

      const cell: GEXHeatmapCell = {
        expIndex: expIdx,
        strikeIndex: sIdx,
        exp: sortedExps[expIdx],
        strike: strikeInfo.strike,
        strikeLabel: strikeInfo.label,
        callGEX: raw.callGEX,
        putGEX: raw.putGEX,
        netGEX: raw.netGEX,
        absGEX: raw.absGEX,
        value,
        callOI: raw.callOI,
        putOI: raw.putOI,
        callVolume: raw.callVolume,
        putVolume: raw.putVolume,
        avgIV: raw.ivWeight > 0 ? raw.ivSum / raw.ivWeight : 0,
        contractCount: raw.contractCount,
        isKingNode: false,
      };

      const score = metric === 'net' ? Math.abs(raw.netGEX) : Math.abs(value);
      if (score > kingScore && score > 0) {
        kingScore = score;
        kingNode = cell;
      }

      cells.push(cell);
      cellLookup.set(`${expIdx}:${sIdx}`, cell);
    }
  }

  if (kingNode) kingNode.isKingNode = true;

  // Color scale domain tuned per metric so intensity is balanced and readable
  const safeMax = maxAbsCell > 1e-9 ? maxAbsCell : 1;
  let colorMin = -safeMax;
  let colorMax = safeMax;
  if (metric === 'call' || metric === 'abs') {
    colorMin = 0;
    colorMax = safeMax;
  } else if (metric === 'put') {
    colorMin = -safeMax;
    colorMax = 0;
  }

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
    metric,
    greek,
    weight,
    rangePct,
    bucketed,
    bucketStep,
    expirations,
    strikes: activeStrikes,
    cells,
    cellLookup,
    colorMin,
    colorMax,
    maxAbsCell,
    totalNetGEX,
    totalCallGEX,
    totalPutGEX,
    totalGrossGEX,
    totalCallOI,
    totalPutOI,
    totalCallVolume,
    totalPutVolume,
    callWall: callWallIdx >= 0 ? activeStrikes[callWallIdx].strike : null,
    putWall: putWallIdx >= 0 ? activeStrikes[putWallIdx].strike : null,
    maxMagnetStrike: maxMagnetIdx >= 0 ? activeStrikes[maxMagnetIdx].strike : null,
    zeroGammaFlip,
    kingNode,
    spotStrikeIndex,
    gammaRegime,
    hasExposureData: totalGrossGEX > 1e-9,
  };
}

/** Formats a GEX value in $M compactly for inside-cell labels. */
export function formatGexCellLabel(val: number): string {
  const abs = Math.abs(val);
  if (abs < 0.005) return '';
  const sign = val < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}B`;
  if (abs >= 100) return `${sign}${Math.round(abs)}`;
  if (abs >= 10) return `${sign}${abs.toFixed(0)}`;
  if (abs >= 1) return `${sign}${abs.toFixed(1)}`;
  return `${sign}${abs.toFixed(2)}`;
}
