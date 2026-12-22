import type { PortfolioPosition, StressApiResponse } from './types';
import { blackScholesGreeks, timeToExpiryYears } from './options';
import { clampVariance, quantile, stdDev } from './stats';

export interface BootstrapConfig {
  paths: 1000 | 2500 | 5000;
  horizonDays: 5 | 21 | 63 | 126 | 252;
  expectedBlockLength: 5 | 10 | 20 | 40;
  mode: 'raw' | 'fhs';
  stressOversampleMult: number; // 1 to 5
  lossThresholdPct: number; // e.g., 10 = loss > 10%
  vixBeta: number;
  seed?: number;
  rng?: () => number;
}

export interface BootstrapPositionCES {
  id: string;
  label: string;
  symbol: string;
  ces99: number;
  ces99SharePct: number;
  meanPnL: number;
}

export interface BootstrapResult {
  pathsCompleted: number;
  horizonSteps: number;
  basePortfolioValue: number;
  baseGrossNotional: number;
  coneDates: number[];
  p5: number[];
  p10: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p90: number[];
  p95: number[];
  samplePaths: number[][];
  terminalPnLs: number[];
  histBins: string[];
  histCounts: number[];
  var95: number;
  es95: number;
  var99: number;
  es99: number;
  var995: number;
  es995: number;
  probLossExceedsPct: number;
  medianMaxDrawdownPct: number;
  p99MaxDrawdownPct: number;
  ddHistBins: string[];
  ddHistCounts: number[];
  positionCES: BootstrapPositionCES[];
}

function createMulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evalOptionOrIntrinsic(
  type: 'call' | 'put',
  spot: number,
  strike: number,
  T: number,
  r: number,
  iv: number,
  q: number,
): number {
  if (T <= 1 / 3650) {
    return type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  }
  return blackScholesGreeks(type, spot, strike, T, r, iv, q).price;
}

/**
 * Chunked async Politis & Romano (1994) Multivariate Stationary Block Bootstrap
 * with optional EWMA Volatility-Filtered Historical Simulation (FHS) and
 * Stress-Regime Block Oversampling.
 */
