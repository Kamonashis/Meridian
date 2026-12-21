import { OHLCVBar } from './types';
import { clampVariance, cleanNumbers, isFiniteNum, logGamma, mean, normalCdf, normalInvCdf, quantile, solveOLS, stdDev, adfTest } from './stats';
import { computeEWMA, fitGarch11 } from './volatility';
import { computeEVTVaRES, fitGPD } from './evt';
import { computeNeweyWestSE } from './factors';

const EPS = 1e-12;

/** Regularized lower incomplete gamma P(a, x) via series/continued fraction */
export function lowerRegularizedGamma(a: number, x: number): number {
  if (x <= 0) return 0;
  if (a <= 0) return 1;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= 120; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-10) break;
    }
    return Math.max(0, Math.min(1, sum * Math.exp(-x + a * Math.log(x) - logGamma(a))));
  }
  // Lentz's continued fraction for Q(a, x) = 1 - P(a, x)
  let b = x + 1 - a;
  let c = 1 / 1e-30;
  let d = 1 / Math.max(Math.abs(b), 1e-30);
  let h = d;
  for (let i = 1; i <= 120; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-10) break;
  }
  const Q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return Math.max(0, Math.min(1, 1 - Q));
}

/** Chi-squared upper-tail p-value: P(chi2_df >= stat) */
export function chiSquaredPValue(stat: number, df: number): number {
  if (!Number.isFinite(stat) || stat <= 0) return 1;
  if (df === 1) return Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.sqrt(stat)))));
  if (df === 2) return Math.max(0, Math.min(1, Math.exp(-0.5 * stat)));
  return Math.max(0, Math.min(1, 1 - lowerRegularizedGamma(df / 2, stat / 2)));
}

export type VaRModelKey = 'Historical' | 'Normal' | 'Cornish-Fisher' | 'GARCH-Normal' | 'EVT-GPD';

export interface VaRBacktestModelResult {
  model: VaRModelKey;
  nObs: number;
  breaches: number;
  expectedBreaches: number;
  breachRate: number;
  lrPOF: number;
  pPOF: number;
  passPOF: boolean;
  lrIND: number;
  pIND: number;
  passIND: boolean;
  lrCC: number;
  pCC: number;
  passCC: boolean;
  baselZone: 'GREEN' | 'YELLOW' | 'RED';
  lossToESRatio: number;
  acerbiZ2: number;
  hitCounts: { n00: number; n01: number; n10: number; n11: number };
  varSeries: (number | null)[]; // negative threshold aligned with input returns
  esSeries: (number | null)[];
  breachFlags: boolean[];
}

function safeBernoulliLogLik(x: number, n: number, p: number): number {
  const pc = Math.max(1e-9, Math.min(1 - 1e-9, p));
  return x * Math.log(pc) + (n - x) * Math.log(1 - pc);
}

/**
 * Out-of-sample rolling VaR backtest with Kupiec POF, Christoffersen IND & CC,
 * Basel Traffic-Light zone, and Acerbi-Szekely Z2 ES calibration.
 */
