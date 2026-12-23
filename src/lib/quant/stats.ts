import type { OHLCVBar, PriceMode } from './types';

const EPS = 1e-12;

export function selectPriceSeries(bars: OHLCVBar[], mode: PriceMode): number[] {
  return bars.map((b) =>
    mode === 'nominal' ? b.close : mode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
  );
}

export function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function cleanNumbers(arr: number[]): number[] {
  return arr.filter((v) => Number.isFinite(v));
}

export function clampVariance(v: number): number {
  return Number.isFinite(v) && v > EPS ? v : EPS;
}

export function mean(arr: number[]): number {
  const valid = cleanNumbers(arr);
  if (valid.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < valid.length; i++) sum += valid[i];
  return sum / valid.length;
}

export function variance(arr: number[], ddof = 1): number {
  const valid = cleanNumbers(arr);
  const n = valid.length;
  if (n <= ddof) return EPS;
  const mu = mean(valid);
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = valid[i] - mu;
    ss += d * d;
  }
  return clampVariance(ss / (n - ddof));
}

export function stdDev(arr: number[], ddof = 1): number {
  return Math.sqrt(variance(arr, ddof));
}

export function quantile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const clamped = Math.max(0, Math.min(1, p));
  const idx = clamped * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

export function computeLogReturns(prices: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const p0 = prices[i - 1];
    const p1 = prices[i];
    if (isFiniteNum(p0) && isFiniteNum(p1) && p0 > 0 && p1 > 0) {
      out.push(Math.log(p1 / p0));
    } else {
      out.push(NaN);
    }
  }
  return out;
}

export function computeSimpleReturns(prices: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const p0 = prices[i - 1];
    const p1 = prices[i];
    if (isFiniteNum(p0) && isFiniteNum(p1) && p0 > 0) {
      out.push(p1 / p0 - 1);
    } else {
      out.push(NaN);
    }
  }
  return out;
}

/** Standard normal PDF */
export function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/** Standard normal CDF (Abramowitz & Stegun 26.2.17) */
export function normalCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1.0 / (1.0 + p * absX);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1.0 + sign * y);
}

