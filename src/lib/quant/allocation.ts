import { jacobiEigenSymmetric } from './stress';
import { mean, quantile, stdDev } from './stats';
import type { MultiResponse, RegimeFilter } from './types';

export type ShrinkageTarget = 'constant_corr' | 'scaled_identity';
export type HrpLinkage = 'single' | 'average' | 'ward';
export type OptimizerId = 'hrp' | 'erc' | 'msr' | 'gmv' | 'min_cvar' | 'bl' | 'ew';
export type RebalanceCadence = 'monthly' | 'quarterly';

export interface BasketPreset {
  id: string;
  label: string;
  symbols: string[];
}

export const ALLOC_BASKET_PRESETS: readonly BasketPreset[] = [
  {
    id: 'cross_asset_macro',
    label: 'Cross-Asset Macro',
    symbols: ['SPY', 'QQQ', 'TLT', 'GLD', 'USO', '^NSEI'],
  },
  {
    id: 'us_core_tech',
    label: 'US Core Tech',
    symbols: ['NVDA', 'AAPL', 'MSFT', 'META', 'AMZN', 'GOOGL'],
  },
  {
    id: 'india_blue_chip',
    label: 'India Blue-Chip',
    symbols: ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS', 'ITC.NS'],
  },
] as const;

export interface BlackLittermanView {
  id: string;
  kind: 'absolute' | 'relative';
  assetA: string; // Primary asset ticker
  assetB?: string; // Underperforming asset ticker for relative views
  expectedReturnAnn: number; // Annualized decimal (e.g. 0.15 = +15%)
  confidence: number; // [0.10, 0.95]
}

export interface AlignedReturnMatrix {
  symbols: string[];
  dates: string[]; // return dates (T rows)
  returns: number[][]; // T x N matrix of daily log returns
  lastPrices: number[]; // length N
  nObs: number;
  nAssets: number;
  regimeFilteredCount: number;
  lowSampleWarning: boolean;
}

export interface LedoitWolfResult {
  sampleCov: number[][]; // Annualized N x N
  shrunkCov: number[][]; // Annualized N x N
  sampleCorr: number[][]; // N x N
  targetCov: number[][]; // Annualized N x N
  shrinkageIntensity: number; // delta* in [0, 1]
  target: ShrinkageTarget;
  sampleConditionNumber: number;
  shrunkConditionNumber: number;
  minEigenSample: number;
  minEigenShrunk: number;
}

export interface DendrogramNode {
  id: number;
  left: number | null;
  right: number | null;
  height: number;
  count: number;
  leafIndex?: number; // present on leaves (0..N-1 original asset index)
  symbol?: string;
}

export interface HrpTreeResult {
  linkage: HrpLinkage;
  distanceMatrix: number[][];
  nodes: DendrogramNode[];
  rootId: number;
  leafOrder: number[]; // Quasi-diagonalized original asset indices
  orderedSymbols: string[];
  orderedCorr: number[][];
  weights: number[]; // original asset order
}

export interface PortfolioMetrics {
  id: OptimizerId;
  label: string;
  weights: number[]; // length N
  annReturn: number;
  annVol: number;
  sharpe: number;
  effectiveBets: number; // 1 / sum(w_i^2)
  diversificationRatio: number; // sum(w_i * sigma_i) / sigma_p
  riskContributionsPct: number[]; // sum = 100
  marginalRiskContrib: number[]; // annualized MCR
  maxRiskContributionPct: number;
  maxRcDeviation: number; // max |RC_i - sigma_p / N| in annualized vol units
  historicalCvar95Daily: number; // positive loss fraction
  turnoverAvg?: number;
  maxDrawdown?: number;
  sortino?: number;
  oosAnnReturn?: number;
  oosAnnVol?: number;
  oosSharpe?: number;
  oosCvar99Daily?: number;
}

export interface FrontierPoint {
  annVol: number;
  annReturn: number;
  sharpe: number;
  weights: number[];
}

export interface BlackLittermanResult {
  equilibriumWeights: number[];
  impliedReturns: number[]; // Pi (annualized)
  posteriorReturns: number[]; // mu_BL (annualized)
  posteriorCov: number[][]; // Sigma_BL (annualized)
  optimalWeights: number[]; // constrained MSR on (mu_BL, Sigma_BL)
  viewCount: number;
  tau: number;
  riskAversion: number;
  metrics: PortfolioMetrics;
}

export interface WalkForwardStrategyResult {
  id: OptimizerId;
  label: string;
  dates: string[];
  equityCurve: number[]; // starts at 1.0
  drawdownPct: number[]; // <= 0
  annReturn: number;
  annVol: number;
  sharpe: number;
  sortino: number;
  maxDrawdown: number; // positive fraction, e.g. 0.18 = 18%
  cvar99Daily: number; // positive daily loss fraction
  annTurnover: number; // annualized one-way turnover fraction (e.g. 0.45 = 45%)
  effectiveBetsAvg: number;
  diversificationRatioAvg: number;
}

export interface AllocationAnalysisResult {
  aligned: AlignedReturnMatrix;
  lw: LedoitWolfResult;
  muAnn: number[]; // Annualized asset expected returns
  assetVolsAnn: number[]; // Annualized asset vols
  riskFreeRate: number;
  maxWeightCap: number;
  hrp: HrpTreeResult;
  frontier: FrontierPoint[];
  portfolios: Record<OptimizerId, PortfolioMetrics>;
  blackLitterman: BlackLittermanResult;
  walkForward: Record<OptimizerId, WalkForwardStrategyResult> | null;
}

const EPS = 1e-12;
const ANN_FACTOR = 252;

// =========================================================================
// Basic Linear Algebra Helpers
// =========================================================================

function matVec(A: number[][], v: number[]): number[] {
  const n = A.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = A[i];
    for (let j = 0; j < row.length; j++) s += row[j] * v[j];
    out[i] = s;
  }
  return out;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function quadForm(A: number[][], v: number[]): number {
  let s = 0;
  const n = A.length;
  for (let i = 0; i < n; i++) {
    const vi = v[i];
    const row = A[i];
    let rowSum = 0;
    for (let j = 0; j < n; j++) rowSum += row[j] * v[j];
    s += vi * rowSum;
  }
  return s;
}

function symmetrize(M: number[][]): number[][] {
  const n = M.length;
  const out = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    out[i][i] = M[i][i];
    for (let j = i + 1; j < n; j++) {
      const avg = 0.5 * (M[i][j] + M[j][i]);
      out[i][j] = avg;
      out[j][i] = avg;
    }
  }
  return out;
}

function matMul(A: number[][], B: number[][]): number[][] {
  const m = A.length;
  const k = B.length;
  const n = B[0]?.length ?? 0;
  const out = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const aip = A[i][p];
      if (aip === 0) continue;
      for (let j = 0; j < n; j++) {
        out[i][j] += aip * B[p][j];
      }
    }
  }
  return out;
}

function transpose(A: number[][]): number[][] {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  const out = Array.from({ length: n }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) out[j][i] = A[i][j];
  }
  return out;
}

/**
 * Gaussian elimination with partial pivoting for inverting small dense matrices.
 * Adds ridge fallback only if strictly singular.
 */
