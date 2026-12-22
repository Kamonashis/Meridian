import { cleanNumbers, mean, normalCdf, solveOLS, stdDev, variance } from './stats';
import type { OHLCVBar } from './types';

export type PairBasis = 'log' | 'level';
export type PairEngineMode = 'kalman' | 'rolling_ols';

export interface AlignedPairSeries {
  dates: string[];
  rawY: number[];
  rawX: number[];
  y: number[];
  x: number[];
  nObs: number;
}

export interface EngleGrangerResult {
  nObs: number;
  alpha: number;
  beta: number;
  rSquared: number;
  residualStd: number;
  adfStat: number;
  lagsUsed: number;
  icCriterion: 'bic' | 'aic';
  critical1pct: number;
  critical5pct: number;
  critical10pct: number;
  pValueApprox: number;
  pValueBand: '< 0.01' | '0.01 - 0.05' | '0.05 - 0.10' | '> 0.10';
  cointegrated5pct: boolean;
  verdict: 'COINTEGRATED' | 'NOT COINTEGRATED';
  residuals: number[];
}

export interface JohansenResult {
  nObs: number;
  lagOrder: number;
  eigenvalues: [number, number];
  traceStats: [number, number]; // [r=0, r<=1]
  maxEigenStats: [number, number]; // [r=0, r<=1]
  traceCrit90: [number, number];
  traceCrit95: [number, number];
  traceCrit99: [number, number];
  maxCrit90: [number, number];
  maxCrit95: [number, number];
  maxCrit99: [number, number];
  rank95: 0 | 1 | 2;
  normalizedBeta: number; // cointegrating vector [1, -beta]
  cointegrated95: boolean;
}

export interface OrnsteinUhlenbeckResult {
  theta: number;
  intercept: number;
  kappa: number;
  muEq: number;
  halfLifeBars: number | null;
  rSquared: number;
  isMeanReverting: boolean;
}

export interface KalmanPairResult {
  dates: string[];
  alpha: number[];
  beta: number[];
  betaStd: number[];
  spread: number[]; // ex-ante innovation e_t = y_t - (alpha_{t|t-1} + beta_{t|t-1} x_t)
  filteredSpread: number[]; // posterior spread y_t - (alpha_{t|t} + beta_{t|t} x_t)
  forecastStd: number[]; // sqrt(S_t)
  zScore: number[]; // ex-ante innovation z-score e_t / sqrt(S_t)
  obsNoiseVar: number[];
  minCovarianceEig: number;
  allSpd: boolean;
  latestAlpha: number;
  latestBeta: number;
  latestBetaStd: number;
}

export type HurstRegime = 'MEAN-REVERTING' | 'RANDOM WALK' | 'TRENDING';

export interface HurstResult {
  hurstRS: number;
  hurstDFA: number;
  hurstComposite: number;
  regime: HurstRegime;
  nIncrements: number;
  scalesUsed: number;
}

export interface VarianceRatioRow {
  q: number;
  vr: number;
  zStatRobust: number;
  pValue: number;
  significant5pct: boolean;
}

export interface RecursiveCusumResult {
  dates: string[];
  cusum: (number | null)[];
  upperBound5pct: (number | null)[];
  lowerBound5pct: (number | null)[];
  cusumSq: (number | null)[];
  cusumSqExpected: (number | null)[];
  cusumSqUpper5pct: (number | null)[];
  cusumSqLower5pct: (number | null)[];
  cusumBreached: boolean;
  cusumSqBreached: boolean;
  maxAbsCusumRatio: number;
}

export interface StructuralBreakPoint {
  index: number;
  date: string;
  fStat: number;
  significant5pct: boolean;
  preAlpha: number;
  preBeta: number;
  postAlpha: number;
  postBeta: number;
}

export interface StructuralBreakResult {
  breaks: StructuralBreakPoint[];
  supFSeries: (number | null)[];
  maxSupF: number;
  critical5pct: number; // Andrews (1993) 15% trim, k=2 => 11.79
  critical1pct: number; // 15.51
  hasBreak5pct: boolean;
}

export interface PairsTradeRecord {
  entryIndex: number;
  exitIndex: number;
  entryDate: string;
  exitDate: string;
  side: 'LONG SPREAD' | 'SHORT SPREAD';
  entryZ: number;
  exitZ: number;
  entryBeta: number;
  barsHeld: number;
  netReturn: number;
  reason: 'MEAN_REV' | 'STOP_LOSS' | 'EOD';
}

export interface PairsBacktestConfig {
  entryZ: number;
  exitZ: number;
  stopZ: number;
  costBps: number;
  rollingWindow?: number;
}

export interface PairsBacktestResult {
  engine: PairEngineMode;
  dates: string[];
  zScores: (number | null)[];
  betasUsed: (number | null)[];
  positions: number[]; // -1, 0, +1 held during step
  stepReturns: number[];
  equityCurve: number[]; // starts at 1.0
  trades: PairsTradeRecord[];
  totalReturn: number;
  cagr: number;
  sharpe: number;
  maxDrawdown: number;
  winRate: number;
  tradeCount: number;
  avgHoldingDays: number;
  totalCostDrag: number;
}

export interface PairsAnalysisSummary {
  aligned: AlignedPairSeries;
  engleGranger: EngleGrangerResult;
  johansen: JohansenResult;
  ornsteinUhlenbeck: OrnsteinUhlenbeckResult;
  kalman: KalmanPairResult;
  rollingOlsBeta: (number | null)[];
  hurst: HurstResult;
  rollingHurst126: (number | null)[];
  varianceRatio: VarianceRatioRow[];
  cusum: RecursiveCusumResult;
  structuralBreaks: StructuralBreakResult;
  backtestKalman: PairsBacktestResult;
  backtestRollingOls: PairsBacktestResult;
}

const EPS = 1e-12;

function barKey(time: string, isIntraday: boolean): string {
  return isIntraday ? time : time.slice(0, 10);
}

/**
 * Inner-joins two asset bar arrays on aligned timestamps/dates and maps to log-price or level basis.
 */
export function alignPairSeries(
  barsY: OHLCVBar[],
  barsX: OHLCVBar[],
  basis: PairBasis = 'log',
): AlignedPairSeries {
  const isIntraday =
    barsY.some((b) => b.time.length > 10 && b.time.includes(':')) ||
    barsX.some((b) => b.time.length > 10 && b.time.includes(':'));

  const mapX = new Map<string, { ts: number; price: number }>();
  for (const b of barsX) {
    const p = b.adjClose > 0 ? b.adjClose : b.splitAdjClose;
    if (!Number.isFinite(p) || p <= 0) continue;
    mapX.set(barKey(b.time, isIntraday), { ts: b.timestamp, price: p });
  }

  const joined: { date: string; ts: number; py: number; px: number }[] = [];
  const seen = new Set<string>();
  for (const b of barsY) {
    const k = barKey(b.time, isIntraday);
    if (seen.has(k)) continue;
    const py = b.adjClose > 0 ? b.adjClose : b.splitAdjClose;
    if (!Number.isFinite(py) || py <= 0) continue;
    const hitX = mapX.get(k);
    if (!hitX) continue;
    seen.add(k);
    joined.push({ date: k, ts: b.timestamp, py, px: hitX.price });
  }

  joined.sort((a, b) => a.ts - b.ts);

  const dates: string[] = [];
  const rawY: number[] = [];
  const rawX: number[] = [];
  const y: number[] = [];
  const x: number[] = [];

  for (const row of joined) {
    dates.push(row.date);
    rawY.push(row.py);
    rawX.push(row.px);
    y.push(basis === 'log' ? Math.log(row.py) : row.py);
    x.push(basis === 'log' ? Math.log(row.px) : row.px);
  }

  return { dates, rawY, rawX, y, x, nObs: dates.length };
}

