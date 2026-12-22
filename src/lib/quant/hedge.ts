import { blackScholesGreeks, timeToExpiryYears } from './options';
import { mean, normalInvCdf, stdDev } from './stats';
import type { StrategyLeg } from './strategy';
import type { OHLCVBar } from './types';

export type HedgePresetKey =
  | 'long_atm_straddle'
  | 'short_25d_strangle'
  | 'delta_neutral_25d_rr'
  | 'jade_lizard'
  | 'long_atm_call';

export type RebalanceRuleId = 'fixed' | 'delta_band' | 'whalley_wilmott' | 'unhedged';

export type SimulationDynamics = 'gbm' | 'garch' | 'merton_jump';

export type IvPathMode = 'constant' | 'ewma_tracking' | 'spot_vol_coupling';

export interface HedgeLeg {
  id: string;
  type: 'call' | 'put';
  side: 'long' | 'short';
  strike: number;
  quantity: number; // number of 100-share contracts
  iv: number;
  entryPrice: number;
  expiryYears: number;
}

export interface HedgeSimulationConfig {
  s0: number;
  horizonDays: number;
  periodsPerYear?: number;
  r: number;
  q: number;
  entryIv: number;
  realizedVol: number;
  legs: HedgeLeg[];
  slippageBps: number; // one-way proportional cost in bps (e.g. 5 = 0.0005)
  fixedStepBars: number; // k in {1, 2, 5}
  deltaBandThreshold: number; // delta per contract equivalent (default 0.10)
  riskAversionGamma: number; // Whalley-Wilmott gamma_a
  ivPathMode: IvPathMode;
  spotVolBeta: number; // beta_sv in spot-vol coupling
  ewmaLambda?: number;
  dynamics?: SimulationDynamics;
  garchParams?: {
    omega: number;
    alpha: number;
    beta: number;
    initialVar?: number;
  };
  mertonParams?: {
    lambdaJ: number; // jumps per year
    muJ: number; // mean log jump
    sigmaJ: number; // jump log vol
  };
  numPaths?: number;
}

export interface HedgeStepPoint {
  step: number;
  label: string;
  spot: number;
  tauYears: number;
  impliedVol: number;
  optionValue: number;
  optionDelta: number; // aggregate share delta
  optionGamma: number; // aggregate dDelta/dS
  sharesHeld: number; // post-trade hedge shares h_t
  preTradeNetDelta: number;
  bandHalfWidth: number; // ± band in shares (0 for fixed/unhedged)
  tradeShares: number; // h_t - h_{t-1}
  tradeAction: 'BUY' | 'SELL' | 'HOLD';
  optionMtmPnL: number;
  stockTradingPnL: number;
  financingCarry: number;
  transactionCost: number;
  stepNetPnL: number;
  cumOptionMtmPnL: number;
  cumStockTradingPnL: number;
  cumFinancingCarry: number;
  cumTransactionCost: number;
  cumNetPnL: number;
  // Greek attribution for step
  gammaCapture: number;
  thetaCarry: number;
  vegaVannaPnL: number;
  residualPnL: number;
  cumGammaCapture: number;
  cumThetaCarry: number;
  cumVegaVannaPnL: number;
  cumResidualPnL: number;
}

export interface RulePathResult {
  ruleId: RebalanceRuleId;
  ruleLabel: string;
  steps: HedgeStepPoint[];
  totalNetPnL: number;
  totalOptionMtmPnL: number;
  totalStockTradingPnL: number;
  totalFinancingCarry: number;
  totalTransactionCost: number;
  totalGammaCapture: number;
  totalThetaCarry: number;
  totalVegaVannaPnL: number;
  totalResidualPnL: number;
  rebalanceCount: number;
  shareTurnoverNotional: number;
  maxDrawdown: number;
  gammaThetaRatio: number;
  hedgingErrorStdDev: number; // std dev of step net P&L
  realizedPathVol: number; // annualized realized vol along path
}

export interface HorseraceSummaryRow {
  ruleId: RebalanceRuleId;
  ruleLabel: string;
  totalNetPnL: number;
  hedgingErrorStdDev: number;
  rebalanceCount: number;
  shareTurnoverNotional: number;
  costDrag: number;
  maxDrawdown: number;
  gammaThetaRatio: number;
}

export interface HedgePathRun {
  labels: string[];
  spots: number[];
  realizedVol: number;
  entryIv: number;
  rules: Record<RebalanceRuleId, RulePathResult>;
  horserace: HorseraceSummaryRow[];
}

export interface McRuleAggregate {
  ruleId: RebalanceRuleId;
  ruleLabel: string;
  terminalPnLs: number[];
  meanPnL: number;
  medianPnL: number;
  stdDevPnL: number;
  skewness: number;
  p05: number;
  p95: number;
  cvar95: number; // mean of worst 5%
  meanRebalances: number;
  meanTurnoverNotional: number;
  meanCostDrag: number;
  meanMaxDrawdown: number;
  meanGammaCapture: number;
  meanThetaCarry: number;
  meanGammaThetaRatio: number;
}

