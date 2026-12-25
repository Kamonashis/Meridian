import type { LiveTick, MultiResponse } from './types';
import { pearsonCorrelation, spearmanCorrelation } from './stats';

export type MacroAssetId = 'treasuries' | 'gold' | 'dxy' | 'crude' | 'equities';

export interface MacroAssetDef {
  id: MacroAssetId;
  label: string;
  shortLabel: string;
  symbol: string;
  proxyName: string;
}

/**
 * Canonical global cross-asset macro proxies sharing high liquidity and reliable
 * Yahoo Finance real-time quotes across the 5 core asset classes requested:
 * Treasuries (TLT), Gold (GLD), US Dollar Index (DX-Y.NYB), Crude Oil (CL=F), and Equities (SPY).
 */
export const MACRO_ASSET_CLASSES: readonly MacroAssetDef[] = [
  { id: 'treasuries', label: 'Treasuries', shortLabel: 'UST', symbol: 'TLT', proxyName: '20+Y Treasury ETF' },
  { id: 'gold', label: 'Gold', shortLabel: 'GOLD', symbol: 'GLD', proxyName: 'SPDR Gold Trust' },
  { id: 'dxy', label: 'DXY', shortLabel: 'DXY', symbol: 'DX-Y.NYB', proxyName: 'US Dollar Index' },
  { id: 'crude', label: 'Crude', shortLabel: 'WTI', symbol: 'CL=F', proxyName: 'WTI Crude Futures' },
  { id: 'equities', label: 'Equities', shortLabel: 'EQTY', symbol: 'SPY', proxyName: 'S&P 500 ETF' },
] as const;

export const MACRO_ASSET_SYMBOLS: readonly string[] = MACRO_ASSET_CLASSES.map((a) => a.symbol);

export type CorrelationMethod = 'pearson' | 'spearman';
export type MacroWindow = 30 | 60 | 90;

export interface MacroMatrixNode {
  symbol: string;
  label: string;
  shortLabel: string;
  proxyName: string;
  assetId: MacroAssetId | 'primary';
  isPrimary: boolean;
  livePrice: number | null;
  dayChangePct: number | null;
  isLiveTick: boolean;
  lastTickAt: number | null;
}

export interface MacroPairCard {
  id: MacroAssetId;
  label: string;
  shortLabel: string;
  symbol: string;
  proxyName: string;
  corr: number;
  prevCorr: number | null;
  delta: number | null;
  sampleCount: number;
  regime: 'POSITIVE' | 'INVERSE' | 'NEUTRAL';
  strength: 'STRONG' | 'MODERATE' | 'WEAK';
  sparkline: (number | null)[];
  livePrice: number | null;
  dayChangePct: number | null;
  isLiveTick: boolean;
}

export interface MacroCorrelationSnapshot {
  window: MacroWindow;
  method: CorrelationMethod;
  dates: string[];
  nodes: MacroMatrixNode[];
  /** Current rolling N-day correlation matrix (`nodes.length × nodes.length`). */
  matrix: number[][];
  /** Lagged rolling correlation matrix from ~1 month (21 trading days) prior. */
  prevMatrix: number[][];
  /** Cell-wise change `matrix[i][j] - prevMatrix[i][j]`. */
  deltaMatrix: (number | null)[][];
  /** Valid paired observations in the latest rolling window for each matrix cell. */
  sampleMatrix: number[][];
  /** Rolling correlation time series of primary vs each non-primary macro asset class. */
  primaryRollingSeries: Record<string, (number | null)[]>;
  /** Summary cards for each of the 5 global asset classes relative to primary. */
  primaryCards: MacroPairCard[];
  /** High-level macro regime summary. */
  strongestPos: { label: string; symbol: string; value: number } | null;
  strongestNeg: { label: string; symbol: string; value: number } | null;
  asOfDate: string;
  liveTickCount: number;
  isLive: boolean;
  hasSufficientHistory: boolean;
}

export interface PatchedSeriesResult {
  closes: (number | null)[];
  logReturns: (number | null)[];
  dayChangePct: number | null;
  lastPrice: number | null;
  isLiveTick: boolean;
  lastTickAt: number | null;
}