export function invertMatrix(M: number[][], ridge = 1e-10): number[][] {
  const n = M.length;
  const A = M.map((row, i) => {
    const aug = new Array<number>(2 * n).fill(0);
    for (let j = 0; j < n; j++) aug[j] = row[j];
    aug[n + i] = 1;
    return aug;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(A[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-14) {
      A[col][col] += ridge;
      pivotRow = col;
    }
    if (pivotRow !== col) {
      const tmp = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmp;
    }
    const diag = A[col][col];
    for (let j = 0; j < 2 * n; j++) A[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) A[r][j] -= factor * A[col][j];
    }
  }

  return A.map((row) => row.slice(n));
}

function conditionStats(M: number[][]): { minEig: number; maxEig: number; cond: number } {
  if (M.length === 0) return { minEig: 0, maxEig: 0, cond: 1 };
  const { eigenvalues } = jacobiEigenSymmetric(symmetrize(M), 100);
  let minEig = Infinity;
  let maxEig = -Infinity;
  for (const e of eigenvalues) {
    if (e < minEig) minEig = e;
    if (e > maxEig) maxEig = e;
  }
  const safeMin = minEig > 1e-12 ? minEig : 1e-12;
  const safeMax = Math.max(safeMin, maxEig);
  return {
    minEig,
    maxEig,
    cond: minEig <= 1e-12 ? Number.POSITIVE_INFINITY : safeMax / safeMin,
  };
}

function covToCorr(cov: number[][]): number[][] {
  const n = cov.length;
  const stds = cov.map((r, i) => Math.sqrt(Math.max(EPS, r[i])));
  const corr = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      corr[i][j] = i === j ? 1 : Math.max(-0.9999, Math.min(0.9999, cov[i][j] / (stds[i] * stds[j])));
    }
  }
  return corr;
}

// =========================================================================
// 1. Box-Simplex Projection (Exact Euclidean Projection via Bisection)
// =========================================================================

/**
 * Exact O(N log N) Duchi et al. (2008) projection onto the unit simplex {w >= 0, sum(w) = 1}.
 */
export function projectSimplex(v: number[]): number[] {
  const n = v.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const u = [...v].sort((a, b) => b - a);
  let cssv = 0;
  let rho = 0;
  for (let j = 0; j < n; j++) {
    cssv += u[j];
    const t = (cssv - 1) / (j + 1);
    if (u[j] - t > 0) rho = j;
  }
  let sumRho = 0;
  for (let j = 0; j <= rho; j++) sumRho += u[j];
  const theta = (sumRho - 1) / (rho + 1);
  return v.map((val) => Math.max(0, val - theta));
}

/**
 * Exact Euclidean projection onto the capped long-only simplex:
 *   { w : 0 <= w_i <= maxW, sum_i w_i = 1 }
 */
export function projectBoxSimplex(v: number[], maxW = 1.0): number[] {
  const n = v.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const cap = Math.max(1 / n, Math.min(1.0, maxW));
  if (cap >= 1 - 1e-12) return projectSimplex(v);

  // Solve g(tau) = sum_i clamp(v_i - tau, 0, cap) - 1 = 0 (strictly non-increasing)
  let lo = -Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const lowCand = v[i] - cap;
    const highCand = v[i];
    if (lo === -Infinity || lowCand < lo) lo = lowCand;
    if (hi === -Infinity || highCand > hi) hi = highCand;
  }
  lo -= 1;
  hi += 1;

  for (let iter = 0; iter < 80; iter++) {
    const mid = 0.5 * (lo + hi);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const c = v[i] - mid;
      sum += c <= 0 ? 0 : c >= cap ? cap : c;
    }
    if (Math.abs(sum - 1) < 1e-13) {
      lo = hi = mid;
      break;
    }
    if (sum > 1) lo = mid;
    else hi = mid;
  }

  const tau = 0.5 * (lo + hi);
  const out = v.map((x) => {
    const c = x - tau;
    return c <= 0 ? 0 : c >= cap ? cap : c;
  });
  // Tiny renormalization safety pass without exceeding cap
  const s = out.reduce((a, b) => a + b, 0);
  if (s > 0 && Math.abs(s - 1) > 1e-12) {
    const diff = 1 - s;
    for (let i = 0; i < n; i++) {
      if (diff > 0 && out[i] < cap) {
        const room = Math.min(diff, cap - out[i]);
        out[i] += room;
        break;
      }
      if (diff < 0 && out[i] > 0) {
        const take = Math.min(-diff, out[i]);
        out[i] -= take;
        break;
      }
    }
  }
  return out;
}

// =========================================================================
// 2. Date Alignment & Regime Conditioning
// =========================================================================

export function alignMultiReturnMatrix(
  multi: MultiResponse,
  symbolsInput: string[],
  regimeFilter: RegimeFilter = 'ALL',
): AlignedReturnMatrix {
  const available = symbolsInput
    .map((s) => s.trim().toUpperCase())
    .filter((s, idx, arr) => arr.indexOf(s) === idx && Boolean(multi.series[s]));

  const totalLen = multi.alignedDates.length;
  const rawDates: string[] = [];
  const rawRows: number[][] = [];
  const lastPrices = available.map((sym) => {
    const item = multi.series[sym];
    if (item.lastPrice !== null && Number.isFinite(item.lastPrice) && item.lastPrice > 0) {
      return item.lastPrice;
    }
    for (let i = item.closes.length - 1; i >= 0; i--) {
      const c = item.closes[i];
      if (c !== null && Number.isFinite(c) && c > 0) return c;
    }
    return 100;
  });

  // Strict inner-join on dates where every asset has a finite return
  for (let t = 1; t < totalLen; t++) {
    const row: number[] = [];
    let valid = true;
    for (let j = 0; j < available.length; j++) {
      const r = multi.series[available[j]].logReturns[t];
      if (r === null || !Number.isFinite(r)) {
        valid = false;
        break;
      }
      row.push(r);
    }
    if (valid) {
      rawDates.push(multi.alignedDates[t]);
      rawRows.push(row);
    }
  }

  let dates = rawDates;
  let returns = rawRows;
  let regimeFilteredCount = rawRows.length;

  // Apply conditioning regime filter using equal-weight rolling 21d realized volatility terciles
  if (regimeFilter !== 'ALL' && rawRows.length >= 45 && available.length >= 1) {
    const ewRets = rawRows.map((row) => mean(row));
    const volScores = new Array<number>(ewRets.length).fill(0);
    const w = 21;
    for (let t = 0; t < ewRets.length; t++) {
      const start = Math.max(0, t - w + 1);
      const slice = ewRets.slice(start, t + 1);
      volScores[t] = slice.length >= 3 ? stdDev(slice) : Math.abs(ewRets[t]);
    }
    const sortedVol = [...volScores].sort((a, b) => a - b);
    const q33 = quantile(sortedVol, 0.333);
    const q67 = quantile(sortedVol, 0.667);

    const filtDates: string[] = [];
    const filtRows: number[][] = [];
    for (let t = 0; t < rawRows.length; t++) {
      const v = volScores[t];
      const bucket = v <= q33 ? 0 : v <= q67 ? 1 : 2;
      if (bucket === regimeFilter) {
        filtDates.push(rawDates[t]);
        filtRows.push(rawRows[t]);
      }
    }
    if (filtRows.length >= Math.max(10, available.length + 2)) {
      dates = filtDates;
      returns = filtRows;
      regimeFilteredCount = filtRows.length;
    }
  }

  return {
    symbols: available,
    dates,
    returns,
    lastPrices,
    nObs: returns.length,
    nAssets: available.length,
    regimeFilteredCount,
    lowSampleWarning: returns.length < 60,
  };
}

// =========================================================================
// 3. Exact Ledoit-Wolf Analytical Linear Shrinkage
// =========================================================================

/**
 * Exact Ledoit-Wolf (2004) analytical shrinkage estimator for a T x N return matrix.
 * Supports:
 *  - 'constant_corr': Ledoit & Wolf (2004) "Honey, I Shrunk the Sample Covariance Matrix"
 *  - 'scaled_identity': Ledoit & Wolf (2004) "A Well-Conditioned Estimator..."
 * Output covariances are annualized by `annFactor` (default 252).
 */
