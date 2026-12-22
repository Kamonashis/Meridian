import { mean, normalCdf, normalPdf, stdDev } from './stats';
import { invertMatrix } from './allocation';
import type { CreditApiResponse } from './types';

export type SolvencyTier = 'AAA/AA-LIKE' | 'IG' | 'CROSSOVER' | 'DISTRESSED' | 'DEBT-FREE';

export interface NelsonSiegelFit {
  beta0: number; // Level (long-end limit y(inf))
  beta1: number; // Slope (y(0+) = beta0 + beta1)
  beta2: number; // Curvature / hump
  lambda: number; // Decay factor (years)
  rmseBps: number;
  tenorsObs: number[];
  yieldsObs: number[];
}

export interface TenorScheduleRow {
  tenorLabel: string;
  maturityYears: number;
  spotYield: number; // decimal annual yield
  forwardRate: number; // instantaneous forward rate (decimal)
  discountFactor: number; // exp(-y(tau) * tau)
  spot3mAgo: number | null;
  spot1yAgo: number | null;
}

export interface MertonInputs {
  equityValue: number; // E (Market Cap)
  debtBarrier: number; // D (KMV barrier = D_short + 0.5 * D_long)
  equityVol: number; // sigma_E (annualized decimal)
  riskFreeRate: number; // r (decimal)
  horizonYears: number; // T (years, e.g. 1, 2, 5)
  assetDrift?: number; // mu_A for physical DD (clamped to [-0.10, +0.20])
}

export interface MertonResult {
  converged: boolean;
  iterations: number;
  assetValue: number; // V_A
  assetVol: number; // sigma_A
  leverage: number; // D * exp(-rT) / V_A
  ddRiskNeutral: number; // d2
  ddPhysical: number; // physical KMV DD
  pdRiskNeutral: number; // Phi(-DD_RN)
  pdPhysical: number; // Phi(-DD_phys)
  impliedSpreadBps: number; // s_Merton in bps
  solvencyTier: SolvencyTier;
  equityResidual: number;
  volResidual: number;
}

export interface CreditStressPoint {
  date: string;
  slope10y3mBps: number | null;
  isInverted: boolean;
  hygLqdNorm: number | null;
  hygIefNorm: number | null;
  lqdIefNorm: number | null;
  creditStressZ: number | null;
  symbolClose: number | null;
  rollingDd: number | null;
  rollingSpreadBps: number | null;
}

export interface RateCreditSensitivity {
  windowLabel: string;
  nObs: number;
  equityRateDurationPct: number; // % stock move per +100 bps 10Y shock
  creditBeta: number; // beta to HYG/IEF daily returns
  marketBeta: number; // beta to ^GSPC daily returns
  rSquared: number;
  corr10y63d: number | null;
  corrHygLqd63d: number | null;
}

export interface CreditAnalysisSummary {
  dates: string[];
  nsToday: NelsonSiegelFit | null;
  ns3mAgo: NelsonSiegelFit | null;
  ns1yAgo: NelsonSiegelFit | null;
  curveGridTenors: number[];
  curveTodaySpot: number[];
  curveTodayFwd: number[];
  curve3mSpot: number[];
  curve1ySpot: number[];
  tenorSchedule: TenorScheduleRow[];
  riskFree1y: number;
  latestSlope10y3mBps: number | null;
  latestCreditStressZ: number | null;
  series: CreditStressPoint[];
  sensitivityFull: RateCreditSensitivity | null;
  sensitivity63d: RateCreditSensitivity | null;
  mertonBase: MertonResult;
  equityVol63d: number;
  equityVol252d: number;
  trailingDrift: number;
}

const OBSERVED_TENORS = [0.25, 5, 10, 30] as const;
const SCHEDULE_TENORS: Array<{ label: string; tau: number }> = [
  { label: '3M', tau: 0.25 },
  { label: '1Y', tau: 1.0 },
  { label: '2Y', tau: 2.0 },
  { label: '5Y', tau: 5.0 },
  { label: '10Y', tau: 10.0 },
  { label: '20Y', tau: 20.0 },
  { label: '30Y', tau: 30.0 },
];

// =========================================================================
// 1. Strict Yahoo Yield Normalization Guard
// =========================================================================

/**
 * Normalizes raw Yahoo yield series (^IRX, ^FVX, ^TNX, ^TYX) to decimal annual yield.
 * E.g. 4.25% -> 0.0425, 42.5 (10x scaled feed) -> 0.0425, 0.0425 -> 0.0425.
 */
