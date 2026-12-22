import { compileScalarPredicate, type ScriptDiagnostic } from './script-engine';

export interface ScanRow {
  symbol: string;
  sector: string;
  last: number;
  chg1d: number | null;
  ret21d: number | null;
  ret63d: number | null;
  mom12_1: number | null;
  dist52wHigh: number | null;
  aboveSma50: boolean | null;
  rv21: number | null;
  rv63: number | null;
  garchVol: number | null;
  regime: 0 | 1 | 2 | null;
  regimeFlipped: boolean;
  var99: number | null;
  var99Breach: boolean;
  maxDd1y: number | null;
  amihudZ: number | null;
  beta63: number | null;
  resMomRaw: number | null;
  ivol: number | null;
  atmIv: number | null;
  vrp: number | null;
  zeroGammaDistPct: number | null;
  optionsAvailable: boolean;
  sparkline: number[];
  provenance: 'LIVE' | 'CACHED';
}

export interface EnrichedScanRow extends ScanRow {
  mom12_1Z: number | null;
  resMomZ: number | null;
  lowVolZ: number | null;
  babZ: number | null;
  vrpZ: number | null;
  compositeScore: number | null;
  compositeRank: number | null;
}

export interface FactorWeights {
  resMom: number;
  lowVol: number;
  bab: number;
  vrp: number;
}

export const DEFAULT_FACTOR_WEIGHTS: FactorWeights = {
  resMom: 0.35,
  lowVol: 0.25,
  bab: 0.2,
  vrp: 0.2,
};

export interface ScreenPreset {
  id: string;
  label: string;
  predicate: string;
  description: string;
}

export const SCREEN_PRESETS: ScreenPreset[] = [
  { id: 'all', label: 'ALL UNIVERSE', predicate: '', description: 'Show all scanned constituents.' },
  { id: 'stress', label: 'STRESS REGIME MOVERS', predicate: 'regime == 2', description: 'Tickers currently in high-vol Stress regime.' },
  { id: 'calm_res_mom', label: 'CALM RESIDUAL MOM', predicate: 'resMomZ > 1.0 and regime < 2 and aboveSma50 == 1', description: 'High idiosyncratic momentum in calm uptrends.' },
  { id: 'var_breach', label: '99% VAR BREACH WATCH', predicate: 'var99Breach == 1', description: 'Latest bar breached trailing 250D 99% VaR.' },
  { id: 'rich_vrp_pin', label: 'RICH VRP & GAMMA PIN', predicate: 'vrp > 5 and abs(zeroGammaDistPct) < 0.02', description: 'Elevated volatility risk premium near zero-gamma flip.' },
  { id: 'oversold_dd', label: 'OVERSOLD DRAWDOWN', predicate: 'ret21d < -0.07 and dist52wHigh < -0.15', description: 'Sharp 21D selloff well below 52W highs.' },
];

export interface SectorSummary {
  sector: string;
  count: number;
  medianChg1d: number | null;
  medianRet21d: number | null;
  medianRv21: number | null;
  breadthPct: number | null; // % above 50D SMA
  stressPct: number | null; // % in regime 2
}

export const SCREENER_IDENTIFIERS = new Set<string>([
  'last', 'chg1d', 'ret21d', 'ret63d', 'mom12_1', 'dist52wHigh', 'aboveSma50',
  'rv21', 'rv63', 'garchVol', 'regime', 'regimeFlipped', 'var99', 'var99Breach',
  'maxDd1y', 'amihudZ', 'beta63', 'resMomRaw', 'ivol', 'atmIv', 'vrp', 'zeroGammaDistPct',
  'optionsAvailable', 'mom12_1Z', 'resMomZ', 'lowVolZ', 'babZ', 'vrpZ', 'compositeScore', 'compositeRank',
]);