function solve2x2(A: [[number, number], [number, number]], b: [number, number]): [number, number] {
  const det = A[0][0] * A[1][1] - A[0][1] * A[1][0];
  if (Math.abs(det) < 1e-14) return [0, 0];
  return [
    (b[0] * A[1][1] - A[0][1] * b[1]) / det,
    (A[0][0] * b[1] - b[0] * A[1][0]) / det,
  ];
}

function simpleOlsXY(x: number[], y: number[]): { alpha: number; beta: number; rSquared: number; residuals: number[] } {
  const n = Math.min(x.length, y.length);
  if (n < 3) return { alpha: 0, beta: 0, rSquared: 0, residuals: [] };
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const beta = sxx > EPS ? sxy / sxx : 0;
  const alpha = my - beta * mx;
  const residuals = new Array<number>(n);
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const res = y[i] - alpha - beta * x[i];
    residuals[i] = res;
    rss += res * res;
  }
  const rSquared = syy > EPS ? Math.max(0, Math.min(1, 1 - rss / syy)) : 0;
  return { alpha, beta, rSquared, residuals };
}

function invertSymmetricMatrix(A: number[][]): number[][] {
  const k = A.length;
  const M = A.map((row, i) => [
    ...row,
    ...Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)),
  ]);
  for (let col = 0; col < k; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < k; r++) {
      if (Math.abs(M[r][col]) > maxVal) {
        maxVal = Math.abs(M[r][col]);
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-14) continue;
    for (let j = 0; j < 2 * k; j++) M[col][j] /= diag;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = 0; j < 2 * k; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row.slice(k));
}

function mackinnon2VarCrit(T: number, pct: 1 | 5 | 10): number {
  const n = Math.max(20, T);
  // MacKinnon (2010) Table 2 response surfaces for N=2, constant in cointegrating regression, no trend:
  // c(T) = beta_inf + beta_1 / T + beta_2 / T^2
  const coeffs =
    pct === 1
      ? [-3.89644, -10.9519, -22.527]
      : pct === 5
        ? [-3.33613, -6.1101, -6.823]
        : [-3.04621, -4.2400, -2.720];
  return coeffs[0] + coeffs[1] / n + coeffs[2] / (n * n);
}

/**
 * Engle-Granger Two-Step Cointegration Test:
 * 1) OLS y_t = alpha + beta x_t + u_t
 * 2) Zero-intercept ADF test on residual spread u_t with BIC/AIC lag selection in [0, 6],
 *    evaluated against MacKinnon (2010) 2-variable response surface critical values.
 */
export function runEngleGrangerTest(
  y: number[],
  x: number[],
  ic: 'bic' | 'aic' = 'bic',
): EngleGrangerResult {
  const n = Math.min(y.length, x.length);
  const yc = y.slice(0, n);
  const xc = x.slice(0, n);
  const { alpha, beta, rSquared, residuals } = simpleOlsXY(xc, yc);

  const c1 = mackinnon2VarCrit(n, 1);
  const c5 = mackinnon2VarCrit(n, 5);
  const c10 = mackinnon2VarCrit(n, 10);

  if (n < 25) {
    return {
      nObs: n,
      alpha,
      beta,
      rSquared,
      residualStd: residuals.length > 1 ? stdDev(residuals) : 0,
      adfStat: 0,
      lagsUsed: 0,
      icCriterion: ic,
      critical1pct: c1,
      critical5pct: c5,
      critical10pct: c10,
      pValueApprox: 1,
      pValueBand: '> 0.10',
      cointegrated5pct: false,
      verdict: 'NOT COINTEGRATED',
      residuals,
    };
  }

  const du: number[] = [];
  for (let t = 1; t < n; t++) du.push(residuals[t] - residuals[t - 1]);

  const maxLag = Math.min(6, Math.max(0, Math.floor((n - 15) / 4)));
  let bestP = 0;
  let bestScore = Infinity;
  let bestStat = 0;

  // Compare models across identical sample start = maxLag so AIC/BIC lag order selection is valid
  const startIdx = maxLag;
  const rows = du.length - startIdx;
  if (rows >= 10) {
    for (let p = 0; p <= maxLag; p++) {
      const X: number[][] = [];
      const target: number[] = [];
      for (let t = startIdx; t < du.length; t++) {
        // du[t] = residuals[t+1] - residuals[t], so lagged residual level is residuals[t]
        const row: number[] = [residuals[t]];
        for (let j = 1; j <= p; j++) {
          row.push(du[t - j]);
        }
        X.push(row);
        target.push(du[t]);
      }

      const coef = solveOLS(X, target);
      const k = coef.length;
      let rss = 0;
      const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
      for (let i = 0; i < rows; i++) {
        let pred = 0;
        for (let j = 0; j < k; j++) {
          pred += X[i][j] * coef[j];
          for (let l = 0; l < k; l++) XtX[j][l] += X[i][j] * X[i][l];
        }
        const err = target[i] - pred;
        rss += err * err;
      }
      for (let j = 0; j < k; j++) XtX[j][j] += 1e-12;
      const inv = invertSymmetricMatrix(XtX);
      const sigma2 = Math.max(rss / Math.max(1, rows - k), EPS);
      const seGamma = Math.sqrt(Math.max(sigma2 * Math.max(inv[0]?.[0] ?? 1e-12, 1e-12), 1e-14));
      const tStat = coef[0] / seGamma;

      const llPenalty = ic === 'bic' ? k * Math.log(rows) : 2 * k;
      const score = rows * Math.log(Math.max(rss / rows, EPS)) + llPenalty;
      if (score < bestScore && Number.isFinite(tStat)) {
        bestScore = score;
        bestP = p;
        bestStat = tStat;
      }
    }

    // Re-estimate chosen lag p on maximum available rows [bestP .. du.length-1]
    const Xfull: number[][] = [];
    const targetFull: number[] = [];
    for (let t = bestP; t < du.length; t++) {
      const row: number[] = [residuals[t]];
      for (let j = 1; j <= bestP; j++) row.push(du[t - j]);
      Xfull.push(row);
      targetFull.push(du[t]);
    }
    const coefFull = solveOLS(Xfull, targetFull);
    const k = coefFull.length;
    const rowsFull = targetFull.length;
    let rss = 0;
    const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < rowsFull; i++) {
      let pred = 0;
      for (let j = 0; j < k; j++) {
        pred += Xfull[i][j] * coefFull[j];
        for (let l = 0; l < k; l++) XtX[j][l] += Xfull[i][j] * Xfull[i][l];
      }
      const err = targetFull[i] - pred;
      rss += err * err;
    }
    for (let j = 0; j < k; j++) XtX[j][j] += 1e-12;
    const inv = invertSymmetricMatrix(XtX);
    const sigma2 = Math.max(rss / Math.max(1, rowsFull - k), EPS);
    const seGamma = Math.sqrt(Math.max(sigma2 * Math.max(inv[0]?.[0] ?? 1e-12, 1e-12), 1e-14));
    const statFull = coefFull[0] / seGamma;
    if (Number.isFinite(statFull)) bestStat = statFull;
  }

  let pValueBand: EngleGrangerResult['pValueBand'] = '> 0.10';
  let pValueApprox = 0.25;
  if (bestStat <= c1) {
    pValueBand = '< 0.01';
    pValueApprox = Math.max(0.0001, 0.01 * Math.exp((bestStat - c1) * 1.2));
  } else if (bestStat <= c5) {
    pValueBand = '0.01 - 0.05';
    pValueApprox = 0.01 + ((bestStat - c1) / Math.max(1e-6, c5 - c1)) * 0.04;
  } else if (bestStat <= c10) {
    pValueBand = '0.05 - 0.10';
    pValueApprox = 0.05 + ((bestStat - c5) / Math.max(1e-6, c10 - c5)) * 0.05;
  } else {
    pValueBand = '> 0.10';
    pValueApprox = Math.min(0.99, 0.10 + Math.max(0, (bestStat - c10) * 0.28));
  }

  const cointegrated5pct = bestStat < c5;
  return {
    nObs: n,
    alpha,
    beta,
    rSquared,
    residualStd: residuals.length > 1 ? stdDev(residuals) : 0,
    adfStat: bestStat,
    lagsUsed: bestP,
    icCriterion: ic,
    critical1pct: c1,
    critical5pct: c5,
    critical10pct: c10,
    pValueApprox,
    pValueBand,
    cointegrated5pct,
    verdict: cointegrated5pct ? 'COINTEGRATED' : 'NOT COINTEGRATED',
    residuals,
  };
}

