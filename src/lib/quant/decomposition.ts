import { OHLCVBar } from './types';
import { clampVariance, isFiniteNum, mean } from './stats';

const EPS = 1e-12;

export function computeSMA(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (isFiniteNum(v)) {
      sum += v;
      count++;
    }
    if (i >= period) {
      const old = values[i - period];
      if (isFiniteNum(old)) {
        sum -= old;
        count--;
      }
    }
    if (i >= period - 1 && count === period) {
      out[i] = sum / period;
    }
  }
  return out;
}

export function computeEMA(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const k = 2 / (period + 1);
  let ema: number | null = null;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!isFiniteNum(v)) {
      out[i] = ema;
      continue;
    }
    if (ema === null) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) {
        ema = seedSum / period;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

export function computeBollingerBands(
  values: number[],
  period = 20,
  mult = 2,
): { mid: (number | null)[]; upper: (number | null)[]; lower: (number | null)[] } {
  const n = values.length;
  const mid = computeSMA(values, period);
  const upper: (number | null)[] = new Array(n).fill(null);
  const lower: (number | null)[] = new Array(n).fill(null);

  for (let i = period - 1; i < n; i++) {
    const m = mid[i];
    if (m === null) continue;
    let ss = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - m;
      ss += d * d;
    }
    const sd = Math.sqrt(ss / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

export function computeVWAP(bars: OHLCVBar[], anchorResetByDay = false): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  let cumPV = 0;
  let cumV = 0;
  let lastDay = '';

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const dayKey = b.time.slice(0, 10);
    if (anchorResetByDay && dayKey !== lastDay) {
      cumPV = 0;
      cumV = 0;
      lastDay = dayKey;
    }
    const typical = (b.high + b.low + b.close) / 3;
    const v = Math.max(0, b.volume || 0);
    cumPV += typical * v;
    cumV += v;
    out[i] = cumV > 0 ? cumPV / cumV : typical;
  }
  return out;
}

export function computeTWAP(bars: OHLCVBar[], window = 20): (number | null)[] {
  const typicals = bars.map((b) => (b.high + b.low + b.close) / 3);
  return computeSMA(typicals, Math.min(window, Math.max(2, bars.length)));
}

export function computeRSI(closes: number[], period = 14): (number | null)[] {
  const n = closes.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss < EPS ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeMACD(
  closes: number[],
  fast = 12,
  slow = 26,
  signal = 9,
): { macd: (number | null)[]; signalLine: (number | null)[]; histogram: (number | null)[] } {
  const emaFast = computeEMA(closes, fast);
  const emaSlow = computeEMA(closes, slow);
  const n = closes.length;
  const macd: (number | null)[] = new Array(n).fill(null);
  const macdClean: number[] = [];
  const macdIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    if (emaFast[i] !== null && emaSlow[i] !== null) {
      const m = emaFast[i]! - emaSlow[i]!;
      macd[i] = m;
      macdClean.push(m);
      macdIndices.push(i);
    }
  }

  const sigRaw = computeEMA(macdClean, signal);
  const signalLine: (number | null)[] = new Array(n).fill(null);
  const histogram: (number | null)[] = new Array(n).fill(null);

  for (let j = 0; j < macdIndices.length; j++) {
    const idx = macdIndices[j];
    const s = sigRaw[j];
    signalLine[idx] = s;
    if (s !== null && macd[idx] !== null) {
      histogram[idx] = macd[idx]! - s;
    }
  }

  return { macd, signalLine, histogram };
}

export interface VolumeByPriceBucket {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
}

export function computeVolumeByPrice(bars: OHLCVBar[], buckets = 24): VolumeByPriceBucket[] {
  if (bars.length === 0) return [];
  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of bars) {
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
  }
  const span = Math.max(maxP - minP, 1e-6);
  const step = span / buckets;

  const result: VolumeByPriceBucket[] = Array.from({ length: buckets }, (_, i) => ({
    priceLow: minP + i * step,
    priceHigh: minP + (i + 1) * step,
    priceMid: minP + (i + 0.5) * step,
    buyVolume: 0,
    sellVolume: 0,
    totalVolume: 0,
  }));

  for (const b of bars) {
    const vol = Math.max(0, b.volume || 0);
    if (vol === 0) continue;
    const typical = (b.high + b.low + b.close) / 3;
    const idx = Math.min(buckets - 1, Math.max(0, Math.floor((typical - minP) / step)));
    if (b.close >= b.open) {
      result[idx].buyVolume += vol;
    } else {
      result[idx].sellVolume += vol;
    }
    result[idx].totalVolume += vol;
  }
  return result;
}

