import type { OptionContract } from './types';
import { blackScholesGreeks } from './options';

export type ChainMoneynessFilter = 'all' | 'itm' | 'otm';
export type ChainRangeFilter = '5' | '10' | '20' | 'all';
export type ChainSortKey =
  | 'strike'
  | 'callMid'
  | 'callIV'
  | 'callDelta'
  | 'callGamma'
  | 'callTheta'
  | 'callVega'
  | 'callOI'
  | 'callVol'
  | 'callGEX'
  | 'putMid'
  | 'putIV'
  | 'putDelta'
  | 'putGamma'
  | 'putTheta'
  | 'putVega'
  | 'putOI'
  | 'putVol'
  | 'putGEX'
  | 'netGEX';

export interface EnrichedChainSide {
  contract: OptionContract;
  mid: number;
  spreadPct: number | null;
  iv: number;
  delta: number;
  gamma: number;
  theta: number; // per calendar day
  vega: number; // per 1% IV move
  vanna: number; // per 1% IV move
  charm: number; // per calendar day
  gex: number; // $M per 1% spot move (calls >= 0, puts <= 0)
  itm: boolean;
}

export interface EnrichedChainRow {
  strike: number;
  moneynessPct: number; // (strike/spot - 1) * 100
  isATM: boolean;
  isCallWall: boolean;
  isPutWall: boolean;
  isMaxPain: boolean;
  call: EnrichedChainSide | null;
  put: EnrichedChainSide | null;
  netGEX: number;
}

export interface OptionsChainFilterConfig {
  moneyness?: ChainMoneynessFilter;
  rangePct?: ChainRangeFilter;
  minOI?: number;
  minVolume?: number;
  sortBy?: ChainSortKey;
  sortDir?: 'asc' | 'desc';
  maxPain?: number | null;
}

function buildSide(
  type: 'call' | 'put',
  c: OptionContract,
  spot: number,
  T: number,
  r: number,
  q: number,
): EnrichedChainSide {
  const iv = c.impliedVolatility > 0.01 && c.impliedVolatility < 4 ? c.impliedVolatility : 0.25;
  const g = blackScholesGreeks(type, spot, c.strike, T, r, iv, q);
  const mid = c.bid > 0 && c.ask > 0 && c.ask >= c.bid ? 0.5 * (c.bid + c.ask) : c.mid > 0 ? c.mid : c.lastPrice;
  const spreadPct = c.bid > 0 && c.ask > 0 && mid > 0 ? ((c.ask - c.bid) / mid) * 100 : null;
  const gammaFactor = (100 * spot * spot * 0.01) / 1e6;
  const rawGex = Math.max(0, c.openInterest || 0) * g.gamma * gammaFactor;
  const gex = type === 'call' ? rawGex : -rawGex;

  return {
    contract: c,
    mid,
    spreadPct,
    iv: c.impliedVolatility > 0 ? c.impliedVolatility : iv,
    delta: g.delta,
    gamma: g.gamma,
    theta: g.theta / 365,
    vega: g.vega / 100,
    vanna: g.vanna,
    charm: g.charm,
    gex,
    itm: type === 'call' ? spot > c.strike : spot < c.strike,
  };
}

/**
 * Joins calls and puts by strike and enriches each side with Black-Scholes Greeks,
 * dollar GEX, bid/ask spread %, and structural markers (ATM, CW, PW, Max Pain).
 */
