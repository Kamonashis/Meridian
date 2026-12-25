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
  xiLower: number[]; // 95% asymptotic CI lower bound
  xiUpper: number[]; // 95% asymptotic CI upper bound
  alphaLower: number[]; // 95% CI lower bound mapped from xiUpper
  alphaUpper: number[]; // 95% CI upper bound mapped from xiLower
  stableK: number;
  stableAlpha: number;
  stableXi: number;
  plateauStartK: number;
  plateauEndK: number;
}

const Z_95 = 1.959963984540054;

/** Hill estimator for upper order statistics of positive values (losses or gains) */
export function computeHillEstimator(positiveValues: number[], maxK?: number): HillResult {
  const pos = positiveValues.filter((v) => Number.isFinite(v) && v > 1e-8).sort((a, b) => b - a);
  const n = pos.length;
  const kMax = Math.min(maxK ?? Math.floor(n * 0.35), n - 2);
  if (n < 15 || kMax < 5) {
    return {
      ks: [],
      xi: [],
      alpha: [],
      xiLower: [],
      xiUpper: [],
      alphaLower: [],
      alphaUpper: [],
      stableK: 0,
      stableAlpha: 0,
      stableXi: 0,
      plateauStartK: 0,
      plateauEndK: 0,
    };
  }

  const ks: number[] = [];
  const xiArr: number[] = [];
  const alphaArr: number[] = [];
  const xiLower: number[] = [];
  const xiUpper: number[] = [];
  const alphaLower: number[] = [];
  const alphaUpper: number[] = [];
  let logSum = Math.log(pos[0]);

  for (let k = 1; k <= kMax; k++) {
    const xk1 = pos[k];
    if (k >= 5) {
      const xi = Math.max(0.01, logSum / k - Math.log(xk1));
      const se = xi / Math.sqrt(k);
      const lo = Math.max(0.01, xi - Z_95 * se);
      const hi = xi + Z_95 * se;
      ks.push(k);
      xiArr.push(xi);
      alphaArr.push(Math.min(15, 1 / xi));
      xiLower.push(lo);
      xiUpper.push(hi);
      alphaLower.push(Math.min(15, 1 / hi));
      alphaUpper.push(Math.min(15, 1 / lo));
    }
    logSum += Math.log(pos[k]);
  }

  // Pick a stable plateau near 8%-12% of tail observations
  const targetIdx = Math.min(ks.length - 1, Math.max(0, Math.floor(ks.length * 0.25)));
  const startIdx = Math.max(0, Math.floor(ks.length * 0.15));
  const endIdx = Math.min(ks.length - 1, Math.floor(ks.length * 0.35));
  return {
    ks,
    xi: xiArr,
    alpha: alphaArr,
    xiLower,
    xiUpper,
    alphaLower,
    alphaUpper,
    stableK: ks[targetIdx] ?? 0,
    stableAlpha: alphaArr[targetIdx] ?? 0,
    stableXi: xiArr[targetIdx] ?? 0,
    plateauStartK: ks[startIdx] ?? 0,
    plateauEndK: ks[endIdx] ?? 0,
  };
}

export interface MeanExcessResult {
  thresholds: number[];
  meanExcesses: number[];
  counts: number[];
  se: number[];
  ciLower: number[];
  ciUpper: number[];
}

/** Empirical Mean Excess Function: e(u) = E[X - u | X > u] with 95% standard error band */
export function computeMeanExcessPlot(losses: number[], points = 28): MeanExcessResult {
  const pos = cleanNumbers(losses).filter((v) => v > 0).sort((a, b) => a - b);
  const n = pos.length;
  if (n < 20) return { thresholds: [], meanExcesses: [], counts: [], se: [], ciLower: [], ciUpper: [] };

  const startQ = 0.5;
  const endQ = 0.96;
  const thresholds: number[] = [];
  const meanExcesses: number[] = [];
  const counts: number[] = [];
  const seArr: number[] = [];
  const ciLower: number[] = [];
  const ciUpper: number[] = [];

  for (let i = 0; i < points; i++) {
    const q = startQ + ((endQ - startQ) * i) / (points - 1);
    const u = quantile(pos, q);
    const exc = pos.filter((x) => x > u).map((x) => x - u);
    if (exc.length < 5) continue;
    const m = mean(exc);
    const s = stdDev(exc);
    const se = s / Math.sqrt(exc.length);
    thresholds.push(u);
    meanExcesses.push(m);
    counts.push(exc.length);
    seArr.push(se);
    ciLower.push(Math.max(0, m - Z_95 * se));
    ciUpper.push(m + Z_95 * se);
  }
  return { thresholds, meanExcesses, counts, se: seArr, ciLower, ciUpper };
}

