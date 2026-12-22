import { clampVariance, isFiniteNum, mean, normalCdf, solveOLS, stdDev } from './stats';

const EPS = 1e-12;

export const FACTOR_KEYS = ['MKT', 'SMB', 'HML', 'MOM', 'QUAL', 'BAB'] as const;
export type FactorKey = (typeof FACTOR_KEYS)[number];

export interface FactorSeriesBundle {
  dates: string[];
  rfDaily: number[];
  factors: Record<FactorKey, number[]>;
}

export interface FactorCoeff {
  key: 'ALPHA' | FactorKey;
  estimate: number; // annualized for ALPHA, beta for factors
  rawEstimate: number; // daily alpha for ALPHA
  seHAC: number;
  tStat: number;
  pValue: number;
  significant5pct: boolean;
}

export interface FactorAttributionResult {
  observations: number;
  alphaAnnualized: number;
  rSquared: number;
  adjRSquared: number;
  systematicVarPct: number;
  idiosyncraticVarPct: number;
  coefficients: FactorCoeff[];
  dates: string[];
  cumulativeActual: number[];
  cumulativeContrib: Record<'ALPHA' | FactorKey | 'RESID', number[]>;
  rollingBetas: Record<FactorKey, (number | null)[]>;
  residuals: number[];
}

function invertMatrix(A: number[][]): number[][] {
  const n = A.length;
  const M: number[][] = A.map((row, i) => {
    const id = new Array<number>(n).fill(0);
    id[i] = 1;
    return [...row, ...id];
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxV = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > maxV) {
        maxV = Math.abs(M[r][col]);
        pivot = r;
      }
    }
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = Math.abs(M[col][col]) < 1e-12 ? 1e-12 : M[col][col];
    for (let j = 0; j < 2 * n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[col][j];
    }
  }
  return M.map((row) => row.slice(n));
}

/** Newey-West HAC covariance matrix for OLS regression errors (lag L = 5). */
export function computeNeweyWestSE(X: number[][], residuals: number[], maxLag = 5): number[] {
  const n = X.length;
  const k = X[0]?.length ?? 0;
  if (n <= k || k === 0) return new Array(k).fill(1);

  const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) XtX[a][b] += X[i][a] * X[i][b];
    }
  }
  for (let a = 0; a < k; a++) XtX[a][a] += 1e-10;
  const XtXInv = invertMatrix(XtX);

  const S: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  // Lag 0
  for (let t = 0; t < n; t++) {
    const e2 = residuals[t] * residuals[t];
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) S[a][b] += e2 * X[t][a] * X[t][b];
    }
  }
  // Bartlett kernel lags 1..L
  const L = Math.min(maxLag, Math.max(1, Math.floor(n / 6)));
  for (let lag = 1; lag <= L; lag++) {
    const w = 1 - lag / (L + 1);
    for (let t = lag; t < n; t++) {
      const ee = residuals[t] * residuals[t - lag];
      for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++) {
          const term = w * ee * (X[t][a] * X[t - lag][b] + X[t - lag][a] * X[t][b]);
          S[a][b] += term;
        }
      }
    }
  }

  // Bread * Meat * Bread
  const tmp: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      let s = 0;
      for (let c = 0; c < k; c++) s += XtXInv[a][c] * S[c][b];
      tmp[a][b] = s;
    }
  }
  const se: number[] = [];
  for (let a = 0; a < k; a++) {
    let diag = 0;
    for (let c = 0; c < k; c++) diag += tmp[a][c] * XtXInv[c][a];
    se.push(Math.sqrt(Math.max(EPS, diag)));
  }
  return se;
}

/** Orthogonalized daily factor proxies from ETF adjusted close series. */
export function buildFactorProxiesFromCloses(
  dates: string[],
  closesMap: Record<string, (number | null)[]>,
  irxPctSeries: (number | null)[],
): FactorSeriesBundle {
  const n = dates.length;
  const retDates: string[] = [];
  const rfDaily: number[] = [];
  const factors: Record<FactorKey, number[]> = {
    MKT: [],
    SMB: [],
    HML: [],
    MOM: [],
    QUAL: [],
    BAB: [],
  };

  const logRet = (sym: string, i: number): number => {
    const arr = closesMap[sym];
    if (!arr) return 0;
    const p0 = arr[i - 1];
    const p1 = arr[i];
    if (!isFiniteNum(p0) || !isFiniteNum(p1) || p0 <= 0 || p1 <= 0) return 0;
    return Math.log(p1 / p0);
  };

  for (let i = 1; i < n; i++) {
    const irxRaw = irxPctSeries[i];
    const rfAnn = isFiniteNum(irxRaw) && irxRaw > 0 && irxRaw < 20 ? irxRaw / 100 : 0.043;
    const rf = rfAnn / 252;
    const spy = logRet('SPY', i);
    const iwm = logRet('IWM', i);
    const iwb = logRet('IWB', i);
    const ive = logRet('IVE', i);
    const ivw = logRet('IVW', i);
    const mtum = logRet('MTUM', i);
    const qual = logRet('QUAL', i);
    const usmv = logRet('USMV', i);

    retDates.push(dates[i]);
    rfDaily.push(rf);
    factors.MKT.push(spy - rf);
    factors.SMB.push(iwm - iwb);
    factors.HML.push(ive - ivw);
    factors.MOM.push(mtum - spy);
    factors.QUAL.push(qual - spy);
    factors.BAB.push(usmv - spy);
  }

  return { dates: retDates, rfDaily, factors };
}

