import { describe, expect, it } from 'vitest';
import { MAX_COPILOT_CONTEXT_CHARS, buildCopilotContext } from '../../copilot/context-builder';
import { SAMPLE_BLOTTER_TRADES } from '../blotter';
import type { QuantStoreState } from '../../../stores/quant-store';
import type { WorkspaceId } from '../types';

const ALL_WORKSPACES: WorkspaceId[] = [
  'TAPE', 'STAT', 'VOL', 'EVT', 'OPT', 'FUND', 'XASSET', 'FACTOR', 'VAL', 'STRAT',
  'SYNTH', 'STRESS', 'ALERT', 'HEDGE', 'PAIRS', 'ALLOC', 'CREDIT', 'SCRIPT', 'SCAN', 'BLOTTER',
];

function makeMockState(ws: WorkspaceId): QuantStoreState {
  const massiveBars = Array.from({ length: 1500 }, (_, i) => ({
    time: `2022-01-${String((i % 28) + 1).padStart(2, '0')}`,
    timestamp: 1640995200000 + i * 86400000,
    open: 100 + i * 0.05,
    high: 102 + i * 0.05,
    low: 99 + i * 0.05,
    close: 101 + i * 0.05,
    adjClose: 101 + i * 0.05,
    splitAdjClose: 101 + i * 0.05,
    totalReturnIndex: 101 + i * 0.05,
    volume: 1_000_000 + i * 100,
    dollarVolume: (101 + i * 0.05) * (1_000_000 + i * 100),
  }));

  return {
    symbol: 'NVDA',
    workspace: ws,
    range: '5y',
    interval: '1d',
    priceMode: 'splitAdj',
    benchmark: '^GSPC',
    regimeFilter: 'ALL',
    seriesBasis: 'RAW',
    history: {
      meta: {
        symbol: 'NVDA',
        currency: 'USD',
        exchangeName: 'NMS',
        instrumentType: 'EQUITY',
        shortName: 'NVIDIA',
        longName: 'NVIDIA Corp.',
        regularMarketPrice: 175.42,
        previousClose: 173.1,
        regularMarketDayHigh: 176.5,
        regularMarketDayLow: 172.0,
        regularMarketVolume: 20_000_000,
        fiftyTwoWeekHigh: 180,
        fiftyTwoWeekLow: 95,
        timezone: 'America/New_York',
        interval: '1d',
        range: '5y',
      },
      bars: massiveBars,
      dividends: [],
      splits: [],
      provenance: 'LIVE',
      fetchedAt: '2026-01-01T00:00:00.000Z',
    },
    quantContext: {
      cacheKey: 'k',
      dates: massiveBars.map((b) => b.time),
      closes: massiveBars.map((b) => b.splitAdjClose),
      rawReturns: massiveBars.slice(1).map((_, i) => (i % 7 === 0 ? NaN : 0.001 * Math.sin(i))),
      returnDates: massiveBars.slice(1).map((b) => b.time),
      rv21: massiveBars.map(() => 0.35),
      c2c21: massiveBars.map(() => 0.34),
      ewmaVol: massiveBars.slice(1).map(() => 0.36),
      garchVol: massiveBars.slice(1).map((_, i) => (i === 1498 ? Infinity : 0.38)),
      garchCondVar: massiveBars.slice(1).map(() => 0.0005),
      garchParams: { omega: 0.00001, alpha: 0.09, beta: 0.89, persistence: 0.98, longRunVol: 0.34 },
      harRvForecast: 0.37,
      harRvFitted: massiveBars.slice(1).map(() => 0.35),
      barRegimes: massiveBars.map((_, i) => (i % 3) as 0 | 1 | 2),
      returnRegimes: massiveBars.slice(1).map((_, i) => (i % 3) as 0 | 1 | 2),
      regimeCounts: [500, 500, 500],
      regimeValidTotal: 1500,
      regimeMeans: [0.15, 0.28, 0.48],
      regimeThresholds: [0.2, 0.38],
      latestRegime: 1,
      markovMatrix: { counts: [[100, 10, 1], [10, 100, 10], [1, 10, 100]], probs: [[0.9, 0.09, 0.01], [0.08, 0.84, 0.08], [0.01, 0.09, 0.9]] },
      hasBenchmark: true,
      benchmarkSymbol: '^GSPC',
      rollingAlpha: [],
      rollingBeta: [1.65],
      rollingR2: [0.54],
      residualReturns: massiveBars.slice(1).map(() => 0.0005),
      latestBeta: 1.65,
      latestR2: 0.54,
      optionsTelemetry: {
        atmIV: 0.44,
        latestRv21: 0.35,
        vrpVolPts: 9.0,
        zeroGammaFlip: 170.0,
        callWall: 185.0,
        putWall: 160.0,
        distToFlipPct: 0.03188,
        skew25Delta: 0.06,
        spot: 175.42,
        T: 0.08,
        gex: null,
        rnd: null,
      },
      earningsDates: [],
      dividendDates: [],
      earningsCalibration: {
        rows: [],
        avgAbsMove1d: 0.065,
        medianAbsMove1d: 0.06,
        avgDrift5dPositiveSurprise: 0.02,
        avgDrift5dNegativeSurprise: -0.03,
        implied1SigmaMovePct: 0.08,
        impliedOverRealizedRatio: 1.23,
      },
    },
    liveTicks: {},
    portfolioPositions: [],
    activeCrisisId: 'covid_2020',
    alertRules: [],
    alertFeed: [],
    factorPeers: ['MSFT', 'AAPL'],
    hedgeConfig: { preset: 'long_atm_straddle', mode: 'historical', focusRule: 'daily', horizonDays: 21, entryIvPct: 28, realizedVolPct: 32, slippageBps: 5, fixedStepBars: 1, deltaBand: 0.1, riskAversionGamma: 0.05, ivPathMode: 'constant', spotVolBeta: -0.6, dynamics: 'gbm', mcPaths: 500 },
    hedgeDraftStructure: null,
    pairsLeg2: 'AMD',
    pairsBasis: 'log',
    pairsEngine: 'kalman',
    pairsEntryZ: 2,
    pairsExitZ: 0.5,
    pairsStopZ: 3.5,
    allocBasket: ['SPY', 'QQQ', 'TLT'],
    allocConfig: { shrinkageTarget: 'constant_corr', linkage: 'single', maxWeightCap: 0.4, selectedOptimizer: 'hrp', blViews: [], blRiskAversion: 2.5, blTau: 0.05, wfWindowDays: 126, wfCadence: 'monthly', wfCostBps: 5, capitalNotional: 100000, stressExportMode: 'replace' },
    allocData: null,
    creditConfig: { horizonYears: 1, volBasis: '63d', show3m: true, show1y: true, sandboxEnabled: false, overrideEquity: null, overrideDebt: null, overrideVol: null, equityShockPct: 0, volShockPts: 0, debtShockPct: 0 },
    creditData: null,
    savedScripts: [{ id: 's1', name: 'Mom', formula: 'ret21 = (close / lag(close, 21)) - 1', createdAt: '2026-01-01' }],
    activeScriptId: 's1',
    scriptConfig: { positionMode: 'long_only', delayBars: 1, tcBps: 5, rebalanceBars: 1, capital: 100000 },
    scanUniverse: 'NIFTY50',
    scanRows: [],
    blotterTrades: SAMPLE_BLOTTER_TRADES,
  } as unknown as QuantStoreState;
}

describe('copilot context builder', () => {
  it('serializes valid JSON within hard character budget across all 20 workspaces', () => {
    for (const ws of ALL_WORKSPACES) {
      const res = buildCopilotContext(makeMockState(ws));
      expect(res.jsonString.length).toBeLessThanOrEqual(MAX_COPILOT_CONTEXT_CHARS);
      expect(res.estimatedTokens).toBeGreaterThan(0);
      expect(() => JSON.parse(res.jsonString)).not.toThrow();
      expect(res.jsonString).not.toContain('NaN');
      expect(res.jsonString).not.toContain('Infinity');
      expect(res.jsonString).not.toContain('splitAdjClose');
      expect(res.jsonString).not.toContain('dollarVolume');
      expect(res.includedSections).toContain('meta');
    }
  });
});
