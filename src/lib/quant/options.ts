import { OptionContract } from './types';
import { normalCdf, normalPdf } from './stats';

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  vega: number; // per 1.0 vol (divide by 100 for per 1% vol)
  theta: number; // per year (divide by 365 for per day)
  rho: number;
  vanna: number; // dDelta/dSigma per 1% IV move (0.01)
  charm: number; // dDelta/dTime per calendar day
  vomma: number; // dVega/dSigma (Volga) per 1.0 vol
}

/** Black-Scholes-Merton pricing & analytical 1st/2nd-order Greeks */
export function blackScholesGreeks(
  type: 'call' | 'put',
  S: number,
  K: number,
  T: number,
  r: number,
  sigma: number,
  q = 0,
): Greeks {
  const s = Math.max(S, 1e-6);
  const k = Math.max(K, 1e-6);
  const t = Math.max(T, 1 / 3650);
  const vol = Math.max(sigma, 0.005);

  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(s / k) + (r - q + 0.5 * vol * vol) * t) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const discQ = Math.exp(-q * t);
  const discR = Math.exp(-r * t);
  const nd1 = normalPdf(d1);

  const gamma = (discQ * nd1) / (s * vol * sqrtT);
  const vega = s * discQ * nd1 * sqrtT;
  // Analytical Vanna scaled per 1% (0.01) IV move
  const vanna = (-discQ * nd1 * (d2 / vol)) * 0.01;
  // Analytical Vomma / Volga: d^2V / dSigma^2 = Vega * d1 * d2 / sigma
  const vomma = vega * ((d1 * d2) / vol);
  const charmCore = discQ * nd1 * ((2 * (r - q) * t - d2 * vol * sqrtT) / (2 * t * vol * sqrtT));

  if (type === 'call') {
    const Nd1 = normalCdf(d1);
    const Nd2 = normalCdf(d2);
    const price = s * discQ * Nd1 - k * discR * Nd2;
    const delta = discQ * Nd1;
    const theta = -(s * discQ * nd1 * vol) / (2 * sqrtT) - r * k * discR * Nd2 + q * s * discQ * Nd1;
    const rho = k * t * discR * Nd2;
    // Per calendar day delta decay
    const charm = (q * discQ * Nd1 - charmCore) / 365;
    return { price: Math.max(0, price), delta, gamma, vega, theta, rho, vanna, charm, vomma };
  }

  const Nmd1 = normalCdf(-d1);
  const Nmd2 = normalCdf(-d2);
  const price = k * discR * Nmd2 - s * discQ * Nmd1;
  const delta = -discQ * Nmd1;
  const theta = -(s * discQ * nd1 * vol) / (2 * sqrtT) + r * k * discR * Nmd2 - q * s * discQ * Nmd1;
  const rho = -k * t * discR * Nmd2;
  const charm = (-q * discQ * Nmd1 - charmCore) / 365;
  return { price: Math.max(0, price), delta, gamma, vega, theta, rho, vanna, charm, vomma };
}

