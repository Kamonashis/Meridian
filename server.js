// server.ts
import http from "http";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

// src/server/yahooService.ts
import YahooFinance from "yahoo-finance2";

// src/lib/quant/stats.ts
var EPS = 1e-12;
function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}
function cleanNumbers(arr) {
  return arr.filter((v) => Number.isFinite(v));
}
function clampVariance(v) {
  return Number.isFinite(v) && v > EPS ? v : EPS;
}
function mean(arr) {
  const valid = cleanNumbers(arr);
  if (valid.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < valid.length; i++) sum += valid[i];
  return sum / valid.length;
}
function variance(arr, ddof = 1) {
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
function stdDev(arr, ddof = 1) {
  return Math.sqrt(variance(arr, ddof));
}
function quantile(sorted, p) {
  const n = sorted.length;
  if (n === 0) return 0;
  const clamped = Math.max(0, Math.min(1, p));
  const idx = clamped * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}
function normalPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}
function normalCdf(x) {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * absX);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}
function normalInvCdf(p) {
  if (p <= 0) return -8.5;
  if (p >= 1) return 8.5;
  const a = [
    -39.69683028665376,
    220.9460984245205,
    -275.9285104469687,
    138.357751867269,
    -30.66479806614716,
    2.506628277459239
  ];
  const b = [
    -54.47609879822406,
    161.5858368580409,
    -155.6989798598866,
    66.80131188771972,
    -13.28068155288572
  ];
  const c = [
    -0.007784894002430293,
    -0.3223964580411365,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783
  ];
  const d = [
    0.007784695709041462,
    0.3224671290700398,
    2.445134137142996,
    3.754408661907416
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q2 = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) / ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
  }
  if (p <= pHigh) {
    const q2 = p - 0.5;
    const r = q2 * q2;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q2 / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
function computeRollingBetaAlpha(assetReturns, benchReturns, window = 63, periodsPerYear = 252) {
  const n = Math.min(assetReturns.length, benchReturns.length);
  const beta = new Array(n).fill(null);
  const alphaAnnualized = new Array(n).fill(null);
  const rSquared = new Array(n).fill(null);
  for (let i = window - 1; i < n; i++) {
    const xs = [];
    const ys = [];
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
    const r2 = varY > EPS ? cov * cov / (varX * varY) : 0;
    beta[i] = bVal;
    alphaAnnualized[i] = aVal;
    rSquared[i] = Math.max(0, Math.min(1, r2));
  }
  return { beta, alphaAnnualized, rSquared };
}

// src/lib/quant/options.ts
function blackScholesGreeks(type, S, K, T, r, sigma, q = 0) {
  const s = Math.max(S, 1e-6);
  const k = Math.max(K, 1e-6);
  const t = Math.max(T, 1 / 3650);
  const vol = Math.max(sigma, 5e-3);
  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(s / k) + (r - q + 0.5 * vol * vol) * t) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const discQ = Math.exp(-q * t);
  const discR = Math.exp(-r * t);
  const nd1 = normalPdf(d1);
  const gamma = discQ * nd1 / (s * vol * sqrtT);
  const vega = s * discQ * nd1 * sqrtT;
  const vanna = -discQ * nd1 * (d2 / vol) * 0.01;
  const vomma = vega * (d1 * d2 / vol);
  const charmCore = discQ * nd1 * ((2 * (r - q) * t - d2 * vol * sqrtT) / (2 * t * vol * sqrtT));
  if (type === "call") {
    const Nd1 = normalCdf(d1);
    const Nd2 = normalCdf(d2);
    const price2 = s * discQ * Nd1 - k * discR * Nd2;
    const delta2 = discQ * Nd1;
    const theta2 = -(s * discQ * nd1 * vol) / (2 * sqrtT) - r * k * discR * Nd2 + q * s * discQ * Nd1;
    const rho2 = k * t * discR * Nd2;
    const charm2 = (q * discQ * Nd1 - charmCore) / 365;
    return { price: Math.max(0, price2), delta: delta2, gamma, vega, theta: theta2, rho: rho2, vanna, charm: charm2, vomma };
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
function solveImpliedVolatility(type, marketPrice, S, K, T, r, q = 0) {
  if (!Number.isFinite(marketPrice) || marketPrice <= 1e-3 || T <= 0 || S <= 0 || K <= 0) {
    return null;
  }
  const intrinsic = type === "call" ? Math.max(0, S * Math.exp(-q * T) - K * Math.exp(-r * T)) : Math.max(0, K * Math.exp(-r * T) - S * Math.exp(-q * T));
  if (marketPrice < intrinsic - 0.01) return null;
  let vol = 0.3;
  for (let i = 0; i < 50; i++) {
    const g = blackScholesGreeks(type, S, K, T, r, vol, q);
    const diff = g.price - marketPrice;
    if (Math.abs(diff) < 1e-10) return Math.max(5e-3, Math.min(5, vol));
    if (g.vega < 1e-12) break;
    const next = vol - diff / g.vega;
    if (next <= 5e-3 || next >= 5) break;
    vol = next;
  }
  let lo = 5e-3;
  let hi = 5;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    const price = blackScholesGreeks(type, S, K, T, r, mid, q).price;
    if (Math.abs(price - marketPrice) < 1e-11 || hi - lo < 1e-8) return mid;
    if (price < marketPrice) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function timeToExpiryYears(expirationIso, nowMs = Date.now()) {
  const expMs = Date.parse(expirationIso);
  if (!Number.isFinite(expMs)) return 30 / 365;
  const days = (expMs - nowMs) / (1e3 * 60 * 60 * 24);
  return Math.max(1 / 365, days / 365);
}
function computeGEXAndSkew(calls, puts, spot, T, r = 0.043, q = 0) {
  const strikeMap = /* @__PURE__ */ new Map();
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
  const rows = [];
  let totalCallOI = 0;
  let totalPutOI = 0;
  let totalNetGEX = 0;
  let callWall = null;
  let maxCallGEX = -Infinity;
  let putWall = null;
  let minPutGEX = Infinity;
  let atmDiff = Infinity;
  let atmIV = 0.25;
  const callDeltas = [];
  const putDeltas = [];
  for (const strike of strikes) {
    const entry = strikeMap.get(strike);
    const c = entry.call;
    const p = entry.put;
    const cIV = c && c.impliedVolatility > 0.01 && c.impliedVolatility < 4 ? c.impliedVolatility : 0;
    const pIV = p && p.impliedVolatility > 0.01 && p.impliedVolatility < 4 ? p.impliedVolatility : 0;
    const refIV = cIV || pIV || 0.25;
    const cg = blackScholesGreeks("call", spot, strike, T, r, cIV || refIV, q);
    const pg = blackScholesGreeks("put", spot, strike, T, r, pIV || refIV, q);
    const callOI = Math.max(0, c?.openInterest ?? 0);
    const putOI = Math.max(0, p?.openInterest ?? 0);
    totalCallOI += callOI;
    totalPutOI += putOI;
    const callGEX = callOI * cg.gamma * 100 * spot * spot * 0.01 / 1e6;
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
      cumNetGEX: 0
    });
  }
  let cum = 0;
  let zeroGammaFlip = null;
  for (let i = 0; i < rows.length; i++) {
    cum += rows[i].netGEX;
    rows[i].cumNetGEX = cum;
    if (i > 0 && zeroGammaFlip === null) {
      const prev = rows[i - 1].cumNetGEX;
      if (prev < 0 && cum >= 0 || prev > 0 && cum <= 0) {
        const w = Math.abs(prev) / Math.max(Math.abs(prev) + Math.abs(cum), 1e-9);
        zeroGammaFlip = rows[i - 1].strike + w * (rows[i].strike - rows[i - 1].strike);
      }
    }
  }
  const interpDelta = (pts, target) => {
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
    putCallOIRatio: totalCallOI > 0 ? totalPutOI / totalCallOI : 0
  };
}

// src/lib/quant/credit.ts
function normalizeYahooYieldSeries(raw) {
  const valid = raw.filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (valid.length === 0) return raw.map(() => null);
  const sorted = [...valid].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const divisor = median > 25 ? 1e3 : median > 0.35 ? 100 : 1;
  return raw.map(
    (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v / divisor : null
  );
}

// src/lib/quant/volatility.ts
var EPS2 = 1e-12;
var ANN = 252;
function closeToCloseVol(closes, window = 21, periodsPerYear = ANN) {
  const n = closes.length;
  const out = new Array(n).fill(null);
  const rets = [NaN];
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
function fitGarch11(returns, periodsPerYear = ANN) {
  const n = returns.length;
  const clean = returns.map((r) => isFiniteNum(r) ? r : 0);
  const valid = cleanNumbers(returns);
  if (valid.length < 25) {
    const fallbackVar = clampVariance(valid.length > 1 ? valid.reduce((a, b) => a + b * b, 0) / valid.length : 2e-4);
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
      converged: false
    };
  }
  const mu = mean(valid);
  const eps = clean.map((r) => r - mu);
  const sampleVar = clampVariance(valid.reduce((s, r) => s + (r - mu) * (r - mu), 0) / valid.length);
  const negLogLik = (params) => {
    const [alpha2, beta2, omegaRatio] = params;
    if (alpha2 < 1e-3 || beta2 < 0.01 || alpha2 + beta2 >= 0.998 || omegaRatio < 1e-4) {
      return 1e12;
    }
    const omega2 = omegaRatio * sampleVar;
    let h2 = sampleVar;
    let nll = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        h2 = omega2 + alpha2 * eps[i - 1] * eps[i - 1] + beta2 * h2;
      }
      if (!Number.isFinite(h2) || h2 <= EPS2) h2 = EPS2;
      nll += 0.5 * (Math.log(h2) + eps[i] * eps[i] / h2);
    }
    return Number.isFinite(nll) ? nll : 1e12;
  };
  let bestParams = [0.08, 0.88, 0.04];
  let bestNll = negLogLik(bestParams);
  const alphas = [0.03, 0.06, 0.1, 0.15, 0.22];
  const betas = [0.7, 0.8, 0.85, 0.9, 0.93];
  for (const a of alphas) {
    for (const b of betas) {
      if (a + b >= 0.995) continue;
      const omRatio2 = Math.max(5e-3, 1 - a - b);
      const val = negLogLik([a, b, omRatio2]);
      if (val < bestNll) {
        bestNll = val;
        bestParams = [a, b, omRatio2];
      }
    }
  }
  const simplex = [
    { p: [...bestParams], f: bestNll },
    { p: [Math.min(0.4, bestParams[0] + 0.03), bestParams[1], bestParams[2]], f: 0 },
    { p: [bestParams[0], Math.min(0.96, bestParams[1] + 0.03), bestParams[2]], f: 0 },
    { p: [bestParams[0], bestParams[1], bestParams[2] * 1.4], f: 0 }
  ];
  for (let i = 1; i < simplex.length; i++) simplex[i].f = negLogLik(simplex[i].p);
  for (let iter = 0; iter < 120; iter++) {
    simplex.sort((x, y) => x.f - y.f);
    if (Math.abs(simplex[3].f - simplex[0].f) < 1e-6) break;
    const centroid = [
      (simplex[0].p[0] + simplex[1].p[0] + simplex[2].p[0]) / 3,
      (simplex[0].p[1] + simplex[1].p[1] + simplex[2].p[1]) / 3,
      (simplex[0].p[2] + simplex[1].p[2] + simplex[2].p[2]) / 3
    ];
    const reflect = [
      centroid[0] + (centroid[0] - simplex[3].p[0]),
      centroid[1] + (centroid[1] - simplex[3].p[1]),
      centroid[2] + (centroid[2] - simplex[3].p[2])
    ];
    const fr = negLogLik(reflect);
    if (fr < simplex[2].f && fr >= simplex[0].f) {
      simplex[3] = { p: reflect, f: fr };
    } else if (fr < simplex[0].f) {
      const expand = [
        centroid[0] + 2 * (reflect[0] - centroid[0]),
        centroid[1] + 2 * (reflect[1] - centroid[1]),
        centroid[2] + 2 * (reflect[2] - centroid[2])
      ];
      const fe = negLogLik(expand);
      simplex[3] = fe < fr ? { p: expand, f: fe } : { p: reflect, f: fr };
    } else {
      const contract = [
        centroid[0] + 0.5 * (simplex[3].p[0] - centroid[0]),
        centroid[1] + 0.5 * (simplex[3].p[1] - centroid[1]),
        centroid[2] + 0.5 * (simplex[3].p[2] - centroid[2])
      ];
      const fc = negLogLik(contract);
      if (fc < simplex[3].f) {
        simplex[3] = { p: contract, f: fc };
      } else {
        for (let i = 1; i < 4; i++) {
          simplex[i].p = [
            simplex[0].p[0] + 0.5 * (simplex[i].p[0] - simplex[0].p[0]),
            simplex[0].p[1] + 0.5 * (simplex[i].p[1] - simplex[0].p[1]),
            simplex[0].p[2] + 0.5 * (simplex[i].p[2] - simplex[0].p[2])
          ];
          simplex[i].f = negLogLik(simplex[i].p);
        }
      }
    }
  }
  simplex.sort((x, y) => x.f - y.f);
  const [alpha, beta, omRatio] = simplex[0].p;
  const omega = Math.max(EPS2, omRatio * sampleVar);
  const persistence = Math.min(0.999, alpha + beta);
  const uncondVar = clampVariance(omega / Math.max(1 - persistence, 2e-3));
  const halfLife = persistence < 0.999 && persistence > 0 ? Math.log(0.5) / Math.log(persistence) : 999;
  const series = new Array(n).fill(null);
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
    converged: simplex[0].f < 1e10
  };
}
function classifyVolatilityRegimes(volSeries) {
  const validIdx = [];
  const logVols = [];
  for (let i = 0; i < volSeries.length; i++) {
    const v = volSeries[i];
    if (v !== null && Number.isFinite(v) && v > 1e-6) {
      validIdx.push(i);
      logVols.push(Math.log(v));
    }
  }
  const regimes = new Array(volSeries.length).fill(null);
  if (logVols.length < 20) {
    return {
      regimes,
      means: [0.15, 0.25, 0.4],
      stds: [0.05, 0.05, 0.1],
      weights: [0.33, 0.34, 0.33],
      thresholds: [0.2, 0.32],
      counts: [0, 0, 0]
    };
  }
  const sorted = [...logVols].sort((a, b) => a - b);
  let mu = [quantile(sorted, 0.2), quantile(sorted, 0.5), quantile(sorted, 0.85)];
  const globalStd = Math.max(
    Math.sqrt(clampVariance(logVols.reduce((s, x) => s + Math.pow(x - mean(logVols), 2), 0) / logVols.length)),
    0.05
  );
  let sig = [globalStd * 0.5, globalStd * 0.5, globalStd * 0.7];
  let w = [0.3, 0.45, 0.25];
  const m = logVols.length;
  const resp = Array.from({ length: m }, () => [0, 0, 0]);
  for (let iter = 0; iter < 25; iter++) {
    for (let i = 0; i < m; i++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) {
        const z = (logVols[i] - mu[k]) / Math.max(sig[k], 0.02);
        const p = w[k] * Math.exp(-0.5 * z * z) / Math.max(sig[k], 0.02);
        resp[i][k] = p;
        sum += p;
      }
      if (sum < EPS2) {
        resp[i] = [1 / 3, 1 / 3, 1 / 3];
      } else {
        resp[i][0] /= sum;
        resp[i][1] /= sum;
        resp[i][2] /= sum;
      }
    }
    for (let k = 0; k < 3; k++) {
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
  const order = [0, 1, 2].sort((a, b) => mu[a] - mu[b]);
  const counts = [0, 0, 0];
  for (let i = 0; i < m; i++) {
    let bestState = 0;
    let bestR = -1;
    for (let s = 0; s < 3; s++) {
      const k = order[s];
      if (resp[i][k] > bestR) {
        bestR = resp[i][k];
        bestState = s;
      }
    }
    regimes[validIdx[i]] = bestState;
    counts[bestState]++;
  }
  const sMu = [Math.exp(mu[order[0]]), Math.exp(mu[order[1]]), Math.exp(mu[order[2]])];
  const sSig = [sig[order[0]], sig[order[1]], sig[order[2]]];
  const sW = [w[order[0]], w[order[1]], w[order[2]]];
  return {
    regimes,
    means: sMu,
    stds: sSig,
    weights: sW,
    thresholds: [Math.sqrt(sMu[0] * sMu[1]), Math.sqrt(sMu[1] * sMu[2])],
    counts
  };
}

// src/lib/quant/evt.ts
var EPS3 = 1e-12;
function fitGPD(losses, thresholdQuantile = 0.95) {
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
      method: "PWM-MLE",
      exceedances: [],
      empiricalSurvival: [],
      fittedSurvival: []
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
      method: "PWM-MLE",
      exceedances,
      empiricalSurvival: exceedances.map((_, i) => 1 - (i + 0.5) / Math.max(1, k)),
      fittedSurvival: exceedances.map((y) => Math.exp(-y / mu))
    };
  }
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
  let betaInit = Math.max(1e-6, 2 * b0 * b1 / denom);
  const negLogLik = (xi2, beta2) => {
    if (beta2 <= 1e-7 || xi2 < -0.49 || xi2 > 1.2) return 1e12;
    let nll = 0;
    if (Math.abs(xi2) < 1e-5) {
      for (let i = 0; i < k; i++) {
        nll += Math.log(beta2) + exceedances[i] / beta2;
      }
      return nll;
    }
    for (let i = 0; i < k; i++) {
      const z = 1 + xi2 * exceedances[i] / beta2;
      if (z <= 1e-8) return 1e12;
      nll += Math.log(beta2) + (1 + 1 / xi2) * Math.log(z);
    }
    return Number.isFinite(nll) ? nll : 1e12;
  };
  const runNelderMead = (startXi, startBeta) => {
    const simplex = [
      { x: startXi, b: startBeta, f: negLogLik(startXi, startBeta) },
      { x: Math.min(0.95, startXi + 0.08), b: startBeta, f: 0 },
      { x: startXi, b: startBeta * 1.15, f: 0 }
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
    runNelderMead(0.15, expScale)
  ].sort((a, c) => a.f - c.f);
  const best = candidates[0];
  const xi = best.f < 1e10 ? best.x : 0;
  const beta = best.f < 1e10 ? best.b : expScale;
  const logLik = -negLogLik(xi, beta);
  const empiricalSurvival = exceedances.map((_, i) => 1 - (i + 0.5) / k);
  const fittedSurvival = exceedances.map((y) => {
    if (Math.abs(xi) < 1e-5) return Math.exp(-y / beta);
    const z = 1 + xi * y / beta;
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
    method: "PWM-MLE",
    exceedances,
    empiricalSurvival,
    fittedSurvival
  };
}
function computeEVTVaRES(gpd, confidence) {
  const { threshold: u, nTotal, nExceed, xi, beta } = gpd;
  if (nTotal < 10 || nExceed < 3) {
    return { varValue: u, esValue: u * 1.25 };
  }
  const p = 1 - confidence;
  const ratio = Math.max(1e-6, nTotal / nExceed * p);
  let varVal;
  if (Math.abs(xi) < 1e-5) {
    varVal = u - beta * Math.log(ratio);
  } else {
    varVal = u + beta / xi * (Math.pow(ratio, -xi) - 1);
  }
  varVal = Math.max(u * 0.5, varVal);
  const esVal = xi < 0.98 ? (varVal + beta - xi * u) / (1 - xi) : varVal * 1.5;
  return {
    varValue: Math.max(0, varVal),
    esValue: Math.max(varVal, esVal)
  };
}
function computeVaRComparison(returns, confidence = 0.99, gpdQuantile = 0.95) {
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
      breachRateHist: 0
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
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = (valid[i] - mu) / Math.max(sigma, EPS3);
    const d2 = d * d;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  const S = m3 / n;
  const K = m4 / n - 3;
  const zl = -z;
  const zCF = zl + (zl * zl - 1) * S / 6 + (zl * zl * zl - 3 * zl) * K / 24 - (2 * zl * zl * zl - 5 * zl) * S * S / 36;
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
    breachRateHist: breaches / n
  };
}

