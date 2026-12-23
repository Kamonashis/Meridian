export type ScriptSizingMode = 'BINARY_LONG_FLAT' | 'BINARY_LONG_SHORT' | 'CONTINUOUS_VOL_SCALED';
export type ScriptRegimeGate = 'NONE' | 'FLAT_IN_STRESS' | 'LOW_NORMAL_ONLY';

export interface ScriptBacktestConfig {
  sizingMode: ScriptSizingMode;
  entryThreshold: number;
  exitThreshold: number; // optional hysteresis for LONG_FLAT
  upperThreshold: number;
  lowerThreshold: number;
  signalScale: number; // s in tanh(signal / s)
  targetVolAnn: number; // e.g. 0.15 (15%)
  useVolScaling: boolean; // false = pure unscaled tanh in [-1, 1]
  maxLeverage: number; // L_max e.g. 2.0
  regimeGate: ScriptRegimeGate;
  costBps: number; // 0..50 bps per unit turnover |dw|
  isFraction: number; // 0.50..0.90 (default 0.70)
}

export const DEFAULT_SCRIPT_BACKTEST_CONFIG: ScriptBacktestConfig = {
  sizingMode: 'CONTINUOUS_VOL_SCALED',
  entryThreshold: 0.0,
  exitThreshold: 0.0,
  upperThreshold: 0.5,
  lowerThreshold: -0.5,
  signalScale: 1.0,
  targetVolAnn: 0.15,
  useVolScaling: true,
  maxLeverage: 1.5,
  regimeGate: 'NONE',
  costBps: 5,
  isFraction: 0.7,
};

export interface BacktestMetrics {
  nBars: number;
  totalReturn: number;
  cagr: number;
  annVol: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  omega: number;
  maxDrawdown: number;
  winRate: number;
  profitFactor: number;
  annTurnover: number;
  totalCostPct: number;
  infoRatio: number;
}

export interface ScriptBacktestResult {
  dates: string[];
  signal: number[];
  targetWeights: number[]; // computed at close t
  positions: number[]; // w_{t-1} active over bar t return
  dailyStratReturns: number[]; // net of costs
  dailyBhReturns: number[];
  dailyCosts: number[];
  equityCurve: number[]; // starts at 1.0
  bhEquityCurve: number[]; // starts at 1.0
  drawdownPct: number[]; // <= 0 in decimal (e.g. -0.15 = -15%)
  bhDrawdownPct: number[];
  oosSplitIndex: number;
  oosSplitDate: string | null;
  full: BacktestMetrics;
  inSample: BacktestMetrics;
  outOfSample: BacktestMetrics;
  buyAndHold: BacktestMetrics;
  oosDegradationAlert: boolean;
  latestSignal: number | null;
  latestWeight: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function computeCausalVol(returns: number[], window = 21): number[] {
  const n = returns.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = window - 1; i < n; i++) {
    let sum = 0;
    let cnt = 0;
    for (let j = i - window + 1; j <= i; j++) {
      const r = returns[j];
      if (Number.isFinite(r)) {
        sum += r;
        cnt += 1;
      }
    }
    if (cnt < Math.max(5, Math.floor(window * 0.5))) continue;
    const mu = sum / cnt;
    let ss = 0;
    for (let j = i - window + 1; j <= i; j++) {
      const r = returns[j];
      if (Number.isFinite(r)) {
        const d = r - mu;
        ss += d * d;
      }
    }
    const ann = Math.sqrt(Math.max(0, ss / Math.max(1, cnt - 1))) * Math.sqrt(252);
    out[i] = Number.isFinite(ann) && ann > 0.02 ? ann : NaN;
  }
  return out;
}

