import type {
  CrisisEpisode,
  PortfolioPosition,
  StressApiResponse,
} from './types';
import { blackScholesGreeks, timeToExpiryYears } from './options';
import { clampVariance, isFiniteNum, mean, normalInvCdf, quantile, stdDev } from './stats';

export const CANONICAL_CRISES: CrisisEpisode[] = [
  {
    id: 'covid_2020',
    label: '2020 COVID Liquidity Crash',
    shortLabel: '2020 COVID',
    start: '2020-02-19',
    end: '2020-03-23',
    description: 'Pandemic dash-for-cash; SPX −34% in 23 trading days, VIX spiked to 82.7.',
  },
  {
    id: 'inflation_2022',
    label: '2022 Inflation & Rate Shock',
    shortLabel: '2022 Rates',
    start: '2022-01-03',
    end: '2022-10-12',
    description: 'Simultaneous equity-bond duration drawdown during aggressive Fed tightening.',
  },
  {
    id: 'gfc_2008',
    label: '2008 Global Financial Crisis',
    shortLabel: '2008 GFC',
    start: '2008-09-01',
    end: '2009-03-09',
    description: 'Lehman collapse and global credit freeze; newer equities auto-backfilled via OLS β.',
  },
  {
    id: 'carry_2024',
    label: 'Aug 2024 Carry Unwind & Vol Spike',
    shortLabel: 'Aug 2024 Carry',
    start: '2024-07-16',
    end: '2024-08-05',
    description: 'Yen carry unwind triggered abrupt mega-cap momentum reversal and VIX > 65.',
  },
  {
    id: 'q4_2018',
    label: '2018 Q4 Tightening Selloff',
    shortLabel: '2018 Q4',
    start: '2018-09-20',
    end: '2018-12-24',
    description: 'Late-cycle Fed QT selloff bringing SPX to −19.8% peak-to-trough.',
  },
];

export interface StressShockParams {
  globalSpotShockPct: number; // -40 to +40
  perAssetSpotShocksPct?: Record<string, number>;
  parallelIvShiftVolPts: number; // -15 to +40
  skewTiltVolPts: number; // -15 to +15
  rateShiftBps: number; // -200 to +200
  horizonDays: number; // 0 to 120
  spotVolCoupling: boolean;
  spotVolKappa: number; // vol pts per 1% down move (default 0.8)
}

export interface PortfolioTelemetry {
  grossExposure: number;
  netExposure: number;
  totalMarketValue: number;
  cashMarginNotional: number;
  netDeltaDollars: number;
  dollarGamma1Pct: number;
  vegaPerVolPt: number;
  thetaPerDay: number;
  netVanna: number;
  netVomma: number;
}

export interface PositionRevalRow {
  id: string;
  label: string;
  symbol: string;
  kind: 'EQUITY' | 'OPTION';
  baseValue: number;
  shockedValue: number;
  fullPnL: number;
  taylorPnL: number;
  convexityResidual: number;
  deltaContrib: number;
  gammaContrib: number;
  vegaContrib: number;
  vannaContrib: number;
  vommaContrib: number;
  thetaContrib: number;
  effectiveIvShiftVolPts: number;
}

export interface PortfolioRevalResult {
  baseValue: number;
  shockedValue: number;
  fullPnL: number;
  fullPnLPct: number;
  taylorPnL: number;
  convexityResidual: number;
  positions: PositionRevalRow[];
  telemetry: PortfolioTelemetry;
}

function optionValueOrIntrinsic(
  type: 'call' | 'put',
  spot: number,
  strike: number,
  T: number,
  r: number,
  iv: number,
  q: number,
) {
  if (T <= 1 / 3650) {
    const intrinsic = type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
    const delta = type === 'call' ? (spot > strike ? 1 : 0) : (spot < strike ? -1 : 0);
    return {
      price: intrinsic,
      delta,
      gamma: 0,
      vega: 0,
      theta: 0,
      rho: 0,
      vanna: 0,
      charm: 0,
      vomma: 0,
    };
  }
  return blackScholesGreeks(type, spot, strike, T, r, iv, q);
}

function remainingYearsToExpiry(expirationIso: string, nowMs = Date.now()): number {
  const expMs = Date.parse(expirationIso);
  if (!Number.isFinite(expMs)) return 30 / 365;
  const days = (expMs - nowMs) / (1000 * 60 * 60 * 24);
  if (days <= 0) return 0;
  return days / 365;
}