export interface HistogramBucket {
  binCenter: number;
  binLow: number;
  binHigh: number;
  count: number;
  density: number;
}

export interface HedgeMonteCarloResult {
  numPaths: number;
  horizonDays: number;
  dynamics: SimulationDynamics;
  rules: Record<RebalanceRuleId, McRuleAggregate>;
  horserace: HorseraceSummaryRow[];
  samplePath: HedgePathRun;
  histograms: Record<RebalanceRuleId, HistogramBucket[]>;
}

const CONTRACT_MULTIPLIER = 100;

/**
 * Analytical Black-Scholes strike solver for a target absolute delta.
 * Uses N(d1) = target * exp(qT) for calls, N(-d1) = target * exp(qT) for puts.
 */
export function strikeForDelta(
  type: 'call' | 'put',
  targetAbsDelta: number,
  S0: number,
  T: number,
  r: number,
  sigma: number,
  q = 0,
): number {
  const s = Math.max(S0, 1e-6);
  const t = Math.max(T, 1 / 3650);
  const vol = Math.max(sigma, 0.005);
  const discQ = Math.exp(-q * t);
  const prob = Math.max(0.01, Math.min(0.99, targetAbsDelta / Math.max(discQ, 1e-6)));
  const d1 = type === 'call' ? normalInvCdf(prob) : -normalInvCdf(prob);
  const exponent = (r - q + 0.5 * vol * vol) * t - d1 * vol * Math.sqrt(t);
  return Math.max(1e-4, s * Math.exp(exponent));
}

function roundStrikeOptional(strike: number, roundToTick: boolean): number {
  if (!roundToTick) return strike;
  if (strike >= 200) return Math.round(strike / 2.5) * 2.5;
  if (strike >= 50) return Math.round(strike);
  return Math.round(strike * 2) / 2;
}

export function buildHedgePresetLegs(
  preset: HedgePresetKey,
  S0: number,
  horizonDays: number,
  r: number,
  sigma: number,
  q = 0,
  periodsPerYear = 252,
  roundToTick = false,
): HedgeLeg[] {
  const T = Math.max(horizonDays / periodsPerYear, 1 / 3650);
  const vol = Math.max(sigma, 0.02);

  const mkLeg = (
    id: string,
    type: 'call' | 'put',
    side: 'long' | 'short',
    strike: number,
    quantity = 1,
  ): HedgeLeg => {
    const k = roundStrikeOptional(strike, roundToTick);
    const bs = blackScholesGreeks(type, S0, k, T, r, vol, q);
    return {
      id,
      type,
      side,
      strike: k,
      quantity,
      iv: vol,
      entryPrice: Math.max(0.0001, bs.price),
      expiryYears: T,
    };
  };

  if (preset === 'long_atm_straddle') {
    return [
      mkLeg('atm-call', 'call', 'long', S0, 1),
      mkLeg('atm-put', 'put', 'long', S0, 1),
    ];
  }
  if (preset === 'short_25d_strangle') {
    const kPut = strikeForDelta('put', 0.25, S0, T, r, vol, q);
    const kCall = strikeForDelta('call', 0.25, S0, T, r, vol, q);
    return [
      mkLeg('p25', 'put', 'short', kPut, 1),
      mkLeg('c25', 'call', 'short', kCall, 1),
    ];
  }
  if (preset === 'delta_neutral_25d_rr') {
    const kPut = strikeForDelta('put', 0.25, S0, T, r, vol, q);
    const kCall = strikeForDelta('call', 0.25, S0, T, r, vol, q);
    return [
      mkLeg('c25-long', 'call', 'long', kCall, 1),
      mkLeg('p25-short', 'put', 'short', kPut, 1),
    ];
  }
  if (preset === 'jade_lizard') {
    const kPut = strikeForDelta('put', 0.25, S0, T, r, vol, q);
    const kCallShort = strikeForDelta('call', 0.30, S0, T, r, vol, q);
    const kCallLong = strikeForDelta('call', 0.15, S0, T, r, vol, q);
    return [
      mkLeg('p25-short', 'put', 'short', kPut, 1),
      mkLeg('c30-short', 'call', 'short', kCallShort, 1),
      mkLeg('c15-long', 'call', 'long', kCallLong, 1),
    ];
  }
  // long_atm_call
  return [mkLeg('atm-call', 'call', 'long', S0, 1)];
}

/**
 * Convert StrategyLeg[] imported from STRAT workspace into HedgeLeg[] anchored to S0.
 */
export function convertStrategyLegsToHedgeLegs(
  strategyLegs: StrategyLeg[],
  S0: number,
  fallbackHorizonDays: number,
  r: number,
  q: number,
  periodsPerYear = 252,
): HedgeLeg[] {
  const fallbackT = Math.max(fallbackHorizonDays / periodsPerYear, 1 / 3650);
  return strategyLegs.map((leg, idx) => {
    const expT = leg.expiration ? timeToExpiryYears(leg.expiration) : fallbackT;
    const iv = Math.max(0.03, leg.iv || 0.25);
    const T = Number.isFinite(expT) && expT > 1 / 3650 ? expT : fallbackT;
    const price = blackScholesGreeks(leg.type, S0, leg.strike, T, r, iv, q).price;
    return {
      id: leg.id || `imported-${idx}`,
      type: leg.type,
      side: leg.side,
      strike: leg.strike,
      quantity: Math.max(1, leg.quantity),
      iv,
      entryPrice: Math.max(0.0001, price),
      expiryYears: T,
    };
  });
}