export function computeBacktestMetrics(
  stratRets: number[],
  bhRets: number[],
  costs: number[],
  turnovers: number[],
): BacktestMetrics {
  const n = stratRets.length;
  if (n === 0) {
    return {
      nBars: 0,
      totalReturn: 0,
      cagr: 0,
      annVol: 0,
      sharpe: 0,
      sortino: 0,
      calmar: 0,
      omega: 0,
      maxDrawdown: 0,
      winRate: 0,
      profitFactor: 0,
      annTurnover: 0,
      totalCostPct: 0,
      infoRatio: 0,
    };
  }

  let eq = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  let sumR = 0;
  let sumNegSq = 0;
  let posSum = 0;
  let negSum = 0;
  let wins = 0;
  let activeDays = 0;
  let totalCost = 0;
  let totalTo = 0;
  let diffSum = 0;

  for (let i = 0; i < n; i++) {
    const r = Number.isFinite(stratRets[i]) ? stratRets[i] : 0;
    const b = Number.isFinite(bhRets[i]) ? bhRets[i] : 0;
    eq *= 1 + r;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? peak - eq : 0;
    const ddPct = peak > 0 ? dd / peak : 0;
    if (ddPct > maxDd) maxDd = ddPct;

    sumR += r;
    if (r < 0) {
      sumNegSq += r * r;
      negSum += -r;
    } else if (r > 0) {
      posSum += r;
      wins += 1;
    }
    if (Math.abs(r) > 1e-12) activeDays += 1;
    totalCost += Number.isFinite(costs[i]) ? costs[i] : 0;
    totalTo += Number.isFinite(turnovers[i]) ? turnovers[i] : 0;
    diffSum += r - b;
  }

  const meanR = sumR / n;
  let varR = 0;
  const diffMean = diffSum / n;
  let diffVar = 0;
  for (let i = 0; i < n; i++) {
    const r = Number.isFinite(stratRets[i]) ? stratRets[i] : 0;
    const b = Number.isFinite(bhRets[i]) ? bhRets[i] : 0;
    const d = r - meanR;
    varR += d * d;
    const dd = r - b - diffMean;
    diffVar += dd * dd;
  }
  const stdR = n > 1 ? Math.sqrt(varR / (n - 1)) : 0;
  const annVol = stdR * Math.sqrt(252);
  const years = Math.max(1 / 252, n / 252);
  const totalReturn = eq - 1;
  const cagr = eq > 0 ? Math.pow(eq, 1 / years) - 1 : -1;
  const sharpe = stdR > 1e-12 ? (meanR / stdR) * Math.sqrt(252) : 0;
  const downDev = Math.sqrt(sumNegSq / n);
  const sortino = downDev > 1e-12 ? (meanR / downDev) * Math.sqrt(252) : 0;
  const calmar = maxDd > 1e-6 ? cagr / maxDd : 0;
  const omega = negSum > 1e-12 ? posSum / negSum : posSum > 0 ? 99 : 0;
  const profitFactor = negSum > 1e-12 ? posSum / negSum : posSum > 0 ? 99 : 0;
  const winRate = activeDays > 0 ? wins / activeDays : 0;
  const annTurnover = (totalTo / n) * 252;
  const diffStd = n > 1 ? Math.sqrt(diffVar / (n - 1)) : 0;
  const infoRatio = diffStd > 1e-12 ? (diffMean / diffStd) * Math.sqrt(252) : 0;

  return {
    nBars: n,
    totalReturn,
    cagr,
    annVol,
    sharpe,
    sortino,
    calmar,
    omega,
    maxDrawdown: maxDd,
    winRate,
    profitFactor,
    annTurnover,
    totalCostPct: totalCost,
    infoRatio,
  };
}

/**
 * Pure, look-ahead-free vectorized backtester.
 * Strict causal lag: target weight computed at close t-1 earns bar t's return.
 */