/** Inverse standard normal CDF (Acklam's rational approximation) */
export function normalInvCdf(p: number): number {
  if (p <= 0) return -8.5;
  if (p >= 1) return 8.5;
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.383577518672690e2,
    -3.066479806614716e1,
    2.506628277459239e0,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838e0,
    -2.549732539343734e0,
    4.374664141464968e0,
    2.938163982698783e0,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996e0,
    3.754408661907416e0,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/** Lanczos approximation of log Gamma */
export function logGamma(z: number): number {
  const g = 7;
  const coeffs = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = coeffs[0];
  const zm = z - 1;
  for (let i = 1; i < g + 2; i++) {
    x += coeffs[i] / (zm + i);
  }
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Student's t PDF with location mu, scale sigma, df nu */
export function studentTPdf(x: number, mu: number, sigma: number, nu: number): number {
  const s = Math.max(sigma, 1e-9);
  const v = Math.max(nu, 2.05);
  const z = (x - mu) / s;
  const logC = logGamma((v + 1) / 2) - logGamma(v / 2) - 0.5 * Math.log(v * Math.PI) - Math.log(s);
  return Math.exp(logC - ((v + 1) / 2) * Math.log(1 + (z * z) / v));
}

export interface MomentsResult {
  n: number;
  mean: number;
  variance: number;
  stdDev: number;
  annualizedReturn: number;
  annualizedVolatility: number;
  sharpeRatio: number;
  sortinoRatio: number;
  skewness: number;
  excessKurtosis: number;
  jarqueBera: number;
  jbPValue: number;
  min: number;
  max: number;
  median: number;
  q05: number;
  q95: number;
}

export function computeMoments(returns: number[], periodsPerYear = 252, riskFreeRate = 0.04): MomentsResult {
  const valid = cleanNumbers(returns);
  const n = valid.length;
  if (n < 4) {
    return {
      n,
      mean: 0,
      variance: 0,
      stdDev: 0,
      annualizedReturn: 0,
      annualizedVolatility: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      skewness: 0,
      excessKurtosis: 0,
      jarqueBera: 0,
      jbPValue: 1,
      min: 0,
      max: 0,
      median: 0,
      q05: 0,
      q95: 0,
    };
  }

  const mu = mean(valid);
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  let downsideSq = 0;
  const rfPerPeriod = riskFreeRate / periodsPerYear;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let i = 0; i < n; i++) {
    const d = valid[i] - mu;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
    if (valid[i] < rfPerPeriod) {
      const dd = valid[i] - rfPerPeriod;
      downsideSq += dd * dd;
    }
    if (valid[i] < minV) minV = valid[i];
    if (valid[i] > maxV) maxV = valid[i];
  }

  const varPop = clampVariance(m2 / n);
  const varSample = clampVariance(m2 / (n - 1));
  const sigmaPop = Math.sqrt(varPop);
  const sigmaSample = Math.sqrt(varSample);

  const skew = (m3 / n) / Math.pow(sigmaPop, 3);
  const excessKurt = (m4 / n) / (varPop * varPop) - 3;
  const jb = (n / 6) * (skew * skew + (excessKurt * excessKurt) / 4);
  // Chi-squared with df=2 has exact survival function exp(-x/2)
  const jbPValue = Math.max(0, Math.min(1, Math.exp(-0.5 * jb)));

  const annRet = mu * periodsPerYear;
  const annVol = sigmaSample * Math.sqrt(periodsPerYear);
  const sharpe = annVol > 1e-9 ? (annRet - riskFreeRate) / annVol : 0;
  const downsideDev = Math.sqrt(clampVariance(downsideSq / n)) * Math.sqrt(periodsPerYear);
  const sortino = downsideDev > 1e-9 ? (annRet - riskFreeRate) / downsideDev : 0;

  const sorted = [...valid].sort((a, b) => a - b);

  return {
    n,
    mean: mu,
    variance: varSample,
    stdDev: sigmaSample,
    annualizedReturn: annRet,
    annualizedVolatility: annVol,
    sharpeRatio: sharpe,
    sortinoRatio: sortino,
    skewness: skew,
    excessKurtosis: excessKurt,
    jarqueBera: jb,
    jbPValue,
    min: minV,
    max: maxV,
    median: quantile(sorted, 0.5),
    q05: quantile(sorted, 0.05),
    q95: quantile(sorted, 0.95),
  };
}

/** Fit Student's t distribution (mu, sigma, df nu) via profile log-likelihood */
export function fitStudentT(returns: number[]): { mu: number; sigma: number; nu: number; logLik: number } {
  const valid = cleanNumbers(returns);
  const n = valid.length;
  if (n < 10) {
    return { mu: mean(valid), sigma: Math.max(stdDev(valid), 1e-6), nu: 10, logLik: 0 };
  }
  const mu0 = mean(valid);
  const s0 = Math.max(stdDev(valid), 1e-6);

  const evalNu = (nu: number) => {
    // Iterative EM / weighted MLE for mu and scale given fixed nu
    let mu = mu0;
    let scale = s0 * Math.sqrt(Math.max(nu - 2, 0.5) / nu);
    for (let iter = 0; iter < 15; iter++) {
      let wSum = 0;
      let wxSum = 0;
      let wd2Sum = 0;
      for (let i = 0; i < n; i++) {
        const d = valid[i] - mu;
        const w = (nu + 1) / (nu + (d * d) / Math.max(scale * scale, EPS));
        wSum += w;
        wxSum += w * valid[i];
      }
      mu = wxSum / Math.max(wSum, EPS);
      for (let i = 0; i < n; i++) {
        const d = valid[i] - mu;
        const w = (nu + 1) / (nu + (d * d) / Math.max(scale * scale, EPS));
        wd2Sum += w * d * d;
      }
      scale = Math.sqrt(Math.max(wd2Sum / n, EPS));
    }
    let ll = 0;
    for (let i = 0; i < n; i++) {
      ll += Math.log(Math.max(studentTPdf(valid[i], mu, scale, nu), 1e-300));
    }
    return { mu, sigma: scale, nu, logLik: ll };
  };

  let best = evalNu(6);
  const grid = [2.2, 2.6, 3.0, 3.5, 4.0, 5.0, 6.5, 8.0, 10, 13, 18, 25, 40, 80];
  for (const nu of grid) {
    const res = evalNu(nu);
    if (res.logLik > best.logLik) best = res;
  }
  // Local refinement
  for (let step = 0; step < 3; step++) {
    const delta = Math.max(0.15, best.nu * 0.12) / (step + 1);
    for (const candidate of [best.nu - delta, best.nu + delta]) {
      if (candidate >= 2.1 && candidate <= 100) {
        const res = evalNu(candidate);
        if (res.logLik > best.logLik) best = res;
      }
    }
  }
  return best;
}

export interface HistogramResult {
  bins: number[]; // bin centers
  edges: number[];
  densities: number[];
  counts: number[];
  normalCurve: number[];
  studentTCurve: number[];
  studentTFit: { mu: number; sigma: number; nu: number; logLik: number };
}

export function buildReturnHistogram(returns: number[], numBins = 40): HistogramResult {
  const valid = cleanNumbers(returns);
  const n = valid.length;
  if (n < 5) {
    return {
      bins: [],
      edges: [],
      densities: [],
      counts: [],
      normalCurve: [],
      studentTCurve: [],
      studentTFit: { mu: 0, sigma: 0.01, nu: 10, logLik: 0 },
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const minV = sorted[0];
  const maxV = sorted[n - 1];
  const span = Math.max(maxV - minV, 1e-6);
  const bw = span / numBins;
  const edges: number[] = [];
  const bins: number[] = [];
  const counts = new Array<number>(numBins).fill(0);

  for (let i = 0; i <= numBins; i++) edges.push(minV + i * bw);
  for (let i = 0; i < numBins; i++) bins.push(minV + (i + 0.5) * bw);

  for (let i = 0; i < n; i++) {
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((valid[i] - minV) / bw)));
    counts[idx]++;
  }
  const densities = counts.map((c) => c / (n * bw));
  const mu = mean(valid);
  const sigma = stdDev(valid);
  const tFit = fitStudentT(valid);

  const normalCurve = bins.map((x) => normalPdf((x - mu) / sigma) / sigma);
  const studentTCurve = bins.map((x) => studentTPdf(x, tFit.mu, tFit.sigma, tFit.nu));

  return { bins, edges, densities, counts, normalCurve, studentTCurve, studentTFit: tFit };
}

export interface QQPoint {
  theoretical: number;
  empirical: number;
}

export function computeNormalQQ(returns: number[]): { points: QQPoint[]; slope: number; intercept: number } {
  const valid = cleanNumbers(returns);
  const n = valid.length;
  if (n < 5) return { points: [], slope: 1, intercept: 0 };
  const sorted = [...valid].sort((a, b) => a - b);
  const mu = mean(valid);
  const sigma = stdDev(valid);
  // Downsample smoothly if huge
  const step = n > 250 ? n / 250 : 1;
  const points: QQPoint[] = [];
  for (let i = 0; i < n; i = Math.floor(i + step) === i ? i + 1 : i + step) {
    const idx = Math.min(n - 1, Math.floor(i));
    const p = (idx + 0.5) / n;
    points.push({
      theoretical: normalInvCdf(p),
      empirical: sorted[idx],
    });
  }
  return { points, slope: sigma, intercept: mu };
}

/** Ordinary Least Squares helper: returns beta vector */
export function solveOLS(X: number[][], y: number[]): number[] {
  const n = X.length;
  const k = X[0]?.length ?? 0;
  if (n === 0 || k === 0) return [];
  // Normal equations: (X'X + ridge*I) b = X'y
  const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const Xty: number[] = new Array<number>(k).fill(0);

  for (let i = 0; i < n; i++) {
    const row = X[i];
    const yi = y[i];
    for (let j = 0; j < k; j++) {
      Xty[j] += row[j] * yi;
      for (let l = 0; l < k; l++) {
        XtX[j][l] += row[j] * row[l];
      }
    }
  }
  // Tiny ridge for numerical stability
  for (let j = 0; j < k; j++) XtX[j][j] += 1e-10;

  return gaussianElimination(XtX, Xty);
}

function gaussianElimination(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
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
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

export interface ADFResult {
  tStatistic: number;
  pValueApprox: number;
  lagsUsed: number;
  critical1pct: number;
  critical5pct: number;
  critical10pct: number;
  stationary5pct: boolean;
  observations: number;
}

/** Augmented Dickey-Fuller test with constant (drift): Δy_t = α + γ y_{t-1} + Σ φ_i Δy_{t-i} + ε_t */
export function adfTest(series: number[], maxLags?: number): ADFResult {
  const y = cleanNumbers(series);
  const n = y.length;
  const crit1 = -3.43;
  const crit5 = -2.86;
  const crit10 = -2.57;

  if (n < 20) {
    return {
      tStatistic: 0,
      pValueApprox: 1,
      lagsUsed: 0,
      critical1pct: crit1,
      critical5pct: crit5,
      critical10pct: crit10,
      stationary5pct: false,
      observations: n,
    };
  }

  const pMax = maxLags ?? Math.min(12, Math.floor(Math.pow(n - 1, 1 / 3) * 1.2));
  const dy: number[] = [];
  for (let i = 1; i < n; i++) dy.push(y[i] - y[i - 1]);

  // Select lag order minimizing BIC
  let bestP = 0;
  let bestBic = Infinity;
  let bestStat = 0;
  let bestObs = 0;

  for (let p = 0; p <= Math.max(0, Math.min(pMax, 10)); p++) {
    const start = p;
    const rows = dy.length - start;
    if (rows < p + 8) continue;

    const X: number[][] = [];
    const target: number[] = [];
    for (let t = start; t < dy.length; t++) {
      const row: number[] = [1, y[t]]; // constant + y_{t-1} (since dy[t] = y[t+1]-y[t])
      for (let j = 1; j <= p; j++) {
        row.push(dy[t - j]);
      }
      X.push(row);
      target.push(dy[t]);
    }

    const beta = solveOLS(X, target);
    const k = beta.length;
    let rss = 0;
    for (let i = 0; i < rows; i++) {
      let pred = 0;
      for (let j = 0; j < k; j++) pred += X[i][j] * beta[j];
      const err = target[i] - pred;
      rss += err * err;
    }
    const sigma2 = clampVariance(rss / Math.max(rows - k, 1));
    const bic = rows * Math.log(clampVariance(rss / rows)) + k * Math.log(rows);

    // Invert X'X for SE(gamma) = SE(beta[1])
    const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < k; j++) {
        for (let l = 0; l < k; l++) XtX[j][l] += X[i][j] * X[i][l];
      }
    }
    for (let j = 0; j < k; j++) XtX[j][j] += 1e-10;
    const e1 = new Array<number>(k).fill(0);
    e1[1] = 1;
    const invCol = gaussianElimination(XtX, e1);
    const seGamma = Math.sqrt(Math.max(sigma2 * Math.max(invCol[1], 1e-12), 1e-12));
    const tStat = beta[1] / seGamma;

    if (bic < bestBic && Number.isFinite(tStat)) {
      bestBic = bic;
      bestP = p;
      bestStat = tStat;
      bestObs = rows;
    }
  }

  // Piecewise MacKinnon approximate p-value (constant, no trend)
  const pVal = macKinnonPValueApprox(bestStat);

  return {
    tStatistic: bestStat,
    pValueApprox: pVal,
    lagsUsed: bestP,
    critical1pct: crit1,
    critical5pct: crit5,
    critical10pct: crit10,
    stationary5pct: bestStat < crit5,
    observations: bestObs,
  };
}