export function runVaRBacktest(
  returns: number[],
  confidence: 0.95 | 0.99 = 0.99,
  estWindow = 250,
  regimeMask?: boolean[],
): VaRBacktestModelResult[] {
  const n = returns.length;
  const effWin = Math.min(estWindow, Math.max(60, Math.floor(n * 0.55)));
  const p = 1 - confidence;
  const z = normalInvCdf(confidence);
  const models: VaRModelKey[] = ['Historical', 'Normal', 'Cornish-Fisher', 'GARCH-Normal', 'EVT-GPD'];

  // Precompute GARCH conditional variance on full history for rolling speed
  const garchFull = fitGarch11(returns);
  const garchVol = garchFull.series.map((v) => (v !== null ? v / Math.sqrt(252) : null));

  const varSeriesMap: Record<VaRModelKey, (number | null)[]> = {
    Historical: new Array(n).fill(null),
    Normal: new Array(n).fill(null),
    'Cornish-Fisher': new Array(n).fill(null),
    'GARCH-Normal': new Array(n).fill(null),
    'EVT-GPD': new Array(n).fill(null),
  };
  const esSeriesMap: Record<VaRModelKey, (number | null)[]> = {
    Historical: new Array(n).fill(null),
    Normal: new Array(n).fill(null),
    'Cornish-Fisher': new Array(n).fill(null),
    'GARCH-Normal': new Array(n).fill(null),
    'EVT-GPD': new Array(n).fill(null),
  };

  let cachedEvt: { varValue: number; esValue: number } | null = null;

  for (let t = effWin; t < n; t++) {
    const r = returns[t];
    if (!isFiniteNum(r)) continue;
    const slice = returns.slice(t - effWin, t).filter(Number.isFinite);
    if (slice.length < 30) continue;

    const losses = slice.map((x) => -x);
    const sortedLosses = [...losses].sort((a, b) => a - b);
    const mu = mean(slice);
    const sig = stdDev(slice);

    // 1. Historical
    const hVaR = Math.max(0, quantile(sortedLosses, confidence));
    const hTail = sortedLosses.filter((l) => l >= hVaR);
    const hES = hTail.length > 0 ? mean(hTail) : hVaR;

    // 2. Parametric Normal
    const nVaR = Math.max(0, -(mu - z * sig));
    const phiZ = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    const nES = Math.max(nVaR, -(mu - sig * (phiZ / p)));

    // 3. Cornish-Fisher
    let m3 = 0;
    let m4 = 0;
    for (const rv of slice) {
      const u = (rv - mu) / Math.max(sig, EPS);
      m3 += u * u * u;
      m4 += u * u * u * u;
    }
    const skew = m3 / slice.length;
    const kurt = m4 / slice.length - 3;
    const zl = -z;
    const zCF =
      zl +
      ((zl * zl - 1) * skew) / 6 +
      ((zl * zl * zl - 3 * zl) * kurt) / 24 -
      ((2 * zl * zl * zl - 5 * zl) * skew * skew) / 36;
    const cfVaR = Math.max(0, -(mu + zCF * sig));
    const cfES = Math.max(cfVaR, cfVaR * (nES / Math.max(nVaR, 1e-6)));

    // 4. GARCH(1,1)-Normal
    const gSig = garchVol[t - 1] ?? sig;
    const gVaR = Math.max(0, -(mu - z * gSig));
    const gES = Math.max(gVaR, -(mu - gSig * (phiZ / p)));

    // 5. EVT-GPD (refit every 5 steps for responsiveness)
    if (cachedEvt === null || (t - effWin) % 5 === 0) {
      const gpd = fitGPD(losses, 0.92);
      cachedEvt = computeEVTVaRES(gpd, confidence);
    }

    varSeriesMap.Historical[t] = -hVaR;
    esSeriesMap.Historical[t] = -hES;
    varSeriesMap.Normal[t] = -nVaR;
    esSeriesMap.Normal[t] = -nES;
    varSeriesMap['Cornish-Fisher'][t] = -cfVaR;
    esSeriesMap['Cornish-Fisher'][t] = -cfES;
    varSeriesMap['GARCH-Normal'][t] = -gVaR;
    esSeriesMap['GARCH-Normal'][t] = -gES;
    varSeriesMap['EVT-GPD'][t] = -cachedEvt.varValue;
    esSeriesMap['EVT-GPD'][t] = -cachedEvt.esValue;
  }

  return models.map((model) => {
    const varS = varSeriesMap[model];
    const esS = esSeriesMap[model];
    const breachFlags = new Array<boolean>(n).fill(false);
    const hits: number[] = [];
    let lossRatioSum = 0;
    let z2Sum = 0;
    let nEval = 0;

    for (let t = effWin; t < n; t++) {
      if (regimeMask && !regimeMask[t]) continue;
      const v = varS[t];
      const es = esS[t];
      const r = returns[t];
      if (v === null || es === null || !isFiniteNum(r)) continue;
      nEval++;
      const hit = r < v ? 1 : 0;
      breachFlags[t] = hit === 1;
      hits.push(hit);
      if (hit === 1) {
        const lossMag = -r;
        const esMag = Math.max(Math.abs(es), 1e-6);
        lossRatioSum += lossMag / esMag;
        z2Sum += lossMag / (p * esMag);
      }
    }

    const breaches = hits.reduce((a, b) => a + b, 0);
    const pHat = nEval > 0 ? breaches / nEval : 0;
    const lrPOF = nEval > 0
      ? Math.max(0, -2 * (safeBernoulliLogLik(breaches, nEval, p) - safeBernoulliLogLik(breaches, nEval, pHat)))
      : 0;
    const pPOF = chiSquaredPValue(lrPOF, 1);

    let n00 = 0;
    let n01 = 0;
    let n10 = 0;
    let n11 = 0;
    for (let i = 1; i < hits.length; i++) {
      if (hits[i - 1] === 0 && hits[i] === 0) n00++;
      else if (hits[i - 1] === 0 && hits[i] === 1) n01++;
      else if (hits[i - 1] === 1 && hits[i] === 0) n10++;
      else n11++;
    }
    const pi01 = n00 + n01 > 0 ? n01 / (n00 + n01) : 0;
    const pi11 = n10 + n11 > 0 ? n11 / (n10 + n11) : 0;
    const pi2 = n00 + n01 + n10 + n11 > 0 ? (n01 + n11) / (n00 + n01 + n10 + n11) : 0;
    const llNull = safeBernoulliLogLik(n01 + n11, n00 + n01 + n10 + n11, pi2);
    const llAlt = safeBernoulliLogLik(n01, n00 + n01, pi01) + safeBernoulliLogLik(n11, n10 + n11, pi11);
    const lrIND = Math.max(0, -2 * (llNull - llAlt));
    const pIND = chiSquaredPValue(lrIND, 1);

    const lrCC = lrPOF + lrIND;
    const pCC = chiSquaredPValue(lrCC, 2);

    // Basel Traffic-Light normalized per 250 days (at 99% standard: 0-4 green, 5-9 yellow, 10+ red)
    const scaled250 = nEval > 0 ? (breaches / nEval) * 250 : 0;
    const greenCut = confidence === 0.99 ? 4.9 : 17;
    const yellowCut = confidence === 0.99 ? 9.9 : 25;
    const baselZone: 'GREEN' | 'YELLOW' | 'RED' =
      scaled250 <= greenCut ? 'GREEN' : scaled250 <= yellowCut ? 'YELLOW' : 'RED';

    const acerbiZ2 = nEval > 0 ? 1 - z2Sum / nEval : 0;

    return {
      model,
      nObs: nEval,
      breaches,
      expectedBreaches: nEval * p,
      breachRate: pHat,
      lrPOF,
      pPOF,
      passPOF: pPOF >= 0.05,
      lrIND,
      pIND,
      passIND: pIND >= 0.05,
      lrCC,
      pCC,
      passCC: pCC >= 0.05,
      baselZone,
      lossToESRatio: breaches > 0 ? lossRatioSum / breaches : 0,
      acerbiZ2,
      hitCounts: { n00, n01, n10, n11 },
      varSeries: varS,
      esSeries: esS,
      breachFlags,
    };
  });
}