export function normalizeYahooYieldSeries(raw: (number | null)[]): (number | null)[] {
  const valid = raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (valid.length === 0) return raw.map(() => null);
  const sorted = [...valid].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const divisor = median > 25 ? 1000 : median > 0.35 ? 100 : 1;
  return raw.map((v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v / divisor : null,
  );
}

export function normalizeYahooYieldValue(value: number | null | undefined, divisorHint?: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (divisorHint) return value / divisorHint;
  if (value > 25) return value / 1000;
  if (value > 0.35) return value / 100;
  return value;
}

// =========================================================================
// 2. Nelson-Siegel Yield Curve & Instantaneous Forward Curve
// =========================================================================

export function nelsonSiegelLoadings(tau: number, lambda: number): [number, number, number] {
  const safeLambda = Math.max(0.05, lambda);
  if (tau <= 1e-6) return [1, 1, 0];
  const x = tau / safeLambda;
  const ex = Math.exp(-x);
  const l1 = x < 1e-5 ? 1 - 0.5 * x + (x * x) / 6 : (1 - ex) / x;
  const l2 = l1 - ex;
  return [1, l1, l2];
}

export function evalNelsonSiegelSpot(fit: Pick<NelsonSiegelFit, 'beta0' | 'beta1' | 'beta2' | 'lambda'>, tau: number): number {
  const [l0, l1, l2] = nelsonSiegelLoadings(tau, fit.lambda);
  return fit.beta0 * l0 + fit.beta1 * l1 + fit.beta2 * l2;
}

/**
 * Exact analytical instantaneous forward rate f(tau) = d/d(tau) [tau * y(tau)]:
 *   f(tau) = beta0 + beta1 * exp(-tau/lambda) + beta2 * (tau/lambda) * exp(-tau/lambda)
 */
export function evalNelsonSiegelForward(fit: Pick<NelsonSiegelFit, 'beta0' | 'beta1' | 'beta2' | 'lambda'>, tau: number): number {
  const safeLambda = Math.max(0.05, fit.lambda);
  if (tau <= 1e-6) return fit.beta0 + fit.beta1;
  const x = tau / safeLambda;
  const ex = Math.exp(-x);
  return fit.beta0 + fit.beta1 * ex + fit.beta2 * x * ex;
}

function solveBetasGivenLambda(
  tenors: number[],
  yields: number[],
  lambda: number,
): { beta0: number; beta1: number; beta2: number; rss: number } {
  const m = tenors.length;
  // Normal equations (X^T X + ridge I) beta = X^T y
  const xtx = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const xty = [0, 0, 0];
  for (let i = 0; i < m; i++) {
    const l = nelsonSiegelLoadings(tenors[i], lambda);
    for (let r = 0; r < 3; r++) {
      xty[r] += l[r] * yields[i];
      for (let c = 0; c < 3; c++) {
        xtx[r][c] += l[r] * l[c];
      }
    }
  }
  // Tiny ridge safeguard for underdetermined/collinear tenors
  xtx[0][0] += 1e-10;
  xtx[1][1] += 1e-10;
  xtx[2][2] += 1e-8;

  const inv = invertMatrix(xtx, 1e-10);
  const beta0 = inv[0][0] * xty[0] + inv[0][1] * xty[1] + inv[0][2] * xty[2];
  const beta1 = inv[1][0] * xty[0] + inv[1][1] * xty[1] + inv[1][2] * xty[2];
  const beta2 = inv[2][0] * xty[0] + inv[2][1] * xty[1] + inv[2][2] * xty[2];

  let rss = 0;
  for (let i = 0; i < m; i++) {
    const l = nelsonSiegelLoadings(tenors[i], lambda);
    const pred = beta0 * l[0] + beta1 * l[1] + beta2 * l[2];
    const err = yields[i] - pred;
    rss += err * err;
  }
  return { beta0, beta1, beta2, rss };
}

/**
 * Fits Nelson-Siegel yield curve via 40-point coarse grid search over lambda in [0.25, 5.0]
 * followed by golden-section refinement, minimizing RMSE (reported in bps).
 */
export function fitNelsonSiegel(tenors: number[], yields: number[]): NelsonSiegelFit | null {
  const validT: number[] = [];
  const validY: number[] = [];
  for (let i = 0; i < Math.min(tenors.length, yields.length); i++) {
    if (Number.isFinite(tenors[i]) && tenors[i] > 0 && Number.isFinite(yields[i])) {
      validT.push(tenors[i]);
      validY.push(yields[i]);
    }
  }
  if (validT.length < 3) return null;

  const loBound = 0.25;
  const hiBound = 5.0;
  const gridN = 40;
  let bestLambda = 1.5;
  let bestFit = solveBetasGivenLambda(validT, validY, bestLambda);

  for (let g = 0; g <= gridN; g++) {
    const lam = loBound + (g / gridN) * (hiBound - loBound);
    const cand = solveBetasGivenLambda(validT, validY, lam);
    if (cand.rss < bestFit.rss) {
      bestFit = cand;
      bestLambda = lam;
    }
  }

  // Golden-section refinement around best grid point
  const step = (hiBound - loBound) / gridN;
  let a = Math.max(loBound, bestLambda - step);
  let b = Math.min(hiBound, bestLambda + step);
  const phi = (Math.sqrt(5) - 1) / 2;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = solveBetasGivenLambda(validT, validY, c);
  let fd = solveBetasGivenLambda(validT, validY, d);

  for (let iter = 0; iter < 35; iter++) {
    if (fc.rss < fd.rss) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = solveBetasGivenLambda(validT, validY, c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = solveBetasGivenLambda(validT, validY, d);
    }
    if (Math.abs(b - a) < 1e-6) break;
  }

  const finalLambda = fc.rss < fd.rss ? c : d;
  const finalFit = fc.rss < fd.rss ? fc : fd;
  const rmseBps = Math.sqrt(finalFit.rss / validT.length) * 10000;

  return {
    beta0: finalFit.beta0,
    beta1: finalFit.beta1,
    beta2: finalFit.beta2,
    lambda: finalLambda,
    rmseBps,
    tenorsObs: validT,
    yieldsObs: validY,
  };
}

// =========================================================================
// 3. Merton Structural Credit Model (1974) & KMV Distance-to-Default
// =========================================================================

export function classifySolvencyTier(dd: number, hasDebt: boolean): SolvencyTier {
  if (!hasDebt) return 'DEBT-FREE';
  if (dd >= 5.0) return 'AAA/AA-LIKE';
  if (dd >= 3.0) return 'IG';
  if (dd >= 2.0) return 'CROSSOVER';
  return 'DISTRESSED';
}

/**
 * Solves the coupled nonlinear Merton (1974) structural credit equations simultaneously:
 *   f1(V_A, sigma_A) = V_A * Phi(d1) - D * exp(-r*T) * Phi(d2) - E = 0
 *   f2(V_A, sigma_A) = Phi(d1) * sigma_A * V_A - sigma_E * E = 0
 * via damped 2D Newton-Raphson in log space (ln V_A, ln sigma_A) with fixed-point fallback.
 */
export function solveMertonModel(inputs: MertonInputs): MertonResult {
  const E = Math.max(0, inputs.equityValue);
  const D = Math.max(0, inputs.debtBarrier);
  const sigmaE = Math.max(0.01, Math.min(4.0, inputs.equityVol));
  const r = Number.isFinite(inputs.riskFreeRate) ? inputs.riskFreeRate : 0.043;
  const T = Math.max(0.1, Math.min(15, inputs.horizonYears));

  // Graceful zero-debt case
  if (D <= 1e-6) {
    return {
      converged: true,
      iterations: 0,
      assetValue: E,
      assetVol: E > 0 ? sigmaE : 0,
      leverage: 0,
      ddRiskNeutral: 99,
      ddPhysical: 99,
      pdRiskNeutral: 0,
      pdPhysical: 0,
      impliedSpreadBps: 0,
      solvencyTier: 'DEBT-FREE',
      equityResidual: 0,
      volResidual: 0,
    };
  }

  // Graceful near-zero equity case (insolvent limit)
  if (E <= 1e-6) {
    const pvD = D * Math.exp(-r * T);
    return {
      converged: true,
      iterations: 0,
      assetValue: Math.max(1e-6, E),
      assetVol: sigmaE,
      leverage: 1.0,
      ddRiskNeutral: -10,
      ddPhysical: -10,
      pdRiskNeutral: 1,
      pdPhysical: 1,
      impliedSpreadBps: Math.min(10000, Math.max(0, (-Math.log(Math.max(1e-6, E / pvD)) / T) * 10000)),
      solvencyTier: 'DISTRESSED',
      equityResidual: 0,
      volResidual: 0,
    };
  }

  const pvD = D * Math.exp(-r * T);
  const sqrtT = Math.sqrt(T);

  const evalSystem = (V: number, sA: number) => {
    const sSqrtT = Math.max(1e-8, sA * sqrtT);
    const d1 = (Math.log(V / D) + (r + 0.5 * sA * sA) * T) / sSqrtT;
    const d2 = d1 - sSqrtT;
    const nd1 = normalCdf(d1);
    const nd2 = normalCdf(d2);
    const pdf1 = normalPdf(d1);
    const eqModel = V * nd1 - pvD * nd2;
    const volProdModel = nd1 * sA * V;
    const f1 = eqModel - E;
    const f2 = volProdModel - sigmaE * E;
    return { d1, d2, nd1, nd2, pdf1, f1, f2, eqModel, volProdModel };
  };

  // Initialization at standard KMV starting point
  let x = Math.log(E + pvD); // ln(V_A)
  let y = Math.log(Math.max(0.01, sigmaE * (E / (E + D)))); // ln(sigma_A)
  let converged = false;
  let iterations = 0;
  let state = evalSystem(Math.exp(x), Math.exp(y));

  // Damped 2D Newton-Raphson in (x = ln V_A, y = ln sigma_A)
  const scale1 = E;
  const scale2 = Math.max(1e-6, sigmaE * E);

  for (let iter = 1; iter <= 100; iter++) {
    iterations = iter;
    const V = Math.exp(x);
    const sA = Math.exp(y);
    state = evalSystem(V, sA);
    const r1 = state.f1 / scale1;
    const r2 = state.f2 / scale2;
    const errNorm = Math.max(Math.abs(r1), Math.abs(r2));
    if (errNorm < 1e-8) {
      converged = true;
      break;
    }

    // Analytical Jacobian partials w.r.t. (x = ln V, y = ln sigma_A)
    const { d1, d2, nd1, pdf1 } = state;
    const dd1dx = 1 / (sA * sqrtT);
    const dd1dy = -d2; // d(d1)/d(ln sA) = sA * d(d1)/dsA = sA * (-d2/sA) = -d2

    // df1/dx = V * Phi(d1)   (since V*pdf1*dd1dx - pvD*pdf2*dd2dx = 0 by BS identity)
    const j11 = (V * nd1) / scale1;
    // df1/dy = V * pdf1 * sqrt(T) * sA = vega * sA
    const j12 = (V * pdf1 * sqrtT * sA) / scale1;
    // df2/dx = sA * V * (nd1 + pdf1 * dd1dx)
    const j21 = (sA * V * (nd1 + pdf1 * dd1dx)) / scale2;
    // df2/dy = sA * V * (nd1 + pdf1 * dd1dy)
    const j22 = (sA * V * (nd1 + pdf1 * dd1dy)) / scale2;

    const det = j11 * j22 - j12 * j21;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-14) break;

    const dx = -(j22 * r1 - j12 * r2) / det;
    const dy = -(-j21 * r1 + j11 * r2) / det;

    // Backtracking line search enforcing decrease in residual norm
    let step = 1.0;
    const curCost = r1 * r1 + r2 * r2;
    let improved = false;
    for (let ls = 0; ls < 16; ls++) {
      const nx = Math.max(Math.log(Math.max(1e-6, E * 0.5)), Math.min(Math.log((E + pvD) * 50), x + step * dx));
      const ny = Math.max(Math.log(0.002), Math.min(Math.log(4.0), y + step * dy));
      const cand = evalSystem(Math.exp(nx), Math.exp(ny));
      const cr1 = cand.f1 / scale1;
      const cr2 = cand.f2 / scale2;
      if (cr1 * cr1 + cr2 * cr2 < curCost) {
        x = nx;
        y = ny;
        state = cand;
        improved = true;
        break;
      }
      step *= 0.5;
    }
    if (!improved) break;
  }

  // Fallback fixed-point KMV iteration if Newton stopped early
  if (!converged) {
    let V = E + pvD;
    let sA = Math.max(0.01, sigmaE * (E / (E + D)));
    for (let iter = 0; iter < 80; iter++) {
      const ev = evalSystem(V, sA);
      const nextV = Math.max(E + 1e-6, E + pvD * ev.nd2) / Math.max(1e-6, ev.nd1);
      const nextSA = Math.max(0.005, Math.min(4.0, (sigmaE * E) / Math.max(1e-6, ev.nd1 * nextV)));
      const diff = Math.max(Math.abs(nextV - V) / V, Math.abs(nextSA - sA) / sA);
      V = nextV;
      sA = nextSA;
      state = evalSystem(V, sA);
      iterations += 1;
      if (diff < 1e-8) {
        converged = true;
        break;
      }
    }
    x = Math.log(V);
    y = Math.log(sA);
  }

  const V = Math.exp(x);
  const sA = Math.exp(y);
  state = evalSystem(V, sA);

  const ddRN = state.d2;
  const muA = Math.max(-0.1, Math.min(0.2, inputs.assetDrift ?? r));
  const ddPhys = (Math.log(V / D) + (muA - 0.5 * sA * sA) * T) / Math.max(1e-8, sA * sqrtT);

  const pdRN = Math.max(0, Math.min(1, normalCdf(-ddRN)));
  const pdPhys = Math.max(0, Math.min(1, normalCdf(-ddPhys)));

  // Merton Implied Credit Spread: s = (-1/T * ln((V_A - E) / (D * exp(-rT)))) * 10000
  const debtValue = Math.max(1e-12, V - E);
  const debtRatio = Math.max(1e-12, Math.min(1.0, debtValue / pvD));
  const impliedSpreadBps = Math.max(0, (-Math.log(debtRatio) / T) * 10000);

  return {
    converged,
    iterations,
    assetValue: V,
    assetVol: sA,
    leverage: pvD / Math.max(1e-12, V),
    ddRiskNeutral: ddRN,
    ddPhysical: ddPhys,
    pdRiskNeutral: pdRN,
    pdPhysical: pdPhys,
    impliedSpreadBps,
    solvencyTier: classifySolvencyTier(ddPhys, true),
    equityResidual: Math.abs(state.f1) / scale1,
    volResidual: Math.abs(state.f2) / scale2,
  };
}

