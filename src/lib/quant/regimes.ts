import { Interval, Range, ThemeMode } from './types';

export const MIN_REGIMES = 2;
export const MAX_REGIMES = 8;
export const DEFAULT_REGIME_COUNT = 4;

export const REGIME_COUNT_OPTIONS: readonly number[] = [2, 3, 4, 5, 6, 7, 8];

export const ALL_CANDLE_INTERVALS: readonly Interval[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '1d',
  '1wk',
  '1mo',
];

/** Default fetch range sized so each candle duration returns enough bars for GMM regime modeling. */
export const INTERVAL_DEFAULT_RANGE: Record<Interval, Range> = {
  '1m': '5d',
  '5m': '1mo',
  '15m': '1mo',
  '1h': '6mo',
  '1d': '2y',
  '1wk': '5y',
  '1mo': 'max',
};

/**
 * Annualization factor (bars per trading year) for each supported candle duration.
 * Based on standard 252 trading days/year and a 6.5h (390m) US equity cash session.
 */
export function periodsPerYearForInterval(interval: Interval): number {
  switch (interval) {
    case '1m':
      return 252 * 390; // 98,280
    case '5m':
      return 252 * 78; // 19,656
    case '15m':
      return 252 * 26; // 6,552
    case '1h':
      return 252 * 6.5; // 1,638
    case '1d':
      return 252;
    case '1wk':
      return 52;
    case '1mo':
      return 12;
  }
}

/** Short human-readable unit suffix for half-lives / horizons on a given candle duration. */
export function intervalBarUnit(interval: Interval): string {
  switch (interval) {
    case '1m':
      return 'm';
    case '5m':
      return '×5m';
    case '15m':
      return '×15m';
    case '1h':
      return 'h';
    case '1d':
      return 'd';
    case '1wk':
      return 'w';
    case '1mo':
      return 'mo';
  }
}

/** Rolling volatility window length appropriate to each candle duration. */
export function defaultVolWindowForInterval(interval: Interval): number {
  switch (interval) {
    case '1m':
      return 30;
    case '5m':
      return 24;
    case '15m':
      return 20;
    case '1h':
      return 21;
    case '1d':
      return 21;
    case '1wk':
      return 12;
    case '1mo':
      return 6;
  }
}

export function clampRegimeCount(n: unknown): number {
  const num = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(num)) return DEFAULT_REGIME_COUNT;
  return Math.max(MIN_REGIMES, Math.min(MAX_REGIMES, Math.round(num)));
}

/**
 * Distinct high-contrast color palettes ordered by regime index (0 = lowest vol, K-1 = highest vol).
 * Every state index receives a unique hue across all supported regime counts (2–8).
 */
const DARK_REGIME_PALETTE: readonly string[] = [
  '#10B981', // 0: emerald
  '#22B8CF', // 1: cyan
  '#3B82F6', // 2: blue
  '#A78BFA', // 3: violet
  '#E5A00D', // 4: amber
  '#F97316', // 5: orange
  '#EC4899', // 6: magenta/pink
  '#F04452', // 7: crimson/rose
];

const LIGHT_REGIME_PALETTE: readonly string[] = [
  '#047857', // 0: emerald
  '#0E7490', // 1: cyan
  '#1D4ED8', // 2: blue
  '#6D28D9', // 3: violet
  '#B4690E', // 4: amber
  '#C2410C', // 5: orange
  '#BE185D', // 6: magenta/pink
  '#C92A3E', // 7: crimson/rose
];

/**
 * Pick well-separated unique palette slots for a given regime count so even K=2 or K=4
 * uses maximally distinct colors spanning low-to-high volatility.
 */
function paletteSlot(state: number, count: number): number {
  const k = clampRegimeCount(count);
  const s = Math.max(0, Math.min(k - 1, Math.round(state)));
  if (k === 2) return s === 0 ? 0 : 7;
  if (k === 3) return [0, 2, 7][s];
  if (k === 4) return [0, 1, 4, 7][s];
  if (k === 5) return [0, 1, 2, 4, 7][s];
  if (k === 6) return [0, 1, 2, 3, 4, 7][s];
  if (k === 7) return [0, 1, 2, 3, 4, 5, 7][s];
  return s;
}

export function getRegimeColor(state: number, count: number = DEFAULT_REGIME_COUNT, theme: ThemeMode = 'dark'): string {
  const palette = theme === 'light' ? LIGHT_REGIME_PALETTE : DARK_REGIME_PALETTE;
  return palette[paletteSlot(state, count)];
}

export function getRegimeColors(count: number = DEFAULT_REGIME_COUNT, theme: ThemeMode = 'dark'): string[] {
  const k = clampRegimeCount(count);
  return Array.from({ length: k }, (_, i) => getRegimeColor(i, k, theme));
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getRegimeTint(
  state: number,
  count: number = DEFAULT_REGIME_COUNT,
  theme: ThemeMode = 'dark',
  emphasized = false,
): string {
  const hex = getRegimeColor(state, count, theme);
  const alpha = emphasized ? (theme === 'light' ? 0.2 : 0.24) : (theme === 'light' ? 0.1 : 0.13);
  return hexToRgba(hex, alpha);
}

/** Pure numeric label formatter for hidden Markov states (e.g. '0', '1', '2', '3'). */
export function formatRegimeLabel(state: number | 'ALL' | null | undefined): string {
  if (state === 'ALL') return 'ALL';
  if (state === null || state === undefined || !Number.isFinite(state)) return '—';
  return String(Math.round(state));
}

export interface MarkovTransitionMatrixDynamic {
  counts: number[][];
  probs: number[][];
  numStates: number;
}

/** Empirical K×K Markov transition matrix P(S_{t+1} = j | S_t = i). */
export function computeMarkovTransitionsDynamic(
  regimes: (number | null)[],
  numStates: number = DEFAULT_REGIME_COUNT,
): MarkovTransitionMatrixDynamic {
  const k = clampRegimeCount(numStates);
  const counts: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let i = 0; i < regimes.length - 1; i++) {
    const a = regimes[i];
    const b = regimes[i + 1];
    if (a !== null && b !== null && a >= 0 && a < k && b >= 0 && b < k) {
      counts[a][b] += 1;
    }
  }
  const probs: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let r = 0; r < k; r++) {
    let rowSum = 0;
    for (let c = 0; c < k; c++) rowSum += counts[r][c];
    if (rowSum > 0) {
      for (let c = 0; c < k; c++) probs[r][c] = counts[r][c] / rowSum;
    }
  }
  return { counts, probs, numStates: k };
}

export interface CandleDurationRegimeSummary {
  interval: Interval;
  range: Range;
  periodsPerYear: number;
  barCount: number;
  validRegimeBars: number;
  currentRegime: number | null;
  latestVol: number | null;
  persistenceProb: number | null;
  meanVols: number[];
  occupancy: number[]; // fraction in each state [0..1]
  counts: number[];
  transitionProbs: number[][];
  status: 'ok' | 'loading' | 'error' | 'insufficient';
  error?: string;
}