export function computeLedoitWolfShrinkage(
  returns: number[][],
  target: ShrinkageTarget = 'constant_corr',
  annFactor = ANN_FACTOR,
  minShrinkageFloor = 0,
): LedoitWolfResult {
  const T = returns.length;
  const N = returns[0]?.length ?? 0;
  if (T < 2 || N === 0) {
    const empty = Array.from({ length: N }, (_, i) =>
      Array.from({ length: N }, (_, j) => (i === j ? 0.04 : 0)),
    );
    return {
      sampleCov: empty,
      shrunkCov: empty,
      sampleCorr: empty.map((r, i) => r.map((_, j) => (i === j ? 1 : 0))),
      targetCov: empty,
      shrinkageIntensity: 1,
      target,
      sampleConditionNumber: 1,
      shrunkConditionNumber: 1,
      minEigenSample: 0.04,
      minEigenShrunk: 0.04,
    };
  }

  // Demean columns: X[t][i] = r[t][i] - mu[i]
  const mu = new Array<number>(N).fill(0);
  for (let t = 0; t < T; t++) {
    for (let i = 0; i < N; i++) mu[i] += returns[t][i];
  }
  for (let i = 0; i < N; i++) mu[i] /= T;

  const X: number[][] = returns.map((row) => row.map((v, i) => v - mu[i]));

  // MLE sample covariance S = (1/T) X^T X (per LW convention)
  const S = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  for (let t = 0; t < T; t++) {
    const xt = X[t];
    for (let i = 0; i < N; i++) {
      const xi = xt[i];
      for (let j = i; j < N; j++) {
        S[i][j] += xi * xt[j];
      }
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = i; j < N; j++) {
      S[i][j] /= T;
      S[j][i] = S[i][j];
    }
  }

  // Construct target F and compute exact analytical shrinkage intensity delta*
  const F = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  let delta = 0;

  if (target === 'scaled_identity') {
    let traceS = 0;
    for (let i = 0; i < N; i++) traceS += S[i][i];
    const muTarget = traceS / N;
    for (let i = 0; i < N; i++) F[i][i] = muTarget;

    let d2 = 0;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const diff = S[i][j] - F[i][j];
        d2 += diff * diff;
      }
    }
    let bBar2 = 0;
    for (let t = 0; t < T; t++) {
      const xt = X[t];
      let sumDiffSq = 0;
      for (let i = 0; i < N; i++) {
        const xi = xt[i];
        for (let j = 0; j < N; j++) {
          const diff = xi * xt[j] - S[i][j];
          sumDiffSq += diff * diff;
        }
      }
      bBar2 += sumDiffSq;
    }
    bBar2 /= T * T;
    const b2 = Math.min(bBar2, d2);
    delta = d2 > 1e-18 ? b2 / d2 : 1.0;
  } else {
    // Constant-correlation target (Ledoit & Wolf 2004)
    const vars = S.map((row, i) => Math.max(EPS, row[i]));
    const stds = vars.map((v) => Math.sqrt(v));

    let rBarSum = 0;
    let pairCount = 0;
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        rBarSum += Math.max(-0.9999, Math.min(0.9999, S[i][j] / (stds[i] * stds[j])));
        pairCount += 1;
      }
    }
    const rBar = pairCount > 0 ? rBarSum / pairCount : 0;

    for (let i = 0; i < N; i++) {
      F[i][i] = vars[i];
      for (let j = i + 1; j < N; j++) {
        const fVal = rBar * stds[i] * stds[j];
        F[i][j] = fVal;
        F[j][i] = fVal;
      }
    }

    // pi_hat = sum_{i,j} (1/T) sum_t (x_{ti} x_{tj} - s_{ij})^2
    const piMat = Array.from({ length: N }, () => new Array<number>(N).fill(0));
    // theta_ii_ij = (1/T) sum_t (x_{ti}^2 - s_{ii}) * (x_{ti} x_{tj} - s_{ij})
    const thetaII = Array.from({ length: N }, () => new Array<number>(N).fill(0));
    const thetaJJ = Array.from({ length: N }, () => new Array<number>(N).fill(0));

    for (let t = 0; t < T; t++) {
      const xt = X[t];
      for (let i = 0; i < N; i++) {
        const xi = xt[i];
        const dii = xi * xi - S[i][i];
        for (let j = 0; j < N; j++) {
          const dij = xi * xt[j] - S[i][j];
          piMat[i][j] += dij * dij;
          if (i !== j) {
            thetaII[i][j] += dii * dij;
            const djj = xt[j] * xt[j] - S[j][j];
            thetaJJ[i][j] += djj * dij;
          }
        }
      }
    }

    let piHat = 0;
    let rhoHat = 0;
    let gammaHat = 0;
    for (let i = 0; i < N; i++) {
      piMat[i][i] /= T;
      piHat += piMat[i][i];
      rhoHat += piMat[i][i];
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        piMat[i][j] /= T;
        piHat += piMat[i][j];
        const ti = thetaII[i][j] / T;
        const tj = thetaJJ[i][j] / T;
        rhoHat += 0.5 * rBar * ((stds[j] / stds[i]) * ti + (stds[i] / stds[j]) * tj);
      }
    }
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const diff = F[i][j] - S[i][j];
        gammaHat += diff * diff;
      }
    }

    const kappaHat = gammaHat > 1e-18 ? (piHat - rhoHat) / gammaHat : T;
    delta = kappaHat / T;
  }

  // Clamp delta* in [minShrinkageFloor, 1] and ensure strict positive-definiteness
  let clampedDelta = Math.max(minShrinkageFloor, Math.min(1.0, Number.isFinite(delta) ? delta : 0.25));
  const rawSampleCond = conditionStats(S.map((r) => r.map((v) => v * annFactor)));
  if (T <= N + 2 || rawSampleCond.minEig <= 1e-10) {
    clampedDelta = Math.max(clampedDelta, 0.15);
  }

  const sampleCov = S.map((r) => r.map((v) => v * annFactor));
  const targetCov = F.map((r) => r.map((v) => v * annFactor));
  const shrunkCov = Array.from({ length: N }, (_, i) =>
    Array.from({ length: N }, (_, j) => (1 - clampedDelta) * sampleCov[i][j] + clampedDelta * targetCov[i][j]),
  );

  // Small ridge only if numerical eigenvalue is still <= 0
  let shrunkCond = conditionStats(shrunkCov);
  if (shrunkCond.minEig <= 1e-9) {
    const avgDiag = shrunkCov.reduce((acc, row, i) => acc + Math.max(0, row[i]), 0) / Math.max(1, N);
    const jitter = Math.max(1e-7, avgDiag * 1e-4);
    for (let i = 0; i < N; i++) shrunkCov[i][i] += jitter;
    shrunkCond = conditionStats(shrunkCov);
  }

  return {
    sampleCov: symmetrize(sampleCov),
    shrunkCov: symmetrize(shrunkCov),
    sampleCorr: covToCorr(sampleCov),
    targetCov: symmetrize(targetCov),
    shrinkageIntensity: clampedDelta,
    target,
    sampleConditionNumber: rawSampleCond.cond,
    shrunkConditionNumber: shrunkCond.cond,
    minEigenSample: rawSampleCond.minEig,
    minEigenShrunk: shrunkCond.minEig,
  };
}

// =========================================================================
// 4. Portfolio Risk & Contribution Helpers
// =========================================================================

