import YahooFinance from 'yahoo-finance2';
import type {
  CreditApiResponse,
  CreditBalanceSheetSnapshot,
  DividendEvent,
  EarningsRecord,
  FactorsResponse,
  FinancialPeriod,
  FundamentalsResponse,
  HistoryResponse,
  Interval,
  LiveTick,
  MultiResponse,
  OHLCVBar,
  OptionContract,
  OptionsResponse,
  PeerFactorSnapshot,
  ProvenanceStatus,
  Range,
  SearchResult,
  SplitEvent,
  StressApiResponse,
} from '../lib/quant/types';
import { computeGEXAndSkew, solveImpliedVolatility, timeToExpiryYears } from '../lib/quant/options';
import { normalizeYahooYieldSeries } from '../lib/quant/credit';
import { closeToCloseVol, classifyVolatilityRegimes, fitGarch11 } from '../lib/quant/volatility';
import { computeVaRComparison } from '../lib/quant/evt';
import { computeRollingBetaAlpha } from '../lib/quant/stats';
import { getSectorLookup, type UniverseId } from '../lib/data/universes';
import type { ScanRow } from '../lib/quant/screener';
import type { WatchlistItem, WatchlistResponse } from '../lib/terminal/watchlist-types';
import { buildTickerSignalSnapshot, type TickerSignalSnapshot } from '../lib/quant/signals';

import { marketCache, type CacheStats } from '../lib/server/cache';

const yf = new YahooFinance({
  suppressNotices: ['yahooSurvey', 'ripHistorical'],
});

export function getMarketCacheStats(): CacheStats {
  return marketCache.stats();
}

const SYMBOL_RE = /^[A-Z0-9.\-^=]{1,16}$/;
export function sanitizeSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!SYMBOL_RE.test(cleaned)) return null;
  return cleaned;
}

