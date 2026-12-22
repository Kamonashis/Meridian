import { describe, expect, it } from 'vitest';
import {
  computeNeweyWestSE,
  FACTOR_KEYS,
  runFactorAttribution,
  scoreCrossSectionalPeers,
  type FactorSeriesBundle,
  type PeerRawMetrics,
} from '../factors';
import { createRandn } from './test-utils';

function makeOrthogonalBundle(n: number, seed: number): FactorSeriesBundle {
  const randn = createRandn(seed);
  const dates = Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2023, 0, 2) + i * 86400000).toISOString().slice(0, 10),
  );
  // 6 independent standard-scaled daily factor series
  const factors = {
    MKT: Array.from({ length: n }, () => 0.012 * randn()),
    SMB: Array.from({ length: n }, () => 0.006 * randn()),
    HML: Array.from({ length: n }, () => 0.006 * randn()),
    MOM: Array.from({ length: n }, () => 0.008 * randn()),
    QUAL: Array.from({ length: n }, () => 0.005 * randn()),
    BAB: Array.from({ length: n }, () => 0.005 * randn()),
  };
  return {
    dates,
    rfDaily: new Array(n).fill(0),
    factors,
  };
}

describe('factors.ts — Multivariate OLS, Newey-West HAC, Attribution & Cross-Sectional Z-Scores', () => {
  it('recovers exact alpha and factor betas to 1e-8 on noiseless synthetic excess returns', () => {
    const n = 300;
    const bundle = makeOrthogonalBundle(n, 1234);
    const trueAlpha = 0.0005;
    const trueBetas = { MKT: 1.2, SMB: -0.4, HML: 0.6, MOM: 0.25, QUAL: -0.15, BAB: 0.3 };

    const excess = Array.from({ length: n }, (_, i) => {
      let val = trueAlpha;
      for (const k of FACTOR_KEYS) val += trueBetas[k] * bundle.factors[k][i];
      return val;
    });

    const res = runFactorAttribution(excess, bundle, 5, 63);
    expect(res.rSquared).toBeCloseTo(1.0, 8);
    expect(res.alphaAnnualized / 252).toBeCloseTo(trueAlpha, 8);

    for (const k of FACTOR_KEYS) {
      const coeff = res.coefficients.find((c) => c.key === k)!;
      expect(coeff.estimate).toBeCloseTo(trueBetas[k], 8);
    }

    // Conservation law: sum of cumulative contributions === cumulative actual excess return
    const last = res.dates.length - 1;
    const contribSum =
      res.cumulativeContrib.ALPHA[last] +
      res.cumulativeContrib.RESID[last] +
      FACTOR_KEYS.reduce((s, k) => s + res.cumulativeContrib[k][last], 0);
    expect(contribSum).toBeCloseTo(res.cumulativeActual[last], 6);
  });

  it('produces positive finite Newey-West HAC standard errors on noisy autocorrelated residuals', () => {
    const n = 250;
    const randn = createRandn(5678);
    const X = Array.from({ length: n }, () => [1, 0.01 * randn(), 0.01 * randn()]);
    const resid: number[] = [0];
    for (let i = 1; i < n; i++) resid.push(0.5 * resid[i - 1] + 0.005 * randn());
    const se = computeNeweyWestSE(X, resid, 5);
    expect(se).toHaveLength(3);
    for (const s of se) {
      expect(Number.isFinite(s)).toBe(true);
      expect(s).toBeGreaterThan(0);
    }
  });

  it('winsorizes extreme cross-sectional peer Z-scores to [-3, +3] and survives tied/identical peers', () => {
    const outlierPeers: PeerRawMetrics[] = [
      ...Array.from({ length: 12 }, (_, i) => ({
        symbol: `P${i}`,
        shortName: `Peer ${i}`,
        mom12_1: 0.1 + (i % 3) * 0.01,
        resMom: 0.05,
        high52w: 0.9,
        bab: -1.0,
        ivol: -0.2,
        quality: 0.2,
        pead: 0.01,
        optSignal: 0.0,
      })),
      {
        symbol: 'OUTLIER',
        shortName: 'Extreme Outlier',
        mom12_1: 999.0,
        resMom: -999.0,
        high52w: 0.9,
        bab: -1.0,
        ivol: -0.2,
        quality: 0.2,
        pead: 0.01,
        optSignal: 0.0,
      },
    ];
    const weights = {
      mom12_1: 1, resMom: 1, high52w: 1, bab: 1, ivol: 1, quality: 1, pead: 1, optSignal: 1,
    };
    const scored = scoreCrossSectionalPeers(outlierPeers, weights);
    expect(scored.length).toBe(13);
    for (const row of scored) {
      for (const z of Object.values(row.zScores)) {
        expect(Number.isFinite(z)).toBe(true);
        expect(z).toBeGreaterThanOrEqual(-3.0);
        expect(z).toBeLessThanOrEqual(3.0);
      }
      // Tied columns must produce 0, never NaN
      expect(row.zScores.high52w).toBe(0);
      expect(Number.isFinite(row.compositeScore)).toBe(true);
    }
  });
});