interface BookEval {
  value: number;
  delta: number; // share-equiv
  gamma: number; // dDelta / dS
  theta: number; // $ / year
  vegaSum: number; // Σ sign*Q*100 * vega_j * dSigma_j (computed in step)
  legPrices: number[];
  legVegas: number[];
  legVannasPerUnitVol: number[];
}

function evaluateBook(
  legs: HedgeLeg[],
  spot: number,
  elapsedYears: number,
  r: number,
  q: number,
  legVols: number[],
): BookEval {
  let value = 0;
  let delta = 0;
  let gamma = 0;
  let theta = 0;
  const legPrices: number[] = [];
  const legVegas: number[] = [];
  const legVannasPerUnitVol: number[] = [];

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const sign = leg.side === 'long' ? 1 : -1;
    const mult = sign * leg.quantity * CONTRACT_MULTIPLIER;
    const tau = Math.max(0, leg.expiryYears - elapsedYears);
    const vol = Math.max(0.005, legVols[i] ?? leg.iv);

    if (tau <= 1e-7) {
      const intrinsic =
        leg.type === 'call' ? Math.max(0, spot - leg.strike) : Math.max(0, leg.strike - spot);
      const itmDelta =
        leg.type === 'call'
          ? spot > leg.strike ? 1 : spot < leg.strike ? 0 : 0.5
          : spot < leg.strike ? -1 : spot > leg.strike ? 0 : -0.5;
      value += mult * intrinsic;
      delta += mult * itmDelta;
      legPrices.push(intrinsic);
      legVegas.push(0);
      legVannasPerUnitVol.push(0);
    } else {
      const g = blackScholesGreeks(leg.type, spot, leg.strike, tau, r, vol, q);
      value += mult * g.price;
      delta += mult * g.delta;
      gamma += mult * g.gamma;
      theta += mult * g.theta;
      legPrices.push(g.price);
      legVegas.push(mult * g.vega);
      // options.ts scales vanna by 0.01 (per 1% IV move); multiply by 100 for per-1.0 vol
      legVannasPerUnitVol.push(mult * g.vanna * 100);
    }
  }

  return { value, delta, gamma, theta, vegaSum: 0, legPrices, legVegas, legVannasPerUnitVol };
}

function evolveLegVols(
  legs: HedgeLeg[],
  spot: number,
  s0: number,
  prevVols: number[],
  ewmaVar: number,
  mode: IvPathMode,
  spotVolBeta: number,
  atmBaseIv: number,
): number[] {
  if (mode === 'constant') {
    return legs.map((l) => Math.max(0.05, l.iv));
  }
  if (mode === 'ewma_tracking') {
    const ewmaVol = Math.sqrt(Math.max(0.0025, ewmaVar));
    return legs.map((l) => {
      const skewSpread = l.iv - atmBaseIv;
      return Math.max(0.05, Math.min(3.0, ewmaVol + skewSpread));
    });
  }
  // spot_vol_coupling: sigma_t = max(0.05, sigma_0 + beta_sv * ln(S_t / S_0))
  const logMoneyness = spot > 0 && s0 > 0 ? Math.log(spot / s0) : 0;
  return legs.map((l, idx) => {
    const base = prevVols.length > idx ? l.iv : l.iv;
    return Math.max(0.05, Math.min(3.0, base + spotVolBeta * logMoneyness));
  });
}

function computeRuleLabel(ruleId: RebalanceRuleId, cfg: HedgeSimulationConfig): string {
  switch (ruleId) {
    case 'fixed':
      return `Fixed ${cfg.fixedStepBars}-Bar`;
    case 'delta_band':
      return `Delta-Band (±${cfg.deltaBandThreshold.toFixed(2)}Δ)`;
    case 'whalley_wilmott':
      return 'Whalley-Wilmott';
    case 'unhedged':
      return 'Unhedged';
  }
}

/**
 * Simulates all 4 competing delta-hedging rules simultaneously on a single spot path.
 * Preserves exact step-by-step and cumulative accounting conservation:
 *   Net Hedged P&L === Option MTM P&L + Stock Trading P&L + Financing Carry - Transaction Costs
 */