const VALID_INTERVALS = new Set<Interval>(['1m', '5m', '15m', '1h', '1d', '1wk', '1mo']);
const VALID_RANGES = new Set<Range>(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max']);

export function sanitizeInterval(raw: unknown): Interval {
  const v = typeof raw === 'string' ? raw.trim() : '1d';
  return VALID_INTERVALS.has(v as Interval) ? (v as Interval) : '1d';
}

export function sanitizeRange(raw: unknown): Range {
  const v = typeof raw === 'string' ? raw.trim() : '2y';
  return VALID_RANGES.has(v as Range) ? (v as Range) : '2y';
}

function rangeToStartDate(range: Range, interval: Interval): Date {
  const now = new Date();
  const d = new Date(now.getTime());
  // Clamp intraday ranges to Yahoo Finance limits
  if (interval === '1m') {
    d.setDate(d.getDate() - (range === '1d' ? 1 : 6));
    return d;
  }
  if (interval === '5m' || interval === '15m') {
    const days = range === '1d' ? 1 : range === '5d' ? 7 : 55;
    d.setDate(d.getDate() - days);
    return d;
  }
  if (interval === '1h') {
    const days = range === '1d' ? 2 : range === '5d' ? 7 : range === '1mo' ? 31 : range === '3mo' ? 92 : range === '6mo' ? 185 : 700;
    d.setDate(d.getDate() - days);
    return d;
  }

  switch (range) {
    case '1d': d.setDate(d.getDate() - 5); break;
    case '5d': d.setDate(d.getDate() - 10); break;
    case '1mo': d.setMonth(d.getMonth() - 1); break;
    case '3mo': d.setMonth(d.getMonth() - 3); break;
    case '6mo': d.setMonth(d.getMonth() - 6); break;
    case '1y': d.setFullYear(d.getFullYear() - 1); break;
    case '2y': d.setFullYear(d.getFullYear() - 2); break;
    case '5y': d.setFullYear(d.getFullYear() - 5); break;
    case '10y': d.setFullYear(d.getFullYear() - 10); break;
    case 'max': d.setFullYear(d.getFullYear() - 25); break;
  }
  return d;
}

function effectiveInterval(interval: Interval, range: Range): Interval {
  if (interval === '1m' && !['1d', '5d'].includes(range)) return '15m';
  if ((interval === '5m' || interval === '15m') && !['1d', '5d', '1mo'].includes(range)) return '1h';
  if (interval === '1h' && ['5y', '10y', 'max'].includes(range)) return '1d';
  return interval;
}

function formatBarTime(date: Date, isIntraday: boolean): string {
  const iso = date.toISOString();
  return isIntraday ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
}

export async function fetchHistory(symbol: string, rawRange: Range, rawInterval: Interval): Promise<HistoryResponse> {
  const interval = effectiveInterval(rawInterval, rawRange);
  const range = rawRange;
  const cacheKey = `history:${symbol}:${range}:${interval}`;
  const isIntraday = ['1m', '5m', '15m', '1h'].includes(interval);
  const { value } = await marketCache.getOrFetch<HistoryResponse>(
    cacheKey,
    isIntraday ? 60_000 : 300_000,
    async () => {
  const period1 = rangeToStartDate(range, interval);
  const chart = await yf.chart(symbol, {
    period1,
    interval,
    events: 'div,split',
  });

  const rawQuotes = chart.quotes ?? [];
  const meta = chart.meta ?? {};

  const dividends: DividendEvent[] = (chart.events?.dividends ?? [])
    .map((d) => {
      const dt = d.date instanceof Date ? d.date : new Date(Number(d.date) * 1000);
      return {
        date: dt.toISOString().slice(0, 10),
        timestamp: dt.getTime(),
        amount: Number(d.amount ?? 0),
      };
    })
    .filter((d) => Number.isFinite(d.amount) && d.amount > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  const splits: SplitEvent[] = (chart.events?.splits ?? [])
    .map((s) => {
      const dt = s.date instanceof Date ? s.date : new Date(Number(s.date) * 1000);
      const num = Number(s.numerator ?? 1);
      const den = Math.max(1, Number(s.denominator ?? 1));
      return {
        date: dt.toISOString().slice(0, 10),
        timestamp: dt.getTime(),
        numerator: num,
        denominator: den,
        ratio: num / den,
        label: s.splitRatio || `${num}:${den}`,
      };
    })
    .filter((s) => Number.isFinite(s.ratio) && s.ratio > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  // Build clean OHLCV array
  const cleanQuotes = rawQuotes.filter(
    (q) =>
      q &&
      q.date instanceof Date &&
      typeof q.close === 'number' &&
      Number.isFinite(q.close) &&
      q.close > 0,
  );

  // Compute split-adjusted & dividend-reinvested Total Return Index
  const bars: OHLCVBar[] = [];
  let tri = 100;
  let prevAdjClose: number | null = null;
  let lastSplitRatio = 1;
  // Build cumulative forward split factors for nominal close reconstruction if needed
  const splitByDate = splits.map((s) => ({ ts: s.timestamp, ratio: s.ratio }));

  for (let i = 0; i < cleanQuotes.length; i++) {
    const q = cleanQuotes[i];
    const ts = q.date.getTime();
    const close = Number(q.close);
    const open = typeof q.open === 'number' && Number.isFinite(q.open) && q.open > 0 ? q.open : close;
    const high = typeof q.high === 'number' && Number.isFinite(q.high) && q.high > 0 ? Math.max(q.high, open, close) : Math.max(open, close);
    const low = typeof q.low === 'number' && Number.isFinite(q.low) && q.low > 0 ? Math.min(q.low, open, close) : Math.min(open, close);
    const adjClose = typeof q.adjclose === 'number' && Number.isFinite(q.adjclose) && q.adjclose > 0 ? q.adjclose : close;
    const volume = typeof q.volume === 'number' && Number.isFinite(q.volume) && q.volume >= 0 ? q.volume : 0;

    // Yahoo Finance historical close is already split-adjusted; reconstruct nominal using future splits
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
      dollarVolume: volume * close,
    });
  }

  const lastBar = bars[bars.length - 1];
  const prevBar = bars.length > 1 ? bars[bars.length - 2] : lastBar;

  const warnings: string[] = [];
  if (rawInterval !== interval) {
    warnings.push(`Interval adjusted from ${rawInterval} to ${interval} for ${range} window limits.`);
  }

  const response: HistoryResponse = {
    meta: {
      symbol: meta.symbol || symbol,
      currency: meta.currency || 'USD',
      exchangeName: meta.exchangeName || '',
      instrumentType: meta.instrumentType || 'EQUITY',
      shortName: meta.shortName || meta.symbol || symbol,
      longName: meta.longName || meta.shortName || symbol,
      regularMarketPrice: Number(meta.regularMarketPrice ?? lastBar?.splitAdjClose ?? 0),
      previousClose: Number(meta.chartPreviousClose ?? prevBar?.splitAdjClose ?? 0),
      regularMarketDayHigh: Number(meta.regularMarketDayHigh ?? lastBar?.high ?? 0),
      regularMarketDayLow: Number(meta.regularMarketDayLow ?? lastBar?.low ?? 0),
      regularMarketVolume: Number(meta.regularMarketVolume ?? lastBar?.volume ?? 0),
      fiftyTwoWeekHigh: Number(meta.fiftyTwoWeekHigh ?? 0),
      fiftyTwoWeekLow: Number(meta.fiftyTwoWeekLow ?? 0),
      timezone: meta.exchangeTimezoneName || 'UTC',
      interval,
      range,
    },
    bars,
    dividends,
    splits,
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };

  return response;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

// Cached risk-free rate from ^TNX (10Y Treasury yield)
async function getRiskFreeRate(): Promise<number> {
  const key = 'macro:rf:tnx';
  const cached = marketCache.get<number>(key);
  if (cached !== undefined) return cached;
  try {
    const ch = await yf.chart('^TNX', {
      period1: new Date(Date.now() - 10 * 86400000),
      interval: '1d',
    });
    const last = (ch.quotes ?? []).filter((q) => typeof q.close === 'number' && q.close > 0).at(-1);
    const rate = last && last.close ? Math.max(0.005, Math.min(0.15, last.close / 100)) : 0.043;
    marketCache.set(key, rate, 3_600_000);
    return rate;
  } catch {
    return 0.043;
  }
}

function normalizeContract(
  raw: Record<string, unknown>,
  expirationIso: string,
  spot: number,
  T: number,
  r: number,
  type: 'call' | 'put',
): { contract: OptionContract; estimated: boolean } {
  const strike = Number(raw.strike ?? 0);
  const bid = Number.isFinite(Number(raw.bid)) ? Number(raw.bid) : 0;
  const ask = Number.isFinite(Number(raw.ask)) ? Number(raw.ask) : 0;
  const lastPrice = Number.isFinite(Number(raw.lastPrice)) ? Number(raw.lastPrice) : 0;
  const mid = bid > 0 && ask > 0 ? 0.5 * (bid + ask) : lastPrice;
  const volume = Number.isFinite(Number(raw.volume)) ? Number(raw.volume) : 0;
  const openInterest = Number.isFinite(Number(raw.openInterest)) ? Number(raw.openInterest) : 0;
  let iv = Number(raw.impliedVolatility ?? 0);
  let estimated = false;

  if (!Number.isFinite(iv) || iv <= 0.005 || iv > 4.5) {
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
      contractSymbol: String(raw.contractSymbol ?? ''),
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
      ivEstimated: estimated,
    },
  };
}

export async function fetchOptions(symbol: string, requestedExp?: string): Promise<OptionsResponse> {
  const cacheKey = `options:${symbol}:${requestedExp || 'default'}`;
  const { value } = await marketCache.getOrFetch<OptionsResponse>(
    cacheKey,
    180_000,
    async () => {

  const r = await getRiskFreeRate();
  let primary;
  try {
    const opts = requestedExp && /^\d{4}-\d{2}-\d{2}$/.test(requestedExp)
      ? { date: new Date(`${requestedExp}T00:00:00Z`) }
      : {};
    primary = await yf.options(symbol, opts);
  } catch (err) {
    return {
      symbol,
      spot: 0,
      currency: 'USD',
      expirationDates: [],
      selectedExpiration: '',
      calls: [],
      puts: [],
      riskFreeRate: r,
      dividendYield: 0,
      provenance: 'LIVE',
      hasOptions: false,
      fetchedAt: new Date().toISOString(),
      warnings: [err instanceof Error ? err.message : 'Options chain unavailable for this symbol.'],
    };
  }

  const expDates = (primary.expirationDates ?? [])
    .map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)))
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
    .sort();

  const spot = Number(primary.quote?.regularMarketPrice ?? 0);
  const currency = String(primary.quote?.currency ?? 'USD');
  const divYieldRaw = Number((primary.quote as Record<string, unknown> | undefined)?.dividendYield ?? 0);
  const dividendYield = Number.isFinite(divYieldRaw) ? Math.min(0.15, divYieldRaw / 100) : 0;

  if (expDates.length === 0 || !primary.options?.[0] || spot <= 0) {
    return {
      symbol,
      spot,
      currency,
      expirationDates: expDates,
      selectedExpiration: '',
      calls: [],
      puts: [],
      riskFreeRate: r,
      dividendYield,
      provenance: 'LIVE',
      hasOptions: false,
      fetchedAt: new Date().toISOString(),
    };
  }

  const firstChain = primary.options[0];
  const selExp = requestedExp && expDates.includes(requestedExp)
    ? requestedExp
    : firstChain.expirationDate instanceof Date
      ? firstChain.expirationDate.toISOString().slice(0, 10)
      : expDates[0];

  const T = timeToExpiryYears(selExp);
  let anyEstimated = false;
  const calls: OptionContract[] = (firstChain.calls ?? []).map((c) => {
    const res = normalizeContract(c as unknown as Record<string, unknown>, selExp, spot, T, r, 'call');
    if (res.estimated) anyEstimated = true;
    return res.contract;
  });
  const puts: OptionContract[] = (firstChain.puts ?? []).map((p) => {
    const res = normalizeContract(p as unknown as Record<string, unknown>, selExp, spot, T, r, 'put');
    if (res.estimated) anyEstimated = true;
    return res.contract;
  });

  // Also grab up to 6 term-structure expirations for smile comparison & ATM term structure
  const chainsByExpiration: Record<string, { calls: OptionContract[]; puts: OptionContract[] }> = {
    [selExp]: { calls, puts },
  };

  // Sample front-weighted across expirationDates (max 11 extra parallel fetches -> up to 12 total expiries)
  // Near-term weeklies/monthlies carry the heaviest dealer gamma, while longer dates complete the surface.
  const extraTargets: string[] = [];
  if (expDates.length > 1) {
    const others = expDates.filter((e) => e !== selExp);
    const maxExtra = Math.min(11, others.length);
    const picked = new Set<number>();
    if (others.length <= maxExtra) {
      for (let i = 0; i < others.length; i++) picked.add(i);
    } else {
      // Take the first 5 nearest expirations consecutively for dense near-term gamma
      const frontCount = Math.min(5, Math.ceil(maxExtra * 0.45));
      for (let i = 0; i < frontCount; i++) picked.add(i);
      // Distribute remaining slots across the rest of the calendar with slight front-weighting (p=1.25)
      const remainingSlots = maxExtra - picked.size;
      const tailStart = frontCount;
      const tailSpan = others.length - 1 - tailStart;
      for (let i = 1; i <= remainingSlots && tailSpan >= 0; i++) {
        const frac = Math.pow(i / remainingSlots, 1.25);
        const idx = Math.min(others.length - 1, tailStart + Math.round(frac * tailSpan));
        picked.add(idx);
      }
      // Backfill if rounding collapsed two indices
      for (let i = 0; i < others.length && picked.size < maxExtra; i++) {
        picked.add(i);
      }
    }
    for (const idx of Array.from(picked).sort((a, b) => a - b)) {
      extraTargets.push(others[idx]);
    }
  }

  await Promise.allSettled(
    extraTargets.map(async (expIso) => {
      try {
        const sub = await yf.options(symbol, { date: new Date(`${expIso}T00:00:00Z`) });
        const ch = sub.options?.[0];
        if (!ch) return;
        const subT = timeToExpiryYears(expIso);
        chainsByExpiration[expIso] = {
          calls: (ch.calls ?? []).map((c) => normalizeContract(c as unknown as Record<string, unknown>, expIso, spot, subT, r, 'call').contract),
          puts: (ch.puts ?? []).map((p) => normalizeContract(p as unknown as Record<string, unknown>, expIso, spot, subT, r, 'put').contract),
        };
      } catch {
        // Ignore single expiry failure
      }
    }),
  );

  const provenance: ProvenanceStatus = anyEstimated ? 'ESTIMATED' : 'LIVE';
  const result: OptionsResponse = {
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
    fetchedAt: new Date().toISOString(),
  };

  return result;
    },
    {
      onHit: (cached) => ({ ...cached, provenance: 'CACHED' }),
      shouldCache: (res) => res.hasOptions,
    },
  );
  return value;
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

function toNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export async function fetchFundamentals(symbol: string): Promise<FundamentalsResponse> {
  const cacheKey = `fundamentals:${symbol}`;
  const { value } = await marketCache.getOrFetch<FundamentalsResponse>(
    cacheKey,
    1_800_000,
    async () => {

  const warnings: string[] = [];
  let qs: Record<string, unknown> = {};
  try {
    qs = (await yf.quoteSummary(symbol, {
      modules: [
        'price',
        'summaryDetail',
        'defaultKeyStatistics',
        'financialData',
        'assetProfile',
        'earningsHistory',
        'calendarEvents',
        'majorHoldersBreakdown',
      ],
    })) as unknown as Record<string, unknown>;
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : 'Quote summary partially unavailable.');
  }

  const priceMod = (qs.price ?? {}) as Record<string, unknown>;
  const detail = (qs.summaryDetail ?? {}) as Record<string, unknown>;
  const stats = (qs.defaultKeyStatistics ?? {}) as Record<string, unknown>;
  const fin = (qs.financialData ?? {}) as Record<string, unknown>;
  const profile = (qs.assetProfile ?? {}) as Record<string, unknown>;
  const holders = (qs.majorHoldersBreakdown ?? {}) as Record<string, unknown>;
  const cal = (qs.calendarEvents ?? {}) as Record<string, unknown>;
  const ehMod = (qs.earningsHistory ?? {}) as Record<string, unknown>;

  let quarterly: FinancialPeriod[] = [];
  let annual: FinancialPeriod[] = [];

  try {
    const startQ = new Date();
    startQ.setFullYear(startQ.getFullYear() - 5);
    const ftsQ = (await yf.fundamentalsTimeSeries(symbol, {
      period1: startQ,
      type: 'quarterly',
      module: 'all',
    })) as unknown as Record<string, unknown>[];

    quarterly = ftsQ
      .map((row) => {
        const dt = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date ?? '').slice(0, 10);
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
          periodType: 'quarterly' as const,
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
          dilutedEPS: eps,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));

    const startA = new Date();
    startA.setFullYear(startA.getFullYear() - 6);
    const ftsA = (await yf.fundamentalsTimeSeries(symbol, {
      period1: startA,
      type: 'annual',
      module: 'all',
    })) as unknown as Record<string, unknown>[];

    annual = ftsA
      .map((row) => {
        const dt = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date ?? '').slice(0, 10);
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
          periodType: 'annual' as const,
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
          dilutedEPS: toNum(row.dilutedEPS) ?? (netInc !== null && shares && shares > 0 ? netInc / shares : null),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : 'Fundamentals time series unavailable.');
  }

  const rawEh = (Array.isArray(ehMod.history) ? ehMod.history : []) as Record<string, unknown>[];
  const earningsHistory: EarningsRecord[] = rawEh
    .map((h) => {
      const qDt = h.quarter instanceof Date ? h.quarter.toISOString().slice(0, 10) : String(h.quarter ?? '').slice(0, 10);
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
        period: String(h.period ?? ''),
      };
    })
    .filter((x): x is EarningsRecord => x !== null)
    .sort((a, b) => a.quarter.localeCompare(b.quarter));

  const marketCap = toNum(priceMod.marketCap) ?? toNum(detail.marketCap);
  const fcfTotal = toNum(fin.freeCashflow);
  const fcfYield = marketCap && marketCap > 0 && fcfTotal !== null ? fcfTotal / marketCap : null;

  const calEarn = (cal.earnings ?? {}) as Record<string, unknown>;
  const calDates = Array.isArray(calEarn.earningsDate) ? calEarn.earningsDate : [];
  const nextEarnRaw = calDates[0];
  const nextEarningsDate =
    nextEarnRaw instanceof Date
      ? nextEarnRaw.toISOString().slice(0, 10)
      : typeof nextEarnRaw === 'string'
        ? nextEarnRaw.slice(0, 10)
        : null;

  const result: FundamentalsResponse = {
    symbol,
    shortName: String(priceMod.shortName ?? symbol),
    currency: String(priceMod.currency ?? 'USD'),
    sector: typeof profile.sector === 'string' ? profile.sector : null,
    industry: typeof profile.industry === 'string' ? profile.industry : null,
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
      nextEarningsDate,
    },
    quarterly,
    annual,
    earningsHistory,
    provenance: 'LIVE',
    pitLagApplied: true,
    fetchedAt: new Date().toISOString(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };

  return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

export async function fetchMulti(primary: string, peers: string[], range: Range): Promise<MultiResponse> {
  const uniqueSymbols = Array.from(new Set([primary, ...peers])).slice(0, 15);
  const cacheKey = `multi:${uniqueSymbols.join(',')}:${range}`;
  const { value } = await marketCache.getOrFetch<MultiResponse>(
    cacheKey,
    300_000,
    async () => {

  const period1 = rangeToStartDate(range, '1d');
  const warnings: string[] = [];
  const fetched = new Map<string, { shortName: string; currency: string; map: Map<string, number>; lastPrice: number | null }>();

  await Promise.all(
    uniqueSymbols.map(async (sym) => {
      try {
        const ch = await yf.chart(sym, { period1, interval: '1d' });
        const map = new Map<string, number>();
        let lastPrice: number | null = null;
        for (const q of ch.quotes ?? []) {
          if (!q?.date) continue;
          const val = typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close;
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            const dt = q.date.toISOString().slice(0, 10);
            map.set(dt, val);
            lastPrice = val;
          }
        }
        if (map.size > 0) {
          fetched.set(sym, {
            shortName: ch.meta?.shortName || sym,
            currency: ch.meta?.currency || 'USD',
            map,
            lastPrice,
          });
        } else {
          warnings.push(`No price series returned for ${sym}.`);
        }
      } catch {
        warnings.push(`Failed to fetch ${sym}.`);
      }
    }),
  );

  // Align to primary ticker's trading calendar (or union sorted if primary missing)
  const primaryData = fetched.get(primary);
  const dateSet = new Set<string>();
  if (primaryData) {
    for (const d of primaryData.map.keys()) dateSet.add(d);
  } else {
    for (const v of fetched.values()) for (const d of v.map.keys()) dateSet.add(d);
  }
  const alignedDates = Array.from(dateSet).sort();

  const series: MultiResponse['series'] = {};
  for (const sym of uniqueSymbols) {
    const item = fetched.get(sym);
    if (!item) continue;
    const closes: (number | null)[] = [];
    let lastKnown: number | null = null;
    for (const dt of alignedDates) {
      const val = item.map.get(dt);
      if (val !== undefined) {
        lastKnown = val;
        closes.push(val);
      } else {
        // Carry forward last known across holiday mismatches (e.g., NSE vs NYSE)
        closes.push(lastKnown);
      }
    }
    const logReturns: (number | null)[] = [null];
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
      lastPrice: item.lastPrice,
    };
  }

  const result: MultiResponse = {
    primary,
    symbols: uniqueSymbols.filter((s) => Boolean(series[s])),
    alignedDates,
    series,
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };

  return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

const ALLOWED_SEARCH_TYPES = new Set(['EQUITY', 'ETF', 'INDEX']);

export async function searchTickers(query: string): Promise<SearchResult[]> {
  const clean = query.trim().slice(0, 32);
  if (clean.length < 2) return [];
  const cacheKey = `search:${clean.toUpperCase()}`;
  const { value } = await marketCache.getOrFetch<SearchResult[]>(
    cacheKey,
    600_000,
    async () => {
      try {
        const res = await yf.search(clean, { quotesCount: 16, newsCount: 0 });
        const rawQuotes = (res.quotes ?? [])
          .filter((q) => 'symbol' in q && typeof q.symbol === 'string')
          .map((q) => {
            const rec = q as Record<string, unknown>;
            return {
              symbol: String(rec.symbol ?? ''),
              shortName: String(rec.shortname ?? rec.longname ?? rec.symbol ?? ''),
              exchange: String(rec.exchDisp ?? rec.exchange ?? ''),
              quoteType: String(rec.quoteType ?? 'EQUITY').toUpperCase(),
            };
          });
        const preferred = rawQuotes.filter((q) => ALLOWED_SEARCH_TYPES.has(q.quoteType));
        return (preferred.length > 0 ? preferred : rawQuotes).slice(0, 8);
      } catch {
        return [];
      }
    },
    { shouldCache: (arr) => arr.length > 0 },
  );
  return value;
}

const FACTOR_PROXY_SYMBOLS = ['SPY', 'IWM', 'IWB', 'IVE', 'IVW', 'MTUM', 'QUAL', 'USMV'] as const;

export async function fetchFactors(
  primary: string,
  peers: string[],
  range: Range,
): Promise<FactorsResponse> {
  const cleanPeers = Array.from(new Set([primary, ...peers.filter((p) => p !== primary)])).slice(0, 7);
  const cacheKey = `factors:${primary}:${cleanPeers.join(',')}:${range}`;
  const { value } = await marketCache.getOrFetch<FactorsResponse>(
    cacheKey,
    900_000,
    async () => {

  const allSeriesSymbols = Array.from(new Set([...FACTOR_PROXY_SYMBOLS, '^IRX', ...cleanPeers]));
  const period1 = rangeToStartDate(range, '1d');
  const warnings: string[] = [];

  const priceMaps = new Map<string, { shortName: string; map: Map<string, number>; lastPrice: number | null; fiftyTwoWeekHigh: number | null }>();

  // Fetch daily histories in parallel
  await Promise.all(
    allSeriesSymbols.map(async (sym) => {
      try {
        const ch = await yf.chart(sym, { period1, interval: '1d' });
        const map = new Map<string, number>();
        let lastPrice: number | null = null;
        let maxHigh: number | null = null;
        for (const q of ch.quotes ?? []) {
          if (!q?.date) continue;
          const val = sym === '^IRX'
            ? q.close
            : (typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close);
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            const dt = q.date.toISOString().slice(0, 10);
            map.set(dt, val);
            lastPrice = val;
            if (sym !== '^IRX' && (maxHigh === null || val > maxHigh)) maxHigh = val;
          }
        }
        const meta52 = toNum(ch.meta?.fiftyTwoWeekHigh);
        if (map.size > 0) {
          priceMaps.set(sym, {
            shortName: ch.meta?.shortName || sym,
            map,
            lastPrice,
            fiftyTwoWeekHigh: meta52 && meta52 > 0 ? meta52 : maxHigh,
          });
        } else {
          warnings.push(`No factor/price series returned for ${sym}.`);
        }
      } catch {
        warnings.push(`Failed to fetch daily series for ${sym}.`);
      }
    }),
  );

  // Align to primary trading calendar (fallback to SPY if primary missing)
  const primaryData = priceMaps.get(primary) ?? priceMaps.get('SPY');
  const dateSet = new Set<string>();
  if (primaryData) {
    for (const d of primaryData.map.keys()) dateSet.add(d);
  } else {
    for (const v of priceMaps.values()) for (const d of v.map.keys()) dateSet.add(d);
  }
  const alignedDates = Array.from(dateSet).sort();

  const alignCloses = (sym: string): (number | null)[] => {
    const entry = priceMaps.get(sym);
    if (!entry) return alignedDates.map(() => null);
    let lastKnown: number | null = null;
    return alignedDates.map((dt) => {
      const val = entry.map.get(dt);
      if (val !== undefined) {
        lastKnown = val;
        return val;
      }
      return lastKnown;
    });
  };

  const toLogReturns = (closes: (number | null)[]): (number | null)[] => {
    const out: (number | null)[] = [null];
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

  const closesMap: Record<string, (number | null)[]> = {};
  for (const sym of [...FACTOR_PROXY_SYMBOLS, ...cleanPeers]) {
    closesMap[sym] = alignCloses(sym);
  }
  const irxPctSeries = alignCloses('^IRX');

  // Fetch fundamental quality/value/earnings snapshots for each peer in parallel
  const fundMeta = new Map<string, { shortName?: string; roe: number | null; fcfYield: number | null; fiftyTwoWeekHigh: number | null; latestSurprisePct: number | null }>();
  await Promise.allSettled(
    cleanPeers.map(async (sym) => {
      try {
        const qs = (await yf.quoteSummary(sym, {
          modules: ['price', 'summaryDetail', 'financialData', 'earningsHistory'],
        })) as unknown as Record<string, unknown>;
        const priceMod = (qs.price ?? {}) as Record<string, unknown>;
        const detail = (qs.summaryDetail ?? {}) as Record<string, unknown>;
        const fin = (qs.financialData ?? {}) as Record<string, unknown>;
        const ehMod = (qs.earningsHistory ?? {}) as Record<string, unknown>;
        const marketCap = toNum(priceMod.marketCap) ?? toNum(detail.marketCap);
        const fcfTotal = toNum(fin.freeCashflow);
        const fcfYield = marketCap && marketCap > 0 && fcfTotal !== null ? fcfTotal / marketCap : null;
        const ehArr = (Array.isArray(ehMod.history) ? ehMod.history : []) as Record<string, unknown>[];
        let latestSurprisePct: number | null = null;
        for (let i = ehArr.length - 1; i >= 0; i--) {
          const sp = toNum(ehArr[i]?.surprisePercent);
          if (sp !== null) {
            latestSurprisePct = sp;
            break;
          }
        }
        fundMeta.set(sym, {
          shortName: typeof priceMod.shortName === 'string' ? priceMod.shortName : undefined,
          roe: toNum(fin.returnOnEquity),
          fcfYield,
          fiftyTwoWeekHigh: toNum(detail.fiftyTwoWeekHigh),
          latestSurprisePct,
        });
      } catch {
        // Indices / ETFs may lack quoteSummary fundamentals; handled gracefully
      }
    }),
  );

  const peerSnapshots: PeerFactorSnapshot[] = cleanPeers.map((sym) => {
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
      logReturns: toLogReturns(closes),
    };
  });

  const result: FactorsResponse = {
    primary,
    peers: cleanPeers.filter((p) => p !== primary),
    factorSymbols: [...FACTOR_PROXY_SYMBOLS],
    alignedDates,
    closesMap,
    irxPctSeries,
    peerSnapshots,
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };

  return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shiftIsoDate(isoDate: string, daysDelta: number): Date {
  const base = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(base + daysDelta * 86400000);
}

/**
 * Batch portfolio & historical crisis data fetcher for Workspace 12 (STRESS).
 * Aligns daily adjusted closes over a configurable lookback window (default 5y)
 * plus an optional historical crisis replay window with missing-symbol tracking
 * for downstream OLS beta proxy backfilling.
 */
export async function fetchStressData(
  rawSymbols: string[],
  crisisWindow?: { start: string; end: string } | null,
  rawLookbackYears = 5,
): Promise<StressApiResponse> {
  const cleanSymbols = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 12);
  if (cleanSymbols.length === 0) {
    cleanSymbols.push('AAPL', 'QQQ', 'SPY');
  }
  const lookbackYears = Math.max(1, Math.min(10, Math.round(rawLookbackYears)));

  const hasIndianTicker = cleanSymbols.some(
    (s) => s.endsWith('.NS') || s.endsWith('.BO') || s === '^NSEI' || s === '^BSESN',
  );
  const macroSymbols = ['^GSPC', '^VIX', '^TNX', '^IRX', 'DX-Y.NYB'];
  if (hasIndianTicker && !macroSymbols.includes('^NSEI')) macroSymbols.push('^NSEI');

  const validCrisis =
    crisisWindow &&
    ISO_DATE_RE.test(crisisWindow.start) &&
    ISO_DATE_RE.test(crisisWindow.end) &&
    crisisWindow.start < crisisWindow.end
      ? { start: crisisWindow.start, end: crisisWindow.end }
      : null;

  const sortedKeySyms = [...cleanSymbols].sort().join(',');
  const crisisKey = validCrisis ? `${validCrisis.start}_${validCrisis.end}` : 'none';
  const cacheKey = `stress:${sortedKeySyms}:${lookbackYears}y:${crisisKey}`;
  const { value } = await marketCache.getOrFetch<StressApiResponse>(
    cacheKey,
    900_000,
    async () => {

  const warnings: string[] = [];
  const rf = await getRiskFreeRate();
  const allLookbackSyms = Array.from(new Set([...cleanSymbols, ...macroSymbols]));
  const period1 = new Date();
  period1.setFullYear(period1.getFullYear() - lookbackYears);

  const lookbackMaps = new Map<string, Map<string, number>>();
  const spots: Record<string, number> = {};
  const dividendYields: Record<string, number> = {};

  await Promise.all(
    allLookbackSyms.map(async (sym) => {
      try {
        const ch = await yf.chart(sym, { period1, interval: '1d' });
        const map = new Map<string, number>();
        let lastVal = 0;
        const isYield = sym === '^TNX' || sym === '^IRX';
        for (const q of ch.quotes ?? []) {
          if (!q?.date) continue;
          const val = isYield
            ? q.close
            : (typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close);
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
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
    }),
  );

  // Align lookback calendar to ^GSPC (or union if ^GSPC missing)
  const spxMap = lookbackMaps.get('^GSPC');
  const dateSet = new Set<string>();
  if (spxMap && spxMap.size > 20) {
    for (const d of spxMap.keys()) dateSet.add(d);
  } else {
    for (const m of lookbackMaps.values()) for (const d of m.keys()) dateSet.add(d);
  }
  const lookbackDates = Array.from(dateSet).sort();
  const lookbackReturnDates = lookbackDates.slice(1);

  const lookbackReturns: Record<string, number[]> = {};
  for (const sym of allLookbackSyms) {
    const m = lookbackMaps.get(sym);
    if (!m) continue;
    let lastKnown: number | null = null;
    const closes: (number | null)[] = lookbackDates.map((d) => {
      const hit = m.get(d);
      if (hit !== undefined && hit > 0) lastKnown = hit;
      return lastKnown;
    });
    const rets: number[] = [];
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

  // Best-effort front-month (preferring 21–60 DTE) ATM IV & dividend yield per book symbol
  const atmIVs: Record<string, number> = {};
  await Promise.allSettled(
    cleanSymbols.map(async (sym) => {
      if (sym.startsWith('^') || sym.includes('=')) {
        atmIVs[sym] = sym === '^VIX' ? 0.65 : 0.16;
        dividendYields[sym] = 0;
        return;
      }
      try {
        const opt = await yf.options(sym, {});
        const quoteDiv = toNum((opt.quote as Record<string, unknown> | undefined)?.dividendYield);
        dividendYields[sym] = quoteDiv !== null ? Math.max(0, Math.min(0.15, quoteDiv / 100)) : 0;
        const spot = toNum(opt.quote?.regularMarketPrice) ?? spots[sym] ?? 0;
        if (spot > 0 && !spots[sym]) spots[sym] = spot;

        const exps = (opt.expirationDates ?? [])
          .map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)))
          .filter((s) => ISO_DATE_RE.test(s))
          .sort();
        const nowMs = Date.now();
        const idealExp = exps.find((e) => {
          const dte = (Date.parse(`${e}T00:00:00Z`) - nowMs) / 86400000;
          return dte >= 21 && dte <= 60;
        }) ?? exps.find((e) => (Date.parse(`${e}T00:00:00Z`) - nowMs) / 86400000 >= 7) ?? exps[0];

        let chain = opt.options?.[0];
        const firstIso = chain?.expirationDate instanceof Date ? chain.expirationDate.toISOString().slice(0, 10) : '';
        if (idealExp && idealExp !== firstIso) {
          const sub = await yf.options(sym, { date: new Date(`${idealExp}T00:00:00Z`) });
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
        // Fallback below
      }
      if (!atmIVs[sym]) {
        // Estimate trailing realized vol from lookback returns as sensible IV fallback
        const rets = lookbackReturns[sym] ?? [];
        const tail = rets.slice(-63).filter((r) => r !== 0);
        if (tail.length >= 15) {
          const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
          const v = tail.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, tail.length - 1);
          atmIVs[sym] = Math.max(0.08, Math.min(1.5, Math.sqrt(v * 252) * 1.1));
        } else {
          atmIVs[sym] = 0.25;
        }
      }
      if (dividendYields[sym] === undefined) dividendYields[sym] = 0;
    }),
  );

  // Historical crisis window replay fetch
  let crisisDates: string[] = [];
  const crisisCloses: Record<string, (number | null)[]> = {};
  const crisisReturns: Record<string, (number | null)[]> = {};
  let crisisVix: (number | null)[] = [];
  let crisisTnx: (number | null)[] = [];
  const missingCrisisSymbols: string[] = [];

  if (validCrisis) {
    const crisisPeriod1 = shiftIsoDate(validCrisis.start, -7);
    const crisisPeriod2 = shiftIsoDate(validCrisis.end, 3);
    const crisisSyms = Array.from(new Set([...cleanSymbols, '^GSPC', '^VIX', '^TNX']));
    const crisisMaps = new Map<string, Map<string, number>>();

    await Promise.all(
      crisisSyms.map(async (sym) => {
        try {
          const ch = await yf.chart(sym, {
            period1: crisisPeriod1,
            period2: crisisPeriod2,
            interval: '1d',
          });
          const m = new Map<string, number>();
          const isYieldOrVol = sym === '^VIX' || sym === '^TNX';
          for (const q of ch.quotes ?? []) {
            if (!q?.date) continue;
            const val = isYieldOrVol
              ? q.close
              : (typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close);
            if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
              const dt = q.date.toISOString().slice(0, 10);
              if (dt >= validCrisis.start && dt <= validCrisis.end) {
                m.set(dt, val);
              }
            }
          }
          if (m.size > 0) crisisMaps.set(sym, m);
        } catch {
          // Recorded in missingCrisisSymbols below
        }
      }),
    );

    const cAnchor = crisisMaps.get('^GSPC');
    const cDateSet = new Set<string>();
    if (cAnchor && cAnchor.size >= 5) {
      for (const d of cAnchor.keys()) cDateSet.add(d);
    } else {
      for (const m of crisisMaps.values()) for (const d of m.keys()) cDateSet.add(d);
    }
    crisisDates = Array.from(cDateSet).sort();

    const buildAligned = (sym: string): (number | null)[] => {
      const m = crisisMaps.get(sym);
      if (!m) return crisisDates.map(() => null);
      let lastKnown: number | null = null;
      return crisisDates.map((d) => {
        const v = m.get(d);
        if (v !== undefined && v > 0) lastKnown = v;
        return lastKnown;
      });
    };

    const toNullableLogReturns = (series: (number | null)[]): (number | null)[] => {
      const out: (number | null)[] = [null];
      for (let i = 1; i < series.length; i++) {
        const p0 = series[i - 1];
        const p1 = series[i];
        out.push(p0 !== null && p1 !== null && p0 > 0 && p1 > 0 ? Math.log(p1 / p0) : null);
      }
      return out;
    };

    for (const sym of Array.from(new Set([...cleanSymbols, '^GSPC']))) {
      const m = crisisMaps.get(sym);
      const validBarsInWindow = m ? m.size : 0;
      const aligned = buildAligned(sym);
      crisisCloses[sym] = aligned;
      crisisReturns[sym] = toNullableLogReturns(aligned);
      // Require meaningful coverage (>= 5 bars & >= 50% of window if window > 10 days)
      const minNeeded = Math.max(5, Math.floor(crisisDates.length * 0.5));
      if (sym !== '^GSPC' && validBarsInWindow < minNeeded) {
        missingCrisisSymbols.push(sym);
      }
    }

    crisisVix = buildAligned('^VIX');
    crisisTnx = buildAligned('^TNX');
  }

  const result: StressApiResponse = {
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
    provenance: 'LIVE',
    fetchedAt: new Date().toISOString(),
    warnings: warnings.length > 0 ? warnings : undefined,
  };

  return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

/**
 * Fetches live quote ticks for a batch of sanitized symbols in a single upstream call.
 * Used by the server-authoritative WebSocket tick hub (`/ws/ticks`).
 */
export async function fetchLiveQuotesBatch(rawSymbols: string[]): Promise<LiveTick[]> {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 20);
  if (clean.length === 0) return [];

  const nowMs = Date.now();
  const res = await yf.quote(clean.length === 1 ? clean[0] : clean);
  const quotes = Array.isArray(res) ? res : res ? [res] : [];
  const ticks: LiveTick[] = [];

  for (const q of quotes) {
    if (!q || typeof q !== 'object') continue;
    const rec = q as Record<string, unknown>;
    const sym = sanitizeSymbol(rec.symbol);
    const price = toNum(rec.regularMarketPrice);
    if (!sym || price === null || price <= 0) continue;

    const prevClose = toNum(rec.regularMarketPreviousClose) ?? price;
    const change = toNum(rec.regularMarketChange) ?? price - prevClose;
    const changePctRaw = toNum(rec.regularMarketChangePercent);
    const changePct = changePctRaw !== null
      ? changePctRaw / 100
      : prevClose > 0
        ? change / prevClose
        : 0;
    const volume = toNum(rec.regularMarketVolume) ?? 0;
    const dayHigh = toNum(rec.regularMarketDayHigh) ?? price;
    const dayLow = toNum(rec.regularMarketDayLow) ?? price;
    const bid = toNum(rec.bid);
    const ask = toNum(rec.ask);
    const marketState = typeof rec.marketState === 'string' ? rec.marketState : 'UNKNOWN';
    const rawTime = rec.regularMarketTime;
    const quoteMs =
      rawTime instanceof Date
        ? rawTime.getTime()
        : typeof rawTime === 'number' && Number.isFinite(rawTime)
          ? rawTime > 1e12 ? rawTime : rawTime * 1000
          : nowMs;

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
      receivedAt: nowMs,
    });
  }

  return ticks;
}

function sampleStd(values: number[]): number | null {
  if (values.length < 2) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  const mean = sum / values.length;
  let ss = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / (values.length - 1));
}

async function fetchSingleWatchlistItem(sym: string): Promise<{ item: WatchlistItem; cached: boolean } | null> {
  const cacheKey = `watchlist:item:${sym}`;
  const { value, cacheStatus } = await marketCache.getOrFetch<WatchlistItem | null>(
    cacheKey,
    60_000,
    async () => {
      try {
        const period1 = new Date(Date.now() - 85 * 86_400_000);
        const ch = await yf.chart(sym, { period1, interval: '1d' });
        const meta = ch.meta ?? {};
        const closes: number[] = [];
        for (const q of ch.quotes ?? []) {
          if (q && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
            closes.push(q.close);
          }
        }
        if (closes.length === 0) return null;

        const lastClose = closes[closes.length - 1];
        const prevCloseBar = closes.length > 1 ? closes[closes.length - 2] : lastClose;
        const metaPrice = toNum(meta.regularMarketPrice);
        const price = metaPrice !== null && metaPrice > 0 ? metaPrice : lastClose;
        const metaPrev = toNum(meta.chartPreviousClose ?? meta.previousClose);
        const prevClose =
          metaPrev !== null && metaPrev > 0 && Math.abs(price / metaPrev - 1) < 0.25 && closes.length <= 2
            ? metaPrev
            : prevCloseBar;
        const change = price - prevClose;
        const changePct = prevClose > 0 ? change / prevClose : 0;

        const tailCloses = closes.slice(-46);
        const rets: number[] = [];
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
        let regimeState: 0 | 1 | 2 = 1;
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
          currency: meta.currency || 'USD',
          sparkline: closes.slice(-20),
          rv21,
          regimeState,
          provenance: 'LIVE',
        };
      } catch {
        return null;
      }
    },
    {
      shouldCache: (v) => v !== null,
      onHit: (cached) => (cached ? { ...cached, provenance: 'CACHED' } : null),
    },
  );
  if (!value) return null;
  return { item: value, cached: cacheStatus === 'HIT' };
}