/** Theoretical GPD implied mean excess line e_GPD(v) = (beta + xi*(v - u)) / (1 - xi) for v >= u */
export function computeGpdMeanExcessLine(
  gpd: GpdFitResult,
  maxThreshold: number,
  steps = 20,
): [number, number][] {
  if (gpd.nExceed < 3 || gpd.xi >= 0.96 || maxThreshold <= gpd.threshold) return [];
  const pts: [number, number][] = [];
  const u0 = gpd.threshold;
  const span = maxThreshold - u0;
  for (let i = 0; i <= steps; i++) {
    const v = u0 + (span * i) / steps;
    const val = (gpd.beta + gpd.xi * (v - u0)) / (1 - gpd.xi);
    if (Number.isFinite(val) && val >= 0) {
      pts.push([v, val]);
    }
  }
  return pts;
}

export interface SurvivalDiagnostics {
  empiricalPoints: [number, number][]; // [exceedance y, survival S(y)]
  ciLower: [number, number][]; // [y, lower]
  ciUpper: [number, number][]; // [y, upper]
  gpdCurve: [number, number][]; // smooth fitted GPD survival curve
  expCurve: [number, number][]; // exponential (xi=0) thin-tail benchmark
  expScale: number;
  varExceedance: number | null; // VaR(confidence) - u if above threshold
  varSurvivalTarget: number | null; // conditional survival S(VaR - u) = (1-q) * nTotal / nExceed
  maxExceedance: number;
}

/** True numeric survival diagnostics with 95% binomial CI band & exponential benchmark */
export function computeSurvivalDiagnostics(
  gpd: GpdFitResult,
  confidence?: number,
  curvePoints = 64,
): SurvivalDiagnostics {
  const { exceedances, empiricalSurvival, nExceed, nTotal, xi, beta } = gpd;
  if (nExceed === 0 || exceedances.length === 0) {
    return {
      empiricalPoints: [],
      ciLower: [],
      ciUpper: [],
      gpdCurve: [],
      expCurve: [],
      expScale: 0,
      varExceedance: null,
      varSurvivalTarget: null,
      maxExceedance: 0,
    };
  }

  const maxExceed = exceedances[exceedances.length - 1];
  const expScale = Math.max(mean(exceedances), 1e-6);
  const empiricalPoints: [number, number][] = [];
  const ciLower: [number, number][] = [];
  const ciUpper: [number, number][] = [];

  for (let i = 0; i < exceedances.length; i++) {
    const y = exceedances[i];
    const p = Math.max(1e-5, Math.min(1 - 1e-5, empiricalSurvival[i]));
    const se = Math.sqrt((p * (1 - p)) / Math.max(1, nExceed));
    empiricalPoints.push([y, p]);
    ciLower.push([y, Math.max(Math.min(p * 0.25, 1 / (nExceed * 4)), p - Z_95 * se)]);
    ciUpper.push([y, Math.min(1, p + Z_95 * se)]);
  }

  let varExceedance: number | null = null;
  let varSurvivalTarget: number | null = null;
  if (confidence !== undefined && nTotal > 0 && nExceed > 0) {
    const res = computeEVTVaRES(gpd, confidence);
    const excessVar = res.varValue - gpd.threshold;
    const condSurv = (nTotal / nExceed) * (1 - confidence);
    if (excessVar > 0 && condSurv > 0 && condSurv <= 1) {
      varExceedance = excessVar;
      varSurvivalTarget = condSurv;
    }
  }

  const curveMax = Math.max(maxExceed * 1.08, varExceedance !== null ? varExceedance * 1.12 : 0);
  const gpdCurve: [number, number][] = [];
  const expCurve: [number, number][] = [];

  for (let i = 0; i <= curvePoints; i++) {
    const y = (curveMax * i) / curvePoints;
    const expS = Math.exp(-y / expScale);
    let gpdS: number;
    if (Math.abs(xi) < 1e-5) {
      gpdS = Math.exp(-y / Math.max(beta, 1e-6));
    } else {
      const z = 1 + (xi * y) / Math.max(beta, 1e-6);
      gpdS = z > 0 ? Math.pow(z, -1 / xi) : 0;
    }
    if (gpdS > 1e-6) gpdCurve.push([y, gpdS]);
    if (expS > 1e-6) expCurve.push([y, expS]);
  }

  return {
    empiricalPoints,
    ciLower,
    ciUpper,
    gpdCurve,
    expCurve,
    expScale,
    varExceedance,
    varSurvivalTarget,
    maxExceedance: curveMax,
  };
}

export interface LossHistogramBin {
  center: number;
  left: number;
  right: number;
  count: number;
  density: number;
  isExceedance: boolean;
}

export interface TailLossDistribution {
  bins: LossHistogramBin[];
  normalCurve: [number, number][];
  gpdTailCurve: [number, number][];
  maxDensity: number;
  minLoss: number;
  maxLoss: number;
}