export async function runStationaryBlockBootstrap(
  positions: PortfolioPosition[],
  apiData: StressApiResponse,
  config: BootstrapConfig,
  callbacks?: {
    onProgress?: (pct: number, done: number, total: number) => void;
    shouldCancel?: () => boolean;
  },
): Promise<BootstrapResult | null> {
  if (positions.length === 0) return null;

  const symbols = Array.from(new Set(positions.map((p) => p.symbol)));
  const symIdx = new Map(symbols.map((s, i) => [s, i]));
  const nAssets = symbols.length;

  const rawRets = symbols.map((sym) => {
    const arr = apiData.lookbackReturns[sym];
    return arr && arr.length >= 30 ? arr : new Array<number>(252).fill(0);
  });
  const T = Math.min(...rawRets.map((r) => r.length));
  if (T < 20) return null;

  const returnsMat = rawRets.map((arr) => arr.slice(-T));
  const vixRetsRaw = apiData.lookbackReturns['^VIX'];
  const vixRets = vixRetsRaw && vixRetsRaw.length >= T
    ? vixRetsRaw.slice(-T)
    : new Array<number>(T).fill(0);

  // Build EWMA volatility series per asset for FHS standardization
  const ewmaSigmaMat: number[][] = [];
  const zMat: number[][] = [];
  const lastEwmaVar: number[] = [];

  for (let i = 0; i < nAssets; i++) {
    const r = returnsMat[i];
    const initVar = clampVariance(stdDev(r.slice(0, Math.min(30, T))) ** 2);
    let h = initVar;
    const sigs = new Array<number>(T);
    const zs = new Array<number>(T);
    for (let t = 0; t < T; t++) {
      const s = Math.sqrt(clampVariance(h));
      sigs[t] = s;
      zs[t] = Math.max(-6, Math.min(6, r[t] / s));
      h = clampVariance(0.94 * h + 0.06 * r[t] * r[t]);
    }
    ewmaSigmaMat.push(sigs);
    zMat.push(zs);
    lastEwmaVar.push(clampVariance(h));
  }

  // Precompute stress-regime weighted start indices for optional oversampling
  const stressScores = new Array<number>(T).fill(0);
  for (let t = 0; t < T; t++) {
    let ss = 0;
    for (let i = 0; i < nAssets; i++) ss += returnsMat[i][t] ** 2;
    stressScores[t] = Math.sqrt(ss / Math.max(1, nAssets));
  }
  const stressThreshold = quantile([...stressScores].sort((a, b) => a - b), 0.85);
  const startWeights = stressScores.map((sc) =>
    sc >= stressThreshold ? Math.max(1, config.stressOversampleMult) : 1,
  );
  const totalWeight = startWeights.reduce((a, b) => a + b, 0);
  const cdfWeights: number[] = [];
  let running = 0;
  for (let t = 0; t < T; t++) {
    running += startWeights[t] / totalWeight;
    cdfWeights.push(running);
  }
  const sampleStartIdx = (u: number): number => {
    let lo = 0;
    let hi = T - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdfWeights[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  // Day-0 pricing
  const rf = apiData.riskFreeRate || 0.043;
  const spots0 = symbols.map((sym) => Math.max(1e-4, apiData.spots[sym] ?? 1));
  const basePosVals = positions.map((pos) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const S0 = spots0[symIdx.get(pos.symbol) ?? 0];
    if (pos.kind === 'EQUITY') return sign * pos.quantity * S0;
    const T0 = Math.max(1 / 3650, timeToExpiryYears(pos.expiryDate));
    const px = evalOptionOrIntrinsic(
      pos.optionType === 'CALL' ? 'call' : 'put',
      S0,
      pos.strike,
      T0,
      rf,
      Math.max(0.03, pos.impliedVol),
      pos.dividendYield,
    );
    return sign * pos.contracts * pos.multiplier * px;
  });
  const basePortfolioValue = basePosVals.reduce((a, b) => a + b, 0);
  const baseGrossNotional = Math.max(
    1,
    positions.reduce((s, p) => {
      const S0 = spots0[symIdx.get(p.symbol) ?? 0];
      return s + (p.kind === 'EQUITY' ? p.quantity * S0 : Math.abs(p.contracts * p.multiplier * p.currentPrice));
    }, 0),
  );

  // Use linear delta-approximation inside intermediate steps for fast path cone tracking,
  // and exact full Black-Scholes option revaluation at terminal horizon H.
  const posDeltaShare = positions.map((pos) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const S0 = spots0[symIdx.get(pos.symbol) ?? 0];
    if (pos.kind === 'EQUITY') return sign * pos.quantity;
    const T0 = Math.max(1 / 3650, timeToExpiryYears(pos.expiryDate));
    const d = blackScholesGreeks(
      pos.optionType === 'CALL' ? 'call' : 'put',
      S0,
      pos.strike,
      T0,
      rf,
      Math.max(0.03, pos.impliedVol),
      pos.dividendYield,
    ).delta;
    return sign * pos.contracts * pos.multiplier * d;
  });

  const M = config.paths;
  const H = config.horizonDays;
  const jumpProb = 1 / Math.max(1, config.expectedBlockLength);
  const rng = config.rng ?? createMulberry32(config.seed ?? (Date.now() & 0xfffffff));

  // Store values at each step across paths for fan-chart percentiles
  const stepValues: Float64Array[] = Array.from({ length: H + 1 }, () => new Float64Array(M));
  stepValues[0].fill(basePortfolioValue);

  const samplePaths: number[][] = [];
  const terminalPnLs = new Float64Array(M);
  const maxDrawdownsPct = new Float64Array(M);
  const posTermPnLs: Float64Array[] = positions.map(() => new Float64Array(M));

  const chunkSize = 200;
  let done = 0;

  while (done < M) {
    if (callbacks?.shouldCancel?.()) return null;
    const end = Math.min(M, done + chunkSize);

    for (let m = done; m < end; m++) {
      const logCum = new Float64Array(nAssets);
      const condVar = Float64Array.from(lastEwmaVar);
      let vixLogCum = 0;
      let k = sampleStartIdx(rng());

      let peak = baseGrossNotional;
      let maxDd = 0;
      const trace = m < 15 ? [basePortfolioValue] : null;

      for (let step = 1; step <= H; step++) {
        if (rng() < jumpProb) {
          k = sampleStartIdx(rng());
        } else {
          k = (k + 1) % T;
        }
        vixLogCum += vixRets[k];

        for (let i = 0; i < nAssets; i++) {
          let rDraw: number;
          if (config.mode === 'fhs') {
            const sig = Math.sqrt(clampVariance(condVar[i]));
            rDraw = zMat[i][k] * sig;
            condVar[i] = clampVariance(0.94 * condVar[i] + 0.06 * rDraw * rDraw);
          } else {
            rDraw = returnsMat[i][k];
          }
          logCum[i] += rDraw;
        }

        // Fast intermediate portfolio value for cone & max-drawdown path
        let stepPnL = 0;
        for (let pIdx = 0; pIdx < positions.length; pIdx++) {
          const i = symIdx.get(positions[pIdx].symbol) ?? 0;
          const dS = spots0[i] * (Math.exp(logCum[i]) - 1);
          stepPnL += posDeltaShare[pIdx] * dS;
        }
        const eq = baseGrossNotional + stepPnL;
        if (eq > peak) peak = eq;
        const dd = peak > 0 ? ((eq - peak) / peak) * 100 : 0;
        if (dd < maxDd) maxDd = dd;

        const valAtStep = basePortfolioValue + stepPnL;
        stepValues[step][m] = valAtStep;
        if (trace) trace.push(valAtStep);
      }

      // Exact full nonlinear Black-Scholes revaluation at terminal horizon H
      const vixScale = Math.pow(Math.max(0.35, Math.min(4.0, Math.exp(vixLogCum))), config.vixBeta);
      let termTotalVal = 0;
      for (let pIdx = 0; pIdx < positions.length; pIdx++) {
        const pos = positions[pIdx];
        const i = symIdx.get(pos.symbol) ?? 0;
        const St = spots0[i] * Math.exp(logCum[i]);
        let valT = 0;
        if (pos.kind === 'EQUITY') {
          valT = (pos.side === 'LONG' ? 1 : -1) * pos.quantity * St;
        } else {
          const T0 = timeToExpiryYears(pos.expiryDate);
          const tRem = Math.max(0, T0 - H / 252);
          const ivT = Math.max(0.03, Math.min(3.5, pos.impliedVol * vixScale));
          const pxT = evalOptionOrIntrinsic(
            pos.optionType === 'CALL' ? 'call' : 'put',
            St,
            pos.strike,
            tRem,
            rf,
            ivT,
            pos.dividendYield,
          );
          valT = (pos.side === 'LONG' ? 1 : -1) * pos.contracts * pos.multiplier * pxT;
        }
        posTermPnLs[pIdx][m] = valT - basePosVals[pIdx];
        termTotalVal += valT;
      }

      stepValues[H][m] = termTotalVal;
      terminalPnLs[m] = termTotalVal - basePortfolioValue;
      maxDrawdownsPct[m] = maxDd;
      if (trace) {
        trace[H] = termTotalVal;
        samplePaths.push(trace);
      }
    }

    done = end;
    callbacks?.onProgress?.(Math.round((done / M) * 100), done, M);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  // Compute percentile fan bands
  const p5: number[] = [];
  const p10: number[] = [];
  const p25: number[] = [];
  const p50: number[] = [];
  const p75: number[] = [];
  const p90: number[] = [];
  const p95: number[] = [];
  const coneDates = Array.from({ length: H + 1 }, (_, i) => i);

  for (let s = 0; s <= H; s++) {
    const sorted = Array.from(stepValues[s]).sort((a, b) => a - b);
    p5.push(quantile(sorted, 0.05));
    p10.push(quantile(sorted, 0.10));
    p25.push(quantile(sorted, 0.25));
    p50.push(quantile(sorted, 0.50));
    p75.push(quantile(sorted, 0.75));
    p90.push(quantile(sorted, 0.90));
    p95.push(quantile(sorted, 0.95));
  }

  // Terminal VaR / ES (positive loss convention)
  const pnlArr = Array.from(terminalPnLs);
  const pnlSorted = [...pnlArr].sort((a, b) => a - b);
  const calcTail = (conf: number) => {
    const tailCount = Math.max(1, Math.floor((1 - conf) * M));
    const varVal = -pnlSorted[tailCount - 1];
    let sumLoss = 0;
    for (let i = 0; i < tailCount; i++) sumLoss += -pnlSorted[i];
    return { varVal, esVal: sumLoss / tailCount };
  };
  const t95 = calcTail(0.95);
  const t99 = calcTail(0.99);
  const t995 = calcTail(0.995);

  // Exact simulated Euler Component ES at 99% across tail path indices
  const idxOrder = Array.from({ length: M }, (_, i) => i).sort((a, b) => pnlArr[a] - pnlArr[b]);
  const tail99Count = Math.max(1, Math.floor(0.01 * M));
  const tailIndices = idxOrder.slice(0, tail99Count);
  const totalES99 = t99.esVal;

  const positionCES: BootstrapPositionCES[] = positions.map((pos, pIdx) => {
    let tailSum = 0;
    for (const mIdx of tailIndices) tailSum += -posTermPnLs[pIdx][mIdx];
    const ces99 = tailSum / tail99Count;
    let totalSum = 0;
    for (let m = 0; m < M; m++) totalSum += posTermPnLs[pIdx][m];
    return {
      id: pos.id,
      label: pos.kind === 'EQUITY'
        ? `${pos.side} ${pos.quantity} ${pos.symbol}`
        : `${pos.side} ${pos.contracts} ${pos.symbol} ${pos.strike}${pos.optionType[0]}`,
      symbol: pos.symbol,
      ces99,
      ces99SharePct: Math.abs(totalES99) > 1e-4 ? (ces99 / totalES99) * 100 : 0,
      meanPnL: totalSum / M,
    };
  });

  // Probability of loss exceeding threshold %
  const lossCutoff = -baseGrossNotional * (config.lossThresholdPct / 100);
  const lossHits = pnlArr.filter((v) => v <= lossCutoff).length;
  const probLossExceedsPct = (lossHits / M) * 100;

  // Terminal P&L Histogram (32 bins)
  const buildHist = (vals: number[], binsCount: number, isPct = false) => {
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(1e-6, maxV - minV);
    const step = span / binsCount;
    const counts = new Array<number>(binsCount).fill(0);
    for (const v of vals) {
      const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((v - minV) / step)));
      counts[idx] += 1;
    }
    const labels = counts.map((_, i) => {
      const mid = minV + (i + 0.5) * step;
      return isPct ? `${mid.toFixed(1)}%` : `${mid >= 0 ? '' : '-'}$${Math.abs(mid) >= 1000 ? `${(Math.abs(mid) / 1000).toFixed(1)}k` : Math.abs(mid).toFixed(0)}`;
    });
    return { labels, counts };
  };

  const termHist = buildHist(pnlArr, 32, false);
  const ddSorted = Array.from(maxDrawdownsPct).sort((a, b) => a - b); // most negative first
  const ddHist = buildHist(ddSorted, 24, true);

  return {
    pathsCompleted: M,
    horizonSteps: H,
    basePortfolioValue,
    baseGrossNotional,
    coneDates,
    p5,
    p10,
    p25,
    p50,
    p75,
    p90,
    p95,
    samplePaths,
    terminalPnLs: pnlArr,
    histBins: termHist.labels,
    histCounts: termHist.counts,
    var95: t95.varVal,
    es95: t95.esVal,
    var99: t99.varVal,
    es99: t99.esVal,
    var995: t995.varVal,
    es995: t995.esVal,
    probLossExceedsPct,
    medianMaxDrawdownPct: quantile(ddSorted, 0.5),
    p99MaxDrawdownPct: quantile(ddSorted, 0.01),
    ddHistBins: ddHist.labels,
    ddHistCounts: ddHist.counts,
    positionCES,
  };
}