/**
 * Fetches batch watchlist quotes, 20-day sparklines, 21-day realized volatility,
 * and 10d-vs-45d volatility regime indicators for up to 30 symbols.
 */
export async function fetchWatchlistBatch(rawSymbols: string[]): Promise<WatchlistResponse> {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 30);

  if (clean.length === 0) {
    return { items: [], provenance: 'LIVE', fetchedAt: new Date().toISOString() };
  }

  const batchKey = `watchlist:batch:${[...clean].sort().join(',')}`;
  const { value, cacheStatus } = await marketCache.getOrFetch<WatchlistResponse>(
    batchKey,
    60_000,
    async () => {
      const results = await Promise.all(clean.map((sym) => fetchSingleWatchlistItem(sym)));
      const items: WatchlistItem[] = [];
      const errors: string[] = [];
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
        provenance: items.length > 0 && allCached ? 'CACHED' : 'LIVE',
        fetchedAt: new Date().toISOString(),
        ...(errors.length > 0 ? { errors } : {}),
      };
    },
    {
      onHit: (cached) => ({
        ...cached,
        provenance: 'CACHED',
        items: cached.items.map((it) => ({ ...it, provenance: 'CACHED' })),
      }),
    },
  );

  const orderMap = new Map(clean.map((s, idx) => [s, idx]));
  const ordered = [...value.items].sort(
    (a, b) => (orderMap.get(a.symbol) ?? 999) - (orderMap.get(b.symbol) ?? 999),
  );
  return {
    ...value,
    items: ordered,
    provenance: cacheStatus === 'HIT' ? 'CACHED' : value.provenance,
  };
}

