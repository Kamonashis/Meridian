import type { OptionContract } from './types';
import { blackScholesGreeks } from './options';

export interface OptionsLevels {
  maxPain: number | null;
  expectedMove: number | null; // 1σ dollar move over remaining T
  expectedMovePct: number | null; // fractional (e.g. 0.045 = ±4.5%)
  expectedMoveUpper: number | null;
  expectedMoveLower: number | null;
  straddlePrice: number | null; // ATM Call mid + ATM Put mid
  straddleStrike: number | null;
  atmIV: number | null;
  method: 'straddle' | 'iv' | 'none';
}

function effectivePrice(c?: OptionContract): number {
  if (!c) return 0;
  if (c.bid > 0 && c.ask > 0 && c.ask >= c.bid) return 0.5 * (c.bid + c.ask);
  if (c.mid > 0) return c.mid;
  if (c.lastPrice > 0) return c.lastPrice;
  return 0;
}

/**
 * Computes the Max Pain strike: the settlement price minimizing aggregate intrinsic
 * option value paid to call + put holders weighted by open interest.
 */
export function computeMaxPain(calls: OptionContract[], puts: OptionContract[]): number | null {
  const strikeMap = new Map<number, { callOI: number; putOI: number }>();
  let totalOI = 0;

  for (const c of calls) {
    if (!Number.isFinite(c.strike) || c.strike <= 0) continue;
    const oi = Math.max(0, c.openInterest || 0);
    const entry = strikeMap.get(c.strike) ?? { callOI: 0, putOI: 0 };
    entry.callOI += oi;
    strikeMap.set(c.strike, entry);
    totalOI += oi;
  }
  for (const p of puts) {
    if (!Number.isFinite(p.strike) || p.strike <= 0) continue;
    const oi = Math.max(0, p.openInterest || 0);
    const entry = strikeMap.get(p.strike) ?? { callOI: 0, putOI: 0 };
    entry.putOI += oi;
    strikeMap.set(p.strike, entry);
    totalOI += oi;
  }

  if (strikeMap.size === 0 || totalOI <= 0) return null;

  const entries = Array.from(strikeMap.entries()).sort((a, b) => a[0] - b[0]);
  let bestStrike: number | null = null;
  let minPayout = Infinity;

  for (let i = 0; i < entries.length; i++) {
    const settle = entries[i][0];
    let payout = 0;
    for (let j = 0; j < entries.length; j++) {
      const [k, { callOI, putOI }] = entries[j];
      if (settle > k) payout += (settle - k) * callOI * 100;
      else if (settle < k) payout += (k - settle) * putOI * 100;
    }
    if (payout < minPayout) {
      minPayout = payout;
      bestStrike = settle;
    }
  }

  return bestStrike;
}

/**
 * Computes Max Pain and 1-sigma Expected Move (from ATM straddle mid-price when quoted,
 * falling back to BS ATM IV * sqrt(T)) for a single expiration chain.
 */
export function computeOptionsLevels(
  calls: OptionContract[],
  puts: OptionContract[],
  spot: number,
  T: number,
  r = 0.043,
  q = 0,
): OptionsLevels {
  const maxPain = computeMaxPain(calls, puts);
  if (!Number.isFinite(spot) || spot <= 0 || (calls.length === 0 && puts.length === 0)) {
    return {
      maxPain,
      expectedMove: null,
      expectedMovePct: null,
      expectedMoveUpper: null,
      expectedMoveLower: null,
      straddlePrice: null,
      straddleStrike: null,
      atmIV: null,
      method: 'none',
    };
  }

  const callByStrike = new Map<number, OptionContract>();
  const putByStrike = new Map<number, OptionContract>();
  const strikes = new Set<number>();

  for (const c of calls) {
    if (c.strike > 0) {
      callByStrike.set(c.strike, c);
      strikes.add(c.strike);
    }
  }
  for (const p of puts) {
    if (p.strike > 0) {
      putByStrike.set(p.strike, p);
      strikes.add(p.strike);
    }
  }

  const sortedStrikes = Array.from(strikes).sort((a, b) => a - b);

  // Nearest strike with both a call & put quoted (for clean ATM straddle)
  let straddleStrike: number | null = null;
  let straddlePrice: number | null = null;
  let bestStraddleDist = Infinity;

  let atmIV: number | null = null;
  let bestIvDist = Infinity;

  for (const k of sortedStrikes) {
    const c = callByStrike.get(k);
    const p = putByStrike.get(k);
    const dist = Math.abs(k - spot);

    const cp = effectivePrice(c);
    const pp = effectivePrice(p);
    if (cp > 0 && pp > 0 && dist < bestStraddleDist) {
      bestStraddleDist = dist;
      straddleStrike = k;
      straddlePrice = cp + pp;
    }

    const cIV = c && c.impliedVolatility > 0.01 && c.impliedVolatility < 4 ? c.impliedVolatility : 0;
    const pIV = p && p.impliedVolatility > 0.01 && p.impliedVolatility < 4 ? p.impliedVolatility : 0;
    if ((cIV > 0 || pIV > 0) && dist < bestIvDist) {
      bestIvDist = dist;
      atmIV = cIV > 0 && pIV > 0 ? 0.5 * (cIV + pIV) : cIV || pIV;
    }
  }

  // Standard desk approximation: ~0.85 * ATM straddle price ≈ 1σ move (since E[|Z|] = sqrt(2/pi) ≈ 0.798)
  // Fallback: S * ATM_IV * sqrt(T)
  const safeT = Math.max(T, 1 / 365);
  let expectedMove: number | null = null;
  let method: 'straddle' | 'iv' | 'none' = 'none';

  if (straddlePrice !== null && straddlePrice > 0) {
    // Use BS-weighted straddle check so stale deep quotes can't dominate
    const bsFloor =
      atmIV !== null && atmIV > 0
        ? (blackScholesGreeks('call', spot, spot, safeT, r, atmIV, q).price +
            blackScholesGreeks('put', spot, spot, safeT, r, atmIV, q).price) *
          0.35
        : 0;
    if (straddlePrice >= bsFloor) {
      expectedMove = straddlePrice * 0.85;
      method = 'straddle';
    }
  }

  if (expectedMove === null && atmIV !== null && atmIV > 0) {
    expectedMove = spot * atmIV * Math.sqrt(safeT);
    method = 'iv';
  }

  if (expectedMove === null || !Number.isFinite(expectedMove) || expectedMove <= 0) {
    return {
      maxPain,
      expectedMove: null,
      expectedMovePct: null,
      expectedMoveUpper: null,
      expectedMoveLower: null,
      straddlePrice,
      straddleStrike,
      atmIV,
      method: 'none',
    };
  }

  return {
    maxPain,
    expectedMove,
    expectedMovePct: expectedMove / spot,
    expectedMoveUpper: spot + expectedMove,
    expectedMoveLower: Math.max(0.01, spot - expectedMove),
    straddlePrice,
    straddleStrike,
    atmIV,
    method,
  };
}