export function simulateHedgePath(
  spots: number[],
  labels: string[],
  config: HedgeSimulationConfig,
): HedgePathRun {
  const n = spots.length;
  const periodsPerYear = config.periodsPerYear ?? 252;
  const dt = 1 / periodsPerYear;
  const s0 = Math.max(1e-6, spots[0] ?? config.s0);
  const legs = config.legs.length > 0
    ? config.legs
    : buildHedgePresetLegs('long_atm_straddle', s0, Math.max(1, n - 1), config.r, config.entryIv, config.q, periodsPerYear);

  const kappa = Math.max(0, config.slippageBps) / 10000;
  const r = config.r;
  const q = config.q;
  const ewmaLam = config.ewmaLambda ?? 0.94;
  const baseContracts = Math.max(1, Math.max(...legs.map((l) => l.quantity)));
  const unitShares = baseContracts * CONTRACT_MULTIPLIER;
  const deltaBandShares = Math.max(0, config.deltaBandThreshold) * unitShares;
  const gammaA = Math.max(1e-6, config.riskAversionGamma);
  const maxExpiryYears = Math.max(...legs.map((l) => l.expiryYears));

  // Pre-compute spot path realized volatility
  const logRets: number[] = [];
  for (let i = 1; i < n; i++) {
    if (spots[i] > 0 && spots[i - 1] > 0) {
      logRets.push(Math.log(spots[i] / spots[i - 1]));
    }
  }
  const realizedPathVol = logRets.length >= 2 ? stdDev(logRets) * Math.sqrt(periodsPerYear) : 0;

  // Evolve spot, IVs, and book evaluations once across the path (shared across all 4 rules!)
  const volSeries: number[][] = [];
  const bookEvals: BookEval[] = [];
  let ewmaVar = config.entryIv * config.entryIv;

  for (let t = 0; t < n; t++) {
    const s = Math.max(1e-6, spots[t]);
    if (t > 0) {
      const prevS = Math.max(1e-6, spots[t - 1]);
      const lr = Math.log(s / prevS);
      const annVarInst = (lr * lr) / dt;
      ewmaVar = ewmaLam * ewmaVar + (1 - ewmaLam) * annVarInst;
    }
    const legVols = evolveLegVols(
      legs,
      s,
      s0,
      t > 0 ? volSeries[t - 1] : legs.map((l) => l.iv),
      ewmaVar,
      config.ivPathMode,
      config.spotVolBeta,
      config.entryIv,
    );
    volSeries.push(legVols);
    bookEvals.push(evaluateBook(legs, s, t * dt, r, q, legVols));
  }

  const ruleIds: RebalanceRuleId[] = ['fixed', 'delta_band', 'whalley_wilmott', 'unhedged'];
  const rules = {} as Record<RebalanceRuleId, RulePathResult>;

  for (const ruleId of ruleIds) {
    const stepPoints: HedgeStepPoint[] = [];
    const eval0 = bookEvals[0];

    let hPrev = ruleId === 'unhedged' ? 0 : -eval0.delta;
    let cumOptionMtm = 0;
    let cumStockTrading = 0;
    let cumCarry = 0;
    let cumCost = 0;
    let cumGamma = 0;
    let cumTheta = 0;
    let cumVegaVanna = 0;
    let cumResidual = 0;
    let cashBalance = -(eval0.value + hPrev * s0); // Self-financing initial account (Pi_0 = 0)
    let rebalanceCount = 0;
    let shareTurnoverNotional = 0;
    let peakEquity = 0;
    let maxDrawdown = 0;
    const stepPnLs: number[] = [];

    stepPoints.push({
      step: 0,
      label: labels[0] ?? 'T+0',
      spot: s0,
      tauYears: maxExpiryYears,
      impliedVol: mean(volSeries[0]),
      optionValue: eval0.value,
      optionDelta: eval0.delta,
      optionGamma: eval0.gamma,
      sharesHeld: hPrev,
      preTradeNetDelta: eval0.delta + hPrev,
      bandHalfWidth: ruleId === 'delta_band' ? deltaBandShares : 0,
      tradeShares: 0,
      tradeAction: 'HOLD',
      optionMtmPnL: 0,
      stockTradingPnL: 0,
      financingCarry: 0,
      transactionCost: 0,
      stepNetPnL: 0,
      cumOptionMtmPnL: 0,
      cumStockTradingPnL: 0,
      cumFinancingCarry: 0,
      cumTransactionCost: 0,
      cumNetPnL: 0,
      gammaCapture: 0,
      thetaCarry: 0,
      vegaVannaPnL: 0,
      residualPnL: 0,
      cumGammaCapture: 0,
      cumThetaCarry: 0,
      cumVegaVannaPnL: 0,
      cumResidualPnL: 0,
    });

    for (let t = 1; t < n; t++) {
      const sPrev = Math.max(1e-6, spots[t - 1]);
      const sCur = Math.max(1e-6, spots[t]);
      const dS = sCur - sPrev;
      const evalPrev = bookEvals[t - 1];
      const evalCur = bookEvals[t];
      const tauCur = Math.max(0, maxExpiryYears - t * dt);

      // 1. Mark-to-market & carry on positions held from t-1 -> t
      const optionMtmPnL = evalCur.value - evalPrev.value;
      const stockTradingPnL = hPrev * dS;
      const financingCarry =
        cashBalance * (Math.exp(r * dt) - 1) + hPrev * sPrev * (Math.exp(q * dt) - 1);

      // 2. Determine target hedge h_t at close of step t (if not at final settlement t === n - 1 and tau === 0)
      const preTradeNetDelta = evalCur.delta + hPrev;
      let hNext = hPrev;
      let bandHalfWidth = 0;

      const isFinalExpiry = t === n - 1 && tauCur <= 1e-7;
      if (!isFinalExpiry && ruleId !== 'unhedged') {
        if (ruleId === 'fixed') {
          const stepK = Math.max(1, Math.round(config.fixedStepBars));
          if (t % stepK === 0 || t === n - 1) {
            hNext = -evalCur.delta;
          }
        } else if (ruleId === 'delta_band') {
          bandHalfWidth = deltaBandShares;
          if (Math.abs(preTradeNetDelta) > bandHalfWidth) {
            hNext = -evalCur.delta;
          }
        } else if (ruleId === 'whalley_wilmott') {
          // H_t = (3 * exp(-r * tau) * kappa * S_t * Gamma_t^2 / (2 * gamma_a))^(1/3)
          const disc = Math.exp(-r * tauCur);
          const wwArg = (3 * disc * kappa * sCur * evalCur.gamma * evalCur.gamma) / (2 * gammaA);
          bandHalfWidth = Math.cbrt(Math.max(0, wwArg));
          if (preTradeNetDelta > bandHalfWidth) {
            // Bring net delta down to +H_t
            hNext = bandHalfWidth - evalCur.delta;
          } else if (preTradeNetDelta < -bandHalfWidth) {
            // Bring net delta up to -H_t
            hNext = -bandHalfWidth - evalCur.delta;
          }
        }
      }

      const tradeShares = hNext - hPrev;
      const absTrade = Math.abs(tradeShares);
      const traded = absTrade > 1e-6;
      const transactionCost = traded ? kappa * absTrade * sCur : 0;
      const tradeAction: 'BUY' | 'SELL' | 'HOLD' = !traded
        ? 'HOLD'
        : tradeShares > 0
          ? 'BUY'
          : 'SELL';

      if (traded) {
        rebalanceCount += 1;
        shareTurnoverNotional += absTrade * sCur;
      }

      // Update cash account and cumulative P&L
      cashBalance = cashBalance + financingCarry - tradeShares * sCur - transactionCost;
      const stepNetPnL = optionMtmPnL + stockTradingPnL + financingCarry - transactionCost;
      stepPnLs.push(stepNetPnL);

      cumOptionMtm += optionMtmPnL;
      cumStockTrading += stockTradingPnL;
      cumCarry += financingCarry;
      cumCost += transactionCost;
      const cumNetPnL = cumOptionMtm + cumStockTrading + cumCarry - cumCost;

      if (cumNetPnL > peakEquity) peakEquity = cumNetPnL;
      const dd = cumNetPnL - peakEquity;
      if (dd < maxDrawdown) maxDrawdown = dd;

      // 3. Analytical Greek Attribution for step t
      const gammaCapture = 0.5 * evalPrev.gamma * dS * dS;
      const thetaCarry = evalPrev.theta * dt;
      let vegaVannaPnL = 0;
      for (let j = 0; j < legs.length; j++) {
        const dSigma = volSeries[t][j] - volSeries[t - 1][j];
        vegaVannaPnL += evalPrev.legVegas[j] * dSigma + evalPrev.legVannasPerUnitVol[j] * dS * dSigma;
      }
      const residualPnL =
        stepNetPnL - (gammaCapture + thetaCarry + vegaVannaPnL + financingCarry - transactionCost);

      cumGamma += gammaCapture;
      cumTheta += thetaCarry;
      cumVegaVanna += vegaVannaPnL;
      cumResidual += residualPnL;

      stepPoints.push({
        step: t,
        label: labels[t] ?? `T+${t}`,
        spot: sCur,
        tauYears: tauCur,
        impliedVol: mean(volSeries[t]),
        optionValue: evalCur.value,
        optionDelta: evalCur.delta,
        optionGamma: evalCur.gamma,
        sharesHeld: hNext,
        preTradeNetDelta,
        bandHalfWidth,
        tradeShares,
        tradeAction,
        optionMtmPnL,
        stockTradingPnL,
        financingCarry,
        transactionCost,
        stepNetPnL,
        cumOptionMtmPnL: cumOptionMtm,
        cumStockTradingPnL: cumStockTrading,
        cumFinancingCarry: cumCarry,
        cumTransactionCost: cumCost,
        cumNetPnL,
        gammaCapture,
        thetaCarry,
        vegaVannaPnL,
        residualPnL,
        cumGammaCapture: cumGamma,
        cumThetaCarry: cumTheta,
        cumVegaVannaPnL: cumVegaVanna,
        cumResidualPnL: cumResidual,
      });

      hPrev = hNext;
    }

    const totalNetPnL = cumOptionMtm + cumStockTrading + cumCarry - cumCost;
    const gammaThetaRatio =
      Math.abs(cumTheta) > 1e-8 ? Math.abs(cumGamma) / Math.abs(cumTheta) : 0;
    const hedgingErrorStdDev = stepPnLs.length >= 2 ? stdDev(stepPnLs) : 0;

    rules[ruleId] = {
      ruleId,
      ruleLabel: computeRuleLabel(ruleId, config),
      steps: stepPoints,
      totalNetPnL,
      totalOptionMtmPnL: cumOptionMtm,
      totalStockTradingPnL: cumStockTrading,
      totalFinancingCarry: cumCarry,
      totalTransactionCost: cumCost,
      totalGammaCapture: cumGamma,
      totalThetaCarry: cumTheta,
      totalVegaVannaPnL: cumVegaVanna,
      totalResidualPnL: cumResidual,
      rebalanceCount,
      shareTurnoverNotional,
      maxDrawdown,
      gammaThetaRatio,
      hedgingErrorStdDev,
      realizedPathVol,
    };
  }

  const horserace: HorseraceSummaryRow[] = ruleIds.map((id) => {
    const rRes = rules[id];
    return {
      ruleId: id,
      ruleLabel: rRes.ruleLabel,
      totalNetPnL: rRes.totalNetPnL,
      hedgingErrorStdDev: rRes.hedgingErrorStdDev,
      rebalanceCount: rRes.rebalanceCount,
      shareTurnoverNotional: rRes.shareTurnoverNotional,
      costDrag: rRes.totalTransactionCost,
      maxDrawdown: rRes.maxDrawdown,
      gammaThetaRatio: rRes.gammaThetaRatio,
    };
  });

  return {
    labels,
    spots,
    realizedVol: realizedPathVol,
    entryIv: config.entryIv,
    rules,
    horserace,
  };
}

