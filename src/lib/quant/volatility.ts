import { OHLCVBar } from './types';
import { clampVariance, cleanNumbers, isFiniteNum, mean, quantile, solveOLS } from './stats';

const EPS = 1e-12;
const ANN = 252;

/** Close-to-Close rolling annualized volatility */
export function closeToCloseVol(closes: number[], window = 21, periodsPerYear = ANN): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const rets: number[] = [NaN];
  for (let i = 1; i < n; i++) {
    rets.push(closes[i - 1] > 0 && closes[i] > 0 ? Math.log(closes[i] / closes[i - 1]) : NaN);
  }
  for (let i = window; i < n; i++) {
    const slice = rets.slice(i - window + 1, i + 1).filter(Number.isFinite);
    if (slice.length < Math.max(4, Math.floor(window * 0.7))) continue;
    const mu = mean(slice);
    let ss = 0;
    for (const r of slice) ss += (r - mu) * (r - mu);
    out[i] = Math.sqrt(clampVariance(ss / (slice.length - 1)) * periodsPerYear);
  }
  return out;
}

/** Parkinson (1980) high-low range volatility */
export function parkinsonVol(bars: OHLCVBar[], window = 21, periodsPerYear = ANN): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const factor = 1 / (4 * Math.log(2));
  const terms: number[] = bars.map((b) => {
    if (b.high > 0 && b.low > 0 && b.high >= b.low) {
      const hl = Math.log(b.high / b.low);
      return factor * hl * hl;
    }
    return NaN;
  });

  for (let i = window - 1; i < n; i++) {
    const slice = terms.slice(i - window + 1, i + 1).filter(Number.isFinite);
    if (slice.length < Math.max(4, Math.floor(window * 0.7))) continue;
    out[i] = Math.sqrt(clampVariance(mean(slice)) * periodsPerYear);
  }
  return out;
}

/** Garman-Klass (1980) OHLC volatility */
export function garmanKlassVol(bars: OHLCVBar[], window = 21, periodsPerYear = ANN): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const k = 2 * Math.log(2) - 1;
  const terms: number[] = bars.map((b) => {
    if (b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0 && b.high >= b.low) {
      const hl = Math.log(b.high / b.low);
      const co = Math.log(b.close / b.open);
      return Math.max(0, 0.5 * hl * hl - k * co * co);
    }
    return NaN;
  });

  for (let i = window - 1; i < n; i++) {
    const slice = terms.slice(i - window + 1, i + 1).filter(Number.isFinite);
    if (slice.length < Math.max(4, Math.floor(window * 0.7))) continue;
    out[i] = Math.sqrt(clampVariance(mean(slice)) * periodsPerYear);
  }
  return out;
}

/** Yang-Zhang (2000) minimum-variance drift-independent OHLC volatility */
export function yangZhangVol(bars: OHLCVBar[], window = 21, periodsPerYear = ANN): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n < window + 1) return out;

  const oRet: number[] = [NaN];
  const cRet: number[] = [];
  const rsTerms: number[] = [];

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (i > 0) {
      const prev = bars[i - 1];
      oRet.push(prev.close > 0 && b.open > 0 ? Math.log(b.open / prev.close) : NaN);
    }
    if (b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0) {
      cRet.push(Math.log(b.close / b.open));
      const ho = Math.log(b.high / b.open);
      const hc = Math.log(b.high / b.close);
      const lo = Math.log(b.low / b.open);
      const lc = Math.log(b.low / b.close);
      rsTerms.push(Math.max(0, ho * hc + lo * lc));
    } else {
      cRet.push(NaN);
      rsTerms.push(NaN);
    }
  }

  for (let i = window; i < n; i++) {
    const oSlice = oRet.slice(i - window + 1, i + 1).filter(Number.isFinite);
    const cSlice = cRet.slice(i - window + 1, i + 1).filter(Number.isFinite);
    const rsSlice = rsTerms.slice(i - window + 1, i + 1).filter(Number.isFinite);
    const m = Math.min(oSlice.length, cSlice.length, rsSlice.length);
    if (m < Math.max(5, Math.floor(window * 0.7))) continue;

    const k = 0.34 / (1.34 + (m + 1) / (m - 1));
    const varOf = (a: number[]) => {
      const mu = mean(a);
      let ss = 0;
      for (const v of a) ss += (v - mu) * (v - mu);
      return ss / Math.max(1, a.length - 1);
    };

    const sig2O = varOf(oSlice);
    const sig2C = varOf(cSlice);
    const sig2RS = mean(rsSlice);
    const sig2YZ = clampVariance(sig2O + k * sig2C + (1 - k) * sig2RS);
    out[i] = Math.sqrt(sig2YZ * periodsPerYear);
  }
  return out;
}