export interface MicrostructureSeries {
  amihudIlliquidity: (number | null)[]; // scaled by 1e9 for bps per $B
  corwinSchultzSpread: (number | null)[]; // in basis points
  volumeZScore: (number | null)[];
  avgAmihud: number;
  avgSpreadBps: number;
}

/**
 * Liquidity & Microstructure indicators:
 * - Rolling Amihud Illiquidity: mean(|r_t| / DollarVol_t) * 1e9
 * - Corwin-Schultz (2012) High-Low Bid-Ask Spread estimator (in bps)
 * - Rolling Volume Z-Score
 */
export function computeMicrostructure(bars: OHLCVBar[], window = 21): MicrostructureSeries {
  const n = bars.length;
  const rawAmihud: (number | null)[] = new Array(n).fill(null);
  const amihudIlliquidity: (number | null)[] = new Array(n).fill(null);
  const corwinSchultzSpread: (number | null)[] = new Array(n).fill(null);
  const volumeZScore: (number | null)[] = new Array(n).fill(null);

  const kAlpha = 3 - 2 * Math.SQRT2;

  for (let i = 1; i < n; i++) {
    const prev = bars[i - 1];
    const curr = bars[i];

    // Amihud single-day ratio
    if (prev.close > 0 && curr.close > 0 && curr.dollarVolume > 100) {
      const absRet = Math.abs(Math.log(curr.close / prev.close));
      rawAmihud[i] = (absRet / curr.dollarVolume) * 1e9;
    }

    // Corwin-Schultz (2012) two-day spread estimator
    if (prev.high > prev.low && curr.high > curr.low && prev.low > 0 && curr.low > 0) {
      const b1 = Math.pow(Math.log(prev.high / prev.low), 2);
      const b2 = Math.pow(Math.log(curr.high / curr.low), 2);
      const beta = b1 + b2;
      const hMax = Math.max(prev.high, curr.high);
      const lMin = Math.min(prev.low, curr.low);
      const gamma = Math.pow(Math.log(hMax / lMin), 2);
      const sqrt2 = Math.SQRT2;
      const alpha = ((sqrt2 * Math.sqrt(beta) - Math.sqrt(beta)) / kAlpha) - Math.sqrt(gamma / kAlpha);
      const expA = Math.exp(Math.max(-20, Math.min(2, alpha)));
      const s = (2 * (expA - 1)) / (1 + expA);
      // Set negative spreads to 0 per Corwin & Schultz (2012), express in bps
      const spreadBps = Math.max(0, Math.min(500, s * 10000));
      corwinSchultzSpread[i] = Number.isFinite(spreadBps) ? spreadBps : null;
    }
  }

  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - window + 1);
    const aVals: number[] = [];
    const vVals: number[] = [];
    for (let j = start; j <= i; j++) {
      if (rawAmihud[j] !== null) aVals.push(rawAmihud[j]!);
      if (bars[j].volume > 0) vVals.push(bars[j].volume);
    }
    if (aVals.length >= Math.min(5, window)) {
      amihudIlliquidity[i] = mean(aVals);
    }
    if (vVals.length >= Math.min(5, window)) {
      const mu = mean(vVals);
      let ss = 0;
      for (const v of vVals) ss += (v - mu) * (v - mu);
      const sd = Math.sqrt(clampVariance(ss / Math.max(1, vVals.length - 1)));
      if (bars[i].volume > 0 && sd > EPS) {
        volumeZScore[i] = (bars[i].volume - mu) / sd;
      } else {
        volumeZScore[i] = 0;
      }
    }
  }

  const validAmihud = amihudIlliquidity.filter((v): v is number => v !== null && Number.isFinite(v));
  const validSpread = corwinSchultzSpread.filter((v): v is number => v !== null && Number.isFinite(v));

  return {
    amihudIlliquidity,
    corwinSchultzSpread,
    volumeZScore,
    avgAmihud: validAmihud.length > 0 ? mean(validAmihud) : 0,
    avgSpreadBps: validSpread.length > 0 ? mean(validSpread) : 0,
  };
}

