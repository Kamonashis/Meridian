import { describe, expect, it } from 'vitest';
import {
  computeLedoitWolfShrinkage,
  projectBoxSimplex,
  solveBlackLitterman,
  solveERC,
  solveHRP,
  solveMinCVaR,
  solveMinVariance,
  traceEfficientFrontierAndMaxSharpe,
} from '../allocation';
import { jacobiEigenSymmetric } from '../stress';
import { createRandn, isSymmetric } from './test-utils';

function quadVar(cov: number[][], w: number[]): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) {
    for (let j = 0; j < w.length; j++) {
      s += w[i] * cov[i][j] * w[j];
    }
  }
  return s;
}

function makeSyntheticReturns(T: number, covChol: number[][], means: number[], seed: number): number[][] {
  const randn = createRandn(seed);
  const N = means.length;
  const rows: number[][] = [];
  for (let t = 0; t < T; t++) {
    const z = Array.from({ length: N }, () => randn());
    const row = new Array<number>(N).fill(0);
    for (let i = 0; i < N; i++) {
      let s = means[i];
      for (let k = 0; k <= i; k++) s += covChol[i][k] * z[k];
      row[i] = s;
    }
    rows.push(row);
  }
  return rows;
}

describe('portfolio optimization & allocation engine', () => {
  describe('box-simplex projection', () => {
    it('enforces unit sum and box caps exactly', () => {
      const w = projectBoxSimplex([0.9, 0.5, -0.2, 0.1, 0.3], 0.35);
      const sum = w.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1.0, 10);
      for (const wi of w) {
        expect(wi).toBeGreaterThanOrEqual(-1e-12);
        expect(wi).toBeLessThanOrEqual(0.35 + 1e-10);
      }
    });
  });

  describe('Ledoit-Wolf analytical linear shrinkage', () => {
    it('produces symmetric, strictly PD matrix with delta* in [0, 1] and improves conditioning', () => {
      const randn = createRandn(101);
      const T = 80;
      const N = 6;
      const returns: number[][] = [];
      for (let t = 0; t < T; t++) {
        const factor = randn() * 0.012;
        const row = [
          factor + randn() * 0.0005, // near-collinear pair
          factor * 1.001 + randn() * 0.0005,
          factor * 0.7 + randn() * 0.008,
          -0.3 * factor + randn() * 0.009,
          randn() * 0.011,
          0.4 * factor + randn() * 0.007,
        ];
        returns.push(row);
      }

      for (const target of ['constant_corr', 'scaled_identity'] as const) {
        const res = computeLedoitWolfShrinkage(returns, target);
        expect(res.shrinkageIntensity).toBeGreaterThanOrEqual(0);
        expect(res.shrinkageIntensity).toBeLessThanOrEqual(1);
        expect(isSymmetric(res.shrunkCov, 1e-10)).toBe(true);
        const { eigenvalues } = jacobiEigenSymmetric(res.shrunkCov, 100);
        for (const eig of eigenvalues) {
          expect(eig).toBeGreaterThan(0);
        }
        expect(res.shrunkConditionNumber).toBeLessThanOrEqual(res.sampleConditionNumber);
      }
    });
  });

  describe('Hierarchical Risk Parity (Lopez de Prado 2016)', () => {
    it('matches exact analytic 2-asset inverse-variance split', () => {
      // sigma1^2 = 0.04, sigma2^2 = 0.16 => w1 = 0.80, w2 = 0.20
      const cov = [
        [0.04, 0.0],
        [0.0, 0.16],
      ];
      const corr = [
        [1, 0],
        [0, 1],
      ];
      const res = solveHRP(cov, corr, ['LOW_VOL', 'HIGH_VOL'], 'single', 1.0);
      expect(res.weights[0]).toBeCloseTo(0.8, 6);
      expect(res.weights[1]).toBeCloseTo(0.2, 6);
      expect(res.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 10);
    });

    it('clusters block-correlated assets adjacent along the diagonal', () => {
      // {A1, A2} corr=0.90, {B1, B2} corr=0.90, cross corr=0.05
      const corr = [
        [1.0, 0.05, 0.9, 0.05],
        [0.05, 1.0, 0.05, 0.9],
        [0.9, 0.05, 1.0, 0.05],
        [0.05, 0.9, 0.05, 1.0],
      ];
      const cov = corr.map((r) => r.map((v) => v * 0.04));
      for (const linkage of ['single', 'average', 'ward'] as const) {
        const res = solveHRP(cov, corr, ['A1', 'B1', 'A2', 'B2'], linkage, 1.0);
        expect(res.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 10);
        // Check that each correlated pair sits adjacent in leafOrder
        const posA1 = res.leafOrder.indexOf(0);
        const posA2 = res.leafOrder.indexOf(2);
        const posB1 = res.leafOrder.indexOf(1);
        const posB2 = res.leafOrder.indexOf(3);
        expect(Math.abs(posA1 - posA2)).toBe(1);
        expect(Math.abs(posB1 - posB2)).toBe(1);
        // Equal vols => each asset receives 25%
        for (const w of res.weights) {
          expect(w).toBeCloseTo(0.25, 5);
        }
      }
    });
  });

  describe('Equal Risk Contribution (Spinu damped Newton)', () => {
    it('equalizes risk contributions on a heterogeneous 5-asset covariance matrix', () => {
      const vols = [0.08, 0.14, 0.22, 0.30, 0.42];
      const corr = [
        [1.0, 0.15, -0.1, 0.05, 0.0],
        [0.15, 1.0, 0.45, 0.30, 0.20],
        [-0.1, 0.45, 1.0, 0.60, 0.50],
        [0.05, 0.30, 0.60, 1.0, 0.70],
        [0.0, 0.20, 0.50, 0.70, 1.0],
      ];
      const cov = corr.map((row, i) => row.map((r, j) => r * vols[i] * vols[j]));
      const w = solveERC(cov, 1.0);

      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 10);
      const portVol = Math.sqrt(quadVar(cov, w));
      const targetRc = portVol / 5;

      for (let i = 0; i < 5; i++) {
        expect(w[i]).toBeGreaterThan(0);
        let sw = 0;
        for (let j = 0; j < 5; j++) sw += cov[i][j] * w[j];
        const rcI = (w[i] * sw) / portVol;
        expect(Math.abs(rcI - targetRc)).toBeLessThan(1e-5);
      }
    });
  });

  describe('Simplex, cap, GMV dominance, and frontier constraints', () => {
    it('GMV achieves variance <= 1/N, ERC, HRP, and MSR under identical cap', () => {
      const vols = [0.12, 0.18, 0.25, 0.32, 0.15];
      const corr = [
        [1.0, 0.2, 0.1, -0.15, 0.3],
        [0.2, 1.0, 0.55, 0.4, 0.1],
        [0.1, 0.55, 1.0, 0.65, 0.05],
        [-0.15, 0.4, 0.65, 1.0, -0.05],
        [0.3, 0.1, 0.05, -0.05, 1.0],
      ];
      const cov = corr.map((row, i) => row.map((r, j) => r * vols[i] * vols[j]));
      const mu = [0.05, 0.09, 0.13, 0.16, 0.06];
      const maxW = 0.40;
      const rf = 0.04;

      const wGmv = solveMinVariance(cov, maxW);
      const wErc = solveERC(cov, maxW);
      const wHrp = solveHRP(cov, corr, ['A', 'B', 'C', 'D', 'E'], 'average', maxW).weights;
      const { frontier, maxSharpeWeights: wMsr } = traceEfficientFrontierAndMaxSharpe(cov, mu, rf, maxW, 25);
      const wEw = [0.2, 0.2, 0.2, 0.2, 0.2];

      expect(frontier.length).toBe(25);
      for (const w of [wGmv, wErc, wHrp, wMsr]) {
        expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 6);
        for (const wi of w) {
          expect(wi).toBeGreaterThanOrEqual(-1e-8);
          expect(wi).toBeLessThanOrEqual(maxW + 1e-6);
        }
      }

      const vGmv = quadVar(cov, wGmv);
      expect(vGmv).toBeLessThanOrEqual(quadVar(cov, wEw) + 1e-8);
      expect(vGmv).toBeLessThanOrEqual(quadVar(cov, wErc) + 1e-8);
      expect(vGmv).toBeLessThanOrEqual(quadVar(cov, wHrp) + 1e-8);
      expect(vGmv).toBeLessThanOrEqual(quadVar(cov, wMsr) + 1e-8);
    });

    it('Min-CVaR respects simplex and box caps on synthetic returns', () => {
      const chol = [
        [0.008, 0, 0, 0],
        [0.004, 0.012, 0, 0],
        [-0.002, 0.003, 0.015, 0],
        [0.001, 0.005, 0.004, 0.020],
      ];
      const returns = makeSyntheticReturns(300, chol, [0.0002, 0.0003, 0.0004, 0.0001], 55);
      const w = solveMinCVaR(returns, 0.95, 0.40);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 6);
      for (const wi of w) {
        expect(wi).toBeGreaterThanOrEqual(-1e-8);
        expect(wi).toBeLessThanOrEqual(0.40 + 1e-6);
      }
      // Lowest-vol asset should get meaningful weight
      expect(w[0]).toBeGreaterThan(0.25);
    });
  });

  describe('Black-Litterman limiting identities', () => {
    const cov = [
      [0.04, 0.01, 0.005],
      [0.01, 0.06, 0.015],
      [0.005, 0.015, 0.09],
    ];
    const symbols = ['A', 'B', 'C'];

    it('returns posterior equal to implied equilibrium returns Pi when zero views are supplied', () => {
      const res = solveBlackLitterman({ symbols, covAnn: cov, views: [], rf: 0.04, maxW: 1.0 });
      expect(res.viewCount).toBe(0);
      for (let i = 0; i < 3; i++) {
        expect(res.posteriorReturns[i]).toBeCloseTo(res.impliedReturns[i], 12);
      }
    });

    it('shifts posterior expected return and optimal weight upward on a high-confidence positive view', () => {
      const base = solveBlackLitterman({ symbols, covAnn: cov, views: [], rf: 0.04, maxW: 1.0 });
      const withView = solveBlackLitterman({
        symbols,
        covAnn: cov,
        views: [
          {
            id: 'v1',
            kind: 'absolute',
            assetA: 'C',
            expectedReturnAnn: 0.30,
            confidence: 0.90,
          },
        ],
        rf: 0.04,
        maxW: 1.0,
      });

      expect(withView.posteriorReturns[2]).toBeGreaterThan(base.posteriorReturns[2]);
      expect(withView.optimalWeights[2]).toBeGreaterThan(base.optimalWeights[2]);
      expect(withView.optimalWeights.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 6);
    });
  });
});