function macKinnonPValueApprox(t: number): number {
  const anchors: [number, number][] = [
    [-6.0, 0.0001],
    [-4.5, 0.0005],
    [-3.9, 0.002],
    [-3.43, 0.01],
    [-3.12, 0.025],
    [-2.86, 0.05],
    [-2.57, 0.1],
    [-2.23, 0.2],
    [-1.95, 0.31],
    [-1.62, 0.47],
    [-1.25, 0.65],
    [-0.75, 0.83],
    [0.0, 0.96],
    [1.0, 0.995],
  ];
  if (t <= anchors[0][0]) return 0.0001;
  if (t >= anchors[anchors.length - 1][0]) return 0.999;
  for (let i = 1; i < anchors.length; i++) {
    if (t <= anchors[i][0]) {
      const [t0, p0] = anchors[i - 1];
      const [t1, p1] = anchors[i];
      const w = (t - t0) / (t1 - t0);
      return p0 + w * (p1 - p0);
    }
  }
  return 0.5;
}

export interface CorrelogramResult {
  lags: number[];
  acf: number[];
  pacf: number[];
  band: number;
  n: number;
  ljungBoxQ: number;
  ljungBoxPValue: number;
}

/** Sample ACF and Durbin-Levinson PACF for lags 1..maxLag */
export function computeCorrelogram(series: number[], maxLag = 15): CorrelogramResult {
  const valid = cleanNumbers(series);
  const n = valid.length;
  const effectiveMax = Math.max(1, Math.min(maxLag, Math.floor(n / 4)));
  if (n < 6) {
    return { lags: [], acf: [], pacf: [], band: 0, n, ljungBoxQ: 0, ljungBoxPValue: 1 };
  }

  const mu = mean(valid);
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const d = valid[i] - mu;
    denom += d * d;
  }
  denom = Math.max(denom, EPS);

  const r: number[] = [1];
  for (let k = 1; k <= effectiveMax; k++) {
    let num = 0;
    for (let t = k; t < n; t++) {
      num += (valid[t] - mu) * (valid[t - k] - mu);
    }
    r.push(Math.max(-1, Math.min(1, num / denom)));
  }

  // Durbin-Levinson recursion for PACF
  const pacf: number[] = [];
  const phi: number[][] = Array.from({ length: effectiveMax + 1 }, () => new Array<number>(effectiveMax + 1).fill(0));
  for (let k = 1; k <= effectiveMax; k++) {
    if (k === 1) {
      phi[1][1] = r[1];
    } else {
      let num = r[k];
      let den = 1;
      for (let j = 1; j < k; j++) {
        num -= phi[k - 1][j] * r[k - j];
        den -= phi[k - 1][j] * r[j];
      }
      phi[k][k] = Math.abs(den) > 1e-10 ? Math.max(-0.999, Math.min(0.999, num / den)) : 0;
      for (let j = 1; j < k; j++) {
        phi[k][j] = phi[k - 1][j] - phi[k][k] * phi[k - 1][k - j];
      }
    }
    pacf.push(phi[k][k]);
  }

  const acf = r.slice(1);
  const lags = Array.from({ length: effectiveMax }, (_, i) => i + 1);
  const band = 1.96 / Math.sqrt(n);

  // Ljung-Box Q statistic
  let q = 0;
  for (let k = 1; k <= Math.min(10, effectiveMax); k++) {
    q += (acf[k - 1] * acf[k - 1]) / (n - k);
  }
  q *= n * (n + 2);
  // Wilson-Hilferty chi-squared p-value approximation for df = min(10, effectiveMax)
  const df = Math.min(10, effectiveMax);
  const z = (Math.pow(q / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  const lbP = 1 - normalCdf(z);

  return { lags, acf, pacf, band, n, ljungBoxQ: q, ljungBoxPValue: Math.max(0, Math.min(1, lbP)) };
}

export function rollingMoments(
  returns: number[],
  window = 63,
): { skew: (number | null)[]; excessKurtosis: (number | null)[]; vol: (number | null)[] } {
  const n = returns.length;
  const skew: (number | null)[] = new Array(n).fill(null);
  const excessKurtosis: (number | null)[] = new Array(n).fill(null);
  const vol: (number | null)[] = new Array(n).fill(null);
  if (window < 10 || n < window) return { skew, excessKurtosis, vol };

  for (let i = window - 1; i < n; i++) {
    const slice = returns.slice(i - window + 1, i + 1).filter(Number.isFinite);
    if (slice.length < Math.floor(window * 0.7)) continue;
    const mu = mean(slice);
    let m2 = 0;
    let m3 = 0;
    let m4 = 0;
    for (let j = 0; j < slice.length; j++) {
      const d = slice[j] - mu;
      const d2 = d * d;
      m2 += d2;
      m3 += d2 * d;
      m4 += d2 * d2;
    }
    const v = clampVariance(m2 / slice.length);
    const s = Math.sqrt(v);
    skew[i] = (m3 / slice.length) / (s * s * s);
    excessKurtosis[i] = (m4 / slice.length) / (v * v) - 3;
    vol[i] = Math.sqrt(clampVariance(m2 / (slice.length - 1)) * 252);
  }
  return { skew, excessKurtosis, vol };
}

function rankArray(arr: number[]): number[] {
  const n = arr.length;
  const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1].v === indexed[i].v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[indexed[k].i] = avgRank;
    i = j + 1;
  }
  return ranks;
}