/**
 * Historical path replay on trailing OHLCV bars (supports daily `1d` and intraday `1h`/`15m`).
 */
export function runHistoricalHedgeReplay(
  bars: OHLCVBar[],
  config: Omit<HedgeSimulationConfig, 's0'>,
  startIdx?: number,
): HedgePathRun {
  const safeBars = bars.filter((b) => Number.isFinite(b.splitAdjClose) && b.splitAdjClose > 0);
  const effectiveHorizon = Math.max(2, Math.min(config.horizonDays, Math.max(2, safeBars.length - 1)));
  const sIdx = startIdx !== undefined
    ? Math.max(0, Math.min(safeBars.length - 3, startIdx))
    : Math.max(0, safeBars.length - 1 - effectiveHorizon);
  const eIdx = Math.min(safeBars.length, sIdx + effectiveHorizon + 1);
  const slice = safeBars.slice(sIdx, eIdx);
  const spots = slice.map((b) => b.splitAdjClose);
  const labels = slice.map((b) => b.time);
  const s0 = spots[0] ?? 100;
  const periodsPerYear = config.periodsPerYear ?? 252;
  const actualHorizon = Math.max(1, spots.length - 1);

  // Re-anchor legs cleanly to Day-0 spot s0 if legs were built at a different spot
  const legs = config.legs.map((l) => ({
    ...l,
    expiryYears: l.expiryYears > 0 ? l.expiryYears : actualHorizon / periodsPerYear,
  }));

  return simulateHedgePath(spots, labels, {
    ...config,
    s0,
    horizonDays: actualHorizon,
    periodsPerYear,
    legs,
  });
}