export interface VolHorseraceRow {
  model: 'EWMA' | 'GARCH(1,1)' | 'HAR-RV';
  qlike: number;
  mse: number;
  mzIntercept: number;
  mzSlope: number;
  mzRSquared: number;
}

export interface DieboldMarianoPair {
  modelA: string;
  modelB: string;
  dmStat: number;
  pValue: number;
  betterModel: string;
}

export interface VolHorseraceResult {
  rows: VolHorseraceRow[];
  dmTests: DieboldMarianoPair[];
  dates: string[];
  realizedVar: number[];
  forecasts: Record<'EWMA' | 'GARCH(1,1)' | 'HAR-RV', number[]>;
}

/** Out-of-sample 1-day-ahead volatility forecast horserace (QLIKE, MSE, Mincer-Zarnowitz, Diebold-Mariano HAC). */
export function runVolatilityHorserace(bars: OHLCVBar[], returns: number[]): VolHorseraceResult {
  const n = returns.length;
  const ewma = computeEWMA(returns, 0.94, false);
  const garch = fitGarch11(returns);

  // Daily realized variance proxy: Garman-Klass when valid, else squared return
  const rvProxy: number[] = returns.map((r, i) => {
    const b = bars[i + 1];
    if (b && b.open > 0 && b.high > b.low && b.low > 0 && b.close > 0) {
      const hl = Math.log(b.high / b.low);
      const co = Math.log(b.close / b.open);
      const gk = 0.5 * hl * hl - (2 * Math.log(2) - 1) * co * co;
      if (gk > 1e-8 && Number.isFinite(gk)) return gk;
    }
    return Math.max(1e-8, isFiniteNum(r) ? r * r : 1e-6);
  });

  // Expanding-lag HAR-RV 1-day forecast series (from t=40 onward)
  const harF: (number | null)[] = new Array(n).fill(null);
  const rollingMean = (idx: number, win: number) => {
    const start = Math.max(0, idx - win + 1);
    return mean(rvProxy.slice(start, idx + 1));
  };
  if (n > 60) {
    const X: number[][] = [];
    const y: number[] = [];
    for (let t = 22; t < n - 1; t++) {
      X.push([1, rvProxy[t], rollingMean(t, 5), rollingMean(t, 22)]);
      y.push(rvProxy[t + 1]);
    }
    const beta = solveOLS(X, y);
    for (let t = 22; t < n - 1; t++) {
      const pred = Math.max(1e-8, beta[0] + beta[1] * rvProxy[t] + beta[2] * rollingMean(t, 5) + beta[3] * rollingMean(t, 22));
      harF[t + 1] = pred;
    }
  }

  const dates: string[] = [];
  const realizedVar: number[] = [];
  const fEWMA: number[] = [];
  const fGARCH: number[] = [];
  const fHAR: number[] = [];
  const lossEWMA: number[] = [];
  const lossGARCH: number[] = [];
  const lossHAR: number[] = [];

  for (let t = 25; t < n; t++) {
    const eVol = ewma.series[t - 1];
    const gVol = garch.series[t - 1];
    const hVar = harF[t];
    if (eVol === null || gVol === null || hVar === null) continue;
    const eVar = Math.max(1e-8, (eVol * eVol) / 252);
    const gVar = Math.max(1e-8, (gVol * gVol) / 252);
    const rV = Math.max(1e-8, rvProxy[t]);

    dates.push(bars[t + 1]?.time ?? String(t));
    realizedVar.push(rV);
    fEWMA.push(eVar);
    fGARCH.push(gVar);
    fHAR.push(hVar);
    lossEWMA.push(rV / eVar - Math.log(rV / eVar) - 1);
    lossGARCH.push(rV / gVar - Math.log(rV / gVar) - 1);
    lossHAR.push(rV / hVar - Math.log(rV / hVar) - 1);
  }

  const evalModel = (
    model: 'EWMA' | 'GARCH(1,1)' | 'HAR-RV',
    preds: number[],
    qlikeArr: number[],
  ): VolHorseraceRow => {
    const m = preds.length;
    if (m < 10) {
      return { model, qlike: 0, mse: 0, mzIntercept: 0, mzSlope: 1, mzRSquared: 0 };
    }
    const mse = mean(realizedVar.map((rv, i) => Math.pow((rv - preds[i]) * 1e4, 2)));
    const X = preds.map((f) => [1, f]);
    const b = solveOLS(X, realizedVar);
    const yMu = mean(realizedVar);
    let rss = 0;
    let tss = 0;
    for (let i = 0; i < m; i++) {
      const p = b[0] + b[1] * preds[i];
      rss += (realizedVar[i] - p) * (realizedVar[i] - p);
      tss += (realizedVar[i] - yMu) * (realizedVar[i] - yMu);
    }
    return {
      model,
      qlike: mean(qlikeArr),
      mse,
      mzIntercept: b[0] * 1e4,
      mzSlope: b[1],
      mzRSquared: tss > EPS ? Math.max(0, Math.min(1, 1 - rss / tss)) : 0,
    };
  };

  const dmTest = (nameA: string, la: number[], nameB: string, lb: number[]): DieboldMarianoPair => {
    const m = Math.min(la.length, lb.length);
    if (m < 15) return { modelA: nameA, modelB: nameB, dmStat: 0, pValue: 1, betterModel: 'Tie' };
    const diff = Array.from({ length: m }, (_, i) => la[i] - lb[i]);
    const dMu = mean(diff);
    const res = diff.map((d) => d - dMu);
    const se = computeNeweyWestSE(diff.map(() => [1]), res, 5)[0] || 1e-6;
    const stat = dMu / se;
    const pVal = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(stat)))));
    const better = pVal >= 0.05 ? 'Tie (p≥0.05)' : stat < 0 ? nameA : nameB;
    return { modelA: nameA, modelB: nameB, dmStat: stat, pValue: pVal, betterModel: better };
  };

  return {
    rows: [
      evalModel('EWMA', fEWMA, lossEWMA),
      evalModel('GARCH(1,1)', fGARCH, lossGARCH),
      evalModel('HAR-RV', fHAR, lossHAR),
    ],
    dmTests: [
      dmTest('GARCH(1,1)', lossGARCH, 'EWMA', lossEWMA),
      dmTest('HAR-RV', lossHAR, 'GARCH(1,1)', lossGARCH),
      dmTest('HAR-RV', lossHAR, 'EWMA', lossEWMA),
    ],
    dates,
    realizedVar,
    forecasts: { EWMA: fEWMA, 'GARCH(1,1)': fGARCH, 'HAR-RV': fHAR },
  };
}