export interface EWMAResult {
  series: (number | null)[];
  lambda: number;
  logLik: number;
}

/** RiskMetrics EWMA volatility with fixed lambda or MLE-optimized lambda */
export function computeEWMA(returns: number[], lambda = 0.94, optimize = false, periodsPerYear = ANN): EWMAResult {
  const n = returns.length;
  const valid = cleanNumbers(returns);
  if (valid.length < 10) {
    return { series: new Array(n).fill(null), lambda, logLik: 0 };
  }

  const initVar = clampVariance(
    (() => {
      const mu = mean(valid.slice(0, Math.min(20, valid.length)));
      let ss = 0;
      const len = Math.min(20, valid.length);
      for (let i = 0; i < len; i++) ss += (valid[i] - mu) * (valid[i] - mu);
      return ss / Math.max(1, len);
    })(),
  );

  const evalLambda = (lam: number) => {
    const out: (number | null)[] = new Array(n).fill(null);
    let h = initVar;
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const r = returns[i];
      if (!isFiniteNum(r)) {
        out[i] = Math.sqrt(h * periodsPerYear);
        continue;
      }
      h = clampVariance(lam * h + (1 - lam) * r * r);
      out[i] = Math.sqrt(h * periodsPerYear);
      ll += -0.5 * (Math.log(2 * Math.PI) + Math.log(h) + (r * r) / h);
    }
    return { series: out, lambda: lam, logLik: ll };
  };

  if (!optimize) return evalLambda(Math.max(0.5, Math.min(0.995, lambda)));

  let best = evalLambda(0.94);
  for (let lam = 0.8; lam <= 0.985; lam += 0.01) {
    const res = evalLambda(lam);
    if (res.logLik > best.logLik) best = res;
  }
  for (let lam = best.lambda - 0.01; lam <= best.lambda + 0.01; lam += 0.002) {
    if (lam >= 0.75 && lam <= 0.992) {
      const res = evalLambda(lam);
      if (res.logLik > best.logLik) best = res;
    }
  }
  return best;
}

export interface GarchResult {
  omega: number;
  alpha: number;
  beta: number;
  persistence: number;
  unconditionalVol: number; // annualized
  halfLifeDays: number;
  logLik: number;
  aic: number;
  series: (number | null)[]; // annualized conditional vol aligned with returns
  converged: boolean;
}

/**
 * GARCH(1,1) fitted via Quasi-Maximum Likelihood (QMLE):
 *   sigma_t^2 = omega + alpha * r_{t-1}^2 + beta * sigma_{t-1}^2
 * Uses coarse grid search followed by Nelder-Mead simplex optimization.
 */