// =========================================================================
// 4. Equity Rate Duration & Credit Beta Regression
// =========================================================================

function runRateCreditRegression(
  label: string,
  symRets: number[],
  dY10Bps: number[],
  hygIefRets: number[],
  mktRets: number[],
  corr10y63d: number | null,
  corrHygLqd63d: number | null,
): RateCreditSensitivity | null {
  const n = symRets.length;
  if (n < 20) return null;

  // OLS: r_i = alpha + b1 * dY10Bps + b2 * r_HYGIEF + b3 * r_MKT
  const k = 4;
  const xtx = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty = new Array<number>(k).fill(0);

  for (let i = 0; i < n; i++) {
    const x = [1, dY10Bps[i], hygIefRets[i], mktRets[i]];
    const y = symRets[i];
    for (let r = 0; r < k; r++) {
      xty[r] += x[r] * y;
      for (let c = 0; c < k; c++) xtx[r][c] += x[r] * x[c];
    }
  }
  for (let r = 0; r < k; r++) xtx[r][r] += 1e-10;
  const inv = invertMatrix(xtx, 1e-10);
  const beta = inv.map((row) => row.reduce((s, v, c) => s + v * xty[c], 0));

  const yMean = mean(symRets);
  let sst = 0;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const pred = beta[0] + beta[1] * dY10Bps[i] + beta[2] * hygIefRets[i] + beta[3] * mktRets[i];
    sse += (symRets[i] - pred) ** 2;
    sst += (symRets[i] - yMean) ** 2;
  }
  const rSquared = sst > 1e-12 ? Math.max(0, Math.min(1, 1 - sse / sst)) : 0;

  return {
    windowLabel: label,
    nObs: n,
    // b1 is daily log return per +1 bp change -> multiply by 100 * 100 for % move per +100 bps shock
    equityRateDurationPct: beta[1] * 100 * 100,
    creditBeta: beta[2],
    marketBeta: beta[3],
    rSquared,
    corr10y63d,
    corrHygLqd63d,
  };
}