function mul2x2(A: [[number, number], [number, number]], B: [[number, number], [number, number]]): [[number, number], [number, number]] {
  return [
    [A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]],
    [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]],
  ];
}

function inv2x2(A: [[number, number], [number, number]]): [[number, number], [number, number]] {
  const det = A[0][0] * A[1][1] - A[0][1] * A[1][0];
  const safeDet = Math.abs(det) > 1e-14 ? det : det >= 0 ? 1e-14 : -1e-14;
  return [
    [A[1][1] / safeDet, -A[0][1] / safeDet],
    [-A[1][0] / safeDet, A[0][0] / safeDet],
  ];
}

/**
 * Bivariate Johansen Trace & Max-Eigenvalue Cointegration Test (k = 2, Case 3 unrestricted intercept).
 * Solves the 2x2 generalized eigenvalue problem via Cholesky whitening S_11 = L L^T + ridge 1e-10 I.
 */
export function runJohansenTest(
  y: number[],
  x: number[],
  lagOrder: 1 | 2 = 1,
): JohansenResult {
  const n = Math.min(y.length, x.length);
  const traceCrit90: [number, number] = [13.43, 2.71];
  const traceCrit95: [number, number] = [15.49, 3.84];
  const traceCrit99: [number, number] = [19.94, 6.63];
  const maxCrit90: [number, number] = [12.30, 2.71];
  const maxCrit95: [number, number] = [14.26, 3.84];
  const maxCrit99: [number, number] = [18.52, 6.63];

  if (n < 25) {
    return {
      nObs: n,
      lagOrder,
      eigenvalues: [0, 0],
      traceStats: [0, 0],
      maxEigenStats: [0, 0],
      traceCrit90,
      traceCrit95,
      traceCrit99,
      maxCrit90,
      maxCrit95,
      maxCrit99,
      rank95: 0,
      normalizedBeta: 1,
      cointegrated95: false,
    };
  }

  const start = lagOrder;
  const rows = n - start;
  const W: number[][] = [];
  const dY: number[] = [];
  const dX: number[] = [];
  const yLag: number[] = [];
  const xLag: number[] = [];

  for (let t = start; t < n; t++) {
    dY.push(y[t] - y[t - 1]);
    dX.push(x[t] - x[t - 1]);
    yLag.push(y[t - 1]);
    xLag.push(x[t - 1]);
    const wRow = [1];
    if (lagOrder === 2) {
      wRow.push(y[t - 1] - y[t - 2], x[t - 1] - x[t - 2]);
    }
    W.push(wRow);
  }

  const partialOut = (target: number[]): number[] => {
    const b = solveOLS(W, target);
    const res = new Array<number>(rows);
    for (let i = 0; i < rows; i++) {
      let pred = 0;
      for (let j = 0; j < b.length; j++) pred += W[i][j] * b[j];
      res[i] = target[i] - pred;
    }
    return res;
  };

  const r0y = partialOut(dY);
  const r0x = partialOut(dX);
  const r1y = partialOut(yLag);
  const r1x = partialOut(xLag);

  const S00: [[number, number], [number, number]] = [[1e-10, 0], [0, 1e-10]];
  const S11: [[number, number], [number, number]] = [[1e-10, 0], [0, 1e-10]];
  const S01: [[number, number], [number, number]] = [[0, 0], [0, 0]];

  for (let i = 0; i < rows; i++) {
    S00[0][0] += (r0y[i] * r0y[i]) / rows;
    S00[0][1] += (r0y[i] * r0x[i]) / rows;
    S00[1][0] += (r0x[i] * r0y[i]) / rows;
    S00[1][1] += (r0x[i] * r0x[i]) / rows;

    S11[0][0] += (r1y[i] * r1y[i]) / rows;
    S11[0][1] += (r1y[i] * r1x[i]) / rows;
    S11[1][0] += (r1x[i] * r1y[i]) / rows;
    S11[1][1] += (r1x[i] * r1x[i]) / rows;

    S01[0][0] += (r0y[i] * r1y[i]) / rows;
    S01[0][1] += (r0y[i] * r1x[i]) / rows;
    S01[1][0] += (r0x[i] * r1y[i]) / rows;
    S01[1][1] += (r0x[i] * r1x[i]) / rows;
  }

  const S10: [[number, number], [number, number]] = [
    [S01[0][0], S01[1][0]],
    [S01[0][1], S01[1][1]],
  ];

  // Symmetric Cholesky of S11 = L L^T
  const l00 = Math.sqrt(Math.max(1e-12, S11[0][0]));
  const l10 = S11[1][0] / l00;
  const l11 = Math.sqrt(Math.max(1e-12, S11[1][1] - l10 * l10));
  const invL: [[number, number], [number, number]] = [
    [1 / l00, 0],
    [-l10 / (l00 * l11), 1 / l11],
  ];
  const invLT: [[number, number], [number, number]] = [
    [invL[0][0], invL[1][0]],
    [invL[0][1], invL[1][1]],
  ];

  const invS00 = inv2x2(S00);
  const M = mul2x2(mul2x2(invL, mul2x2(S10, mul2x2(invS00, S01))), invLT);

  // Closed-form 2x2 symmetric eigendecomposition
  const a = M[0][0];
  const b = 0.5 * (M[0][1] + M[1][0]);
  const d = M[1][1];
  const tr = a + d;
  const diff = a - d;
  const disc = Math.sqrt(Math.max(0, diff * diff + 4 * b * b));
  const lam1Raw = 0.5 * (tr + disc);
  const lam2Raw = 0.5 * (tr - disc);
  const lam1 = Math.max(0, Math.min(1 - 1e-10, lam1Raw));
  const lam2 = Math.max(0, Math.min(1 - 1e-10, lam2Raw));

  // Primary eigenvector of M for lam1
  let v1: [number, number];
  if (Math.abs(b) > 1e-12) {
    v1 = [lam1Raw - d, b];
  } else {
    v1 = a >= d ? [1, 0] : [0, 1];
  }
  const cointVec: [number, number] = [
    invLT[0][0] * v1[0] + invLT[0][1] * v1[1],
    invLT[1][0] * v1[0] + invLT[1][1] * v1[1],
  ];
  const normalizedBeta = Math.abs(cointVec[0]) > 1e-10 ? -cointVec[1] / cointVec[0] : 1;

  const trace0 = -rows * (Math.log(1 - lam1) + Math.log(1 - lam2));
  const trace1 = -rows * Math.log(1 - lam2);
  const max0 = -rows * Math.log(1 - lam1);
  const max1 = -rows * Math.log(1 - lam2);

  let rank95: 0 | 1 | 2 = 0;
  if (trace0 > traceCrit95[0]) {
    rank95 = trace1 > traceCrit95[1] ? 2 : 1;
  }

  return {
    nObs: rows,
    lagOrder,
    eigenvalues: [lam1, lam2],
    traceStats: [trace0, trace1],
    maxEigenStats: [max0, max1],
    traceCrit90,
    traceCrit95,
    traceCrit99,
    maxCrit90,
    maxCrit95,
    maxCrit99,
    rank95,
    normalizedBeta,
    cointegrated95: rank95 >= 1,
  };
}

/**
 * Fits discrete Ornstein-Uhlenbeck spread dynamics: Delta s_t = c + theta s_{t-1} + eta_t.
 */