function computePortfolioMetrics(
  id: OptimizerId,
  label: string,
  rawWeights: number[],
  muAnn: number[],
  covAnn: number[][],
  rf: number,
  returns?: number[][],
): PortfolioMetrics {
  const n = rawWeights.length;
  const wSum = rawWeights.reduce((a, b) => a + b, 0);
  const weights = wSum > 0 ? rawWeights.map((w) => w / wSum) : rawWeights.map(() => 1 / Math.max(1, n));

  const annReturn = dot(muAnn, weights);
  const sigmaW = matVec(covAnn, weights);
  const portVar = Math.max(EPS, dot(weights, sigmaW));
  const annVol = Math.sqrt(portVar);
  const sharpe = annVol > 1e-9 ? (annReturn - rf) / annVol : 0;

  let hhi = 0;
  let weightedVolSum = 0;
  for (let i = 0; i < n; i++) {
    hhi += weights[i] * weights[i];
    weightedVolSum += weights[i] * Math.sqrt(Math.max(0, covAnn[i][i]));
  }
  const effectiveBets = hhi > 1e-12 ? 1 / hhi : n;
  const diversificationRatio = annVol > 1e-9 ? weightedVolSum / annVol : 1;

  const marginalRiskContrib = sigmaW.map((sw) => (annVol > 1e-9 ? sw / annVol : 0));
  const rcAbs = weights.map((w, i) => w * marginalRiskContrib[i]);
  const targetRc = annVol / Math.max(1, n);
  let maxRcDeviation = 0;
  const riskContributionsPct = rcAbs.map((rc) => {
    const dev = Math.abs(rc - targetRc);
    if (dev > maxRcDeviation) maxRcDeviation = dev;
    return annVol > 1e-9 ? (rc / annVol) * 100 : 100 / Math.max(1, n);
  });
  const maxRiskContributionPct = Math.max(0, ...riskContributionsPct);

  let historicalCvar95Daily = 0;
  if (returns && returns.length >= 10) {
    const losses = returns.map((row) => -dot(row, weights)).sort((a, b) => b - a);
    const tailCount = Math.max(1, Math.ceil(losses.length * 0.05));
    let tailSum = 0;
    for (let i = 0; i < tailCount; i++) tailSum += losses[i];
    historicalCvar95Daily = Math.max(0, tailSum / tailCount);
  }

  return {
    id,
    label,
    weights,
    annReturn,
    annVol,
    sharpe,
    effectiveBets,
    diversificationRatio,
    riskContributionsPct,
    marginalRiskContrib,
    maxRiskContributionPct,
    maxRcDeviation,
    historicalCvar95Daily,
  };
}

// =========================================================================
// 5. Optimizer 1: Global Minimum Variance (Box-Simplex Projected Gradient)
// =========================================================================

export function solveMinVariance(cov: number[][], maxW = 1.0): number[] {
  const n = cov.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const symCov = symmetrize(cov);
  const eig = conditionStats(symCov);
  const L = Math.max(1e-6, eig.maxEig);
  let step = 1 / L;

  let w = new Array<number>(n).fill(1 / n);
  let obj = 0.5 * quadForm(symCov, w);

  for (let iter = 0; iter < 1500; iter++) {
    const grad = matVec(symCov, w);
    let cand: number[] = w;
    let candObj = obj;
    // Backtracking line search
    let alpha = step;
    for (let ls = 0; ls < 12; ls++) {
      cand = projectBoxSimplex(w.map((wi, i) => wi - alpha * grad[i]), maxW);
      candObj = 0.5 * quadForm(symCov, cand);
      if (candObj <= obj + 1e-13) break;
      alpha *= 0.5;
    }

    let maxDelta = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(cand[i] - w[i]);
      if (d > maxDelta) maxDelta = d;
    }
    // Barzilai-Borwein step adaptation
    const gradNext = matVec(symCov, cand);
    let sDotS = 0;
    let sDotY = 0;
    for (let i = 0; i < n; i++) {
      const s = cand[i] - w[i];
      const y = gradNext[i] - grad[i];
      sDotS += s * s;
      sDotY += s * y;
    }
    if (sDotY > 1e-16 && sDotS > 1e-16) {
      step = Math.max(1 / (4 * L), Math.min(16 / L, sDotS / sDotY));
    }

    w = cand;
    obj = candObj;
    if (maxDelta < 1e-10) break;
  }
  return w;
}

// =========================================================================
// 6. Optimizer 2: Mean-Variance QP + 25-Point Efficient Frontier & Max Sharpe
// =========================================================================

export function solveMeanVariance(
  cov: number[][],
  mu: number[],
  riskAversionGamma: number,
  maxW = 1.0,
): number[] {
  const n = cov.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const symCov = symmetrize(cov);
  const invGamma = 1 / Math.max(1e-4, riskAversionGamma);
  const eig = conditionStats(symCov);
  const L = Math.max(1e-6, eig.maxEig);
  let step = 1 / L;

  const evalObj = (w: number[]) => 0.5 * quadForm(symCov, w) - invGamma * dot(mu, w);

  let w = new Array<number>(n).fill(1 / n);
  let obj = evalObj(w);

  for (let iter = 0; iter < 1200; iter++) {
    const sw = matVec(symCov, w);
    const grad = sw.map((v, i) => v - invGamma * mu[i]);
    let cand = w;
    let candObj = obj;
    let alpha = step;
    for (let ls = 0; ls < 12; ls++) {
      cand = projectBoxSimplex(w.map((wi, i) => wi - alpha * grad[i]), maxW);
      candObj = evalObj(cand);
      if (candObj <= obj + 1e-13) break;
      alpha *= 0.5;
    }

    let maxDelta = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(cand[i] - w[i]);
      if (d > maxDelta) maxDelta = d;
    }

    const swNext = matVec(symCov, cand);
    let sDotS = 0;
    let sDotY = 0;
    for (let i = 0; i < n; i++) {
      const s = cand[i] - w[i];
      const y = swNext[i] - sw[i];
      sDotS += s * s;
      sDotY += s * y;
    }
    if (sDotY > 1e-16 && sDotS > 1e-16) {
      step = Math.max(1 / (4 * L), Math.min(20 / L, sDotS / sDotY));
    }

    w = cand;
    obj = candObj;
    if (maxDelta < 1e-9) break;
  }
  return w;
}

export function traceEfficientFrontierAndMaxSharpe(
  cov: number[][],
  mu: number[],
  rf: number,
  maxW = 1.0,
  numPoints = 25,
): { frontier: FrontierPoint[]; maxSharpeWeights: number[] } {
  const n = cov.length;
  if (n === 0) return { frontier: [], maxSharpeWeights: [] };
  if (n === 1) {
    const v = Math.sqrt(Math.max(EPS, cov[0][0]));
    return {
      frontier: [{ annVol: v, annReturn: mu[0], sharpe: (mu[0] - rf) / v, weights: [1] }],
      maxSharpeWeights: [1],
    };
  }

  // Logarithmic risk-aversion grid from high risk tolerance (0.05) to GMV (5000)
  const gammas: number[] = [];
  const loLog = Math.log(0.05);
  const hiLog = Math.log(5000);
  for (let i = 0; i < numPoints; i++) {
    const frac = i / Math.max(1, numPoints - 1);
    gammas.push(Math.exp(hiLog - frac * (hiLog - loLog)));
  }

  const pts: FrontierPoint[] = [];
  let bestSharpe = -Infinity;
  let bestWeights = solveMinVariance(cov, maxW);

  const evalPoint = (w: number[]): FrontierPoint => {
    const annReturn = dot(mu, w);
    const annVol = Math.sqrt(Math.max(EPS, quadForm(cov, w)));
    const sharpe = (annReturn - rf) / annVol;
    return { annVol, annReturn, sharpe, weights: w };
  };

  for (const g of gammas) {
    const w = solveMeanVariance(cov, mu, g, maxW);
    const pt = evalPoint(w);
    pts.push(pt);
    if (pt.sharpe > bestSharpe) {
      bestSharpe = pt.sharpe;
      bestWeights = w;
    }
  }

  // Refine Max Sharpe locally via golden-section search on a dense gamma sweep
  const denseGammas = [0.1, 0.25, 0.5, 0.8, 1.2, 1.8, 2.5, 3.5, 5, 8, 12, 20, 35, 60];
  for (const g of denseGammas) {
    const w = solveMeanVariance(cov, mu, g, maxW);
    const pt = evalPoint(w);
    if (pt.sharpe > bestSharpe) {
      bestSharpe = pt.sharpe;
      bestWeights = w;
    }
  }

  // Sort ascending by volatility for smooth frontier line rendering
  pts.sort((a, b) => a.annVol - b.annVol);
  return { frontier: pts, maxSharpeWeights: bestWeights };
}

// =========================================================================
// 7. Optimizer 3: Hierarchical Risk Parity (Lopez de Prado 2016)
// =========================================================================

