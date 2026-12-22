import { cleanNumbers, mean, normalInvCdf, normalPdf, quantile, stdDev } from './stats';

const EPS = 1e-12;

export interface VaRResult {
  confidence: number;
  historicalVaR: number; // positive loss magnitude
  historicalES: number;
  parametricVaR: number;
  parametricES: number;
  cornishFisherVaR: number;
  cornishFisherES: number;
  evtVaR: number;
  evtES: number;
  breachesHist: number;
  breachRateHist: number;
}

export interface GpdFitResult {
  threshold: number;
  thresholdQuantile: number;
  nTotal: number;
  nExceed: number;
  xi: number; // shape parameter
  beta: number; // scale parameter (> 0)
  logLik: number;
  method: 'PWM-MLE';
  exceedances: number[]; // sorted ascending
  empiricalSurvival: number[];
  fittedSurvival: number[];
}

/**
 * Fit Generalized Pareto Distribution (xi, beta) to positive exceedances y_i = x_i - u > 0.
 * Uses Hosking-Wallis Probability Weighted Moments (PWM) initialization followed by
 * Nelder-Mead MLE refinement.
 */
export function fitGPD(losses: number[], thresholdQuantile = 0.95): GpdFitResult {
  const valid = cleanNumbers(losses);
  const nTotal = valid.length;
  if (nTotal < 20) {
    return {
      threshold: 0,
      thresholdQuantile,
      nTotal,
      nExceed: 0,
      xi: 0.1,
      beta: 0.01,
      logLik: 0,
      method: 'PWM-MLE',
      exceedances: [],
      empiricalSurvival: [],
      fittedSurvival: [],
    };
  }

  const sortedAll = [...valid].sort((a, b) => a - b);
  const u = quantile(sortedAll, thresholdQuantile);
  const exceedances = sortedAll.filter((x) => x > u).map((x) => x - u);
  const k = exceedances.length;

  if (k < 8) {
    const mu = Math.max(mean(exceedances), 1e-4);
    return {
      threshold: u,
      thresholdQuantile,
      nTotal,
      nExceed: k,
      xi: 0.05,
      beta: mu,
      logLik: 0,
      method: 'PWM-MLE',
      exceedances,
      empiricalSurvival: exceedances.map((_, i) => 1 - (i + 0.5) / Math.max(1, k)),
      fittedSurvival: exceedances.map((y) => Math.exp(-y / mu)),
    };
  }

  // PWM estimation (Hosking & Wallis, 1987)
  let b0 = 0;
  let b1 = 0;
  for (let i = 0; i < k; i++) {
    b0 += exceedances[i];
    b1 += exceedances[i] * ((k - 1 - i) / Math.max(1, k - 1));
  }
  b0 /= k;
  b1 /= k;
  const denom = Math.max(b0 - 2 * b1, 1e-8);
  let xiInit = Math.max(-0.4, Math.min(0.8, 2 - b0 / denom));
  let betaInit = Math.max(1e-6, (2 * b0 * b1) / denom);

  const negLogLik = (xi: number, beta: number): number => {
    if (beta <= 1e-7 || xi < -0.49 || xi > 1.2) return 1e12;
    let nll = 0;
    if (Math.abs(xi) < 1e-5) {
      for (let i = 0; i < k; i++) {
        nll += Math.log(beta) + exceedances[i] / beta;
      }
      return nll;
    }
    for (let i = 0; i < k; i++) {
      const z = 1 + (xi * exceedances[i]) / beta;
      if (z <= 1e-8) return 1e12;
      nll += Math.log(beta) + (1 + 1 / xi) * Math.log(z);
    }
    return Number.isFinite(nll) ? nll : 1e12;
  };

  // Refine with 2D Nelder-Mead from feasible starting points (PWM if feasible, else exponential MLE)
  const runNelderMead = (startXi: number, startBeta: number) => {
    const simplex = [
      { x: startXi, b: startBeta, f: negLogLik(startXi, startBeta) },
      { x: Math.min(0.95, startXi + 0.08), b: startBeta, f: 0 },
      { x: startXi, b: startBeta * 1.15, f: 0 },
    ];
    simplex[1].f = negLogLik(simplex[1].x, simplex[1].b);
    simplex[2].f = negLogLik(simplex[2].x, simplex[2].b);

    for (let iter = 0; iter < 200; iter++) {
      simplex.sort((a, c) => a.f - c.f);
      if (Math.abs(simplex[2].f - simplex[0].f) < 1e-9) break;
      const cx = (simplex[0].x + simplex[1].x) / 2;
      const cb = (simplex[0].b + simplex[1].b) / 2;
      const rx = cx + (cx - simplex[2].x);
      const rb = cb + (cb - simplex[2].b);
      const fr = negLogLik(rx, rb);
      if (fr < simplex[1].f && fr >= simplex[0].f) {
        simplex[2] = { x: rx, b: rb, f: fr };
      } else if (fr < simplex[0].f) {
        const ex = cx + 2 * (rx - cx);
        const eb = cb + 2 * (rb - cb);
        const fe = negLogLik(ex, eb);
        simplex[2] = fe < fr ? { x: ex, b: eb, f: fe } : { x: rx, b: rb, f: fr };
      } else {
        const kx = cx + 0.5 * (simplex[2].x - cx);
        const kb = cb + 0.5 * (simplex[2].b - cb);
        const fk = negLogLik(kx, kb);
        if (fk < simplex[2].f) {
          simplex[2] = { x: kx, b: kb, f: fk };
        } else {
          simplex[1].x = simplex[0].x + 0.5 * (simplex[1].x - simplex[0].x);
          simplex[1].b = simplex[0].b + 0.5 * (simplex[1].b - simplex[0].b);
          simplex[1].f = negLogLik(simplex[1].x, simplex[1].b);
          simplex[2].x = simplex[0].x + 0.5 * (simplex[2].x - simplex[0].x);
          simplex[2].b = simplex[0].b + 0.5 * (simplex[2].b - simplex[0].b);
          simplex[2].f = negLogLik(simplex[2].x, simplex[2].b);
        }
      }
    }
    simplex.sort((a, c) => a.f - c.f);
    return simplex[0];
  };

  const expScale = Math.max(b0, 1e-6);
  const candidates = [
    runNelderMead(xiInit, betaInit),
    runNelderMead(0, expScale),
    runNelderMead(0.15, expScale),
  ].sort((a, c) => a.f - c.f);

  const best = candidates[0];
  const xi = best.f < 1e10 ? best.x : 0;
  const beta = best.f < 1e10 ? best.b : expScale;
  const logLik = -negLogLik(xi, beta);

  const empiricalSurvival = exceedances.map((_, i) => 1 - (i + 0.5) / k);
  const fittedSurvival = exceedances.map((y) => {
    if (Math.abs(xi) < 1e-5) return Math.exp(-y / beta);
    const z = 1 + (xi * y) / beta;
    return z > 0 ? Math.pow(z, -1 / xi) : 0;
  });

  return {
    threshold: u,
    thresholdQuantile,
    nTotal,
    nExceed: k,
    xi,
    beta,
    logLik,
    method: 'PWM-MLE',
    exceedances,
    empiricalSurvival,
    fittedSurvival,
  };
}