export function pearsonCorrelation(x: number[], y: number[]): number {
  const pairsX: number[] = [];
  const pairsY: number[] = [];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    if (isFiniteNum(x[i]) && isFiniteNum(y[i])) {
      pairsX.push(x[i]);
      pairsY.push(y[i]);
    }
  }
  const m = pairsX.length;
  if (m < 3) return 0;
  const mx = mean(pairsX);
  const my = mean(pairsY);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < m; i++) {
    const dx = pairsX[i] - mx;
    const dy = pairsY[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  return denom > EPS ? Math.max(-1, Math.min(1, num / denom)) : 0;
}

export function spearmanCorrelation(x: number[], y: number[]): number {
  const pairsX: number[] = [];
  const pairsY: number[] = [];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    if (isFiniteNum(x[i]) && isFiniteNum(y[i])) {
      pairsX.push(x[i]);
      pairsY.push(y[i]);
    }
  }
  if (pairsX.length < 3) return 0;
  return pearsonCorrelation(rankArray(pairsX), rankArray(pairsY));
}

export function computeCorrelationMatrix(
  seriesMap: Record<string, (number | null)[]>,
  symbols: string[],
  method: 'pearson' | 'spearman' = 'pearson',
): number[][] {
  const k = symbols.length;
  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    matrix[i][i] = 1;
    const si = (seriesMap[symbols[i]] ?? []).map((v) => (v === null ? NaN : v));
    for (let j = i + 1; j < k; j++) {
      const sj = (seriesMap[symbols[j]] ?? []).map((v) => (v === null ? NaN : v));
      const c = method === 'pearson' ? pearsonCorrelation(si, sj) : spearmanCorrelation(si, sj);
      matrix[i][j] = c;
      matrix[j][i] = c;
    }
  }
  return matrix;
}

