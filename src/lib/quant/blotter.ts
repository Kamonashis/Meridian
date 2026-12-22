import type { OHLCVBar, WorkspaceId } from './types';

export type TradeDirection = 'LONG' | 'SHORT';
export type TradeAssetClass = 'EQUITY' | 'PAIR' | 'OPTION_STRUCTURE' | 'PORTFOLIO';
export type TradeStatus = 'OPEN' | 'CLOSED';
export type BlotterAttributionDimension = 'regime' | 'source' | 'tag';

export interface FrozenEntrySnapshot {
  capturedAt: string; // ISO UTC timestamp
  sourceWorkspace: WorkspaceId;
  spot: number | null;
  currency: string;
  interval: string;
  range: string;
  benchmark: string;
  regimeFilter: 'ALL' | 0 | 1 | 2;
  seriesBasis: 'RAW' | 'RESIDUAL';
  regimeState: 0 | 1 | 2 | null;
  regimeLabel: 'LOW VOL' | 'NORMAL' | 'STRESS' | 'UNKNOWN';
  rv21: number | null;
  garchVol: number | null;
  harRvForecast: number | null;
  atmIv: number | null;
  vrpVolPts: number | null;
  zeroGammaFlip: number | null;
  distToFlipPct: number | null;
  skew25Delta: number | null;
  beta63: number | null;
  rSquared63: number | null;
  evtVar99Daily: number | null;
  evtEs99Daily: number | null;
  headlineNote?: string;
}

