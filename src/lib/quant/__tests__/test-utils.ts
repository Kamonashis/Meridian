import type { OHLCVBar } from '../types';

/**
 * Deterministic Mulberry32 PRNG returning uniform floats in [0, 1).
 */
export function createMulberry32(seed = 42): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Box-Muller standard normal generator N(0, 1).
 */
export function createRandn(seed = 42): () => number {
  const rand = createMulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const val = spare;
      spare = null;
      return val;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = rand();
    while (v <= 1e-12) v = rand();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    spare = mag * Math.sin(2.0 * Math.PI * v);
    return mag * Math.cos(2.0 * Math.PI * v);
  };
}

/**
 * Generates Student-t(df) draws via normal / sqrt(chi2 / df) for fat-tail tests.
 */
export function createStudentT(seed = 77, df = 4): () => number {
  const randn = createRandn(seed);
  return () => {
    const z = randn();
    let chi2 = 0;
    for (let i = 0; i < df; i++) {
      const g = randn();
      chi2 += g * g;
    }
    return z / Math.sqrt(Math.max(1e-12, chi2 / df));
  };
}

/**
 * Central finite-difference approximation of f'(x).
 */
export function centralDiff(f: (x: number) => number, x: number, h?: number): number {
  const eps = h ?? Math.max(1e-5, Math.abs(x) * 1e-5);
  return (f(x + eps) - f(x - eps)) / (2 * eps);
}

/**
 * Central finite-difference approximation of f''(x).
 */
export function centralDiff2(f: (x: number) => number, x: number, h?: number): number {
  const eps = h ?? Math.max(1e-4, Math.abs(x) * 1e-4);
  return (f(x + eps) - 2 * f(x) + f(x - eps)) / (eps * eps);
}

/**
 * Relative error helper that handles values near zero gracefully.
 */
export function relError(actual: number, expected: number): number {
  const denom = Math.max(1e-8, Math.abs(expected));
  return Math.abs(actual - expected) / denom;
}

/**
 * Checks matrix symmetry within tolerance.
 */
export function isSymmetric(M: number[][], tol = 1e-9): boolean {
  const n = M.length;
  for (let i = 0; i < n; i++) {
    if (M[i].length !== n) return false;
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(M[i][j] - M[j][i]) > tol) return false;
    }
  }
  return true;
}

/**
 * Computes L * L^T to verify Cholesky factorization accuracy.
 */
export function matMulLT(L: number[][]): number[][] {
  const n = L.length;
  const out = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += L[i][k] * L[j][k];
      out[i][j] = s;
    }
  }
  return out;
}

export function maxMatrixAbsDiff(A: number[][], B: number[][]): number {
  let maxDiff = 0;
  for (let i = 0; i < A.length; i++) {
    for (let j = 0; j < A[i].length; j++) {
      const d = Math.abs(A[i][j] - B[i][j]);
      if (d > maxDiff) maxDiff = d;
    }
  }
  return maxDiff;
}

/**
 * Helper to turn close prices into simple OHLCVBar objects.
 */
export function makeBarsFromCloses(closes: number[], volumes?: number[]): OHLCVBar[] {
  const baseTs = Date.UTC(2024, 0, 2);
  return closes.map((c, i) => {
    const dt = new Date(baseTs + i * 86400000).toISOString().slice(0, 10);
    const v = volumes ? volumes[i] : 1_000_000;
    return {
      time: dt,
      timestamp: baseTs + i * 86400000,
      open: c,
      high: c,
      low: c,
      close: c,
      adjClose: c,
      splitAdjClose: c,
      totalReturnIndex: 100 * (c / Math.max(1e-9, closes[0] || 1)),
      volume: v,
      dollarVolume: v * c,
    };
  });
}

/**
 * Simulates intraday GBM OHLCV bars (including overnight gaps) with true annualized volatility `sigma`.
 */
export function makeGbmBars(
  n: number,
  sigma = 0.25,
  seed = 123,
  s0 = 100,
  subSteps = 48,
  overnightShare = 0.15,
): OHLCVBar[] {
  const randn = createRandn(seed);
  const dtDay = 1 / 252;
  const sigOvernight = sigma * Math.sqrt(dtDay * overnightShare);
  const sigIntradayStep = sigma * Math.sqrt((dtDay * (1 - overnightShare)) / subSteps);
  const baseTs = Date.UTC(2020, 0, 2);

  let prevClose = s0;
  const bars: OHLCVBar[] = [];

  for (let i = 0; i < n; i++) {
    const open = prevClose * Math.exp(sigOvernight * randn());
    let cur = open;
    let high = open;
    let low = open;
    for (let s = 0; s < subSteps; s++) {
      cur *= Math.exp(sigIntradayStep * randn());
      if (cur > high) high = cur;
      if (cur < low) low = cur;
    }
    const close = cur;
    prevClose = close;
    const ts = baseTs + i * 86400000;
    const vol = Math.round(500_000 + Math.abs(randn()) * 300_000);
    bars.push({
      time: new Date(ts).toISOString().slice(0, 10),
      timestamp: ts,
      open,
      high,
      low,
      close,
      adjClose: close,
      splitAdjClose: close,
      totalReturnIndex: 100 * (close / s0),
      volume: vol,
      dollarVolume: vol * close,
    });
  }
  return bars;
}

/**
 * Simulates exact GARCH(1,1) return series: r_t = sqrt(h_t) * z_t, h_t = omega + alpha*r_{t-1}^2 + beta*h_{t-1}.
 */
export function simulateGarch11(
  n: number,
  omega: number,
  alpha: number,
  beta: number,
  seed = 2025,
  burnIn = 250,
): { returns: number[]; variances: number[] } {
  const randn = createRandn(seed);
  const total = n + burnIn;
  const uncondVar = omega / Math.max(1e-6, 1 - alpha - beta);
  let h = uncondVar;
  const returns: number[] = [];
  const variances: number[] = [];

  for (let i = 0; i < total; i++) {
    const z = randn();
    const r = Math.sqrt(h) * z;
    if (i >= burnIn) {
      returns.push(r);
      variances.push(h);
    }
    h = omega + alpha * r * r + beta * h;
  }
  return { returns, variances };
}