export function fitGarch11(returns: number[], periodsPerYear = ANN): GarchResult {
  const n = returns.length;
  const clean = returns.map((r) => (isFiniteNum(r) ? r : 0));
  const valid = cleanNumbers(returns);
  if (valid.length < 25) {
    const fallbackVar = clampVariance(valid.length > 1 ? valid.reduce((a, b) => a + b * b, 0) / valid.length : 0.0002);
    const ann = Math.sqrt(fallbackVar * periodsPerYear);
    return {
      omega: fallbackVar * 0.05,
      alpha: 0.08,
      beta: 0.87,
      persistence: 0.95,
      unconditionalVol: ann,
      halfLifeDays: Math.log(0.5) / Math.log(0.95),
      logLik: 0,
      aic: 0,
      series: new Array(n).fill(ann),
      converged: false,
    };
  }

  const mu = mean(valid);
  const eps = clean.map((r) => r - mu);
  const sampleVar = clampVariance(valid.reduce((s, r) => s + (r - mu) * (r - mu), 0) / valid.length);

  // Negated Gaussian QML log-likelihood
  const negLogLik = (params: [number, number, number]): number => {
    const [alpha, beta, omegaRatio] = params;
    if (alpha < 0.001 || beta < 0.01 || alpha + beta >= 0.998 || omegaRatio < 1e-4) {
      return 1e12;
    }
    const omega = omegaRatio * sampleVar;
    let h = sampleVar;
    let nll = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        h = omega + alpha * eps[i - 1] * eps[i - 1] + beta * h;
      }
      if (!Number.isFinite(h) || h <= EPS) h = EPS;
      nll += 0.5 * (Math.log(h) + (eps[i] * eps[i]) / h);
    }
    return Number.isFinite(nll) ? nll : 1e12;
  };

  // Coarse grid search for variance-targeting seed
  let bestParams: [number, number, number] = [0.08, 0.88, 0.04];
  let bestNll = negLogLik(bestParams);

  const alphas = [0.03, 0.06, 0.1, 0.15, 0.22];
  const betas = [0.7, 0.8, 0.85, 0.9, 0.93];
  for (const a of alphas) {
    for (const b of betas) {
      if (a + b >= 0.995) continue;
      const omRatio = Math.max(0.005, 1 - a - b);
      const val = negLogLik([a, b, omRatio]);
      if (val < bestNll) {
        bestNll = val;
        bestParams = [a, b, omRatio];
      }
    }
  }

  // Nelder-Mead simplex optimization in 3D (alpha, beta, omegaRatio)
  const simplex: { p: [number, number, number]; f: number }[] = [
    { p: [...bestParams], f: bestNll },
    { p: [Math.min(0.4, bestParams[0] + 0.03), bestParams[1], bestParams[2]], f: 0 },
    { p: [bestParams[0], Math.min(0.96, bestParams[1] + 0.03), bestParams[2]], f: 0 },
    { p: [bestParams[0], bestParams[1], bestParams[2] * 1.4], f: 0 },
  ];
  for (let i = 1; i < simplex.length; i++) simplex[i].f = negLogLik(simplex[i].p);

  for (let iter = 0; iter < 120; iter++) {
    simplex.sort((x, y) => x.f - y.f);
    if (Math.abs(simplex[3].f - simplex[0].f) < 1e-6) break;

    const centroid: [number, number, number] = [
      (simplex[0].p[0] + simplex[1].p[0] + simplex[2].p[0]) / 3,
      (simplex[0].p[1] + simplex[1].p[1] + simplex[2].p[1]) / 3,
      (simplex[0].p[2] + simplex[1].p[2] + simplex[2].p[2]) / 3,
    ];
    const reflect: [number, number, number] = [
      centroid[0] + (centroid[0] - simplex[3].p[0]),
      centroid[1] + (centroid[1] - simplex[3].p[1]),
      centroid[2] + (centroid[2] - simplex[3].p[2]),
    ];
    const fr = negLogLik(reflect);

    if (fr < simplex[2].f && fr >= simplex[0].f) {
      simplex[3] = { p: reflect, f: fr };
    } else if (fr < simplex[0].f) {
      const expand: [number, number, number] = [
        centroid[0] + 2 * (reflect[0] - centroid[0]),
        centroid[1] + 2 * (reflect[1] - centroid[1]),
        centroid[2] + 2 * (reflect[2] - centroid[2]),
      ];
      const fe = negLogLik(expand);
      simplex[3] = fe < fr ? { p: expand, f: fe } : { p: reflect, f: fr };
    } else {
      const contract: [number, number, number] = [
        centroid[0] + 0.5 * (simplex[3].p[0] - centroid[0]),
        centroid[1] + 0.5 * (simplex[3].p[1] - centroid[1]),
        centroid[2] + 0.5 * (simplex[3].p[2] - centroid[2]),
      ];
      const fc = negLogLik(contract);
      if (fc < simplex[3].f) {
        simplex[3] = { p: contract, f: fc };
      } else {
        for (let i = 1; i < 4; i++) {
          simplex[i].p = [
            simplex[0].p[0] + 0.5 * (simplex[i].p[0] - simplex[0].p[0]),
            simplex[0].p[1] + 0.5 * (simplex[i].p[1] - simplex[0].p[1]),
            simplex[0].p[2] + 0.5 * (simplex[i].p[2] - simplex[0].p[2]),
          ];
          simplex[i].f = negLogLik(simplex[i].p);
        }
      }
    }
  }

  simplex.sort((x, y) => x.f - y.f);
  const [alpha, beta, omRatio] = simplex[0].p;
  const omega = Math.max(EPS, omRatio * sampleVar);
  const persistence = Math.min(0.999, alpha + beta);
  const uncondVar = clampVariance(omega / Math.max(1 - persistence, 0.002));
  const halfLife = persistence < 0.999 && persistence > 0 ? Math.log(0.5) / Math.log(persistence) : 999;

  const series: (number | null)[] = new Array(n).fill(null);
  let h = sampleVar;
  for (let i = 0; i < n; i++) {
    if (i > 0) h = clampVariance(omega + alpha * eps[i - 1] * eps[i - 1] + beta * h);
    series[i] = Math.sqrt(h * periodsPerYear);
  }

  const logLik = -(simplex[0].f + 0.5 * n * Math.log(2 * Math.PI));
  const aic = 2 * 3 - 2 * logLik;

  return {
    omega,
    alpha,
    beta,
    persistence,
    unconditionalVol: Math.sqrt(uncondVar * periodsPerYear),
    halfLifeDays: Math.max(0.5, Math.min(999, halfLife)),
    logLik,
    aic,
    series,
    converged: simplex[0].f < 1e10,
  };
}