// src/lib/data/universes.ts
var NIFTY50_ENTRIES = [
  { symbol: "RELIANCE.NS", sector: "Energy" },
  { symbol: "HDFCBANK.NS", sector: "Financials" },
  { symbol: "BHARTIARTL.NS", sector: "Telecom" },
  { symbol: "TCS.NS", sector: "IT" },
  { symbol: "ICICIBANK.NS", sector: "Financials" },
  { symbol: "SBIN.NS", sector: "Financials" },
  { symbol: "INFY.NS", sector: "IT" },
  { symbol: "LT.NS", sector: "Industrials" },
  { symbol: "BAJFINANCE.NS", sector: "Financials" },
  { symbol: "ITC.NS", sector: "Staples" },
  { symbol: "HINDUNILVR.NS", sector: "Staples" },
  { symbol: "AXISBANK.NS", sector: "Financials" },
  { symbol: "KOTAKBANK.NS", sector: "Financials" },
  { symbol: "M&M.NS", sector: "Auto" },
  { symbol: "SUNPHARMA.NS", sector: "Healthcare" },
  { symbol: "MARUTI.NS", sector: "Auto" },
  { symbol: "NTPC.NS", sector: "Utilities" },
  { symbol: "TITAN.NS", sector: "Consumer" },
  { symbol: "ULTRACEMCO.NS", sector: "Materials" },
  { symbol: "HCLTECH.NS", sector: "IT" },
  { symbol: "ONGC.NS", sector: "Energy" },
  { symbol: "POWERGRID.NS", sector: "Utilities" },
  { symbol: "ADANIPORTS.NS", sector: "Industrials" },
  { symbol: "ADANIENT.NS", sector: "Industrials" },
  { symbol: "BAJAJFINSV.NS", sector: "Financials" },
  { symbol: "BEL.NS", sector: "Industrials" },
  { symbol: "TRENT.NS", sector: "Consumer" },
  { symbol: "JSWSTEEL.NS", sector: "Materials" },
  { symbol: "TATASTEEL.NS", sector: "Materials" },
  { symbol: "COALINDIA.NS", sector: "Energy" },
  { symbol: "ASIANPAINT.NS", sector: "Materials" },
  { symbol: "GRASIM.NS", sector: "Materials" },
  { symbol: "HINDALCO.NS", sector: "Materials" },
  { symbol: "TECHM.NS", sector: "IT" },
  { symbol: "NESTLEIND.NS", sector: "Staples" },
  { symbol: "BAJAJ-AUTO.NS", sector: "Auto" },
  { symbol: "EICHERMOT.NS", sector: "Auto" },
  { symbol: "SBILIFE.NS", sector: "Financials" },
  { symbol: "HDFCLIFE.NS", sector: "Financials" },
  { symbol: "SHRIRAMFIN.NS", sector: "Financials" },
  { symbol: "CIPLA.NS", sector: "Healthcare" },
  { symbol: "DRREDDY.NS", sector: "Healthcare" },
  { symbol: "APOLLOHOSP.NS", sector: "Healthcare" },
  { symbol: "MAXHEALTH.NS", sector: "Healthcare" },
  { symbol: "TATACONSUM.NS", sector: "Staples" },
  { symbol: "INDIGO.NS", sector: "Industrials" },
  { symbol: "ETERNAL.NS", sector: "Consumer" },
  { symbol: "JIOFIN.NS", sector: "Financials" },
  { symbol: "TMPV.NS", sector: "Auto" },
  { symbol: "BSE.NS", sector: "Financials" }
];
var NASDAQ100_ENTRIES = [
  { symbol: "NVDA", sector: "Semiconductors" },
  { symbol: "AAPL", sector: "Tech" },
  { symbol: "MSFT", sector: "Tech" },
  { symbol: "AMZN", sector: "Consumer" },
  { symbol: "META", sector: "Comm" },
  { symbol: "AVGO", sector: "Semiconductors" },
  { symbol: "GOOGL", sector: "Comm" },
  { symbol: "GOOG", sector: "Comm" },
  { symbol: "TSLA", sector: "Auto" },
  { symbol: "COST", sector: "Staples" },
  { symbol: "NFLX", sector: "Comm" },
  { symbol: "AMD", sector: "Semiconductors" },
  { symbol: "PLTR", sector: "Software" },
  { symbol: "ASML", sector: "Semiconductors" },
  { symbol: "TMUS", sector: "Comm" },
  { symbol: "CSCO", sector: "Tech" },
  { symbol: "LIN", sector: "Materials" },
  { symbol: "PEP", sector: "Staples" },
  { symbol: "ADBE", sector: "Software" },
  { symbol: "INTU", sector: "Software" },
  { symbol: "ISRG", sector: "Healthcare" },
  { symbol: "QCOM", sector: "Semiconductors" },
  { symbol: "TXN", sector: "Semiconductors" },
  { symbol: "AMGN", sector: "Healthcare" },
  { symbol: "HON", sector: "Industrials" },
  { symbol: "BKNG", sector: "Consumer" },
  { symbol: "PANW", sector: "Software" },
  { symbol: "CRWD", sector: "Software" },
  { symbol: "APP", sector: "Software" },
  { symbol: "MSTR", sector: "Software" },
  { symbol: "ARM", sector: "Semiconductors" },
  { symbol: "MU", sector: "Semiconductors" },
  { symbol: "LRCX", sector: "Semiconductors" },
  { symbol: "KLAC", sector: "Semiconductors" },
  { symbol: "SNPS", sector: "Software" },
  { symbol: "CDNS", sector: "Software" },
  { symbol: "ADI", sector: "Semiconductors" },
  { symbol: "GILD", sector: "Healthcare" },
  { symbol: "VRTX", sector: "Healthcare" },
  { symbol: "REGN", sector: "Healthcare" },
  { symbol: "MELI", sector: "Consumer" },
  { symbol: "PDD", sector: "Consumer" },
  { symbol: "ADP", sector: "Software" },
  { symbol: "PYPL", sector: "Financials" },
  { symbol: "MRVL", sector: "Semiconductors" },
  { symbol: "ORLY", sector: "Consumer" },
  { symbol: "CTAS", sector: "Industrials" },
  { symbol: "CSX", sector: "Industrials" },
  { symbol: "MAR", sector: "Consumer" },
  { symbol: "ABNB", sector: "Consumer" },
  { symbol: "FTNT", sector: "Software" },
  { symbol: "WDAY", sector: "Software" },
  { symbol: "TEAM", sector: "Software" },
  { symbol: "DDOG", sector: "Software" },
  { symbol: "ZS", sector: "Software" },
  { symbol: "SBUX", sector: "Consumer" },
  { symbol: "MDLZ", sector: "Staples" },
  { symbol: "MNST", sector: "Staples" },
  { symbol: "KDP", sector: "Staples" },
  { symbol: "PAYX", sector: "Software" },
  { symbol: "PCAR", sector: "Industrials" },
  { symbol: "ROST", sector: "Consumer" },
  { symbol: "FAST", sector: "Industrials" },
  { symbol: "CPRT", sector: "Industrials" },
  { symbol: "AEP", sector: "Utilities" },
  { symbol: "EXC", sector: "Utilities" },
  { symbol: "XEL", sector: "Utilities" },
  { symbol: "CEG", sector: "Utilities" },
  { symbol: "NXPI", sector: "Semiconductors" },
  { symbol: "ON", sector: "Semiconductors" },
  { symbol: "IDXX", sector: "Healthcare" },
  { symbol: "GEHC", sector: "Healthcare" },
  { symbol: "BKR", sector: "Energy" },
  { symbol: "FANG", sector: "Energy" },
  { symbol: "CHTR", sector: "Comm" },
  { symbol: "CMCSA", sector: "Comm" },
  { symbol: "EA", sector: "Comm" },
  { symbol: "TTWO", sector: "Comm" },
  { symbol: "CDW", sector: "Tech" },
  { symbol: "ROP", sector: "Software" },
  { symbol: "VRSK", sector: "Industrials" },
  { symbol: "AXON", sector: "Industrials" },
  { symbol: "DASH", sector: "Consumer" },
  { symbol: "TTD", sector: "Comm" },
  { symbol: "COIN", sector: "Financials" },
  { symbol: "NBIS", sector: "Tech" },
  { symbol: "ANT", sector: "Software" },
  { symbol: "GM", sector: "Auto" },
  { symbol: "HLT", sector: "Consumer" },
  { symbol: "KMB", sector: "Staples" },
  { symbol: "MDLN", sector: "Healthcare" }
];
var SP500_SECTORS_ENTRIES = [
  // 11 Select Sector SPDR ETFs
  { symbol: "XLK", sector: "Sector ETF" },
  { symbol: "XLF", sector: "Sector ETF" },
  { symbol: "XLV", sector: "Sector ETF" },
  { symbol: "XLE", sector: "Sector ETF" },
  { symbol: "XLI", sector: "Sector ETF" },
  { symbol: "XLY", sector: "Sector ETF" },
  { symbol: "XLP", sector: "Sector ETF" },
  { symbol: "XLU", sector: "Sector ETF" },
  { symbol: "XLRE", sector: "Sector ETF" },
  { symbol: "XLB", sector: "Sector ETF" },
  { symbol: "XLC", sector: "Sector ETF" },
  // 3 Leaders per Sector
  { symbol: "AAPL", sector: "Tech" },
  { symbol: "MSFT", sector: "Tech" },
  { symbol: "NVDA", sector: "Tech" },
  { symbol: "JPM", sector: "Financials" },
  { symbol: "BRK-B", sector: "Financials" },
  { symbol: "V", sector: "Financials" },
  { symbol: "LLY", sector: "Healthcare" },
  { symbol: "UNH", sector: "Healthcare" },
  { symbol: "JNJ", sector: "Healthcare" },
  { symbol: "XOM", sector: "Energy" },
  { symbol: "CVX", sector: "Energy" },
  { symbol: "COP", sector: "Energy" },
  { symbol: "GE", sector: "Industrials" },
  { symbol: "CAT", sector: "Industrials" },
  { symbol: "RTX", sector: "Industrials" },
  { symbol: "AMZN", sector: "Consumer Disc" },
  { symbol: "HD", sector: "Consumer Disc" },
  { symbol: "TSLA", sector: "Consumer Disc" },
  { symbol: "WMT", sector: "Staples" },
  { symbol: "PG", sector: "Staples" },
  { symbol: "COST", sector: "Staples" },
  { symbol: "NEE", sector: "Utilities" },
  { symbol: "SO", sector: "Utilities" },
  { symbol: "DUK", sector: "Utilities" },
  { symbol: "PLD", sector: "Real Estate" },
  { symbol: "AMT", sector: "Real Estate" },
  { symbol: "EQIX", sector: "Real Estate" },
  { symbol: "LIN", sector: "Materials" },
  { symbol: "SHW", sector: "Materials" },
  { symbol: "FCX", sector: "Materials" },
  { symbol: "META", sector: "Comm" },
  { symbol: "DIS", sector: "Comm" },
  { symbol: "VZ", sector: "Comm" }
];
var UNIVERSE_REGISTRY = {
  NIFTY50: {
    id: "NIFTY50",
    label: "NIFTY 50 (NSE)",
    shortLabel: "NIFTY 50",
    benchmark: "^NSEI",
    description: "50 NSE constituents (Sep 2026 reconstitution incl. BSE.NS, ETERNAL.NS, JIOFIN.NS, TMPV.NS).",
    entries: NIFTY50_ENTRIES
  },
  NASDAQ100: {
    id: "NASDAQ100",
    label: "NASDAQ 100 (NDX)",
    shortLabel: "NASDAQ 100",
    benchmark: "QQQ",
    description: "Liquid Nasdaq 100 basket updated for Dec 2026 reconstitution (incl. ANT, GM, HLT, KMB, MDLN).",
    entries: NASDAQ100_ENTRIES
  },
  SP500_SECTORS: {
    id: "SP500_SECTORS",
    label: "S&P 500 Sectors & Leaders",
    shortLabel: "S&P SECTORS",
    benchmark: "^GSPC",
    description: "All 11 Select Sector SPDR ETFs plus 3 liquid leaders per sector (44 tickers).",
    entries: SP500_SECTORS_ENTRIES
  }
};
function getSectorLookup(universeId) {
  const map = /* @__PURE__ */ new Map();
  const all = [
    ...NIFTY50_ENTRIES,
    ...NASDAQ100_ENTRIES,
    ...SP500_SECTORS_ENTRIES
  ];
  for (const e of all) {
    if (!map.has(e.symbol.toUpperCase())) {
      map.set(e.symbol.toUpperCase(), e.sector);
    }
  }
  if (universeId !== "CUSTOM") {
    for (const e of UNIVERSE_REGISTRY[universeId].entries) {
      map.set(e.symbol.toUpperCase(), e.sector);
    }
  }
  return map;
}