export function fitOrnsteinUhlenbeckHalfLife(spread: number[]): OrnsteinUhlenbeckResult {
  const valid = cleanNumbers(spread);
  if (valid.length < 10) {
    return {
      theta: 0,
      intercept: 0,
      kappa: 0,
      muEq: 0,
      halfLifeBars: null,
      rSquared: 0,
      isMeanReverting: false,
    };
  }
  const xLag: number[] = [];
  const ds: number[] = [];
  for (let t = 1; t < valid.length; t++) {
    xLag.push(valid[t - 1]);
    ds.push(valid[t] - valid[t - 1]);
  }
  const { alpha, beta: theta, rSquared } = simpleOlsXY(xLag, ds);
  const isMeanReverting = theta < -1e-6;
  let kappa = 0;
  let halfLifeBars: number | null = null;
  if (isMeanReverting) {
    if (1 + theta > 1e-6) {
      kappa = -Math.log(1 + theta);
      halfLifeBars = Math.log(2) / kappa;
    } else {
      kappa = -theta;
      halfLifeBars = Math.log(2) / kappa;
    }
  }
  const muEq = Math.abs(theta) > 1e-8 ? -alpha / theta : mean(valid);

  return {
    theta,
    intercept: alpha,
    kappa,
    muEq,
    halfLifeBars,
    rSquared,
    isMeanReverting,
  };
}

/**
 * Adaptive 2-State Kalman Filter for dynamic spread hedge ratio [alpha_t, beta_t]^T.
 * Enforces Joseph-form covariance update P_{t|t} = (I - K_t F_t) P_{t|t-1} (I - K_t F_t)^T + R K_t K_t^T
 * with strict symmetrization so P_{t|t} remains Symmetric Positive Definite at every bar.
 */
export function runKalmanPairFilter(
  dates: string[],
  y: number[],
  x: number[],
  delta = 1e-4,
): KalmanPairResult {
  const n = Math.min(dates.length, y.length, x.length);
  const clampedDelta = Math.max(1e-7, Math.min(0.05, delta));

  const alphaArr = new Array<number>(n);
  const betaArr = new Array<number>(n);
  const betaStdArr = new Array<number>(n);
  const spreadArr = new Array<number>(n);
  const filteredSpreadArr = new Array<number>(n);
  const forecastStdArr = new Array<number>(n);
  const zScoreArr = new Array<number>(n);
  const obsNoiseArr = new Array<number>(n);

  if (n === 0) {
    return {
      dates: [],
      alpha: [],
      beta: [],
      betaStd: [],
      spread: [],
      filteredSpread: [],
      forecastStd: [],
      zScore: [],
      obsNoiseVar: [],
      minCovarianceEig: 0,
      allSpd: true,
      latestAlpha: 0,
      latestBeta: 1,
      latestBetaStd: 0,
    };
  }

  // Causal initial scale estimate for observation variance R (unit-invariant for log vs level prices)
  let R = 1e-3;
  if (n >= 2) {
    const initDiffs: number[] = [];
    for (let i = 1; i < Math.min(15, n); i++) {
      initDiffs.push(y[i] - y[i - 1]);
    }
    const vInit = variance(initDiffs, 0);
    R = Math.max(1e-6, vInit * 0.5);
  }

  // Diffuse uninformative prior with zero look-ahead
  let theta0 = 0;
  let theta1 = 0;
  let P00 = 10.0;
  let P01 = 0.0;
  let P11 = 10.0;
  let minEig = Infinity;
  let shock = 0;
  const deltaRatio = clampedDelta / Math.max(1e-6, 1 - clampedDelta);

  for (let t = 0; t < n; t++) {
    const F0 = 1;
    const F1 = x[t];

    // 1. Ex-ante prediction error & Mahalanobis shock detection (strictly causal)
    const yHat = F0 * theta0 + F1 * theta1;
    const e = y[t] - yHat;
    const nisObs = (e * e) / Math.max(1e-12, R);
    if (t >= 10 && nisObs > 25) {
      shock = 1.0;
    } else {
      shock *= 0.91;
    }

    // 2. Unit-invariant process noise Q_t scaled to R and regressor scale F1^2,
    // with causal adaptive forgetting strictly on detected regime breaks
    const forget = shock > 0.05 ? Math.max(0.76, 1 - 0.22 * shock) : 1.0;
    const q00 = deltaRatio * Math.max(1e-6, R) * 10;
    const q11 = deltaRatio * Math.max(1e-8, R / Math.max(1, F1 * F1)) * 10;
    let p00Pred = P00 / forget + q00;
    const p01Pred = P01 / forget;
    let p11Pred = P11 / forget + q11;
    if (t >= 10 && shock === 1.0) {
      p00Pred += 0.5;
      p11Pred += 0.5;
    }

    // 3. Innovation variance S_t = F_t P_{t|t-1} F_t^T + R_t
    const fp0 = p00Pred * F0 + p01Pred * F1;
    const fp1 = p01Pred * F0 + p11Pred * F1;
    const fpf = fp0 * F0 + fp1 * F1;
    const S = Math.max(1e-12, fpf + R);
    const sqrtS = Math.sqrt(S);
    const z = e / sqrtS;

    // 4. Kalman gain K_t = P_{t|t-1} F_t^T / S_t
    const K0 = fp0 / S;
    const K1 = fp1 / S;

    const prevBeta = theta1;
    // 5. State update
    theta0 = theta0 + K0 * e;
    theta1 = theta1 + K1 * e;

    // 6. Joseph-form covariance update: M P M^T + R K K^T
    // M = I - K F = [[1 - K0*F0, -K0*F1], [-K1*F0, 1 - K1*F1]]
    const m00 = 1 - K0 * F0;
    const m01 = -K0 * F1;
    const m10 = -K1 * F0;
    const m11 = 1 - K1 * F1;

    // MP = M * P_pred
    const mp00 = m00 * p00Pred + m01 * p01Pred;
    const mp01 = m00 * p01Pred + m01 * p11Pred;
    const mp10 = m10 * p00Pred + m11 * p01Pred;
    const mp11 = m10 * p01Pred + m11 * p11Pred;

    // MP * M^T + R * K K^T
    const next00 = mp00 * m00 + mp01 * m01 + R * K0 * K0;
    const next01 = mp00 * m10 + mp01 * m11 + R * K0 * K1;
    const next10 = mp10 * m00 + mp11 * m01 + R * K1 * K0;
    const next11 = mp10 * m10 + mp11 * m11 + R * K1 * K1;

    // Strict symmetrization
    P00 = Math.max(1e-12, next00);
    P01 = 0.5 * (next01 + next10);
    P11 = Math.max(1e-12, next11);

    // Track minimum eigenvalue of 2x2 covariance matrix
    const trace = P00 + P11;
    const dDiff = P00 - P11;
    const eigMin = 0.5 * (trace - Math.sqrt(dDiff * dDiff + 4 * P01 * P01));
    if (eigMin < minEig) minEig = eigMin;

    const postRes = y[t] - (theta0 + theta1 * x[t]);
    // Causal unbiased first-difference measurement noise estimator:
    // Delta(y) - beta_{t-1} Delta(x) approx Delta(eps), Var = 2 * R
    if (t >= 5) {
      const dErr = (y[t] - y[t - 1]) - prevBeta * (x[t] - x[t - 1]);
      const instR = Math.max(1e-7, 0.5 * dErr * dErr);
      const clipped = Math.max(0.1 * R, Math.min(9.0 * R, instR));
      R = Math.max(1e-7, 0.96 * R + 0.04 * clipped);
    }

    alphaArr[t] = theta0;
    betaArr[t] = theta1;
    betaStdArr[t] = Math.sqrt(Math.max(1e-14, P11));
    spreadArr[t] = e;
    filteredSpreadArr[t] = postRes;
    forecastStdArr[t] = sqrtS;
    zScoreArr[t] = z;
    obsNoiseArr[t] = R;
  }

  return {
    dates: dates.slice(0, n),
    alpha: alphaArr,
    beta: betaArr,
    betaStd: betaStdArr,
    spread: spreadArr,
    filteredSpread: filteredSpreadArr,
    forecastStd: forecastStdArr,
    zScore: zScoreArr,
    obsNoiseVar: obsNoiseArr,
    minCovarianceEig: Number.isFinite(minEig) ? minEig : 0,
    allSpd: Number.isFinite(minEig) && minEig > 0,
    latestAlpha: alphaArr[n - 1],
    latestBeta: betaArr[n - 1],
    latestBetaStd: betaStdArr[n - 1],
  };
}