export interface HarRvResult {
  intercept: number;
  betaD: number;
  betaW: number;
  betaM: number;
  rSquared: number;
  fittedVol: (number | null)[]; // annualized
  forecastNextDay: number;
}

/**
 * Heterogeneous Autoregressive Realized Volatility (Corsi, 2009):
 *   RV_{t+1} = b_0 + b_D * RV_t^{(d)} + b_W * RV_t^{(w)} + b_M * RV_t^{(m)} + e_t
 * Uses daily Parkinson/squared-return proxy RV.
 */
export function fitHarRV(bars: OHLCVBar[], periodsPerYear = ANN): HarRvResult {
  const n = bars.length;
  const rvDaily: number[] = bars.map((b, i) => {
    const park = b.high > b.low && b.low > 0 ? Math.pow(Math.log(b.high / b.low), 2) / (4 * Math.log(2)) : NaN;
    if (Number.isFinite(park) && park > 0) return park;
    if (i > 0 && bars[i - 1].close > 0 && b.close > 0) {
      return Math.pow(Math.log(b.close / bars[i - 1].close), 2);
    }
    return NaN;
  });

  const X: number[][] = [];
  const y: number[] = [];
  const idxMap: number[] = [];

  for (let t = 22; t < n - 1; t++) {
    const d = rvDaily[t];
    const wSlice = rvDaily.slice(t - 4, t + 1).filter(Number.isFinite);
    const mSlice = rvDaily.slice(t - 21, t + 1).filter(Number.isFinite);
    const target = rvDaily[t + 1];
    if (!Number.isFinite(d) || !Number.isFinite(target) || wSlice.length < 4 || mSlice.length < 15) continue;
    X.push([1, d, mean(wSlice), mean(mSlice)]);
    y.push(target);
    idxMap.push(t + 1);
  }

  if (X.length < 30) {
    return {
      intercept: 0,
      betaD: 0.3,
      betaW: 0.3,
      betaM: 0.3,
      rSquared: 0,
      fittedVol: new Array(n).fill(null),
      forecastNextDay: 0,
    };
  }

  const beta = solveOLS(X, y);
  const fittedVol: (number | null)[] = new Array(n).fill(null);
  const yMean = mean(y);
  let rss = 0;
  let tss = 0;
  for (let i = 0; i < X.length; i++) {
    const pred = Math.max(EPS, beta[0] + beta[1] * X[i][1] + beta[2] * X[i][2] + beta[3] * X[i][3]);
    fittedVol[idxMap[i]] = Math.sqrt(pred * periodsPerYear);
    rss += (y[i] - pred) * (y[i] - pred);
    tss += (y[i] - yMean) * (y[i] - yMean);
  }
  const r2 = tss > EPS ? Math.max(0, Math.min(1, 1 - rss / tss)) : 0;

  // Next-day forecast
  const lastIdx = n - 1;
  const lastD = Number.isFinite(rvDaily[lastIdx]) ? rvDaily[lastIdx] : yMean;
  const lastW = mean(rvDaily.slice(Math.max(0, lastIdx - 4), lastIdx + 1).filter(Number.isFinite));
  const lastM = mean(rvDaily.slice(Math.max(0, lastIdx - 21), lastIdx + 1).filter(Number.isFinite));
  const forecastVar = Math.max(EPS, beta[0] + beta[1] * lastD + beta[2] * lastW + beta[3] * lastM);

  return {
    intercept: beta[0],
    betaD: beta[1],
    betaW: beta[2],
    betaM: beta[3],
    rSquared: r2,
    fittedVol,
    forecastNextDay: Math.sqrt(forecastVar * periodsPerYear),
  };
}