export interface DecompositionResult {
  observed: number[];
  trend: (number | null)[];
  cyclical: (number | null)[];
  seasonal: (number | null)[];
  residual: (number | null)[];
  mode: 'additive' | 'multiplicative';
  period: number;
  trendStrength: number;
  cyclicalStrength: number;
  seasonalStrength: number;
}

/**
 * Exact O(n) Hodrick-Prescott filter via banded pentadiagonal Cholesky factorization.
 * Solves (I + lambda * D^T D) * tau = y where D is the 2nd-difference operator.
 */
function hpFilter(y: number[], lambda: number): number[] {
  const n = y.length;
  if (n < 4 || !Number.isFinite(lambda) || lambda <= 0) return y.slice();

  // Lower-triangular banded matrix A = I + lambda * D^T D (bandwidth 2)
  // Row i stores main diagonal d[i], sub-1 e[i] (row i, col i-1), sub-2 f[i] (row i, col i-2)
  const diag = new Float64Array(n);
  const sub1 = new Float64Array(n);
  const sub2 = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let d = 1;
    let s1 = 0;
    let s2 = 0;
    if (i === 0 || i === n - 1) {
      d += lambda;
    } else if (i === 1 || i === n - 2) {
      d += 5 * lambda;
    } else {
      d += 6 * lambda;
    }
    if (i >= 1) {
      s1 = (i === 1 || i === n - 1) ? -2 * lambda : -4 * lambda;
    }
    if (i >= 2) {
      s2 = lambda;
    }
    diag[i] = d;
    sub1[i] = s1;
    sub2[i] = s2;
  }

  // Banded LDL^T factorization (guaranteed SPD for all lambda >= 0)
  const l1 = new Float64Array(n);
  const l2 = new Float64Array(n);
  const D = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let v = diag[i];
    if (i >= 1) v -= l1[i] * l1[i] * D[i - 1];
    if (i >= 2) v -= l2[i] * l2[i] * D[i - 2];
    D[i] = Math.max(v, EPS);

    if (i + 1 < n) {
      let s = sub1[i + 1];
      if (i >= 1) s -= l1[i] * l2[i + 1] * D[i - 1];
      l1[i + 1] = s / D[i];
    }
    if (i + 2 < n) {
      l2[i + 2] = sub2[i + 2] / D[i];
    }
  }

  // Forward substitution: L * z = y
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = y[i];
    if (i >= 1) sum -= l1[i] * z[i - 1];
    if (i >= 2) sum -= l2[i] * z[i - 2];
    z[i] = sum;
  }

  // Diagonal solve: w = D^-1 * z
  for (let i = 0; i < n; i++) {
    z[i] /= D[i];
  }

  // Backward substitution: L^T * tau = w
  const tau = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = z[i];
    if (i + 1 < n) sum -= l1[i + 1] * tau[i + 1];
    if (i + 2 < n) sum -= l2[i + 2] * tau[i + 2];
    tau[i] = sum;
  }
  return tau;
}

/**
 * 4-component decomposition on log prices (additive) or raw prices (multiplicative):
 * Observed = Trend + Cyclical + Seasonal + Residual (additive)
 * Observed = Trend * Cyclical * Seasonal * Residual (multiplicative)
 *
 * Uses centered moving average to extract trend-cycle, Hodrick-Prescott filter
 * (cutoff period ~4P) to separate long-run Trend from medium-term Cyclical swings,
 * periodic phase averaging for Seasonal, and the exact remainder as Residual.
 */