function getClusterIVPVar(cov: number[][], indices: number[]): number {
  if (indices.length === 0) return 0;
  if (indices.length === 1) return Math.max(EPS, cov[indices[0]][indices[0]]);

  // Inverse-variance weights within cluster
  const iv = indices.map((idx) => 1 / Math.max(EPS, cov[idx][idx]));
  const sumIv = iv.reduce((a, b) => a + b, 0);
  const w = iv.map((v) => v / sumIv);

  let clusterVar = 0;
  for (let a = 0; a < indices.length; a++) {
    const ia = indices[a];
    for (let b = 0; b < indices.length; b++) {
      clusterVar += w[a] * w[b] * cov[ia][indices[b]];
    }
  }
  return Math.max(EPS, clusterVar);
}

/**
 * Exact 3-stage Hierarchical Risk Parity (Lopez de Prado 2016):
 *  1. Distance d_ij = sqrt(0.5 * (1 - rho_ij)) + agglomerative clustering (Single / Average / Ward)
 *  2. Quasi-diagonalization via recursive tree leaf ordering
 *  3. Recursive bisection using inverse-variance cluster variance
 */
export function solveHRP(
  cov: number[][],
  corr: number[][],
  symbols: string[],
  linkage: HrpLinkage = 'single',
  maxW = 1.0,
): HrpTreeResult {
  const n = cov.length;
  if (n === 0) {
    return { linkage, distanceMatrix: [], nodes: [], rootId: -1, leafOrder: [], orderedSymbols: [], orderedCorr: [], weights: [] };
  }
  if (n === 1) {
    return {
      linkage,
      distanceMatrix: [[0]],
      nodes: [{ id: 0, left: null, right: null, height: 0, count: 1, leafIndex: 0, symbol: symbols[0] }],
      rootId: 0,
      leafOrder: [0],
      orderedSymbols: [symbols[0]],
      orderedCorr: [[1]],
      weights: [1],
    };
  }

  // Stage 1: Correlation distance matrix d_ij = sqrt(0.5 * (1 - rho_ij))
  const dist: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const rho = Math.max(-1, Math.min(1, corr[i][j]));
      const d = Math.sqrt(Math.max(0, 0.5 * (1 - rho)));
      dist[i][j] = d;
      dist[j][i] = d;
    }
  }

  // Agglomerative hierarchical clustering
  const nodes: DendrogramNode[] = [];
  interface ActiveCluster {
    nodeId: number;
    members: number[];
  }
  const active: ActiveCluster[] = [];
  for (let i = 0; i < n; i++) {
    nodes.push({ id: i, left: null, right: null, height: 0, count: 1, leafIndex: i, symbol: symbols[i] });
    active.push({ nodeId: i, members: [i] });
  }

  // Maintain pairwise cluster distance table via Lance-Williams formula
  const cDist = new Map<string, number>();
  const keyOf = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      cDist.set(keyOf(i, j), dist[i][j]);
    }
  }

  let nextId = n;
  while (active.length > 1) {
    let bestA = 0;
    let bestB = 1;
    let bestD = Infinity;
    for (let a = 0; a < active.length; a++) {
      for (let b = a + 1; b < active.length; b++) {
        const d = cDist.get(keyOf(active[a].nodeId, active[b].nodeId)) ?? 1;
        if (d < bestD - 1e-12 || (Math.abs(d - bestD) <= 1e-12 && active[a].nodeId < active[bestA].nodeId)) {
          bestD = d;
          bestA = a;
          bestB = b;
        }
      }
    }

    const cA = active[bestA];
    const cB = active[bestB];
    const nA = cA.members.length;
    const nB = cB.members.length;
    const mergedId = nextId++;
    const mergedMembers = [...cA.members, ...cB.members];
    nodes.push({
      id: mergedId,
      left: cA.nodeId,
      right: cB.nodeId,
      height: Math.max(0, bestD),
      count: nA + nB,
    });

    // Update Lance-Williams distances to all other active clusters
    for (let k = 0; k < active.length; k++) {
      if (k === bestA || k === bestB) continue;
      const cK = active[k];
      const nK = cK.members.length;
      const dAK = cDist.get(keyOf(cA.nodeId, cK.nodeId)) ?? 0;
      const dBK = cDist.get(keyOf(cB.nodeId, cK.nodeId)) ?? 0;
      let dNew = 0;
      if (linkage === 'single') {
        dNew = Math.min(dAK, dBK);
      } else if (linkage === 'average') {
        dNew = (nA * dAK + nB * dBK) / (nA + nB);
      } else {
        // Ward linkage
        const num = (nA + nK) * dAK * dAK + (nB + nK) * dBK * dBK - nK * bestD * bestD;
        dNew = Math.sqrt(Math.max(0, num / (nA + nB + nK)));
      }
      cDist.set(keyOf(mergedId, cK.nodeId), dNew);
    }

    active.splice(bestB, 1);
    active.splice(bestA, 1);
    active.push({ nodeId: mergedId, members: mergedMembers });
  }

  const rootId = active[0].nodeId;

  // Stage 2: Quasi-Diagonalization via recursive in-order leaf traversal
  const leafOrder: number[] = [];
  const nodeMap = new Map<number, DendrogramNode>(nodes.map((nd) => [nd.id, nd]));
  const dfsOrder = (id: number) => {
    const nd = nodeMap.get(id);
    if (!nd) return;
    if (nd.leafIndex !== undefined) {
      leafOrder.push(nd.leafIndex);
      return;
    }
    if (nd.left !== null) dfsOrder(nd.left);
    if (nd.right !== null) dfsOrder(nd.right);
  };
  dfsOrder(rootId);

  // Stage 3: Recursive Bisection with Inverse-Variance split factor
  const wOrdered = new Array<number>(n).fill(1.0);
  const queue: number[][] = [leafOrder.slice()];

  while (queue.length > 0) {
    const nextQueue: number[][] = [];
    for (const cluster of queue) {
      if (cluster.length <= 1) continue;
      const mid = Math.floor(cluster.length / 2);
      const leftCluster = cluster.slice(0, mid);
      const rightCluster = cluster.slice(mid);
      const varL = getClusterIVPVar(cov, leftCluster);
      const varR = getClusterIVPVar(cov, rightCluster);
      const alpha = 1 - varL / (varL + varR);

      for (const idx of leftCluster) wOrdered[idx] *= alpha;
      for (const idx of rightCluster) wOrdered[idx] *= 1 - alpha;

      if (leftCluster.length > 1) nextQueue.push(leftCluster);
      if (rightCluster.length > 1) nextQueue.push(rightCluster);
    }
    queue.length = 0;
    queue.push(...nextQueue);
  }

  // Normalize and apply optional cap via box-simplex projection only when violated
  const sumW = wOrdered.reduce((a, b) => a + b, 0);
  let weights = wOrdered.map((v) => v / Math.max(EPS, sumW));
  const cap = Math.max(1 / n, Math.min(1.0, maxW));
  if (cap < 1 - 1e-9 && weights.some((v) => v > cap + 1e-9)) {
    weights = projectBoxSimplex(weights, cap);
  }

  const orderedSymbols = leafOrder.map((idx) => symbols[idx]);
  const orderedCorr = leafOrder.map((i) => leafOrder.map((j) => corr[i][j]));

  return {
    linkage,
    distanceMatrix: dist,
    nodes,
    rootId,
    leafOrder,
    orderedSymbols,
    orderedCorr,
    weights,
  };
}

// =========================================================================
// 8. Optimizer 4: Equal Risk Contribution / Risk Parity (Spinu Log-Barrier)
// =========================================================================

/**
 * Solves exact Equal Risk Contribution via Spinu (2013) convex formulation:
 *   min_{y > 0} 0.5 * y^T Sigma y - (1/N) * sum_i ln(y_i)
 * using damped Newton-Raphson with exact analytical Hessian H = Sigma + diag(1 / (N y_i^2)).
 */