export interface SignalsScanResponse {
  snapshots: TickerSignalSnapshot[];
  scannedAt: string;
  stats: {
    total: number;
    succeeded: number;
    optionsCovered: number;
    failedSymbols: string[];
  };
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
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

/**
 * Rate-limit-safe batch signal scanner (max 4 concurrent upstream fetches).
 * Daily 1Y OHLCV histories are cached for 3m; nearest-expiry options chains for 5m.
 */
export async function fetchSignalsBatch(
  rawSymbols: string[],
  includeOptions = true,
): Promise<SignalsScanResponse> {
  const clean = Array.from(
    new Set(rawSymbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 25);

  if (clean.length === 0) {
    return {
      snapshots: [],
      scannedAt: new Date().toISOString(),
      stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] },
    };
  }

  const results = await runWithConcurrency(clean, 4, async (sym): Promise<TickerSignalSnapshot | null> => {
    try {
      const histKey = `signals:hist:${sym}`;
      const { value: hist, cacheStatus: histCache } = await marketCache.getOrFetch(
        histKey,
        180_000,
        async () => {
          const period1 = new Date(Date.now() - 420 * 86_400_000);
          const ch = await yf.chart(sym, { period1, interval: '1d' });
          const dates: string[] = [];
          const closes: number[] = [];
          for (const q of ch.quotes ?? []) {
            if (q && q.date instanceof Date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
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
            prevCloseOverride: metaPrev !== null && metaPrev > 0 && dates.length <= 2 ? metaPrev : null,
          };
        },
        { shouldCache: (v) => v.dates.length >= 25 },
      );

      if (hist.dates.length < 25) return null;

      let optPayload: {
        calls: OptionContract[];
        puts: OptionContract[];
        expiration: string;
        riskFreeRate: number;
        dividendYield: number;
        spot?: number;
      } | null = null;

      // Skip options lookup for volatility/yield indices where Yahoo chains rarely exist
      const skipOptions = sym.startsWith('^VIX') || sym === '^TNX' || sym === '^IRX' || sym.endsWith('=X');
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
              spot: opt.spot,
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
        provenance: histCache === 'HIT' ? 'CACHED' : 'LIVE',
        options: optPayload,
      });
    } catch {
      return null;
    }
  });

  const snapshots: TickerSignalSnapshot[] = [];
  const failedSymbols: string[] = [];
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
    scannedAt: new Date().toISOString(),
    stats: {
      total: clean.length,
      succeeded: snapshots.length,
      optionsCovered,
      failedSymbols,
    },
  };
}