/**
 * Pure helper: patches the terminal bar (or appends a new trading-day bar) using
 * the latest WebSocket `LiveTick` so rolling 30D log-return correlations react in real time.
 */
export function applyLiveTickToReturnSeries(
  dates: readonly string[],
  rawCloses: readonly (number | null)[],
  rawLogReturns: readonly (number | null)[],
  tick: LiveTick | undefined,
  appendNewDay: boolean,
): PatchedSeriesResult {
  const closes = rawCloses.slice();
  const logReturns = rawLogReturns.slice();

  const hasValidTick = Boolean(tick && Number.isFinite(tick.price) && tick.price > 0);
  const lastHistDate = dates.length > 0 ? dates[dates.length - 1].slice(0, 10) : '';

  if (appendNewDay) {
    const prevClose = closes.length > 0 ? closes[closes.length - 1] : null;
    if (hasValidTick && tick) {
      closes.push(tick.price);
      if (prevClose !== null && prevClose > 0) {
        logReturns.push(Math.log(tick.price / prevClose));
      } else {
        logReturns.push(null);
      }
      return {
        closes,
        logReturns,
        dayChangePct: Number.isFinite(tick.changePct)
          ? tick.changePct
          : prevClose && prevClose > 0
            ? tick.price / prevClose - 1
            : null,
        lastPrice: tick.price,
        isLiveTick: true,
        lastTickAt: tick.receivedAt || tick.timestamp || null,
      };
    }
    closes.push(prevClose);
    logReturns.push(null);
  } else if (hasValidTick && tick && closes.length > 0) {
    const lastIdx = closes.length - 1;
    const tickDate = tick.isoTime ? tick.isoTime.slice(0, 10) : lastHistDate;
    if (!lastHistDate || tickDate >= lastHistDate) {
      closes[lastIdx] = tick.price;
      const prevClose = lastIdx > 0 ? closes[lastIdx - 1] : null;
      if (prevClose !== null && prevClose > 0) {
        logReturns[lastIdx] = Math.log(tick.price / prevClose);
      }
      return {
        closes,
        logReturns,
        dayChangePct: Number.isFinite(tick.changePct)
          ? tick.changePct
          : prevClose && prevClose > 0
            ? tick.price / prevClose - 1
            : null,
        lastPrice: tick.price,
        isLiveTick: true,
        lastTickAt: tick.receivedAt || tick.timestamp || null,
      };
    }
  }

  const lastClose = closes.length > 0 ? closes[closes.length - 1] : null;
  const prevClose = closes.length > 1 ? closes[closes.length - 2] : null;
  const fallbackChange =
    lastClose !== null && prevClose !== null && prevClose > 0 ? lastClose / prevClose - 1 : null;

  return {
    closes,
    logReturns,
    dayChangePct: fallbackChange,
    lastPrice: lastClose,
    isLiveTick: false,
    lastTickAt: null,
  };
}

/**
 * Computes correlation and valid paired sample count for two aligned numeric slices.
 */
export function computePairedCorrelation(
  x: readonly (number | null)[],
  y: readonly (number | null)[],
  method: CorrelationMethod = 'pearson',
): { value: number; n: number } {
  const px: number[] = [];
  const py: number[] = [];
  const len = Math.min(x.length, y.length);
  for (let i = 0; i < len; i++) {
    const a = x[i];
    const b = y[i];
    if (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) {
      px.push(a);
      py.push(b);
    }
  }
  const n = px.length;
  if (n < 3) return { value: 0, n };
  const val = method === 'pearson' ? pearsonCorrelation(px, py) : spearmanCorrelation(px, py);
  return { value: Number.isFinite(val) ? Math.max(-1, Math.min(1, val)) : 0, n };
}

/**
 * Rolling N-day correlation series between two aligned return vectors.
 */
export function computeRollingCorrelationSeries(
  retA: readonly (number | null)[],
  retB: readonly (number | null)[],
  window: number = 30,
  method: CorrelationMethod = 'pearson',
): (number | null)[] {
  const len = Math.min(retA.length, retB.length);
  const out: (number | null)[] = new Array(len).fill(null);
  if (len === 0 || window < 5) return out;
  const minObs = Math.max(8, Math.floor(window * 0.55));
  for (let t = window - 1; t < len; t++) {
    const sliceA = retA.slice(t - window + 1, t + 1);
    const sliceB = retB.slice(t - window + 1, t + 1);
    const { value, n } = computePairedCorrelation(sliceA, sliceB, method);
    if (n >= minObs) {
      out[t] = value;
    }
  }
  return out;
}