export function solveERC(cov: number[][], maxW = 1.0): number[] {
  const n = cov.length;
  if (n === 0) return [];
  if (n === 1) return [1];
  const symCov = symmetrize(cov);
  const invN = 1 / n;

  // Initialize with inverse-volatility heuristic
  let y = symCov.map((row, i) => 1 / Math.sqrt(Math.max(EPS, row[i])));
  const yNorm = Math.sqrt(Math.max(EPS, quadForm(symCov, y)));
  y = y.map((v) => v / yNorm);

  const evalObj = (vec: number[]) => {
    let logSum = 0;
    for (let i = 0; i < n; i++) logSum += Math.log(Math.max(1e-18, vec[i]));
    return 0.5 * quadForm(symCov, vec) - invN * logSum;
  };

  let obj = evalObj(y);

  for (let iter = 0; iter < 80; iter++) {
    const sy = matVec(symCov, y);
    const grad = sy.map((v, i) => v - invN / y[i]);
    let gradNorm = 0;
    for (let i = 0; i < n; i++) gradNorm = Math.max(gradNorm, Math.abs(grad[i]));
    if (gradNorm < 1e-11) break;

    // Exact Hessian H = Sigma + diag(1 / (N y_i^2))
    const H = symCov.map((row, i) =>
      row.map((val, j) => (i === j ? val + invN / (y[i] * y[i]) : val)),
    );
    const HInv = invertMatrix(H, 1e-12);
    const dir = matVec(HInv, grad).map((v) => -v);

    // Backtracking line search enforcing strict positivity y + alpha * dir > 0
    let alpha = 1.0;
    for (let i = 0; i < n; i++) {
      if (dir[i] < 0) {
        alpha = Math.min(alpha, -0.95 * (y[i] / dir[i]));
      }
    }
    const dirDeriv = dot(grad, dir);
    let accepted = false;
    for (let ls = 0; ls < 25; ls++) {
      const yCand = y.map((yi, i) => yi + alpha * dir[i]);
      if (yCand.every((v) => v > 1e-14)) {
        const candObj = evalObj(yCand);
        if (candObj <= obj + 1e-4 * alpha * dirDeriv) {
          y = yCand;
          obj = candObj;
          accepted = true;
          break;
        }
      }
      alpha *= 0.5;
    }
    if (!accepted) break;
  }

  const sumY = y.reduce((a, b) => a + b, 0);
  let w = y.map((v) => v / Math.max(EPS, sumY));
  const cap = Math.max(1 / n, Math.min(1.0, maxW));
  if (cap < 1 - 1e-9 && w.some((v) => v > cap + 1e-9)) {
    w = projectBoxSimplex(w, cap);
  }
  return w;
}

// =========================================================================
// 9. Optimizer 5: Minimum-CVaR (Rockafellar-Uryasev 95% Empirical Tail)
// =========================================================================

/**
 * Minimizes Rockafellar-Uryasev empirical CVaR_alpha:
 *   min_{w, zeta} zeta + (1 / ((1 - alpha) * T)) * sum_t max(-r_t^T w - zeta, 0)
 * using smooth Huber-ReLU projected gradient descent over the box-simplex.
 */
export function solveMinCVaR(
  returns: number[][],
  alpha = 0.95,
  maxW = 1.0,
): number[] {
  const T = returns.length;
  const n = returns[0]?.length ?? 0;
  if (n === 0) return [];
  if (n === 1) return [1];
  if (T < 10) return new Array<number>(n).fill(1 / n);

  const invTail = 1 / ((1 - alpha) * T);
  let w = new Array<number>(n).fill(1 / n);
  const initLosses = returns.map((row) => -dot(row, w)).sort((a, b) => a - b);
  let zeta = quantile(initLosses, alpha);
  const smoothEps = 1e-4;

  const evalGradAndObj = (wv: number[], zv: number) => {
    let obj = zv;
    const gW = new Array<number>(n).fill(0);
    let gZ = 1;
    for (let t = 0; t < T; t++) {
      const rt = returns[t];
      const u = -dot(rt, wv) - zv;
      if (u >= smoothEps) {
        obj += invTail * u;
        gZ -= invTail;
        for (let i = 0; i < n; i++) gW[i] -= invTail * rt[i];
      } else if (u > -smoothEps) {
        // Quadratic smoothing on [-eps, eps]
        const s = (u + smoothEps) / (2 * smoothEps);
        obj += invTail * ((u + smoothEps) * (u + smoothEps)) / (4 * smoothEps);
        gZ -= invTail * s;
        const coef = invTail * s;
        for (let i = 0; i < n; i++) gW[i] -= coef * rt[i];
      }
    }
    return { obj, gW, gZ };
  };

  let cur = evalGradAndObj(w, zeta);
  let lrW = 0.08;
  let lrZ = 0.005;

  for (let iter = 0; iter < 450; iter++) {
    const scale = 1 / Math.sqrt(1 + iter * 0.03);
    const stepW = lrW * scale;
    const stepZ = lrZ * scale;

    const wCand = projectBoxSimplex(
      w.map((wi, i) => wi - stepW * cur.gW[i]),
      maxW,
    );
    const zCand = zeta - stepZ * cur.gZ;
    const next = evalGradAndObj(wCand, zCand);

    if (next.obj <= cur.obj + 1e-10) {
      w = wCand;
      zeta = zCand;
      cur = next;
    } else {
      lrW *= 0.82;
      lrZ *= 0.82;
      if (lrW < 1e-6) break;
    }
  }
  return w;
}

// =========================================================================
// 10. Black-Litterman Posterior Engine
// =========================================================================

export function solveBlackLitterman(params: {
  symbols: string[];
  covAnn: number[][];
  equilibriumWeights?: number[];
  views: BlackLittermanView[];
  riskAversion?: number;
  tau?: number;
  rf?: number;
  maxW?: number;
  returns?: number[][];
}): BlackLittermanResult {
  const { symbols, covAnn, views, returns } = params;
  const n = symbols.length;
  const lambda = params.riskAversion ?? 2.5;
  const tau = Math.max(0.001, Math.min(0.5, params.tau ?? 0.05));
  const rf = params.rf ?? 0.043;
  const maxW = params.maxW ?? 1.0;

  // Default equilibrium weights: inverse-volatility proxy (robust & uninformative)
  const rawEq =
    params.equilibriumWeights && params.equilibriumWeights.length === n
      ? params.equilibriumWeights
      : covAnn.map((r, i) => 1 / Math.sqrt(Math.max(EPS, r[i])));
  const eqSum = rawEq.reduce((a, b) => a + b, 0);
  const wEq = rawEq.map((v) => v / Math.max(EPS, eqSum));

  // Implied equilibrium excess returns Pi = lambda * Sigma * w_eq
  const Pi = matVec(covAnn, wEq).map((v) => lambda * v);
  const symSigma = symmetrize(covAnn);

  // Filter valid views matching basket assets
  const symIdx = new Map<string, number>(symbols.map((s, i) => [s, i]));
  const P: number[][] = [];
  const Q: number[] = [];
  const omegaDiag: number[] = [];

  for (const v of views) {
    const idxA = symIdx.get(v.assetA.toUpperCase());
    if (idxA === undefined) continue;
    const conf = Math.max(0.05, Math.min(0.99, v.confidence));
    const pRow = new Array<number>(n).fill(0);

    if (v.kind === 'absolute') {
      pRow[idxA] = 1;
    } else {
      const idxB = v.assetB ? symIdx.get(v.assetB.toUpperCase()) : undefined;
      if (idxB === undefined || idxB === idxA) continue;
      pRow[idxA] = 1;
      pRow[idxB] = -1;
    }

    // He & Litterman / Idzorek uncertainty mapping: Omega_kk = ((1 - c)/c) * p_k^T (tau * Sigma) p_k
    const priorViewVar = Math.max(1e-10, tau * quadForm(symSigma, pRow));
    const om = ((1 - conf) / conf) * priorViewVar;
    P.push(pRow);
    Q.push(v.expectedReturnAnn);
    omegaDiag.push(Math.max(1e-12, om));
  }

  let muBL = Pi.slice();
  let covBL = symSigma.map((r) => [...r]);

  if (P.length > 0) {
    const tauSigma = symSigma.map((r) => r.map((val) => tau * val));
    const invTauSigma = invertMatrix(tauSigma, 1e-10);
    const Pt = transpose(P);

    // P^T Omega^-1 P and P^T Omega^-1 Q
    const PtOmegaInv = Pt.map((row) => row.map((val, k) => val / omegaDiag[k]));
    const PtOmegaInvP = matMul(PtOmegaInv, P);
    const PtOmegaInvQ = matVec(PtOmegaInv, Q);

    const precision = invTauSigma.map((row, i) =>
      row.map((val, j) => val + PtOmegaInvP[i][j]),
    );
    const postMeanCov = invertMatrix(precision, 1e-10);
    const rhs = matVec(invTauSigma, Pi).map((v, i) => v + PtOmegaInvQ[i]);

    muBL = matVec(postMeanCov, rhs);
    covBL = symmetrize(
      symSigma.map((row, i) => row.map((val, j) => val + postMeanCov[i][j])),
    );
  }

  // Convert excess posterior returns to total expected returns by adding rf for MSR comparison
  const muBLTotal = muBL.map((v) => v + rf);
  const { maxSharpeWeights } = traceEfficientFrontierAndMaxSharpe(covBL, muBLTotal, rf, maxW, 20);
  const metrics = computePortfolioMetrics(
    'bl',
    'Black-Litterman',
    maxSharpeWeights,
    muBLTotal,
    covBL,
    rf,
    returns,
  );

  return {
    equilibriumWeights: wEq,
    impliedReturns: Pi,
    posteriorReturns: muBL,
    posteriorCov: covBL,
    optimalWeights: metrics.weights,
    viewCount: P.length,
    tau,
    riskAversion: lambda,
    metrics,
  };
}