export function computePortfolioTelemetry(
  positions: PortfolioPosition[],
  spots: Record<string, number>,
  riskFreeRate: number,
): PortfolioTelemetry {
  let grossExposure = 0;
  let netExposure = 0;
  let totalMarketValue = 0;
  let netDeltaDollars = 0;
  let dollarGamma1Pct = 0;
  let vegaPerVolPt = 0;
  let thetaPerDay = 0;
  let netVanna = 0;
  let netVomma = 0;

  for (const pos of positions) {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const spot = Math.max(1e-4, spots[pos.symbol] ?? pos.currentPrice ?? 1);
    if (pos.kind === 'EQUITY') {
      const mv = sign * pos.quantity * spot;
      totalMarketValue += mv;
      netExposure += mv;
      grossExposure += Math.abs(mv);
      netDeltaDollars += mv;
    } else {
      const mult = sign * pos.contracts * pos.multiplier;
      const T = remainingYearsToExpiry(pos.expiryDate);
      const iv = Math.max(0.03, Math.min(3.5, pos.impliedVol));
      const g = optionValueOrIntrinsic(pos.optionType === 'CALL' ? 'call' : 'put', spot, pos.strike, T, riskFreeRate, iv, pos.dividendYield);
      const mv = mult * g.price;
      const dDollars = mult * g.delta * spot;
      totalMarketValue += mv;
      netExposure += dDollars;
      grossExposure += Math.abs(dDollars);
      netDeltaDollars += dDollars;
      dollarGamma1Pct += mult * g.gamma * spot * spot * 0.01;
      vegaPerVolPt += mult * (g.vega / 100);
      thetaPerDay += mult * (g.theta / 365);
      netVanna += mult * g.vanna;
      netVomma += mult * (g.vomma / 10000);
    }
  }

  return {
    grossExposure,
    netExposure,
    totalMarketValue,
    cashMarginNotional: Math.max(grossExposure, Math.abs(totalMarketValue)),
    netDeltaDollars,
    dollarGamma1Pct,
    vegaPerVolPt,
    thetaPerDay,
    netVanna,
    netVomma,
  };
}