export function decomposeTimeSeries(
  values: number[],
  period = 21,
  mode: 'additive' | 'multiplicative' = 'multiplicative',
): DecompositionResult {
  const n = values.length;
  const p = Math.max(4, Math.min(period, Math.floor(n / 3)));
  const y = mode === 'additive'
    ? values.map((v) => (v > 0 ? Math.log(v) : NaN))
    : values.map((v) => (isFiniteNum(v) ? v : NaN));

  // Centered moving average for Trend-Cycle (TC)
  const trendCycle: (number | null)[] = new Array(n).fill(null);
  const half = Math.floor(p / 2);
  for (let i = half; i < n - half; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = i - half; j <= i + half; j++) {
      if (j < 0 || j >= n || !isFiniteNum(y[j])) continue;
      let w = 1;
      if (p % 2 === 0 && (j === i - half || j === i + half)) w = 0.5;
      sum += y[j] * w;
      cnt += w;
    }
    if (cnt > p * 0.5) trendCycle[i] = sum / cnt;
  }

  // Split Trend-Cycle into long-run Trend (HP filter) + medium-term Cyclical component
  const tcIndices: number[] = [];
  const tcValues: number[] = [];
  for (let i = 0; i < n; i++) {
    const tc = trendCycle[i];
    if (tc !== null && Number.isFinite(tc)) {
      tcIndices.push(i);
      tcValues.push(tc);
    }
  }

  const trend: (number | null)[] = new Array(n).fill(null);
  const cyclical: (number | null)[] = new Array(n).fill(null);

  // Half-power cutoff at ~4 * period => lambda = (2 * period / pi)^4
  const lambda = Math.max(4, Math.min(1e7, Math.pow((2 * p) / Math.PI, 4)));
  const smoothTrend = hpFilter(tcValues, lambda);

  for (let k = 0; k < tcIndices.length; k++) {
    const idx = tcIndices[k];
    const tc = tcValues[k];
    let tr = smoothTrend[k];
    if (mode === 'additive') {
      trend[idx] = tr;
      cyclical[idx] = tc - tr;
    } else {
      // Keep multiplicative trend safely positive when prices are positive
      if (tc > 0 && tr <= EPS) tr = tc;
      trend[idx] = tr;
      cyclical[idx] = Math.abs(tr) > EPS ? tc / tr : 1;
    }
  }

  // Detrended (from Trend-Cycle) for pure periodic seasonal factor extraction
  const detrended: (number | null)[] = y.map((v, i) => {
    if (!isFiniteNum(v) || trendCycle[i] === null) return null;
    if (mode === 'additive') return v - trendCycle[i]!;
    return Math.abs(trendCycle[i]!) > EPS ? v / trendCycle[i]! : null;
  });

  // Average seasonal factor by phase
  const phaseVals: number[][] = Array.from({ length: p }, () => []);
  for (let i = 0; i < n; i++) {
    const d = detrended[i];
    if (d !== null && Number.isFinite(d)) {
      phaseVals[i % p].push(d);
    }
  }
  const rawSeason = phaseVals.map((arr) => (arr.length > 0 ? mean(arr) : mode === 'additive' ? 0 : 1));
  const sCenter = mean(rawSeason);
  const normSeason = mode === 'additive'
    ? rawSeason.map((s) => s - sCenter)
    : rawSeason.map((s) => (Math.abs(sCenter) > EPS ? s / sCenter : 1));

  const seasonal: (number | null)[] = new Array(n).fill(null);
  const residual: (number | null)[] = new Array(n).fill(null);
  const residArr: number[] = [];
  const trendResidArr: number[] = [];
  const cyclicalResidArr: number[] = [];
  const seasonalResidArr: number[] = [];

  for (let i = 0; i < n; i++) {
    seasonal[i] = normSeason[i % p];
    const tr = trend[i];
    const cy = cyclical[i];
    const se = seasonal[i];
    if (isFiniteNum(y[i]) && tr !== null && cy !== null && se !== null) {
      if (mode === 'additive') {
        const r = y[i] - tr - cy - se;
        residual[i] = r;
        residArr.push(r);
        trendResidArr.push(tr + r);
        cyclicalResidArr.push(cy + r);
        seasonalResidArr.push(se + r);
      } else {
        const denom = tr * Math.max(Math.abs(cy), EPS) * Math.max(Math.abs(se), EPS);
        const r = Math.abs(denom) > EPS ? y[i] / denom : 1;
        residual[i] = r;
        residArr.push(r - 1);
        trendResidArr.push(tr * r);
        cyclicalResidArr.push(cy * r - 1);
        seasonalResidArr.push(se * r - 1);
      }
    }
  }

  const varOf = (a: number[]) => {
    if (a.length < 2) return EPS;
    const m = mean(a);
    let ss = 0;
    for (const v of a) ss += (v - m) * (v - m);
    return clampVariance(ss / a.length);
  };

  const varR = varOf(residArr);
  const trendStrength = Math.max(0, Math.min(1, 1 - varR / varOf(trendResidArr)));
  const cyclicalStrength = Math.max(0, Math.min(1, 1 - varR / varOf(cyclicalResidArr)));
  const seasonalStrength = Math.max(0, Math.min(1, 1 - varR / varOf(seasonalResidArr)));

  return {
    observed: y,
    trend,
    cyclical,
    seasonal,
    residual,
    mode,
    period: p,
    trendStrength,
    cyclicalStrength,
    seasonalStrength,
  };
}
