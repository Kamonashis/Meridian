import { describe, expect, it } from 'vitest';
import {
  blackScholesGreeks,
  computeBreedenLitzenbergerRND,
  computeGEXAndSkew,
  solveImpliedVolatility,
} from '../options';
import type { OptionContract } from '../types';
import { centralDiff, relError } from './test-utils';

describe('options.ts — Textbook Black-Scholes, Greeks, IV Solver, RND & GEX', () => {
  it('matches exact textbook Black-Scholes prices for q=0 and q=0.02', () => {
    // Case 1: q = 0
    const c1 = blackScholesGreeks('call', 100, 100, 1.0, 0.05, 0.20, 0);
    const p1 = blackScholesGreeks('put', 100, 100, 1.0, 0.05, 0.20, 0);
    expect(c1.price).toBeCloseTo(10.4506, 4);
    expect(p1.price).toBeCloseTo(5.5735, 4);

    // Case 2: q = 0.02
    const c2 = blackScholesGreeks('call', 100, 100, 1.0, 0.05, 0.20, 0.02);
    const p2 = blackScholesGreeks('put', 100, 100, 1.0, 0.05, 0.20, 0.02);
    expect(c2.price).toBeCloseTo(9.2270, 4);
    expect(Math.abs(p2.price - 6.3300)).toBeLessThan(1e-4);
  });

  it('satisfies put-call parity within 1e-8 across ITM/ATM/OTM grid', () => {
    for (const K of [70, 90, 100, 115, 140]) {
      for (const T of [0.1, 0.5, 1.5]) {
        for (const q of [0, 0.02, 0.05]) {
          const r = 0.045;
          const S = 100;
          const c = blackScholesGreeks('call', S, K, T, r, 0.28, q).price;
          const p = blackScholesGreeks('put', S, K, T, r, 0.28, q).price;
          const rhs = S * Math.exp(-q * T) - K * Math.exp(-r * T);
          expect(Math.abs(c - p - rhs)).toBeLessThan(1e-8);
        }
      }
    }
  });

  it('matches all 1st- and 2nd-order Greeks against central finite differences and verifies Vanna cross-partial symmetry', () => {
    const S = 105;
    const K = 100;
    const T = 0.65;
    const r = 0.045;
    const q = 0.015;
    const sigma = 0.24;

    for (const type of ['call', 'put'] as const) {
      const g = blackScholesGreeks(type, S, K, T, r, sigma, q);

      const fdDelta = centralDiff((s) => blackScholesGreeks(type, s, K, T, r, sigma, q).price, S, 0.01);
      const fdGamma = centralDiff((s) => blackScholesGreeks(type, s, K, T, r, sigma, q).delta, S, 0.01);
      const fdVega = centralDiff((v) => blackScholesGreeks(type, S, K, T, r, v, q).price, sigma, 1e-4);
      const fdTheta = -centralDiff((t) => blackScholesGreeks(type, S, K, t, r, sigma, q).price, T, 1e-4);
      // Vanna in options.ts is scaled per 0.01 IV move
      const fdVannaFromDelta = centralDiff((v) => blackScholesGreeks(type, S, K, T, r, v, q).delta, sigma, 1e-4) * 0.01;
      const fdVannaFromVega = centralDiff((s) => blackScholesGreeks(type, s, K, T, r, sigma, q).vega, S, 0.01) * 0.01;
      // Charm in options.ts is per calendar day delta decay (-dDelta/dT / 365)
      const fdCharm = -centralDiff((t) => blackScholesGreeks(type, S, K, t, r, sigma, q).delta, T, 1e-4) / 365;
      // Vomma = dVega / dSigma
      const fdVomma = centralDiff((v) => blackScholesGreeks(type, S, K, T, r, v, q).vega, sigma, 1e-4);

      expect(relError(g.delta, fdDelta)).toBeLessThan(1e-4);
      expect(relError(g.gamma, fdGamma)).toBeLessThan(1e-4);
      expect(relError(g.vega, fdVega)).toBeLessThan(1e-4);
      expect(relError(g.theta, fdTheta)).toBeLessThan(1e-4);
      expect(relError(g.vanna, fdVannaFromDelta)).toBeLessThan(1e-4);
      expect(relError(g.vanna, fdVannaFromVega)).toBeLessThan(1e-4);
      expect(relError(fdVannaFromDelta, fdVannaFromVega)).toBeLessThan(1e-4);
      expect(relError(g.charm, fdCharm)).toBeLessThan(1e-4);
      expect(relError(g.vomma, fdVomma)).toBeLessThan(1e-4);
    }
  });

  it('IV solver round-trips accurately within 1e-6 across sigmas and strikes', () => {
    const S = 100;
    const T = 0.5;
    const r = 0.04;
    const q = 0.01;
    for (const sigma of [0.05, 0.20, 0.65, 1.50]) {
      for (const K of [70, 90, 100, 115, 140]) {
        for (const type of ['call', 'put'] as const) {
          const px = blackScholesGreeks(type, S, K, T, r, sigma, q).price;
          const intrinsic = type === 'call'
            ? Math.max(0, S * Math.exp(-q * T) - K * Math.exp(-r * T))
            : Math.max(0, K * Math.exp(-r * T) - S * Math.exp(-q * T));
          const timeValue = px - intrinsic;
          if (px <= 0.001 || timeValue < 1e-6) continue;
          const solved = solveImpliedVolatility(type, px, S, K, T, r, q);
          expect(solved).not.toBeNull();
          expect(Math.abs(solved! - sigma)).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('Breeden-Litzenberger RND is non-negative, integrates near 1.0, and matches forward price', () => {
    const S = 100;
    const T = 0.5;
    const r = 0.05;
    const q = 0.01;
    const sigma = 0.25;
    const strikes = Array.from({ length: 45 }, (_, i) => 55 + i * 2.25);

    const makeContract = (strike: number, type: 'call' | 'put'): OptionContract => {
      const px = blackScholesGreeks(type, S, strike, T, r, sigma, q).price;
      return {
        contractSymbol: `${type}_${strike}`,
        strike,
        expiration: '2027-06-18',
        lastPrice: px,
        bid: px * 0.99,
        ask: px * 1.01,
        mid: px,
        volume: 100,
        openInterest: 1000,
        impliedVolatility: sigma,
        inTheMoney: type === 'call' ? S > strike : S < strike,
      };
    };

    const calls = strikes.map((k) => makeContract(k, 'call'));
    const puts = strikes.map((k) => makeContract(k, 'put'));
    const rnd = computeBreedenLitzenbergerRND(calls, puts, S, T, r, q);

    expect(rnd.strikes.length).toBeGreaterThan(20);
    expect(rnd.density.every((d) => d >= 0 && Number.isFinite(d))).toBe(true);
    expect(Math.abs(rnd.integral - 1.0)).toBeLessThan(0.02);

    const forward = S * Math.exp((r - q) * T);
    expect(Math.abs(rnd.impliedMean - forward) / forward).toBeLessThan(0.01);
  });

  it('GEX flips net sign cleanly when Call OI and Put OI swap across ATM', () => {
    const S = 100;
    const T = 0.25;
    const baseStrike = (k: number, cOi: number, pOi: number) => ({
      call: {
        contractSymbol: `C_${k}`, strike: k, expiration: '2027-03-19',
        lastPrice: 5, bid: 4.9, ask: 5.1, mid: 5, volume: 10, openInterest: cOi, impliedVolatility: 0.25, inTheMoney: k < S,
      },
      put: {
        contractSymbol: `P_${k}`, strike: k, expiration: '2027-03-19',
        lastPrice: 5, bid: 4.9, ask: 5.1, mid: 5, volume: 10, openInterest: pOi, impliedVolatility: 0.25, inTheMoney: k > S,
      },
    });
    const a = baseStrike(100, 10000, 1000);
    const b = baseStrike(100, 1000, 10000);

    const gexA = computeGEXAndSkew([a.call], [a.put], S, T, 0.04, 0);
    const gexB = computeGEXAndSkew([b.call], [b.put], S, T, 0.04, 0);
    expect(gexA.totalNetGEX).toBeGreaterThan(0);
    expect(gexB.totalNetGEX).toBeLessThan(0);
    expect(gexA.totalNetGEX).toBeCloseTo(-gexB.totalNetGEX, 2);
  });
});
