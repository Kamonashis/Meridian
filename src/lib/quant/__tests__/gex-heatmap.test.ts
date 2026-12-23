import { describe, expect, it } from 'vitest';
import { buildGEXHeatmapMatrix, formatGexCellLabel } from '../gex-heatmap';
import { computeGEXAndSkew, timeToExpiryYears } from '../options';
import type { OptionContract, OptionsResponse } from '../types';

function makeContract(
  strike: number,
  exp: string,
  oi: number,
  volume: number,
  iv = 0.25,
): OptionContract {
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

function makeOptionsFixture(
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

describe('gex-heatmap.ts — Strike × Expiration Dealer Gamma Exposure Matrix', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z');

  it('matches computeGEXAndSkew totals exactly per expiration', () => {
    const exp1 = '2027-01-15';
    const exp2 = '2027-02-19';
    const calls1 = [makeContract(95, exp1, 2000, 100), makeContract(100, exp1, 8000, 500), makeContract(105, exp1, 14000, 300)];
    const puts1 = [makeContract(95, exp1, 14000, 400), makeContract(100, exp1, 4000, 200), makeContract(105, exp1, 1000, 50)];
    const calls2 = [makeContract(95, exp2, 1000, 50), makeContract(100, exp2, 3000, 250), makeContract(105, exp2, 12000, 600)];
    const puts2 = [makeContract(95, exp2, 10000, 300), makeContract(100, exp2, 2000, 150), makeContract(105, exp2, 500, 25)];

    const opt = makeOptionsFixture({
      [exp1]: { calls: calls1, puts: puts1 },
      [exp2]: { calls: calls2, puts: puts2 },
    });

    const matrix = buildGEXHeatmapMatrix(opt, {
      metric: 'net',
      weight: 'oi',
      rangePct: 'all',
      nowMs: NOW,
    });

    const g1 = computeGEXAndSkew(calls1, puts1, 100, timeToExpiryYears(exp1, NOW), 0.04, 0);
    const g2 = computeGEXAndSkew(calls2, puts2, 100, timeToExpiryYears(exp2, NOW), 0.04, 0);

    expect(matrix.expirations).toHaveLength(2);
    expect(matrix.expirations[0].netGEX).toBeCloseTo(g1.totalNetGEX, 8);
    expect(matrix.expirations[1].netGEX).toBeCloseTo(g2.totalNetGEX, 8);
    expect(matrix.totalNetGEX).toBeCloseTo(g1.totalNetGEX + g2.totalNetGEX, 8);
    expect(matrix.hasExposureData).toBe(true);
    expect(matrix.bucketed).toBe(false);
    expect(matrix.kingNode).not.toBeNull();
    expect(matrix.kingNode!.isKingNode).toBe(true);
    expect(matrix.callWall).toBe(105);
    expect(matrix.putWall).toBe(95);
    expect(matrix.zeroGammaFlip).not.toBeNull();
  });

  it('switches cleanly between net, call, put, and gross abs metrics and OI vs Volume weighting', () => {
    const exp = '2027-01-15';
    // OI favors calls; Volume favors puts
    const calls = [makeContract(100, exp, 10000, 500)];
    const puts = [makeContract(100, exp, 2000, 8000)];
    const opt = makeOptionsFixture({ [exp]: { calls, puts } });

    const netOI = buildGEXHeatmapMatrix(opt, { metric: 'net', weight: 'oi', rangePct: 'all', nowMs: NOW });
    const callOI = buildGEXHeatmapMatrix(opt, { metric: 'call', weight: 'oi', rangePct: 'all', nowMs: NOW });
    const putOI = buildGEXHeatmapMatrix(opt, { metric: 'put', weight: 'oi', rangePct: 'all', nowMs: NOW });
    const absOI = buildGEXHeatmapMatrix(opt, { metric: 'abs', weight: 'oi', rangePct: 'all', nowMs: NOW });
    const netVol = buildGEXHeatmapMatrix(opt, { metric: 'net', weight: 'volume', rangePct: 'all', nowMs: NOW });

    expect(netOI.totalNetGEX).toBeGreaterThan(0);
    expect(netOI.gammaRegime).toBe('LONG');
    expect(netVol.totalNetGEX).toBeLessThan(0);
    expect(netVol.gammaRegime).toBe('SHORT');

    expect(callOI.colorMin).toBe(0);
    expect(callOI.colorMax).toBeGreaterThan(0);
    expect(putOI.colorMax).toBe(0);
    expect(putOI.colorMin).toBeLessThan(0);
    expect(absOI.totalGrossGEX).toBeCloseTo(callOI.totalCallGEX + Math.abs(putOI.totalPutGEX), 8);
    expect(absOI.cells[0].value).toBeCloseTo(callOI.cells[0].value + Math.abs(putOI.cells[0].value), 8);
  });

  it('conserves total GEX exactly when bucketing dense strike chains', () => {
    const exp = '2027-01-15';
    const strikes = Array.from({ length: 80 }, (_, i) => 60 + i * 1); // 60..139
    const calls = strikes.map((k) => makeContract(k, exp, 1000 + k * 10, 100));
    const puts = strikes.map((k) => makeContract(k, exp, 800 + (150 - k) * 10, 80));
    const opt = makeOptionsFixture({ [exp]: { calls, puts } });

    const exact = computeGEXAndSkew(calls, puts, 100, timeToExpiryYears(exp, NOW), 0.04, 0);
    const bucketed = buildGEXHeatmapMatrix(opt, {
      metric: 'net',
      weight: 'oi',
      rangePct: 'all',
      maxStrikeBins: 24,
      nowMs: NOW,
    });

    expect(bucketed.bucketed).toBe(true);
    expect(bucketed.strikes.length).toBeLessThanOrEqual(28);
    expect(bucketed.totalNetGEX).toBeCloseTo(exact.totalNetGEX, 8);
  });

  it('filters strike window by spot range percentage with graceful fallback', () => {
    const exp = '2027-01-15';
    const strikes = [70, 80, 90, 96, 100, 104, 110, 120, 130];
    const calls = strikes.map((k) => makeContract(k, exp, 1000, 100));
    const puts = strikes.map((k) => makeContract(k, exp, 1000, 100));
    const opt = makeOptionsFixture({ [exp]: { calls, puts } });

    const r5 = buildGEXHeatmapMatrix(opt, { metric: 'net', weight: 'oi', rangePct: '5', nowMs: NOW });
    expect(r5.strikes.map((s) => s.strike)).toEqual([96, 100, 104]);

    const r15 = buildGEXHeatmapMatrix(opt, { metric: 'net', weight: 'oi', rangePct: '15', nowMs: NOW });
    expect(r15.strikes.map((s) => s.strike)).toEqual([90, 96, 100, 104, 110]);
  });

  it('handles empty chains, missing chainsByExpiration fallback, and zero exposure', () => {
    const empty = makeOptionsFixture({});
    const emptyRes = buildGEXHeatmapMatrix(empty, { metric: 'net', weight: 'oi', rangePct: '15', nowMs: NOW });
    expect(emptyRes.hasExposureData).toBe(false);
    expect(emptyRes.cells).toHaveLength(0);

    const zeroExp = makeOptionsFixture({
      '2027-01-15': {
        calls: [makeContract(100, '2027-01-15', 0, 0)],
        puts: [makeContract(100, '2027-01-15', 0, 0)],
      },
    });
    const zeroRes = buildGEXHeatmapMatrix(zeroExp, { metric: 'net', weight: 'oi', rangePct: '15', nowMs: NOW });
    expect(zeroRes.hasExposureData).toBe(false);
    expect(zeroRes.gammaRegime).toBe('NEUTRAL');
    expect(zeroRes.kingNode).toBeNull();

    // Fallback when chainsByExpiration is omitted
    const singleFallback: OptionsResponse = {
      ...makeOptionsFixture({
        '2027-01-15': {
          calls: [makeContract(100, '2027-01-15', 5000, 200)],
          puts: [makeContract(100, '2027-01-15', 2500, 100)],
        },
      }),
      chainsByExpiration: undefined,
    };
    const fbRes = buildGEXHeatmapMatrix(singleFallback, { metric: 'net', weight: 'oi', rangePct: '15', nowMs: NOW });
    expect(fbRes.expirations).toHaveLength(1);
    expect(fbRes.hasExposureData).toBe(true);
  });

  it('formats compact cell labels cleanly', () => {
    expect(formatGexCellLabel(0)).toBe('');
    expect(formatGexCellLabel(0.001)).toBe('');
    expect(formatGexCellLabel(0.45)).toBe('0.45');
    expect(formatGexCellLabel(-3.24)).toBe('-3.2');
    expect(formatGexCellLabel(42.8)).toBe('43');
    expect(formatGexCellLabel(-1250)).toBe('-1.3B');
  });
});