/** EVT VaR and Expected Shortfall from a fitted GPD model (returns positive loss magnitudes) */
export function computeEVTVaRES(gpd: GpdFitResult, confidence: number): { varValue: number; esValue: number } {
  const { threshold: u, nTotal, nExceed, xi, beta } = gpd;
  if (nTotal < 10 || nExceed < 3) {
    return { varValue: u, esValue: u * 1.25 };
  }
  const p = 1 - confidence; // tail probability
  const ratio = Math.max(1e-6, (nTotal / nExceed) * p);
  let varVal: number;
  if (Math.abs(xi) < 1e-5) {
    varVal = u - beta * Math.log(ratio);
  } else {
    varVal = u + (beta / xi) * (Math.pow(ratio, -xi) - 1);
  }
  varVal = Math.max(u * 0.5, varVal);
  const esVal = xi < 0.98
    ? (varVal + beta - xi * u) / (1 - xi)
    : varVal * 1.5;
  return {
    varValue: Math.max(0, varVal),
    esValue: Math.max(varVal, esVal),
  };
}

export function computeVaRComparison(
  returns: number[],
  confidence = 0.99,
  gpdQuantile = 0.95,
): VaRResult {
  const valid = cleanNumbers(returns);
  const losses = valid.map((r) => -r);
  const n = valid.length;
  if (n < 15) {
    return {
      confidence,
      historicalVaR: 0,
      historicalES: 0,
      parametricVaR: 0,
      parametricES: 0,
      cornishFisherVaR: 0,
      cornishFisherES: 0,
      evtVaR: 0,
      evtES: 0,
      breachesHist: 0,
      breachRateHist: 0,
    };
  }

  const sortedLosses = [...losses].sort((a, b) => a - b);
  const histVaR = Math.max(0, quantile(sortedLosses, confidence));
  const tailLosses = sortedLosses.filter((l) => l >= histVaR);
  const histES = tailLosses.length > 0 ? mean(tailLosses) : histVaR;

  const mu = mean(valid);
  const sigma = stdDev(valid);
  const z = normalInvCdf(confidence);
  const paramVaR = Math.max(0, -(mu - z * sigma));
  const paramES = Math.max(paramVaR, -(mu - sigma * (normalPdf(z) / (1 - confidence))));

  // Skewness & excess kurtosis of returns
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = (valid[i] - mu) / Math.max(sigma, EPS);
    const d2 = d * d;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  const S = m3 / n;
  const K = m4 / n - 3; // excess kurtosis

  // Cornish-Fisher expansion on left tail (-z)
  const zl = -z;
  const zCF =
    zl +
    ((zl * zl - 1) * S) / 6 +
    ((zl * zl * zl - 3 * zl) * K) / 24 -
    ((2 * zl * zl * zl - 5 * zl) * S * S) / 36;
  const cfVaR = Math.max(0, -(mu + zCF * sigma));
  const cfES = Math.max(cfVaR, cfVaR * (paramES / Math.max(paramVaR, 1e-6)));

  const gpd = fitGPD(losses, gpdQuantile);
  const evt = computeEVTVaRES(gpd, confidence);

  let breaches = 0;
  for (const l of losses) if (l > histVaR) breaches++;

  return {
    confidence,
    historicalVaR: histVaR,
    historicalES: histES,
    parametricVaR: paramVaR,
    parametricES: paramES,
    cornishFisherVaR: cfVaR,
    cornishFisherES: cfES,
    evtVaR: evt.varValue,
    evtES: evt.esValue,
    breachesHist: breaches,
    breachRateHist: breaches / n,
  };
}