/**
 * Computes causal Rolling OLS hedge ratio beta_t using trailing `window` bars [t - window, t - 1] (zero look-ahead).
 */
export function computeRollingOlsHedgeRatio(
  y: number[],
  x: number[],
  window = 63,
): { alpha: (number | null)[]; beta: (number | null)[]; zScore: (number | null)[] } {
  const n = Math.min(y.length, x.length);
  const w = Math.max(15, window);
  const alphaOut: (number | null)[] = new Array(n).fill(null);
  const betaOut: (number | null)[] = new Array(n).fill(null);
  const zOut: (number | null)[] = new Array(n).fill(null);

  for (let t = w; t < n; t++) {
    const xs = x.slice(t - w, t);
    const ys = y.slice(t - w, t);
    const fit = simpleOlsXY(xs, ys);
    const muRes = mean(fit.residuals);
    const sdRes = stdDev(fit.residuals);
    const curSpread = y[t] - (fit.alpha + fit.beta * x[t]);
    alphaOut[t] = fit.alpha;
    betaOut[t] = fit.beta;
    zOut[t] = sdRes > 1e-9 ? (curSpread - muRes) / sdRes : 0;
  }

  return { alpha: alphaOut, beta: betaOut, zScore: zOut };
}

function buildHurstScales(n: number): number[] {
  const minS = 6;
  const maxS = Math.max(minS + 2, Math.floor(n / 4));
  const raw = new Set<number>();
  const numPts = 10;
  for (let i = 0; i < numPts; i++) {
    const s = Math.round(minS * Math.pow(maxS / minS, i / (numPts - 1)));
    if (s >= minS && s <= maxS) raw.add(s);
  }
  return Array.from(raw).sort((a, b) => a - b);
}

/**
 * Estimates Hurst Exponent via Rescaled Range (R/S) and Detrended Fluctuation Analysis (DFA-1)
 * on stationary increments (returns or spread changes).
 */
export function computeHurstFromIncrements(increments: number[]): HurstResult {
  const valid = cleanNumbers(increments);
  const n = valid.length;
  if (n < 32) {
    return {
      hurstRS: 0.5,
      hurstDFA: 0.5,
      hurstComposite: 0.5,
      regime: 'RANDOM WALK',
      nIncrements: n,
      scalesUsed: 0,
    };
  }

  const scales = buildHurstScales(n);
  if (scales.length < 3) {
    return {
      hurstRS: 0.5,
      hurstDFA: 0.5,
      hurstComposite: 0.5,
      regime: 'RANDOM WALK',
      nIncrements: n,
      scalesUsed: scales.length,
    };
  }

  // Integrated demeaned profile for DFA-1: Y(k) = sum_{i=0..k} (r_i - r_bar)
  const muAll = mean(valid);
  const profile = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += valid[i] - muAll;
    profile[i] = acc;
  }

  const logScalesRS: number[] = [];
  const logRS: number[] = [];
  const logScalesDFA: number[] = [];
  const logF: number[] = [];

  for (const m of scales) {
    const blocks = Math.floor(n / m);
    if (blocks < 2) continue;

    // R/S
    let rsSum = 0;
    let rsCount = 0;
    for (let b = 0; b < blocks; b++) {
      const start = b * m;
      let blockMean = 0;
      for (let i = 0; i < m; i++) blockMean += valid[start + i];
      blockMean /= m;

      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let ss = 0;
      for (let i = 0; i < m; i++) {
        const d = valid[start + i] - blockMean;
        cum += d;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        ss += d * d;
      }
      const range = maxCum - minCum;
      const sd = Math.sqrt(ss / m);
      if (sd > 1e-12 && range > 0) {
        rsSum += range / sd;
        rsCount += 1;
      }
    }
    if (rsCount > 0) {
      logScalesRS.push(Math.log(m));
      logRS.push(Math.log(rsSum / rsCount));
    }

    // DFA-1: linear detrend of profile within each m-length box
    const xBar = (m - 1) / 2;
    let sumX2 = 0;
    for (let i = 0; i < m; i++) {
      const dx = i - xBar;
      sumX2 += dx * dx;
    }

    let dfaVarSum = 0;
    let dfaCount = 0;
    for (let b = 0; b < blocks; b++) {
      const start = b * m;
      let yBar = 0;
      for (let i = 0; i < m; i++) yBar += profile[start + i];
      yBar /= m;

      let covXY = 0;
      for (let i = 0; i < m; i++) {
        covXY += (i - xBar) * (profile[start + i] - yBar);
      }
      const slope = sumX2 > 0 ? covXY / sumX2 : 0;
      const intercept = yBar - slope * xBar;

      let rss = 0;
      for (let i = 0; i < m; i++) {
        const err = profile[start + i] - (intercept + slope * i);
        rss += err * err;
      }
      dfaVarSum += rss / m;
      dfaCount += 1;
    }
    if (dfaCount > 0 && dfaVarSum > 1e-24) {
      logScalesDFA.push(Math.log(m));
      logF.push(0.5 * Math.log(dfaVarSum / dfaCount));
    }
  }

  const hurstRS =
    logScalesRS.length >= 2
      ? Math.max(0.01, Math.min(0.99, simpleOlsXY(logScalesRS, logRS).beta))
      : 0.5;
  const hurstDFA =
    logScalesDFA.length >= 2
      ? Math.max(0.01, Math.min(0.99, simpleOlsXY(logScalesDFA, logF).beta))
      : 0.5;

  const hurstComposite = 0.5 * hurstRS + 0.5 * hurstDFA;
  const regime: HurstRegime =
    hurstComposite < 0.45 ? 'MEAN-REVERTING' : hurstComposite > 0.55 ? 'TRENDING' : 'RANDOM WALK';

  return {
    hurstRS,
    hurstDFA,
    hurstComposite,
    regime,
    nIncrements: n,
    scalesUsed: Math.max(logScalesRS.length, logScalesDFA.length),
  };
}

/**
 * Estimates Hurst Exponent of a price/spread level series by applying R/S & DFA-1 to first differences.
 */
export function computeHurstExponent(levelSeries: number[]): HurstResult {
  const valid = cleanNumbers(levelSeries);
  const diffs: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    diffs.push(valid[i] - valid[i - 1]);
  }
  return computeHurstFromIncrements(diffs);
}

/**
 * Rolling window Hurst exponent (default 126 trading days) across level series.
 */
export function computeRollingHurst(levelSeries: number[], window = 126): (number | null)[] {
  const n = levelSeries.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < window || window < 40) return out;

  for (let t = window - 1; t < n; t++) {
    const slice = levelSeries.slice(t - window + 1, t + 1);
    const res = computeHurstExponent(slice);
    out[t] = res.hurstComposite;
  }
  return out;
}

/**
 * Lo-MacKinlay (1988) Heteroskedasticity-Robust Variance Ratio test for lags q in {2, 5, 10, 20}.
 */
