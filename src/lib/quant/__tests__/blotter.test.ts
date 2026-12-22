import { describe, expect, it } from 'vitest';
import {
  SAMPLE_BLOTTER_TRADES,
  computeAttribution,
  computeBlotterStats,
  computeTradeExcursion,
  type BlotterTrade,
  type MtmSymbolPayload,
} from '../blotter';

function makeTrade(overrides: Partial<BlotterTrade> = {}): BlotterTrade {
  return {
    id: overrides.id ?? 't1',
    symbol: overrides.symbol ?? 'AAPL',
    direction: overrides.direction ?? 'LONG',
    assetClass: overrides.assetClass ?? 'EQUITY',
    status: overrides.status ?? 'CLOSED',
    quantity: overrides.quantity ?? 100,
    entryDate: overrides.entryDate ?? '2025-01-01',
    entryPrice: overrides.entryPrice ?? 100,
    stopLossPrice: overrides.stopLossPrice !== undefined ? overrides.stopLossPrice : 95,
    targetPrice: overrides.targetPrice !== undefined ? overrides.targetPrice : 115,
    exitDate: overrides.exitDate !== undefined ? overrides.exitDate : '2025-01-05',
    exitPrice: overrides.exitPrice !== undefined ? overrides.exitPrice : 106,
    fees: overrides.fees ?? 0,
    thesis: overrides.thesis ?? 'Test thesis',
    postMortem: overrides.postMortem ?? '',
    tags: overrides.tags ?? ['test'],
    sourceWorkspace: overrides.sourceWorkspace ?? 'TAPE',
    entrySnapshot: overrides.entrySnapshot ?? {
      capturedAt: '2025-01-01T14:30:00.000Z',
      sourceWorkspace: 'TAPE',
      spot: 100,
      currency: 'USD',
      interval: '1d',
      range: '2y',
      benchmark: '^GSPC',
      regimeFilter: 'ALL',
      seriesBasis: 'RAW',
      regimeState: 1,
      regimeLabel: 'NORMAL',
      rv21: 0.2,
      garchVol: 0.21,
      harRvForecast: 0.2,
      atmIv: 0.24,
      vrpVolPts: 4,
      zeroGammaFlip: 98,
      distToFlipPct: 0.02,
      skew25Delta: 0.04,
      beta63: 1.0,
      rSquared63: 0.5,
      evtVar99Daily: 0.03,
      evtEs99Daily: 0.04,
    },
    createdAt: '2025-01-01T14:30:00.000Z',
    updatedAt: '2025-01-05T20:00:00.000Z',
  };
}