/** Exact full nonlinear revaluation paired with 2nd-order Taylor Greek decomposition. */
export function evaluatePortfolioShock(
  positions: PortfolioPosition[],
  spots: Record<string, number>,
  riskFreeRate: number,
  shocks: StressShockParams,
): PortfolioRevalResult {
  const telemetry = computePortfolioTelemetry(positions, spots, riskFreeRate);
  const rows: PositionRevalRow[] = [];
  let baseValue = 0;
  let shockedValue = 0;
  let fullPnL = 0;
  let taylorPnL = 0;

  const rPrime = Math.max(0, Math.min(0.25, riskFreeRate + shocks.rateShiftBps / 10000));
  const dtYears = Math.max(0, shocks.horizonDays / 365);

  for (const pos of positions) {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const S0 = Math.max(1e-4, spots[pos.symbol] ?? pos.currentPrice ?? 1);
    const pctShock = shocks.perAssetSpotShocksPct?.[pos.symbol] ?? shocks.globalSpotShockPct;
    const S1 = Math.max(0.01, S0 * (1 + pctShock / 100));
    const dS = S1 - S0;

    if (pos.kind === 'EQUITY') {
      const bVal = sign * pos.quantity * S0;
      const sVal = sign * pos.quantity * S1;
      const pnl = sVal - bVal;
      baseValue += bVal;
      shockedValue += sVal;
      fullPnL += pnl;
      taylorPnL += pnl;
      rows.push({
        id: pos.id,
        label: `${pos.side} ${pos.quantity} ${pos.symbol}`,
        symbol: pos.symbol,
        kind: 'EQUITY',
        baseValue: bVal,
        shockedValue: sVal,
        fullPnL: pnl,
        taylorPnL: pnl,
        convexityResidual: 0,
        deltaContrib: pnl,
        gammaContrib: 0,
        vegaContrib: 0,
        vannaContrib: 0,
        vommaContrib: 0,
        thetaContrib: 0,
        effectiveIvShiftVolPts: 0,
      });
    } else {
      const mult = sign * pos.contracts * pos.multiplier;
      const optType = pos.optionType === 'CALL' ? 'call' : 'put';
      const T0 = remainingYearsToExpiry(pos.expiryDate);
      const T1 = Math.max(0, T0 - dtYears);
      const iv0 = Math.max(0.03, Math.min(3.5, pos.impliedVol));

      const moneyness = (pos.strike - S0) / Math.max(S0, 1);
      const skewAdjVolPts = -moneyness * 10 * shocks.skewTiltVolPts;
      const couplingVolPts = shocks.spotVolCoupling ? shocks.spotVolKappa * (-pctShock) : 0;
      const effIvShiftPts = shocks.parallelIvShiftVolPts + skewAdjVolPts + couplingVolPts;
      const iv1 = Math.max(0.02, Math.min(3.5, iv0 + effIvShiftPts / 100));
      const dSig = iv1 - iv0; // decimal vol shift

      const g0 = optionValueOrIntrinsic(optType, S0, pos.strike, T0, riskFreeRate, iv0, pos.dividendYield);
      const g1 = optionValueOrIntrinsic(optType, S1, pos.strike, T1, rPrime, iv1, pos.dividendYield);

      const bVal = mult * g0.price;
      const sVal = mult * g1.price;
      const pnl = sVal - bVal;

      const deltaC = mult * g0.delta * dS;
      const gammaC = mult * 0.5 * g0.gamma * dS * dS;
      const vegaC = mult * g0.vega * dSig;
      // g0.vanna is per 1% (0.01) IV -> multiply by 100 for unscaled d^2V/(dS dSigma)
      const vannaC = mult * (g0.vanna * 100) * dS * dSig;
      const vommaC = mult * 0.5 * g0.vomma * dSig * dSig;
      const thetaC = mult * g0.theta * dtYears;
      const tay = deltaC + gammaC + vegaC + vannaC + vommaC + thetaC;

      baseValue += bVal;
      shockedValue += sVal;
      fullPnL += pnl;
      taylorPnL += tay;

      rows.push({
        id: pos.id,
        label: `${pos.side} ${pos.contracts} ${pos.symbol} ${pos.strike}${pos.optionType[0]} ${pos.expiryDate.slice(5)}`,
        symbol: pos.symbol,
        kind: 'OPTION',
        baseValue: bVal,
        shockedValue: sVal,
        fullPnL: pnl,
        taylorPnL: tay,
        convexityResidual: pnl - tay,
        deltaContrib: deltaC,
        gammaContrib: gammaC,
        vegaContrib: vegaC,
        vannaContrib: vannaC,
        vommaContrib: vommaC,
        thetaContrib: thetaC,
        effectiveIvShiftVolPts: effIvShiftPts,
      });
    }
  }

  const refNotional = Math.max(1, telemetry.grossExposure);
  return {
    baseValue,
    shockedValue,
    fullPnL,
    fullPnLPct: fullPnL / refNotional,
    taylorPnL,
    convexityResidual: fullPnL - taylorPnL,
    positions: rows,
    telemetry,
  };
}

// =========================================================================
// Correlation Matrices, Jacobi Spectral PSD Repair & Cholesky Factorization
// =========================================================================

export function computeCovCorr(returnsMatrix: number[][]): {
  volsDaily: number[];
  corr: number[][];
  cov: number[][];
} {
  const nAssets = returnsMatrix.length;
  if (nAssets === 0) return { volsDaily: [], corr: [], cov: [] };
  const T = Math.min(...returnsMatrix.map((r) => r.length));
  if (T < 3) {
    const id = Array.from({ length: nAssets }, (_, i) =>
      Array.from({ length: nAssets }, (_, j) => (i === j ? 1 : 0)),
    );
    const vols = new Array<number>(nAssets).fill(0.01);
    return {
      volsDaily: vols,
      corr: id,
      cov: id.map((row) => row.map((v) => v * 0.0001)),
    };
  }

  const means = returnsMatrix.map((arr) => mean(arr.slice(0, T)));
  const volsDaily = returnsMatrix.map((arr, i) => {
    let ss = 0;
    for (let t = 0; t < T; t++) {
      const d = arr[t] - means[i];
      ss += d * d;
    }
    return Math.sqrt(clampVariance(ss / (T - 1)));
  });

  const cov: number[][] = Array.from({ length: nAssets }, () => new Array<number>(nAssets).fill(0));
  const corr: number[][] = Array.from({ length: nAssets }, () => new Array<number>(nAssets).fill(0));

  for (let i = 0; i < nAssets; i++) {
    for (let j = i; j < nAssets; j++) {
      let sp = 0;
      for (let t = 0; t < T; t++) {
        sp += (returnsMatrix[i][t] - means[i]) * (returnsMatrix[j][t] - means[j]);
      }
      const c = sp / (T - 1);
      cov[i][j] = c;
      cov[j][i] = c;
      const rho = i === j ? 1 : Math.max(-0.999, Math.min(0.999, c / (volsDaily[i] * volsDaily[j])));
      corr[i][j] = rho;
      corr[j][i] = rho;
    }
  }
  return { volsDaily, corr, cov };
}