function defaultBoxMuller(rng: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = rng();
    while (v <= 1e-12) v = rng();
    const mag = Math.sqrt(-2 * Math.log(u));
    spare = mag * Math.sin(2 * Math.PI * v);
    return mag * Math.cos(2 * Math.PI * v);
  };
}

function samplePoisson(lambdaDt: number, rng: () => number): number {
  if (lambdaDt <= 0) return 0;
  const L = Math.exp(-lambdaDt);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= Math.max(1e-12, rng());
  } while (p > L && k < 25);
  return k - 1;
}

function generateSyntheticSpotPath(
  config: HedgeSimulationConfig,
  randn: () => number,
  uniformRng: () => number,
): number[] {
  const nSteps = Math.max(2, Math.round(config.horizonDays));
  const periodsPerYear = config.periodsPerYear ?? 252;
  const dt = 1 / periodsPerYear;
  const spots = new Array<number>(nSteps + 1);
  spots[0] = Math.max(1e-6, config.s0);

  const dynamics = config.dynamics ?? 'gbm';
  const r = config.r;
  const q = config.q;
  const sigma = Math.max(0.01, config.realizedVol);

  if (dynamics === 'gbm') {
    const drift = (r - q - 0.5 * sigma * sigma) * dt;
    const volDt = sigma * Math.sqrt(dt);
    for (let t = 1; t <= nSteps; t++) {
      spots[t] = spots[t - 1] * Math.exp(drift + volDt * randn());
    }
    return spots;
  }

  if (dynamics === 'garch') {
    const gp = config.garchParams ?? {
      omega: (sigma * sigma / periodsPerYear) * 0.05,
      alpha: 0.08,
      beta: 0.87,
      initialVar: (sigma * sigma) / periodsPerYear,
    };
    const omega = Math.max(1e-10, gp.omega);
    const alpha = Math.max(0.001, gp.alpha);
    const beta = Math.max(0.01, Math.min(0.995 - alpha, gp.beta));
    let h = Math.max(1e-9, gp.initialVar ?? (sigma * sigma) / periodsPerYear);
    const stepScale = 252 / periodsPerYear;

    for (let t = 1; t <= nSteps; t++) {
      const stepVar = h * stepScale;
      const shock = Math.sqrt(stepVar) * randn();
      const logRet = (r - q) * dt - 0.5 * stepVar + shock;
      spots[t] = spots[t - 1] * Math.exp(logRet);
      const eps = logRet - (r - q) * dt;
      h = Math.max(1e-9, omega + alpha * (eps * eps) / Math.max(stepScale, 1e-6) + beta * h);
    }
    return spots;
  }

  // Merton Jump-Diffusion
  const mp = config.mertonParams ?? { lambdaJ: 2.0, muJ: -0.04, sigmaJ: 0.08 };
  const lambdaJ = Math.max(0, mp.lambdaJ);
  const muJ = mp.muJ;
  const sigmaJ = Math.max(0, mp.sigmaJ);
  const kJ = Math.exp(muJ + 0.5 * sigmaJ * sigmaJ) - 1;
  const drift = (r - q - lambdaJ * kJ - 0.5 * sigma * sigma) * dt;
  const volDt = sigma * Math.sqrt(dt);

  for (let t = 1; t <= nSteps; t++) {
    const nJumps = samplePoisson(lambdaJ * dt, uniformRng);
    let jumpSum = 0;
    for (let j = 0; j < nJumps; j++) {
      jumpSum += muJ + sigmaJ * randn();
    }
    spots[t] = spots[t - 1] * Math.exp(drift + volDt * randn() + jumpSum);
  }
  return spots;
}