/**
 * Generates calibrated relative momentum views (12-1M trailing return Z-scores)
 * for one-click "Seed Views from FACTOR / Momentum".
 */
export function seedViewsFromMomentum(
  symbols: string[],
  returns: number[][],
): BlackLittermanView[] {
  const T = returns.length;
  const n = symbols.length;
  if (n < 2 || T < 30) return [];

  const endIdx = T > 42 ? T - 21 : T;
  const startIdx = Math.max(0, endIdx - 231);
  const scores = symbols.map((_, j) => {
    let s = 0;
    let c = 0;
    for (let t = startIdx; t < endIdx; t++) {
      s += returns[t][j];
      c += 1;
    }
    return c > 0 ? (s / c) * ANN_FACTOR : 0;
  });

  const ranked = scores
    .map((sc, i) => ({ sym: symbols[i], score: sc }))
    .sort((a, b) => b.score - a.score);

  const views: BlackLittermanView[] = [];
  if (ranked.length >= 2) {
    const spread1 = Math.max(0.02, Math.min(0.12, (ranked[0].score - ranked[ranked.length - 1].score) * 0.35));
    views.push({
      id: `seed-rel-1`,
      kind: 'relative',
      assetA: ranked[0].sym,
      assetB: ranked[ranked.length - 1].sym,
      expectedReturnAnn: Number(spread1.toFixed(3)),
      confidence: 0.65,
    });
  }
  if (ranked.length >= 4) {
    const spread2 = Math.max(0.015, Math.min(0.09, (ranked[1].score - ranked[ranked.length - 2].score) * 0.3));
    views.push({
      id: `seed-rel-2`,
      kind: 'relative',
      assetA: ranked[1].sym,
      assetB: ranked[ranked.length - 2].sym,
      expectedReturnAnn: Number(spread2.toFixed(3)),
      confidence: 0.50,
    });
  }
  return views;
}

// =========================================================================
// 11. Walk-Forward Out-of-Sample Backtest Engine
// =========================================================================

export function runWalkForwardBacktest(params: {
  aligned: AlignedReturnMatrix;
  windowDays: 126 | 252;
  cadence: RebalanceCadence;
  costBps: number;
  rf: number;
  maxW: number;
  target: ShrinkageTarget;
  linkage: HrpLinkage;
}): Record<OptimizerId, WalkForwardStrategyResult> | null {
  const { aligned, windowDays, cadence, costBps, rf, maxW, target, linkage } = params;
  const { returns, dates, symbols, nObs, nAssets } = aligned;
  if (nObs < windowDays + 20 || nAssets < 2) return null;

  const costRate = Math.max(0, costBps) / 10000;
  const rebEvery = cadence === 'monthly' ? 21 : 63;
  const ids: OptimizerId[] = ['hrp', 'erc', 'msr', 'gmv', 'min_cvar', 'bl', 'ew'];
  const labels: Record<OptimizerId, string> = {
    hrp: 'HRP',
    erc: 'ERC Parity',
    msr: 'LW-MSR',
    gmv: 'LW-GMV',
    min_cvar: 'Min-CVaR 95%',
    bl: 'Black-Litterman',
    ew: '1/N Equal',
  };

  const state = new Map<OptimizerId, {
    weights: number[];
    equity: number;
    peak: number;
    maxDd: number;
    turnovers: number[];
    stepRets: number[];
    eqCurve: number[];
    ddCurve: number[];
    effBets: number[];
    divRatios: number[];
  }>();
  for (const id of ids) {
    state.set(id, {
      weights: new Array<number>(nAssets).fill(1 / nAssets),
      equity: 1.0,
      peak: 1.0,
      maxDd: 0,
      turnovers: [],
      stepRets: [],
      eqCurve: [1.0],
      ddCurve: [0],
      effBets: [],
      divRatios: [],
    });
  }

  const outDates: string[] = [dates[windowDays - 1]];

  for (let t = windowDays; t < nObs; t++) {
    outDates.push(dates[t]);
    const isRebalance = (t - windowDays) % rebEvery === 0;

    if (isRebalance) {
      const winSlice = returns.slice(t - windowDays, t);
      const lwWin = computeLedoitWolfShrinkage(winSlice, target, ANN_FACTOR);
      const muWin = symbols.map((_, j) => {
        let s = 0;
        for (let k = 0; k < winSlice.length; k++) s += winSlice[k][j];
        return (s / winSlice.length) * ANN_FACTOR;
      });
      const hrpWin = solveHRP(lwWin.shrunkCov, lwWin.sampleCorr, symbols, linkage, maxW);
      const ercWin = solveERC(lwWin.shrunkCov, maxW);
      const gmvWin = solveMinVariance(lwWin.shrunkCov, maxW);
      const msrWin = traceEfficientFrontierAndMaxSharpe(lwWin.shrunkCov, muWin, rf, maxW, 12).maxSharpeWeights;
      const cvarWin = solveMinCVaR(winSlice, 0.95, maxW);
      const blWin = solveBlackLitterman({
        symbols,
        covAnn: lwWin.shrunkCov,
        views: [],
        rf,
        maxW,
      }).optimalWeights;
      const ewWin = new Array<number>(nAssets).fill(1 / nAssets);

      const newWMap: Record<OptimizerId, number[]> = {
        hrp: hrpWin.weights,
        erc: ercWin,
        msr: msrWin,
        gmv: gmvWin,
        min_cvar: cvarWin,
        bl: blWin,
        ew: ewWin,
      };

      for (const id of ids) {
        const st = state.get(id)!;
        const wNew = newWMap[id];
        let to = 0;
        let hhi = 0;
        let wVol = 0;
        for (let i = 0; i < nAssets; i++) {
          to += 0.5 * Math.abs(wNew[i] - st.weights[i]);
          hhi += wNew[i] * wNew[i];
          wVol += wNew[i] * Math.sqrt(Math.max(0, lwWin.shrunkCov[i][i]));
        }
        const pVol = Math.sqrt(Math.max(EPS, quadForm(lwWin.shrunkCov, wNew)));
        st.turnovers.push(to);
        st.effBets.push(hhi > 0 ? 1 / hhi : nAssets);
        st.divRatios.push(pVol > 0 ? wVol / pVol : 1);
        // Apply transaction cost drag on rebalance bar
        st.equity *= Math.max(0.0001, 1 - costRate * 2 * to);
        st.weights = wNew;
      }
    }

    const dayRets = returns[t];
    for (const id of ids) {
      const st = state.get(id)!;
      const portLogRet = dot(dayRets, st.weights);
      const portSimpRet = Math.exp(portLogRet) - 1;
      st.equity *= Math.max(0.0001, 1 + portSimpRet);
      if (st.equity > st.peak) st.peak = st.equity;
      const dd = (st.equity - st.peak) / st.peak;
      if (dd < st.maxDd) st.maxDd = dd;

      // Drift weights naturally after daily returns
      const drifted = st.weights.map((wi, i) => wi * Math.exp(dayRets[i]));
      const dSum = drifted.reduce((a, b) => a + b, 0);
      if (dSum > 0) st.weights = drifted.map((v) => v / dSum);

      st.stepRets.push(portSimpRet);
      st.eqCurve.push(st.equity);
      st.ddCurve.push(dd * 100);
    }
  }

  const out = {} as Record<OptimizerId, WalkForwardStrategyResult>;
  const oosYears = Math.max(1 / 252, (nObs - windowDays) / ANN_FACTOR);

  for (const id of ids) {
    const st = state.get(id)!;
    const annReturn = st.equity > 0 ? Math.pow(st.equity, 1 / oosYears) - 1 : -1;
    const muD = mean(st.stepRets);
    const sdD = st.stepRets.length >= 2 ? stdDev(st.stepRets) : 0;
    const annVol = sdD * Math.sqrt(ANN_FACTOR);
    const sharpe = annVol > 1e-9 ? (muD * ANN_FACTOR - rf) / annVol : 0;

    const downDiffs = st.stepRets.map((r) => Math.min(0, r - rf / ANN_FACTOR));
    const downDev = Math.sqrt(downDiffs.reduce((s, d) => s + d * d, 0) / Math.max(1, downDiffs.length)) * Math.sqrt(ANN_FACTOR);
    const sortino = downDev > 1e-9 ? (annReturn - rf) / downDev : 0;

    const losses = st.stepRets.map((r) => -r).sort((a, b) => b - a);
    const tail99 = Math.max(1, Math.ceil(losses.length * 0.01));
    const cvar99Daily = Math.max(0, losses.slice(0, tail99).reduce((a, b) => a + b, 0) / tail99);

    const rebPerYear = ANN_FACTOR / rebEvery;
    const annTurnover = mean(st.turnovers) * rebPerYear;

    out[id] = {
      id,
      label: labels[id],
      dates: outDates,
      equityCurve: st.eqCurve,
      drawdownPct: st.ddCurve,
      annReturn,
      annVol,
      sharpe,
      sortino,
      maxDrawdown: Math.abs(st.maxDd),
      cvar99Daily,
      annTurnover,
      effectiveBetsAvg: mean(st.effBets),
      diversificationRatioAvg: mean(st.divRatios),
    };
  }
  return out;
}