export interface BlotterTrade {
  id: string;
  symbol: string;
  direction: TradeDirection;
  assetClass: TradeAssetClass;
  status: TradeStatus;
  quantity: number;
  entryDate: string; // YYYY-MM-DD
  entryPrice: number;
  stopLossPrice: number | null;
  targetPrice: number | null;
  exitDate: string | null; // YYYY-MM-DD
  exitPrice: number | null;
  fees: number;
  thesis: string;
  postMortem: string;
  tags: string[];
  sourceWorkspace: WorkspaceId;
  entrySnapshot: FrozenEntrySnapshot;
  copilotMemo?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TradeExcursionBar {
  time: string;
  high: number;
  low: number;
  close: number;
}

export interface MtmSymbolPayload {
  symbol: string;
  currency?: string;
  latestPrice: number | null;
  latestDate: string | null;
  bars: OHLCVBar[] | TradeExcursionBar[];
  provenance?: 'LIVE' | 'CACHED' | 'ESTIMATED';
}

export interface EnrichedTrade {
  trade: BlotterTrade;
  markPrice: number;
  markDate: string;
  dataBasis: 'OHLC_PATHWISE' | 'MTM_ONLY';
  grossPnl: number;
  netPnl: number;
  returnPct: number; // Net return % of entry notional
  notional: number;
  maeDollar: number; // <= 0 adverse excursion in $
  mfeDollar: number; // >= 0 favorable excursion in $
  maePct: number; // <= 0 adverse excursion in %
  mfePct: number; // >= 0 favorable excursion in %
  r1Dollar: number | null; // Initial dollar risk (|entry - stop| * qty)
  realizedR: number | null;
  maeR: number | null;
  mfeR: number | null;
  edgeRatio: number | null; // MFE / |MAE|
  captureEfficiency: number | null; // Net PnL / MFE (when MFE > 0)
  holdingDays: number;
  peakAdverseDate: string | null;
  peakFavorableDate: string | null;
}

export interface BlotterEquityPoint {
  date: string;
  equity: number;
  cumulativePnl: number;
  drawdownPct: number; // <= 0 underwater %
  tradeId?: string;
  symbol?: string;
}

export interface BlotterStats {
  totalTrades: number;
  openCount: number;
  closedCount: number;
  realizedPnl: number;
  openPnl: number;
  netPnl: number;
  totalFees: number;
  winCount: number;
  lossCount: number;
  flatCount: number;
  winRate: number | null; // closed win rate [0, 1]
  avgWin: number | null;
  avgLoss: number | null; // negative or null
  profitFactor: number | null; // null if 0 losses
  expectancyDollar: number | null;
  expectancyR: number | null;
  empiricalKelly: number | null; // f* = p - q / b
  tradeSharpe: number | null;
  medianHoldingDays: number | null;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgEdgeRatio: number | null;
  avgCaptureEfficiency: number | null;
  maxDrawdownPct: number;
  equityCurve: BlotterEquityPoint[];
}

export interface AttributionBucket {
  key: string;
  label: string;
  count: number;
  openCount: number;
  closedCount: number;
  netPnl: number;
  winRate: number | null;
  avgR: number | null;
  profitFactor: number | null;
  avgEdgeRatio: number | null;
}

const MS_PER_DAY = 86_400_000;

function safeFinite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function regimeToLabel(state: 0 | 1 | 2 | null): FrozenEntrySnapshot['regimeLabel'] {
  if (state === 0) return 'LOW VOL';
  if (state === 1) return 'NORMAL';
  if (state === 2) return 'STRESS';
  return 'UNKNOWN';
}

export function daysBetweenIso(startIso: string, endIso: string): number {
  const s = Date.parse(startIso.slice(0, 10) + 'T00:00:00Z');
  const e = Date.parse(endIso.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.max(0, Math.round((e - s) / MS_PER_DAY));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function computeProfitFactor(pnls: number[]): number | null {
  let grossProfit = 0;
  let grossLoss = 0;
  for (const p of pnls) {
    if (p > 0) grossProfit += p;
    else if (p < 0) grossLoss += Math.abs(p);
  }
  if (grossLoss <= 1e-12) return null; // Undefined / infinite with zero losses
  return grossProfit / grossLoss;
}

/**
 * Exact pathwise OHLC MAE/MFE computation for a single LONG or SHORT trade.
 * Falls back cleanly to `MTM_ONLY` when no OHLC bars cover the holding window.
 */
export function computeTradeExcursion(
  trade: BlotterTrade,
  mtm?: MtmSymbolPayload | null,
  asOfDate?: string,
): EnrichedTrade {
  const qty = Math.max(0, safeFinite(trade.quantity, 0));
  const entry = Math.max(0, safeFinite(trade.entryPrice, 0));
  const fees = Math.max(0, safeFinite(trade.fees, 0));
  const notional = qty * entry;
  const dirSign = trade.direction === 'LONG' ? 1 : -1;

  const entryDay = trade.entryDate.slice(0, 10);
  const fallbackDate = asOfDate?.slice(0, 10) || mtm?.latestDate?.slice(0, 10) || trade.exitDate?.slice(0, 10) || entryDay;
  const endDay = trade.status === 'CLOSED' && trade.exitDate ? trade.exitDate.slice(0, 10) : fallbackDate;

  const windowBars: TradeExcursionBar[] = [];
  if (mtm?.bars && mtm.bars.length > 0) {
    for (const b of mtm.bars) {
      const d = b.time.slice(0, 10);
      if (d >= entryDay && d <= endDay && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close)) {
        windowBars.push({ time: d, high: b.high, low: b.low, close: b.close });
      }
    }
  }

  let markPrice = entry;
  let markDate = endDay;
  if (trade.status === 'CLOSED' && trade.exitPrice !== null && Number.isFinite(trade.exitPrice) && trade.exitPrice > 0) {
    markPrice = trade.exitPrice;
    markDate = endDay;
  } else if (mtm?.latestPrice !== null && mtm?.latestPrice !== undefined && Number.isFinite(mtm.latestPrice) && mtm.latestPrice > 0) {
    markPrice = mtm.latestPrice;
    markDate = mtm.latestDate?.slice(0, 10) || fallbackDate;
  } else if (windowBars.length > 0) {
    const lastBar = windowBars[windowBars.length - 1];
    markPrice = lastBar.close;
    markDate = lastBar.time;
  }

  const grossPnl = dirSign * (markPrice - entry) * qty;
  const netPnl = grossPnl - fees;
  const returnPct = notional > 1e-12 ? netPnl / notional : 0;

  let dataBasis: EnrichedTrade['dataBasis'] = 'MTM_ONLY';
  let maeDollar = Math.min(0, grossPnl);
  let mfeDollar = Math.max(0, grossPnl);
  let peakAdverseDate: string | null = grossPnl < 0 ? markDate : null;
  let peakFavorableDate: string | null = grossPnl > 0 ? markDate : null;

  if (windowBars.length > 0) {
    dataBasis = 'OHLC_PATHWISE';
    maeDollar = 0;
    mfeDollar = 0;
    peakAdverseDate = null;
    peakFavorableDate = null;

    for (const bar of windowBars) {
      if (trade.direction === 'LONG') {
        const adverse = (bar.low - entry) * qty;
        const favorable = (bar.high - entry) * qty;
        if (adverse < maeDollar) {
          maeDollar = adverse;
          peakAdverseDate = bar.time;
        }
        if (favorable > mfeDollar) {
          mfeDollar = favorable;
          peakFavorableDate = bar.time;
        }
      } else {
        const adverse = (entry - bar.high) * qty;
        const favorable = (entry - bar.low) * qty;
        if (adverse < maeDollar) {
          maeDollar = adverse;
          peakAdverseDate = bar.time;
        }
        if (favorable > mfeDollar) {
          mfeDollar = favorable;
          peakFavorableDate = bar.time;
        }
      }
    }

    // Ensure final exit/mark price is also bounded inside excursions
    if (grossPnl < maeDollar) {
      maeDollar = grossPnl;
      peakAdverseDate = markDate;
    }
    if (grossPnl > mfeDollar) {
      mfeDollar = grossPnl;
      peakFavorableDate = markDate;
    }
  }

  const maePct = notional > 1e-12 ? maeDollar / notional : 0;
  const mfePct = notional > 1e-12 ? mfeDollar / notional : 0;

  // Validate stop loss distance strictly on the risk side (or use |entry - stop| when non-zero)
  let r1Dollar: number | null = null;
  if (trade.stopLossPrice !== null && Number.isFinite(trade.stopLossPrice) && trade.stopLossPrice > 0) {
    const dist = Math.abs(entry - trade.stopLossPrice);
    if (dist > 1e-9 && qty > 0) {
      r1Dollar = dist * qty;
    }
  }

  const realizedR = r1Dollar !== null ? netPnl / r1Dollar : null;
  const maeR = r1Dollar !== null ? maeDollar / r1Dollar : null;
  const mfeR = r1Dollar !== null ? mfeDollar / r1Dollar : null;
  const absMae = Math.abs(maeDollar);
  const edgeRatio = absMae > 1e-9 ? mfeDollar / absMae : null;
  const captureEfficiency = mfeDollar > 1e-9 ? netPnl / mfeDollar : null;
  const holdingDays = daysBetweenIso(entryDay, markDate);

  return {
    trade,
    markPrice,
    markDate,
    dataBasis,
    grossPnl,
    netPnl,
    returnPct,
    notional,
    maeDollar,
    mfeDollar,
    maePct,
    mfePct,
    r1Dollar,
    realizedR,
    maeR,
    mfeR,
    edgeRatio,
    captureEfficiency,
    holdingDays,
    peakAdverseDate,
    peakFavorableDate,
  };
}

/**
 * Portfolio-level trade statistics, equity curve, and underwater drawdown series.
 */
export function computeBlotterStats(enriched: EnrichedTrade[], initialCapital = 100_000): BlotterStats {
  const baseCap = initialCapital > 0 ? initialCapital : 100_000;
  const totalTrades = enriched.length;
  const open = enriched.filter((e) => e.trade.status === 'OPEN');
  const closed = enriched.filter((e) => e.trade.status === 'CLOSED');

  const realizedPnl = closed.reduce((acc, e) => acc + e.netPnl, 0);
  const openPnl = open.reduce((acc, e) => acc + e.netPnl, 0);
  const netPnl = realizedPnl + openPnl;
  const totalFees = enriched.reduce((acc, e) => acc + Math.max(0, safeFinite(e.trade.fees, 0)), 0);

  const closedSorted = [...closed].sort((a, b) => {
    const da = a.trade.exitDate ?? a.markDate;
    const db = b.trade.exitDate ?? b.markDate;
    return da.localeCompare(db) || a.trade.entryDate.localeCompare(b.trade.entryDate);
  });

  const wins: number[] = [];
  const losses: number[] = [];
  let flatCount = 0;
  let curConsecWin = 0;
  let curConsecLoss = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  for (const e of closedSorted) {
    if (e.netPnl > 1e-9) {
      wins.push(e.netPnl);
      curConsecWin += 1;
      curConsecLoss = 0;
      if (curConsecWin > maxConsecutiveWins) maxConsecutiveWins = curConsecWin;
    } else if (e.netPnl < -1e-9) {
      losses.push(e.netPnl);
      curConsecLoss += 1;
      curConsecWin = 0;
      if (curConsecLoss > maxConsecutiveLosses) maxConsecutiveLosses = curConsecLoss;
    } else {
      flatCount += 1;
      curConsecWin = 0;
      curConsecLoss = 0;
    }
  }

  const winCount = wins.length;
  const lossCount = losses.length;
  const closedCount = closed.length;
  const winRate = closedCount > 0 ? winCount / closedCount : null;
  const avgWin = mean(wins);
  const avgLoss = mean(losses); // negative or null
  const profitFactor = computeProfitFactor(closedSorted.map((e) => e.netPnl));

  let expectancyDollar: number | null = null;
  if (closedCount > 0) {
    const p = winCount / closedCount;
    const q = lossCount / closedCount;
    expectancyDollar = p * (avgWin ?? 0) + q * (avgLoss ?? 0);
  }

  const closedRs = closedSorted.map((e) => e.realizedR).filter((r): r is number => r !== null && Number.isFinite(r));
  const expectancyR = mean(closedRs);

  // Empirical Kelly: f* = p - q / b, where b = avgWin / |avgLoss|
  let empiricalKelly: number | null = null;
  if (winRate !== null && avgWin !== null && avgLoss !== null && Math.abs(avgLoss) > 1e-9) {
    const b = avgWin / Math.abs(avgLoss);
    const q = 1 - winRate;
    empiricalKelly = winRate - q / b;
  }

  // Trade-level Sharpe (mean/sd * sqrt(N) or per-trade t-ratio scaled by sqrt(closedCount))
  let tradeSharpe: number | null = null;
  if (closedSorted.length >= 2) {
    const rets = closedSorted.map((e) => e.returnPct);
    const m = mean(rets) ?? 0;
    const variance = rets.reduce((acc, r) => acc + (r - m) * (r - m), 0) / (rets.length - 1);
    const sd = Math.sqrt(variance);
    if (sd > 1e-9) {
      tradeSharpe = (m / sd) * Math.sqrt(rets.length);
    }
  }

  const medianHoldingDays = median(enriched.map((e) => e.holdingDays));
  const edgeRatios = enriched.map((e) => e.edgeRatio).filter((x): x is number => x !== null && Number.isFinite(x));
  const captureEffs = enriched.map((e) => e.captureEfficiency).filter((x): x is number => x !== null && Number.isFinite(x));
  const avgEdgeRatio = mean(edgeRatios);
  const avgCaptureEfficiency = mean(captureEffs);

  // Build cumulative equity curve starting before first trade, through closed exits, and ending at open MTM
  const equityCurve: BlotterEquityPoint[] = [];
  if (totalTrades > 0) {
    const earliestEntry = [...enriched].sort((a, b) => a.trade.entryDate.localeCompare(b.trade.entryDate))[0].trade.entryDate.slice(0, 10);
    let cum = 0;
    let peak = baseCap;
    let maxDd = 0;
    equityCurve.push({
      date: earliestEntry,
      equity: baseCap,
      cumulativePnl: 0,
      drawdownPct: 0,
    });

    for (const e of closedSorted) {
      cum += e.netPnl;
      const eq = baseCap + cum;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? (eq - peak) / peak : 0;
      if (dd < maxDd) maxDd = dd;
      equityCurve.push({
        date: (e.trade.exitDate ?? e.markDate).slice(0, 10),
        equity: eq,
        cumulativePnl: cum,
        drawdownPct: dd,
        tradeId: e.trade.id,
        symbol: e.trade.symbol,
      });
    }

    if (open.length > 0) {
      const latestOpenDate = [...open].sort((a, b) => b.markDate.localeCompare(a.markDate))[0].markDate.slice(0, 10);
      cum += openPnl;
      const eq = baseCap + cum;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? (eq - peak) / peak : 0;
      if (dd < maxDd) maxDd = dd;
      equityCurve.push({
        date: latestOpenDate,
        equity: eq,
        cumulativePnl: cum,
        drawdownPct: dd,
        symbol: 'OPEN MTM',
      });
    }

    return {
      totalTrades,
      openCount: open.length,
      closedCount,
      realizedPnl,
      openPnl,
      netPnl,
      totalFees,
      winCount,
      lossCount,
      flatCount,
      winRate,
      avgWin,
      avgLoss,
      profitFactor,
      expectancyDollar,
      expectancyR,
      empiricalKelly,
      tradeSharpe,
      medianHoldingDays,
      maxConsecutiveWins,
      maxConsecutiveLosses,
      avgEdgeRatio,
      avgCaptureEfficiency,
      maxDrawdownPct: maxDd,
      equityCurve,
    };
  }

  return {
    totalTrades: 0,
    openCount: 0,
    closedCount: 0,
    realizedPnl: 0,
    openPnl: 0,
    netPnl: 0,
    totalFees: 0,
    winCount: 0,
    lossCount: 0,
    flatCount: 0,
    winRate: null,
    avgWin: null,
    avgLoss: null,
    profitFactor: null,
    expectancyDollar: null,
    expectancyR: null,
    empiricalKelly: null,
    tradeSharpe: null,
    medianHoldingDays: null,
    maxConsecutiveWins: 0,
    maxConsecutiveLosses: 0,
    avgEdgeRatio: null,
    avgCaptureEfficiency: null,
    maxDrawdownPct: 0,
    equityCurve: [],
  };
}

/**
 * Attribute performance across Entry Regime State, Source Workspace, or Thesis Tag.
 * For 'regime' and 'source', bucket counts and netPnl conserve exactly to portfolio totals.
 */
export function computeAttribution(
  enriched: EnrichedTrade[],
  dimension: BlotterAttributionDimension,
): AttributionBucket[] {
  const groups = new Map<string, { label: string; items: EnrichedTrade[] }>();

  const pushItem = (key: string, label: string, item: EnrichedTrade) => {
    const existing = groups.get(key);
    if (existing) existing.items.push(item);
    else groups.set(key, { label, items: [item] });
  };

  for (const e of enriched) {
    if (dimension === 'regime') {
      const s = e.trade.entrySnapshot.regimeState;
      const key = s === 0 ? 'LOW_VOL' : s === 1 ? 'NORMAL' : s === 2 ? 'STRESS' : 'UNKNOWN';
      const label = s === 0 ? 'Low Vol (S=0)' : s === 1 ? 'Normal (S=1)' : s === 2 ? 'Stress (S=2)' : 'Unknown';
      pushItem(key, label, e);
    } else if (dimension === 'source') {
      const src = e.trade.sourceWorkspace || 'BLOTTER';
      pushItem(src, src, e);
    } else {
      const tags = e.trade.tags.length > 0 ? e.trade.tags : ['untagged'];
      for (const t of tags) {
        const clean = t.trim().toLowerCase() || 'untagged';
        pushItem(clean, `#${clean}`, e);
      }
    }
  }

  const buckets: AttributionBucket[] = [];
  for (const [key, { label, items }] of groups.entries()) {
    const closed = items.filter((e) => e.trade.status === 'CLOSED');
    const wins = closed.filter((e) => e.netPnl > 1e-9).length;
    const netPnl = items.reduce((a, e) => a + e.netPnl, 0);
    const rs = items.map((e) => e.realizedR).filter((r): r is number => r !== null && Number.isFinite(r));
    const ers = items.map((e) => e.edgeRatio).filter((x): x is number => x !== null && Number.isFinite(x));
    buckets.push({
      key,
      label,
      count: items.length,
      openCount: items.length - closed.length,
      closedCount: closed.length,
      netPnl,
      winRate: closed.length > 0 ? wins / closed.length : null,
      avgR: mean(rs),
      profitFactor: computeProfitFactor(closed.map((e) => e.netPnl)),
      avgEdgeRatio: mean(ers),
    });
  }

  if (dimension === 'regime') {
    const order = ['LOW_VOL', 'NORMAL', 'STRESS', 'UNKNOWN'];
    buckets.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  } else {
    buckets.sort((a, b) => b.netPnl - a.netPnl);
  }
  return buckets;
}

/**
 * Deterministic 8-trade institutional sample journal spanning Low Vol, Normal, and Stress regimes,
 * open & closed trades, LONG & SHORT directions, and multiple source workspaces.
 */
export const SAMPLE_BLOTTER_TRADES: BlotterTrade[] = [
  {
    id: 'sample_nvda_long_01',
    symbol: 'NVDA',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 120,
    entryDate: '2025-10-14',
    entryPrice: 132.5,
    stopLossPrice: 124.0,
    targetPrice: 152.0,
    exitDate: '2025-11-18',
    exitPrice: 147.8,
    fees: 14.5,
    thesis: 'Post-gamma-flip reclaim above 130 with accelerating residual momentum and positive earnings drift.',
    postMortem: 'Exited cleanly ahead of earnings event vol expansion. Trailing stop never threatened.',
    tags: ['gamma-flip', 'momentum', 'earnings'],
    sourceWorkspace: 'TAPE',
    entrySnapshot: {
      capturedAt: '2025-10-14T14:35:00.000Z',
      sourceWorkspace: 'TAPE',
      spot: 132.5,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 1,
      regimeLabel: 'NORMAL',
      rv21: 0.362,
      garchVol: 0.388,
      harRvForecast: 0.371,
      atmIv: 0.445,
      vrpVolPts: 8.3,
      zeroGammaFlip: 128.4,
      distToFlipPct: 0.0319,
      skew25Delta: 0.062,
      beta63: 1.72,
      rSquared63: 0.54,
      evtVar99Daily: 0.061,
      evtEs99Daily: 0.079,
      headlineNote: 'Above γ-flip +3.2% with compressed vol',
    },
    createdAt: '2025-10-14T14:35:00.000Z',
    updatedAt: '2025-11-18T20:10:00.000Z',
  },
  {
    id: 'sample_spy_short_02',
    symbol: 'SPY',
    direction: 'SHORT',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 80,
    entryDate: '2025-03-04',
    entryPrice: 582.0,
    stopLossPrice: 594.0,
    targetPrice: 556.0,
    exitDate: '2025-03-21',
    exitPrice: 561.5,
    fees: 18.0,
    thesis: 'Index slipped below zero-gamma flip into Stress volatility regime; dealer hedging turned pro-cyclical.',
    postMortem: 'Strong regime-aligned short. Covered half into VaR breach flush and rest on stabilization.',
    tags: ['regime-stress', 'negative-gamma', 'macro'],
    sourceWorkspace: 'ALERT',
    entrySnapshot: {
      capturedAt: '2025-03-04T15:10:00.000Z',
      sourceWorkspace: 'ALERT',
      spot: 582.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 2,
      seriesBasis: 'RAW',
      regimeState: 2,
      regimeLabel: 'STRESS',
      rv21: 0.224,
      garchVol: 0.256,
      harRvForecast: 0.241,
      atmIv: 0.218,
      vrpVolPts: -0.6,
      zeroGammaFlip: 587.5,
      distToFlipPct: -0.0094,
      skew25Delta: 0.094,
      beta63: 1.0,
      rSquared63: 0.99,
      evtVar99Daily: 0.036,
      evtEs99Daily: 0.048,
      headlineNote: 'ALERT: Zero-gamma flip crossed downward',
    },
    createdAt: '2025-03-04T15:10:00.000Z',
    updatedAt: '2025-03-21T19:45:00.000Z',
  },
  {
    id: 'sample_aapl_long_03',
    symbol: 'AAPL',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 100,
    entryDate: '2025-07-08',
    entryPrice: 212.0,
    stopLossPrice: 204.5,
    targetPrice: 230.0,
    exitDate: '2025-08-12',
    exitPrice: 227.4,
    fees: 10.0,
    thesis: 'Low-vol drift higher with rich VRP supporting covered upside and tight stop below put wall.',
    postMortem: 'Steady grind in low-vol regime; captured ~85% of MFE.',
    tags: ['low-vol', 'drift', 'put-wall'],
    sourceWorkspace: 'STRAT',
    entrySnapshot: {
      capturedAt: '2025-07-08T14:00:00.000Z',
      sourceWorkspace: 'STRAT',
      spot: 212.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 0,
      seriesBasis: 'RAW',
      regimeState: 0,
      regimeLabel: 'LOW VOL',
      rv21: 0.168,
      garchVol: 0.179,
      harRvForecast: 0.174,
      atmIv: 0.234,
      vrpVolPts: 6.6,
      zeroGammaFlip: 207.0,
      distToFlipPct: 0.0242,
      skew25Delta: 0.048,
      beta63: 1.08,
      rSquared63: 0.61,
      evtVar99Daily: 0.029,
      evtEs99Daily: 0.039,
    },
    createdAt: '2025-07-08T14:00:00.000Z',
    updatedAt: '2025-08-12T20:00:00.000Z',
  },
  {
    id: 'sample_msft_long_04',
    symbol: 'MSFT',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 45,
    entryDate: '2025-09-02',
    entryPrice: 418.0,
    stopLossPrice: 404.0,
    targetPrice: 452.0,
    exitDate: '2025-09-25',
    exitPrice: 403.5,
    fees: 11.2,
    thesis: 'Factor-neutral residual breakout versus QQQ with calm realized vol.',
    postMortem: 'Stopped out on tech factor rotation. Lesson: tighten entry filter when residual R² drops.',
    tags: ['mean-reversion', 'stopped-out'],
    sourceWorkspace: 'PAIRS',
    entrySnapshot: {
      capturedAt: '2025-09-02T14:15:00.000Z',
      sourceWorkspace: 'PAIRS',
      spot: 418.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RESIDUAL',
      regimeState: 0,
      regimeLabel: 'LOW VOL',
      rv21: 0.175,
      garchVol: 0.184,
      harRvForecast: 0.181,
      atmIv: 0.219,
      vrpVolPts: 4.4,
      zeroGammaFlip: 415.0,
      distToFlipPct: 0.0072,
      skew25Delta: 0.051,
      beta63: 1.02,
      rSquared63: 0.67,
      evtVar99Daily: 0.031,
      evtEs99Daily: 0.041,
      headlineNote: 'Spread Z-score -2.18 vs GOOGL',
    },
    createdAt: '2025-09-02T14:15:00.000Z',
    updatedAt: '2025-09-25T19:30:00.000Z',
  },
  {
    id: 'sample_qqq_short_05',
    symbol: 'QQQ',
    direction: 'SHORT',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 60,
    entryDate: '2025-05-12',
    entryPrice: 468.0,
    stopLossPrice: 481.0,
    targetPrice: 444.0,
    exitDate: '2025-05-27',
    exitPrice: 481.2,
    fees: 12.0,
    thesis: 'Fading stretched VRP inversion after 5-day squeeze.',
    postMortem: 'Premature fade into trend continuation. Should wait for regime flip confirmation.',
    tags: ['counter-trend', 'stopped-out'],
    sourceWorkspace: 'ALERT',
    entrySnapshot: {
      capturedAt: '2025-05-12T16:00:00.000Z',
      sourceWorkspace: 'ALERT',
      spot: 468.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 2,
      regimeLabel: 'STRESS',
      rv21: 0.241,
      garchVol: 0.268,
      harRvForecast: 0.252,
      atmIv: 0.205,
      vrpVolPts: -3.6,
      zeroGammaFlip: 464.0,
      distToFlipPct: 0.0086,
      skew25Delta: 0.078,
      beta63: 1.21,
      rSquared63: 0.91,
      evtVar99Daily: 0.039,
      evtEs99Daily: 0.052,
    },
    createdAt: '2025-05-12T16:00:00.000Z',
    updatedAt: '2025-05-27T17:40:00.000Z',
  },
  {
    id: 'sample_gld_long_06',
    symbol: 'GLD',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'CLOSED',
    quantity: 100,
    entryDate: '2025-08-18',
    entryPrice: 232.0,
    stopLossPrice: 225.0,
    targetPrice: 252.0,
    exitDate: '2025-10-03',
    exitPrice: 249.6,
    fees: 9.8,
    thesis: 'Macro cross-asset diversifier with falling real-rate sensitivity and low correlation to equity beta.',
    postMortem: 'Textbook trend hold with low drawdown. +2.5R realization.',
    tags: ['macro', 'low-vol', 'diversifier'],
    sourceWorkspace: 'TAPE',
    entrySnapshot: {
      capturedAt: '2025-08-18T14:20:00.000Z',
      sourceWorkspace: 'TAPE',
      spot: 232.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 0,
      regimeLabel: 'LOW VOL',
      rv21: 0.132,
      garchVol: 0.141,
      harRvForecast: 0.138,
      atmIv: 0.159,
      vrpVolPts: 2.7,
      zeroGammaFlip: 229.0,
      distToFlipPct: 0.0131,
      skew25Delta: 0.022,
      beta63: 0.08,
      rSquared63: 0.02,
      evtVar99Daily: 0.021,
      evtEs99Daily: 0.028,
    },
    createdAt: '2025-08-18T14:20:00.000Z',
    updatedAt: '2025-10-03T19:55:00.000Z',
  },
  {
    id: 'sample_amzn_long_07',
    symbol: 'AMZN',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'OPEN',
    quantity: 90,
    entryDate: '2025-11-24',
    entryPrice: 204.0,
    stopLossPrice: 193.0,
    targetPrice: 232.0,
    exitDate: null,
    exitPrice: null,
    fees: 6.5,
    thesis: 'Strong composite factor rank in SCAN with positive residual momentum and constructive VRP.',
    postMortem: '',
    tags: ['momentum', 'screener'],
    sourceWorkspace: 'SCAN',
    entrySnapshot: {
      capturedAt: '2025-11-24T15:00:00.000Z',
      sourceWorkspace: 'SCAN',
      spot: 204.0,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 1,
      regimeLabel: 'NORMAL',
      rv21: 0.258,
      garchVol: 0.272,
      harRvForecast: 0.264,
      atmIv: 0.312,
      vrpVolPts: 5.4,
      zeroGammaFlip: 199.5,
      distToFlipPct: 0.0226,
      skew25Delta: 0.049,
      beta63: 1.29,
      rSquared63: 0.58,
      evtVar99Daily: 0.044,
      evtEs99Daily: 0.056,
    },
    createdAt: '2025-11-24T15:00:00.000Z',
    updatedAt: '2025-11-24T15:00:00.000Z',
  },
  {
    id: 'sample_tlt_long_08',
    symbol: 'TLT',
    direction: 'LONG',
    assetClass: 'EQUITY',
    status: 'OPEN',
    quantity: 180,
    entryDate: '2025-11-10',
    entryPrice: 91.5,
    stopLossPrice: 86.5,
    targetPrice: 102.0,
    exitDate: null,
    exitPrice: null,
    fees: 7.5,
    thesis: 'Duration hedge paired against equity risk book during normal-to-stress transition risk.',
    postMortem: '',
    tags: ['macro', 'hedge', 'rates'],
    sourceWorkspace: 'CREDIT',
    entrySnapshot: {
      capturedAt: '2025-11-10T14:45:00.000Z',
      sourceWorkspace: 'CREDIT',
      spot: 91.5,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 1,
      regimeLabel: 'NORMAL',
      rv21: 0.148,
      garchVol: 0.156,
      harRvForecast: 0.152,
      atmIv: 0.171,
      vrpVolPts: 2.3,
      zeroGammaFlip: 90.0,
      distToFlipPct: 0.0167,
      skew25Delta: -0.012,
      beta63: -0.14,
      rSquared63: 0.04,
      evtVar99Daily: 0.023,
      evtEs99Daily: 0.031,
    },
    createdAt: '2025-11-10T14:45:00.000Z',
    updatedAt: '2025-11-10T14:45:00.000Z',
  },
];
