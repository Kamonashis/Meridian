import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGEXHeatmapMatrix } from '../../lib/quant/gex-heatmap';
import { buildGEXStrikeProfile } from '../../lib/quant/gex-profile';
import type { OptionsResponse } from '../../lib/quant/types';
import {
  buildHeatmapHoverPayload,
  buildProfileHoverPayload,
  computeHoverCardPosition,
  fmtSignedM,
} from './gexHoverCard';

function makeOptions(spot: number): OptionsResponse {
  const exp = '2026-12-30';
  const calls = [95, 100, 105].map((strike) => {
    const bid = Math.max(0.4, spot - strike + 1.8);
    const ask = Math.max(0.6, spot - strike + 2.2);
    return {
      contractSymbol: `TST-C-${strike}`,
      strike,
      expiration: exp,
      lastPrice: Math.max(0.5, spot - strike + 2),
      bid,
      ask,
      mid: (bid + ask) / 2,
      volume: 120,
      openInterest: 1500,
      impliedVolatility: 0.24,
      inTheMoney: strike < spot,
    };
  });
  const puts = [95, 100, 105].map((strike) => {
    const bid = Math.max(0.4, strike - spot + 1.8);
    const ask = Math.max(0.6, strike - spot + 2.2);
    return {
      contractSymbol: `TST-P-${strike}`,
      strike,
      expiration: exp,
      lastPrice: Math.max(0.5, strike - spot + 2),
      bid,
      ask,
      mid: (bid + ask) / 2,
      volume: 100,
      openInterest: 1200,
      impliedVolatility: 0.26,
      inTheMoney: strike > spot,
    };
  });
  return {
    symbol: 'TST',
    currency: 'USD',
    spot,
    riskFreeRate: 0.04,
    dividendYield: 0,
    expirationDates: [exp],
    selectedExpiration: exp,
    calls,
    puts,
    chainsByExpiration: {
      [exp]: { calls, puts },
    },
    hasOptions: true,
    provenance: 'LIVE',
    fetchedAt: '2026-12-23T19:00:00Z',
  };
}

test('fmtSignedM formats signed million/billion GEX magnitudes accurately', () => {
  assert.equal(fmtSignedM(0), '$0.00M');
  assert.equal(fmtSignedM(4.25), '+$4.25M');
  assert.equal(fmtSignedM(-18.4), '−$18.4M');
  assert.equal(fmtSignedM(145.6), '+$146M');
  assert.equal(fmtSignedM(-1250), '−$1.25B');
});

test('computeHoverCardPosition clamps inside chart bounds near all edges', () => {
  const inside = computeHoverCardPosition({
    pointerX: 100,
    pointerY: 100,
    containerW: 800,
    containerH: 450,
    cardW: 220,
    cardH: 150,
  });
  assert.deepEqual(inside, { x: 114, y: 114 });

  const bottomRight = computeHoverCardPosition({
    pointerX: 790,
    pointerY: 440,
    containerW: 800,
    containerH: 450,
    cardW: 220,
    cardH: 150,
  });
  assert.equal(bottomRight.x, 556);
  assert.equal(bottomRight.y, 276);
});

test('hover payloads update in place on spot ticks while preserving key identity', () => {
  const m1 = buildGEXHeatmapMatrix(makeOptions(100), {
    greek: 'gamma',
    metric: 'net',
    weight: 'oi',
    rangePct: '15',
    maxStrikeBins: 30,
  });
  const m2 = buildGEXHeatmapMatrix(makeOptions(103.5), {
    greek: 'gamma',
    metric: 'net',
    weight: 'oi',
    rangePct: '15',
    maxStrikeBins: 30,
  });

  const p1 = buildHeatmapHoverPayload(m1, { kind: 'cell', expIdx: 0, sIdx: 1 }, { code: 'GEX', unit: 'per 1% S' }, 'oi', 'dark');
  const p2 = buildHeatmapHoverPayload(m2, { kind: 'cell', expIdx: 0, sIdx: 1 }, { code: 'GEX', unit: 'per 1% S' }, 'oi', 'dark');
  assert.ok(p1 && p2);
  assert.equal(p1.key, p2.key);
  assert.notEqual(p1.headerRight, p2.headerRight);
  assert.notEqual(p1.rows[0].value, p2.rows[0].value);

  const prof1 = buildGEXStrikeProfile(makeOptions(100), { scope: 'all', weight: 'oi', rangePct: '15', maxBars: 44 });
  const prof2 = buildGEXStrikeProfile(makeOptions(103.5), { scope: 'all', weight: 'oi', rangePct: '15', maxBars: 44 });
  const pp1 = buildProfileHoverPayload(prof1, 1, 'oi', 'dark');
  const pp2 = buildProfileHoverPayload(prof2, 1, 'oi', 'dark');
  assert.ok(pp1 && pp2);
  assert.equal(pp1.key, pp2.key);
  assert.notEqual(pp1.headerLeft, pp2.headerLeft);
});
