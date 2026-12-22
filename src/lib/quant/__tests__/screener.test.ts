import { describe, expect, it } from 'vitest';
import {
  aggregateBySector,
  enrichScanRows,
  filterScanRows,
  type ScanRow,
} from '../screener';
import { UNIVERSE_REGISTRY } from '../../data/universes';

function makeRow(overrides: Partial<ScanRow>): ScanRow {
  return {
    symbol: 'TEST',
    sector: 'Tech',
    last: 100,
    chg1d: 0.01,
    ret21d: 0.03,
    ret63d: 0.08,
    mom12_1: 0.2,
    dist52wHigh: -0.04,
    aboveSma50: true,
    rv21: 0.22,
    rv63: 0.24,
    garchVol: 0.23,
    regime: 1,
    regimeFlipped: false,
    var99: 0.04,
    var99Breach: false,
    maxDd1y: -0.12,
    amihudZ: 0.1,
    beta63: 1.0,
    resMomRaw: 0.05,
    ivol: 0.15,
    atmIv: 0.26,
    vrp: 4.0,
    zeroGammaDistPct: 0.015,
    optionsAvailable: true,
    sparkline: [98, 99, 100],
    provenance: 'LIVE',
    ...overrides,
  };
}

describe('full-universe screener engine', () => {
  it('winsorizes extreme factor outliers into [-3, 3] Z-score bounds', () => {
    const rows: ScanRow[] = [
      makeRow({ symbol: 'A', resMomRaw: -0.1 }),
      makeRow({ symbol: 'B', resMomRaw: 0.0 }),
      makeRow({ symbol: 'C', resMomRaw: 0.05 }),
      makeRow({ symbol: 'D', resMomRaw: 0.08 }),
      makeRow({ symbol: 'E', resMomRaw: 0.12 }),
      makeRow({ symbol: 'F', resMomRaw: 0.15 }),
      makeRow({ symbol: 'G', resMomRaw: 0.11 }),
      makeRow({ symbol: 'H', resMomRaw: 0.09 }),
      makeRow({ symbol: 'I', resMomRaw: 0.04 }),
      makeRow({ symbol: 'J', resMomRaw: 0.02 }),
      makeRow({ symbol: 'OUTLIER', resMomRaw: 500 }),
    ];

    const enriched = enrichScanRows(rows);
    const out = enriched.find((r) => r.symbol === 'OUTLIER')!;
    expect(out.resMomZ).not.toBeNull();
    expect(out.resMomZ!).toBeLessThanOrEqual(3);
    expect(out.resMomZ!).toBeGreaterThanOrEqual(-3);
    expect(out.compositeRank).toBe(1);
  });

  it('skips null options VRP cleanly on NSE stocks without corrupting composite scores', () => {
    const rows: ScanRow[] = [
      makeRow({ symbol: 'RELIANCE.NS', sector: 'Energy', vrp: null, atmIv: null, optionsAvailable: false, resMomRaw: 0.2 }),
      makeRow({ symbol: 'TCS.NS', sector: 'IT', vrp: null, atmIv: null, optionsAvailable: false, resMomRaw: -0.05 }),
      makeRow({ symbol: 'INFY.NS', sector: 'IT', vrp: null, atmIv: null, optionsAvailable: false, resMomRaw: 0.1 }),
    ];
    const enriched = enrichScanRows(rows);
    for (const r of enriched) {
      expect(r.vrpZ).toBeNull();
      expect(r.compositeScore).not.toBeNull();
      expect(Number.isFinite(r.compositeScore!)).toBe(true);
      expect(r.compositeRank).not.toBeNull();
    }
    expect(enriched[0].compositeRank).toBe(1);
  });

  it('filters rows using sandboxed predicates and surfaces syntax errors cleanly', () => {
    const enriched = enrichScanRows([
      makeRow({ symbol: 'AAA', regime: 2, var99Breach: true, resMomRaw: 0.3 }),
      makeRow({ symbol: 'BBB', regime: 0, var99Breach: false, resMomRaw: -0.1 }),
    ]);

    const filtered = filterScanRows(enriched, { predicate: 'regime == 2 and var99Breach == 1' });
    expect(filtered.predicateError).toBeNull();
    expect(filtered.rows.map((r) => r.symbol)).toEqual(['AAA']);

    const bad = filterScanRows(enriched, { predicate: 'badFunc(regime)' });
    expect(bad.rows).toEqual([]);
    expect(bad.predicateError).not.toBeNull();
  });

  it('aggregates sector medians, breadth, and stress percentages', () => {
    const rows: ScanRow[] = [
      makeRow({ symbol: 'S1', sector: 'Energy', chg1d: 0.02, aboveSma50: true, regime: 2 }),
      makeRow({ symbol: 'S2', sector: 'Energy', chg1d: 0.04, aboveSma50: false, regime: 1 }),
      makeRow({ symbol: 'S3', sector: 'IT', chg1d: -0.01, aboveSma50: true, regime: 0 }),
    ];
    const summary = aggregateBySector(rows);
    expect(summary[0].sector).toBe('Energy');
    expect(summary[0].medianChg1d).toBeCloseTo(0.03, 6);
    expect(summary[0].breadthPct).toBeCloseTo(0.5, 6);
    expect(summary[0].stressPct).toBeCloseTo(0.5, 6);
    expect(summary[1].sector).toBe('IT');
    expect(summary[1].breadthPct).toBe(1);
  });

  it('ships valid curated 2026 universe definitions', () => {
    expect(UNIVERSE_REGISTRY.NIFTY50.entries.length).toBe(50);
    expect(UNIVERSE_REGISTRY.NIFTY50.entries.some((e) => e.symbol === 'ETERNAL.NS')).toBe(true);
    expect(UNIVERSE_REGISTRY.NIFTY50.entries.some((e) => e.symbol === 'BSE.NS')).toBe(true);
    expect(UNIVERSE_REGISTRY.SP500_SECTORS.entries.length).toBe(44);
    expect(UNIVERSE_REGISTRY.NASDAQ100.entries.some((e) => e.symbol === 'MDLN')).toBe(true);
    expect(UNIVERSE_REGISTRY.NASDAQ100.entries.some((e) => e.symbol === 'ALNY')).toBe(false);
  });
});