// src/lib/quant/signals.ts
function buildTickerSignalSnapshot(input) {
  const { symbol, shortName, dates, closes, provenance = "LIVE", options } = input;
  const n = Math.min(dates.length, closes.length);
  if (n < 25) return null;
  const cleanCloses = closes.slice(0, n);
  const cleanDates = dates.slice(0, n);
  const lastIdx = n - 1;
  const spot = input.spotOverride !== void 0 && input.spotOverride !== null && Number.isFinite(input.spotOverride) && input.spotOverride > 0 ? input.spotOverride : cleanCloses[lastIdx];
  const prevClose = input.prevCloseOverride !== void 0 && input.prevCloseOverride !== null && Number.isFinite(input.prevCloseOverride) && input.prevCloseOverride > 0 ? input.prevCloseOverride : cleanCloses[lastIdx - 1];
  const signalDate = cleanDates[lastIdx].slice(0, 10);
  const dailyReturn = prevClose > 0 && spot > 0 ? Math.log(spot / prevClose) : 0;
  const histReturns = [];
  for (let i = 1; i < n - 1; i++) {
    const a = cleanCloses[i - 1];
    const b = cleanCloses[i];
    if (a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) {
      histReturns.push(Math.log(b / a));
    }
  }
  const trailing250 = histReturns.slice(-250);
  const effectiveCloses = [...cleanCloses];
  effectiveCloses[lastIdx] = spot;
  if (prevClose > 0 && lastIdx >= 1) {
    effectiveCloses[lastIdx - 1] = prevClose;
  }
  const rv21Series = closeToCloseVol(effectiveCloses, 21);
  const rv63Series = closeToCloseVol(effectiveCloses, 63);
  const rv21 = rv21Series[lastIdx] ?? null;
  const rv63 = rv63Series[lastIdx] ?? null;
  const regimeRes = classifyVolatilityRegimes(rv21Series);
  const currentRegime = regimeRes.regimes[lastIdx] ?? null;
  const prevRegime = lastIdx >= 1 ? regimeRes.regimes[lastIdx - 1] ?? null : null;
  const regimeFlipped = currentRegime !== null && prevRegime !== null && currentRegime !== prevRegime;
  let histVar95 = null;
  let histVar99 = null;
  let histVar995 = null;
  let histEs99 = null;
  let var95 = null;
  let var99 = null;
  let var995 = null;
  let es99 = null;
  if (trailing250.length >= 20) {
    const v95 = computeVaRComparison(trailing250, 0.95, 0.9);
    const v99 = computeVaRComparison(trailing250, 0.99, 0.9);
    const v995 = computeVaRComparison(trailing250, 0.995, 0.9);
    histVar95 = Number.isFinite(v95.historicalVaR) ? v95.historicalVaR : null;
    histVar99 = Number.isFinite(v99.historicalVaR) ? v99.historicalVaR : null;
    histVar995 = Number.isFinite(v995.historicalVaR) ? v995.historicalVaR : null;
    histEs99 = Number.isFinite(v99.historicalES) ? v99.historicalES : null;
    var95 = Number.isFinite(v95.evtVaR) && v95.evtVaR > 0 ? v95.evtVaR : histVar95;
    var99 = Number.isFinite(v99.evtVaR) && v99.evtVaR > 0 ? v99.evtVaR : histVar99;
    var995 = Number.isFinite(v995.evtVaR) && v995.evtVaR > 0 ? v995.evtVaR : histVar995;
    es99 = Number.isFinite(v99.evtES) && v99.evtES > 0 ? v99.evtES : histEs99;
  }
  const loss = -dailyReturn;
  const breachedVar95 = var95 !== null && var95 > 0 && loss > var95;
  const breachedVar99 = var99 !== null && var99 > 0 && loss > var99;
  const breachedEs99 = es99 !== null && es99 > 0 && loss > es99;
  const lossToVar99Ratio = var99 !== null && var99 > 1e-8 ? loss / var99 : null;
  let optionsAvailable = false;
  let atmIv = null;
  let vrp = null;
  let zeroGammaFlip = null;
  let callWall = null;
  let putWall = null;
  let zeroGammaCross = "NONE";
  let zeroGammaDistPct = null;
  let callWallDistPct = null;
  let putWallDistPct = null;
  if (options && (options.calls.length > 0 || options.puts.length > 0) && options.expiration) {
    const optSpot = options.spot && options.spot > 0 ? options.spot : spot;
    const T = timeToExpiryYears(options.expiration);
    const gex = computeGEXAndSkew(
      options.calls,
      options.puts,
      optSpot,
      T,
      options.riskFreeRate,
      options.dividendYield
    );
    if (gex.atmIV > 0 || gex.zeroGammaFlip !== null || gex.callWall !== null || gex.putWall !== null) {
      optionsAvailable = true;
      atmIv = gex.atmIV > 0 && Number.isFinite(gex.atmIV) ? gex.atmIV : null;
      vrp = atmIv !== null && rv21 !== null ? (atmIv - rv21) * 100 : null;
      zeroGammaFlip = gex.zeroGammaFlip !== null && gex.zeroGammaFlip > 0 ? gex.zeroGammaFlip : null;
      callWall = gex.callWall !== null && gex.callWall > 0 ? gex.callWall : null;
      putWall = gex.putWall !== null && gex.putWall > 0 ? gex.putWall : null;
      if (zeroGammaFlip !== null) {
        if (prevClose >= zeroGammaFlip && spot < zeroGammaFlip) zeroGammaCross = "CROSSED_BELOW";
        else if (prevClose <= zeroGammaFlip && spot > zeroGammaFlip) zeroGammaCross = "CROSSED_ABOVE";
        zeroGammaDistPct = (spot - zeroGammaFlip) / zeroGammaFlip;
      }
      if (callWall !== null) callWallDistPct = (spot - callWall) / callWall;
      if (putWall !== null) putWallDistPct = (spot - putWall) / putWall;
    }
  }
  return {
    symbol: symbol.toUpperCase(),
    shortName,
    signalDate,
    spot,
    prevClose,
    dailyReturn,
    provenance,
    rv21,
    rv63,
    prevRegime,
    currentRegime,
    regimeFlipped,
    histVar95,
    histVar99,
    histVar995,
    histEs99,
    var95,
    var99,
    var995,
    es99,
    breachedVar95,
    breachedVar99,
    breachedEs99,
    lossToVar99Ratio,
    optionsAvailable,
    atmIv,
    vrp,
    zeroGammaFlip,
    callWall,
    putWall,
    zeroGammaCross,
    zeroGammaDistPct,
    callWallDistPct,
    putWallDistPct
  };
}

// src/lib/server/cache.ts
var LruCache = class {
  constructor(maxEntries = 200) {
    this.map = /* @__PURE__ */ new Map();
    this.inFlight = /* @__PURE__ */ new Map();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.coalesced = 0;
    this.routeStats = /* @__PURE__ */ new Map();
    this.maxEntries = Math.max(10, Math.floor(maxEntries));
  }
  routeOf(key) {
    const idx = key.indexOf(":");
    return idx > 0 ? key.slice(0, idx) : "misc";
  }
  bumpRoute(route, kind) {
    const cur = this.routeStats.get(route) ?? { hits: 0, misses: 0 };
    cur[kind] += 1;
    this.routeStats.set(route, cur);
  }
  get(key, now = Date.now()) {
    const entry = this.map.get(key);
    const route = this.routeOf(key);
    if (!entry) {
      return void 0;
    }
    if (now > entry.expiresAt) {
      this.map.delete(key);
      return void 0;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    this.bumpRoute(route, "hits");
    return entry.value;
  }
  set(key, value, ttlMs, now = Date.now()) {
    const route = this.routeOf(key);
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      for (const [k, v] of this.map) {
        if (now > v.expiresAt) {
          this.map.delete(k);
          if (this.map.size < this.maxEntries) break;
        }
      }
      while (this.map.size >= this.maxEntries) {
        const oldestKey = this.map.keys().next().value;
        if (oldestKey === void 0) break;
        this.map.delete(oldestKey);
        this.evictions += 1;
      }
    }
    this.map.set(key, {
      value,
      expiresAt: now + Math.max(1e3, ttlMs),
      createdAt: now,
      route
    });
  }
  /**
   * Returns cached data if fresh, joins an existing in-flight fetch if one exists
   * for the same key, or invokes `fetcher` once and caches the resolved value.
   */
  async getOrFetch(key, ttlMs, fetcher, options) {
    const cached = this.get(key);
    if (cached !== void 0) {
      const value2 = options?.onHit ? options.onHit(cached) : cached;
      return { value: value2, cacheStatus: "HIT" };
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      this.coalesced += 1;
      const resolved = await pending;
      const value2 = options?.onHit ? options.onHit(resolved) : resolved;
      return { value: value2, cacheStatus: "COALESCED" };
    }
    const route = this.routeOf(key);
    this.misses += 1;
    this.bumpRoute(route, "misses");
    const promise = (async () => {
      try {
        const fresh = await fetcher();
        if (!options?.shouldCache || options.shouldCache(fresh)) {
          this.set(key, fresh, ttlMs);
        }
        return fresh;
      } finally {
        this.inFlight.delete(key);
      }
    })();
    this.inFlight.set(key, promise);
    const value = await promise;
    return { value, cacheStatus: "MISS" };
  }
  clear() {
    this.map.clear();
    this.inFlight.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.coalesced = 0;
    this.routeStats.clear();
  }
  stats(now = Date.now()) {
    const entryCounts = /* @__PURE__ */ new Map();
    for (const [k, v] of this.map) {
      if (now > v.expiresAt) {
        this.map.delete(k);
        continue;
      }
      entryCounts.set(v.route, (entryCounts.get(v.route) ?? 0) + 1);
    }
    const byRoute = {};
    const allRoutes = /* @__PURE__ */ new Set([...this.routeStats.keys(), ...entryCounts.keys()]);
    for (const r of allRoutes) {
      const rs = this.routeStats.get(r) ?? { hits: 0, misses: 0 };
      byRoute[r] = {
        hits: rs.hits,
        misses: rs.misses,
        entries: entryCounts.get(r) ?? 0
      };
    }
    const total = this.hits + this.misses;
    return {
      entries: this.map.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      coalesced: this.coalesced,
      inFlight: this.inFlight.size,
      hitRate: total > 0 ? this.hits / total : 0,
      byRoute
    };
  }
};
var marketCache = new LruCache(200);