export function buildEnrichedOptionsChain(
  calls: OptionContract[],
  puts: OptionContract[],
  spot: number,
  T: number,
  r = 0.043,
  q = 0,
  maxPain: number | null = null,
): EnrichedChainRow[] {
  if (!Number.isFinite(spot) || spot <= 0) return [];
  const map = new Map<number, { call?: OptionContract; put?: OptionContract }>();

  for (const c of calls) {
    if (!Number.isFinite(c.strike) || c.strike <= 0) continue;
    const prev = map.get(c.strike) ?? {};
    prev.call = c;
    map.set(c.strike, prev);
  }
  for (const p of puts) {
    if (!Number.isFinite(p.strike) || p.strike <= 0) continue;
    const prev = map.get(p.strike) ?? {};
    prev.put = p;
    map.set(p.strike, prev);
  }

  const strikes = Array.from(map.keys()).sort((a, b) => a - b);
  let atmStrike = -1;
  let atmDist = Infinity;
  let cwStrike = -1;
  let maxCallGex = 0;
  let pwStrike = -1;
  let minPutGex = 0;

  const rows: EnrichedChainRow[] = strikes.map((strike) => {
    const entry = map.get(strike)!;
    const call = entry.call ? buildSide('call', entry.call, spot, T, r, q) : null;
    const put = entry.put ? buildSide('put', entry.put, spot, T, r, q) : null;
    const dist = Math.abs(strike - spot);
    if (dist < atmDist) {
      atmDist = dist;
      atmStrike = strike;
    }
    if (call && call.gex > maxCallGex) {
      maxCallGex = call.gex;
      cwStrike = strike;
    }
    if (put && put.gex < minPutGex) {
      minPutGex = put.gex;
      pwStrike = strike;
    }
    return {
      strike,
      moneynessPct: ((strike / spot) - 1) * 100,
      isATM: false,
      isCallWall: false,
      isPutWall: false,
      isMaxPain: maxPain !== null && Math.abs(strike - maxPain) < 1e-6,
      call,
      put,
      netGEX: (call?.gex ?? 0) + (put?.gex ?? 0),
    };
  });

  for (const row of rows) {
    row.isATM = row.strike === atmStrike;
    row.isCallWall = cwStrike > 0 && row.strike === cwStrike;
    row.isPutWall = pwStrike > 0 && row.strike === pwStrike;
  }

  return rows;
}

function getSortValue(row: EnrichedChainRow, key: ChainSortKey): number {
  switch (key) {
    case 'strike': return row.strike;
    case 'callMid': return row.call?.mid ?? -Infinity;
    case 'callIV': return row.call?.iv ?? -Infinity;
    case 'callDelta': return row.call?.delta ?? -Infinity;
    case 'callGamma': return row.call?.gamma ?? -Infinity;
    case 'callTheta': return row.call?.theta ?? -Infinity;
    case 'callVega': return row.call?.vega ?? -Infinity;
    case 'callOI': return row.call?.contract.openInterest ?? -Infinity;
    case 'callVol': return row.call?.contract.volume ?? -Infinity;
    case 'callGEX': return row.call?.gex ?? -Infinity;
    case 'putMid': return row.put?.mid ?? -Infinity;
    case 'putIV': return row.put?.iv ?? -Infinity;
    case 'putDelta': return row.put?.delta ?? -Infinity;
    case 'putGamma': return row.put?.gamma ?? -Infinity;
    case 'putTheta': return row.put?.theta ?? -Infinity;
    case 'putVega': return row.put?.vega ?? -Infinity;
    case 'putOI': return row.put?.contract.openInterest ?? -Infinity;
    case 'putVol': return row.put?.contract.volume ?? -Infinity;
    case 'putGEX': return row.put?.gex ?? Infinity;
    case 'netGEX': return row.netGEX;
  }
}

export function filterAndSortChain(
  rows: EnrichedChainRow[],
  config: OptionsChainFilterConfig,
): EnrichedChainRow[] {
  const {
    moneyness = 'all',
    rangePct = 'all',
    minOI = 0,
    minVolume = 0,
    sortBy = 'strike',
    sortDir = 'asc',
  } = config;

  const filtered = rows.filter((row) => {
    if (rangePct !== 'all') {
      const lim = Number(rangePct);
      if (Math.abs(row.moneynessPct) > lim) return false;
    }
    if (moneyness === 'itm') {
      const callItm = row.call?.itm ?? false;
      const putItm = row.put?.itm ?? false;
      if (!callItm && !putItm) return false;
    } else if (moneyness === 'otm') {
      const callOtm = row.call ? !row.call.itm : false;
      const putOtm = row.put ? !row.put.itm : false;
      if (!callOtm && !putOtm) return false;
    }
    if (minOI > 0) {
      const bestOI = Math.max(row.call?.contract.openInterest ?? 0, row.put?.contract.openInterest ?? 0);
      if (bestOI < minOI) return false;
    }
    if (minVolume > 0) {
      const bestVol = Math.max(row.call?.contract.volume ?? 0, row.put?.contract.volume ?? 0);
      if (bestVol < minVolume) return false;
    }
    return true;
  });

  const dir = sortDir === 'desc' ? -1 : 1;
  return filtered.slice().sort((a, b) => {
    const va = getSortValue(a, sortBy);
    const vb = getSortValue(b, sortBy);
    if (va === vb) return a.strike - b.strike;
    return (va - vb) * dir;
  });
}