/** Multivariate OLS time-series attribution with Newey-West HAC (lag 5) inference. */
export function runFactorAttribution(
  assetExcessReturns: (number | null)[],
  bundle: FactorSeriesBundle,
  hacLag = 5,
  rollingWin = 63,
): FactorAttributionResult {
  const nRaw = Math.min(assetExcessReturns.length, bundle.dates.length);
  const X: number[][] = [];
  const y: number[] = [];
  const validDates: string[] = [];

  for (let i = 0; i < nRaw; i++) {
    const yi = assetExcessReturns[i];
    if (!isFiniteNum(yi)) continue;
    const row = [1];
    let ok = true;
    for (const k of FACTOR_KEYS) {
      const fv = bundle.factors[k][i];
      if (!isFiniteNum(fv)) {
        ok = false;
        break;
      }
      row.push(fv);
    }
    if (!ok) continue;
    X.push(row);
    y.push(yi);
    validDates.push(bundle.dates[i]);
  }

  const n = y.length;
  const k = 1 + FACTOR_KEYS.length;
  if (n < k + 10) {
    const emptyCum: Record<'ALPHA' | FactorKey | 'RESID', number[]> = {
      ALPHA: [], MKT: [], SMB: [], HML: [], MOM: [], QUAL: [], BAB: [], RESID: [],
    };
    const emptyRoll: Record<FactorKey, (number | null)[]> = {
      MKT: [], SMB: [], HML: [], MOM: [], QUAL: [], BAB: [],
    };
    return {
      observations: n,
      alphaAnnualized: 0,
      rSquared: 0,
      adjRSquared: 0,
      systematicVarPct: 0,
      idiosyncraticVarPct: 100,
      coefficients: [],
      dates: validDates,
      cumulativeActual: [],
      cumulativeContrib: emptyCum,
      rollingBetas: emptyRoll,
      residuals: [],
    };
  }

  const beta = solveOLS(X, y);
  const residuals: number[] = [];
  const fitted: number[] = [];
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (let j = 0; j < k; j++) pred += X[i][j] * beta[j];
    fitted.push(pred);
    residuals.push(y[i] - pred);
  }

  const se = computeNeweyWestSE(X, residuals, hacLag);
  const yMu = mean(y);
  let tss = 0;
  let rss = 0;
  for (let i = 0; i < n; i++) {
    tss += (y[i] - yMu) * (y[i] - yMu);
    rss += residuals[i] * residuals[i];
  }
  const r2 = tss > EPS ? Math.max(0, Math.min(1, 1 - rss / tss)) : 0;
  const adjR2 = n > k ? Math.max(0, Math.min(1, 1 - ((1 - r2) * (n - 1)) / (n - k))) : r2;

  const coefficients: FactorCoeff[] = (['ALPHA', ...FACTOR_KEYS] as const).map((key, idx) => {
    const rawEst = beta[idx];
    const est = key === 'ALPHA' ? rawEst * 252 : rawEst;
    const seVal = se[idx] || 1e-6;
    const tStat = rawEst / seVal;
    const pVal = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(tStat)))));
    return {
      key,
      estimate: est,
      rawEstimate: rawEst,
      seHAC: key === 'ALPHA' ? seVal * 252 : seVal,
      tStat,
      pValue: pVal,
      significant5pct: pVal < 0.05,
    };
  });

  // Cumulative return attribution
  const cumulativeActual: number[] = [];
  const cumulativeContrib: Record<'ALPHA' | FactorKey | 'RESID', number[]> = {
    ALPHA: [], MKT: [], SMB: [], HML: [], MOM: [], QUAL: [], BAB: [], RESID: [],
  };
  let accActual = 0;
  const acc: Record<'ALPHA' | FactorKey | 'RESID', number> = {
    ALPHA: 0, MKT: 0, SMB: 0, HML: 0, MOM: 0, QUAL: 0, BAB: 0, RESID: 0,
  };
  for (let i = 0; i < n; i++) {
    accActual += y[i];
    acc.ALPHA += beta[0];
    FACTOR_KEYS.forEach((fk, idx) => {
      acc[fk] += beta[idx + 1] * X[i][idx + 1];
    });
    acc.RESID += residuals[i];
    cumulativeActual.push(accActual);
    cumulativeContrib.ALPHA.push(acc.ALPHA);
    for (const fk of FACTOR_KEYS) cumulativeContrib[fk].push(acc[fk]);
    cumulativeContrib.RESID.push(acc.RESID);
  }

  // Rolling 63-day factor loadings
  const rollingBetas: Record<FactorKey, (number | null)[]> = {
    MKT: new Array(n).fill(null),
    SMB: new Array(n).fill(null),
    HML: new Array(n).fill(null),
    MOM: new Array(n).fill(null),
    QUAL: new Array(n).fill(null),
    BAB: new Array(n).fill(null),
  };
  if (n >= rollingWin) {
    for (let i = rollingWin - 1; i < n; i++) {
      // Stride 2 for responsiveness if long series, forward fill odd
      if (n > 260 && i % 2 === 1 && i < n - 1) {
        FACTOR_KEYS.forEach((fk) => {
          rollingBetas[fk][i] = rollingBetas[fk][i - 1];
        });
        continue;
      }
      const xWin = X.slice(i - rollingWin + 1, i + 1);
      const yWin = y.slice(i - rollingWin + 1, i + 1);
      const bWin = solveOLS(xWin, yWin);
      FACTOR_KEYS.forEach((fk, idx) => {
        rollingBetas[fk][i] = Number.isFinite(bWin[idx + 1]) ? Math.max(-5, Math.min(5, bWin[idx + 1])) : null;
      });
    }
  }

  const varSys = r2 * 100;
  return {
    observations: n,
    alphaAnnualized: beta[0] * 252,
    rSquared: r2,
    adjRSquared: adjR2,
    systematicVarPct: varSys,
    idiosyncraticVarPct: Math.max(0, 100 - varSys),
    coefficients,
    dates: validDates,
    cumulativeActual,
    cumulativeContrib,
    rollingBetas,
    residuals,
  };
}