// =========================================================================
// 12. Full Allocation Lab Orchestrator
// =========================================================================

export function runAllocationAnalysis(params: {
  aligned: AlignedReturnMatrix;
  shrinkageTarget?: ShrinkageTarget;
  linkage?: HrpLinkage;
  maxWeightCap?: number;
  riskFreeRate?: number;
  blViews?: BlackLittermanView[];
  blRiskAversion?: number;
  blTau?: number;
  wfWindowDays?: 126 | 252;
  wfCadence?: RebalanceCadence;
  wfCostBps?: number;
}): AllocationAnalysisResult {
  const { aligned } = params;
  const target = params.shrinkageTarget ?? 'constant_corr';
  const linkage = params.linkage ?? 'single';
  const n = Math.max(1, aligned.nAssets);
  const maxW = Math.max(1 / n, Math.min(1.0, params.maxWeightCap ?? 0.4));
  const rf = params.riskFreeRate ?? 0.043;

  const minFloor = aligned.lowSampleWarning ? 0.2 : 0;
  const lw = computeLedoitWolfShrinkage(aligned.returns, target, ANN_FACTOR, minFloor);

  const muAnn = aligned.symbols.map((_, j) => {
    if (aligned.nObs === 0) return rf;
    let s = 0;
    for (let t = 0; t < aligned.nObs; t++) s += aligned.returns[t][j];
    return (s / aligned.nObs) * ANN_FACTOR;
  });
  const assetVolsAnn = lw.shrunkCov.map((row, i) => Math.sqrt(Math.max(EPS, row[i])));

  const hrp = solveHRP(lw.shrunkCov, lw.sampleCorr, aligned.symbols, linkage, maxW);
  const gmvW = solveMinVariance(lw.shrunkCov, maxW);
  const { frontier, maxSharpeWeights } = traceEfficientFrontierAndMaxSharpe(
    lw.shrunkCov,
    muAnn,
    rf,
    maxW,
    25,
  );
  const ercW = solveERC(lw.shrunkCov, maxW);
  const cvarW = solveMinCVaR(aligned.returns, 0.95, maxW);
  const ewW = new Array<number>(aligned.nAssets).fill(1 / Math.max(1, aligned.nAssets));

  const blackLitterman = solveBlackLitterman({
    symbols: aligned.symbols,
    covAnn: lw.shrunkCov,
    views: params.blViews ?? [],
    riskAversion: params.blRiskAversion ?? 2.5,
    tau: params.blTau ?? 0.05,
    rf,
    maxW,
    returns: aligned.returns,
  });

  const portfolios: Record<OptimizerId, PortfolioMetrics> = {
    hrp: computePortfolioMetrics('hrp', 'HRP', hrp.weights, muAnn, lw.shrunkCov, rf, aligned.returns),
    erc: computePortfolioMetrics('erc', 'ERC Parity', ercW, muAnn, lw.shrunkCov, rf, aligned.returns),
    msr: computePortfolioMetrics('msr', 'LW-MSR', maxSharpeWeights, muAnn, lw.shrunkCov, rf, aligned.returns),
    gmv: computePortfolioMetrics('gmv', 'LW-GMV', gmvW, muAnn, lw.shrunkCov, rf, aligned.returns),
    min_cvar: computePortfolioMetrics('min_cvar', 'Min-CVaR 95%', cvarW, muAnn, lw.shrunkCov, rf, aligned.returns),
    bl: blackLitterman.metrics,
    ew: computePortfolioMetrics('ew', '1/N Equal', ewW, muAnn, lw.shrunkCov, rf, aligned.returns),
  };

  const walkForward = runWalkForwardBacktest({
    aligned,
    windowDays: params.wfWindowDays ?? 126,
    cadence: params.wfCadence ?? 'monthly',
    costBps: params.wfCostBps ?? 5,
    rf,
    maxW,
    target,
    linkage,
  });

  if (walkForward) {
    (Object.keys(portfolios) as OptimizerId[]).forEach((id) => {
      const wf = walkForward[id];
      portfolios[id].turnoverAvg = wf.annTurnover;
      portfolios[id].maxDrawdown = wf.maxDrawdown;
      portfolios[id].sortino = wf.sortino;
      portfolios[id].oosAnnReturn = wf.annReturn;
      portfolios[id].oosAnnVol = wf.annVol;
      portfolios[id].oosSharpe = wf.sharpe;
      portfolios[id].oosCvar99Daily = wf.cvar99Daily;
    });
  }

  return {
    aligned,
    lw,
    muAnn,
    assetVolsAnn,
    riskFreeRate: rf,
    maxWeightCap: maxW,
    hrp,
    frontier,
    portfolios,
    blackLitterman,
    walkForward,
  };
}