export interface VolatilityRegimeResult {
  regimes: (number | null)[]; // 0 = lowest vol ... numStates-1 = highest vol
  means: number[]; // annualized vol centers sorted ascending
  stds: number[];
  weights: number[];
  thresholds: number[]; // length numStates - 1
  counts: number[];
  numStates: number;
}

/** K-state EM Gaussian Mixture Model on log-volatility (default 4 states, sorted ascending by vol) */
export function classifyVolatilityRegimes(
  volSeries: (number | null)[],
  numStates = 4,
): VolatilityRegimeResult {
  const kCount = Math.max(2, Math.min(8, Math.round(Number.isFinite(numStates) ? numStates : 4)));
  const validIdx: number[] = [];
  const logVols: number[] = [];
  for (let i = 0; i < volSeries.length; i++) {
    const v = volSeries[i];
    if (v !== null && Number.isFinite(v) && v > 1e-6) {
      validIdx.push(i);
      logVols.push(Math.log(v));
    }
  }

  const regimes: (number | null)[] = new Array(volSeries.length).fill(null);
  if (logVols.length < Math.max(20, kCount * 4)) {
    const fallbackMeans = Array.from({ length: kCount }, (_, s) => 0.12 + (0.34 * s) / Math.max(1, kCount - 1));
    const fallbackThresholds = Array.from({ length: kCount - 1 }, (_, s) =>
      Math.sqrt(fallbackMeans[s] * fallbackMeans[s + 1]),
    );
    return {
      regimes,
      means: fallbackMeans,
      stds: new Array(kCount).fill(0.06),
      weights: new Array(kCount).fill(1 / kCount),
      thresholds: fallbackThresholds,
      counts: new Array(kCount).fill(0),
      numStates: kCount,
    };
  }

  const sorted = [...logVols].sort((a, b) => a - b);
  const mu = Array.from({ length: kCount }, (_, k) => quantile(sorted, (k + 0.5) / kCount));
  const logMean = mean(logVols);
  const globalStd = Math.max(
    Math.sqrt(clampVariance(logVols.reduce((s, x) => s + Math.pow(x - logMean, 2), 0) / logVols.length)),
    0.05,
  );
  const sig = Array.from({ length: kCount }, (_, k) =>
    globalStd * (k === 0 || k === kCount - 1 ? 0.65 : 0.45),
  );
  const w = new Array(kCount).fill(1 / kCount);

  const m = logVols.length;
  const resp: number[][] = Array.from({ length: m }, () => new Array(kCount).fill(0));

  for (let iter = 0; iter < 30; iter++) {
    // E-step
    for (let i = 0; i < m; i++) {
      let sum = 0;
      for (let k = 0; k < kCount; k++) {
        const sSafe = Math.max(sig[k], 0.02);
        const z = (logVols[i] - mu[k]) / sSafe;
        const p = (w[k] * Math.exp(-0.5 * z * z)) / sSafe;
        resp[i][k] = p;
        sum += p;
      }
      if (sum < EPS) {
        for (let k = 0; k < kCount; k++) resp[i][k] = 1 / kCount;
      } else {
        for (let k = 0; k < kCount; k++) resp[i][k] /= sum;
      }
    }
    // M-step
    for (let k = 0; k < kCount; k++) {
      let nk = 0;
      let sumX = 0;
      for (let i = 0; i < m; i++) {
        nk += resp[i][k];
        sumX += resp[i][k] * logVols[i];
      }
      nk = Math.max(nk, 1e-3);
      w[k] = nk / m;
      mu[k] = sumX / nk;
      let sumV = 0;
      for (let i = 0; i < m; i++) {
        sumV += resp[i][k] * (logVols[i] - mu[k]) * (logVols[i] - mu[k]);
      }
      sig[k] = Math.max(0.04, Math.sqrt(sumV / nk));
    }
  }

  // Sort components by mean log-vol ascending (0 < 1 < ... < K-1)
  const order = Array.from({ length: kCount }, (_, k) => k).sort((a, b) => mu[a] - mu[b]);
  const counts = new Array(kCount).fill(0);

  for (let i = 0; i < m; i++) {
    let bestState = 0;
    let bestR = -1;
    for (let s = 0; s < kCount; s++) {
      const k = order[s];
      if (resp[i][k] > bestR) {
        bestR = resp[i][k];
        bestState = s;
      }
    }
    regimes[validIdx[i]] = bestState;
    counts[bestState]++;
  }

  const sMu = order.map((k) => Math.exp(mu[k]));
  const sSig = order.map((k) => sig[k]);
  const sW = order.map((k) => w[k]);
  const thresholds = Array.from({ length: kCount - 1 }, (_, s) => Math.sqrt(sMu[s] * sMu[s + 1]));

  return {
    regimes,
    means: sMu,
    stds: sSig,
    weights: sW,
    thresholds,
    counts,
    numStates: kCount,
  };
}