function classifyCorr(value: number): {
  regime: 'POSITIVE' | 'INVERSE' | 'NEUTRAL';
  strength: 'STRONG' | 'MODERATE' | 'WEAK';
} {
  const abs = Math.abs(value);
  const regime = abs < 0.15 ? 'NEUTRAL' : value > 0 ? 'POSITIVE' : 'INVERSE';
  const strength = abs >= 0.55 ? 'STRONG' : abs >= 0.28 ? 'MODERATE' : 'WEAK';
  return { regime, strength };
}

function buildWindowMatrix(
  returnsBySym: Record<string, (number | null)[]>,
  nodes: readonly MacroMatrixNode[],
  endIdx: number,
  window: number,
  method: CorrelationMethod,
): { matrix: number[][]; sampleMatrix: number[][] } {
  const k = nodes.length;
  const startIdx = Math.max(0, endIdx - window + 1);
  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const sampleMatrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++) {
    matrix[i][i] = 1;
    const si = (returnsBySym[nodes[i].symbol] ?? []).slice(startIdx, endIdx + 1);
    sampleMatrix[i][i] = si.filter((v) => v !== null && Number.isFinite(v)).length;
    for (let j = i + 1; j < k; j++) {
      const sj = (returnsBySym[nodes[j].symbol] ?? []).slice(startIdx, endIdx + 1);
      const { value, n } = computePairedCorrelation(si, sj, method);
      matrix[i][j] = value;
      matrix[j][i] = value;
      sampleMatrix[i][j] = n;
      sampleMatrix[j][i] = n;
    }
  }
  return { matrix, sampleMatrix };
}

export interface MacroCorrelationBase {
  window: MacroWindow;
  method: CorrelationMethod;
  deltaLookback: number;
  sparklinePoints: number;
  primarySymbol: string;
  baseDates: string[];
  lastHistDate: string;
  baseNodes: {
    symbol: string;
    label: string;
    shortLabel: string;
    proxyName: string;
    assetId: MacroAssetId | 'primary';
    isPrimary: boolean;
    closes: (number | null)[];
    logReturns: (number | null)[];
  }[];
  hasPrev: boolean;
  prevMatrix: number[][];
  /** Historical rolling correlation series aligned to `baseDates` (indices 0 .. baseDates.length - 1). */
  baseRollingSeries: Record<string, (number | null)[]>;
}

/**
 * Computes the expensive historical rolling correlation arrays & 1M-lagged matrix ONCE
 * per symbol/range/window/method change so live WebSocket ticks never recompute history.
 */