export interface RollingVaRSeries {
  histVaR: (number | null)[]; // plotted as negative return threshold
  paramVaR: (number | null)[];
  cfVaR: (number | null)[];
  evtVaR: (number | null)[];
  evtES: (number | null)[];
  breaches: boolean[];
}

export function computeRollingVaR(
  returns: number[],
  window = 126,
  confidence = 0.99,
  gpdQuantile = 0.95,
): RollingVaRSeries {
  const n = returns.length;
  const effWin = Math.min(window, Math.max(40, Math.floor(n * 0.5)));
  const histVaR: (number | null)[] = new Array(n).fill(null);
  const paramVaR: (number | null)[] = new Array(n).fill(null);
  const cfVaR: (number | null)[] = new Array(n).fill(null);
  const evtVaR: (number | null)[] = new Array(n).fill(null);
  const evtES: (number | null)[] = new Array(n).fill(null);
  const breaches: boolean[] = new Array(n).fill(false);

  if (n < effWin + 2) {
    return { histVaR, paramVaR, cfVaR, evtVaR, evtES, breaches };
  }

  let cachedEvt: { varValue: number; esValue: number } | null = null;
  for (let i = effWin; i < n; i++) {
    const slice = returns.slice(i - effWin, i).filter(Number.isFinite);
    if (slice.length < 30) continue;
    const losses = slice.map((r) => -r);
    const sorted = [...losses].sort((a, b) => a - b);
    const hv = quantile(sorted, confidence);
    const mu = mean(slice);
    const s = stdDev(slice);
    const z = normalInvCdf(confidence);
    const pv = -(mu - z * s);

    let m3 = 0;
    let m4 = 0;
    for (const r of slice) {
      const u = (r - mu) / Math.max(s, EPS);
      m3 += u * u * u;
      m4 += u * u * u * u;
    }
    const skew = m3 / slice.length;
    const kurt = m4 / slice.length - 3;
    const zl = -z;
    const zcf =
      zl +
      ((zl * zl - 1) * skew) / 6 +
      ((zl * zl * zl - 3 * zl) * kurt) / 24 -
      ((2 * zl * zl * zl - 5 * zl) * skew * skew) / 36;
    const cv = Math.max(0, -(mu + zcf * s));

    // Refit GPD every 5 steps for ultra-fast interactive responsiveness
    if (cachedEvt === null || (i - effWin) % 5 === 0) {
      const gpd = fitGPD(losses, gpdQuantile);
      cachedEvt = computeEVTVaRES(gpd, confidence);
    }

    histVaR[i] = -hv;
    paramVaR[i] = -pv;
    cfVaR[i] = -cv;
    evtVaR[i] = -cachedEvt.varValue;
    evtES[i] = -cachedEvt.esValue;
    breaches[i] = Number.isFinite(returns[i]) && returns[i] < -cachedEvt.varValue;
  }

  return { histVaR, paramVaR, cfVaR, evtVaR, evtES, breaches };
}