/**
 * Fetches US Treasury yield curve tenors (^IRX, ^FVX, ^TNX, ^TYX), credit ETFs (SHY, IEF, TLT, LQD, HYG),
 * market benchmark (^GSPC), active equity closes, and corporate balance-sheet debt snapshot for Merton modeling.
 * Cached for 15 minutes in the bounded server LRU cache.
 */
export async function fetchCreditData(symbol: string, range: Range): Promise<CreditApiResponse> {
  const allowedRange: Range = range === '1y' || range === '2y' || range === '5y' || range === '10y' ? range : '2y';
  const cacheKey = `credit:${symbol}:${allowedRange}`;
  const { value } = await marketCache.getOrFetch<CreditApiResponse>(
    cacheKey,
    900_000,
    async () => {
      const period1 = rangeToStartDate(allowedRange, '1d');
      const warnings: string[] = [];

      const macroTickers = [
        { key: 'irx', sym: '^IRX' },
        { key: 'fvx', sym: '^FVX' },
        { key: 'tnx', sym: '^TNX' },
        { key: 'tyx', sym: '^TYX' },
        { key: 'SHY', sym: 'SHY' },
        { key: 'IEF', sym: 'IEF' },
        { key: 'TLT', sym: 'TLT' },
        { key: 'LQD', sym: 'LQD' },
        { key: 'HYG', sym: 'HYG' },
        { key: 'GSPC', sym: '^GSPC' },
      ] as const;

      const seriesMaps = new Map<string, Map<string, number>>();
      let symShortName = symbol;
      let symCurrency = 'USD';
      let symQuoteType = 'EQUITY';
      let lastSymbolPrice: number | null = null;
      const symMap = new Map<string, number>();

      const fetchOneChart = async (sym: string): Promise<{ map: Map<string, number>; last: number | null; shortName: string; currency: string; quoteType: string } | null> => {
        try {
          const ch = await yf.chart(sym, { period1, interval: '1d' });
          const map = new Map<string, number>();
          let last: number | null = null;
          const isYield = sym.startsWith('^') && (sym === '^IRX' || sym === '^FVX' || sym === '^TNX' || sym === '^TYX');
          for (const q of ch.quotes ?? []) {
            if (!q?.date) continue;
            const rawVal = !isYield && typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close;
            if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
              const dt = q.date.toISOString().slice(0, 10);
              map.set(dt, rawVal);
              last = rawVal;
            }
          }
          return {
            map,
            last,
            shortName: ch.meta?.shortName || sym,
            currency: ch.meta?.currency || 'USD',
            quoteType: String((ch.meta as Record<string, unknown> | undefined)?.instrumentType ?? 'EQUITY').toUpperCase(),
          };
        } catch {
          return null;
        }
      };

      // Fetch macro tickers + active symbol in parallel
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

      // Align calendar to ^GSPC (fallback ^TNX or active symbol)
      const calMap = seriesMaps.get('GSPC') ?? seriesMaps.get('tnx') ?? symMap;
      const alignedDates = Array.from(calMap.keys()).sort();

      const alignWithForwardFill = (m: Map<string, number> | undefined): (number | null)[] => {
        if (!m || m.size === 0) return alignedDates.map(() => null);
        const out: (number | null)[] = [];
        let lastKnown: number | null = null;
        for (const dt of alignedDates) {
          const val = m.get(dt);
          if (val !== undefined) {
            lastKnown = val;
            out.push(val);
          } else {
            out.push(lastKnown);
          }
        }
        return out;
      };

      // Strict yield normalization guard on all 4 Treasury series
      const yieldKeys = ['irx', 'fvx', 'tnx', 'tyx'] as const;
      const yields = {
        irx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get('irx'))),
        fvx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get('fvx'))),
        tnx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get('tnx'))),
        tyx: normalizeYahooYieldSeries(alignWithForwardFill(seriesMaps.get('tyx'))),
      };
      const yieldProvenance: Record<'irx' | 'fvx' | 'tnx' | 'tyx', ProvenanceStatus> = {
        irx: yields.irx.some((v) => v !== null) ? 'LIVE' : 'ESTIMATED',
        fvx: yields.fvx.some((v) => v !== null) ? 'LIVE' : 'ESTIMATED',
        tnx: yields.tnx.some((v) => v !== null) ? 'LIVE' : 'ESTIMATED',
        tyx: yields.tyx.some((v) => v !== null) ? 'LIVE' : 'ESTIMATED',
      };
      for (const k of yieldKeys) {
        if (!seriesMaps.has(k)) {
          warnings.push(`Missing live Treasury series for ${k.toUpperCase()}.`);
        }
      }

      const etfCloses = {
        SHY: alignWithForwardFill(seriesMaps.get('SHY')),
        IEF: alignWithForwardFill(seriesMaps.get('IEF')),
        TLT: alignWithForwardFill(seriesMaps.get('TLT')),
        LQD: alignWithForwardFill(seriesMaps.get('LQD')),
        HYG: alignWithForwardFill(seriesMaps.get('HYG')),
        GSPC: alignWithForwardFill(seriesMaps.get('GSPC')),
      };
      const symbolCloses = alignWithForwardFill(symMap);

      // Extract corporate balance sheet snapshot for Merton (1974) / KMV modeling
      const isIndexLike = symbol.startsWith('^') || symbol.endsWith('=X') || symbol.endsWith('=F');
      let marketCap: number | null = null;
      let sharesOutstanding: number | null = null;
      let totalDebt: number | null = null;
      let shortTermDebt: number | null = null;
      let longTermDebt: number | null = null;
      let totalCash: number | null = null;
      let ebitda: number | null = null;
      let interestExpense: number | null = null;
      let quoteType = symQuoteType;
      let bsProvenance: ProvenanceStatus = 'ESTIMATED';

      if (!isIndexLike) {
        try {
          const qs = await yf.quoteSummary(symbol, {
            modules: ['price', 'financialData', 'defaultKeyStatistics'],
          });
          const p = (qs.price ?? {}) as Record<string, unknown>;
          const fd = (qs.financialData ?? {}) as Record<string, unknown>;
          const ks = (qs.defaultKeyStatistics ?? {}) as Record<string, unknown>;

          if (typeof p.quoteType === 'string' && p.quoteType) quoteType = p.quoteType.toUpperCase();
          if (typeof p.shortName === 'string' && p.shortName) symShortName = p.shortName;
          if (typeof p.currency === 'string' && p.currency) symCurrency = p.currency;

          marketCap = toNum(p.marketCap) ?? toNum(ks.enterpriseValue);
          sharesOutstanding = toNum(ks.sharesOutstanding);
          totalDebt = toNum(fd.totalDebt);
          totalCash = toNum(fd.totalCash);
          ebitda = toNum(fd.ebitda);
          bsProvenance = 'LIVE';
        } catch {
          warnings.push(`quoteSummary unavailable for ${symbol}.`);
        }

        const isEtf = quoteType === 'ETF' || quoteType === 'INDEX' || quoteType === 'MUTUALFUND' || quoteType === 'CURRENCY';
        if (!isEtf) {
          try {
            const ftsStart = new Date();
            ftsStart.setFullYear(ftsStart.getFullYear() - 2);
            const fts = await yf.fundamentalsTimeSeries(symbol, {
              period1: ftsStart,
              type: 'quarterly',
              module: 'all',
            });
            const rows = Array.isArray(fts) ? fts : [];
            for (let i = rows.length - 1; i >= 0; i--) {
              const rec = rows[i] as Record<string, unknown>;
              if (shortTermDebt === null) {
                shortTermDebt =
                  toNum(rec.currentDebt) ??
                  toNum(rec.currentDebtAndCapitalLeaseObligation) ??
                  toNum(rec.commercialPaper);
              }
              if (longTermDebt === null) {
                longTermDebt =
                  toNum(rec.longTermDebt) ??
                  toNum(rec.longTermDebtAndCapitalLeaseObligation);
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
            // Fall back cleanly to totalDebt heuristic
          }
        }
      }

      const isIndexOrEtf =
        isIndexLike ||
        quoteType === 'ETF' ||
        quoteType === 'INDEX' ||
        quoteType === 'MUTUALFUND' ||
        quoteType === 'CURRENCY';

      let kmvDefaultBarrier: number | null = null;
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
      const interestCoverage =
        ebitda !== null && interestExpense !== null && interestExpense > 0
          ? ebitda / interestExpense
          : null;

      const balanceSheet: CreditBalanceSheetSnapshot = {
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
        provenance: isIndexOrEtf ? 'LIVE' : bsProvenance,
      };

      const result: CreditApiResponse = {
        symbol,
        range: allowedRange,
        alignedDates,
        yields,
        yieldProvenance,
        etfCloses,
        symbolCloses,
        lastSymbolPrice,
        balanceSheet,
        provenance: 'LIVE',
        fetchedAt: new Date().toISOString(),
        warnings: warnings.length > 0 ? warnings : undefined,
      };

      return result;
    },
    { onHit: (cached) => ({ ...cached, provenance: 'CACHED' }) },
  );
  return value;
}