/** Implied Volatility solver via Newton-Raphson with Bisection fallback */
export function solveImpliedVolatility(
  type: 'call' | 'put',
  marketPrice: number,
  S: number,
  K: number,
  T: number,
  r: number,
  q = 0,
): number | null {
  if (!Number.isFinite(marketPrice) || marketPrice <= 0.001 || T <= 0 || S <= 0 || K <= 0) {
    return null;
  }
  const intrinsic = type === 'call'
    ? Math.max(0, S * Math.exp(-q * T) - K * Math.exp(-r * T))
    : Math.max(0, K * Math.exp(-r * T) - S * Math.exp(-q * T));
  if (marketPrice < intrinsic - 0.01) return null;

  // Newton-Raphson fast path
  let vol = 0.3;
  for (let i = 0; i < 50; i++) {
    const g = blackScholesGreeks(type, S, K, T, r, vol, q);
    const diff = g.price - marketPrice;
    if (Math.abs(diff) < 1e-10) return Math.max(0.005, Math.min(5.0, vol));
    if (g.vega < 1e-12) break;
    const next = vol - diff / g.vega;
    if (next <= 0.005 || next >= 5.0) break;
    vol = next;
  }

  // Bisection fallback (tight tolerance for deep-ITM / low-vol options)
  let lo = 0.005;
  let hi = 5.0;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    const price = blackScholesGreeks(type, S, K, T, r, mid, q).price;
    if (Math.abs(price - marketPrice) < 1e-11 || hi - lo < 1e-8) return mid;
    if (price < marketPrice) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export function timeToExpiryYears(expirationIso: string, nowMs = Date.now()): number {
  const expMs = Date.parse(expirationIso);
  if (!Number.isFinite(expMs)) return 30 / 365;
  const days = (expMs - nowMs) / (1000 * 60 * 60 * 24);
  return Math.max(1 / 365, days / 365);
}

export interface GEXStrikeRow {
  strike: number;
  callOI: number;
  putOI: number;
  callIV: number;
  putIV: number;
  callGamma: number;
  putGamma: number;
  callDelta: number;
  putDelta: number;
  callGEX: number; // $M per 1% spot move
  putGEX: number; // negative $M per 1% spot move
  netGEX: number; // (CallOI - PutOI) * Gamma * 100 * S^2 * 0.01 in $M
  cumNetGEX: number;
}

export interface GEXAnalysis {
  rows: GEXStrikeRow[];
  totalNetGEX: number; // $M
  callWall: number | null;
  putWall: number | null;
  zeroGammaFlip: number | null;
  atmIV: number;
  skew25Delta: number | null; // Put 25d IV - Call 25d IV
  putCallOIRatio: number;
}

export function computeGEXAndSkew(
  calls: OptionContract[],
  puts: OptionContract[],
  spot: number,
  T: number,
  r = 0.043,
  q = 0,
): GEXAnalysis {
  const strikeMap = new Map<number, { call?: OptionContract; put?: OptionContract }>();
  for (const c of calls) {
    if (!Number.isFinite(c.strike) || c.strike <= 0) continue;
    const entry = strikeMap.get(c.strike) ?? {};
    entry.call = c;
    strikeMap.set(c.strike, entry);
  }
  for (const p of puts) {
    if (!Number.isFinite(p.strike) || p.strike <= 0) continue;
    const entry = strikeMap.get(p.strike) ?? {};
    entry.put = p;
    strikeMap.set(p.strike, entry);
  }

  const strikes = Array.from(strikeMap.keys()).sort((a, b) => a - b);
  const rows: GEXStrikeRow[] = [];
  let totalCallOI = 0;
  let totalPutOI = 0;
  let totalNetGEX = 0;
  let callWall: number | null = null;
  let maxCallGEX = -Infinity;
  let putWall: number | null = null;
  let minPutGEX = Infinity;

  let atmDiff = Infinity;
  let atmIV = 0.25;

  const callDeltas: { delta: number; iv: number }[] = [];
  const putDeltas: { delta: number; iv: number }[] = [];

  for (const strike of strikes) {
    const entry = strikeMap.get(strike)!;
    const c = entry.call;
    const p = entry.put;
    const cIV = c && c.impliedVolatility > 0.01 && c.impliedVolatility < 4 ? c.impliedVolatility : 0;
    const pIV = p && p.impliedVolatility > 0.01 && p.impliedVolatility < 4 ? p.impliedVolatility : 0;
    const refIV = cIV || pIV || 0.25;

    const cg = blackScholesGreeks('call', spot, strike, T, r, cIV || refIV, q);
    const pg = blackScholesGreeks('put', spot, strike, T, r, pIV || refIV, q);

    const callOI = Math.max(0, c?.openInterest ?? 0);
    const putOI = Math.max(0, p?.openInterest ?? 0);
    totalCallOI += callOI;
    totalPutOI += putOI;

    // GEX in dollars per 1% move: OI * Gamma * 100 * S^2 * 0.01; express in $ Millions (/1e6)
    const callGEX = (callOI * cg.gamma * 100 * spot * spot * 0.01) / 1e6;
    const putGEX = -(putOI * pg.gamma * 100 * spot * spot * 0.01) / 1e6;
    const netGEX = callGEX + putGEX;
    totalNetGEX += netGEX;

    if (callGEX > maxCallGEX && callOI > 0) {
      maxCallGEX = callGEX;
      callWall = strike;
    }
    if (putGEX < minPutGEX && putOI > 0) {
      minPutGEX = putGEX;
      putWall = strike;
    }

    const diff = Math.abs(strike - spot);
    if (diff < atmDiff && (cIV > 0 || pIV > 0)) {
      atmDiff = diff;
      atmIV = cIV > 0 && pIV > 0 ? 0.5 * (cIV + pIV) : refIV;
    }

    if (cIV > 0.02 && cIV < 2.5) callDeltas.push({ delta: cg.delta, iv: cIV });
    if (pIV > 0.02 && pIV < 2.5) putDeltas.push({ delta: Math.abs(pg.delta), iv: pIV });

    rows.push({
      strike,
      callOI,
      putOI,
      callIV: cIV,
      putIV: pIV,
      callGamma: cg.gamma,
      putGamma: pg.gamma,
      callDelta: cg.delta,
      putDelta: pg.delta,
      callGEX,
      putGEX,
      netGEX,
      cumNetGEX: 0,
    });
  }

  // Cumulative net GEX from low strike upward to find Zero-Gamma flip
  let cum = 0;
  let zeroGammaFlip: number | null = null;
  for (let i = 0; i < rows.length; i++) {
    cum += rows[i].netGEX;
    rows[i].cumNetGEX = cum;
    if (i > 0 && zeroGammaFlip === null) {
      const prev = rows[i - 1].cumNetGEX;
      if ((prev < 0 && cum >= 0) || (prev > 0 && cum <= 0)) {
        const w = Math.abs(prev) / Math.max(Math.abs(prev) + Math.abs(cum), 1e-9);
        zeroGammaFlip = rows[i - 1].strike + w * (rows[i].strike - rows[i - 1].strike);
      }
    }
  }

  // Interpolate 25-delta IV for calls and puts
  const interpDelta = (pts: { delta: number; iv: number }[], target: number): number | null => {
    const s = pts.sort((a, b) => a.delta - b.delta);
    if (s.length < 2) return null;
    for (let i = 1; i < s.length; i++) {
      if (s[i - 1].delta <= target && s[i].delta >= target) {
        const w = (target - s[i - 1].delta) / Math.max(s[i].delta - s[i - 1].delta, 1e-6);
        return s[i - 1].iv + w * (s[i].iv - s[i - 1].iv);
      }
    }
    return null;
  };
  const c25 = interpDelta(callDeltas, 0.25);
  const p25 = interpDelta(putDeltas, 0.25);
  const skew25Delta = c25 !== null && p25 !== null ? p25 - c25 : null;

  return {
    rows,
    totalNetGEX,
    callWall,
    putWall,
    zeroGammaFlip,
    atmIV,
    skew25Delta,
    putCallOIRatio: totalCallOI > 0 ? totalPutOI / totalCallOI : 0,
  };
}

/** Natural cubic spline interpolation */
function evalNaturalSpline(xs: number[], ys: number[], query: number[]): number[] {
  const n = xs.length;
  if (n < 3) return query.map(() => ys[0] ?? 0.25);

  const h = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);

  const alpha = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    alpha[i] = (3 / h[i]) * (ys[i + 1] - ys[i]) - (3 / h[i - 1]) * (ys[i] - ys[i - 1]);
  }

  const l = new Array<number>(n).fill(1);
  const mu = new Array<number>(n).fill(0);
  const z = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    l[i] = 2 * (xs[i + 1] - xs[i - 1]) - h[i - 1] * mu[i - 1];
    mu[i] = h[i] / l[i];
    z[i] = (alpha[i] - h[i - 1] * z[i - 1]) / l[i];
  }

  const c = new Array<number>(n).fill(0);
  const b = new Array<number>(n - 1).fill(0);
  const d = new Array<number>(n - 1).fill(0);
  for (let j = n - 2; j >= 0; j--) {
    c[j] = z[j] - mu[j] * c[j + 1];
    b[j] = (ys[j + 1] - ys[j]) / h[j] - (h[j] * (c[j + 1] + 2 * c[j])) / 3;
    d[j] = (c[j + 1] - c[j]) / (3 * h[j]);
  }

  return query.map((x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const dx = x - xs[i];
    return ys[i] + b[i] * dx + c[i] * dx * dx + d[i] * dx * dx * dx;
  });
}