/** Empirical loss distribution (positive = loss) vs Normal density & scaled GPD tail density */
export function computeTailLossDistribution(
  losses: number[],
  gpd: GpdFitResult,
  binCount = 34,
): TailLossDistribution {
  const valid = cleanNumbers(losses);
  const n = valid.length;
  if (n < 20) {
    return { bins: [], normalCurve: [], gpdTailCurve: [], maxDensity: 1, minLoss: 0, maxLoss: 0.05 };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const minLoss = Math.max(-0.02, Math.min(quantile(sorted, 0.35), 0));
  const maxLoss = Math.max(quantile(sorted, 0.999), gpd.threshold * 1.6, sorted[n - 1]);
  const span = Math.max(1e-4, maxLoss - minLoss);
  const width = span / binCount;

  const counts = new Array<number>(binCount).fill(0);
  for (let i = 0; i < n; i++) {
    const l = valid[i];
    if (l < minLoss || l > maxLoss) continue;
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((l - minLoss) / width)));
    counts[idx]++;
  }

  const bins: LossHistogramBin[] = [];
  let maxDensity = 0;
  for (let i = 0; i < binCount; i++) {
    const left = minLoss + i * width;
    const right = left + width;
    const center = left + width / 2;
    const density = counts[i] / (n * width);
    if (density > maxDensity) maxDensity = density;
    bins.push({
      center,
      left,
      right,
      count: counts[i],
      density,
      isExceedance: center >= gpd.threshold,
    });
  }

  // Matched Normal density for loss variable L = -R
  const muL = mean(valid);
  const sigmaL = Math.max(stdDev(valid), EPS);
  const normalCurve: [number, number][] = [];
  const curveSteps = 90;
  for (let i = 0; i <= curveSteps; i++) {
    const x = minLoss + (span * i) / curveSteps;
    const pdf = normalPdf((x - muL) / sigmaL) / sigmaL;
    normalCurve.push([x, pdf]);
  }

  // Conditional GPD tail density scaled by exceedance probability p_u = nExceed / nTotal
  const gpdTailCurve: [number, number][] = [];
  if (gpd.nExceed >= 3 && gpd.nTotal > 0 && gpd.beta > 0) {
    const pExceed = gpd.nExceed / gpd.nTotal;
    const startX = Math.max(minLoss, gpd.threshold);
    const tailSpan = Math.max(1e-5, maxLoss - startX);
    for (let i = 0; i <= 60; i++) {
      const x = startX + (tailSpan * i) / 60;
      const y = x - gpd.threshold;
      let f: number;
      if (Math.abs(gpd.xi) < 1e-5) {
        f = (1 / gpd.beta) * Math.exp(-y / gpd.beta);
      } else {
        const z = 1 + (gpd.xi * y) / gpd.beta;
        f = z > 0 ? (1 / gpd.beta) * Math.pow(z, -(1 / gpd.xi + 1)) : 0;
      }
      const scaled = pExceed * f;
      if (Number.isFinite(scaled)) gpdTailCurve.push([x, scaled]);
    }
  }

  return { bins, normalCurve, gpdTailCurve, maxDensity, minLoss, maxLoss };
}

export interface RollingBreachStats {
  warmupBars: number;
  effectiveObs: number;
  evtBreaches: number;
  histBreaches: number;
  paramBreaches: number;
  cfBreaches: number;
  esBreaches: number;
  expectedBreaches: number;
  evtBreachRate: number;
  expectedRate: number;
  evtRatio: number; // actual / expected (1.00x = ideal)
}

/** Exact backtest breach counts across the active rolling VaR window */
export function computeRollingBreachStats(
  returns: number[],
  rolling: RollingVaRSeries,
  confidence: number,
): RollingBreachStats {
  let warmupBars = 0;
  let effectiveObs = 0;
  let evtBreaches = 0;
  let histBreaches = 0;
  let paramBreaches = 0;
  let cfBreaches = 0;
  let esBreaches = 0;
  let seenValid = false;

  for (let i = 0; i < returns.length; i++) {
    const r = returns[i];
    const eVar = rolling.evtVaR[i];
    if (eVar === null) {
      if (!seenValid) warmupBars++;
      continue;
    }
    seenValid = true;
    if (!Number.isFinite(r)) continue;
    effectiveObs++;
    if (r < eVar) evtBreaches++;
    if (rolling.histVaR[i] !== null && r < (rolling.histVaR[i] as number)) histBreaches++;
    if (rolling.paramVaR[i] !== null && r < (rolling.paramVaR[i] as number)) paramBreaches++;
    if (rolling.cfVaR[i] !== null && r < (rolling.cfVaR[i] as number)) cfBreaches++;
    if (rolling.evtES[i] !== null && r < (rolling.evtES[i] as number)) esBreaches++;
  }

  const expectedRate = 1 - confidence;
  const expectedBreaches = effectiveObs * expectedRate;
  const evtBreachRate = effectiveObs > 0 ? evtBreaches / effectiveObs : 0;
  const evtRatio = expectedBreaches > 0 ? evtBreaches / expectedBreaches : 0;

  return {
    warmupBars,
    effectiveObs,
    evtBreaches,
    histBreaches,
    paramBreaches,
    cfBreaches,
    esBreaches,
    expectedBreaches,
    evtBreachRate,
    expectedRate,
    evtRatio,
  };
}