export interface KPSSResult {
  stat: number;
  critical5pct: number;
  stationary5pct: boolean;
  mode: 'level' | 'trend';
}

/** KPSS stationarity test (null = stationary) with Newey-West long-run variance. */
export function kpssTest(series: number[], mode: 'level' | 'trend' = 'level'): KPSSResult {
  const y = cleanNumbers(series);
  const n = y.length;
  const crit5 = mode === 'level' ? 0.463 : 0.146;
  if (n < 15) return { stat: 0, critical5pct: crit5, stationary5pct: true, mode };

  let resid: number[];
  if (mode === 'level') {
    const mu = mean(y);
    resid = y.map((v) => v - mu);
  } else {
    const X = y.map((_, i) => [1, i]);
    const b = solveOLS(X, y);
    resid = y.map((v, i) => v - (b[0] + b[1] * i));
  }

  // Partial sum squared
  let s = 0;
  let partialSqSum = 0;
  for (let t = 0; t < n; t++) {
    s += resid[t];
    partialSqSum += s * s;
  }

  // Long-run variance with Bartlett kernel (lag = floor(4*(n/100)^0.25))
  const L = Math.max(1, Math.min(20, Math.floor(4 * Math.pow(n / 100, 0.25))));
  let lrv = resid.reduce((acc, e) => acc + e * e, 0) / n;
  for (let lag = 1; lag <= L; lag++) {
    const w = 1 - lag / (L + 1);
    let cov = 0;
    for (let t = lag; t < n; t++) cov += resid[t] * resid[t - lag];
    lrv += 2 * w * (cov / n);
  }
  lrv = Math.max(EPS, lrv);

  const stat = partialSqSum / (n * n * lrv);
  return {
    stat,
    critical5pct: crit5,
    stationary5pct: stat < crit5,
    mode,
  };
}