export function computeVarianceRatio(
  levelOrSpreadSeries: number[],
  lags: number[] = [2, 5, 10, 20],
): VarianceRatioRow[] {
  const valid = cleanNumbers(levelOrSpreadSeries);
  const diffs: number[] = [];
  for (let i = 1; i < valid.length; i++) diffs.push(valid[i] - valid[i - 1]);

  const n = diffs.length;
  if (n < 30) return [];

  const mu = mean(diffs);
  let sumSq1 = 0;
  for (let i = 0; i < n; i++) {
    const d = diffs[i] - mu;
    sumSq1 += d * d;
  }
  const sigmaA2 = Math.max(sumSq1 / (n - 1), EPS);

  const prefixDiff = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefixDiff[i + 1] = prefixDiff[i] + diffs[i];

  const rows: VarianceRatioRow[] = [];
  for (const q of lags) {
    if (q < 2 || q >= Math.floor(n / 2)) continue;
    const m = q * (n - q + 1) * (1 - q / n);
    if (m <= 0) continue;

    let sumSqQ = 0;
    for (let t = q; t <= n; t++) {
      const rq = prefixDiff[t] - prefixDiff[t - q] - q * mu;
      sumSqQ += rq * rq;
    }
    const sigmaC2 = sumSqQ / m;
    const vr = sigmaC2 / sigmaA2;

    let theta = 0;
    const denomSq = Math.max(sumSq1 * sumSq1, EPS);
    for (let j = 1; j < q; j++) {
      let numJ = 0;
      for (let t = j; t < n; t++) {
        const dt = diffs[t] - mu;
        const dtj = diffs[t - j] - mu;
        numJ += dt * dt * dtj * dtj;
      }
      const deltaJ = (n * numJ) / denomSq;
      const weight = (2 * (q - j)) / q;
      theta += weight * weight * deltaJ;
    }

    // Lo & MacKinlay (1988) Theorem 2: sqrt(n) * (VR(q) - 1) ~ N(0, theta(q))
    const zStatRobust = theta > EPS ? (Math.sqrt(n) * (vr - 1)) / Math.sqrt(theta) : 0;
    const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zStatRobust)))));
    rows.push({
      q,
      vr,
      zStatRobust,
      pValue,
      significant5pct: Math.abs(zStatRobust) > 1.96,
    });
  }
  return rows;
}

/**
 * Brown-Durbin-Evans (1975) Recursive Residuals CUSUM and CUSUMSQ stability test.
 */
export function computeRecursiveCusum(
  dates: string[],
  y: number[],
  x: number[],
): RecursiveCusumResult {
  const n = Math.min(dates.length, y.length, x.length);
  const cusum: (number | null)[] = new Array(n).fill(null);
  const upperBound5pct: (number | null)[] = new Array(n).fill(null);
  const lowerBound5pct: (number | null)[] = new Array(n).fill(null);
  const cusumSq: (number | null)[] = new Array(n).fill(null);
  const cusumSqExpected: (number | null)[] = new Array(n).fill(null);
  const cusumSqUpper5pct: (number | null)[] = new Array(n).fill(null);
  const cusumSqLower5pct: (number | null)[] = new Array(n).fill(null);

  if (n < 15) {
    return {
      dates: dates.slice(0, n),
      cusum,
      upperBound5pct,
      lowerBound5pct,
      cusumSq,
      cusumSqExpected,
      cusumSqUpper5pct,
      cusumSqLower5pct,
      cusumBreached: false,
      cusumSqBreached: false,
      maxAbsCusumRatio: 0,
    };
  }

  const k = 2; // [1, x_t]
  const startIdx = Math.max(k + 2, 6);
  const X0 = x.slice(0, startIdx).map((xv) => [1, xv]);
  const y0 = y.slice(0, startIdx);

  // Initial (X0' X0)^-1 and b0
  const xtx: [[number, number], [number, number]] = [[1e-10, 0], [0, 1e-10]];
  const xty: [number, number] = [0, 0];
  for (let i = 0; i < startIdx; i++) {
    xtx[0][0] += 1;
    xtx[0][1] += X0[i][1];
    xtx[1][0] += X0[i][1];
    xtx[1][1] += X0[i][1] * X0[i][1];
    xty[0] += y0[i];
    xty[1] += X0[i][1] * y0[i];
  }
  let invX = inv2x2(xtx);
  let b: [number, number] = solve2x2(xtx, xty);

  const wIndices: number[] = [];
  const wVals: number[] = [];

  for (let r = startIdx; r < n; r++) {
    const xr0 = 1;
    const xr1 = x[r];
    const v = y[r] - (b[0] * xr0 + b[1] * xr1);

    const invXx0 = invX[0][0] * xr0 + invX[0][1] * xr1;
    const invXx1 = invX[1][0] * xr0 + invX[1][1] * xr1;
    const f = Math.max(1.0, 1.0 + xr0 * invXx0 + xr1 * invXx1);
    const w = v / Math.sqrt(f);

    wIndices.push(r);
    wVals.push(w);

    // Sherman-Morrison recursive update
    b = [b[0] + (invXx0 / f) * v, b[1] + (invXx1 / f) * v];
    invX = [
      [invX[0][0] - (invXx0 * invXx0) / f, invX[0][1] - (invXx0 * invXx1) / f],
      [invX[1][0] - (invXx1 * invXx0) / f, invX[1][1] - (invXx1 * invXx1) / f],
    ];
  }

  const mRec = wVals.length;
  if (mRec < 4) {
    return {
      dates: dates.slice(0, n),
      cusum,
      upperBound5pct,
      lowerBound5pct,
      cusumSq,
      cusumSqExpected,
      cusumSqUpper5pct,
      cusumSqLower5pct,
      cusumBreached: false,
      cusumSqBreached: false,
      maxAbsCusumRatio: 0,
    };
  }

  let sumW2 = 0;
  for (const w of wVals) sumW2 += w * w;
  const sigmaHat = Math.sqrt(Math.max(sumW2 / Math.max(1, mRec), EPS));

  let cumW = 0;
  let cumW2 = 0;
  let cusumBreached = false;
  let cusumSqBreached = false;
  let maxRatio = 0;
  const c0Sq = 1.358 / Math.sqrt(mRec); // Durbin 5% asymptotic band

  for (let j = 0; j < mRec; j++) {
    const idx = wIndices[j];
    const w = wVals[j];
    cumW += w;
    cumW2 += w * w;

    const Wr = cumW / sigmaHat;
    const stepFrac = (j + 1) / mRec;
    const bound = 0.948 * Math.sqrt(mRec) * (1 + 2 * stepFrac);

    cusum[idx] = Wr;
    upperBound5pct[idx] = bound;
    lowerBound5pct[idx] = -bound;

    const ratio = Math.abs(Wr) / Math.max(bound, EPS);
    if (ratio > maxRatio) maxRatio = ratio;
    if (Math.abs(Wr) > bound) cusumBreached = true;

    const sqVal = sumW2 > EPS ? cumW2 / sumW2 : stepFrac;
    const sqUp = Math.min(1.05, stepFrac + c0Sq);
    const sqLo = Math.max(-0.05, stepFrac - c0Sq);
    cusumSq[idx] = sqVal;
    cusumSqExpected[idx] = stepFrac;
    cusumSqUpper5pct[idx] = sqUp;
    cusumSqLower5pct[idx] = sqLo;
    if (sqVal > stepFrac + c0Sq || sqVal < stepFrac - c0Sq) {
      cusumSqBreached = true;
    }
  }

  return {
    dates: dates.slice(0, n),
    cusum,
    upperBound5pct,
    lowerBound5pct,
    cusumSq,
    cusumSqExpected,
    cusumSqUpper5pct,
    cusumSqLower5pct,
    cusumBreached,
    cusumSqBreached,
    maxAbsCusumRatio: maxRatio,
  };
}

/**
 * Sequential Sup-F / Andrews-Quandt structural break detector (15% edge trim, BIC-selected up to 3 breaks).
 * Uses O(1) prefix sums for exact OLS SSR computation at every split candidate.
 */