/** Smooth convex shrinkage toward +1 correlation matrix: R(λ) = (1 - λ)R0 + λ*11^T */
export function shrinkCorrelationMatrix(R0: number[][], lambda: number): number[][] {
  const lam = Math.max(0, Math.min(1, lambda));
  return R0.map((row, i) =>
    row.map((val, j) => (i === j ? 1 : (1 - lam) * val + lam * 1)),
  );
}

/** Symmetric Jacobi eigendecomposition returning eigenvalues & eigenvector matrix V (columns). */
export function jacobiEigenSymmetric(mat: number[][], maxIter = 80): {
  eigenvalues: number[];
  eigenvectors: number[][];
} {
  const n = mat.length;
  const A = mat.map((row) => [...row]);
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );

  for (let iter = 0; iter < maxIter * Math.max(1, n); iter++) {
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const av = Math.abs(A[i][j]);
        if (av > maxOff) {
          maxOff = av;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-10) break;

    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < n; i++) {
      if (i === p || i === q) continue;
      const aip = A[i][p];
      const aiq = A[i][q];
      A[i][p] = c * aip - s * aiq;
      A[p][i] = A[i][p];
      A[i][q] = s * aip + c * aiq;
      A[q][i] = A[i][q];
    }

    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;

    for (let i = 0; i < n; i++) {
      const vip = V[i][p];
      const viq = V[i][q];
      V[i][p] = c * vip - s * viq;
      V[i][q] = s * vip + c * viq;
    }
  }

  return {
    eigenvalues: A.map((row, i) => row[i]),
    eigenvectors: V,
  };
}

/** Recondition a symmetric matrix to nearest valid PSD correlation matrix via eigenvalue flooring. */
export function repairPSDCorrelation(R: number[][], minEig = 1e-8): {
  repaired: number[][];
  minEigenBefore: number;
  wasRepaired: boolean;
} {
  const n = R.length;
  if (n <= 1) return { repaired: R.map((r) => [...r]), minEigenBefore: 1, wasRepaired: false };

  const sym = R.map((row, i) => row.map((v, j) => (i === j ? 1 : 0.5 * (v + (R[j]?.[i] ?? v)))));
  const { eigenvalues, eigenvectors: Q } = jacobiEigenSymmetric(sym);
  const minEigenBefore = Math.min(...eigenvalues);
  const wasRepaired = minEigenBefore < minEig;
  const clamped = eigenvalues.map((e) => Math.max(minEig, e));

  const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) {
        s += Q[i][k] * clamped[k] * Q[j][k];
      }
      A[i][j] = s;
    }
  }

  const diagSqrt = A.map((row, i) => Math.sqrt(Math.max(1e-12, row[i])));
  const repaired = A.map((row, i) =>
    row.map((val, j) => (i === j ? 1 : Math.max(-0.9999, Math.min(0.9999, val / (diagSqrt[i] * diagSqrt[j]))))),
  );

  return { repaired, minEigenBefore, wasRepaired };
}

/** Safe Cholesky factorization L such that L * L^T ≈ A. */
export function choleskyDecompose(A: number[][]): number[][] {
  const n = A.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        L[i][j] = Math.sqrt(Math.max(1e-10, sum));
      } else {
        L[i][j] = sum / Math.max(1e-10, L[j][j]);
      }
    }
  }
  return L;
}

export interface EulerPositionRiskRow {
  id: string;
  label: string;
  symbol: string;
  standaloneVolDollars: number;
  baseCES: number;
  baseCESSharePct: number;
  stressedCES: number;
  stressedCESSharePct: number;
  deltaSharePct: number;
}

export interface CorrelationRiskAnalysis {
  symbols: string[];
  baseCorr: number[][];
  stressedCorr: number[][];
  baseVolsAnn: number[];
  stressedVolsAnn: number[];
  basePortVolDollars: number;
  stressedPortVolDollars: number;
  baseVar99: number;
  baseEs99: number;
  stressedVar99: number;
  stressedEs99: number;
  baseDivRatio: number;
  stressedDivRatio: number;
  wasRepaired: boolean;
  minEigenBefore: number;
  eulerRows: EulerPositionRiskRow[];
}