export function runScriptBacktest(params: {
  dates: string[];
  returns: number[]; // simple or log returns aligned to dates (length N)
  signal: number[]; // evaluated formula series aligned to dates (length N)
  regimes?: (number | null)[];
  causalVolAnn?: (number | null | undefined)[];
  config?: Partial<ScriptBacktestConfig>;
}): ScriptBacktestResult {
  const cfg: ScriptBacktestConfig = { ...DEFAULT_SCRIPT_BACKTEST_CONFIG, ...params.config };
  const n = Math.min(params.dates.length, params.returns.length, params.signal.length);
  const dates = params.dates.slice(0, n);
  const rets = params.returns.slice(0, n).map((r) => (Number.isFinite(r) ? r : 0));
  const sig = params.signal.slice(0, n);
  const volSeries = params.causalVolAnn && params.causalVolAnn.length >= n
    ? params.causalVolAnn.slice(0, n).map((v) => (typeof v === 'number' && Number.isFinite(v) && v > 0.02 ? v : NaN))
    : computeCausalVol(rets, 21);
  const maxRegimeState = params.regimes
    ? params.regimes.reduce<number>((mx, r) => (r !== null && r > mx ? r : mx), 2)
    : 2;

  const costRate = clamp(cfg.costBps, 0, 50) / 10_000;
  const lMax = Math.max(0.1, Math.min(5, cfg.maxLeverage));
  const scale = Math.max(1e-6, cfg.signalScale);
  const targetVol = clamp(cfg.targetVolAnn, 0.02, 1.0);

  // Step 1: Compute target weight strictly from information available at close t
  const targetWeights = new Array<number>(n).fill(0);
  let prevTarget = 0;

  for (let t = 0; t < n; t++) {
    const s = sig[t];
    const reg = params.regimes?.[t] ?? null;
    const gatedOut =
      (cfg.regimeGate === 'FLAT_IN_STRESS' && reg === maxRegimeState) ||
      (cfg.regimeGate === 'LOW_NORMAL_ONLY' && reg !== null && reg >= maxRegimeState);

    let w = 0;
    if (!gatedOut && Number.isFinite(s)) {
      if (cfg.sizingMode === 'BINARY_LONG_FLAT') {
        if (s > cfg.entryThreshold) w = 1;
        else if (prevTarget > 0 && s > cfg.exitThreshold) w = 1;
        else w = 0;
      } else if (cfg.sizingMode === 'BINARY_LONG_SHORT') {
        if (s > cfg.upperThreshold) w = 1;
        else if (s < cfg.lowerThreshold) w = -1;
        else w = 0;
      } else {
        const rawTanh = Math.tanh(s / scale);
        if (cfg.useVolScaling) {
          const v = volSeries[t];
          const volFactor = Number.isFinite(v) && v > 0.02 ? targetVol / v : 1;
          w = clamp(rawTanh * volFactor, -lMax, lMax);
        } else {
          w = clamp(rawTanh, -1, 1);
        }
      }
    }
    targetWeights[t] = w;
    prevTarget = w;
  }

  // Step 2: Strict t-1 execution lag: pos[t] = targetWeights[t-1] earns rets[t]
  const positions = new Array<number>(n).fill(0);
  const turnovers = new Array<number>(n).fill(0);
  const dailyCosts = new Array<number>(n).fill(0);
  const dailyStratReturns = new Array<number>(n).fill(0);
  const equityCurve = new Array<number>(n).fill(1);
  const bhEquityCurve = new Array<number>(n).fill(1);
  const drawdownPct = new Array<number>(n).fill(0);
  const bhDrawdownPct = new Array<number>(n).fill(0);

  let eq = 1.0;
  let peak = 1.0;
  let bhEq = 1.0;
  let bhPeak = 1.0;

  for (let t = 0; t < n; t++) {
    const pos = t > 0 ? targetWeights[t - 1] : 0;
    const prevPos = t > 0 ? positions[t - 1] : 0;
    const to = Math.abs(pos - prevPos);
    const cost = to * costRate;
    const stratRet = pos * rets[t] - cost;

    positions[t] = pos;
    turnovers[t] = to;
    dailyCosts[t] = cost;
    dailyStratReturns[t] = stratRet;

    eq *= 1 + stratRet;
    if (eq > peak) peak = eq;
    equityCurve[t] = eq;
    drawdownPct[t] = peak > 0 ? (eq - peak) / peak : 0;

    bhEq *= 1 + rets[t];
    if (bhEq > bhPeak) bhPeak = bhEq;
    bhEquityCurve[t] = bhEq;
    bhDrawdownPct[t] = bhPeak > 0 ? (bhEq - bhPeak) / bhPeak : 0;
  }

  const isFrac = clamp(cfg.isFraction, 0.5, 0.9);
  const oosSplitIndex = n >= 4 ? Math.max(1, Math.min(n - 1, Math.floor(n * isFrac))) : n;
  const oosSplitDate = oosSplitIndex < n ? dates[oosSplitIndex] : null;

  const full = computeBacktestMetrics(dailyStratReturns, rets, dailyCosts, turnovers);
  const inSample = computeBacktestMetrics(
    dailyStratReturns.slice(0, oosSplitIndex),
    rets.slice(0, oosSplitIndex),
    dailyCosts.slice(0, oosSplitIndex),
    turnovers.slice(0, oosSplitIndex),
  );
  const outOfSample = computeBacktestMetrics(
    dailyStratReturns.slice(oosSplitIndex),
    rets.slice(oosSplitIndex),
    dailyCosts.slice(oosSplitIndex),
    turnovers.slice(oosSplitIndex),
  );
  const buyAndHold = computeBacktestMetrics(rets, rets, new Array<number>(n).fill(0), new Array<number>(n).fill(0));

  const oosDegradationAlert =
    inSample.nBars >= 20 &&
    outOfSample.nBars >= 20 &&
    inSample.sharpe > 0.5 &&
    outOfSample.sharpe < inSample.sharpe * 0.4;

  let latestSignal: number | null = null;
  for (let i = n - 1; i >= 0; i--) {
    if (Number.isFinite(sig[i])) {
      latestSignal = sig[i];
      break;
    }
  }
  const latestWeight = n > 0 ? targetWeights[n - 1] : 0;

  return {
    dates,
    signal: sig,
    targetWeights,
    positions,
    dailyStratReturns,
    dailyBhReturns: rets,
    dailyCosts,
    equityCurve,
    bhEquityCurve,
    drawdownPct,
    bhDrawdownPct,
    oosSplitIndex,
    oosSplitDate,
    full,
    inSample,
    outOfSample,
    buyAndHold,
    oosDegradationAlert,
    latestSignal,
    latestWeight,
  };
}