function buildTerminalHistogram(values: number[], bins = 24): HistogramBucket[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const minV = sorted[0];
  const maxV = sorted[sorted.length - 1];
  const span = Math.max(1e-6, maxV - minV);
  const bw = span / bins;
  const counts = new Array<number>(bins).fill(0);
  for (const v of values) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((v - minV) / bw)));
    counts[idx] += 1;
  }
  return counts.map((c, i) => ({
    binLow: minV + i * bw,
    binHigh: minV + (i + 1) * bw,
    binCenter: minV + (i + 0.5) * bw,
    count: c,
    density: c / values.length,
  }));
}

function summarizeMcRule(
  ruleId: RebalanceRuleId,
  ruleLabel: string,
  pnls: number[],
  rebs: number[],
  turnovers: number[],
  costs: number[],
  drawdowns: number[],
  gammas: number[],
  thetas: number[],
): McRuleAggregate {
  const n = Math.max(1, pnls.length);
  const sorted = [...pnls].sort((a, b) => a - b);
  const mu = mean(pnls);
  const sd = pnls.length >= 2 ? stdDev(pnls) : 0;
  let m3 = 0;
  for (const v of pnls) m3 += Math.pow(v - mu, 3);
  const skewness = sd > 1e-8 ? (m3 / n) / Math.pow(sd, 3) : 0;

  const p05Idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(0.05 * (sorted.length - 1))));
  const p50Idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(0.5 * (sorted.length - 1))));
  const p95Idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1))));

  const tailCount = Math.max(1, Math.ceil(0.05 * sorted.length));
  const cvar95 = mean(sorted.slice(0, tailCount));
  const meanGamma = mean(gammas);
  const meanTheta = mean(thetas);

  return {
    ruleId,
    ruleLabel,
    terminalPnLs: pnls,
    meanPnL: mu,
    medianPnL: sorted[p50Idx] ?? 0,
    stdDevPnL: sd,
    skewness,
    p05: sorted[p05Idx] ?? 0,
    p95: sorted[p95Idx] ?? 0,
    cvar95,
    meanRebalances: mean(rebs),
    meanTurnoverNotional: mean(turnovers),
    meanCostDrag: mean(costs),
    meanMaxDrawdown: mean(drawdowns),
    meanGammaCapture: meanGamma,
    meanThetaCarry: meanTheta,
    meanGammaThetaRatio: Math.abs(meanTheta) > 1e-8 ? Math.abs(meanGamma) / Math.abs(meanTheta) : 0,
  };
}