function pearsonCorr(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 15) return null;
  const ma = mean(a.slice(-n));
  const mb = mean(b.slice(-n));
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[a.length - n + i] - ma;
    const xb = b[b.length - n + i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  return da > 1e-14 && db > 1e-14 ? num / Math.sqrt(da * db) : null;
}

// =========================================================================
// 5. Complete Credit & Yield Curve Workspace Analyzer
// =========================================================================

export function analyzeCreditWorkspace(
  data: CreditApiResponse,
  opts: {
    horizonYears?: number;
    volBasis?: '63d' | '252d';
    overrideEquity?: number | null;
    overrideDebt?: number | null;
    overrideVol?: number | null;
    equityShockPct?: number; // -60 to +40
    volShockPts?: number; // -15 to +50 (vol pts)
    debtShockPct?: number; // -30 to +100
  } = {},
): CreditAnalysisSummary {
  const dates = data.alignedDates;
  const n = dates.length;
  const irx = data.yields.irx;
  const fvx = data.yields.fvx;
  const tnx = data.yields.tnx;
  const tyx = data.yields.tyx;

  const fitAtIndex = (idx: number): NelsonSiegelFit | null => {
    if (idx < 0 || idx >= n) return null;
    const obsY = [irx[idx], fvx[idx], tnx[idx], tyx[idx]];
    const tList: number[] = [];
    const yList: number[] = [];
    for (let k = 0; k < 4; k++) {
      const v = obsY[k];
      if (v !== null && Number.isFinite(v)) {
        tList.push(OBSERVED_TENORS[k]);
        yList.push(v);
      }
    }
    return fitNelsonSiegel(tList, yList);
  };

  // Pick latest date with >= 3 valid tenors
  let todayIdx = n - 1;
  while (todayIdx > 0 && !fitAtIndex(todayIdx)) todayIdx -= 1;
  const nsToday = todayIdx >= 0 ? fitAtIndex(todayIdx) : null;
  const ns3mAgo = todayIdx >= 63 ? fitAtIndex(todayIdx - 63) : null;
  const ns1yAgo = todayIdx >= 252 ? fitAtIndex(todayIdx - 252) : null;

  const curveGridTenors = [0.25, 0.5, 1, 2, 3, 5, 7, 10, 15, 20, 25, 30];
  const curveTodaySpot = nsToday ? curveGridTenors.map((tau) => evalNelsonSiegelSpot(nsToday, tau)) : [];
  const curveTodayFwd = nsToday ? curveGridTenors.map((tau) => evalNelsonSiegelForward(nsToday, tau)) : [];
  const curve3mSpot = ns3mAgo ? curveGridTenors.map((tau) => evalNelsonSiegelSpot(ns3mAgo, tau)) : [];
  const curve1ySpot = ns1yAgo ? curveGridTenors.map((tau) => evalNelsonSiegelSpot(ns1yAgo, tau)) : [];

  const tenorSchedule: TenorScheduleRow[] = SCHEDULE_TENORS.map(({ label, tau }) => {
    const spot = nsToday ? evalNelsonSiegelSpot(nsToday, tau) : 0;
    const fwd = nsToday ? evalNelsonSiegelForward(nsToday, tau) : 0;
    return {
      tenorLabel: label,
      maturityYears: tau,
      spotYield: spot,
      forwardRate: fwd,
      discountFactor: Math.exp(-spot * tau),
      spot3mAgo: ns3mAgo ? evalNelsonSiegelSpot(ns3mAgo, tau) : null,
      spot1yAgo: ns1yAgo ? evalNelsonSiegelSpot(ns1yAgo, tau) : null,
    };
  });

  const riskFree1y = nsToday
    ? Math.max(0.001, evalNelsonSiegelSpot(nsToday, 1.0))
    : Math.max(0.001, irx[todayIdx] ?? 0.043);

  // Build credit ratios and slope series
  const { HYG, LQD, IEF, GSPC } = data.etfCloses;
  const rawHygLqd = dates.map((_, i) =>
    HYG[i] && LQD[i] && LQD[i]! > 0 ? HYG[i]! / LQD[i]! : null,
  );
  const rawHygIef = dates.map((_, i) =>
    HYG[i] && IEF[i] && IEF[i]! > 0 ? HYG[i]! / IEF[i]! : null,
  );
  const rawLqdIef = dates.map((_, i) =>
    LQD[i] && IEF[i] && IEF[i]! > 0 ? LQD[i]! / IEF[i]! : null,
  );
  const baseHygLqd = rawHygLqd.find((v): v is number => v !== null && v > 0) ?? 1;
  const baseHygIef = rawHygIef.find((v): v is number => v !== null && v > 0) ?? 1;
  const baseLqdIef = rawLqdIef.find((v): v is number => v !== null && v > 0) ?? 1;

  const hygLqdNorm = rawHygLqd.map((v) => (v !== null ? (v / baseHygLqd) * 100 : null));
  const hygIefNorm = rawHygIef.map((v) => (v !== null ? (v / baseHygIef) * 100 : null));
  const lqdIefNorm = rawLqdIef.map((v) => (v !== null ? (v / baseLqdIef) * 100 : null));

  // Rolling 252-day Composite Credit Stress Z-score (inverted: positive = stress widening)
  const creditStressZ: (number | null)[] = new Array(n).fill(null);
  for (let i = 30; i < n; i++) {
    const start = Math.max(0, i - 251);
    const hlWin: number[] = [];
    const hiWin: number[] = [];
    for (let j = start; j <= i; j++) {
      if (rawHygLqd[j] !== null) hlWin.push(rawHygLqd[j]!);
      if (rawHygIef[j] !== null) hiWin.push(rawHygIef[j]!);
    }
    const curHl = rawHygLqd[i];
    const curHi = rawHygIef[i];
    const parts: number[] = [];
    if (curHl !== null && hlWin.length >= 25) {
      const sd = stdDev(hlWin);
      if (sd > 1e-8) parts.push(-(curHl - mean(hlWin)) / sd);
    }
    if (curHi !== null && hiWin.length >= 25) {
      const sd = stdDev(hiWin);
      if (sd > 1e-8) parts.push(-(curHi - mean(hiWin)) / sd);
    }
    if (parts.length > 0) creditStressZ[i] = mean(parts);
  }

  // Equity daily log returns & rolling volatilities
  const symCloses = data.symbolCloses;
  const symLogRets: (number | null)[] = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    const p0 = symCloses[i - 1];
    const p1 = symCloses[i];
    if (p0 && p1 && p0 > 0 && p1 > 0) symLogRets[i] = Math.log(p1 / p0);
  }

  const cleanRets = symLogRets.filter((v): v is number => v !== null && Number.isFinite(v));
  const equityVol63d = cleanRets.length >= 20 ? stdDev(cleanRets.slice(-63)) * Math.sqrt(252) : 0.28;
  const equityVol252d = cleanRets.length >= 30 ? stdDev(cleanRets.slice(-252)) * Math.sqrt(252) : equityVol63d;
  const trailingDrift = cleanRets.length >= 30
    ? Math.max(-0.1, Math.min(0.2, mean(cleanRets.slice(-252)) * 252))
    : riskFree1y;

  // Baseline Merton inputs (supports manual sandbox override & shock sliders)
  const bs = data.balanceSheet;
  const horizonT = opts.horizonYears ?? 1.0;
  const chosenBaseVol = opts.volBasis === '252d' ? equityVol252d : equityVol63d;
  const rawE = opts.overrideEquity ?? (bs.marketCap && bs.marketCap > 0 ? bs.marketCap : 0);
  const rawD = opts.overrideDebt ?? (bs.kmvDefaultBarrier && bs.kmvDefaultBarrier > 0 ? bs.kmvDefaultBarrier : 0);
  const rawVol = opts.overrideVol ?? chosenBaseVol;

  const shockedE = rawE * Math.max(0.05, 1 + (opts.equityShockPct ?? 0) / 100);
  const shockedD = rawD * Math.max(0, 1 + (opts.debtShockPct ?? 0) / 100);
  const shockedVol = Math.max(0.05, Math.min(3.0, rawVol + (opts.volShockPts ?? 0) / 100));

  const mertonBase = solveMertonModel({
    equityValue: shockedE,
    debtBarrier: shockedD,
    equityVol: shockedVol,
    riskFreeRate: riskFree1y,
    horizonYears: horizonT,
    assetDrift: trailingDrift,
  });

  // Rolling Historical Distance-to-Default series
  const rollingDd: (number | null)[] = new Array(n).fill(null);
  const rollingSpreadBps: (number | null)[] = new Array(n).fill(null);
  const latestPrice = data.lastSymbolPrice ?? [...symCloses].reverse().find((v): v is number => v !== null && v > 0) ?? 1;

  if (rawE > 0 && rawD > 0) {
    for (let i = 63; i < n; i++) {
      const pT = symCloses[i];
      if (!pT || pT <= 0) continue;
      const winRets: number[] = [];
      for (let j = i - 62; j <= i; j++) {
        if (symLogRets[j] !== null) winRets.push(symLogRets[j]!);
      }
      if (winRets.length < 30) continue;
      const eT = rawE * (pT / latestPrice);
      const volT = Math.max(0.05, stdDev(winRets) * Math.sqrt(252));
      const rT = Math.max(0.001, irx[i] ?? riskFree1y);
      const res = solveMertonModel({
        equityValue: eT,
        debtBarrier: rawD,
        equityVol: volT,
        riskFreeRate: rT,
        horizonYears: horizonT,
        assetDrift: trailingDrift,
      });
      rollingDd[i] = res.ddPhysical;
      rollingSpreadBps[i] = res.impliedSpreadBps;
    }
  }

  // Factor Sensitivity Regressions (Full sample + trailing 63d)
  const regSym: number[] = [];
  const regDy: number[] = [];
  const regCr: number[] = [];
  const regMkt: number[] = [];
  const regHl: number[] = [];

  for (let i = 1; i < n; i++) {
    const rS = symLogRets[i];
    const y0 = tnx[i - 1];
    const y1 = tnx[i];
    const h0 = rawHygIef[i - 1];
    const h1 = rawHygIef[i];
    const m0 = GSPC[i - 1];
    const m1 = GSPC[i];
    const hl0 = rawHygLqd[i - 1];
    const hl1 = rawHygLqd[i];
    if (
      rS !== null && y0 !== null && y1 !== null &&
      h0 !== null && h1 !== null && h0 > 0 && h1 > 0 &&
      m0 !== null && m1 !== null && m0 > 0 && m1 > 0
    ) {
      regSym.push(rS);
      regDy.push((y1 - y0) * 10000); // daily 10Y yield change in bps
      regCr.push(Math.log(h1 / h0));
      regMkt.push(Math.log(m1 / m0));
      regHl.push(hl0 !== null && hl1 !== null && hl0 > 0 && hl1 > 0 ? Math.log(hl1 / hl0) : 0);
    }
  }

  const corr10y63d = pearsonCorr(regSym.slice(-63), regDy.slice(-63));
  const corrHygLqd63d = pearsonCorr(regSym.slice(-63), regHl.slice(-63));

  const sensitivityFull = runRateCreditRegression(
    `Full (${regSym.length}d)`,
    regSym,
    regDy,
    regCr,
    regMkt,
    corr10y63d,
    corrHygLqd63d,
  );
  const sensitivity63d =
    regSym.length >= 63
      ? runRateCreditRegression(
          'Rolling 63d',
          regSym.slice(-63),
          regDy.slice(-63),
          regCr.slice(-63),
          regMkt.slice(-63),
          corr10y63d,
          corrHygLqd63d,
        )
      : null;

  const series: CreditStressPoint[] = dates.map((dt, i) => {
    const slope =
      tnx[i] !== null && irx[i] !== null ? (tnx[i]! - irx[i]!) * 10000 : null;
    return {
      date: dt,
      slope10y3mBps: slope,
      isInverted: slope !== null && slope < 0,
      hygLqdNorm: hygLqdNorm[i],
      hygIefNorm: hygIefNorm[i],
      lqdIefNorm: lqdIefNorm[i],
      creditStressZ: creditStressZ[i],
      symbolClose: symCloses[i],
      rollingDd: rollingDd[i],
      rollingSpreadBps: rollingSpreadBps[i],
    };
  });

  const latestSlope10y3mBps = [...series].reverse().find((s) => s.slope10y3mBps !== null)?.slope10y3mBps ?? null;
  const latestCreditStressZ = [...series].reverse().find((s) => s.creditStressZ !== null)?.creditStressZ ?? null;

  return {
    dates,
    nsToday,
    ns3mAgo,
    ns1yAgo,
    curveGridTenors,
    curveTodaySpot,
    curveTodayFwd,
    curve3mSpot,
    curve1ySpot,
    tenorSchedule,
    riskFree1y,
    latestSlope10y3mBps,
    latestCreditStressZ,
    series,
    sensitivityFull,
    sensitivity63d,
    mertonBase,
    equityVol63d,
    equityVol252d,
    trailingDrift,
  };
}
