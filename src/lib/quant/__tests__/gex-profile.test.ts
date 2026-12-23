import { describe, expect, it } from 'vitest';
import { buildGEXStrikeProfile } from '../gex-profile';
import { computeGEXAndSkew, timeToExpiryYears } from '../options';
import type { OptionContract, OptionsResponse } from '../types';

function mk(strike: number, exp: string, oi: number, volume: number, iv = 0.25): OptionContract {
  return {
    contractSymbol: `OPT_${exp}_${strike}`,
    strike,
    expiration: exp,
    lastPrice: 4,
    bid: 3.9,
    ask: 4.1,
    mid: 4,
    volume,
    openInterest: oi,
    impliedVolatility: iv,
    inTheMoney: false,
  };
}

function mkOptions(
  chains: Record<string, { calls: OptionContract[]; puts: OptionContract[] }>,
  spot = 100,
): OptionsResponse {
  const exps = Object.keys(chains).sort();
  const sel = exps[0] ?? '';
  return {
    symbol: 'TEST',
    spot,
    currency: 'USD',
    expirationDates: exps,
    selectedExpiration: sel,
    calls: sel ? chains[sel].calls : [],
    puts: sel ? chains[sel].puts : [],
    chainsByExpiration: chains,
    riskFreeRate: 0.04,
    dividendYield: 0,
    provenance: 'LIVE',
    hasOptions: exps.length > 0,
    fetchedAt: '2026-12-23T12:00:00Z',
  };
}

describe('gex-profile.ts — Dedicated Net Gamma Exposure Profile by Strike', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z');

  it('matches computeGEXAndSkew exactly for single-expiry scope and sums cleanly for all-expiry scope', () => {
    const e1 = '2027-01-15';
    const e2 = '2027-02-19';
    const c1 = [mk(95, e1, 2000, 100), mk(100, e1, 6000, 300), mk(105, e1, 14000, 600)];
    const p1 = [mk(95, e1, 12000, 500), mk(100, e1, 3000, 200), mk(105, e1, 1000, 50)];
    const c2 = [mk(95, e2, 1000, 50), mk(100, e2, 4000, 200), mk(105, e2, 11000, 400)];
    const p2 = [mk(95, e2, 10000, 400), mk(100, e2, 2000, 100), mk(105, e2, 500, 20)];
    const opt = mkOptions({ [e1]: { calls: c1, puts: p1 }, [e2]: { calls: c2, puts: p2 } });

    const single = buildGEXStrikeProfile(opt, { scope: 'selected', weight: 'oi', rangePct: 'all', nowMs: NOW });
    const g1 = computeGEXAndSkew(c1, p1, 100, timeToExpiryYears(e1, NOW), 0.04, 0);
    const g2 = computeGEXAndSkew(c2, p2, 100, timeToExpiryYears(e2, NOW), 0.04, 0);

    expect(single.expirationCount).toBe(1);
    expect(single.totalNetGEX).toBeCloseTo(g1.totalNetGEX, 8);
    expect(single.netAboveSpot + single.netBelowSpot).toBeCloseTo(single.totalNetGEX, 8);
    expect(single.callWall).toBe(105);
    expect(single.putWall).toBe(95);
    expect(single.zeroGammaFlip).not.toBeNull();
    expect(single.flipPos).not.toBeNull();
    expect(single.spotPos).not.toBeNull();

    const all = buildGEXStrikeProfile(opt, { scope: 'all', weight: 'oi', rangePct: 'all', nowMs: NOW });
    expect(all.expirationCount).toBe(2);
    expect(all.totalNetGEX).toBeCloseTo(g1.totalNetGEX + g2.totalNetGEX, 8);
    expect(all.netAboveSpot + all.netBelowSpot).toBeCloseTo(all.totalNetGEX, 8);
  });

  it('switches OI vs Volume weighting cleanly and conserves GEX under bucketing', () => {
    const e1 = '2027-01-15';
    const strikes = Array.from({ length: 80 }, (_, i) => 60 + i);
    const calls = strikes.map((k) => mk(k, e1, 2000 + k * 5, 100));
    const puts = strikes.map((k) => mk(k, e1, 1000, 900 + (150 - k) * 5));
    const opt = mkOptions({ [e1]: { calls, puts } });

    const oiRes = buildGEXStrikeProfile(opt, { scope: 'all', weight: 'oi', rangePct: 'all', maxBars: 30, nowMs: NOW });
    const volRes = buildGEXStrikeProfile(opt, { scope: 'all', weight: 'volume', rangePct: 'all', maxBars: 30, nowMs: NOW });
    const exactOI = computeGEXAndSkew(calls, puts, 100, timeToExpiryYears(e1, NOW), 0.04, 0);

    expect(oiRes.bucketed).toBe(true);
    expect(oiRes.totalNetGEX).toBeCloseTo(exactOI.totalNetGEX, 8);
    expect(oiRes.gammaRegime).toBe('LONG');
    expect(volRes.gammaRegime).toBe('SHORT');
    expect(volRes.totalNetGEX).toBeLessThan(0);
  });

  it('filters strike window and handles empty / zero-exposure / fallback chains cleanly', () => {
    const empty = mkOptions({});
    expect(buildGEXStrikeProfile(empty, { scope: 'all', weight: 'oi', rangePct: '15', nowMs: NOW }).hasData).toBe(false);

    const e1 = '2027-01-15';
    const zero = mkOptions({ [e1]: { calls: [mk(100, e1, 0, 0)], puts: [mk(100, e1, 0, 0)] } });
    const zr = buildGEXStrikeProfile(zero, { scope: 'all', weight: 'oi', rangePct: '15', nowMs: NOW });
    expect(zr.hasData).toBe(false);
    expect(zr.gammaRegime).toBe('NEUTRAL');

    const strikes = [75, 85, 92, 97, 100, 103, 108, 115, 125];
    const ranged = mkOptions({ [e1]: { calls: strikes.map((k) => mk(k, e1, 500, 50)), puts: strikes.map((k) => mk(k, e1, 500, 50)) } });
    const r5 = buildGEXStrikeProfile(ranged, { scope: 'all', weight: 'oi', rangePct: '5', nowMs: NOW });
    expect(r5.bars.map((b) => b.strike)).toEqual([97, 100, 103]);
  });
});