export function computeCorrelationRiskAnalysis(
  positions: PortfolioPosition[],
  spots: Record<string, number>,
  riskFreeRate: number,
  lookbackReturns: Record<string, number[]>,
  vixSeries: number[] | null,
  opts: {
    lambda: number;
    useStressRegimeSwap: boolean;
    customOverrides?: Record<string, number>; // key "A|B" -> rho
  },
): CorrelationRiskAnalysis {
  const symbols = Array.from(new Set(positions.map((p) => p.symbol)));
  const nAssets = symbols.length;
  const fallbackZeros = new Array<number>(252).fill(0);
  const rawMat = symbols.map((sym) => {
    const arr = lookbackReturns[sym];
    return arr && arr.length >= 20 ? arr : fallbackZeros;
  });
  const T = Math.min(...rawMat.map((r) => r.length));
  const alignedMat = rawMat.map((r) => r.slice(-T));

  const baseStats = computeCovCorr(alignedMat);

  // Stress-regime subset (top 15% of ^VIX or realized portfolio squared return)
  let stressMat = alignedMat;
  if (opts.useStressRegimeSwap && T >= 40) {
    const stressScores: number[] = [];
    for (let t = 0; t < T; t++) {
      const vixVal = vixSeries && vixSeries.length >= T ? vixSeries[vixSeries.length - T + t] : NaN;
      if (Number.isFinite(vixVal)) {
        stressScores.push(vixVal);
      } else {
        let sumSq = 0;
        for (let i = 0; i < nAssets; i++) sumSq += alignedMat[i][t] ** 2;
        stressScores.push(Math.sqrt(sumSq / Math.max(1, nAssets)));
      }
    }
    const sortedScores = [...stressScores].sort((a, b) => a - b);
    const cutoff = quantile(sortedScores, 0.85);
    const stressIdx: number[] = [];
    for (let t = 0; t < T; t++) {
      if (stressScores[t] >= cutoff) stressIdx.push(t);
    }
    if (stressIdx.length >= Math.max(15, nAssets + 2)) {
      stressMat = alignedMat.map((arr) => stressIdx.map((idx) => arr[idx]));
    }
  }
  const stressStats = computeCovCorr(stressMat);

  // Build candidate stressed correlation matrix
  let candCorr = opts.useStressRegimeSwap
    ? stressStats.corr.map((r) => [...r])
    : shrinkCorrelationMatrix(baseStats.corr, opts.lambda);

  // Apply optional custom pairwise overrides
  if (opts.customOverrides) {
    for (let i = 0; i < nAssets; i++) {
      for (let j = i + 1; j < nAssets; j++) {
        const k1 = `${symbols[i]}|${symbols[j]}`;
        const k2 = `${symbols[j]}|${symbols[i]}`;
        const ov = opts.customOverrides[k1] ?? opts.customOverrides[k2];
        if (ov !== undefined && Number.isFinite(ov)) {
          const clamped = Math.max(-0.99, Math.min(0.99, ov));
          candCorr[i][j] = clamped;
          candCorr[j][i] = clamped;
        }
      }
    }
  }

  // If combining stress swap AND lambda > 0, blend further toward +1
  if (opts.useStressRegimeSwap && opts.lambda > 0) {
    candCorr = shrinkCorrelationMatrix(candCorr, opts.lambda);
  }

  const repairedInfo = repairPSDCorrelation(candCorr, 1e-8);
  const stressedCorr = repairedInfo.repaired;
  const stressedVols = opts.useStressRegimeSwap ? stressStats.volsDaily : baseStats.volsDaily;

  // Map each position to its underlying delta-dollar exposure vector
  const posDeltas = positions.map((pos) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const S0 = Math.max(1e-4, spots[pos.symbol] ?? pos.currentPrice ?? 1);
    if (pos.kind === 'EQUITY') return sign * pos.quantity * S0;
    const Texp = remainingYearsToExpiry(pos.expiryDate);
    const g = optionValueOrIntrinsic(
      pos.optionType === 'CALL' ? 'call' : 'put',
      S0,
      pos.strike,
      Texp,
      riskFreeRate,
      Math.max(0.03, pos.impliedVol),
      pos.dividendYield,
    );
    return sign * pos.contracts * pos.multiplier * g.delta * S0;
  });

  const assetDelta = new Array<number>(nAssets).fill(0);
  const symIdx = new Map(symbols.map((s, i) => [s, i]));
  positions.forEach((pos, pIdx) => {
    const idx = symIdx.get(pos.symbol) ?? 0;
    assetDelta[idx] += posDeltas[pIdx];
  });

  const calcPortRisk = (R: number[][], vols: number[]) => {
    let varDaily = 0;
    for (let i = 0; i < nAssets; i++) {
      for (let j = 0; j < nAssets; j++) {
        varDaily += assetDelta[i] * assetDelta[j] * vols[i] * vols[j] * R[i][j];
      }
    }
    const sigmaDaily = Math.sqrt(Math.max(1e-8, varDaily));
    const standaloneSum = assetDelta.reduce((s, d, i) => s + Math.abs(d) * vols[i], 0);
    const divRatio = standaloneSum > 1e-6 ? Math.max(0, 1 - sigmaDaily / standaloneSum) : 0;

    // 1-day 99% Gaussian parametric VaR & ES
    const z99 = normalInvCdf(0.99);
    const phi99 = Math.exp(-0.5 * z99 * z99) / Math.sqrt(2 * Math.PI);
    const esMult = phi99 / 0.01;
    const var99 = sigmaDaily * z99;
    const es99 = sigmaDaily * esMult;

    // Analytical Euler Component ES per position: CES_p = (delta_p * (Sigma * assetDelta)_i / sigma) * esMult
    const margByAsset = new Array<number>(nAssets).fill(0);
    for (let i = 0; i < nAssets; i++) {
      let s = 0;
      for (let j = 0; j < nAssets; j++) {
        s += assetDelta[j] * vols[i] * vols[j] * R[i][j];
      }
      margByAsset[i] = sigmaDaily > 1e-8 ? s / sigmaDaily : 0;
    }

    const posCES = positions.map((pos, pIdx) => {
      const idx = symIdx.get(pos.symbol) ?? 0;
      return posDeltas[pIdx] * margByAsset[idx] * esMult;
    });

    return { sigmaDaily, divRatio, var99, es99, posCES };
  };

  const baseRisk = calcPortRisk(baseStats.corr, baseStats.volsDaily);
  const stressRisk = calcPortRisk(stressedCorr, stressedVols);

  const eulerRows: EulerPositionRiskRow[] = positions.map((pos, pIdx) => {
    const idx = symIdx.get(pos.symbol) ?? 0;
    const standalone = Math.abs(posDeltas[pIdx]) * baseStats.volsDaily[idx] * Math.sqrt(252);
    const bCES = baseRisk.posCES[pIdx];
    const sCES = stressRisk.posCES[pIdx];
    const bShare = baseRisk.es99 > 1e-6 ? (bCES / baseRisk.es99) * 100 : 0;
    const sShare = stressRisk.es99 > 1e-6 ? (sCES / stressRisk.es99) * 100 : 0;
    return {
      id: pos.id,
      label: pos.kind === 'EQUITY'
        ? `${pos.side} ${pos.quantity} ${pos.symbol}`
        : `${pos.side} ${pos.contracts} ${pos.symbol} ${pos.strike}${pos.optionType[0]}`,
      symbol: pos.symbol,
      standaloneVolDollars: standalone,
      baseCES: bCES,
      baseCESSharePct: bShare,
      stressedCES: sCES,
      stressedCESSharePct: sShare,
      deltaSharePct: sShare - bShare,
    };
  });

  return {
    symbols,
    baseCorr: baseStats.corr,
    stressedCorr,
    baseVolsAnn: baseStats.volsDaily.map((v) => v * Math.sqrt(252)),
    stressedVolsAnn: stressedVols.map((v) => v * Math.sqrt(252)),
    basePortVolDollars: baseRisk.sigmaDaily * Math.sqrt(252),
    stressedPortVolDollars: stressRisk.sigmaDaily * Math.sqrt(252),
    baseVar99: baseRisk.var99,
    baseEs99: baseRisk.es99,
    stressedVar99: stressRisk.var99,
    stressedEs99: stressRisk.es99,
    baseDivRatio: baseRisk.divRatio,
    stressedDivRatio: stressRisk.divRatio,
    wasRepaired: repairedInfo.wasRepaired,
    minEigenBefore: repairedInfo.minEigenBefore,
    eulerRows,
  };
}