export interface DualUnitRootRow {
  seriesName: string;
  adfStat: number;
  adfStationary: boolean;
  kpssLevelStat: number;
  kpssLevelStationary: boolean;
  kpssTrendStat: number;
  kpssTrendStationary: boolean;
  verdict: 'Stationary' | 'Difference-Stationary' | 'Trend-Stationary' | 'Ambiguous / Fractional';
}

export function runDualUnitRootMatrix(
  logPrices: number[],
  logReturns: number[],
  condVol: number[],
): DualUnitRootRow[] {
  const classify = (name: string, arr: number[]): DualUnitRootRow => {
    const clean = cleanNumbers(arr);
    const adf = adfTest(clean);
    const kl = kpssTest(clean, 'level');
    const kt = kpssTest(clean, 'trend');
    let verdict: DualUnitRootRow['verdict'] = 'Ambiguous / Fractional';
    if (adf.stationary5pct && kl.stationary5pct) verdict = 'Stationary';
    else if (!adf.stationary5pct && !kl.stationary5pct) verdict = 'Difference-Stationary';
    else if (adf.stationary5pct && kt.stationary5pct && !kl.stationary5pct) verdict = 'Trend-Stationary';
    return {
      seriesName: name,
      adfStat: adf.tStatistic,
      adfStationary: adf.stationary5pct,
      kpssLevelStat: kl.stat,
      kpssLevelStationary: kl.stationary5pct,
      kpssTrendStat: kt.stat,
      kpssTrendStationary: kt.stationary5pct,
      verdict,
    };
  };

  return [
    classify('Log Prices ln(P)', logPrices),
    classify('Log Returns r_t', logReturns),
    classify('GARCH Cond. Vol σ̂_t', condVol),
  ];
}

export interface OmegaCurveResult {
  thresholdsAnn: number[];
  omegaValues: number[];
}

/** Empirical Omega Ratio curve Ω(τ) across annualized threshold sweep. */
export function computeOmegaCurve(returns: number[]): OmegaCurveResult {
  const valid = cleanNumbers(returns);
  const thresholdsAnn: number[] = [];
  const omegaValues: number[] = [];
  if (valid.length < 10) return { thresholdsAnn, omegaValues };

  for (let tAnn = -0.25; tAnn <= 0.35 + 1e-9; tAnn += 0.025) {
    const tauDaily = tAnn / 252;
    let gains = 0;
    let losses = 0;
    for (const r of valid) {
      const diff = r - tauDaily;
      if (diff > 0) gains += diff;
      else losses += -diff;
    }
    thresholdsAnn.push(Number(tAnn.toFixed(3)));
    omegaValues.push(losses > 1e-8 ? Math.min(20, gains / losses) : 20);
  }
  return { thresholdsAnn, omegaValues };
}