export interface HillResult {
  ks: number[];
  xi: number[]; // inverse tail index gamma/xi
  alpha: number[]; // tail index alpha = 1 / xi
  stableK: number;
  stableAlpha: number;
  stableXi: number;
}

/** Hill estimator for upper order statistics of positive values (losses or gains) */
export function computeHillEstimator(positiveValues: number[], maxK?: number): HillResult {
  const pos = positiveValues.filter((v) => Number.isFinite(v) && v > 1e-8).sort((a, b) => b - a);
  const n = pos.length;
  const kMax = Math.min(maxK ?? Math.floor(n * 0.35), n - 2);
  if (n < 15 || kMax < 5) {
    return { ks: [], xi: [], alpha: [], stableK: 0, stableAlpha: 0, stableXi: 0 };
  }

  const ks: number[] = [];
  const xiArr: number[] = [];
  const alphaArr: number[] = [];
  let logSum = Math.log(pos[0]);

  for (let k = 1; k <= kMax; k++) {
    const xk1 = pos[k];
    if (k >= 5) {
      const xi = Math.max(0.01, logSum / k - Math.log(xk1));
      ks.push(k);
      xiArr.push(xi);
      alphaArr.push(Math.min(15, 1 / xi));
    }
    logSum += Math.log(pos[k]);
  }

  // Pick a stable plateau near 8%-12% of tail observations
  const targetIdx = Math.min(ks.length - 1, Math.max(0, Math.floor(ks.length * 0.25)));
  return {
    ks,
    xi: xiArr,
    alpha: alphaArr,
    stableK: ks[targetIdx] ?? 0,
    stableAlpha: alphaArr[targetIdx] ?? 0,
    stableXi: xiArr[targetIdx] ?? 0,
  };
}

export interface MeanExcessResult {
  thresholds: number[];
  meanExcesses: number[];
  counts: number[];
}

/** Empirical Mean Excess Function: e(u) = E[X - u | X > u] */
export function computeMeanExcessPlot(losses: number[], points = 28): MeanExcessResult {
  const pos = cleanNumbers(losses).filter((v) => v > 0).sort((a, b) => a - b);
  const n = pos.length;
  if (n < 20) return { thresholds: [], meanExcesses: [], counts: [] };

  const startQ = 0.5;
  const endQ = 0.96;
  const thresholds: number[] = [];
  const meanExcesses: number[] = [];
  const counts: number[] = [];

  for (let i = 0; i < points; i++) {
    const q = startQ + ((endQ - startQ) * i) / (points - 1);
    const u = quantile(pos, q);
    const exc = pos.filter((x) => x > u).map((x) => x - u);
    if (exc.length < 5) continue;
    thresholds.push(u);
    meanExcesses.push(mean(exc));
    counts.push(exc.length);
  }
  return { thresholds, meanExcesses, counts };
}