export interface RollingFactorResult {
  beta: (number | null)[];
  alphaAnnualized: (number | null)[];
  rSquared: (number | null)[];
}

export function computeRollingBetaAlpha(
  assetReturns: (number | null)[],
  benchReturns: (number | null)[],
  window = 63,
  periodsPerYear = 252,
): RollingFactorResult {
  const n = Math.min(assetReturns.length, benchReturns.length);
  const beta: (number | null)[] = new Array(n).fill(null);
  const alphaAnnualized: (number | null)[] = new Array(n).fill(null);
  const rSquared: (number | null)[] = new Array(n).fill(null);

  for (let i = window - 1; i < n; i++) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let t = i - window + 1; t <= i; t++) {
      const a = assetReturns[t];
      const b = benchReturns[t];
      if (isFiniteNum(a) && isFiniteNum(b)) {
        ys.push(a);
        xs.push(b);
      }
    }
    if (xs.length < Math.floor(window * 0.6)) continue;
    const mx = mean(xs);
    const my = mean(ys);
    let cov = 0;
    let varX = 0;
    let varY = 0;
    for (let j = 0; j < xs.length; j++) {
      const dx = xs[j] - mx;
      const dy = ys[j] - my;
      cov += dx * dy;
      varX += dx * dx;
      varY += dy * dy;
    }
    if (varX < EPS) continue;
    const bVal = cov / varX;
    const aVal = (my - bVal * mx) * periodsPerYear;
    const r2 = varY > EPS ? (cov * cov) / (varX * varY) : 0;
    beta[i] = bVal;
    alphaAnnualized[i] = aVal;
    rSquared[i] = Math.max(0, Math.min(1, r2));
  }
  return { beta, alphaAnnualized, rSquared };
}
