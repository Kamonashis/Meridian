// server.ts
import http from "http";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

// src/server/yahooService.ts
import YahooFinance from "yahoo-finance2";

// src/lib/quant/stats.ts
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
  for (let i = 0; i < 20; i++) {
    const g = blackScholesGreeks(type, S, K, T, r, vol, q);
    const diff = g.price - marketPrice;
    if (Math.abs(diff) < 1e-5) return Math.max(0.01, Math.min(4, vol));
    if (g.vega < 1e-6) break;
    const next = vol - diff / g.vega;
    if (next <= 5e-3 || next >= 5) break;
    vol = next;
  }
  let lo = 5e-3;
  let hi = 4;
  for (let i = 0; i < 45; i++) {
    const mid = 0.5 * (lo + hi);
    const price = blackScholesGreeks(type, S, K, T, r, mid, q).price;
    if (Math.abs(price - marketPrice) < 1e-4) return mid;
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
  const uniqueSymbols = Array.from(/* @__PURE__ */ new Set([primary, ...peers])).slice(0, 9);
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
async function searchTickers(query) {
  const clean = query.trim().slice(0, 32);
  if (!clean) return [];
  const cacheKey = `search:${clean.toUpperCase()}`;
  const cached = marketCache.get(cacheKey);
  if (cached !== void 0) return cached;
  try {
    const res = await yf.search(clean, { quotesCount: 10, newsCount: 0 });
    const out = (res.quotes ?? []).filter((q) => "symbol" in q && typeof q.symbol === "string").map((q) => {
      const rec = q;
      return {
        symbol: String(rec.symbol ?? ""),
        shortName: String(rec.shortname ?? rec.longname ?? rec.symbol ?? ""),
        exchange: String(rec.exchDisp ?? rec.exchange ?? ""),
        quoteType: String(rec.quoteType ?? "EQUITY")
      };
    }).slice(0, 10);
    marketCache.set(cacheKey, out, 3e5);
    return out;
  } catch {
    return [];
  }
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
              const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
              const v = tail.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, tail.length - 1);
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
      const peers = rawPeers.split(",").map((s) => sanitizeSymbol(s)).filter((s) => s !== null).slice(0, 8);
      const range = sanitizeRange(req.query.range ?? "2y");
      const data = await fetchMulti(primary, peers, range);
      res.setHeader("X-Cache", data.provenance === "CACHED" ? "HIT" : "MISS");
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch multi-asset series.";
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
  app.get("/api/market/search", async (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.slice(0, 32) : "";
      const results = await searchTickers(q);
      return res.json({ results });
    } catch {
      return res.json({ results: [] });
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