// src/server/yahooService.ts
var yf = new YahooFinance({
  suppressNotices: ["yahooSurvey", "ripHistorical"]
});
function getMarketCacheStats() {
  return marketCache.stats();
}
var SYMBOL_RE = /^[A-Z0-9.\-^=]{1,16}$/;
function sanitizeSymbol(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase();
  if (!SYMBOL_RE.test(cleaned)) return null;
  return cleaned;
}
var VALID_INTERVALS = /* @__PURE__ */ new Set(["1m", "5m", "15m", "1h", "1d", "1wk", "1mo"]);
var VALID_RANGES = /* @__PURE__ */ new Set(["1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "max"]);
function sanitizeInterval(raw) {
  const v = typeof raw === "string" ? raw.trim() : "1d";
  return VALID_INTERVALS.has(v) ? v : "1d";
}
function sanitizeRange(raw) {
  const v = typeof raw === "string" ? raw.trim() : "2y";
  return VALID_RANGES.has(v) ? v : "2y";
}
function rangeToStartDate(range, interval) {
  const now = /* @__PURE__ */ new Date();
  const d = new Date(now.getTime());
  if (interval === "1m") {
    d.setDate(d.getDate() - (range === "1d" ? 1 : 6));
    return d;
  }
  if (interval === "5m" || interval === "15m") {
    const days = range === "1d" ? 1 : range === "5d" ? 7 : 55;
    d.setDate(d.getDate() - days);
    return d;
  }
  if (interval === "1h") {
    const days = range === "1d" ? 2 : range === "5d" ? 7 : range === "1mo" ? 31 : range === "3mo" ? 92 : range === "6mo" ? 185 : 700;
    d.setDate(d.getDate() - days);
    return d;
  }
  switch (range) {
    case "1d":
      d.setDate(d.getDate() - 5);
      break;
    case "5d":
      d.setDate(d.getDate() - 10);
      break;
    case "1mo":
      d.setMonth(d.getMonth() - 1);
      break;
    case "3mo":
      d.setMonth(d.getMonth() - 3);
      break;
    case "6mo":
      d.setMonth(d.getMonth() - 6);
      break;
    case "1y":
      d.setFullYear(d.getFullYear() - 1);
      break;
    case "2y":
      d.setFullYear(d.getFullYear() - 2);
      break;
    case "5y":
      d.setFullYear(d.getFullYear() - 5);
      break;
    case "10y":
      d.setFullYear(d.getFullYear() - 10);
      break;
    case "max":
      d.setFullYear(d.getFullYear() - 25);
      break;
  }
  return d;
}
function effectiveInterval(interval, range) {
  if (interval === "1m" && !["1d", "5d"].includes(range)) return "15m";
  if ((interval === "5m" || interval === "15m") && !["1d", "5d", "1mo"].includes(range)) return "1h";
  if (interval === "1h" && ["5y", "10y", "max"].includes(range)) return "1d";
  return interval;
}
function formatBarTime(date, isIntraday) {
  const iso = date.toISOString();
  return isIntraday ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10);
}
async function fetchHistory(symbol, rawRange, rawInterval) {
  const interval = effectiveInterval(rawInterval, rawRange);
  const range = rawRange;
  const cacheKey = `history:${symbol}:${range}:${interval}`;
  const isIntraday = ["1m", "5m", "15m", "1h"].includes(interval);
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    isIntraday ? 6e4 : 3e5,
    async () => {
      const period1 = rangeToStartDate(range, interval);
      const chart = await yf.chart(symbol, {
        period1,
        interval,
        events: "div,split"
      });
      const rawQuotes = chart.quotes ?? [];
      const meta = chart.meta ?? {};
      const dividends = (chart.events?.dividends ?? []).map((d) => {
        const dt = d.date instanceof Date ? d.date : new Date(Number(d.date) * 1e3);
        return {
          date: dt.toISOString().slice(0, 10),
          timestamp: dt.getTime(),
          amount: Number(d.amount ?? 0)
        };
      }).filter((d) => Number.isFinite(d.amount) && d.amount > 0).sort((a, b) => a.timestamp - b.timestamp);
      const splits = (chart.events?.splits ?? []).map((s) => {
        const dt = s.date instanceof Date ? s.date : new Date(Number(s.date) * 1e3);
        const num = Number(s.numerator ?? 1);
        const den = Math.max(1, Number(s.denominator ?? 1));
        return {
          date: dt.toISOString().slice(0, 10),
          timestamp: dt.getTime(),
          numerator: num,
          denominator: den,
          ratio: num / den,
          label: s.splitRatio || `${num}:${den}`
        };
      }).filter((s) => Number.isFinite(s.ratio) && s.ratio > 0).sort((a, b) => a.timestamp - b.timestamp);
      const cleanQuotes = rawQuotes.filter(
        (q) => q && q.date instanceof Date && typeof q.close === "number" && Number.isFinite(q.close) && q.close > 0
      );
      const bars = [];
      let tri = 100;
      let prevAdjClose = null;
      let lastSplitRatio = 1;
      const splitByDate = splits.map((s) => ({ ts: s.timestamp, ratio: s.ratio }));
      for (let i = 0; i < cleanQuotes.length; i++) {
        const q = cleanQuotes[i];
        const ts = q.date.getTime();
        const close = Number(q.close);
        const open = typeof q.open === "number" && Number.isFinite(q.open) && q.open > 0 ? q.open : close;
        const high = typeof q.high === "number" && Number.isFinite(q.high) && q.high > 0 ? Math.max(q.high, open, close) : Math.max(open, close);
        const low = typeof q.low === "number" && Number.isFinite(q.low) && q.low > 0 ? Math.min(q.low, open, close) : Math.min(open, close);
        const adjClose = typeof q.adjclose === "number" && Number.isFinite(q.adjclose) && q.adjclose > 0 ? q.adjclose : close;
        const volume = typeof q.volume === "number" && Number.isFinite(q.volume) && q.volume >= 0 ? q.volume : 0;
        let futureSplitFactor = 1;
        for (const s of splitByDate) {
          if (s.ts > ts) futureSplitFactor *= s.ratio;
        }
        lastSplitRatio = futureSplitFactor;
        const nominalClose = close * lastSplitRatio;
        if (prevAdjClose !== null && prevAdjClose > 0) {
          tri *= adjClose / prevAdjClose;
        }
        prevAdjClose = adjClose;
        bars.push({
          time: formatBarTime(q.date, isIntraday),
          timestamp: ts,
          open,
          high,
          low,
          close: nominalClose,
          adjClose,
          splitAdjClose: close,
          totalReturnIndex: tri,
          volume,
          dollarVolume: volume * close
        });
      }
      const lastBar = bars[bars.length - 1];
      const prevBar = bars.length > 1 ? bars[bars.length - 2] : lastBar;
      const warnings = [];
      if (rawInterval !== interval) {
        warnings.push(`Interval adjusted from ${rawInterval} to ${interval} for ${range} window limits.`);
      }
      const response = {
        meta: {
          symbol: meta.symbol || symbol,
          currency: meta.currency || "USD",
          exchangeName: meta.exchangeName || "",
          instrumentType: meta.instrumentType || "EQUITY",
          shortName: meta.shortName || meta.symbol || symbol,
          longName: meta.longName || meta.shortName || symbol,
          regularMarketPrice: Number(meta.regularMarketPrice ?? lastBar?.splitAdjClose ?? 0),
          previousClose: Number(meta.chartPreviousClose ?? prevBar?.splitAdjClose ?? 0),
          regularMarketDayHigh: Number(meta.regularMarketDayHigh ?? lastBar?.high ?? 0),
          regularMarketDayLow: Number(meta.regularMarketDayLow ?? lastBar?.low ?? 0),
          regularMarketVolume: Number(meta.regularMarketVolume ?? lastBar?.volume ?? 0),
          fiftyTwoWeekHigh: Number(meta.fiftyTwoWeekHigh ?? 0),
          fiftyTwoWeekLow: Number(meta.fiftyTwoWeekLow ?? 0),
          timezone: meta.exchangeTimezoneName || "UTC",
          interval,
          range
        },
        bars,
        dividends,
        splits,
        provenance: "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return response;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
async function getRiskFreeRate() {
  const key = "macro:rf:tnx";
  const cached = marketCache.get(key);
  if (cached !== void 0) return cached;
  try {
    const ch = await yf.chart("^TNX", {
      period1: new Date(Date.now() - 10 * 864e5),
      interval: "1d"
    });
    const last = (ch.quotes ?? []).filter((q) => typeof q.close === "number" && q.close > 0).at(-1);
    const rate = last && last.close ? Math.max(5e-3, Math.min(0.15, last.close / 100)) : 0.043;
    marketCache.set(key, rate, 36e5);
    return rate;
  } catch {
    return 0.043;
  }
}
function normalizeContract(raw, expirationIso, spot, T, r, type) {
  const strike = Number(raw.strike ?? 0);
  const bid = Number.isFinite(Number(raw.bid)) ? Number(raw.bid) : 0;
  const ask = Number.isFinite(Number(raw.ask)) ? Number(raw.ask) : 0;
  const lastPrice = Number.isFinite(Number(raw.lastPrice)) ? Number(raw.lastPrice) : 0;
  const mid = bid > 0 && ask > 0 ? 0.5 * (bid + ask) : lastPrice;
  const volume = Number.isFinite(Number(raw.volume)) ? Number(raw.volume) : 0;
  const openInterest = Number.isFinite(Number(raw.openInterest)) ? Number(raw.openInterest) : 0;
  let iv = Number(raw.impliedVolatility ?? 0);
  let estimated = false;
  if (!Number.isFinite(iv) || iv <= 5e-3 || iv > 4.5) {
    const solved = solveImpliedVolatility(type, mid, spot, strike, T, r, 0);
    if (solved !== null) {
      iv = solved;
      estimated = true;
    } else {
      iv = 0;
    }
  }
  return {
    estimated,
    contract: {
      contractSymbol: String(raw.contractSymbol ?? ""),
      strike,
      expiration: expirationIso,
      lastPrice,
      bid,
      ask,
      mid,
      volume,
      openInterest,
      impliedVolatility: iv,
      inTheMoney: Boolean(raw.inTheMoney),
      ivEstimated: estimated
    }
  };
}
async function fetchOptions(symbol, requestedExp) {
  const cacheKey = `options:${symbol}:${requestedExp || "default"}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    18e4,
    async () => {
      const r = await getRiskFreeRate();
      let primary;
      try {
        const opts = requestedExp && /^\d{4}-\d{2}-\d{2}$/.test(requestedExp) ? { date: /* @__PURE__ */ new Date(`${requestedExp}T00:00:00Z`) } : {};
        primary = await yf.options(symbol, opts);
      } catch (err) {
        return {
          symbol,
          spot: 0,
          currency: "USD",
          expirationDates: [],
          selectedExpiration: "",
          calls: [],
          puts: [],
          riskFreeRate: r,
          dividendYield: 0,
          provenance: "LIVE",
          hasOptions: false,
          fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
          warnings: [err instanceof Error ? err.message : "Options chain unavailable for this symbol."]
        };
      }
      const expDates = (primary.expirationDates ?? []).map((d) => d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort();
      const spot = Number(primary.quote?.regularMarketPrice ?? 0);
      const currency = String(primary.quote?.currency ?? "USD");
      const divYieldRaw = Number(primary.quote?.dividendYield ?? 0);
      const dividendYield = Number.isFinite(divYieldRaw) ? Math.min(0.15, divYieldRaw / 100) : 0;
      if (expDates.length === 0 || !primary.options?.[0] || spot <= 0) {
        return {
          symbol,
          spot,
          currency,
          expirationDates: expDates,
          selectedExpiration: "",
          calls: [],
          puts: [],
          riskFreeRate: r,
          dividendYield,
          provenance: "LIVE",
          hasOptions: false,
          fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
      }
      const firstChain = primary.options[0];
      const selExp = requestedExp && expDates.includes(requestedExp) ? requestedExp : firstChain.expirationDate instanceof Date ? firstChain.expirationDate.toISOString().slice(0, 10) : expDates[0];
      const T = timeToExpiryYears(selExp);
      let anyEstimated = false;
      const calls = (firstChain.calls ?? []).map((c) => {
        const res = normalizeContract(c, selExp, spot, T, r, "call");
        if (res.estimated) anyEstimated = true;
        return res.contract;
      });
      const puts = (firstChain.puts ?? []).map((p) => {
        const res = normalizeContract(p, selExp, spot, T, r, "put");
        if (res.estimated) anyEstimated = true;
        return res.contract;
      });
      const chainsByExpiration = {
        [selExp]: { calls, puts }
      };
      const extraTargets = [];
      if (expDates.length > 1) {
        const indices = /* @__PURE__ */ new Set();
        const desired = Math.min(5, expDates.length - 1);
        for (let i = 1; i <= desired; i++) {
          const idx = Math.min(expDates.length - 1, Math.round(i * (expDates.length - 1) / (desired + 0.5)));
          indices.add(idx);
        }
        for (const idx of indices) {
          const e = expDates[idx];
          if (e !== selExp && !extraTargets.includes(e)) extraTargets.push(e);
        }
      }
      await Promise.allSettled(
        extraTargets.map(async (expIso) => {
          try {
            const sub = await yf.options(symbol, { date: /* @__PURE__ */ new Date(`${expIso}T00:00:00Z`) });
            const ch = sub.options?.[0];
            if (!ch) return;
            const subT = timeToExpiryYears(expIso);
            chainsByExpiration[expIso] = {
              calls: (ch.calls ?? []).map((c) => normalizeContract(c, expIso, spot, subT, r, "call").contract),
              puts: (ch.puts ?? []).map((p) => normalizeContract(p, expIso, spot, subT, r, "put").contract)
            };
          } catch {
          }
        })
      );
      const provenance = anyEstimated ? "ESTIMATED" : "LIVE";
      const result = {
        symbol,
        spot,
        currency,
        expirationDates: expDates,
        selectedExpiration: selExp,
        calls,
        puts,
        chainsByExpiration,
        riskFreeRate: r,
        dividendYield,
        provenance,
        hasOptions: calls.length > 0 || puts.length > 0,
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      return result;
    },
    {
      onHit: (cached) => ({ ...cached, provenance: "CACHED" }),
      shouldCache: (res) => res.hasOptions
    }
  );
  return value;
}
function addDaysIso(isoDate, days) {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 864e5).toISOString().slice(0, 10);
}
function toNum(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
async function fetchFundamentals(symbol) {
  const cacheKey = `fundamentals:${symbol}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    18e5,
    async () => {
      const warnings = [];
      let qs = {};
      try {
        qs = await yf.quoteSummary(symbol, {
          modules: [
            "price",
            "summaryDetail",
            "defaultKeyStatistics",
            "financialData",
            "assetProfile",
            "earningsHistory",
            "calendarEvents",
            "majorHoldersBreakdown"
          ]
        });
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : "Quote summary partially unavailable.");
      }
      const priceMod = qs.price ?? {};
      const detail = qs.summaryDetail ?? {};
      const stats = qs.defaultKeyStatistics ?? {};
      const fin = qs.financialData ?? {};
      const profile = qs.assetProfile ?? {};
      const holders = qs.majorHoldersBreakdown ?? {};
      const cal = qs.calendarEvents ?? {};
      const ehMod = qs.earningsHistory ?? {};
      let quarterly = [];
      let annual = [];
      try {
        const startQ = /* @__PURE__ */ new Date();
        startQ.setFullYear(startQ.getFullYear() - 5);
        const ftsQ = await yf.fundamentalsTimeSeries(symbol, {
          period1: startQ,
          type: "quarterly",
          module: "all"
        });
        quarterly = ftsQ.map((row) => {
          const dt = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date ?? "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return null;
          const ocf = toNum(row.cashFlowFromContinuingOperatingActivities) ?? toNum(row.operatingCashFlow);
          const capex = toNum(row.capitalExpenditure);
          const fcf = toNum(row.freeCashFlow) ?? (ocf !== null && capex !== null ? ocf + capex : null);
          const longDebt = toNum(row.longTermDebt) ?? 0;
          const curDebt = toNum(row.currentDebt) ?? 0;
          const totalDebt = toNum(row.totalDebt) ?? (longDebt + curDebt > 0 ? longDebt + curDebt : null);
          const ebitda = toNum(row.EBITDA) ?? toNum(row.normalizedEBITDA);
          const shares = toNum(row.ordinarySharesNumber) ?? toNum(row.dilutedAverageShares);
          const netInc = toNum(row.netIncomeCommonStockholders) ?? toNum(row.netIncome);
          const eps = toNum(row.dilutedEPS) ?? (netInc !== null && shares && shares > 0 ? netInc / shares : null);
          return {
            fiscalDate: dt,
            // Point-in-Time lag: 45 days post quarter-end when exact filing timestamp unavailable
            announcementDate: addDaysIso(dt, 45),
            pitLagDays: 45,
            pitEstimated: true,
            periodType: "quarterly",
            revenue: toNum(row.totalRevenue) ?? toNum(row.operatingRevenue),
            grossProfit: toNum(row.grossProfit),
            operatingIncome: toNum(row.operatingIncome) ?? toNum(row.EBIT),
            netIncome: netInc,
            ebitda,
            operatingCashFlow: ocf,
            capex,
            freeCashFlow: fcf,
            totalDebt,
            cashAndEquivalents: toNum(row.cashAndCashEquivalents) ?? toNum(row.cashEquivalents),
            stockholdersEquity: toNum(row.stockholdersEquity) ?? toNum(row.totalEquityGrossMinorityInterest),
            sharesOutstanding: shares,
            dilutedEPS: eps
          };
        }).filter((x) => x !== null).sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
        const startA = /* @__PURE__ */ new Date();
        startA.setFullYear(startA.getFullYear() - 6);
        const ftsA = await yf.fundamentalsTimeSeries(symbol, {
          period1: startA,
          type: "annual",
          module: "all"
        });
        annual = ftsA.map((row) => {
          const dt = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date ?? "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return null;
          const ocf = toNum(row.cashFlowFromContinuingOperatingActivities) ?? toNum(row.operatingCashFlow);
          const capex = toNum(row.capitalExpenditure);
          const fcf = toNum(row.freeCashFlow) ?? (ocf !== null && capex !== null ? ocf + capex : null);
          const totalDebt = toNum(row.totalDebt) ?? ((toNum(row.longTermDebt) ?? 0) + (toNum(row.currentDebt) ?? 0) || null);
          const shares = toNum(row.ordinarySharesNumber) ?? toNum(row.dilutedAverageShares);
          const netInc = toNum(row.netIncomeCommonStockholders) ?? toNum(row.netIncome);
          return {
            fiscalDate: dt,
            announcementDate: addDaysIso(dt, 60),
            pitLagDays: 60,
            pitEstimated: true,
            periodType: "annual",
            revenue: toNum(row.totalRevenue) ?? toNum(row.operatingRevenue),
            grossProfit: toNum(row.grossProfit),
            operatingIncome: toNum(row.operatingIncome) ?? toNum(row.EBIT),
            netIncome: netInc,
            ebitda: toNum(row.EBITDA) ?? toNum(row.normalizedEBITDA),
            operatingCashFlow: ocf,
            capex,
            freeCashFlow: fcf,
            totalDebt,
            cashAndEquivalents: toNum(row.cashAndCashEquivalents) ?? toNum(row.cashEquivalents),
            stockholdersEquity: toNum(row.stockholdersEquity) ?? toNum(row.totalEquityGrossMinorityInterest),
            sharesOutstanding: shares,
            dilutedEPS: toNum(row.dilutedEPS) ?? (netInc !== null && shares && shares > 0 ? netInc / shares : null)
          };
        }).filter((x) => x !== null).sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : "Fundamentals time series unavailable.");
      }
      const rawEh = Array.isArray(ehMod.history) ? ehMod.history : [];
      const earningsHistory = rawEh.map((h) => {
        const qDt = h.quarter instanceof Date ? h.quarter.toISOString().slice(0, 10) : String(h.quarter ?? "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(qDt)) return null;
        return {
          quarter: qDt,
          announcementDate: addDaysIso(qDt, 35),
          pitEstimated: true,
          pitLagDays: 35,
          epsActual: toNum(h.epsActual),
          epsEstimate: toNum(h.epsEstimate),
          epsDifference: toNum(h.epsDifference),
          surprisePercent: toNum(h.surprisePercent),
          period: String(h.period ?? "")
        };
      }).filter((x) => x !== null).sort((a, b) => a.quarter.localeCompare(b.quarter));
      const marketCap = toNum(priceMod.marketCap) ?? toNum(detail.marketCap);
      const fcfTotal = toNum(fin.freeCashflow);
      const fcfYield = marketCap && marketCap > 0 && fcfTotal !== null ? fcfTotal / marketCap : null;
      const calEarn = cal.earnings ?? {};
      const calDates = Array.isArray(calEarn.earningsDate) ? calEarn.earningsDate : [];
      const nextEarnRaw = calDates[0];
      const nextEarningsDate = nextEarnRaw instanceof Date ? nextEarnRaw.toISOString().slice(0, 10) : typeof nextEarnRaw === "string" ? nextEarnRaw.slice(0, 10) : null;
      const result = {
        symbol,
        shortName: String(priceMod.shortName ?? symbol),
        currency: String(priceMod.currency ?? "USD"),
        sector: typeof profile.sector === "string" ? profile.sector : null,
        industry: typeof profile.industry === "string" ? profile.industry : null,
        summary: {
          marketCap,
          enterpriseValue: toNum(stats.enterpriseValue),
          trailingPE: toNum(detail.trailingPE),
          forwardPE: toNum(detail.forwardPE) ?? toNum(stats.forwardPE),
          priceToSales: toNum(detail.priceToSalesTrailing12Months),
          priceToBook: toNum(stats.priceToBook),
          evToEbitda: toNum(stats.enterpriseToEbitda),
          evToRevenue: toNum(stats.enterpriseToRevenue),
          dividendYield: toNum(detail.dividendYield),
          payoutRatio: toNum(detail.payoutRatio),
          beta: toNum(detail.beta) ?? toNum(stats.beta),
          profitMargin: toNum(fin.profitMargins) ?? toNum(stats.profitMargins),
          operatingMargin: toNum(fin.operatingMargins),
          returnOnEquity: toNum(fin.returnOnEquity),
          returnOnAssets: toNum(fin.returnOnAssets),
          debtToEquity: toNum(fin.debtToEquity),
          currentRatio: toNum(fin.currentRatio),
          freeCashFlowYield: fcfYield,
          shortPercentOfFloat: toNum(stats.shortPercentOfFloat),
          shortRatio: toNum(stats.shortRatio),
          sharesShort: toNum(stats.sharesShort),
          insidersPercentHeld: toNum(holders.insidersPercentHeld),
          institutionsPercentHeld: toNum(holders.institutionsPercentHeld),
          institutionsCount: toNum(holders.institutionsCount),
          nextEarningsDate
        },
        quarterly,
        annual,
        earningsHistory,
        provenance: "LIVE",
        pitLagApplied: true,
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
async function fetchMulti(primary, peers, range) {
  const uniqueSymbols = Array.from(/* @__PURE__ */ new Set([primary, ...peers])).slice(0, 15);
  const cacheKey = `multi:${uniqueSymbols.join(",")}:${range}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    3e5,
    async () => {
      const period1 = rangeToStartDate(range, "1d");
      const warnings = [];
      const fetched = /* @__PURE__ */ new Map();
      await Promise.all(
        uniqueSymbols.map(async (sym) => {
          try {
            const ch = await yf.chart(sym, { period1, interval: "1d" });
            const map = /* @__PURE__ */ new Map();
            let lastPrice = null;
            for (const q of ch.quotes ?? []) {
              if (!q?.date) continue;
              const val = typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
              if (typeof val === "number" && Number.isFinite(val) && val > 0) {
                const dt = q.date.toISOString().slice(0, 10);
                map.set(dt, val);
                lastPrice = val;
              }
            }
            if (map.size > 0) {
              fetched.set(sym, {
                shortName: ch.meta?.shortName || sym,
                currency: ch.meta?.currency || "USD",
                map,
                lastPrice
              });
            } else {
              warnings.push(`No price series returned for ${sym}.`);
            }
          } catch {
            warnings.push(`Failed to fetch ${sym}.`);
          }
        })
      );
      const primaryData = fetched.get(primary);
      const dateSet = /* @__PURE__ */ new Set();
      if (primaryData) {
        for (const d of primaryData.map.keys()) dateSet.add(d);
      } else {
        for (const v of fetched.values()) for (const d of v.map.keys()) dateSet.add(d);
      }
      const alignedDates = Array.from(dateSet).sort();
      const series = {};
      for (const sym of uniqueSymbols) {
        const item = fetched.get(sym);
        if (!item) continue;
        const closes = [];
        let lastKnown = null;
        for (const dt of alignedDates) {
          const val = item.map.get(dt);
          if (val !== void 0) {
            lastKnown = val;
            closes.push(val);
          } else {
            closes.push(lastKnown);
          }
        }
        const logReturns = [null];
        for (let i = 1; i < closes.length; i++) {
          const p0 = closes[i - 1];
          const p1 = closes[i];
          if (p0 !== null && p1 !== null && p0 > 0 && p1 > 0) {
            logReturns.push(Math.log(p1 / p0));
          } else {
            logReturns.push(null);
          }
        }
        series[sym] = {
          symbol: sym,
          shortName: item.shortName,
          currency: item.currency,
          closes,
          logReturns,
          lastPrice: item.lastPrice
        };
      }
      const result = {
        primary,
        symbols: uniqueSymbols.filter((s) => Boolean(series[s])),
        alignedDates,
        series,
        provenance: "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
var ALLOWED_SEARCH_TYPES = /* @__PURE__ */ new Set(["EQUITY", "ETF", "INDEX"]);
async function searchTickers(query) {
  const clean = query.trim().slice(0, 32);
  if (clean.length < 2) return [];
  const cacheKey = `search:${clean.toUpperCase()}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    6e5,
    async () => {
      try {
        const res = await yf.search(clean, { quotesCount: 16, newsCount: 0 });
        const rawQuotes = (res.quotes ?? []).filter((q) => "symbol" in q && typeof q.symbol === "string").map((q) => {
          const rec = q;
          return {
            symbol: String(rec.symbol ?? ""),
            shortName: String(rec.shortname ?? rec.longname ?? rec.symbol ?? ""),
            exchange: String(rec.exchDisp ?? rec.exchange ?? ""),
            quoteType: String(rec.quoteType ?? "EQUITY").toUpperCase()
          };
        });
        const preferred = rawQuotes.filter((q) => ALLOWED_SEARCH_TYPES.has(q.quoteType));
        return (preferred.length > 0 ? preferred : rawQuotes).slice(0, 8);
      } catch {
        return [];
      }
    },
    { shouldCache: (arr) => arr.length > 0 }
  );
  return value;
}
var FACTOR_PROXY_SYMBOLS = ["SPY", "IWM", "IWB", "IVE", "IVW", "MTUM", "QUAL", "USMV"];
async function fetchFactors(primary, peers, range) {
  const cleanPeers = Array.from(/* @__PURE__ */ new Set([primary, ...peers.filter((p) => p !== primary)])).slice(0, 7);
  const cacheKey = `factors:${primary}:${cleanPeers.join(",")}:${range}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    9e5,
    async () => {
      const allSeriesSymbols = Array.from(/* @__PURE__ */ new Set([...FACTOR_PROXY_SYMBOLS, "^IRX", ...cleanPeers]));
      const period1 = rangeToStartDate(range, "1d");
      const warnings = [];
      const priceMaps = /* @__PURE__ */ new Map();
      await Promise.all(
        allSeriesSymbols.map(async (sym) => {
          try {
            const ch = await yf.chart(sym, { period1, interval: "1d" });
            const map = /* @__PURE__ */ new Map();
            let lastPrice = null;
            let maxHigh = null;
            for (const q of ch.quotes ?? []) {
              if (!q?.date) continue;
              const val = sym === "^IRX" ? q.close : typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
              if (typeof val === "number" && Number.isFinite(val) && val > 0) {
                const dt = q.date.toISOString().slice(0, 10);
                map.set(dt, val);
                lastPrice = val;
                if (sym !== "^IRX" && (maxHigh === null || val > maxHigh)) maxHigh = val;
              }
            }
            const meta52 = toNum(ch.meta?.fiftyTwoWeekHigh);
            if (map.size > 0) {
              priceMaps.set(sym, {
                shortName: ch.meta?.shortName || sym,
                map,
                lastPrice,
                fiftyTwoWeekHigh: meta52 && meta52 > 0 ? meta52 : maxHigh
              });
            } else {
              warnings.push(`No factor/price series returned for ${sym}.`);
            }
          } catch {
            warnings.push(`Failed to fetch daily series for ${sym}.`);
          }
        })
      );
      const primaryData = priceMaps.get(primary) ?? priceMaps.get("SPY");
      const dateSet = /* @__PURE__ */ new Set();
      if (primaryData) {
        for (const d of primaryData.map.keys()) dateSet.add(d);
      } else {
        for (const v of priceMaps.values()) for (const d of v.map.keys()) dateSet.add(d);
      }
      const alignedDates = Array.from(dateSet).sort();
      const alignCloses = (sym) => {
        const entry = priceMaps.get(sym);
        if (!entry) return alignedDates.map(() => null);
        let lastKnown = null;
        return alignedDates.map((dt) => {
          const val = entry.map.get(dt);
          if (val !== void 0) {
            lastKnown = val;
            return val;
          }
          return lastKnown;
        });
      };
      const toLogReturns = (closes) => {
        const out = [null];
        for (let i = 1; i < closes.length; i++) {
          const p0 = closes[i - 1];
          const p1 = closes[i];
          if (p0 !== null && p1 !== null && p0 > 0 && p1 > 0) {
            out.push(Math.log(p1 / p0));
          } else {
            out.push(null);
          }
        }
        return out;
      };
      const closesMap = {};
      for (const sym of [...FACTOR_PROXY_SYMBOLS, ...cleanPeers]) {
        closesMap[sym] = alignCloses(sym);
      }
      const irxPctSeries = alignCloses("^IRX");
      const fundMeta = /* @__PURE__ */ new Map();
      await Promise.allSettled(
        cleanPeers.map(async (sym) => {
          try {
            const qs = await yf.quoteSummary(sym, {
              modules: ["price", "summaryDetail", "financialData", "earningsHistory"]
            });
            const priceMod = qs.price ?? {};
            const detail = qs.summaryDetail ?? {};
            const fin = qs.financialData ?? {};
            const ehMod = qs.earningsHistory ?? {};
            const marketCap = toNum(priceMod.marketCap) ?? toNum(detail.marketCap);
            const fcfTotal = toNum(fin.freeCashflow);
            const fcfYield = marketCap && marketCap > 0 && fcfTotal !== null ? fcfTotal / marketCap : null;
            const ehArr = Array.isArray(ehMod.history) ? ehMod.history : [];
            let latestSurprisePct = null;
            for (let i = ehArr.length - 1; i >= 0; i--) {
              const sp = toNum(ehArr[i]?.surprisePercent);
              if (sp !== null) {
                latestSurprisePct = sp;
                break;
              }
            }
            fundMeta.set(sym, {
              shortName: typeof priceMod.shortName === "string" ? priceMod.shortName : void 0,
              roe: toNum(fin.returnOnEquity),
              fcfYield,
              fiftyTwoWeekHigh: toNum(detail.fiftyTwoWeekHigh),
              latestSurprisePct
            });
          } catch {
          }
        })
      );
      const peerSnapshots = cleanPeers.map((sym) => {
        const pm = priceMaps.get(sym);
        const fm = fundMeta.get(sym);
        const closes = closesMap[sym] ?? alignedDates.map(() => null);
        return {
          symbol: sym,
          shortName: fm?.shortName || pm?.shortName || sym,
          lastPrice: pm?.lastPrice ?? null,
          fiftyTwoWeekHigh: fm?.fiftyTwoWeekHigh ?? pm?.fiftyTwoWeekHigh ?? null,
          roe: fm?.roe ?? null,
          fcfYield: fm?.fcfYield ?? null,
          latestSurprisePct: fm?.latestSurprisePct ?? null,
          closes,
          logReturns: toLogReturns(closes)
        };
      });
      const result = {
        primary,
        peers: cleanPeers.filter((p) => p !== primary),
        factorSymbols: [...FACTOR_PROXY_SYMBOLS],
        alignedDates,
        closesMap,
        irxPctSeries,
        peerSnapshots,
        provenance: "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function shiftIsoDate(isoDate, daysDelta) {
  const base = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(base + daysDelta * 864e5);
}
async function fetchStressData(rawSymbols, crisisWindow, rawLookbackYears = 5) {
  const cleanSymbols = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
  ).slice(0, 12);
  if (cleanSymbols.length === 0) {
    cleanSymbols.push("AAPL", "QQQ", "SPY");
  }
  const lookbackYears = Math.max(1, Math.min(10, Math.round(rawLookbackYears)));
  const hasIndianTicker = cleanSymbols.some(
    (s) => s.endsWith(".NS") || s.endsWith(".BO") || s === "^NSEI" || s === "^BSESN"
  );
  const macroSymbols = ["^GSPC", "^VIX", "^TNX", "^IRX", "DX-Y.NYB"];
  if (hasIndianTicker && !macroSymbols.includes("^NSEI")) macroSymbols.push("^NSEI");
  const validCrisis = crisisWindow && ISO_DATE_RE.test(crisisWindow.start) && ISO_DATE_RE.test(crisisWindow.end) && crisisWindow.start < crisisWindow.end ? { start: crisisWindow.start, end: crisisWindow.end } : null;
  const sortedKeySyms = [...cleanSymbols].sort().join(",");
  const crisisKey = validCrisis ? `${validCrisis.start}_${validCrisis.end}` : "none";
  const cacheKey = `stress:${sortedKeySyms}:${lookbackYears}y:${crisisKey}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    9e5,
    async () => {
      const warnings = [];
      const rf = await getRiskFreeRate();
      const allLookbackSyms = Array.from(/* @__PURE__ */ new Set([...cleanSymbols, ...macroSymbols]));
      const period1 = /* @__PURE__ */ new Date();
      period1.setFullYear(period1.getFullYear() - lookbackYears);
      const lookbackMaps = /* @__PURE__ */ new Map();
      const spots = {};
      const dividendYields = {};
      await Promise.all(
        allLookbackSyms.map(async (sym) => {
          try {
            const ch = await yf.chart(sym, { period1, interval: "1d" });
            const map = /* @__PURE__ */ new Map();
            let lastVal = 0;
            const isYield = sym === "^TNX" || sym === "^IRX";
            for (const q of ch.quotes ?? []) {
              if (!q?.date) continue;
              const val = isYield ? q.close : typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
              if (typeof val === "number" && Number.isFinite(val) && val > 0) {
                const dt = q.date.toISOString().slice(0, 10);
                map.set(dt, val);
                lastVal = val;
              }
            }
            if (map.size > 0) {
              lookbackMaps.set(sym, map);
              const metaSpot = toNum(ch.meta?.regularMarketPrice);
              spots[sym] = metaSpot && metaSpot > 0 ? metaSpot : lastVal;
            } else {
              warnings.push(`No lookback bars returned for ${sym}.`);
            }
          } catch {
            warnings.push(`Lookback fetch failed for ${sym}.`);
          }
        })
      );
      const spxMap = lookbackMaps.get("^GSPC");
      const dateSet = /* @__PURE__ */ new Set();
      if (spxMap && spxMap.size > 20) {
        for (const d of spxMap.keys()) dateSet.add(d);
      } else {
        for (const m of lookbackMaps.values()) for (const d of m.keys()) dateSet.add(d);
      }
      const lookbackDates = Array.from(dateSet).sort();
      const lookbackReturnDates = lookbackDates.slice(1);
      const lookbackReturns = {};
      for (const sym of allLookbackSyms) {
        const m = lookbackMaps.get(sym);
        if (!m) continue;
        let lastKnown = null;
        const closes = lookbackDates.map((d) => {
          const hit = m.get(d);
          if (hit !== void 0 && hit > 0) lastKnown = hit;
          return lastKnown;
        });
        const rets = [];
        for (let i = 1; i < closes.length; i++) {
          const p0 = closes[i - 1];
          const p1 = closes[i];
          if (p0 !== null && p1 !== null && p0 > 0 && p1 > 0) {
            rets.push(Math.log(p1 / p0));
          } else {
            rets.push(0);
          }
        }
        lookbackReturns[sym] = rets;
      }
      const atmIVs = {};
      await Promise.allSettled(
        cleanSymbols.map(async (sym) => {
          if (sym.startsWith("^") || sym.includes("=")) {
            atmIVs[sym] = sym === "^VIX" ? 0.65 : 0.16;
            dividendYields[sym] = 0;
            return;
          }
          try {
            const opt = await yf.options(sym, {});
            const quoteDiv = toNum(opt.quote?.dividendYield);
            dividendYields[sym] = quoteDiv !== null ? Math.max(0, Math.min(0.15, quoteDiv / 100)) : 0;
            const spot = toNum(opt.quote?.regularMarketPrice) ?? spots[sym] ?? 0;
            if (spot > 0 && !spots[sym]) spots[sym] = spot;
            const exps = (opt.expirationDates ?? []).map((d) => d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)).filter((s) => ISO_DATE_RE.test(s)).sort();
            const nowMs = Date.now();
            const idealExp = exps.find((e) => {
              const dte = (Date.parse(`${e}T00:00:00Z`) - nowMs) / 864e5;
              return dte >= 21 && dte <= 60;
            }) ?? exps.find((e) => (Date.parse(`${e}T00:00:00Z`) - nowMs) / 864e5 >= 7) ?? exps[0];
            let chain = opt.options?.[0];
            const firstIso = chain?.expirationDate instanceof Date ? chain.expirationDate.toISOString().slice(0, 10) : "";
            if (idealExp && idealExp !== firstIso) {
              const sub = await yf.options(sym, { date: /* @__PURE__ */ new Date(`${idealExp}T00:00:00Z`) });
              if (sub.options?.[0]) chain = sub.options[0];
            }
            const calls = chain?.calls ?? [];
            if (calls.length > 0 && spot > 0) {
              let bestIv = 0;
              let bestDist = Infinity;
              for (const c of calls) {
                const k = Number(c.strike ?? 0);
                const iv = Number(c.impliedVolatility ?? 0);
                if (k > 0 && Number.isFinite(iv) && iv > 0.02 && iv < 3.5) {
                  const dist = Math.abs(k - spot);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestIv = iv;
                  }
                }
              }
              if (bestIv > 0) atmIVs[sym] = bestIv;
            }
          } catch {
          }
          if (!atmIVs[sym]) {
            const rets = lookbackReturns[sym] ?? [];
            const tail = rets.slice(-63).filter((r) => r !== 0);
            if (tail.length >= 15) {
              const mean2 = tail.reduce((a, b) => a + b, 0) / tail.length;
              const v = tail.reduce((a, b) => a + (b - mean2) ** 2, 0) / Math.max(1, tail.length - 1);
              atmIVs[sym] = Math.max(0.08, Math.min(1.5, Math.sqrt(v * 252) * 1.1));
            } else {
              atmIVs[sym] = 0.25;
            }
          }
          if (dividendYields[sym] === void 0) dividendYields[sym] = 0;
        })
      );
      let crisisDates = [];
      const crisisCloses = {};
      const crisisReturns = {};
      let crisisVix = [];
      let crisisTnx = [];
      const missingCrisisSymbols = [];
      if (validCrisis) {
        const crisisPeriod1 = shiftIsoDate(validCrisis.start, -7);
        const crisisPeriod2 = shiftIsoDate(validCrisis.end, 3);
        const crisisSyms = Array.from(/* @__PURE__ */ new Set([...cleanSymbols, "^GSPC", "^VIX", "^TNX"]));
        const crisisMaps = /* @__PURE__ */ new Map();
        await Promise.all(
          crisisSyms.map(async (sym) => {
            try {
              const ch = await yf.chart(sym, {
                period1: crisisPeriod1,
                period2: crisisPeriod2,
                interval: "1d"
              });
              const m = /* @__PURE__ */ new Map();
              const isYieldOrVol = sym === "^VIX" || sym === "^TNX";
              for (const q of ch.quotes ?? []) {
                if (!q?.date) continue;
                const val = isYieldOrVol ? q.close : typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
                if (typeof val === "number" && Number.isFinite(val) && val > 0) {
                  const dt = q.date.toISOString().slice(0, 10);
                  if (dt >= validCrisis.start && dt <= validCrisis.end) {
                    m.set(dt, val);
                  }
                }
              }
              if (m.size > 0) crisisMaps.set(sym, m);
            } catch {
            }
          })
        );
        const cAnchor = crisisMaps.get("^GSPC");
        const cDateSet = /* @__PURE__ */ new Set();
        if (cAnchor && cAnchor.size >= 5) {
          for (const d of cAnchor.keys()) cDateSet.add(d);
        } else {
          for (const m of crisisMaps.values()) for (const d of m.keys()) cDateSet.add(d);
        }
        crisisDates = Array.from(cDateSet).sort();
        const buildAligned = (sym) => {
          const m = crisisMaps.get(sym);
          if (!m) return crisisDates.map(() => null);
          let lastKnown = null;
          return crisisDates.map((d) => {
            const v = m.get(d);
            if (v !== void 0 && v > 0) lastKnown = v;
            return lastKnown;
          });
        };
        const toNullableLogReturns = (series) => {
          const out = [null];
          for (let i = 1; i < series.length; i++) {
            const p0 = series[i - 1];
            const p1 = series[i];
            out.push(p0 !== null && p1 !== null && p0 > 0 && p1 > 0 ? Math.log(p1 / p0) : null);
          }
          return out;
        };
        for (const sym of Array.from(/* @__PURE__ */ new Set([...cleanSymbols, "^GSPC"]))) {
          const m = crisisMaps.get(sym);
          const validBarsInWindow = m ? m.size : 0;
          const aligned = buildAligned(sym);
          crisisCloses[sym] = aligned;
          crisisReturns[sym] = toNullableLogReturns(aligned);
          const minNeeded = Math.max(5, Math.floor(crisisDates.length * 0.5));
          if (sym !== "^GSPC" && validBarsInWindow < minNeeded) {
            missingCrisisSymbols.push(sym);
          }
        }
        crisisVix = buildAligned("^VIX");
        crisisTnx = buildAligned("^TNX");
      }
      const result = {
        symbols: cleanSymbols,
        macroSymbols,
        spots,
        atmIVs,
        dividendYields,
        riskFreeRate: rf,
        lookbackDates,
        lookbackReturns,
        lookbackReturnDates,
        crisisWindow: validCrisis,
        crisisDates,
        crisisCloses,
        crisisReturns,
        crisisVix,
        crisisTnx,
        missingCrisisSymbols,
        provenance: "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
async function fetchLiveQuotesBatch(rawSymbols) {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
  ).slice(0, 20);
  if (clean.length === 0) return [];
  const nowMs = Date.now();
  const res = await yf.quote(clean.length === 1 ? clean[0] : clean);
  const quotes = Array.isArray(res) ? res : res ? [res] : [];
  const ticks = [];
  for (const q of quotes) {
    if (!q || typeof q !== "object") continue;
    const rec = q;
    const sym = sanitizeSymbol(rec.symbol);
    const price = toNum(rec.regularMarketPrice);
    if (!sym || price === null || price <= 0) continue;
    const prevClose = toNum(rec.regularMarketPreviousClose) ?? price;
    const change = toNum(rec.regularMarketChange) ?? price - prevClose;
    const changePctRaw = toNum(rec.regularMarketChangePercent);
    const changePct = changePctRaw !== null ? changePctRaw / 100 : prevClose > 0 ? change / prevClose : 0;
    const volume = toNum(rec.regularMarketVolume) ?? 0;
    const dayHigh = toNum(rec.regularMarketDayHigh) ?? price;
    const dayLow = toNum(rec.regularMarketDayLow) ?? price;
    const bid = toNum(rec.bid);
    const ask = toNum(rec.ask);
    const marketState = typeof rec.marketState === "string" ? rec.marketState : "UNKNOWN";
    const rawTime = rec.regularMarketTime;
    const quoteMs = rawTime instanceof Date ? rawTime.getTime() : typeof rawTime === "number" && Number.isFinite(rawTime) ? rawTime > 1e12 ? rawTime : rawTime * 1e3 : nowMs;
    ticks.push({
      symbol: sym,
      price,
      prevClose,
      change,
      changePct,
      volume,
      dayHigh,
      dayLow,
      bid: bid !== null && bid > 0 ? bid : null,
      ask: ask !== null && ask > 0 ? ask : null,
      marketState,
      timestamp: quoteMs,
      isoTime: new Date(quoteMs).toISOString(),
      receivedAt: nowMs
    });
  }
  return ticks;
}
function sampleStd(values) {
  if (values.length < 2) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  const mean2 = sum / values.length;
  let ss = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean2;
    ss += d * d;
  }
  return Math.sqrt(ss / (values.length - 1));
}
async function fetchSingleWatchlistItem(sym) {
  const cacheKey = `watchlist:item:${sym}`;
  const { value, cacheStatus } = await marketCache.getOrFetch(
    cacheKey,
    6e4,
    async () => {
      try {
        const period1 = new Date(Date.now() - 85 * 864e5);
        const ch = await yf.chart(sym, { period1, interval: "1d" });
        const meta = ch.meta ?? {};
        const closes = [];
        for (const q of ch.quotes ?? []) {
          if (q && typeof q.close === "number" && Number.isFinite(q.close) && q.close > 0) {
            closes.push(q.close);
          }
        }
        if (closes.length === 0) return null;
        const lastClose = closes[closes.length - 1];
        const prevCloseBar = closes.length > 1 ? closes[closes.length - 2] : lastClose;
        const metaPrice = toNum(meta.regularMarketPrice);
        const price = metaPrice !== null && metaPrice > 0 ? metaPrice : lastClose;
        const metaPrev = toNum(meta.chartPreviousClose ?? meta.previousClose);
        const prevClose = metaPrev !== null && metaPrev > 0 && Math.abs(price / metaPrev - 1) < 0.25 && closes.length <= 2 ? metaPrev : prevCloseBar;
        const change = price - prevClose;
        const changePct = prevClose > 0 ? change / prevClose : 0;
        const tailCloses = closes.slice(-46);
        const rets = [];
        for (let i = 1; i < tailCloses.length; i++) {
          if (tailCloses[i - 1] > 0 && tailCloses[i] > 0) {
            rets.push(Math.log(tailCloses[i] / tailCloses[i - 1]));
          }
        }
        const sqrt252 = Math.sqrt(252);
        const rv21Std = rets.length >= 10 ? sampleStd(rets.slice(-21)) : null;
        const rv21 = rv21Std !== null ? rv21Std * sqrt252 : null;
        const vol10 = rets.length >= 8 ? sampleStd(rets.slice(-10)) : null;
        const vol45 = rets.length >= 15 ? sampleStd(rets.slice(-45)) : null;
        let regimeState = 1;
        if (vol10 !== null && vol45 !== null && vol45 > 1e-8) {
          const ratio = vol10 / vol45;
          if (ratio < 0.85) regimeState = 0;
          else if (ratio > 1.25) regimeState = 2;
          else regimeState = 1;
        }
        return {
          symbol: meta.symbol || sym,
          shortName: meta.shortName || meta.longName || sym,
          price,
          change,
          changePct,
          currency: meta.currency || "USD",
          sparkline: closes.slice(-20),
          rv21,
          regimeState,
          provenance: "LIVE"
        };
      } catch {
        return null;
      }
    },
    {
      shouldCache: (v) => v !== null,
      onHit: (cached) => cached ? { ...cached, provenance: "CACHED" } : null
    }
  );
  if (!value) return null;
  return { item: value, cached: cacheStatus === "HIT" };
}
async function fetchWatchlistBatch(rawSymbols) {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
  ).slice(0, 30);
  if (clean.length === 0) {
    return { items: [], provenance: "LIVE", fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
  }
  const batchKey = `watchlist:batch:${[...clean].sort().join(",")}`;
  const { value, cacheStatus } = await marketCache.getOrFetch(
    batchKey,
    6e4,
    async () => {
      const results = await Promise.all(clean.map((sym) => fetchSingleWatchlistItem(sym)));
      const items = [];
      const errors = [];
      let allCached = true;
      for (let i = 0; i < clean.length; i++) {
        const res = results[i];
        if (res) {
          items.push(res.item);
          if (!res.cached) allCached = false;
        } else {
          errors.push(clean[i]);
        }
      }
      return {
        items,
        provenance: items.length > 0 && allCached ? "CACHED" : "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        ...errors.length > 0 ? { errors } : {}
      };
    },
    {
      onHit: (cached) => ({
        ...cached,
        provenance: "CACHED",
        items: cached.items.map((it) => ({ ...it, provenance: "CACHED" }))
      })
    }
  );
  const orderMap = new Map(clean.map((s, idx) => [s, idx]));
  const ordered = [...value.items].sort(
    (a, b) => (orderMap.get(a.symbol) ?? 999) - (orderMap.get(b.symbol) ?? 999)
  );
  return {
    ...value,
    items: ordered,
    provenance: cacheStatus === "HIT" ? "CACHED" : value.provenance
  };
}
async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}
async function fetchSignalsBatch(rawSymbols, includeOptions = true) {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
  ).slice(0, 25);
  if (clean.length === 0) {
    return {
      snapshots: [],
      scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
      stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] }
    };
  }
  const results = await runWithConcurrency(clean, 4, async (sym) => {
    try {
      const histKey = `signals:hist:${sym}`;
      const { value: hist, cacheStatus: histCache } = await marketCache.getOrFetch(
        histKey,
        18e4,
        async () => {
          const period1 = new Date(Date.now() - 420 * 864e5);
          const ch = await yf.chart(sym, { period1, interval: "1d" });
          const dates = [];
          const closes = [];
          for (const q of ch.quotes ?? []) {
            if (q && q.date instanceof Date && typeof q.close === "number" && Number.isFinite(q.close) && q.close > 0) {
              dates.push(q.date.toISOString().slice(0, 10));
              closes.push(q.close);
            }
          }
          const meta = ch.meta ?? {};
          const metaPrice = toNum(meta.regularMarketPrice);
          const metaPrev = toNum(meta.previousClose ?? meta.chartPreviousClose);
          return {
            shortName: meta.shortName || meta.longName || sym,
            dates,
            closes,
            spotOverride: metaPrice !== null && metaPrice > 0 ? metaPrice : null,
            prevCloseOverride: metaPrev !== null && metaPrev > 0 && dates.length <= 2 ? metaPrev : null
          };
        },
        { shouldCache: (v) => v.dates.length >= 25 }
      );
      if (hist.dates.length < 25) return null;
      let optPayload = null;
      const skipOptions = sym.startsWith("^VIX") || sym === "^TNX" || sym === "^IRX" || sym.endsWith("=X");
      if (includeOptions && !skipOptions) {
        try {
          const opt = await fetchOptions(sym);
          if (opt && opt.hasOptions && opt.selectedExpiration && (opt.calls.length > 0 || opt.puts.length > 0)) {
            optPayload = {
              calls: opt.calls,
              puts: opt.puts,
              expiration: opt.selectedExpiration,
              riskFreeRate: opt.riskFreeRate,
              dividendYield: opt.dividendYield,
              spot: opt.spot
            };
          }
        } catch {
          optPayload = null;
        }
      }
      return buildTickerSignalSnapshot({
        symbol: sym,
        shortName: hist.shortName,
        dates: hist.dates,
        closes: hist.closes,
        spotOverride: hist.spotOverride,
        prevCloseOverride: hist.prevCloseOverride,
        provenance: histCache === "HIT" ? "CACHED" : "LIVE",
        options: optPayload
      });
    } catch {
      return null;
    }
  });
  const snapshots = [];
  const failedSymbols = [];
  let optionsCovered = 0;
  for (let i = 0; i < clean.length; i++) {
    const snap = results[i];
    if (snap) {
      snapshots.push(snap);
      if (snap.optionsAvailable) optionsCovered += 1;
    } else {
      failedSymbols.push(clean[i]);
    }
  }
  return {
    snapshots,
    scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
    stats: {
      total: clean.length,
      succeeded: snapshots.length,
      optionsCovered,
      failedSymbols
    }
  };
}
async function fetchCreditData(symbol, range) {
  const allowedRange = range === "1y" || range === "2y" || range === "5y" || range === "10y" ? range : "2y";
  const cacheKey = `credit:${symbol}:${allowedRange}`;
  const { value } = await marketCache.getOrFetch(
    cacheKey,
    9e5,
    async () => {
      const period1 = rangeToStartDate(allowedRange, "1d");
      const warnings = [];
      const macroTickers = [
        { key: "irx", sym: "^IRX" },
        { key: "fvx", sym: "^FVX" },
        { key: "tnx", sym: "^TNX" },
        { key: "tyx", sym: "^TYX" },
        { key: "SHY", sym: "SHY" },
        { key: "IEF", sym: "IEF" },
        { key: "TLT", sym: "TLT" },
        { key: "LQD", sym: "LQD" },
        { key: "HYG", sym: "HYG" },
        { key: "GSPC", sym: "^GSPC" }
      ];
      const seriesMaps = /* @__PURE__ */ new Map();
      let symShortName = symbol;
      let symCurrency = "USD";
      let symQuoteType = "EQUITY";
      let lastSymbolPrice = null;
      const symMap = /* @__PURE__ */ new Map();
      const fetchOneChart = async (sym) => {
        try {
          const ch = await yf.chart(sym, { period1, interval: "1d" });
          const map = /* @__PURE__ */ new Map();
          let last = null;
          const isYield = sym.startsWith("^") && (sym === "^IRX" || sym === "^FVX" || sym === "^TNX" || sym === "^TYX");
          for (const q of ch.quotes ?? []) {
            if (!q?.date) continue;
            const rawVal = !isYield && typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
            if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0) {
              const dt = q.date.toISOString().slice(0, 10);
              map.set(dt, rawVal);
              last = rawVal;
            }
          }
          return {
            map,
            last,
            shortName: ch.meta?.shortName || sym,
            currency: ch.meta?.currency || "USD",
            quoteType: String(ch.meta?.instrumentType ?? "EQUITY").toUpperCase()
          };
        } catch {
          return null;
        }
      };
      const macroResults = await Promise.all(macroTickers.map((t) => fetchOneChart(t.sym)));
      macroTickers.forEach((t, idx) => {
        const res = macroResults[idx];
        if (res && res.map.size > 0) {
          seriesMaps.set(t.key, res.map);
        } else {
          warnings.push(`No chart series returned for ${t.sym}.`);
        }
      });
      const activeRes = await fetchOneChart(symbol);
      if (activeRes && activeRes.map.size > 0) {
        activeRes.map.forEach((v, k) => symMap.set(k, v));
        lastSymbolPrice = activeRes.last;
        symShortName = activeRes.shortName;
        symCurrency = activeRes.currency;
        symQuoteType = activeRes.quoteType;
      } else {
        warnings.push(`No price series returned for ${symbol}.`);
      }
      const calMap = seriesMaps.get("GSPC") ?? seriesMaps.get("tnx") ?? symMap;
      const alignedDates = Array.from(calMap.keys()).sort();
      const alignWithForwardFill = (m) => {
        if (!m || m.size === 0) return alignedDates.map(() => null);
        const out = [];
        let lastKnown = null;
        for (const dt of alignedDates) {
          const val = m.get(dt);
          if (val !== void 0) {
            lastKnown = val;
            out.push(val);
          } else {
            out.push(lastKnown);
          }
        }
        return out;
      };
      const yieldKeys = ["irx", "fvx", "tnx", "tyx"];
      const yields = {
        irx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get("irx"))),
        fvx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get("fvx"))),
        tnx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get("tnx"))),
        tyx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get("tyx")))
      };
      const yieldProvenance = {
        irx: yields.irx.some((v) => v !== null) ? "LIVE" : "ESTIMATED",
        fvx: yields.fvx.some((v) => v !== null) ? "LIVE" : "ESTIMATED",
        tnx: yields.tnx.some((v) => v !== null) ? "LIVE" : "ESTIMATED",
        tyx: yields.tyx.some((v) => v !== null) ? "LIVE" : "ESTIMATED"
      };
      for (const k of yieldKeys) {
        if (!seriesMaps.has(k)) {
          warnings.push(`Missing live Treasury series for ${k.toUpperCase()}.`);
        }
      }
      const etfCloses = {
        SHY: alignWithForwardFill(seriesMaps.get("SHY")),
        IEF: alignWithForwardFill(seriesMaps.get("IEF")),
        TLT: alignWithForwardFill(seriesMaps.get("TLT")),
        LQD: alignWithForwardFill(seriesMaps.get("LQD")),
        HYG: alignWithForwardFill(seriesMaps.get("HYG")),
        GSPC: alignWithForwardFill(seriesMaps.get("GSPC"))
      };
      const symbolCloses = alignWithForwardFill(symMap);
      const isIndexLike = symbol.startsWith("^") || symbol.endsWith("=X") || symbol.endsWith("=F");
      let marketCap = null;
      let sharesOutstanding = null;
      let totalDebt = null;
      let shortTermDebt = null;
      let longTermDebt = null;
      let totalCash = null;
      let ebitda = null;
      let interestExpense = null;
      let quoteType = symQuoteType;
      let bsProvenance = "ESTIMATED";
      if (!isIndexLike) {
        try {
          const qs = await yf.quoteSummary(symbol, {
            modules: ["price", "financialData", "defaultKeyStatistics"]
          });
          const p = qs.price ?? {};
          const fd = qs.financialData ?? {};
          const ks = qs.defaultKeyStatistics ?? {};
          if (typeof p.quoteType === "string" && p.quoteType) quoteType = p.quoteType.toUpperCase();
          if (typeof p.shortName === "string" && p.shortName) symShortName = p.shortName;
          if (typeof p.currency === "string" && p.currency) symCurrency = p.currency;
          marketCap = toNum(p.marketCap) ?? toNum(ks.enterpriseValue);
          sharesOutstanding = toNum(ks.sharesOutstanding);
          totalDebt = toNum(fd.totalDebt);
          totalCash = toNum(fd.totalCash);
          ebitda = toNum(fd.ebitda);
          bsProvenance = "LIVE";
        } catch {
          warnings.push(`quoteSummary unavailable for ${symbol}.`);
        }
        const isEtf = quoteType === "ETF" || quoteType === "INDEX" || quoteType === "MUTUALFUND" || quoteType === "CURRENCY";
        if (!isEtf) {
          try {
            const ftsStart = /* @__PURE__ */ new Date();
            ftsStart.setFullYear(ftsStart.getFullYear() - 2);
            const fts = await yf.fundamentalsTimeSeries(symbol, {
              period1: ftsStart,
              type: "quarterly",
              module: "all"
            });
            const rows = Array.isArray(fts) ? fts : [];
            for (let i = rows.length - 1; i >= 0; i--) {
              const rec = rows[i];
              if (shortTermDebt === null) {
                shortTermDebt = toNum(rec.currentDebt) ?? toNum(rec.currentDebtAndCapitalLeaseObligation) ?? toNum(rec.commercialPaper);
              }
              if (longTermDebt === null) {
                longTermDebt = toNum(rec.longTermDebt) ?? toNum(rec.longTermDebtAndCapitalLeaseObligation);
              }
              if (totalDebt === null) {
                totalDebt = toNum(rec.totalDebt);
              }
              if (interestExpense === null) {
                const ie = toNum(rec.interestExpense) ?? toNum(rec.interestExpenseNonOperating);
                if (ie !== null) interestExpense = Math.abs(ie);
              }
              if (shortTermDebt !== null && longTermDebt !== null) break;
            }
          } catch {
          }
        }
      }
      const isIndexOrEtf = isIndexLike || quoteType === "ETF" || quoteType === "INDEX" || quoteType === "MUTUALFUND" || quoteType === "CURRENCY";
      let kmvDefaultBarrier = null;
      let barrierEstimated = false;
      if (!isIndexOrEtf) {
        if (shortTermDebt !== null || longTermDebt !== null) {
          const st = Math.max(0, shortTermDebt ?? 0);
          const lt = Math.max(0, longTermDebt ?? 0);
          kmvDefaultBarrier = st + 0.5 * lt;
          barrierEstimated = shortTermDebt === null || longTermDebt === null;
        } else if (totalDebt !== null && totalDebt > 0) {
          kmvDefaultBarrier = 0.75 * totalDebt;
          barrierEstimated = true;
        }
      }
      const hasCorporateDebt = !isIndexOrEtf && kmvDefaultBarrier !== null && kmvDefaultBarrier > 0;
      const interestCoverage = ebitda !== null && interestExpense !== null && interestExpense > 0 ? ebitda / interestExpense : null;
      const balanceSheet = {
        symbol,
        shortName: symShortName,
        currency: symCurrency,
        quoteType,
        marketCap,
        sharesOutstanding,
        totalDebt,
        shortTermDebt,
        longTermDebt,
        kmvDefaultBarrier,
        barrierEstimated,
        totalCash,
        ebitda,
        interestExpense,
        interestCoverage,
        isIndexOrEtf,
        hasCorporateDebt,
        provenance: isIndexOrEtf ? "LIVE" : bsProvenance
      };
      const result = {
        symbol,
        range: allowedRange,
        alignedDates,
        yields,
        yieldProvenance,
        etfCloses,
        symbolCloses,
        lastSymbolPrice,
        balanceSheet,
        provenance: "LIVE",
        fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
        warnings: warnings.length > 0 ? warnings : void 0
      };
      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: "CACHED" }) }
  );
  return value;
}
async function fetchUniverseScanChunk(params) {
  const cleanSymbols = Array.from(
    new Set(params.symbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
  ).slice(0, 20);
  const benchmark = sanitizeSymbol(params.benchmark ?? "^GSPC") ?? "^GSPC";
  const includeOptions = Boolean(params.includeOptions);
  const sectorMap = params.universeId ? getSectorLookup(params.universeId) : /* @__PURE__ */ new Map();
  if (cleanSymbols.length === 0) {
    return {
      rows: [],
      failedSymbols: [],
      benchmark,
      scannedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  const { value: bmData } = await marketCache.getOrFetch(
    `scan:bm:${benchmark}`,
    6e5,
    async () => {
      try {
        const period1 = new Date(Date.now() - 450 * 864e5);
        const ch = await yf.chart(benchmark, { period1, interval: "1d" });
        const map = /* @__PURE__ */ new Map();
        for (const q of ch.quotes ?? []) {
          if (!q?.date) continue;
          const val = typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
          if (typeof val === "number" && Number.isFinite(val) && val > 0) {
            map.set(q.date.toISOString().slice(0, 10), val);
          }
        }
        return { map };
      } catch {
        return { map: /* @__PURE__ */ new Map() };
      }
    },
    { shouldCache: (v) => v.map.size >= 25 }
  );
  const bmReturnsByDate = /* @__PURE__ */ new Map();
  {
    const bmDates = Array.from(bmData.map.keys()).sort();
    for (let i = 1; i < bmDates.length; i++) {
      const p0 = bmData.map.get(bmDates[i - 1]);
      const p1 = bmData.map.get(bmDates[i]);
      if (p0 > 0 && p1 > 0) {
        bmReturnsByDate.set(bmDates[i], Math.log(p1 / p0));
      }
    }
  }
  const results = await runWithConcurrency(cleanSymbols, 4, async (sym) => {
    try {
      const cacheKey = `scan:sym:${sym}`;
      const { value: hist, cacheStatus } = await marketCache.getOrFetch(
        cacheKey,
        3e5,
        async () => {
          const period1 = new Date(Date.now() - 450 * 864e5);
          const ch = await yf.chart(sym, { period1, interval: "1d" });
          const dates2 = [];
          const closes2 = [];
          const volumes2 = [];
          let maxClose = 0;
          for (const q of ch.quotes ?? []) {
            if (!q?.date) continue;
            const val = typeof q.adjclose === "number" && q.adjclose > 0 ? q.adjclose : q.close;
            if (typeof val === "number" && Number.isFinite(val) && val > 0) {
              dates2.push(q.date.toISOString().slice(0, 10));
              closes2.push(val);
              volumes2.push(typeof q.volume === "number" && Number.isFinite(q.volume) && q.volume >= 0 ? q.volume : 0);
              if (val > maxClose) maxClose = val;
            }
          }
          const meta52 = toNum(ch.meta?.fiftyTwoWeekHigh);
          const metaSpot = toNum(ch.meta?.regularMarketPrice);
          return {
            dates: dates2,
            closes: closes2,
            volumes: volumes2,
            high52: meta52 && meta52 > 0 ? meta52 : maxClose > 0 ? maxClose : null,
            spotOverride: metaSpot && metaSpot > 0 ? metaSpot : null
          };
        },
        { shouldCache: (v) => v.dates.length >= 25 }
      );
      const n = hist.closes.length;
      if (n < 25) return null;
      const closes = hist.closes;
      const dates = hist.dates;
      const volumes = hist.volumes;
      const last = hist.spotOverride ?? closes[n - 1];
      const prev = closes[n - 2];
      const chg1d = prev > 0 ? closes[n - 1] / prev - 1 : null;
      const ret21d = n > 21 && closes[n - 22] > 0 ? closes[n - 1] / closes[n - 22] - 1 : null;
      const ret63d = n > 63 && closes[n - 64] > 0 ? closes[n - 1] / closes[n - 64] - 1 : null;
      const mom12_1 = n > 230 && closes[n - 22] > 0 && closes[Math.max(0, n - 252)] > 0 ? closes[n - 22] / closes[Math.max(0, n - 252)] - 1 : null;
      const trailing252 = closes.slice(-252);
      const peak52 = Math.max(hist.high52 ?? 0, ...trailing252);
      const dist52wHigh = peak52 > 0 ? last / peak52 - 1 : null;
      let aboveSma50 = null;
      if (n >= 50) {
        let sum = 0;
        for (let i = n - 50; i < n; i++) sum += closes[i];
        aboveSma50 = closes[n - 1] > sum / 50;
      }
      let maxDd1y = null;
      if (trailing252.length >= 5) {
        let peak = trailing252[0];
        let worst = 0;
        for (const p of trailing252) {
          if (p > peak) peak = p;
          if (peak > 0) {
            const dd = (p - peak) / peak;
            if (dd < worst) worst = dd;
          }
        }
        maxDd1y = worst;
      }
      const logRets = [];
      for (let i = 1; i < n; i++) {
        logRets.push(closes[i - 1] > 0 && closes[i] > 0 ? Math.log(closes[i] / closes[i - 1]) : 0);
      }
      const rv21Series = closeToCloseVol(closes, 21);
      const rv63Series = closeToCloseVol(closes, 63);
      const rv21 = rv21Series[rv21Series.length - 1] ?? null;
      const rv63 = rv63Series[rv63Series.length - 1] ?? null;
      const regRes = classifyVolatilityRegimes(rv21Series);
      const regime = regRes.regimes[regRes.regimes.length - 1] ?? null;
      const prevRegime = regRes.regimes.length >= 2 ? regRes.regimes[regRes.regimes.length - 2] ?? null : null;
      const regimeFlipped = regime !== null && prevRegime !== null && regime !== prevRegime;
      let garchVol = null;
      if (logRets.length >= 40) {
        try {
          const gFit = fitGarch11(logRets.slice(-252));
          const lastG = gFit.series[gFit.series.length - 1];
          garchVol = typeof lastG === "number" && Number.isFinite(lastG) ? lastG : gFit.unconditionalVol;
        } catch {
          garchVol = null;
        }
      }
      let var99 = null;
      let var99Breach = false;
      if (logRets.length >= 30) {
        const trainRets = logRets.slice(Math.max(0, logRets.length - 251), logRets.length - 1);
        const varRes = computeVaRComparison(trainRets, 0.99);
        const v99 = varRes.evtVaR > 0 ? varRes.evtVaR : varRes.historicalVaR;
        if (Number.isFinite(v99) && v99 > 0) {
          var99 = v99;
          var99Breach = -logRets[logRets.length - 1] > v99;
        }
      }
      let amihudZ = null;
      if (n >= 60) {
        const illiq = [];
        for (let i = Math.max(1, n - 126); i < n; i++) {
          const dv = closes[i] * volumes[i];
          const rAbs = Math.abs(logRets[i - 1] ?? 0);
          if (dv > 0 && Number.isFinite(rAbs)) {
            illiq.push(rAbs / dv);
          }
        }
        if (illiq.length >= 30) {
          const recent = illiq.slice(-21);
          const muRec = recent.reduce((a, b) => a + b, 0) / recent.length;
          const muAll = illiq.reduce((a, b) => a + b, 0) / illiq.length;
          const varAll = illiq.reduce((a, b) => a + (b - muAll) * (b - muAll), 0) / Math.max(1, illiq.length - 1);
          const sdAll = Math.sqrt(varAll);
          if (sdAll > 1e-24) {
            amihudZ = Math.max(-5, Math.min(5, (muRec - muAll) / sdAll));
          }
        }
      }
      let beta63 = null;
      let resMomRaw = null;
      let ivol = null;
      if (bmReturnsByDate.size >= 25) {
        const alignedAsset = [];
        const alignedBm = [];
        for (let i = 1; i < n; i++) {
          const br = bmReturnsByDate.get(dates[i]);
          if (br !== void 0) {
            alignedAsset.push(logRets[i - 1]);
            alignedBm.push(br);
          }
        }
        if (alignedAsset.length >= 45) {
          const betaRes = computeRollingBetaAlpha(
            alignedAsset,
            alignedBm,
            Math.min(63, Math.floor(alignedAsset.length * 0.7))
          );
          const lastB = betaRes.beta[betaRes.beta.length - 1];
          if (typeof lastB === "number" && Number.isFinite(lastB)) {
            beta63 = lastB;
          }
          const bUse = beta63 ?? 1;
          const tailLen = Math.min(126, alignedAsset.length);
          const resArr = [];
          for (let j = alignedAsset.length - tailLen; j < alignedAsset.length; j++) {
            const a = alignedAsset[j];
            const b = alignedBm[j];
            if (a !== null && b !== null) resArr.push(a - bUse * b);
          }
          if (resArr.length >= 25) {
            const sumRes = resArr.reduce((s, x) => s + x, 0);
            const muRes = sumRes / resArr.length;
            const varRes = resArr.reduce((s, x) => s + (x - muRes) * (x - muRes), 0) / Math.max(1, resArr.length - 1);
            const sdDaily = Math.sqrt(varRes);
            ivol = sdDaily * Math.sqrt(252);
            resMomRaw = sdDaily > 1e-8 ? sumRes / (sdDaily * Math.sqrt(resArr.length)) : null;
          }
        }
      }
      let atmIv = null;
      let vrp = null;
      let zeroGammaDistPct = null;
      let optionsAvailable = false;
      const skipOptions = !includeOptions || sym.endsWith(".NS") || sym.endsWith(".BO") || sym.startsWith("^") || sym.endsWith("=X");
      if (!skipOptions) {
        try {
          const opt = await fetchOptions(sym);
          if (opt && opt.hasOptions && opt.selectedExpiration && (opt.calls.length > 0 || opt.puts.length > 0)) {
            const T = timeToExpiryYears(opt.selectedExpiration);
            const gex = computeGEXAndSkew(opt.calls, opt.puts, opt.spot || last, T, opt.riskFreeRate, opt.dividendYield);
            optionsAvailable = true;
            if (Number.isFinite(gex.atmIV) && gex.atmIV > 0) {
              atmIv = gex.atmIV;
              if (rv21 !== null && Number.isFinite(rv21)) {
                vrp = (atmIv - rv21) * 100;
              }
            }
            if (gex.zeroGammaFlip !== null && gex.zeroGammaFlip > 0 && last > 0) {
              zeroGammaDistPct = (last - gex.zeroGammaFlip) / last;
            }
          }
        } catch {
          optionsAvailable = false;
        }
      }
      const sparkline = closes.slice(-20);
      const sector = sectorMap.get(sym) ?? (sym.endsWith(".NS") ? "India Equity" : "Global Equity");
      return {
        symbol: sym,
        sector,
        last,
        chg1d,
        ret21d,
        ret63d,
        mom12_1,
        dist52wHigh,
        aboveSma50,
        rv21,
        rv63,
        garchVol,
        regime,
        regimeFlipped,
        var99,
        var99Breach,
        maxDd1y,
        amihudZ,
        beta63,
        resMomRaw,
        ivol,
        atmIv,
        vrp,
        zeroGammaDistPct,
        optionsAvailable,
        sparkline,
        provenance: cacheStatus === "HIT" ? "CACHED" : "LIVE"
      };
    } catch {
      return null;
    }
  });
  const rows = [];
  const failedSymbols = [];
  for (let i = 0; i < cleanSymbols.length; i++) {
    const r = results[i];
    if (r) rows.push(r);
    else failedSymbols.push(cleanSymbols[i]);
  }
  return {
    rows,
    failedSymbols,
    benchmark,
    scannedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function chooseRangeForDate(fromDate) {
  const ts = Date.parse(fromDate.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(ts)) return "2y";
  const ageDays = (Date.now() - ts) / 864e5;
  if (ageDays <= 170) return "6mo";
  if (ageDays <= 350) return "1y";
  if (ageDays <= 700) return "2y";
  if (ageDays <= 1800) return "5y";
  return "10y";
}
async function fetchBlotterMtm(requests) {
  const earliestBySymbol = /* @__PURE__ */ new Map();
  for (const r of requests) {
    const sym = sanitizeSymbol(r.symbol);
    if (!sym) continue;
    const d = typeof r.fromDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.fromDate) ? r.fromDate : "2024-01-01";
    const prev = earliestBySymbol.get(sym);
    if (!prev || d < prev) earliestBySymbol.set(sym, d);
  }
  const entries = Array.from(earliestBySymbol.entries()).slice(0, 30);
  const items = {};
  const failedSymbols = [];
  const results = await runWithConcurrency(entries, 4, async ([sym, fromDate]) => {
    try {
      const range = chooseRangeForDate(fromDate);
      const cacheKey = `blotter_mtm:${sym}:${range}`;
      const { value: hist, cacheStatus } = await marketCache.getOrFetch(
        cacheKey,
        3e5,
        // 5 min TTL
        () => fetchHistory(sym, range, "1d")
      );
      const filteredBars = (hist.bars ?? []).filter((b) => b.time.slice(0, 10) >= fromDate && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close)).map((b) => ({
        time: b.time.slice(0, 10),
        high: b.high,
        low: b.low,
        close: b.splitAdjClose > 0 ? b.splitAdjClose : b.close
      }));
      const lastBar = hist.bars?.at(-1);
      const latestPrice = Number.isFinite(hist.meta?.regularMarketPrice) && hist.meta.regularMarketPrice > 0 ? hist.meta.regularMarketPrice : lastBar && lastBar.splitAdjClose > 0 ? lastBar.splitAdjClose : null;
      return {
        sym,
        payload: {
          symbol: sym,
          currency: hist.meta?.currency || "USD",
          latestPrice,
          latestDate: lastBar?.time?.slice(0, 10) ?? null,
          bars: filteredBars,
          provenance: cacheStatus === "HIT" ? "CACHED" : hist.provenance
        }
      };
    } catch {
      return { sym, payload: null };
    }
  });
  for (const r of results) {
    if (r.payload) items[r.sym] = r.payload;
    else failedSymbols.push(r.sym);
  }
  return {
    items,
    failedSymbols,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// src/server/copilotService.ts
import { GoogleGenAI } from "@google/genai";
var DEFAULT_GEMINI_MODEL = "gemini-helium";
var DEPRECATED_GEMINI_RE = /^(gemini-1\.5|gemini-2\.0|gemini-pro$|gemini-1\.0)/i;
var SAFE_MODEL_RE = /^[a-zA-Z0-9._\-:/]{1,96}$/;
var SYSTEM_PROMPT = [
  "You are an institutional quantitative analyst embedded inside Meridian Quant Terminal.",
  "Always ground numeric claims strictly in the provided LIVE_TELEMETRY JSON block when present.",
  "If a metric is missing, null, or low-sample, explicitly state that it is unavailable rather than fabricating a number.",
  "Use concise Markdown structure: brief headings, crisp bullet points, compact hairline tables when comparing figures, and standard LaTeX math ($...$ inline, $$...$$ block) for quantitative formulas.",
  "Focus on risk-adjusted framing: volatility regime, tail risk (EVT/GPD VaR & ES), dealer gamma positioning (\u03B3-flip, walls, VRP), factor beta/R\xB2, and asymmetric payoff structure.",
  "Keep responses tight, scannable, and free of filler."
].join("\n");
function isPrivateOrMetadataHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "metadata.google.internal" || h === "metadata" || h === "0.0.0.0" || h === "::" || h === "::1") {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 169 && b === 254) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  return false;
}
function validateOpenAIBaseUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return { ok: false, reason: "OpenAI-compatible Base URL is empty." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid Base URL format." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URL credentials are not allowed." };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalDev = host === "localhost" || host === "127.0.0.1";
  const isTailscale = host.endsWith(".ts.net");
  if (parsed.protocol === "http:") {
    if (!isLocalDev && !isTailscale) {
      return {
        ok: false,
        reason: "Plain HTTP is only permitted for localhost, 127.0.0.1, or *.ts.net endpoints. Use HTTPS for remote hosts."
      };
    }
  } else if (parsed.protocol === "https:") {
    if (isPrivateOrMetadataHost(host)) {
      return {
        ok: false,
        reason: "Private network and cloud metadata endpoints are blocked."
      };
    }
  } else {
    return { ok: false, reason: "Only https:// or local http:// endpoints are allowed." };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, "") };
}
function buildConversationPrompt(messages, contextJson) {
  const cleaned = messages.filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim().length > 0).slice(-16);
  const lines = [];
  if (contextJson && contextJson.trim().length > 0) {
    const capped = contextJson.slice(0, 12500);
    lines.push("LIVE_TELEMETRY_JSON:");
    lines.push("```json");
    lines.push(capped);
    lines.push("```");
    lines.push("");
  }
  for (const m of cleaned) {
    lines.push(`${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.content.trim().slice(0, 6e3)}`);
  }
  return lines.join("\n");
}
function resolveGeminiModel(requested) {
  const raw = (requested ?? "").trim();
  if (!raw) return DEFAULT_GEMINI_MODEL;
  if (!SAFE_MODEL_RE.test(raw) || DEPRECATED_GEMINI_RE.test(raw)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return raw;
}
function getCopilotServerStatus() {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 0);
  const defaultOpenAiBaseUrl = (process.env.OPENAI_BASE_URL ?? "").trim();
  const defaultOpenAiModel = (process.env.OPENAI_MODEL ?? "").trim();
  return {
    geminiConfigured: hasGeminiKey,
    openaiConfigured: hasOpenAiKey || Boolean(defaultOpenAiBaseUrl),
    defaultGeminiModel: DEFAULT_GEMINI_MODEL,
    defaultOpenAiBaseUrl,
    defaultOpenAiModel
  };
}
async function streamCopilotChat(req, write) {
  const provider = req.provider === "openai-compatible" ? "openai-compatible" : "gemini";
  const messages = Array.isArray(req.messages) ? req.messages : [];
  if (messages.length === 0 || !messages.some((m) => m.role === "user" && m.content?.trim())) {
    write({ error: "Provide at least one non-empty user message." });
    return;
  }
  if (provider === "gemini") {
    const apiKey2 = (process.env.GEMINI_API_KEY ?? "").trim();
    if (!apiKey2) {
      write({
        error: "GEMINI_API_KEY is not configured in the server environment. Add it via Secrets / environment variables."
      });
      return;
    }
    const model2 = resolveGeminiModel(req.model);
    const input = buildConversationPrompt(messages, req.contextJson);
    const ai = new GoogleGenAI({
      apiKey: apiKey2,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const stream = await ai.interactions.create({
      model: model2,
      input,
      system_instruction: SYSTEM_PROMPT,
      stream: true,
      store: false
    });
    for await (const chunk of stream) {
      if (req.signal?.aborted) break;
      const ev = chunk;
      if (ev.event_type === "content.delta" && ev.delta?.type === "text" && typeof ev.delta.text === "string") {
        write({ delta: ev.delta.text });
      }
    }
    if (!req.signal?.aborted) {
      write({ done: true, provider: "gemini", model: model2 });
    }
    return;
  }
  const rawBaseUrl = req.baseUrl?.trim() || process.env.OPENAI_BASE_URL?.trim() || "";
  const validation = validateOpenAIBaseUrl(rawBaseUrl);
  if (!validation.ok || !validation.url) {
    write({ error: validation.reason || "Invalid OpenAI-compatible Base URL." });
    return;
  }
  const baseUrl = validation.url;
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : baseUrl.endsWith("/v1") ? `${baseUrl}/chat/completions` : `${baseUrl}/v1/chat/completions`;
  const model = req.model?.trim() || process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  if (!SAFE_MODEL_RE.test(model)) {
    write({ error: "Invalid model identifier." });
    return;
  }
  const apiKey = (process.env.OPENAI_API_KEY ?? "").trim();
  const headers = {
    "Content-Type": "application/json"
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const sysContent = req.contextJson?.trim() ? `${SYSTEM_PROMPT}

LIVE_TELEMETRY_JSON:
\`\`\`json
${req.contextJson.slice(0, 12500)}
\`\`\`` : SYSTEM_PROMPT;
  const temp = typeof req.temperature === "number" && Number.isFinite(req.temperature) ? Math.max(0, Math.min(2, req.temperature)) : 0.2;
  const upstream = await fetch(endpoint, {
    method: "POST",
    headers,
    signal: req.signal,
    body: JSON.stringify({
      model,
      stream: true,
      temperature: temp,
      messages: [
        { role: "system", content: sysContent },
        ...messages.slice(-16).map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content ?? "").slice(0, 6e3)
        }))
      ]
    })
  });
  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => "");
    write({
      error: `Upstream endpoint returned HTTP ${upstream.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`
    });
    return;
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    if (req.signal?.aborted) {
      await reader.cancel().catch(() => {
      });
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr) continue;
      if (dataStr === "[DONE]") {
        write({ done: true, provider: "openai-compatible", model });
        return;
      }
      try {
        const parsed = JSON.parse(dataStr);
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text;
        if (typeof delta === "string" && delta.length > 0) {
          write({ delta });
        }
      } catch {
      }
    }
  }
  if (!req.signal?.aborted) {
    write({ done: true, provider: "openai-compatible", model });
  }
}