export function detectStructuralBreaks(
  dates: string[],
  y: number[],
  x: number[],
  maxBreaks = 3,
): StructuralBreakResult {
  const n = Math.min(dates.length, y.length, x.length);
  const crit5 = 11.79; // Andrews (1993) pi_0 = 0.15, p = 2
  const crit1 = 15.51;
  const supFSeries: (number | null)[] = new Array(n).fill(null);

  if (n < 50) {
    return {
      breaks: [],
      supFSeries,
      maxSupF: 0,
      critical5pct: crit5,
      critical1pct: crit1,
      hasBreak5pct: false,
    };
  }

  const pX = new Float64Array(n + 1);
  const pXX = new Float64Array(n + 1);
  const pY = new Float64Array(n + 1);
  const pYY = new Float64Array(n + 1);
  const pXY = new Float64Array(n + 1);

  for (let i = 0; i < n; i++) {
    pX[i + 1] = pX[i] + x[i];
    pXX[i + 1] = pXX[i] + x[i] * x[i];
    pY[i + 1] = pY[i] + y[i];
    pYY[i + 1] = pYY[i] + y[i] * y[i];
    pXY[i + 1] = pXY[i] + x[i] * y[i];
  }

  const segmentOls = (l: number, r: number): { ssr: number; alpha: number; beta: number } => {
    const len = r - l;
    if (len <= 2) return { ssr: 0, alpha: 0, beta: 0 };
    const sx = pX[r] - pX[l];
    const sxx = pXX[r] - pXX[l];
    const sy = pY[r] - pY[l];
    const syy = pYY[r] - pYY[l];
    const sxy = pXY[r] - pXY[l];

    const mx = sx / len;
    const my = sy / len;
    const cxx = sxx - len * mx * mx;
    const cyy = syy - len * my * my;
    const cxy = sxy - len * mx * my;
    const beta = cxx > 1e-12 ? cxy / cxx : 0;
    const alpha = my - beta * mx;
    const ssr = Math.max(0, cyy - beta * cxy);
    return { ssr, alpha, beta };
  };

  // Full-sample F(s) curve for visualization
  const trim0 = Math.max(15, Math.ceil(0.15 * n));
  const fullOls = segmentOls(0, n);
  let maxSupF = 0;
  for (let s = trim0; s <= n - trim0; s++) {
    const o1 = segmentOls(0, s);
    const o2 = segmentOls(s, n);
    const ssrSplit = o1.ssr + o2.ssr;
    const num = Math.max(0, fullOls.ssr - ssrSplit) / 2;
    const den = Math.max(1e-14, ssrSplit / Math.max(1, n - 4));
    const fVal = num / den;
    supFSeries[s] = fVal;
    if (fVal > maxSupF) maxSupF = fVal;
  }

  // Sequential Bai-Perron style greedy splitting with BIC validation
  let cutPoints = [0, n];
  let currentTotalSsr = fullOls.ssr;
  const acceptedBreaks: { index: number; fStat: number }[] = [];

  for (let step = 0; step < maxBreaks; step++) {
    let bestSegIdx = -1;
    let bestSplit = -1;
    let bestF = 0;
    let bestSegDeltaSsr = 0;

    for (let seg = 0; seg < cutPoints.length - 1; seg++) {
      const l = cutPoints[seg];
      const r = cutPoints[seg + 1];
      const len = r - l;
      const segTrim = Math.max(15, Math.ceil(0.15 * len));
      if (len < 2 * segTrim + 4) continue;

      const baseSeg = segmentOls(l, r);
      for (let s = l + segTrim; s <= r - segTrim; s++) {
        const leftFit = segmentOls(l, s);
        const rightFit = segmentOls(s, r);
        const ssrSplit = leftFit.ssr + rightFit.ssr;
        const fStat = (Math.max(0, baseSeg.ssr - ssrSplit) / 2) / Math.max(1e-14, ssrSplit / Math.max(1, len - 4));
        if (fStat > bestF) {
          bestF = fStat;
          bestSplit = s;
          bestSegIdx = seg;
          bestSegDeltaSsr = baseSeg.ssr - ssrSplit;
        }
      }
    }

    if (bestSegIdx === -1 || bestF <= crit5) break;

    const mBreaks = acceptedBreaks.length;
    const kOld = 2 * (mBreaks + 1) + mBreaks;
    const kNew = 2 * (mBreaks + 2) + (mBreaks + 1);
    const bicOld = n * Math.log(Math.max(currentTotalSsr / n, 1e-16)) + kOld * Math.log(n);
    const nextTotalSsr = Math.max(1e-16, currentTotalSsr - bestSegDeltaSsr);
    const bicNew = n * Math.log(Math.max(nextTotalSsr / n, 1e-16)) + kNew * Math.log(n);

    if (bicNew < bicOld) {
      acceptedBreaks.push({ index: bestSplit, fStat: bestF });
      cutPoints.push(bestSplit);
      cutPoints = Array.from(new Set(cutPoints)).sort((a, b) => a - b);
      currentTotalSsr = nextTotalSsr;
    } else {
      break;
    }
  }

  acceptedBreaks.sort((a, b) => a.index - b.index);
  const breaks: StructuralBreakPoint[] = acceptedBreaks.map((brk, idx) => {
    const prevBound = idx === 0 ? 0 : acceptedBreaks[idx - 1].index;
    const nextBound = idx === acceptedBreaks.length - 1 ? n : acceptedBreaks[idx + 1].index;
    const pre = segmentOls(prevBound, brk.index);
    const post = segmentOls(brk.index, nextBound);
    return {
      index: brk.index,
      date: dates[brk.index] ?? `T+${brk.index}`,
      fStat: brk.fStat,
      significant5pct: brk.fStat > crit5,
      preAlpha: pre.alpha,
      preBeta: pre.beta,
      postAlpha: post.alpha,
      postBeta: post.beta,
    };
  });

  return {
    breaks,
    supFSeries,
    maxSupF,
    critical5pct: crit5,
    critical1pct: crit1,
    hasBreak5pct: breaks.length > 0 || maxSupF > crit5,
  };
}

/**
 * Vectorized zero-look-ahead Pairs Stat-Arb Spread Backtest.
 * Decision at bar t (based strictly on z_t, beta_t known at t) determines position held from t -> t+1.
 */