export function computeMacroCorrelationBase(
  multi: MultiResponse | null,
  primarySymbol: string,
  options?: {
    window?: MacroWindow;
    method?: CorrelationMethod;
    deltaLookback?: number;
    sparklinePoints?: number;
  },
): MacroCorrelationBase | null {
  if (!multi || multi.alignedDates.length === 0) return null;

  const window: MacroWindow = options?.window ?? 30;
  const method: CorrelationMethod = options?.method ?? 'pearson';
  const deltaLookback = options?.deltaLookback ?? 21;
  const sparklinePoints = options?.sparklinePoints ?? 42;
  const primaryUpper = primarySymbol.toUpperCase();
  const baseDates = multi.alignedDates;
  const lastHistDate = baseDates[baseDates.length - 1].slice(0, 10);

  const baseNodes: MacroCorrelationBase['baseNodes'] = [];
  const primaryMatch = MACRO_ASSET_CLASSES.find((m) => m.symbol.toUpperCase() === primaryUpper);

  const addNode = (
    symbol: string,
    label: string,
    shortLabel: string,
    proxyName: string,
    assetId: MacroAssetId | 'primary',
    isPrimary: boolean,
  ) => {
    const s = multi.series[symbol];
    if (!s || s.closes.length === 0) return;
    baseNodes.push({
      symbol,
      label,
      shortLabel,
      proxyName,
      assetId,
      isPrimary,
      closes: s.closes,
      logReturns: s.logReturns,
    });
  };

  addNode(
    primarySymbol,
    primaryMatch ? primaryMatch.label : primarySymbol,
    primarySymbol,
    primaryMatch ? primaryMatch.proxyName : multi.series[primarySymbol]?.shortName || primarySymbol,
    primaryMatch ? primaryMatch.id : 'primary',
    true,
  );

  for (const def of MACRO_ASSET_CLASSES) {
    if (def.symbol.toUpperCase() === primaryUpper) continue;
    addNode(def.symbol, def.label, def.shortLabel, def.proxyName, def.id, false);
  }

  if (baseNodes.length < 2) return null;

  const returnsBySym: Record<string, (number | null)[]> = {};
  for (const n of baseNodes) returnsBySym[n.symbol] = n.logReturns;

  const endIdx = baseDates.length - 1;
  const prevEndIdx = endIdx - deltaLookback;
  const hasPrev = prevEndIdx >= window - 1;
  const prevMatrix = hasPrev
    ? buildWindowMatrix(returnsBySym, baseNodes as unknown as MacroMatrixNode[], prevEndIdx, window, method).matrix
    : Array.from({ length: baseNodes.length }, (_, i) =>
        Array.from({ length: baseNodes.length }, (__, j) => (i === j ? 1 : 0)),
      );

  const primaryReturns = returnsBySym[baseNodes[0].symbol] ?? [];
  const baseRollingSeries: Record<string, (number | null)[]> = {};
  for (const def of MACRO_ASSET_CLASSES) {
    const nodeIdx = baseNodes.findIndex((n) => n.symbol.toUpperCase() === def.symbol.toUpperCase());
    if (nodeIdx < 0) continue;
    baseRollingSeries[def.symbol] =
      nodeIdx === 0
        ? baseDates.map((_, i) => (i >= window - 1 ? 1 : null))
        : computeRollingCorrelationSeries(primaryReturns, returnsBySym[baseNodes[nodeIdx].symbol] ?? [], window, method);
  }

  return {
    window,
    method,
    deltaLookback,
    sparklinePoints,
    primarySymbol,
    baseDates,
    lastHistDate,
    baseNodes,
    hasPrev,
    prevMatrix,
    baseRollingSeries,
  };
}

/**
 * O(k^2 * window) incremental patch applying live WebSocket ticks only to the trailing bar
 * and latest N-day correlation matrix without recomputing historical rolling arrays.
 */