export interface DrawdownEpisode {
  peakDate: string;
  troughDate: string;
  recoveryDate: string | null;
  peakPrice: number;
  troughPrice: number;
  depth: number; // negative decimal e.g. -0.32
  durationDays: number; // trading days peak -> trough -> recovery (or end)
  timeToTroughDays: number;
  recovered: boolean;
}

export interface DrawdownAnalysis {
  series: number[]; // negative decimals
  maxDrawdown: number;
  currentDrawdown: number;
  avgDrawdown: number;
  episodes: DrawdownEpisode[];
}

export function computeDrawdowns(bars: OHLCVBar[], prices: number[], topN = 5): DrawdownAnalysis {
  const n = Math.min(bars.length, prices.length);
  const series: number[] = new Array(n).fill(0);
  if (n === 0) {
    return { series, maxDrawdown: 0, currentDrawdown: 0, avgDrawdown: 0, episodes: [] };
  }

  let peakPrice = prices[0];
  let peakIdx = 0;
  let troughPrice = prices[0];
  let troughIdx = 0;
  let inDrawdown = false;
  let maxDD = 0;
  let ddSum = 0;
  const episodes: DrawdownEpisode[] = [];

  for (let i = 0; i < n; i++) {
    const p = prices[i];
    if (p >= peakPrice) {
      if (inDrawdown && (troughPrice / peakPrice - 1) < -0.005) {
        episodes.push({
          peakDate: bars[peakIdx].time.slice(0, 10),
          troughDate: bars[troughIdx].time.slice(0, 10),
          recoveryDate: bars[i].time.slice(0, 10),
          peakPrice,
          troughPrice,
          depth: troughPrice / peakPrice - 1,
          durationDays: i - peakIdx,
          timeToTroughDays: troughIdx - peakIdx,
          recovered: true,
        });
      }
      peakPrice = p;
      peakIdx = i;
      troughPrice = p;
      troughIdx = i;
      inDrawdown = false;
      series[i] = 0;
    } else {
      inDrawdown = true;
      const dd = p / peakPrice - 1;
      series[i] = dd;
      ddSum += dd;
      if (dd < maxDD) maxDD = dd;
      if (p < troughPrice) {
        troughPrice = p;
        troughIdx = i;
      }
    }
  }

  if (inDrawdown && (troughPrice / peakPrice - 1) < -0.005) {
    episodes.push({
      peakDate: bars[peakIdx].time.slice(0, 10),
      troughDate: bars[troughIdx].time.slice(0, 10),
      recoveryDate: null,
      peakPrice,
      troughPrice,
      depth: troughPrice / peakPrice - 1,
      durationDays: n - 1 - peakIdx,
      timeToTroughDays: troughIdx - peakIdx,
      recovered: false,
    });
  }

  episodes.sort((a, b) => a.depth - b.depth);

  return {
    series,
    maxDrawdown: maxDD,
    currentDrawdown: series[n - 1],
    avgDrawdown: ddSum / n,
    episodes: episodes.slice(0, topN),
  };
}