function finalizeMcResult(
  config: HedgeSimulationConfig,
  samplePath: HedgePathRun,
  collectors: Record<
    RebalanceRuleId,
    {
      pnls: number[];
      rebs: number[];
      turnovers: number[];
      costs: number[];
      drawdowns: number[];
      gammas: number[];
      thetas: number[];
    }
  >,
): HedgeMonteCarloResult {
  const ruleIds: RebalanceRuleId[] = ['fixed', 'delta_band', 'whalley_wilmott', 'unhedged'];
  const rules = {} as Record<RebalanceRuleId, McRuleAggregate>;
  const histograms = {} as Record<RebalanceRuleId, HistogramBucket[]>;
  const horserace: HorseraceSummaryRow[] = [];

  for (const id of ruleIds) {
    const col = collectors[id];
    const label = computeRuleLabel(id, config);
    const agg = summarizeMcRule(
      id,
      label,
      col.pnls,
      col.rebs,
      col.turnovers,
      col.costs,
      col.drawdowns,
      col.gammas,
      col.thetas,
    );
    rules[id] = agg;
    histograms[id] = buildTerminalHistogram(col.pnls, 24);
    horserace.push({
      ruleId: id,
      ruleLabel: label,
      totalNetPnL: agg.meanPnL,
      hedgingErrorStdDev: agg.stdDevPnL,
      rebalanceCount: agg.meanRebalances,
      shareTurnoverNotional: agg.meanTurnoverNotional,
      costDrag: agg.meanCostDrag,
      maxDrawdown: agg.meanMaxDrawdown,
      gammaThetaRatio: agg.meanGammaThetaRatio,
    });
  }

  return {
    numPaths: collectors.fixed.pnls.length,
    horizonDays: config.horizonDays,
    dynamics: config.dynamics ?? 'gbm',
    rules,
    horserace,
    samplePath,
    histograms,
  };
}

/**
 * Synchronous Monte Carlo delta-hedging distribution engine (deterministic when `rng` is supplied).
 */
export function runHedgeMonteCarloSync(
  config: HedgeSimulationConfig,
  rng: () => number = Math.random,
): HedgeMonteCarloResult {
  const numPaths = Math.max(10, Math.min(2000, config.numPaths ?? 250));
  const nSteps = Math.max(2, Math.round(config.horizonDays));
  const labels = Array.from({ length: nSteps + 1 }, (_, i) => `T+${i}`);
  const randn = defaultBoxMuller(rng);

  const ruleIds: RebalanceRuleId[] = ['fixed', 'delta_band', 'whalley_wilmott', 'unhedged'];
  const collectors = {
    fixed: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    delta_band: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    whalley_wilmott: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    unhedged: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
  };

  let samplePath: HedgePathRun | null = null;
  for (let m = 0; m < numPaths; m++) {
    const spots = generateSyntheticSpotPath(config, randn, rng);
    const run = simulateHedgePath(spots, labels, config);
    if (m === 0) samplePath = run;
    for (const id of ruleIds) {
      const rr = run.rules[id];
      collectors[id].pnls.push(rr.totalNetPnL);
      collectors[id].rebs.push(rr.rebalanceCount);
      collectors[id].turnovers.push(rr.shareTurnoverNotional);
      collectors[id].costs.push(rr.totalTransactionCost);
      collectors[id].drawdowns.push(rr.maxDrawdown);
      collectors[id].gammas.push(rr.totalGammaCapture);
      collectors[id].thetas.push(rr.totalThetaCarry);
    }
  }

  return finalizeMcResult(config, samplePath!, collectors);
}

/**
 * Chunked asynchronous Monte Carlo simulator yielding to the browser event loop every chunkSize paths.
 */
export async function runHedgeMonteCarloAsync(
  config: HedgeSimulationConfig,
  options?: {
    rng?: () => number;
    chunkSize?: number;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number) => void;
  },
): Promise<HedgeMonteCarloResult> {
  const rng = options?.rng ?? Math.random;
  const chunkSize = Math.max(10, options?.chunkSize ?? 50);
  const numPaths = Math.max(10, Math.min(2000, config.numPaths ?? 250));
  const nSteps = Math.max(2, Math.round(config.horizonDays));
  const labels = Array.from({ length: nSteps + 1 }, (_, i) => `T+${i}`);
  const randn = defaultBoxMuller(rng);

  const ruleIds: RebalanceRuleId[] = ['fixed', 'delta_band', 'whalley_wilmott', 'unhedged'];
  const collectors = {
    fixed: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    delta_band: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    whalley_wilmott: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
    unhedged: { pnls: [] as number[], rebs: [] as number[], turnovers: [] as number[], costs: [] as number[], drawdowns: [] as number[], gammas: [] as number[], thetas: [] as number[] },
  };

  let samplePath: HedgePathRun | null = null;
  for (let m = 0; m < numPaths; m++) {
    if (options?.signal?.aborted) {
      throw new Error('Simulation aborted');
    }
    const spots = generateSyntheticSpotPath(config, randn, rng);
    const run = simulateHedgePath(spots, labels, config);
    if (m === 0) samplePath = run;
    for (const id of ruleIds) {
      const rr = run.rules[id];
      collectors[id].pnls.push(rr.totalNetPnL);
      collectors[id].rebs.push(rr.rebalanceCount);
      collectors[id].turnovers.push(rr.shareTurnoverNotional);
      collectors[id].costs.push(rr.totalTransactionCost);
      collectors[id].drawdowns.push(rr.maxDrawdown);
      collectors[id].gammas.push(rr.totalGammaCapture);
      collectors[id].thetas.push(rr.totalThetaCarry);
    }

    if ((m + 1) % chunkSize === 0 && m + 1 < numPaths) {
      options?.onProgress?.(m + 1, numPaths);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  options?.onProgress?.(numPaths, numPaths);
  return finalizeMcResult(config, samplePath!, collectors);
}