export function patchMacroCorrelationWithTicks(
  base: MacroCorrelationBase | null,
  liveTicks: Record<string, LiveTick> = {},
): MacroCorrelationSnapshot | null {
  if (!base) return null;
  const { window, method, sparklinePoints, primarySymbol, baseDates, lastHistDate, baseNodes, hasPrev, prevMatrix, baseRollingSeries } = base;
  const primaryUpper = primarySymbol.toUpperCase();

  let newestTickDate = '';
  for (const n of baseNodes) {
    const tk = liveTicks[n.symbol];
    if (!tk || !Number.isFinite(tk.price) || tk.price <= 0 || !tk.isoTime) continue;
    const d = tk.isoTime.slice(0, 10);
    if (d > lastHistDate && d > newestTickDate) {
      newestTickDate = d;
    }
  }
  const appendNewDay = newestTickDate !== '';
  const dates = appendNewDay ? [...baseDates, newestTickDate] : baseDates;

  const nodes: MacroMatrixNode[] = [];
  const returnsBySym: Record<string, (number | null)[]> = {};

  for (const bn of baseNodes) {
    const patched = applyLiveTickToReturnSeries(baseDates, bn.closes, bn.logReturns, liveTicks[bn.symbol], appendNewDay);
    returnsBySym[bn.symbol] = patched.logReturns;
    nodes.push({
      symbol: bn.symbol,
      label: bn.label,
      shortLabel: bn.shortLabel,
      proxyName: bn.proxyName,
      assetId: bn.assetId,
      isPrimary: bn.isPrimary,
      livePrice: patched.lastPrice,
      dayChangePct: patched.dayChangePct,
      isLiveTick: patched.isLiveTick,
      lastTickAt: patched.lastTickAt,
    });
  }

  const endIdx = dates.length - 1;
  const hasSufficientHistory = dates.length >= Math.max(12, Math.floor(window * 0.6));
  const { matrix, sampleMatrix } = buildWindowMatrix(returnsBySym, nodes, endIdx, window, method);

  const deltaMatrix: (number | null)[][] = nodes.map((_, i) =>
    nodes.map((__, j) => {
      if (i === j) return 0;
      if (!hasPrev) return null;
      return matrix[i][j] - prevMatrix[i][j];
    }),
  );

  const primaryRollingSeries: Record<string, (number | null)[]> = {};
  const primaryCards: MacroPairCard[] = [];

  for (const def of MACRO_ASSET_CLASSES) {
    const nodeIdx = nodes.findIndex((n) => n.symbol.toUpperCase() === def.symbol.toUpperCase());
    if (nodeIdx < 0) continue;
    const isSelf = nodeIdx === 0;
    const histRoll = baseRollingSeries[def.symbol] ?? [];
    const corr = isSelf ? 1 : matrix[0][nodeIdx];
    const minObs = Math.max(8, Math.floor(window * 0.55));
    const latestValid = isSelf
      ? (endIdx >= window - 1 ? 1 : null)
      : sampleMatrix[0][nodeIdx] >= minObs
        ? corr
        : null;

    const rollingArr = appendNewDay
      ? [...histRoll, latestValid]
      : histRoll.length > 0
        ? [...histRoll.slice(0, -1), latestValid]
        : [latestValid];
    primaryRollingSeries[def.symbol] = rollingArr;

    const node = nodes[nodeIdx];
    const prevCorr = isSelf ? 1 : hasPrev ? prevMatrix[0][nodeIdx] : null;
    const delta = prevCorr !== null ? corr - prevCorr : null;
    const cls = classifyCorr(corr);
    primaryCards.push({
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      symbol: def.symbol,
      proxyName: def.proxyName,
      corr,
      prevCorr,
      delta,
      sampleCount: isSelf ? dates.length : sampleMatrix[0][nodeIdx],
      regime: cls.regime,
      strength: cls.strength,
      sparkline: rollingArr.slice(-sparklinePoints),
      livePrice: node.livePrice,
      dayChangePct: node.dayChangePct,
      isLiveTick: node.isLiveTick,
    });
  }

  const nonSelfCards = primaryCards.filter((c) => c.symbol.toUpperCase() !== primaryUpper);
  const strongestPos = nonSelfCards
    .filter((c) => c.corr > 0)
    .sort((a, b) => b.corr - a.corr)[0] ?? null;
  const strongestNeg = nonSelfCards
    .filter((c) => c.corr < 0)
    .sort((a, b) => a.corr - b.corr)[0] ?? null;

  const liveTickCount = nodes.filter((n) => n.isLiveTick).length;

  return {
    window,
    method,
    dates,
    nodes,
    matrix,
    prevMatrix,
    deltaMatrix,
    sampleMatrix,
    primaryRollingSeries,
    primaryCards,
    strongestPos: strongestPos ? { label: strongestPos.label, symbol: strongestPos.symbol, value: strongestPos.corr } : null,
    strongestNeg: strongestNeg ? { label: strongestNeg.label, symbol: strongestNeg.symbol, value: strongestNeg.corr } : null,
    asOfDate: dates[endIdx] ?? '',
    liveTickCount,
    isLive: liveTickCount > 0,
    hasSufficientHistory,
  };
}

/**
 * Computes the complete real-time rolling N-day macro correlation snapshot combining
 * the aligned historical MultiResponse series with live WebSocket ticks.
 */
export function computeMacroCorrelationSnapshot(
  multi: MultiResponse | null,
  primarySymbol: string,
  liveTicks: Record<string, LiveTick> = {},
  options?: {
    window?: MacroWindow;
    method?: CorrelationMethod;
    deltaLookback?: number;
    sparklinePoints?: number;
  },
): MacroCorrelationSnapshot | null {
  const base = computeMacroCorrelationBase(multi, primarySymbol, options);
  return patchMacroCorrelationWithTicks(base, liveTicks);
}