export interface ScanChunkResponse {
  rows: ScanRow[];
  failedSymbols: string[];
  benchmark: string;
  scannedAt: string;
}

/**
 * Progressive chunked full-universe quantitative screener fetcher (max 20 symbols/chunk).
 * Caches benchmark returns for 10 min, enforces concurrency cap 4, isolates per-symbol errors,
 * and skips Yahoo options chain lookups on .NS / .BO / index symbols.
 */
export async function fetchUniverseScanChunk(params: {
  symbols: string[];
  benchmark?: string;
  universeId?: UniverseId;
  includeOptions?: boolean;
}): Promise<ScanChunkResponse> {
  const cleanSymbols = Array.from(
    new Set(params.symbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 20);
  const benchmark = sanitizeSymbol(params.benchmark ?? '^GSPC') ?? '^GSPC';
  const includeOptions = Boolean(params.includeOptions);
  const sectorMap = params.universeId ? getSectorLookup(params.universeId) : new Map<string, string>();

  if (cleanSymbols.length === 0) {
    return {
      rows: [],
      failedSymbols: [],
      benchmark,
      scannedAt: new Date().toISOString(),
    };
  }

  // Fetch & cache benchmark daily close map for 10 minutes
  const { value: bmData } = await marketCache.getOrFetch<{ map: Map<string, number> }>(
    `scan:bm:${benchmark}`,
    600_000,
    async () => {
      try {
        const period1 = new Date(Date.now() - 450 * 86_400_000);
        const ch = await yf.chart(benchmark, { period1, interval: '1d' });
        const map = new Map<string, number>();
        for (const q of ch.quotes ?? []) {
          if (!q?.date) continue;
          const val = typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close;
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            map.set(q.date.toISOString().slice(0, 10), val);
          }
        }
        return { map };
      } catch {
        return { map: new Map<string, number>() };
      }
    },
    { shouldCache: (v) => v.map.size >= 25 },
  );

  const bmReturnsByDate = new Map<string, number>();
  {
    const bmDates = Array.from(bmData.map.keys()).sort();
    for (let i = 1; i < bmDates.length; i++) {
      const p0 = bmData.map.get(bmDates[i - 1])!;
      const p1 = bmData.map.get(bmDates[i])!;
      if (p0 > 0 && p1 > 0) {
        bmReturnsByDate.set(bmDates[i], Math.log(p1 / p0));
      }
    }
  }

  const results = await runWithConcurrency(cleanSymbols, 4, async (sym): Promise<ScanRow | null> => {
    try {
      const cacheKey = `scan:sym:${sym}`;
      const { value: hist, cacheStatus } = await marketCache.getOrFetch<{
        dates: string[];
        closes: number[];
        volumes: number[];
        high52: number | null;
        spotOverride: number | null;
      }>(
        cacheKey,
        300_000,
        async () => {
          const period1 = new Date(Date.now() - 450 * 86_400_000);
          const ch = await yf.chart(sym, { period1, interval: '1d' });
          const dates: string[] = [];
          const closes: number[] = [];
          const volumes: number[] = [];
          let maxClose = 0;
          for (const q of ch.quotes ?? []) {
            if (!q?.date) continue;
            const val = typeof q.adjclose === 'number' && q.adjclose > 0 ? q.adjclose : q.close;
            if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
              dates.push(q.date.toISOString().slice(0, 10));
              closes.push(val);
              volumes.push(typeof q.volume === 'number' && Number.isFinite(q.volume) && q.volume >= 0 ? q.volume : 0);
              if (val > maxClose) maxClose = val;
            }
          }
          const meta52 = toNum(ch.meta?.fiftyTwoWeekHigh);
          const metaSpot = toNum(ch.meta?.regularMarketPrice);
          return {
            dates,
            closes,
            volumes,
            high52: meta52 && meta52 > 0 ? meta52 : maxClose > 0 ? maxClose : null,
            spotOverride: metaSpot && metaSpot > 0 ? metaSpot : null,
          };
        },
        { shouldCache: (v) => v.dates.length >= 25 },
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
      const mom12_1 =
        n > 230 && closes[n - 22] > 0 && closes[Math.max(0, n - 252)] > 0
          ? closes[n - 22] / closes[Math.max(0, n - 252)] - 1
          : null;

      const trailing252 = closes.slice(-252);
      const peak52 = Math.max(hist.high52 ?? 0, ...trailing252);
      const dist52wHigh = peak52 > 0 ? last / peak52 - 1 : null;

      let aboveSma50: boolean | null = null;
      if (n >= 50) {
        let sum = 0;
        for (let i = n - 50; i < n; i++) sum += closes[i];
        aboveSma50 = closes[n - 1] > sum / 50;
      }

      let maxDd1y: number | null = null;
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

      const logRets: number[] = [];
      for (let i = 1; i < n; i++) {
        logRets.push(closes[i - 1] > 0 && closes[i] > 0 ? Math.log(closes[i] / closes[i - 1]) : 0);
      }

      const rv21Series = closeToCloseVol(closes, 21);
      const rv63Series = closeToCloseVol(closes, 63);
      const rv21 = rv21Series[rv21Series.length - 1] ?? null;
      const rv63 = rv63Series[rv63Series.length - 1] ?? null;
      const regRes = classifyVolatilityRegimes(rv21Series, 3);
      const regime = (regRes.regimes[regRes.regimes.length - 1] ?? null) as 0 | 1 | 2 | null;
      const prevRegime = (regRes.regimes.length >= 2 ? regRes.regimes[regRes.regimes.length - 2] ?? null : null) as 0 | 1 | 2 | null;
      const regimeFlipped = regime !== null && prevRegime !== null && regime !== prevRegime;

      let garchVol: number | null = null;
      if (logRets.length >= 40) {
        try {
          const gFit = fitGarch11(logRets.slice(-252));
          const lastG = gFit.series[gFit.series.length - 1];
          garchVol = typeof lastG === 'number' && Number.isFinite(lastG) ? lastG : gFit.unconditionalVol;
        } catch {
          garchVol = null;
        }
      }

      let var99: number | null = null;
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

      let amihudZ: number | null = null;
      if (n >= 60) {
        const illiq: number[] = [];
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

      let beta63: number | null = null;
      let resMomRaw: number | null = null;
      let ivol: number | null = null;
      if (bmReturnsByDate.size >= 25) {
        const alignedAsset: (number | null)[] = [];
        const alignedBm: (number | null)[] = [];
        for (let i = 1; i < n; i++) {
          const br = bmReturnsByDate.get(dates[i]);
          if (br !== undefined) {
            alignedAsset.push(logRets[i - 1]);
            alignedBm.push(br);
          }
        }
        if (alignedAsset.length >= 45) {
          const betaRes = computeRollingBetaAlpha(
            alignedAsset,
            alignedBm,
            Math.min(63, Math.floor(alignedAsset.length * 0.7)),
          );
          const lastB = betaRes.beta[betaRes.beta.length - 1];
          if (typeof lastB === 'number' && Number.isFinite(lastB)) {
            beta63 = lastB;
          }
          const bUse = beta63 ?? 1.0;
          const tailLen = Math.min(126, alignedAsset.length);
          const resArr: number[] = [];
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

      let atmIv: number | null = null;
      let vrp: number | null = null;
      let zeroGammaDistPct: number | null = null;
      let optionsAvailable = false;
      const skipOptions =
        !includeOptions || sym.endsWith('.NS') || sym.endsWith('.BO') || sym.startsWith('^') || sym.endsWith('=X');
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
      const sector = sectorMap.get(sym) ?? (sym.endsWith('.NS') ? 'India Equity' : 'Global Equity');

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
        provenance: cacheStatus === 'HIT' ? 'CACHED' : 'LIVE',
      };
    } catch {
      return null;
    }
  });

  const rows: ScanRow[] = [];
  const failedSymbols: string[] = [];
  for (let i = 0; i < cleanSymbols.length; i++) {
    const r = results[i];
    if (r) rows.push(r);
    else failedSymbols.push(cleanSymbols[i]);
  }

  return {
    rows,
    failedSymbols,
    benchmark,
    scannedAt: new Date().toISOString(),
  };
}

export interface BlotterMtmRequestItem {
  symbol: string;
  fromDate: string; // YYYY-MM-DD
}

export interface BlotterMtmSymbolResult {
  symbol: string;
  currency: string;
  latestPrice: number | null;
  latestDate: string | null;
  bars: { time: string; high: number; low: number; close: number }[];
  provenance: 'LIVE' | 'CACHED' | 'ESTIMATED';
}

function chooseRangeForDate(fromDate: string): Range {
  const ts = Date.parse(fromDate.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(ts)) return '2y';
  const ageDays = (Date.now() - ts) / 86_400_000;
  if (ageDays <= 170) return '6mo';
  if (ageDays <= 350) return '1y';
  if (ageDays <= 700) return '2y';
  if (ageDays <= 1800) return '5y';
  return '10y';
}

export async function fetchBlotterMtm(
  requests: BlotterMtmRequestItem[],
): Promise<{ items: Record<string, BlotterMtmSymbolResult>; failedSymbols: string[]; fetchedAt: string }> {
  // Deduplicate symbols keeping earliest fromDate per symbol, cap at 30 unique symbols
  const earliestBySymbol = new Map<string, string>();
  for (const r of requests) {
    const sym = sanitizeSymbol(r.symbol);
    if (!sym) continue;
    const d = typeof r.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.fromDate) ? r.fromDate : '2024-01-01';
    const prev = earliestBySymbol.get(sym);
    if (!prev || d < prev) earliestBySymbol.set(sym, d);
  }

  const entries = Array.from(earliestBySymbol.entries()).slice(0, 30);
  const items: Record<string, BlotterMtmSymbolResult> = {};
  const failedSymbols: string[] = [];

  const results = await runWithConcurrency(entries, 4, async ([sym, fromDate]) => {
    try {
      const range = chooseRangeForDate(fromDate);
      const cacheKey = `blotter_mtm:${sym}:${range}`;
      const { value: hist, cacheStatus } = await marketCache.getOrFetch<HistoryResponse>(
        cacheKey,
        300_000, // 5 min TTL
        () => fetchHistory(sym, range, '1d'),
      );
      const filteredBars = (hist.bars ?? [])
        .filter((b) => b.time.slice(0, 10) >= fromDate && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close))
        .map((b) => ({
          time: b.time.slice(0, 10),
          high: b.high,
          low: b.low,
          close: b.splitAdjClose > 0 ? b.splitAdjClose : b.close,
        }));
      const lastBar = hist.bars?.at(-1);
      const latestPrice =
        Number.isFinite(hist.meta?.regularMarketPrice) && hist.meta.regularMarketPrice > 0
          ? hist.meta.regularMarketPrice
          : lastBar && lastBar.splitAdjClose > 0
            ? lastBar.splitAdjClose
            : null;
      return {
        sym,
        payload: {
          symbol: sym,
          currency: hist.meta?.currency || 'USD',
          latestPrice,
          latestDate: lastBar?.time?.slice(0, 10) ?? null,
          bars: filteredBars,
          provenance: cacheStatus === 'HIT' ? 'CACHED' : hist.provenance,
        } satisfies BlotterMtmSymbolResult,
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
    fetchedAt: new Date().toISOString(),
  };
}