export type PeerMetricKey =
  | 'mom12_1'
  | 'resMom'
  | 'high52w'
  | 'bab'
  | 'ivol'
  | 'quality'
  | 'pead'
  | 'optSignal';

export interface PeerRawMetrics {
  symbol: string;
  shortName: string;
  mom12_1: number | null;
  resMom: number | null;
  high52w: number | null;
  bab: number | null; // inverted beta (lower beta = higher BAB)
  ivol: number | null; // inverted idio vol (lower = higher score)
  quality: number | null;
  pead: number | null;
  optSignal: number | null;
}

export interface PeerScorecardRow extends PeerRawMetrics {
  zScores: Record<PeerMetricKey, number>;
  compositeScore: number;
  rank: number;
}

const PEER_KEYS: PeerMetricKey[] = [
  'mom12_1',
  'resMom',
  'high52w',
  'bab',
  'ivol',
  'quality',
  'pead',
  'optSignal',
];

/** Winsorized (±3σ) cross-sectional Z-scores and weighted composite rank table. */
export function scoreCrossSectionalPeers(
  peers: PeerRawMetrics[],
  weights: Record<PeerMetricKey, number>,
): PeerScorecardRow[] {
  if (peers.length === 0) return [];
  const zByKey: Record<PeerMetricKey, number[]> = {
    mom12_1: [], resMom: [], high52w: [], bab: [], ivol: [], quality: [], pead: [], optSignal: [],
  };

  for (const key of PEER_KEYS) {
    const vals = peers.map((p) => p[key]);
    const valid = vals.filter((v): v is number => v !== null && Number.isFinite(v));
    if (valid.length < 2) {
      zByKey[key] = vals.map(() => 0);
      continue;
    }
    const minV = Math.min(...valid);
    const maxV = Math.max(...valid);
    if (!Number.isFinite(minV) || !Number.isFinite(maxV) || maxV - minV < 1e-12) {
      zByKey[key] = vals.map(() => 0);
      continue;
    }
    const mu = mean(valid);
    const rawSd = stdDev(valid);
    if (!Number.isFinite(rawSd) || rawSd < 1e-12) {
      zByKey[key] = vals.map(() => 0);
      continue;
    }
    const sd = Math.sqrt(clampVariance(rawSd * rawSd));
    zByKey[key] = vals.map((v) => {
      if (v === null || !Number.isFinite(v)) return 0;
      return Math.max(-3, Math.min(3, (v - mu) / sd));
    });
  }

  const wSum = PEER_KEYS.reduce((s, k) => s + Math.max(0, weights[k] ?? 0), 0) || 1;
  const rows: PeerScorecardRow[] = peers.map((p, idx) => {
    const zScores = {} as Record<PeerMetricKey, number>;
    let comp = 0;
    for (const k of PEER_KEYS) {
      zScores[k] = zByKey[k][idx];
      comp += (Math.max(0, weights[k] ?? 0) / wSum) * zScores[k];
    }
    return { ...p, zScores, compositeScore: comp, rank: 1 };
  });

  const sorted = [...rows].sort((a, b) => b.compositeScore - a.compositeScore);
  sorted.forEach((r, i) => {
    r.rank = i + 1;
  });
  return sorted;
}
