import type { HistoryResponse, Interval, PriceMode } from './types';
import {
  ALL_CANDLE_INTERVALS,
  INTERVAL_DEFAULT_RANGE,
  clampRegimeCount,
  computeMarkovTransitionsDynamic,
  defaultVolWindowForInterval,
  periodsPerYearForInterval,
  type CandleDurationRegimeSummary,
} from './regimes';
import { classifyVolatilityRegimes, closeToCloseVol, yangZhangVol } from './volatility';

export function selectClosesForMode(history: HistoryResponse, priceMode: PriceMode): number[] {
  return history.bars.map((b) =>
    priceMode === 'nominal'
      ? b.close
      : priceMode === 'totalReturn'
        ? b.totalReturnIndex
        : b.splitAdjClose,
  );
}

/**
 * Fit a K-state log-volatility GMM and K×K Markov transition matrix for one candle duration.
 * Uses interval-specific annualization (`periodsPerYearForInterval`) and rolling window.
 */
export function computeRegimeSummaryForHistory(
  interval: Interval,
  history: HistoryResponse,
  regimeCount: number,
  priceMode: PriceMode,
): CandleDurationRegimeSummary {
  const kStates = clampRegimeCount(regimeCount);
  const periodsPerYear = periodsPerYearForInterval(interval);
  const range = history.meta?.range ?? INTERVAL_DEFAULT_RANGE[interval];
  const bars = history.bars ?? [];
  const barCount = bars.length;

  if (barCount < Math.max(12, kStates * 2)) {
    return {
      interval,
      range,
      periodsPerYear,
      barCount,
      validRegimeBars: 0,
      currentRegime: null,
      latestVol: null,
      persistenceProb: null,
      meanVols: [],
      occupancy: new Array(kStates).fill(0),
      counts: new Array(kStates).fill(0),
      transitionProbs: Array.from({ length: kStates }, () => new Array(kStates).fill(0)),
      status: 'insufficient',
      error: `Only ${barCount} bars available`,
    };
  }

  const closes = selectClosesForMode(history, priceMode);
  const win = Math.min(defaultVolWindowForInterval(interval), Math.max(5, Math.floor(barCount / 4)));
  const yz = yangZhangVol(bars, win, periodsPerYear);
  const c2c = closeToCloseVol(closes, win, periodsPerYear);
  const volSeries = yz.map((v, i) => (v !== null && Number.isFinite(v) && v > 0 ? v : c2c[i]));

  const reg = classifyVolatilityRegimes(volSeries, kStates);
  const validRegimeBars = reg.counts.reduce((sum, c) => sum + c, 0);

  if (validRegimeBars === 0) {
    return {
      interval,
      range,
      periodsPerYear,
      barCount,
      validRegimeBars: 0,
      currentRegime: null,
      latestVol: null,
      persistenceProb: null,
      meanVols: reg.means,
      occupancy: new Array(kStates).fill(0),
      counts: reg.counts,
      transitionProbs: Array.from({ length: kStates }, () => new Array(kStates).fill(0)),
      status: 'insufficient',
      error: 'Insufficient valid vol windows',
    };
  }

  const markov = computeMarkovTransitionsDynamic(reg.regimes, kStates);
  let currentRegime: number | null = null;
  let latestVol: number | null = null;
  for (let i = bars.length - 1; i >= 0; i--) {
    if (currentRegime === null && reg.regimes[i] !== null) currentRegime = reg.regimes[i];
    if (latestVol === null && volSeries[i] !== null && Number.isFinite(volSeries[i]!)) latestVol = volSeries[i];
    if (currentRegime !== null && latestVol !== null) break;
  }

  const persistenceProb =
    currentRegime !== null && currentRegime >= 0 && currentRegime < kStates
      ? markov.probs[currentRegime]?.[currentRegime] ?? null
      : null;

  const occupancy = reg.counts.map((c) => (validRegimeBars > 0 ? c / validRegimeBars : 0));

  return {
    interval,
    range,
    periodsPerYear,
    barCount,
    validRegimeBars,
    currentRegime,
    latestVol,
    persistenceProb,
    meanVols: reg.means,
    occupancy,
    counts: reg.counts,
    transitionProbs: markov.probs,
    status: 'ok',
  };
}

/** Compute placeholder loading rows for every unique candle duration. */
export function buildInitialMultiDurationSummaries(regimeCount: number): CandleDurationRegimeSummary[] {
  const kStates = clampRegimeCount(regimeCount);
  return ALL_CANDLE_INTERVALS.map((interval) => ({
    interval,
    range: INTERVAL_DEFAULT_RANGE[interval],
    periodsPerYear: periodsPerYearForInterval(interval),
    barCount: 0,
    validRegimeBars: 0,
    currentRegime: null,
    latestVol: null,
    persistenceProb: null,
    meanVols: [],
    occupancy: new Array(kStates).fill(0),
    counts: new Array(kStates).fill(0),
    transitionProbs: Array.from({ length: kStates }, () => new Array(kStates).fill(0)),
    status: 'loading',
  }));
}