describe('blotter quantitative engine', () => {
  it('computes exact pathwise OHLC MAE/MFE for a LONG 5-bar trade', () => {
    const trade = makeTrade({
      direction: 'LONG',
      quantity: 10,
      entryDate: '2025-01-01',
      entryPrice: 100,
      stopLossPrice: 95,
      exitDate: '2025-01-05',
      exitPrice: 106,
      fees: 5,
    });
    const mtm: MtmSymbolPayload = {
      symbol: 'AAPL',
      latestPrice: 106,
      latestDate: '2025-01-05',
      bars: [
        { time: '2025-01-01', high: 103, low: 98, close: 102 },
        { time: '2025-01-02', high: 104, low: 96, close: 99 }, // worst low = 96 -> MAE = -40
        { time: '2025-01-03', high: 112, low: 99, close: 108 }, // best high = 112 -> MFE = +120
        { time: '2025-01-04', high: 110, low: 105, close: 107 },
        { time: '2025-01-05', high: 108, low: 104, close: 106 },
      ],
    };

    const e = computeTradeExcursion(trade, mtm);
    expect(e.dataBasis).toBe('OHLC_PATHWISE');
    expect(e.grossPnl).toBeCloseTo(60, 6);
    expect(e.netPnl).toBeCloseTo(55, 6);
    expect(e.maeDollar).toBeCloseTo(-40, 6);
    expect(e.mfeDollar).toBeCloseTo(120, 6);
    expect(e.maePct).toBeCloseTo(-0.04, 6);
    expect(e.mfePct).toBeCloseTo(0.12, 6);
    expect(e.r1Dollar).toBeCloseTo(50, 6);
    expect(e.realizedR).toBeCloseTo(1.1, 6);
    expect(e.maeR).toBeCloseTo(-0.8, 6);
    expect(e.mfeR).toBeCloseTo(2.4, 6);
    expect(e.edgeRatio).toBeCloseTo(3.0, 6);
    expect(e.captureEfficiency).toBeCloseTo(55 / 120, 6);
    expect(e.peakAdverseDate).toBe('2025-01-02');
    expect(e.peakFavorableDate).toBe('2025-01-03');
  });

  it('computes exact pathwise OHLC MAE/MFE for a SHORT 5-bar trade', () => {
    const trade = makeTrade({
      direction: 'SHORT',
      quantity: 20,
      entryDate: '2025-02-01',
      entryPrice: 200,
      stopLossPrice: 210,
      exitDate: '2025-02-05',
      exitPrice: 190,
      fees: 10,
    });
    const mtm: MtmSymbolPayload = {
      symbol: 'SPY',
      latestPrice: 190,
      latestDate: '2025-02-05',
      bars: [
        { time: '2025-02-01', high: 203, low: 198, close: 201 },
        { time: '2025-02-02', high: 207, low: 199, close: 204 }, // worst high = 207 -> MAE = -140
        { time: '2025-02-03', high: 202, low: 185, close: 188 }, // best low = 185 -> MFE = +300
        { time: '2025-02-04', high: 194, low: 187, close: 191 },
        { time: '2025-02-05', high: 193, low: 189, close: 190 },
      ],
    };

    const e = computeTradeExcursion(trade, mtm);
    expect(e.dataBasis).toBe('OHLC_PATHWISE');
    expect(e.grossPnl).toBeCloseTo(200, 6);
    expect(e.netPnl).toBeCloseTo(190, 6);
    expect(e.maeDollar).toBeCloseTo(-140, 6);
    expect(e.mfeDollar).toBeCloseTo(300, 6);
    expect(e.r1Dollar).toBeCloseTo(200, 6);
    expect(e.realizedR).toBeCloseTo(0.95, 6);
    expect(e.edgeRatio).toBeCloseTo(300 / 140, 6);
    expect(e.peakAdverseDate).toBe('2025-02-02');
    expect(e.peakFavorableDate).toBe('2025-02-03');
  });

  it('computes exact 4-trade expectancy, profit factor, and empirical Kelly', () => {
    const t1 = computeTradeExcursion(makeTrade({ id: '1', entryPrice: 100, exitPrice: 110, quantity: 10, exitDate: '2025-01-02' })); // +100
    const t2 = computeTradeExcursion(makeTrade({ id: '2', entryPrice: 100, exitPrice: 105, quantity: 10, exitDate: '2025-01-03' })); // +50
    const t3 = computeTradeExcursion(makeTrade({ id: '3', entryPrice: 100, exitPrice: 115, quantity: 10, exitDate: '2025-01-04' })); // +150
    const t4 = computeTradeExcursion(makeTrade({ id: '4', entryPrice: 100, exitPrice: 95, quantity: 10, exitDate: '2025-01-05' })); // -50

    const stats = computeBlotterStats([t1, t2, t3, t4], 10_000);
    // Wins: +100, +50, +150 (avgWin = 100), Loss: -50 (avgLoss = -50), p = 0.75, q = 0.25, b = 2
    expect(stats.winRate).toBeCloseTo(0.75, 6);
    expect(stats.avgWin).toBeCloseTo(100, 6);
    expect(stats.avgLoss).toBeCloseTo(-50, 6);
    expect(stats.profitFactor).toBeCloseTo(300 / 50, 6);
    expect(stats.expectancyDollar).toBeCloseTo(0.75 * 100 + 0.25 * -50, 6);
    expect(stats.empiricalKelly).toBeCloseTo(0.75 - 0.25 / 2, 6); // 0.625
    expect(stats.maxConsecutiveWins).toBe(3);
    expect(stats.maxConsecutiveLosses).toBe(1);
    expect(stats.netPnl).toBeCloseTo(250, 6);
  });

  it('handles edge cases cleanly: empty, zero-loss PF=null, zero-stop R=null, MTM-only fallback', () => {
    const empty = computeBlotterStats([]);
    expect(empty.totalTrades).toBe(0);
    expect(empty.winRate).toBeNull();
    expect(empty.profitFactor).toBeNull();
    expect(empty.empiricalKelly).toBeNull();

    const winOnly = computeTradeExcursion(
      makeTrade({ entryPrice: 100, exitPrice: 108, quantity: 10, stopLossPrice: null }),
    );
    expect(winOnly.dataBasis).toBe('MTM_ONLY');
    expect(winOnly.realizedR).toBeNull();
    expect(winOnly.r1Dollar).toBeNull();

    const statsWinOnly = computeBlotterStats([winOnly]);
    expect(statsWinOnly.profitFactor).toBeNull();
    expect(statsWinOnly.empiricalKelly).toBeNull();
    expect(statsWinOnly.winRate).toBe(1);
  });

  it('conserves trade count and net P&L across regime and source attribution', () => {
    const enriched = SAMPLE_BLOTTER_TRADES.map((t) => computeTradeExcursion(t));
    const totalPnl = enriched.reduce((a, e) => a + e.netPnl, 0);

    const byRegime = computeAttribution(enriched, 'regime');
    expect(byRegime.reduce((a, b) => a + b.count, 0)).toBe(SAMPLE_BLOTTER_TRADES.length);
    expect(byRegime.reduce((a, b) => a + b.netPnl, 0)).toBeCloseTo(totalPnl, 6);

    const bySource = computeAttribution(enriched, 'source');
    expect(bySource.reduce((a, b) => a + b.count, 0)).toBe(SAMPLE_BLOTTER_TRADES.length);
    expect(bySource.reduce((a, b) => a + b.netPnl, 0)).toBeCloseTo(totalPnl, 6);
  });
});