// =========================================================================
// Historical Crisis Replay Engine (with automatic OLS β proxy backfill)
// =========================================================================

export interface CrisisPositionAttribution {
  id: string;
  label: string;
  symbol: string;
  entryValue: number;
  troughValue: number;
  endPnL: number;
  endPnLPct: number;
  worstDayPnL: number;
  provenance: 'LIVE' | 'PROXY BACKFILLED';
  betaUsed?: number;
}

export interface CrisisReplayResult {
  dates: string[];
  cumPnL: number[];
  cumPnLPct: number[];
  benchmarkCumPct: number[];
  drawdownPct: number[];
  vixSeries: (number | null)[];
  basePortfolioValue: number;
  maxDrawdownPct: number;
  worstDayPnL: number;
  worstDayDate: string;
  daysToTrough: number;
  endPnL: number;
  endPnLPct: number;
  attributions: CrisisPositionAttribution[];
  backfilledSymbols: string[];
}

export function runHistoricalCrisisReplay(
  positions: PortfolioPosition[],
  apiData: StressApiResponse,
  opts: {
    vixBeta: number; // default 0.85
    mode: 'frozen' | 'rolling';
  },
): CrisisReplayResult {
  const dates = apiData.crisisDates;
  if (dates.length < 2 || positions.length === 0) {
    return {
      dates: [],
      cumPnL: [],
      cumPnLPct: [],
      benchmarkCumPct: [],
      drawdownPct: [],
      vixSeries: [],
      basePortfolioValue: 0,
      maxDrawdownPct: 0,
      worstDayPnL: 0,
      worstDayDate: '—',
      daysToTrough: 0,
      endPnL: 0,
      endPnLPct: 0,
      attributions: [],
      backfilledSymbols: [],
    };
  }

  // Estimate OLS market beta vs ^GSPC over lookback window for proxy backfilling
  const gspcLook = apiData.lookbackReturns['^GSPC'] ?? [];
  const gspcVar = Math.max(stdDev(gspcLook) ** 2, 1e-8);
  const gspcMean = mean(gspcLook);
  const betaMap: Record<string, number> = {};
  for (const pos of positions) {
    if (betaMap[pos.symbol] !== undefined) continue;
    const arr = apiData.lookbackReturns[pos.symbol];
    if (!arr || arr.length < 20 || gspcLook.length < 20) {
      betaMap[pos.symbol] = 1.0;
      continue;
    }
    const len = Math.min(arr.length, gspcLook.length);
    const sA = arr.slice(-len);
    const sM = gspcLook.slice(-len);
    const mA = mean(sA);
    let cov = 0;
    for (let i = 0; i < len; i++) cov += (sA[i] - mA) * (sM[i] - gspcMean);
    betaMap[pos.symbol] = Math.max(-2, Math.min(3.5, cov / ((len - 1) * gspcVar)));
  }

  const missingSet = new Set(apiData.missingCrisisSymbols);
  const gspcRets = apiData.crisisReturns['^GSPC'] ?? new Array<number>(dates.length).fill(0);
  const backfilledSymbols = Array.from(new Set(positions.map((p) => p.symbol).filter((s) => missingSet.has(s))));

  // Construct day-0 indexed price ratio paths S_t / S_0 for each unique symbol
  const ratioPaths: Record<string, number[]> = {};
  for (const pos of positions) {
    if (ratioPaths[pos.symbol]) continue;
    const rawRets = apiData.crisisReturns[pos.symbol] ?? [];
    const useProxy = missingSet.has(pos.symbol);
    const beta = betaMap[pos.symbol] ?? 1.0;
    const path: number[] = [1];
    let cur = 1;
    for (let t = 1; t < dates.length; t++) {
      let r = rawRets[t];
      if (useProxy || r === null || !Number.isFinite(r)) {
        const mr = gspcRets[t];
        r = mr !== null && Number.isFinite(mr) ? beta * mr : 0;
      }
      cur *= Math.exp(r);
      path.push(cur);
    }
    ratioPaths[pos.symbol] = path;
  }

  // Benchmark cumulative return %
  const benchmarkCumPct: number[] = [0];
  let bm = 1;
  for (let t = 1; t < dates.length; t++) {
    const r = gspcRets[t];
    bm *= Math.exp(isFiniteNum(r) ? r : 0);
    benchmarkCumPct.push((bm - 1) * 100);
  }

  const vixSeries = apiData.crisisVix;
  const vix0 = Math.max(10, vixSeries.find((v): v is number => v !== null && v > 0) ?? 18);
  const rf = apiData.riskFreeRate || 0.043;

  // Evaluate each position path day-by-day
  const posValues: number[][] = positions.map((pos) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const S0 = Math.max(1e-4, apiData.spots[pos.symbol] ?? pos.currentPrice ?? 1);
    const rPath = ratioPaths[pos.symbol];
    const T0 = pos.kind === 'OPTION' ? remainingYearsToExpiry(pos.expiryDate) : 0;
    const iv0 = pos.kind === 'OPTION' ? Math.max(0.03, pos.impliedVol) : 0;

    return dates.map((_, t) => {
      const St = S0 * rPath[t];
      if (pos.kind === 'EQUITY') return sign * pos.quantity * St;
      const vixT = Math.max(8, vixSeries[t] ?? vix0);
      const ivScale = Math.pow(vixT / vix0, opts.vixBeta);
      const ivT = Math.max(0.03, Math.min(3.5, iv0 * ivScale));
      const tRem = opts.mode === 'frozen' ? T0 : Math.max(0, T0 - t / 252);
      const g = optionValueOrIntrinsic(
        pos.optionType === 'CALL' ? 'call' : 'put',
        St,
        pos.strike,
        tRem,
        rf,
        ivT,
        pos.dividendYield,
      );
      return sign * pos.contracts * pos.multiplier * g.price;
    });
  });

  const baseGross = Math.max(
    1,
    positions.reduce((s, p) => {
      const S0 = apiData.spots[p.symbol] ?? p.currentPrice ?? 1;
      return s + (p.kind === 'EQUITY' ? p.quantity * S0 : Math.abs(p.contracts * p.multiplier * p.currentPrice));
    }, 0),
  );

  const portVals = dates.map((_, t) => posValues.reduce((s, arr) => s + arr[t], 0));
  const day0Val = portVals[0];
  const cumPnL = portVals.map((v) => v - day0Val);
  const cumPnLPct = cumPnL.map((d) => (d / baseGross) * 100);

  // Underwater drawdown relative to peak equity curve (shifted by baseGross so short books work cleanly)
  const equityCurve = cumPnL.map((d) => baseGross + d);
  let peak = equityCurve[0];
  let maxDd = 0;
  let troughIdx = 0;
  const drawdownPct = equityCurve.map((eq, t) => {
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((eq - peak) / peak) * 100 : 0;
    if (dd < maxDd) {
      maxDd = dd;
      troughIdx = t;
    }
    return dd;
  });

  let worstDayPnL = 0;
  let worstDayIdx = 0;
  for (let t = 1; t < cumPnL.length; t++) {
    const dp = cumPnL[t] - cumPnL[t - 1];
    if (dp < worstDayPnL) {
      worstDayPnL = dp;
      worstDayIdx = t;
    }
  }

  const attributions: CrisisPositionAttribution[] = positions.map((pos, i) => {
    const vals = posValues[i];
    const entry = vals[0];
    const trough = vals[troughIdx] ?? vals[0];
    const endPnL = vals[vals.length - 1] - entry;
    let worstPosDay = 0;
    for (let t = 1; t < vals.length; t++) {
      const dp = vals[t] - vals[t - 1];
      if (dp < worstPosDay) worstPosDay = dp;
    }
    const isBackfilled = missingSet.has(pos.symbol);
    return {
      id: pos.id,
      label: pos.kind === 'EQUITY'
        ? `${pos.side} ${pos.quantity} ${pos.symbol}`
        : `${pos.side} ${pos.contracts} ${pos.symbol} ${pos.strike}${pos.optionType[0]}`,
      symbol: pos.symbol,
      entryValue: entry,
      troughValue: trough,
      endPnL,
      endPnLPct: Math.abs(entry) > 1e-4 ? (endPnL / Math.abs(entry)) * 100 : 0,
      worstDayPnL: worstPosDay,
      provenance: isBackfilled ? 'PROXY BACKFILLED' : 'LIVE',
      betaUsed: isBackfilled ? betaMap[pos.symbol] : undefined,
    };
  });

  return {
    dates,
    cumPnL,
    cumPnLPct,
    benchmarkCumPct,
    drawdownPct,
    vixSeries,
    basePortfolioValue: day0Val,
    maxDrawdownPct: maxDd,
    worstDayPnL,
    worstDayDate: dates[worstDayIdx] ?? '—',
    daysToTrough: troughIdx,
    endPnL: cumPnL[cumPnL.length - 1] ?? 0,
    endPnLPct: cumPnLPct[cumPnLPct.length - 1] ?? 0,
    attributions,
    backfilledSymbols,
  };
}