// src/server/tickHub.ts
import { WebSocket, WebSocketServer } from "ws";
var WS_PATH = "/ws/ticks";
var MAX_CLIENTS = 100;
var MAX_SYMBOLS_PER_CLIENT = 16;
var MAX_PAYLOAD_BYTES = 4096;
var BASE_POLL_MS = 1e3;
var MAX_BACKOFF_MS = 1e4;
var HEARTBEAT_MS = 25e3;
function attachTickHub(server) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES
  });
  const clients = /* @__PURE__ */ new Map();
  const rooms = /* @__PURE__ */ new Map();
  const lastSnapshot = /* @__PURE__ */ new Map();
  let pollTimer = null;
  let inFlight = false;
  let backoffMs = BASE_POLL_MS;
  let closed = false;
  const sendJson = (ws, payload) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };
  const detachSymbols = (meta) => {
    for (const sym of meta.symbols) {
      const members = rooms.get(sym);
      if (!members) continue;
      members.delete(meta.ws);
      if (members.size === 0) {
        rooms.delete(sym);
      }
    }
    meta.symbols.clear();
  };
  const setClientSymbols = (meta, rawList) => {
    if (!Array.isArray(rawList)) return [];
    const clean = Array.from(
      new Set(rawList.map((s) => sanitizeSymbol(s)).filter((s) => s !== null))
    ).slice(0, MAX_SYMBOLS_PER_CLIENT);
    detachSymbols(meta);
    for (const sym of clean) {
      meta.symbols.add(sym);
      let members = rooms.get(sym);
      if (!members) {
        members = /* @__PURE__ */ new Set();
        rooms.set(sym, members);
      }
      members.add(meta.ws);
      const cached = lastSnapshot.get(sym);
      if (cached && Date.now() - cached.receivedAt < 15e3) {
        sendJson(meta.ws, { type: "tick", data: cached });
      }
    }
    return clean;
  };
  const schedulePoll = (delayMs) => {
    if (closed || pollTimer !== null) return;
    if (rooms.size === 0) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void runPollCycle();
    }, delayMs);
  };
  const runPollCycle = async () => {
    if (closed || inFlight || rooms.size === 0) return;
    inFlight = true;
    const activeSymbols = Array.from(rooms.keys());
    const t0 = Date.now();
    try {
      const ticks = await fetchLiveQuotesBatch(activeSymbols);
      backoffMs = BASE_POLL_MS;
      for (const tick of ticks) {
        lastSnapshot.set(tick.symbol, tick);
        const members = rooms.get(tick.symbol);
        if (!members || members.size === 0) continue;
        const msg = JSON.stringify({ type: "tick", data: tick });
        for (const ws of members) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(msg);
          }
        }
      }
    } catch {
      backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
      const errMsg = JSON.stringify({
        type: "error",
        message: "Upstream quote feed temporarily unavailable; retrying."
      });
      for (const ws of clients.keys()) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(errMsg);
        }
      }
    } finally {
      inFlight = false;
      if (!closed && rooms.size > 0) {
        const elapsed = Date.now() - t0;
        const nextDelay = Math.max(250, backoffMs - elapsed);
        schedulePoll(nextDelay);
      }
    }
  };
  wss.on("connection", (ws) => {
    if (clients.size >= MAX_CLIENTS) {
      ws.close(1013, "Server connection limit reached.");
      return;
    }
    const meta = { ws, isAlive: true, symbols: /* @__PURE__ */ new Set() };
    clients.set(ws, meta);
    sendJson(ws, { type: "connected", serverTime: Date.now() });
    ws.on("pong", () => {
      meta.isAlive = true;
    });
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendJson(ws, { type: "error", message: "Invalid JSON payload." });
        return;
      }
      if (!msg || typeof msg !== "object") return;
      const rec = msg;
      const type = rec.type;
      if (type === "subscribe") {
        const subscribed = setClientSymbols(meta, rec.symbols);
        sendJson(ws, { type: "subscribed", symbols: subscribed });
        if (subscribed.length > 0) {
          if (!inFlight && pollTimer === null) {
            void runPollCycle();
          } else {
            schedulePoll(200);
          }
        }
      } else if (type === "unsubscribe") {
        detachSymbols(meta);
        sendJson(ws, { type: "subscribed", symbols: [] });
      } else if (type === "ping") {
        sendJson(ws, { type: "pong", serverTime: Date.now() });
      }
    });
    ws.on("close", () => {
      detachSymbols(meta);
      clients.delete(ws);
    });
    ws.on("error", () => {
      detachSymbols(meta);
      clients.delete(ws);
    });
  });
  const heartbeat = setInterval(() => {
    for (const [ws, meta] of clients) {
      if (!meta.isAlive) {
        detachSymbols(meta);
        clients.delete(ws);
        ws.terminate();
        continue;
      }
      meta.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  const onUpgrade = (req, socket, head) => {
    let pathname = "";
    try {
      const host = req.headers.host || "localhost";
      pathname = new URL(req.url || "/", `http://${host}`).pathname;
    } catch {
      return;
    }
    if (pathname !== WS_PATH) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  };
  server.on("upgrade", onUpgrade);
  return {
    close: () => {
      closed = true;
      clearInterval(heartbeat);
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      server.off("upgrade", onUpgrade);
      for (const ws of clients.keys()) {
        ws.close(1001, "Server shutting down.");
      }
      clients.clear();
      rooms.clear();
      wss.close();
    }
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3e3);
  const isProd = process.env.NODE_ENV === "production";
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/system/cache-stats", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getMarketCacheStats());
  });
  app.get("/api/market/history", async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? "AAPL");
      if (!symbol) {
        return res.status(400).json({ error: "Invalid ticker symbol." });
      }
      const range = sanitizeRange(req.query.range ?? "2y");
      const interval = sanitizeInterval(req.query.interval ?? "1d");
      const data = await fetchHistory(symbol, range, interval);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch market history.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/options", async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? "AAPL");
      if (!symbol) {
        return res.status(400).json({ error: "Invalid ticker symbol." });
      }
      const expiration = typeof req.query.expiration === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.expiration) ? req.query.expiration : void 0;
      const data = await fetchOptions(symbol, expiration);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch options chain.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/fundamentals", async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? "AAPL");
      if (!symbol) {
        return res.status(400).json({ error: "Invalid ticker symbol." });
      }
      const data = await fetchFundamentals(symbol);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch fundamentals.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/multi", async (req, res) => {
    try {
      const primary = sanitizeSymbol(req.query.primary ?? "AAPL");
      if (!primary) {
        return res.status(400).json({ error: "Invalid primary ticker symbol." });
      }
      const rawPeers = typeof req.query.peers === "string" ? req.query.peers : "^GSPC,^VIX,^TNX,DX-Y.NYB,QQQ";
      const peers = rawPeers.split(",").map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 14);
      const range = sanitizeRange(req.query.range ?? "2y");
      const data = await fetchMulti(primary, peers, range);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch multi-asset series.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/credit", async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? "AAPL");
      if (!symbol) {
        return res.status(400).json({ error: "Invalid ticker symbol." });
      }
      const range = sanitizeRange(req.query.range ?? "2y");
      const data = await fetchCreditData(symbol, range);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch credit and yield curve data.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/factors", async (req, res) => {
    try {
      const primary = sanitizeSymbol(req.query.primary ?? "AAPL");
      if (!primary) {
        return res.status(400).json({ error: "Invalid primary ticker symbol." });
      }
      const rawPeers = typeof req.query.peers === "string" ? req.query.peers : "";
      const peers = rawPeers.split(",").map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 6);
      const range = sanitizeRange(req.query.range ?? "2y");
      const data = await fetchFactors(primary, peers, range);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch factor data.";
      return res.status(502).json({ error: msg });
    }
  });
  app.post("/api/market/stress", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 12);
      if (symbols.length === 0) {
        return res.status(400).json({ error: "Provide at least one valid ticker symbol." });
      }
      let crisisWindow = null;
      if (body.crisisWindow && typeof body.crisisWindow === "object") {
        const cw = body.crisisWindow;
        const start = typeof cw.start === "string" ? cw.start.trim() : "";
        const end = typeof cw.end === "string" ? cw.end.trim() : "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start < end) {
          crisisWindow = { start, end };
        }
      }
      const lookbackYearsRaw = Number(body.lookbackYears ?? 5);
      const lookbackYears = Number.isFinite(lookbackYearsRaw) ? Math.max(1, Math.min(10, Math.round(lookbackYearsRaw))) : 5;
      const data = await fetchStressData(symbols, crisisWindow, lookbackYears);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch portfolio stress data.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/watchlist", async (req, res) => {
    try {
      const raw = typeof req.query.symbols === "string" ? req.query.symbols : "";
      const symbols = raw.split(",").map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 30);
      if (symbols.length === 0) {
        return res.json({ items: [], provenance: "LIVE", fetchedAt: (/* @__PURE__ */ new Date()).toISOString() });
      }
      const data = await fetchWatchlistBatch(symbols);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch watchlist batch.";
      return res.status(502).json({ error: msg });
    }
  });
  app.post("/api/market/signals", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 25);
      const includeOptions = body.includeOptions !== false;
      if (symbols.length === 0) {
        return res.json({
          snapshots: [],
          scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
          stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] }
        });
      }
      const data = await fetchSignalsBatch(symbols, includeOptions);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to scan signals.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/signals", async (req, res) => {
    try {
      const raw = typeof req.query.symbols === "string" ? req.query.symbols : "";
      const symbols = raw.split(",").map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 25);
      const includeOptions = req.query.includeOptions !== "false";
      if (symbols.length === 0) {
        return res.json({
          snapshots: [],
          scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
          stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] }
        });
      }
      const data = await fetchSignalsBatch(symbols, includeOptions);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to scan signals.";
      return res.status(502).json({ error: msg });
    }
  });
  app.post("/api/market/scan", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols.map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 20);
      if (symbols.length === 0) {
        return res.json({
          rows: [],
          failedSymbols: [],
          benchmark: "^GSPC",
          scannedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      }
      const benchmark = sanitizeSymbol(body.benchmark ?? "^GSPC") ?? "^GSPC";
      const rawUniv = typeof body.universeId === "string" ? body.universeId : void 0;
      const validUniv = rawUniv === "NIFTY50" || rawUniv === "NASDAQ100" || rawUniv === "SP500_SECTORS" || rawUniv === "CUSTOM" ? rawUniv : void 0;
      const includeOptions = body.includeOptions === true;
      const data = await fetchUniverseScanChunk({
        symbols,
        benchmark,
        universeId: validUniv,
        includeOptions
      });
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to scan universe chunk.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/market/search", async (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.slice(0, 32) : "";
      const results = await searchTickers(q);
      return res.json({ results });
    } catch {
      return res.json({ results: [] });
    }
  });
  app.post("/api/market/blotter-mtm", async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const requests = rawItems.map((item) => {
        if (!item || typeof item !== "object") return null;
        const rec = item;
        const sym = sanitizeSymbol(rec.symbol ?? "");
        const fromDate = typeof rec.fromDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rec.fromDate) ? rec.fromDate : "2024-01-01";
        return sym ? { symbol: sym, fromDate } : null;
      }).filter((x) => x !== null).slice(0, 60);
      if (requests.length === 0) {
        return res.json({ items: {}, failedSymbols: [], fetchedAt: (/* @__PURE__ */ new Date()).toISOString() });
      }
      const data = await fetchBlotterMtm(requests);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch blotter MTM bars.";
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/copilot/status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getCopilotServerStatus());
  });
  app.post("/api/copilot/chat", async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const provider = body.provider === "openai-compatible" ? "openai-compatible" : "gemini";
    const model = typeof body.model === "string" ? body.model : void 0;
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl : void 0;
    const temperature = typeof body.temperature === "number" ? body.temperature : void 0;
    const contextJson = typeof body.contextJson === "string" ? body.contextJson.slice(0, 14e3) : void 0;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages.filter((m) => {
      if (!m || typeof m !== "object") return false;
      const rec = m;
      return (rec.role === "user" || rec.role === "assistant") && typeof rec.content === "string";
    }).slice(-16).map((m) => ({ role: m.role, content: m.content.slice(0, 8e3) }));
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const controller = new AbortController();
    let closed = false;
    req.on("close", () => {
      closed = true;
      controller.abort();
    });
    const writeEvent = (ev) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(ev)}

`);
    };
    try {
      await streamCopilotChat(
        {
          provider,
          model,
          baseUrl,
          temperature,
          messages,
          contextJson,
          signal: controller.signal
        },
        writeEvent
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : "Co-Pilot inference request failed.";
        writeEvent({ error: msg });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
  const server = http.createServer(app);
  const tickHub = attachTickHub(server);
  const shutdown = () => {
    tickHub.close();
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  server.listen(port, "0.0.0.0", () => {
    console.log(`Meridian Quant Terminal listening on http://localhost:${port} (WS /ws/ticks)`);
  });
}
startServer().catch((err) => {
  console.error("Server boot failed:", err);
  process.exit(1);
});