export function runPairsBacktest(
  aligned: AlignedPairSeries,
  basis: PairBasis,
  engine: PairEngineMode,
  zScores: (number | null)[],
  betas: (number | null)[],
  cfg: PairsBacktestConfig,
): PairsBacktestResult {
  const n = aligned.nObs;
  const entryZ = Math.max(0.25, cfg.entryZ);
  const exitZ = Math.max(0, Math.min(entryZ - 0.05, cfg.exitZ));
  const stopZ = Math.max(entryZ + 0.5, cfg.stopZ);
  const costRate = Math.max(0, cfg.costBps) / 10000;

  const positions = new Array<number>(n).fill(0);
  const stepReturns = new Array<number>(n).fill(0);
  const equityCurve = new Array<number>(n).fill(1);
  const trades: PairsTradeRecord[] = [];

  if (n < 5) {
    return {
      engine,
      dates: aligned.dates,
      zScores,
      betasUsed: betas,
      positions,
      stepReturns,
      equityCurve,
      trades,
      totalReturn: 0,
      cagr: 0,
      sharpe: 0,
      maxDrawdown: 0,
      winRate: 0,
      tradeCount: 0,
      avgHoldingDays: 0,
      totalCostDrag: 0,
    };
  }

  let curPos = 0;
  let openTrade: { entryIdx: number; entryDate: string; side: 'LONG SPREAD' | 'SHORT SPREAD'; entryZ: number; entryBeta: number; cumRet: number } | null = null;
  let equity = 1.0;
  let peakEquity = 1.0;
  let maxDrawdown = 0;
  let totalCostDrag = 0;

  for (let t = 0; t < n; t++) {
    // Realize P&L from holding positions[t-1] across interval [t-1 -> t]
    if (t > 0) {
      const prevPos = positions[t - 1];
      let grossRet = 0;
      if (prevPos !== 0) {
        const bPrev = betas[t - 1] ?? 1;
        const rY = (aligned.rawY[t] - aligned.rawY[t - 1]) / Math.max(1e-9, aligned.rawY[t - 1]);
        const rX = (aligned.rawX[t] - aligned.rawX[t - 1]) / Math.max(1e-9, aligned.rawX[t - 1]);
        const dollarBeta = basis === 'log' ? bPrev : bPrev * (aligned.rawX[t - 1] / Math.max(1e-9, aligned.rawY[t - 1]));
        const denom = Math.max(1.0, 1.0 + Math.abs(dollarBeta));
        grossRet = prevPos * ((rY - dollarBeta * rX) / denom);
      }

      const prevPrevPos = t >= 2 ? positions[t - 2] : 0;
      const tradeTurn = Math.abs(prevPos - prevPrevPos);
      const stepCost = tradeTurn * costRate;
      totalCostDrag += stepCost;
      const netStep = grossRet - stepCost;
      stepReturns[t] = netStep;
      equity *= Math.max(0.01, 1 + netStep);
      equityCurve[t] = equity;
      if (equity > peakEquity) peakEquity = equity;
      const dd = equity / peakEquity - 1;
      if (dd < maxDrawdown) maxDrawdown = dd;

      if (openTrade) {
        openTrade.cumRet = (1 + openTrade.cumRet) * (1 + netStep) - 1;
      }
    }

    // Signal update strictly at close of bar t (governs t -> t+1)
    const z = zScores[t];
    const b = betas[t];
    if (t === n - 1) {
      // Force close at end of sample for clean trade summary
      if (openTrade) {
        trades.push({
          entryIndex: openTrade.entryIdx,
          exitIndex: t,
          entryDate: openTrade.entryDate,
          exitDate: aligned.dates[t],
          side: openTrade.side,
          entryZ: openTrade.entryZ,
          exitZ: z ?? 0,
          entryBeta: openTrade.entryBeta,
          barsHeld: t - openTrade.entryIdx,
          netReturn: openTrade.cumRet,
          reason: 'EOD',
        });
        openTrade = null;
      }
      positions[t] = 0;
      continue;
    }

    if (z === null || !Number.isFinite(z) || b === null || !Number.isFinite(b)) {
      positions[t] = 0;
      continue;
    }

    let nextPos = curPos;
    let closeReason: PairsTradeRecord['reason'] | null = null;
    if (curPos === 0) {
      if (z <= -entryZ && z > -stopZ) {
        nextPos = 1;
      } else if (z >= entryZ && z < stopZ) {
        nextPos = -1;
      }
    } else if (curPos === 1) {
      if (z >= -exitZ) {
        nextPos = 0;
        closeReason = 'MEAN_REV';
      } else if (z <= -stopZ) {
        nextPos = 0;
        closeReason = 'STOP_LOSS';
      }
    } else if (curPos === -1) {
      if (z <= exitZ) {
        nextPos = 0;
        closeReason = 'MEAN_REV';
      } else if (z >= stopZ) {
        nextPos = 0;
        closeReason = 'STOP_LOSS';
      }
    }

    if (curPos !== 0 && nextPos === 0 && openTrade) {
      // Account exit slippage on final trade summary
      const netAtClose = (1 + openTrade.cumRet) * (1 - costRate) - 1;
      trades.push({
        entryIndex: openTrade.entryIdx,
        exitIndex: t,
        entryDate: openTrade.entryDate,
        exitDate: aligned.dates[t],
        side: openTrade.side,
        entryZ: openTrade.entryZ,
        exitZ: z,
        entryBeta: openTrade.entryBeta,
        barsHeld: t - openTrade.entryIdx,
        netReturn: netAtClose,
        reason: closeReason ?? 'MEAN_REV',
      });
      openTrade = null;
    } else if (curPos === 0 && nextPos !== 0) {
      openTrade = {
        entryIdx: t,
        entryDate: aligned.dates[t],
        side: nextPos === 1 ? 'LONG SPREAD' : 'SHORT SPREAD',
        entryZ: z,
        entryBeta: b,
        cumRet: 0,
      };
    }

    curPos = nextPos;
    positions[t] = curPos;
  }

  const totalReturn = equity - 1;
  const years = Math.max(1 / 252, (n - 1) / 252);
  const cagr = equity > 0 ? Math.pow(equity, 1 / years) - 1 : -1;
  const validStepRets = stepReturns.slice(1);
  const muR = mean(validStepRets);
  const sdR = validStepRets.length >= 2 ? stdDev(validStepRets) : 0;
  const sharpe = sdR > 1e-10 ? (muR * 252) / (sdR * Math.sqrt(252)) : 0;
  const closedTrades = trades.filter((tr) => tr.reason !== 'EOD');
  const winSource = closedTrades.length > 0 ? closedTrades : trades;
  const wins = winSource.filter((tr) => tr.netReturn > 0).length;
  const winRate = winSource.length > 0 ? wins / winSource.length : 0;
  const avgHoldingDays = trades.length > 0 ? mean(trades.map((tr) => tr.barsHeld)) : 0;

  return {
    engine,
    dates: aligned.dates,
    zScores,
    betasUsed: betas,
    positions,
    stepReturns,
    equityCurve,
    trades,
    totalReturn,
    cagr,
    sharpe,
    maxDrawdown,
    winRate,
    tradeCount: trades.length,
    avgHoldingDays,
    totalCostDrag,
  };
}

/**
 * Full end-to-end econometric & stat-arb analysis bundle for PairsWorkspace.
 */
export function analyzePairs(params: {
  barsY: OHLCVBar[];
  barsX: OHLCVBar[];
  basis?: PairBasis;
  kalmanDelta?: number;
  backtestConfig?: PairsBacktestConfig;
  rollingOlsWindow?: number;
}): PairsAnalysisSummary {
  const basis = params.basis ?? 'log';
  const kalmanDelta = params.kalmanDelta ?? 1e-4;
  const rollingWindow = params.rollingOlsWindow ?? 63;
  const btCfg = params.backtestConfig ?? { entryZ: 2.0, exitZ: 0.25, stopZ: 4.0, costBps: 5 };

  const aligned = alignPairSeries(params.barsY, params.barsX, basis);
  const engleGranger = runEngleGrangerTest(aligned.y, aligned.x, 'bic');
  const johansen = runJohansenTest(aligned.y, aligned.x, 1);
  const ornsteinUhlenbeck = fitOrnsteinUhlenbeckHalfLife(engleGranger.residuals);
  const kalman = runKalmanPairFilter(aligned.dates, aligned.y, aligned.x, kalmanDelta);
  const rollingOls = computeRollingOlsHedgeRatio(aligned.y, aligned.x, rollingWindow);
  const hurst = computeHurstExponent(engleGranger.residuals);
  const rollingHurst126 = computeRollingHurst(engleGranger.residuals, 126);
  const varianceRatio = computeVarianceRatio(engleGranger.residuals, [2, 5, 10, 20]);
  const cusum = computeRecursiveCusum(aligned.dates, aligned.y, aligned.x);
  const structuralBreaks = detectStructuralBreaks(aligned.dates, aligned.y, aligned.x, 3);

  const backtestKalman = runPairsBacktest(
    aligned,
    basis,
    'kalman',
    kalman.zScore,
    kalman.beta,
    btCfg,
  );
  const backtestRollingOls = runPairsBacktest(
    aligned,
    basis,
    'rolling_ols',
    rollingOls.zScore,
    rollingOls.beta,
    btCfg,
  );

  return {
    aligned,
    engleGranger,
    johansen,
    ornsteinUhlenbeck,
    kalman,
    rollingOlsBeta: rollingOls.beta,
    hurst,
    rollingHurst126,
    varianceRatio,
    cusum,
    structuralBreaks,
    backtestKalman,
    backtestRollingOls,
  };
}