export interface RNDResult {
  strikes: number[];
  density: number[]; // risk-neutral PDF f(K)
  lognormalBenchmark: number[];
  smoothedIV: number[];
  impliedMean: number;
  impliedStd: number;
  band1Sigma: [number, number];
  band2Sigma: [number, number];
  integral: number;
}

/**
 * Breeden-Litzenberger (1978) Risk-Neutral Density:
 *   f(K) = e^{rT} * d^2 C(K, T) / dK^2
 * Smooths IV(K) using weighted quadratic/spline smoothing before differentiating BS call prices.
 */
export function computeBreedenLitzenbergerRND(
  calls: OptionContract[],
  puts: OptionContract[],
  spot: number,
  T: number,
  r = 0.043,
  q = 0,
): RNDResult {
  // Gather OTM implied vols (puts below spot, calls at/above spot) for clean wing stability
  const ptsMap = new Map<number, number[]>();
  for (const p of puts) {
    if (p.strike < spot * 1.02 && p.strike > spot * 0.5 && p.impliedVolatility > 0.03 && p.impliedVolatility < 2.2) {
      const arr = ptsMap.get(p.strike) ?? [];
      arr.push(p.impliedVolatility);
      ptsMap.set(p.strike, arr);
    }
  }
  for (const c of calls) {
    if (c.strike > spot * 0.98 && c.strike < spot * 1.6 && c.impliedVolatility > 0.03 && c.impliedVolatility < 2.2) {
      const arr = ptsMap.get(c.strike) ?? [];
      arr.push(c.impliedVolatility);
      ptsMap.set(c.strike, arr);
    }
  }

  const sortedPts = Array.from(ptsMap.entries())
    .map(([k, ivs]) => ({ k, iv: ivs.reduce((a, b) => a + b, 0) / ivs.length }))
    .sort((a, b) => a.k - b.k);

  const empty: RNDResult = {
    strikes: [],
    density: [],
    lognormalBenchmark: [],
    smoothedIV: [],
    impliedMean: spot,
    impliedStd: spot * 0.1,
    band1Sigma: [spot * 0.9, spot * 1.1],
    band2Sigma: [spot * 0.8, spot * 1.2],
    integral: 0,
  };
  if (sortedPts.length < 5) return empty;

  const xs = sortedPts.map((p) => p.k);
  const rawIVs = sortedPts.map((p) => p.iv);

  // Local moving-average pre-smoothing to suppress bid-ask noise in 2nd derivative
  const ys = rawIVs.map((_, i) => {
    let sum = 0;
    let wSum = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(rawIVs.length - 1, i + 2); j++) {
      const w = i === j ? 3 : Math.abs(i - j) === 1 ? 2 : 1;
      sum += rawIVs[j] * w;
      wSum += w;
    }
    return sum / wSum;
  });

  const kMin = Math.max(spot * 0.55, xs[0]);
  const kMax = Math.min(spot * 1.55, xs[xs.length - 1]);
  const M = 100;
  const dK = (kMax - kMin) / (M - 1);
  if (dK <= 0) return empty;

  const gridK = Array.from({ length: M }, (_, i) => kMin + i * dK);
  const rawSplineIV = evalNaturalSpline(xs, ys, gridK).map((v) => Math.max(0.03, Math.min(2.2, v)));

  // Gaussian kernel smoothing over IV grid for smooth, positive convexity
  const bw = Math.max(dK * 3.5, spot * 0.02);
  const smoothedIV = gridK.map((kg) => {
    let num = 0;
    let den = 0;
    for (let i = 0; i < M; i++) {
      const u = (gridK[i] - kg) / bw;
      const w = Math.exp(-0.5 * u * u);
      num += w * rawSplineIV[i];
      den += w;
    }
    return Math.max(0.03, Math.min(2.2, num / den));
  });

  // Evaluate call prices on grid
  const callPrices = gridK.map((k, i) => blackScholesGreeks('call', spot, k, T, r, smoothedIV[i], q).price);
  const disc = Math.exp(r * T);

  // Finite second derivative
  const rawDensity = new Array<number>(M).fill(0);
  for (let i = 1; i < M - 1; i++) {
    const d2 = (callPrices[i + 1] - 2 * callPrices[i] + callPrices[i - 1]) / (dK * dK);
    rawDensity[i] = Math.max(0, disc * d2);
  }
  rawDensity[0] = rawDensity[1] * 0.5;
  rawDensity[M - 1] = rawDensity[M - 2] * 0.5;

  // Normalize density over visible grid for readable PDF comparison
  let area = 0;
  for (let i = 1; i < M; i++) area += 0.5 * (rawDensity[i - 1] + rawDensity[i]) * dK;
  const density = area > 1e-6 ? rawDensity.map((f) => f / area) : rawDensity;

  // Implied moments
  let impMean = 0;
  let impVar = 0;
  for (let i = 0; i < M; i++) {
    impMean += gridK[i] * density[i] * dK;
  }
  for (let i = 0; i < M; i++) {
    impVar += Math.pow(gridK[i] - impMean, 2) * density[i] * dK;
  }
  const impStd = Math.sqrt(Math.max(impVar, 1e-6));

  // Lognormal benchmark using ATM smoothed IV
  let atmIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < M; i++) {
    const d = Math.abs(gridK[i] - spot);
    if (d < bestD) {
      bestD = d;
      atmIdx = i;
    }
  }
  const atmSig = smoothedIV[atmIdx];
  const muLn = Math.log(spot) + (r - q - 0.5 * atmSig * atmSig) * T;
  const sigLn = atmSig * Math.sqrt(T);
  const lognormalBenchmark = gridK.map((k) => {
    const z = (Math.log(k) - muLn) / Math.max(sigLn, 1e-6);
    return normalPdf(z) / (k * Math.max(sigLn, 1e-6));
  });

  return {
    strikes: gridK,
    density,
    lognormalBenchmark,
    smoothedIV,
    impliedMean: impMean,
    impliedStd: impStd,
    band1Sigma: [Math.max(kMin, impMean - impStd), Math.min(kMax, impMean + impStd)],
    band2Sigma: [Math.max(kMin, impMean - 2 * impStd), Math.min(kMax, impMean + 2 * impStd)],
    integral: area,
  };
}