function isFin(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function median(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

function computeWinsorizedZ(rawValues: (number | null)[], clip = 3.0): (number | null)[] {
  const valid = rawValues.filter(isFin);
  if (valid.length < 2) {
    return rawValues.map(() => null);
  }
  const n = valid.length;
  // Robust mean/std: compute initial MAD/IQR or standard stats then winsorize z-scores cleanly
  const mu = valid.reduce((a, b) => a + b, 0) / n;
  const varSum = valid.reduce((acc, v) => acc + (v - mu) * (v - mu), 0);
  const sd = Math.sqrt(varSum / Math.max(1, n - 1));
  if (sd <= 1e-12) {
    return rawValues.map((v) => (isFin(v) ? 0 : null));
  }
  return rawValues.map((v) => {
    if (!isFin(v)) return null;
    const z = (v - mu) / sd;
    return Math.max(-clip, Math.min(clip, z));
  });
}

/**
 * Enriches raw ScanRows with ±3σ winsorized cross-sectional Z-scores and a composite quant rank.
 * Missing optional factors (e.g., options VRP on NSE tickers) are skipped gracefully without corrupting composite scores.
 */
export function enrichScanRows(
  rows: ScanRow[],
  weights: FactorWeights = DEFAULT_FACTOR_WEIGHTS,
): EnrichedScanRow[] {
  if (rows.length === 0) return [];

  const momZ = computeWinsorizedZ(rows.map((r) => r.mom12_1));
  const resMomZ = computeWinsorizedZ(rows.map((r) => r.resMomRaw));
  const lowVolZ = computeWinsorizedZ(rows.map((r) => (isFin(r.rv21) ? -r.rv21 : null)));
  const babZ = computeWinsorizedZ(rows.map((r) => (isFin(r.beta63) ? -r.beta63 : null)));
  const vrpZ = computeWinsorizedZ(rows.map((r) => r.vrp));

  const enriched: EnrichedScanRow[] = rows.map((r, i) => {
    const components: Array<{ z: number | null; w: number }> = [
      { z: resMomZ[i], w: weights.resMom },
      { z: lowVolZ[i], w: weights.lowVol },
      { z: babZ[i], w: weights.bab },
      { z: vrpZ[i], w: weights.vrp },
    ];
    let wSum = 0;
    let zSum = 0;
    for (const c of components) {
      if (isFin(c.z) && c.w > 0) {
        zSum += c.z * c.w;
        wSum += c.w;
      }
    }
    const compositeScore = wSum > 0 ? zSum / wSum : null;
    return {
      ...r,
      mom12_1Z: momZ[i],
      resMomZ: resMomZ[i],
      lowVolZ: lowVolZ[i],
      babZ: babZ[i],
      vrpZ: vrpZ[i],
      compositeScore,
      compositeRank: null,
    };
  });

  // Assign 1-based dense rank descending by compositeScore
  const rankedIndices = enriched
    .map((r, idx) => ({ idx, score: r.compositeScore }))
    .filter((x): x is { idx: number; score: number } => isFin(x.score))
    .sort((a, b) => b.score - a.score);
  rankedIndices.forEach((item, pos) => {
    enriched[item.idx].compositeRank = pos + 1;
  });

  return enriched;
}

export interface ScreenerFilterOptions {
  sector?: string | null; // null or 'ALL'
  regimes?: Set<0 | 1 | 2>;
  varBreachOnly?: boolean;
  regimeFlipOnly?: boolean;
  aboveSma50Only?: boolean;
  predicate?: string;
}

export function filterScanRows(
  rows: EnrichedScanRow[],
  options: ScreenerFilterOptions,
): { rows: EnrichedScanRow[]; predicateError: ScriptDiagnostic | null } {
  let predicateFn: ((vars: Record<string, number | boolean | null | undefined>) => number) | null = null;
  let predicateError: ScriptDiagnostic | null = null;

  const predTrim = options.predicate?.trim() ?? '';
  if (predTrim.length > 0) {
    const compiled = compileScalarPredicate(predTrim, SCREENER_IDENTIFIERS);
    if (!compiled.ok) {
      predicateError = compiled.error;
      return { rows: [], predicateError };
    }
    predicateFn = compiled.evalRow;
  }

  const out: EnrichedScanRow[] = [];
  for (const r of rows) {
    if (options.sector && options.sector !== 'ALL' && r.sector !== options.sector) continue;
    if (options.regimes && options.regimes.size > 0 && options.regimes.size < 3) {
      if (r.regime === null || !options.regimes.has(r.regime)) continue;
    }
    if (options.varBreachOnly && !r.var99Breach) continue;
    if (options.regimeFlipOnly && !r.regimeFlipped) continue;
    if (options.aboveSma50Only && r.aboveSma50 !== true) continue;

    if (predicateFn) {
      const val = predicateFn({
        last: r.last,
        chg1d: r.chg1d,
        ret21d: r.ret21d,
        ret63d: r.ret63d,
        mom12_1: r.mom12_1,
        dist52wHigh: r.dist52wHigh,
        aboveSma50: r.aboveSma50,
        rv21: r.rv21,
        rv63: r.rv63,
        garchVol: r.garchVol,
        regime: r.regime,
        regimeFlipped: r.regimeFlipped,
        var99: r.var99,
        var99Breach: r.var99Breach,
        maxDd1y: r.maxDd1y,
        amihudZ: r.amihudZ,
        beta63: r.beta63,
        resMomRaw: r.resMomRaw,
        ivol: r.ivol,
        atmIv: r.atmIv,
        vrp: r.vrp,
        zeroGammaDistPct: r.zeroGammaDistPct,
        optionsAvailable: r.optionsAvailable,
        mom12_1Z: r.mom12_1Z,
        resMomZ: r.resMomZ,
        lowVolZ: r.lowVolZ,
        babZ: r.babZ,
        vrpZ: r.vrpZ,
        compositeScore: r.compositeScore,
        compositeRank: r.compositeRank,
      });
      if (!Number.isFinite(val) || val === 0) continue;
    }
    out.push(r);
  }
  return { rows: out, predicateError: null };
}

/**
 * Aggregates constituent telemetry by sector for contagion & breadth monitoring.
 */
export function aggregateBySector(rows: ScanRow[]): SectorSummary[] {
  const buckets = new Map<string, ScanRow[]>();
  for (const r of rows) {
    const key = r.sector || 'Other';
    const arr = buckets.get(key) ?? [];
    arr.push(r);
    buckets.set(key, arr);
  }

  const summaries: SectorSummary[] = [];
  for (const [sector, list] of buckets.entries()) {
    const chg1ds = list.map((r) => r.chg1d).filter(isFin);
    const ret21ds = list.map((r) => r.ret21d).filter(isFin);
    const rv21s = list.map((r) => r.rv21).filter(isFin);
    const smaKnown = list.filter((r) => typeof r.aboveSma50 === 'boolean');
    const regKnown = list.filter((r) => r.regime !== null);

    summaries.push({
      sector,
      count: list.length,
      medianChg1d: median(chg1ds),
      medianRet21d: median(ret21ds),
      medianRv21: median(rv21s),
      breadthPct: smaKnown.length > 0 ? smaKnown.filter((r) => r.aboveSma50 === true).length / smaKnown.length : null,
      stressPct: regKnown.length > 0 ? regKnown.filter((r) => r.regime === 2).length / regKnown.length : null,
    });
  }

  return summaries.sort((a, b) => (b.stressPct ?? -1) - (a.stressPct ?? -1) || b.count - a.count);
}
