import { createStore } from 'zustand/vanilla';
import type {
  CreditApiResponse,
  FactorsResponse,
  FundamentalsResponse,
  HistoryResponse,
  Interval,
  LiveStreamStatus,
  LiveTick,
  MultiResponse,
  OptionsResponse,
  PortfolioPosition,
  PriceMode,
  Range,
  RegimeFilter,
  SeriesBasis,
  StressApiResponse,
  ThemeMode,
  WorkspaceId,
} from '../lib/quant/types';
import { applyTickToHistory, computeTickFlash } from '../lib/quant/liveTicks';
import {
  pushNavHistory,
  stepNavHistory,
  stepWatchlistSymbol,
  type NavHistoryEntry,
} from '../lib/terminal/workspace-flow';
import type {
  AlephBackupBundleCounts,
  AlephBackupBundleData,
} from '../lib/export/backup-bundle';
import { computeOptionsLevels } from '../lib/quant/options-levels';
import { CANONICAL_CRISES } from '../lib/quant/stress';
import { type StrategyLeg } from '../lib/quant/strategy';
import {
  convertStrategyLegsToHedgeLegs,
  type HedgeLeg,
  type HedgePresetKey,
  type IvPathMode,
  type RebalanceRuleId,
  type SimulationDynamics,
} from '../lib/quant/hedge';
import type { PairBasis, PairEngineMode } from '../lib/quant/pairs';
import {
  ALLOC_BASKET_PRESETS,
  type BlackLittermanView,
  type HrpLinkage,
  type OptimizerId,
  type RebalanceCadence,
  type ShrinkageTarget,
} from '../lib/quant/allocation';
import {
  evaluateAlertRules,
  type AlertRule,
  type TickerSignalSnapshot,
  type TriggeredAlert,
} from '../lib/quant/signals';
import { STARTER_SCRIPTS, type SavedScript } from '../lib/quant/script-engine';
import { DEFAULT_SCRIPT_BACKTEST_CONFIG, type ScriptBacktestConfig } from '../lib/quant/script-backtest';
import type { EnrichedScanRow } from '../lib/quant/screener';
import type { UniverseId } from '../lib/data/universes';
import {
  SAMPLE_BLOTTER_TRADES,
  regimeToLabel,
  type BlotterTrade,
  type FrozenEntrySnapshot,
  type TradeAssetClass,
  type TradeDirection,
} from '../lib/quant/blotter';
import { computeVaRComparison } from '../lib/quant/evt';
import { measureQuant } from '../lib/diagnostics';
import { computeLogReturns, computeRollingBetaAlpha, selectPriceSeries } from '../lib/quant/stats';
import {
  classifyVolatilityRegimes,
  closeToCloseVol,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  yangZhangVol,
} from '../lib/quant/volatility';
import {
  DEFAULT_REGIME_COUNT,
  clampRegimeCount,
  computeMarkovTransitionsDynamic,
  periodsPerYearForInterval,
} from '../lib/quant/regimes';
import {
  blackScholesGreeks,
  computeBreedenLitzenbergerRND,
  computeGEXAndSkew,
  timeToExpiryYears,
  type GEXAnalysis,
  type RNDResult,
} from '../lib/quant/options';

export function defaultBenchmarkFor(symbol: string): string {
  const upper = symbol.toUpperCase();
  if (upper.endsWith('.NS') || upper.endsWith('.BO') || upper === '^NSEI' || upper === '^BSESN') {
    return '^NSEI';
  }
  return '^GSPC';
}

export function defaultFactorPeersFor(symbol: string): string[] {
  const upper = symbol.toUpperCase();
  if (upper.endsWith('.NS') || upper.endsWith('.BO') || upper === '^NSEI') {
    return ['TCS.NS', 'INFY.NS', 'HDFCBANK.NS', 'ICICIBANK.NS', 'RELIANCE.NS']
      .filter((s) => s !== upper)
      .slice(0, 5);
  }
  return ['MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA', 'AAPL']
    .filter((s) => s !== upper)
    .slice(0, 5);
}

export function defaultPairsLeg2For(symbol: string): string {
  const upper = symbol.toUpperCase();
  const map: Record<string, string> = {
    NVDA: 'AMD',
    AMD: 'NVDA',
    AAPL: 'MSFT',
    MSFT: 'GOOGL',
    GOOGL: 'META',
    META: 'AMZN',
    AMZN: 'MSFT',
    KO: 'PEP',
    PEP: 'KO',
    SPY: 'QQQ',
    QQQ: 'SPY',
    GLD: 'SLV',
    SLV: 'GLD',
    'HDFCBANK.NS': 'ICICIBANK.NS',
    'ICICIBANK.NS': 'HDFCBANK.NS',
    'TCS.NS': 'INFY.NS',
    'INFY.NS': 'TCS.NS',
    'RELIANCE.NS': 'ONGC.NS',
    '^NSEI': 'RELIANCE.NS',
    '^GSPC': 'QQQ',
  };
  if (map[upper]) return map[upper];
  if (upper.endsWith('.NS') || upper.endsWith('.BO')) {
    return upper === 'ICICIBANK.NS' ? 'HDFCBANK.NS' : 'ICICIBANK.NS';
  }
  return upper === 'QQQ' ? 'SPY' : 'QQQ';
}

export type HedgeMode = 'historical' | 'monte_carlo';

export interface HedgeDraftStructure {
  symbol: string;
  legs: HedgeLeg[];
  spot: number;
  iv: number;
  createdAt: number;
}

export interface HedgeWorkspaceConfig {
  preset: HedgePresetKey;
  mode: HedgeMode;
  focusRule: RebalanceRuleId;
  horizonDays: number;
  entryIvPct: number;
  realizedVolPct: number;
  slippageBps: number;
  fixedStepBars: 1 | 2 | 5;
  deltaBand: number;
  riskAversionGamma: number;
  ivPathMode: IvPathMode;
  spotVolBeta: number;
  dynamics: SimulationDynamics;
  mcPaths: 250 | 500 | 1000;
}

export const DEFAULT_HEDGE_CONFIG: HedgeWorkspaceConfig = {
  preset: 'long_atm_straddle',
  mode: 'historical',
  focusRule: 'whalley_wilmott',
  horizonDays: 21,
  entryIvPct: 28,
  realizedVolPct: 34,
  slippageBps: 5,
  fixedStepBars: 1,
  deltaBand: 0.1,
  riskAversionGamma: 0.05,
  ivPathMode: 'constant',
  spotVolBeta: -0.6,
  dynamics: 'gbm',
  mcPaths: 500,
};

export interface AllocWorkspaceConfig {
  shrinkageTarget: ShrinkageTarget;
  linkage: HrpLinkage;
  maxWeightCap: number;
  selectedOptimizer: OptimizerId;
  blViews: BlackLittermanView[];
  blRiskAversion: number;
  blTau: number;
  wfWindowDays: 126 | 252;
  wfCadence: RebalanceCadence;
  wfCostBps: number;
  capitalNotional: number;
  stressExportMode: 'replace' | 'append';
}

export const DEFAULT_ALLOC_BASKET: string[] = [...ALLOC_BASKET_PRESETS[0].symbols];

export const DEFAULT_ALLOC_CONFIG: AllocWorkspaceConfig = {
  shrinkageTarget: 'constant_corr',
  linkage: 'single',
  maxWeightCap: 0.4,
  selectedOptimizer: 'hrp',
  blViews: [],
  blRiskAversion: 2.5,
  blTau: 0.05,
  wfWindowDays: 126,
  wfCadence: 'monthly',
  wfCostBps: 5,
  capitalNotional: 100000,
  stressExportMode: 'replace',
};

export interface CreditWorkspaceConfig {
  horizonYears: 1 | 2 | 5;
  volBasis: '63d' | '252d';
  show3m: boolean;
  show1y: boolean;
  sandboxEnabled: boolean;
  overrideEquity: number | null;
  overrideDebt: number | null;
  overrideVol: number | null;
  equityShockPct: number;
  volShockPts: number;
  debtShockPct: number;
}

export const DEFAULT_CREDIT_CONFIG: CreditWorkspaceConfig = {
  horizonYears: 1,
  volBasis: '63d',
  show3m: true,
  show1y: true,
  sandboxEnabled: false,
  overrideEquity: null,
  overrideDebt: null,
  overrideVol: null,
  equityShockPct: 0,
  volShockPts: 0,
  debtShockPct: 0,
};

export interface MarkovTransitionMatrix {
  counts: number[][];
  probs: number[][];
  numStates: number;
}

export function computeMarkovTransitions(
  regimes: (number | null)[],
  numStates = DEFAULT_REGIME_COUNT,
): MarkovTransitionMatrix {
  return computeMarkovTransitionsDynamic(regimes, numStates);
}

export interface EarningsMoveRow {
  announcementDate: string;
  quarter: string;
  surprisePct: number | null;
  move1d: number | null;
  absMove1d: number | null;
  drift5d: number | null;
}

export interface EarningsMoveCalibration {
  rows: EarningsMoveRow[];
  avgAbsMove1d: number | null;
  medianAbsMove1d: number | null;
  avgDrift5dPositiveSurprise: number | null;
  avgDrift5dNegativeSurprise: number | null;
  implied1SigmaMovePct: number | null;
  impliedOverRealizedRatio: number | null;
}

export function computeEarningsMoveCalibration(
  history: HistoryResponse | null,
  fundamentals: FundamentalsResponse | null,
  optionsTelemetry: { atmIV: number; T: number; rnd: RNDResult | null; spot: number } | null,
): EarningsMoveCalibration {
  const rows: EarningsMoveRow[] = [];
  if (history && fundamentals?.earningsHistory?.length) {
    const bars = history.bars;
    const dates = bars.map((b) => b.time.slice(0, 10));
    const closes = bars.map((b) => b.splitAdjClose);

    const recent = [...fundamentals.earningsHistory].slice(-8);
    for (const er of recent) {
      const target = er.announcementDate;
      // Find first trading bar on or after announcement date
      let idx = dates.findIndex((d) => d >= target);
      if (idx <= 0 || idx >= closes.length) {
        rows.push({
          announcementDate: target,
          quarter: er.quarter,
          surprisePct: er.surprisePercent,
          move1d: null,
          absMove1d: null,
          drift5d: null,
        });
        continue;
      }
      const pPrev = closes[idx - 1];
      const p0 = closes[idx];
      const move1d = pPrev > 0 ? p0 / pPrev - 1 : null;
      const p5 = idx + 5 < closes.length ? closes[idx + 5] : null;
      const drift5d = p5 !== null && p0 > 0 ? p5 / p0 - 1 : null;
      rows.push({
        announcementDate: target,
        quarter: er.quarter,
        surprisePct: er.surprisePercent,
        move1d,
        absMove1d: move1d !== null ? Math.abs(move1d) : null,
        drift5d,
      });
    }
  }

  const absMoves = rows.map((r) => r.absMove1d).filter((x): x is number => x !== null && Number.isFinite(x));
  const avgAbsMove1d = absMoves.length > 0 ? absMoves.reduce((a, b) => a + b, 0) / absMoves.length : null;
  const sortedAbs = [...absMoves].sort((a, b) => a - b);
  const medianAbsMove1d = sortedAbs.length > 0
    ? sortedAbs.length % 2 === 1
      ? sortedAbs[(sortedAbs.length - 1) / 2]
      : 0.5 * (sortedAbs[sortedAbs.length / 2 - 1] + sortedAbs[sortedAbs.length / 2])
    : null;

  const posDrifts = rows
    .filter((r) => r.surprisePct !== null && r.surprisePct > 0 && r.drift5d !== null)
    .map((r) => r.drift5d as number);
  const negDrifts = rows
    .filter((r) => r.surprisePct !== null && r.surprisePct < 0 && r.drift5d !== null)
    .map((r) => r.drift5d as number);

  let implied1SigmaMovePct: number | null = null;
  if (optionsTelemetry && optionsTelemetry.spot > 0) {
    if (optionsTelemetry.rnd && optionsTelemetry.rnd.impliedStd > 0) {
      implied1SigmaMovePct = optionsTelemetry.rnd.impliedStd / optionsTelemetry.spot;
    } else if (optionsTelemetry.atmIV > 0 && optionsTelemetry.T > 0) {
      implied1SigmaMovePct = optionsTelemetry.atmIV * Math.sqrt(optionsTelemetry.T);
    }
  }

  const impliedOverRealizedRatio =
    implied1SigmaMovePct !== null && avgAbsMove1d !== null && avgAbsMove1d > 1e-6
      ? implied1SigmaMovePct / avgAbsMove1d
      : null;

  return {
    rows,
    avgAbsMove1d,
    medianAbsMove1d,
    avgDrift5dPositiveSurprise: posDrifts.length > 0 ? posDrifts.reduce((a, b) => a + b, 0) / posDrifts.length : null,
    avgDrift5dNegativeSurprise: negDrifts.length > 0 ? negDrifts.reduce((a, b) => a + b, 0) / negDrifts.length : null,
    implied1SigmaMovePct,
    impliedOverRealizedRatio,
  };
}

export interface DerivedQuantContext {
  cacheKey: string;
  dates: string[];
  closes: number[];
  /** Raw daily log returns aligned to dates[1..n-1] (length = dates.length - 1) */
  rawReturns: number[];
  /** Return dates (length = dates.length - 1) */
  returnDates: string[];
  /** 21d rolling realized volatility (Yang-Zhang fallback to C2C), length = dates.length */
  rv21: (number | null)[];
  /** Close-to-close 21d vol, length = dates.length */
  c2c21: (number | null)[];
  /** EWMA annualized volatility aligned to returnDates (length = dates.length - 1) */
  ewmaVol: (number | null)[];
  /** QMLE GARCH(1,1) conditional volatility (annualized), length = dates.length - 1 */
  garchVol: (number | null)[];
  /** GARCH(1,1) fitted variance h_t (daily), length = dates.length - 1 */
  garchCondVar: (number | null)[];
  garchParams: { omega: number; alpha: number; beta: number; persistence: number; longRunVol: number };
  harRvForecast: number | null;
  harRvFitted: (number | null)[];
  /** Candle interval & annualization factor used for volatility/regime scaling */
  interval: Interval;
  periodsPerYear: number;
  regimeCount: number;
  /** Regime state aligned to bars (length = dates.length) */
  barRegimes: (number | null)[];
  /** Regime state aligned to returns (length = dates.length - 1) */
  returnRegimes: (number | null)[];
  regimeCounts: number[];
  regimeValidTotal: number;
  regimeMeans: number[];
  regimeThresholds: number[];
  latestRegime: number | null;
  markovMatrix: MarkovTransitionMatrix;
  /** Rolling 63d OLS vs benchmark aligned to returnDates (length = dates.length - 1) */
  hasBenchmark: boolean;
  benchmarkSymbol: string;
  rollingAlpha: (number | null)[];
  rollingBeta: (number | null)[];
  rollingR2: (number | null)[];
  residualReturns: (number | null)[];
  latestBeta: number | null;
  latestR2: number | null;
  /** Cross-workspace options telemetry snapshot */
  optionsTelemetry: {
    atmIV: number;
    latestRv21: number | null;
    vrpVolPts: number | null; // (IV_30d - RV_21d) * 100
    zeroGammaFlip: number | null;
    callWall: number | null;
    putWall: number | null;
    maxPain: number | null;
    expectedMove: number | null;
    expectedMovePct: number | null;
    expectedMoveUpper: number | null;
    expectedMoveLower: number | null;
    straddlePrice: number | null;
    distToFlipPct: number | null; // (spot - flip) / flip
    skew25Delta: number | null;
    spot: number;
    T: number;
    gex: GEXAnalysis | null;
    rnd: RNDResult | null;
  } | null;
  /** Point-in-time event dates */
  earningsDates: string[];
  dividendDates: string[];
  earningsCalibration: EarningsMoveCalibration;
}

export interface QuantStoreState {
  symbol: string;
  workspace: WorkspaceId;
  range: Range;
  interval: Interval;
  priceMode: PriceMode;
  theme: ThemeMode;
  benchmark: string;
  peers: string[];
  factorPeers: string[];
  selectedExp: string;

  history: HistoryResponse | null;
  historyLoading: boolean;
  historyError: string | null;

  benchmarkHistory: HistoryResponse | null;

  options: OptionsResponse | null;
  optionsLoading: boolean;

  fundamentals: FundamentalsResponse | null;
  fundamentalsLoading: boolean;

  multi: MultiResponse | null;
  multiLoading: boolean;

  factors: FactorsResponse | null;
  factorsLoading: boolean;

  // Phase 3: Multi-asset STRESS portfolio book (persisted to localStorage)
  portfolioPositions: PortfolioPosition[];
  activePresetId: string | null;
  presetNeedsLiveAnchor: boolean;
  stressData: StressApiResponse | null;
  stressLoading: boolean;
  stressError: string | null;
  activeCrisisId: string;
  customCrisisWindow: { start: string; end: string };

  // Real-time WebSocket tick stream state
  liveStreamEnabled: boolean;
  liveStreamStatus: LiveStreamStatus;
  liveTicks: Record<string, LiveTick>;
  liveTickFlash: 'up' | 'down' | 'flat';
  liveTickCount: number;
  lastTickAt: number | null;

  // Global conditioning state
  regimeCount: number;
  regimeFilter: RegimeFilter;
  seriesBasis: SeriesBasis;
  showOptionsLevelsOnTape: boolean;
  zoomWindow: { startIdx: number; endIdx: number };

  // Derived memoized feature bundle
  quantContext: DerivedQuantContext | null;
  reloadNonce: number;

  // Non-blocking toast banner state
  toast: { message: string; tone: 'info' | 'success' | 'warn'; fallbackJson?: string } | null;

  // Command Palette & Shortcut Help state
  isCommandPaletteOpen: boolean;
  isShortcutHelpOpen: boolean;
  isDiagnosticsOpen: boolean;
  recentCommands: string[];
  navHistory: NavHistoryEntry[];
  navHistoryCursor: number;

  // Docked Watchlist Rail state
  isWatchlistOpen: boolean;
  watchlistGroups: WatchlistGroup[];
  activeWatchlistGroupId: string;
  watchlistSort: WatchlistSort;

  // Signals & Alerts Engine state
  alertRules: AlertRule[];
  alertFeed: TriggeredAlert[];
  signalSnapshots: Record<string, TickerSignalSnapshot>;
  alertConfig: AlertConfig;
  alertScannerStatus: AlertScannerStatus;
  criticalAlertToast: TriggeredAlert | null;

  // Workspace 14 (HEDGE) & Workspace 15 (PAIRS) state
  hedgeDraftStructure: HedgeDraftStructure | null;
  hedgeConfig: HedgeWorkspaceConfig;

  pairsLeg2: string;
  pairsBasis: PairBasis;
  pairsEngine: PairEngineMode;
  pairsKalmanDelta: number;
  pairsEntryZ: number;
  pairsExitZ: number;
  pairsStopZ: number;
  pairsCostBps: number;
  pairsLeg2History: HistoryResponse | null;
  pairsLeg2Loading: boolean;
  pairsLeg2Error: string | null;

  // Workspace 16 (ALLOC) & Workspace 17 (CREDIT) state
  allocBasket: string[];
  allocConfig: AllocWorkspaceConfig;
  allocData: MultiResponse | null;
  allocLoading: boolean;
  allocError: string | null;

  creditConfig: CreditWorkspaceConfig;
  creditData: CreditApiResponse | null;
  creditLoading: boolean;
  creditError: string | null;

  // Workspace 18 (SCRIPT) & Workspace 19 (SCAN) state
  savedScripts: SavedScript[];
  activeScriptId: string;
  scriptConfig: ScriptBacktestConfig;
  scriptAlertDraft: { scriptId: string; formula: string; name: string } | null;

  scanUniverse: UniverseId;
  scanCustomSymbols: string[];
  scanRows: EnrichedScanRow[];
  scanAutoRunNonce: number;

  // Workspace 20 (BLOTTER) & Quant Co-Pilot Drawer state
  blotterTrades: BlotterTrade[];
  pinnedCopilotMemo: PinnedCopilotMemo | null;
  isCopilotOpen: boolean;
  copilotWidth: 360 | 480;
  copilotAutoMemoNonce: number;
  logTradeDraft: LogTradeDraft | null;

  // Actions
  setSymbol: (sym: string) => void;
  setWorkspace: (ws: WorkspaceId) => void;
  setRange: (r: Range) => void;
  setInterval: (iv: Interval) => void;
  setPriceMode: (pm: PriceMode) => void;
  setTheme: (t: ThemeMode) => void;
  toggleTheme: () => void;
  setBenchmark: (b: string) => void;
  setPeers: (p: string[]) => void;
  setFactorPeers: (p: string[]) => void;
  setSelectedExp: (exp: string) => void;

  setHistoryState: (h: HistoryResponse | null, loading: boolean, error?: string | null) => void;
  setBenchmarkHistory: (h: HistoryResponse | null) => void;
  setOptionsState: (o: OptionsResponse | null, loading: boolean) => void;
  setFundamentalsState: (f: FundamentalsResponse | null, loading: boolean) => void;
  setMultiState: (m: MultiResponse | null, loading: boolean) => void;
  setFactorsState: (f: FactorsResponse | null, loading: boolean) => void;

  // Phase 3 portfolio book actions
  addPortfolioPosition: (pos: PortfolioPosition) => void;
  updatePortfolioPosition: (id: string, patch: Partial<PortfolioPosition>) => void;
  removePortfolioPosition: (id: string) => void;
  clearPortfolio: () => void;
  loadPortfolioPreset: (presetId: PortfolioPresetId, spots?: Record<string, number>, ivs?: Record<string, number>, divYields?: Record<string, number>, riskFreeRate?: number) => void;
  importStrategyToBook: (symbol: string, legs: StrategyLeg[], expiryDate: string, spot: number, dividendYield: number, includeUnderlyingShares?: number) => number;
  addActiveTickerToBook: (symbol: string, price: number, quantity?: number) => void;
  setStressState: (data: StressApiResponse | null, loading: boolean, error?: string | null) => void;
  setCrisisSelection: (crisisId: string, customWindow?: { start: string; end: string }) => void;

  // Real-time WebSocket actions
  setLiveStreamEnabled: (enabled: boolean) => void;
  toggleLiveStream: () => void;
  setLiveStreamStatus: (status: LiveStreamStatus) => void;
  ingestLiveTick: (tick: LiveTick) => void;

  setRegimeCount: (count: number) => void;
  setRegimeFilter: (rf: RegimeFilter) => void;
  setSeriesBasis: (sb: SeriesBasis) => void;
  setShowOptionsLevelsOnTape: (show: boolean) => void;
  setZoomWindow: (zw: { startIdx: number; endIdx: number }) => void;
  triggerReload: () => void;
  setToast: (toast: QuantStoreState['toast']) => void;
  // Command Palette & Diagnostics actions
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  toggleShortcutHelp: () => void;
  setShortcutHelpOpen: (open: boolean) => void;
  setDiagnosticsOpen: (open: boolean) => void;
  recordCommand: (raw: string) => void;
  // Watchlist Rail actions
  toggleWatchlist: () => void;
  setWatchlistOpen: (open: boolean) => void;
  setActiveWatchlistGroup: (id: string) => void;
  addSymbolToWatchlist: (symbol: string) => boolean;
  removeSymbolFromWatchlist: (symbol: string) => void;
  createWatchlistGroup: (name: string) => string | null;
  deleteWatchlistGroup: (id: string) => void;
  setWatchlistSort: (sort: WatchlistSort) => void;
  // Signals & Alerts actions
  runSignalScan: (symbolsOverride?: string[]) => Promise<TriggeredAlert[]>;
  addAlertRule: (rule: Omit<AlertRule, 'id' | 'createdAt'>) => AlertRule;
  updateAlertRule: (id: string, patch: Partial<Omit<AlertRule, 'id' | 'createdAt'>>) => void;
  deleteAlertRule: (id: string) => void;
  toggleAlertRule: (id: string) => void;
  markAlertRead: (id: string) => void;
  markAllAlertsRead: () => void;
  acknowledgeAlert: (id: string) => void;
  acknowledgeAllAlerts: () => void;
  deleteAlert: (id: string) => void;
  clearAcknowledgedAlerts: () => void;
  clearAllAlerts: () => void;
  setAlertConfig: (patch: Partial<AlertConfig>) => void;
  dismissCriticalAlertToast: () => void;
  // HEDGE & PAIRS actions
  updateHedgeConfig: (patch: Partial<HedgeWorkspaceConfig>) => void;
  sendStrategyToHedge: (symbol: string, legs: StrategyLeg[], spot: number, iv?: number) => number;
  clearHedgeDraft: () => void;
  setPairsLeg2: (sym: string) => void;
  setPairsBasis: (basis: PairBasis) => void;
  setPairsEngine: (engine: PairEngineMode) => void;
  setPairsKalmanDelta: (delta: number) => void;
  updatePairsBacktestConfig: (patch: { entryZ?: number; exitZ?: number; stopZ?: number; costBps?: number }) => void;
  setPairsLeg2HistoryState: (h: HistoryResponse | null, loading: boolean, error?: string | null) => void;
  sendPeerToPairs: (peerSym: string) => void;
  // ALLOC & CREDIT actions
  setAllocBasket: (symbols: string[]) => void;
  updateAllocConfig: (patch: Partial<AllocWorkspaceConfig>) => void;
  setAllocDataState: (data: MultiResponse | null, loading: boolean, error?: string | null) => void;
  sendAllocationToStress: (
    symbols: string[],
    weights: number[],
    lastPrices: number[],
    notional?: number,
    mode?: 'replace' | 'append',
  ) => number;
  updateCreditConfig: (patch: Partial<CreditWorkspaceConfig>) => void;
  resetCreditShocks: () => void;
  setCreditDataState: (data: CreditApiResponse | null, loading: boolean, error?: string | null) => void;
  saveScript: (script: SavedScript) => void;
  deleteScript: (id: string) => void;
  setActiveScriptId: (id: string) => void;
  updateScriptConfig: (patch: Partial<ScriptBacktestConfig>) => void;
  setScriptAlertDraft: (draft: { scriptId: string; formula: string; name: string } | null) => void;
  setScanUniverse: (u: UniverseId) => void;
  setScanCustomSymbols: (syms: string[]) => void;
  setScanRows: (rows: EnrichedScanRow[]) => void;
  triggerScanRun: () => void;
  // BLOTTER & Co-Pilot actions
  addBlotterTrade: (trade: BlotterTrade) => void;
  updateBlotterTrade: (id: string, patch: Partial<Omit<BlotterTrade, 'id' | 'entrySnapshot' | 'createdAt'>>) => void;
  closeBlotterTrade: (id: string, exitPrice: number, exitDate: string, fees?: number) => void;
  deleteBlotterTrade: (id: string) => void;
  loadSampleBlotter: () => void;
  clearBlotter: () => void;
  setPinnedCopilotMemo: (memo: PinnedCopilotMemo | null) => void;
  toggleCopilot: () => void;
  setCopilotOpen: (open: boolean) => void;
  setCopilotWidth: (width: 360 | 480) => void;
  triggerCopilotMemo: () => void;
  openLogTradeModal: (draft: LogTradeDraft) => void;
  closeLogTradeModal: () => void;
  attachCopilotNoteToTrade: (noteMarkdown: string) => string;
  // Atomic compound navigation dispatch (single state update)
  applyCompoundNav: (patch: {
    symbol?: string;
    workspace?: WorkspaceId;
    range?: Range;
    interval?: Interval;
    pairsLeg2?: string;
    allocBasket?: string[];
    scanUniverse?: UniverseId;
    autoRunScan?: boolean;
  }) => void;
  applySnapshot: (patch: {
    symbol?: string;
    workspace?: WorkspaceId;
    range?: Range;
    interval?: Interval;
    priceMode?: PriceMode;
    theme?: ThemeMode;
    benchmark?: string;
    peers?: string[];
    factorPeers?: string[];
    regimeCount?: number;
    regimeFilter?: RegimeFilter;
    seriesBasis?: SeriesBasis;
    showOptionsLevelsOnTape?: boolean;
    activeCrisisId?: string;
    customCrisisWindow?: { start: string; end: string };
    portfolioPositions?: PortfolioPosition[];
    alertRules?: AlertRule[];
    pairsLeg2?: string;
    pairsBasis?: PairBasis;
    pairsEngine?: PairEngineMode;
    pairsKalmanDelta?: number;
    hedgeConfig?: Partial<HedgeWorkspaceConfig>;
    allocBasket?: string[];
    allocConfig?: Partial<AllocWorkspaceConfig>;
    creditConfig?: Partial<CreditWorkspaceConfig>;
    savedScripts?: SavedScript[];
    activeScriptId?: string;
    scanUniverse?: UniverseId;
    blotterTrades?: BlotterTrade[];
    pinnedCopilotMemo?: PinnedCopilotMemo | null;
  }) => void;
  goBackNav: () => void;
  goForwardNav: () => void;
  stepWatchlist: (delta: -1 | 1) => void;
  applyBackupBundle: (data: Partial<AlephBackupBundleData>) => AlephBackupBundleCounts;
}

export interface AlertConfig {
  autoScanMinutes: 0 | 5 | 15 | 30;
  includeOptions: boolean;
  muted: boolean;
  browserNotifications: boolean;
}

export interface AlertScannerStatus {
  isScanning: boolean;
  lastScanAt: string | null;
  lastError: string | null;
  lastStats: {
    total: number;
    succeeded: number;
    optionsCovered: number;
    failedSymbols: string[];
  } | null;
}

const ALERT_RULES_KEY = 'mq_alert_rules_v1';
const ALERT_FEED_KEY = 'mq_alert_feed_v1';
const ALERT_CONFIG_KEY = 'mq_alert_config_v1';
const BLOTTER_TRADES_KEY = 'mq_blotter_trades_v1';
const PINNED_COPILOT_MEMO_KEY = 'mq_pinned_copilot_memo_v1';

export interface PinnedCopilotMemo {
  content: string;
  symbol: string;
  workspace: WorkspaceId;
  pinnedAt: string;
  model?: string;
}

export interface LogTradeDraft {
  symbol: string;
  direction?: TradeDirection;
  assetClass?: TradeAssetClass;
  quantity?: number;
  entryPrice?: number;
  stopLossPrice?: number | null;
  targetPrice?: number | null;
  thesis?: string;
  tags?: string[];
  sourceWorkspace: WorkspaceId;
  headlineNote?: string;
  copilotMemo?: string;
}

function loadBlotterTrades(): BlotterTrade[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BLOTTER_TRADES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((t): t is BlotterTrade => {
          if (!t || typeof t !== 'object') return false;
          const r = t as Record<string, unknown>;
          return typeof r.id === 'string' && typeof r.symbol === 'string' && typeof r.entryDate === 'string';
        });
      }
    }
  } catch {
    // Ignore storage error
  }
  return [];
}

function saveBlotterTrades(trades: BlotterTrade[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BLOTTER_TRADES_KEY, JSON.stringify(trades));
  } catch {
    // Ignore quota error
  }
}

function loadPinnedCopilotMemo(): PinnedCopilotMemo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PINNED_COPILOT_MEMO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PinnedCopilotMemo>;
      if (parsed && typeof parsed.content === 'string' && parsed.content.trim().length > 0) {
        return {
          content: parsed.content,
          symbol: typeof parsed.symbol === 'string' ? parsed.symbol : 'AAPL',
          workspace: (parsed.workspace ?? 'TAPE') as WorkspaceId,
          pinnedAt: typeof parsed.pinnedAt === 'string' ? parsed.pinnedAt : new Date().toISOString(),
          model: typeof parsed.model === 'string' ? parsed.model : undefined,
        };
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function savePinnedCopilotMemo(memo: PinnedCopilotMemo | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (memo) window.localStorage.setItem(PINNED_COPILOT_MEMO_KEY, JSON.stringify(memo));
    else window.localStorage.removeItem(PINNED_COPILOT_MEMO_KEY);
  } catch {
    // Ignore
  }
}

function lastFiniteVal(arr: (number | null | undefined)[] | undefined): number | null {
  if (!arr) return null;
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * Captures an immutable Frozen Entry-State Snapshot directly from QuantStore telemetry
 * at the moment a trade is logged. Never mutated after creation.
 */
export function captureFrozenSnapshot(
  state: QuantStoreState,
  sourceWorkspace: WorkspaceId,
  headlineNote?: string,
): FrozenEntrySnapshot {
  const ctx = state.quantContext;
  const optT = ctx?.optionsTelemetry ?? null;
  const liveTick = state.liveTicks[state.symbol];
  const lastBar = state.history?.bars?.at(-1);
  const spot = liveTick?.price ?? state.history?.meta.regularMarketPrice ?? lastBar?.splitAdjClose ?? null;

  let evtVar99Daily: number | null = null;
  let evtEs99Daily: number | null = null;
  if (ctx) {
    try {
      const cond = getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter);
      if (cond.values.length >= 30) {
        const cmp = computeVaRComparison(cond.values, 0.99, 0.95);
        evtVar99Daily = Number.isFinite(cmp.evtVaR) ? cmp.evtVaR : null;
        evtEs99Daily = Number.isFinite(cmp.evtES) ? cmp.evtES : null;
      }
    } catch {
      evtVar99Daily = null;
      evtEs99Daily = null;
    }
  }

  return {
    capturedAt: new Date().toISOString(),
    sourceWorkspace,
    spot,
    currency: state.history?.meta.currency ?? 'USD',
    interval: state.interval,
    range: state.range,
    benchmark: state.benchmark,
    regimeFilter: state.regimeFilter,
    seriesBasis: state.seriesBasis,
    regimeState: ctx?.latestRegime ?? null,
    regimeLabel: regimeToLabel(ctx?.latestRegime ?? null),
    rv21: lastFiniteVal(ctx?.rv21),
    garchVol: lastFiniteVal(ctx?.garchVol),
    harRvForecast: ctx?.harRvForecast ?? null,
    atmIv: optT?.atmIV ?? null,
    vrpVolPts: optT?.vrpVolPts ?? null,
    zeroGammaFlip: optT?.zeroGammaFlip ?? null,
    distToFlipPct: optT?.distToFlipPct ?? null,
    skew25Delta: optT?.skew25Delta ?? null,
    beta63: ctx?.latestBeta ?? null,
    rSquared63: ctx?.latestR2 ?? null,
    evtVar99Daily,
    evtEs99Daily,
    ...(headlineNote ? { headlineNote } : {}),
  };
}

export const DEFAULT_ALERT_RULES: AlertRule[] = [
  {
    id: 'default_regime_stress',
    name: 'Volatility Regime → Stress',
    enabled: true,
    scope: 'ACTIVE_WATCHLIST',
    type: 'REGIME_FLIP',
    params: { direction: 'TO_STRESS' },
    severity: 'CRITICAL',
    cooldownHours: 24,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'default_evt_var99',
    name: '99% EVT-GPD Tail Breach',
    enabled: true,
    scope: 'ACTIVE_WATCHLIST',
    type: 'VAR_BREACH',
    params: { confidence: 0.99, estimator: 'EVT_GPD', escalateOnEsBreach: true },
    severity: 'CRITICAL',
    cooldownHours: 24,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'default_vrp_extreme',
    name: 'VRP Rich / Inverted Extreme (+8v / -3v)',
    enabled: true,
    scope: 'ACTIVE_WATCHLIST',
    type: 'VRP_EXTREME',
    params: { direction: 'EITHER', upperVolPts: 8.0, lowerVolPts: -3.0 },
    severity: 'WARNING',
    cooldownHours: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'default_zero_gamma_cross',
    name: 'Zero-Gamma Flip Crossing',
    enabled: true,
    scope: 'ACTIVE_WATCHLIST',
    type: 'ZERO_GAMMA_CROSS',
    params: { direction: 'EITHER' },
    severity: 'CRITICAL',
    cooldownHours: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const DEFAULT_ALERT_CONFIG: AlertConfig = {
  autoScanMinutes: 15,
  includeOptions: true,
  muted: false,
  browserNotifications: false,
};

function loadAlertRules(): AlertRule[] {
  if (typeof window === 'undefined') return DEFAULT_ALERT_RULES;
  try {
    const raw = window.localStorage.getItem(ALERT_RULES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((r): r is AlertRule => {
          if (!r || typeof r !== 'object') return false;
          const rec = r as Record<string, unknown>;
          return typeof rec.id === 'string' && typeof rec.name === 'string' && typeof rec.type === 'string';
        });
      }
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_ALERT_RULES;
}

function saveAlertRules(rules: AlertRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore
  }
}

function loadAlertFeed(): TriggeredAlert[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ALERT_FEED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((a): a is TriggeredAlert => Boolean(a && typeof a === 'object' && typeof (a as Record<string, unknown>).id === 'string'))
          .slice(0, 200);
      }
    }
  } catch {
    // Ignore
  }
  return [];
}

function saveAlertFeed(feed: TriggeredAlert[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_FEED_KEY, JSON.stringify(feed.slice(0, 200)));
  } catch {
    // Ignore
  }
}

function loadAlertConfig(): AlertConfig {
  if (typeof window === 'undefined') return DEFAULT_ALERT_CONFIG;
  try {
    const raw = window.localStorage.getItem(ALERT_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AlertConfig>;
      return {
        autoScanMinutes: ([0, 5, 15, 30].includes(Number(parsed.autoScanMinutes))
          ? Number(parsed.autoScanMinutes)
          : 15) as AlertConfig['autoScanMinutes'],
        includeOptions: typeof parsed.includeOptions === 'boolean' ? parsed.includeOptions : true,
        muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
        browserNotifications: typeof parsed.browserNotifications === 'boolean' ? parsed.browserNotifications : false,
      };
    }
  } catch {
    // Ignore
  }
  return DEFAULT_ALERT_CONFIG;
}

function saveAlertConfig(cfg: AlertConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
}

export interface WatchlistGroup {
  id: string;
  name: string;
  symbols: string[];
}

export interface WatchlistSort {
  key: 'MANUAL' | 'SYMBOL' | 'CHG' | 'VOL';
  dir: 'ASC' | 'DESC';
}

const RECENT_COMMANDS_KEY = 'mq_recent_commands_v1';
const WATCHLIST_GROUPS_KEY = 'mq_watchlist_groups_v1';
const WATCHLIST_ACTIVE_KEY = 'mq_watchlist_active_v1';
const WATCHLIST_OPEN_KEY = 'mq_watchlist_open_v1';

export const DEFAULT_WATCHLIST_GROUPS: WatchlistGroup[] = [
  {
    id: 'core_us',
    name: 'CORE US',
    symbols: ['AAPL', 'NVDA', 'MSFT', 'AMZN', 'GOOGL', 'META', 'SPY', 'QQQ'],
  },
  {
    id: 'india',
    name: 'INDIA',
    symbols: ['^NSEI', 'RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'],
  },
  {
    id: 'macro',
    name: 'MACRO',
    symbols: ['^GSPC', '^VIX', '^TNX', 'TLT', 'GLD', 'DX-Y.NYB', 'USDINR=X'],
  },
];

function loadRecentCommands(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_COMMANDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 12);
    }
  } catch {
    // Ignore storage error
  }
  return [];
}

function saveRecentCommands(list: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_COMMANDS_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // Ignore
  }
}

const NAV_HISTORY_KEY = 'mq_nav_history_v1';

function loadNavHistory(fallback: NavHistoryEntry): { history: NavHistoryEntry[]; cursor: number } {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(NAV_HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter((h): h is NavHistoryEntry => {
            if (!h || typeof h !== 'object') return false;
            const r = h as Record<string, unknown>;
            return typeof r.symbol === 'string' && typeof r.workspace === 'string' && typeof r.range === 'string' && typeof r.ts === 'number';
          }).slice(-30);
          if (valid.length > 0) {
            return { history: valid, cursor: valid.length - 1 };
          }
        }
      }
    } catch {
      // Ignore storage error
    }
  }
  return { history: [fallback], cursor: 0 };
}

function saveNavHistory(history: NavHistoryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NAV_HISTORY_KEY, JSON.stringify(history.slice(-30)));
  } catch {
    // Ignore
  }
}

function loadWatchlistGroups(): WatchlistGroup[] {
  if (typeof window === 'undefined') return DEFAULT_WATCHLIST_GROUPS;
  try {
    const raw = window.localStorage.getItem(WATCHLIST_GROUPS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter((g): g is WatchlistGroup => {
          if (!g || typeof g !== 'object') return false;
          const rec = g as Record<string, unknown>;
          return typeof rec.id === 'string' && typeof rec.name === 'string' && Array.isArray(rec.symbols);
        });
        if (valid.length > 0) {
          return valid.map((g) => ({
            id: g.id,
            name: g.name.slice(0, 16),
            symbols: Array.from(new Set(g.symbols.filter((s): s is string => typeof s === 'string').map((s) => s.trim().toUpperCase()).filter(Boolean))).slice(0, 30),
          }));
        }
      }
    }
  } catch {
    // Ignore
  }
  return DEFAULT_WATCHLIST_GROUPS;
}

function saveWatchlistGroups(groups: WatchlistGroup[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WATCHLIST_GROUPS_KEY, JSON.stringify(groups));
  } catch {
    // Ignore
  }
}

function loadInitialWatchlistOpen(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 1280) return false;
  try {
    const stored = window.localStorage.getItem(WATCHLIST_OPEN_KEY);
    if (stored === 'false' || stored === '0') return false;
    if (stored === 'true' || stored === '1') return true;
  } catch {
    // Ignore
  }
  return true;
}

const DEFAULT_XASSET_PEERS = ['^GSPC', 'QQQ', '^VIX', '^TNX', 'DX-Y.NYB'];
const PORTFOLIO_STORAGE_KEY = 'mq_stress_book_v1';

export type PortfolioPresetId =
  | 'tech_growth_hedge'
  | 'cross_asset_60_40'
  | 'short_vol_income'
  | 'dispersion_pair';

export const PORTFOLIO_PRESETS: { id: PortfolioPresetId; label: string; desc: string }[] = [
  { id: 'tech_growth_hedge', label: 'Tech Growth + Put Hedge', desc: 'Long AAPL + QQQ 25D Put Spread / Short Call' },
  { id: 'cross_asset_60_40', label: 'Cross-Asset 60/40 Macro', desc: 'Long SPY, TLT, GLD, ^NSEI' },
  { id: 'short_vol_income', label: 'Short Vol Income Book', desc: 'Long SPY + Short Strangle + Crash Put Wing' },
  { id: 'dispersion_pair', label: 'Delta-Neutral Dispersion', desc: 'Long NVDA + Short SPY Hedge + NVDA Call' },
];

function futureExpiryIso(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86400000);
  return d.toISOString().slice(0, 10);
}

function roundStrike(price: number): number {
  if (price >= 200) return Math.round(price / 5) * 5;
  if (price >= 50) return Math.round(price);
  return Math.round(price * 2) / 2;
}

function makePosId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function buildPortfolioPreset(
  presetId: PortfolioPresetId,
  spots: Record<string, number> = {},
  ivs: Record<string, number> = {},
  divYields: Record<string, number> = {},
  rf = 0.043,
): PortfolioPosition[] {
  const s = (sym: string, fallback: number) => (spots[sym] && spots[sym] > 0 ? spots[sym] : fallback);
  const iv = (sym: string, fallback: number) => (ivs[sym] && ivs[sym] > 0.03 ? ivs[sym] : fallback);
  const q = (sym: string) => (divYields[sym] && divYields[sym] >= 0 ? divYields[sym] : 0.005);

  const exp45 = futureExpiryIso(45);
  const T45 = 45 / 365;

  const optPos = (
    sym: string,
    optionType: 'CALL' | 'PUT',
    side: 'LONG' | 'SHORT',
    moneyness: number,
    contracts: number,
    fallbackSpot: number,
    fallbackIv: number,
    ivSkewAdj = 0,
  ): PortfolioPosition => {
    const spot = s(sym, fallbackSpot);
    const strike = roundStrike(spot * moneyness);
    const sigma = Math.max(0.08, Math.min(2.0, iv(sym, fallbackIv) + ivSkewAdj));
    const prem = Math.max(0.05, blackScholesGreeks(optionType === 'CALL' ? 'call' : 'put', spot, strike, T45, rf, sigma, q(sym)).price);
    return {
      id: makePosId(sym.toLowerCase()),
      kind: 'OPTION',
      symbol: sym,
      optionType,
      side,
      strike,
      expiryDate: exp45,
      contracts,
      multiplier: 100,
      entryPrice: Number(prem.toFixed(2)),
      currentPrice: Number(prem.toFixed(2)),
      impliedVol: Number(sigma.toFixed(4)),
      dividendYield: q(sym),
    };
  };

  if (presetId === 'cross_asset_60_40') {
    const spy = s('SPY', 590);
    const tlt = s('TLT', 92);
    const gld = s('GLD', 245);
    const nsei = s('^NSEI', 24000);
    return [
      { id: makePosId('spy'), kind: 'EQUITY', symbol: 'SPY', side: 'LONG', quantity: 100, entryPrice: spy, currentPrice: spy },
      { id: makePosId('tlt'), kind: 'EQUITY', symbol: 'TLT', side: 'LONG', quantity: 300, entryPrice: tlt, currentPrice: tlt },
      { id: makePosId('gld'), kind: 'EQUITY', symbol: 'GLD', side: 'LONG', quantity: 60, entryPrice: gld, currentPrice: gld },
      { id: makePosId('nsei'), kind: 'EQUITY', symbol: '^NSEI', side: 'LONG', quantity: 1, entryPrice: nsei, currentPrice: nsei },
    ];
  }

  if (presetId === 'short_vol_income') {
    const spy = s('SPY', 590);
    return [
      { id: makePosId('spy_eq'), kind: 'EQUITY', symbol: 'SPY', side: 'LONG', quantity: 100, entryPrice: spy, currentPrice: spy },
      optPos('SPY', 'PUT', 'SHORT', 0.94, 2, spy, 0.17, 0.03),
      optPos('SPY', 'CALL', 'SHORT', 1.05, 2, spy, 0.17, -0.01),
      optPos('SPY', 'PUT', 'LONG', 0.85, 2, spy, 0.17, 0.07),
    ];
  }

  if (presetId === 'dispersion_pair') {
    const nvda = s('NVDA', 135);
    const spy = s('SPY', 590);
    const nvdaShares = 400;
    const hedgeShares = Math.max(10, Math.round((nvda * nvdaShares * 1.65) / spy));
    return [
      { id: makePosId('nvda_eq'), kind: 'EQUITY', symbol: 'NVDA', side: 'LONG', quantity: nvdaShares, entryPrice: nvda, currentPrice: nvda },
      { id: makePosId('spy_hdg'), kind: 'EQUITY', symbol: 'SPY', side: 'SHORT', quantity: hedgeShares, entryPrice: spy, currentPrice: spy },
      optPos('NVDA', 'CALL', 'LONG', 1.0, 2, nvda, 0.45, 0),
    ];
  }

  // Default: tech_growth_hedge
  const aapl = s('AAPL', 235);
  const qqq = s('QQQ', 515);
  return [
    { id: makePosId('aapl_eq'), kind: 'EQUITY', symbol: 'AAPL', side: 'LONG', quantity: 250, entryPrice: aapl, currentPrice: aapl },
    optPos('QQQ', 'PUT', 'LONG', 0.95, 2, qqq, 0.21, 0.025),
    optPos('QQQ', 'PUT', 'SHORT', 0.88, 2, qqq, 0.21, 0.055),
    optPos('AAPL', 'CALL', 'SHORT', 1.08, 2, aapl, 0.26, -0.01),
  ];
}

function savePortfolio(positions: PortfolioPosition[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PORTFOLIO_STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Ignore storage quota errors
  }
}

function loadInitialPortfolio(): { positions: PortfolioPosition[]; presetId: string | null } {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(PORTFOLIO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter((item): item is PortfolioPosition => {
            if (!item || typeof item !== 'object') return false;
            const p = item as Record<string, unknown>;
            return typeof p.id === 'string' && typeof p.symbol === 'string' && (p.kind === 'EQUITY' || p.kind === 'OPTION');
          });
          if (valid.length > 0) return { positions: valid, presetId: null };
        }
      }
    } catch {
      // Fallback to default preset
    }
  }
  return { positions: buildPortfolioPreset('tech_growth_hedge'), presetId: 'tech_growth_hedge' };
}

function readStored<T extends string>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const val = window.localStorage.getItem(key);
    return (val as T) || fallback;
  } catch {
    return fallback;
  }
}

function buildOptionsTelemetry(
  options: OptionsResponse | null,
  latestRv21: number | null,
): DerivedQuantContext['optionsTelemetry'] {
  if (!options || !options.hasOptions || options.spot <= 0 || !options.selectedExpiration) {
    return null;
  }
  const T = timeToExpiryYears(options.selectedExpiration);
  const gex = computeGEXAndSkew(options.calls, options.puts, options.spot, T, options.riskFreeRate, options.dividendYield);
  let rnd: RNDResult | null = null;
  try {
    rnd = computeBreedenLitzenbergerRND(options.calls, options.puts, options.spot, T, options.riskFreeRate, options.dividendYield);
  } catch {
    rnd = null;
  }
  const levels = computeOptionsLevels(options.calls, options.puts, options.spot, T, options.riskFreeRate, options.dividendYield);
  const atmIV = gex.atmIV;
  const vrpVolPts = atmIV > 0 && latestRv21 !== null && latestRv21 > 0 ? (atmIV - latestRv21) * 100 : null;
  const distToFlipPct =
    gex.zeroGammaFlip !== null && gex.zeroGammaFlip > 0
      ? (options.spot - gex.zeroGammaFlip) / gex.zeroGammaFlip
      : null;

  return {
    atmIV,
    latestRv21,
    vrpVolPts,
    zeroGammaFlip: gex.zeroGammaFlip,
    callWall: gex.callWall,
    putWall: gex.putWall,
    maxPain: levels.maxPain,
    expectedMove: levels.expectedMove,
    expectedMovePct: levels.expectedMovePct,
    expectedMoveUpper: levels.expectedMoveUpper,
    expectedMoveLower: levels.expectedMoveLower,
    straddlePrice: levels.straddlePrice,
    distToFlipPct,
    skew25Delta: gex.skew25Delta,
    spot: options.spot,
    T,
    gex,
    rnd,
  };
}

function computeQuantContext(
  history: HistoryResponse | null,
  benchmarkHistory: HistoryResponse | null,
  options: OptionsResponse | null,
  fundamentals: FundamentalsResponse | null,
  priceMode: PriceMode,
  benchmarkSymbol: string,
  regimeCount: number = DEFAULT_REGIME_COUNT,
): DerivedQuantContext | null {
  if (!history || history.bars.length < 10) return null;
  return measureQuant('quantContext (RV/GARCH/HAR/Regimes/OLS)', () => {
  const kStates = clampRegimeCount(regimeCount);
  const interval = history.meta.interval;
  const periodsPerYear = periodsPerYearForInterval(interval);

  const bars = history.bars;
  const dates = bars.map((b) => b.time);
  const closes = selectPriceSeries(bars, priceMode);
  const rawReturns = computeLogReturns(closes);
  const returnDates = dates.slice(1);

  const c2c21 = closeToCloseVol(closes, 21, periodsPerYear);
  const yz21 = yangZhangVol(bars, 21, periodsPerYear);
  const rv21 = yz21.map((v, i) => (v !== null && Number.isFinite(v) && v > 0 ? v : c2c21[i]));

  const ewma = computeEWMA(rawReturns, 0.94, false, periodsPerYear);
  const garch = fitGarch11(rawReturns, periodsPerYear);
  const garchCondVar = garch.series.map((v) => (v !== null ? (v * v) / periodsPerYear : null));
  const har = fitHarRV(bars, periodsPerYear);

  const regimeRes = classifyVolatilityRegimes(rv21, kStates);
  const barRegimes = regimeRes.regimes;
  const returnRegimes = barRegimes.slice(1);
  const regimeValidTotal = regimeRes.counts.reduce((sum, c) => sum + c, 0);
  const markovMatrix = computeMarkovTransitions(barRegimes, kStates);

  let latestRegime: number | null = null;
  for (let i = barRegimes.length - 1; i >= 0; i--) {
    if (barRegimes[i] !== null) {
      latestRegime = barRegimes[i];
      break;
    }
  }

  let latestRv21: number | null = null;
  for (let i = rv21.length - 1; i >= 0; i--) {
    if (rv21[i] !== null && Number.isFinite(rv21[i]!)) {
      latestRv21 = rv21[i];
      break;
    }
  }

  // Rolling 63d OLS vs benchmark aligned by date string
  const rollingAlpha: (number | null)[] = new Array(returnDates.length).fill(null);
  const rollingBeta: (number | null)[] = new Array(returnDates.length).fill(null);
  const rollingR2: (number | null)[] = new Array(returnDates.length).fill(null);
  const residualReturns: (number | null)[] = new Array(returnDates.length).fill(null);
  let hasBenchmark = false;

  if (benchmarkHistory && benchmarkHistory.bars.length > 20 && benchmarkHistory.meta.symbol !== history.meta.symbol) {
    const bmMap = new Map<string, number>();
    for (const b of benchmarkHistory.bars) {
      bmMap.set(b.time.slice(0, 10), b.adjClose > 0 ? b.adjClose : b.splitAdjClose);
    }
    const alignedBenchCloses: (number | null)[] = [];
    let lastKnown: number | null = null;
    for (const d of dates) {
      const hit = bmMap.get(d.slice(0, 10));
      if (hit !== undefined && hit > 0) {
        lastKnown = hit;
      }
      alignedBenchCloses.push(lastKnown);
    }
    const benchReturns: number[] = [];
    let validPairs = 0;
    for (let i = 1; i < alignedBenchCloses.length; i++) {
      const p0 = alignedBenchCloses[i - 1];
      const p1 = alignedBenchCloses[i];
      if (p0 !== null && p1 !== null && p0 > 0 && p1 > 0) {
        benchReturns.push(Math.log(p1 / p0));
        validPairs += 1;
      } else {
        benchReturns.push(0);
      }
    }
    if (validPairs >= 65) {
      hasBenchmark = true;
      const roll = computeRollingBetaAlpha(rawReturns, benchReturns, 63);
      for (let i = 0; i < returnDates.length; i++) {
        const aAnn = roll.alphaAnnualized[i];
        const a = aAnn !== null ? aAnn / periodsPerYear : null;
        const b = roll.beta[i];
        const r2 = roll.rSquared[i];
        rollingAlpha[i] = a;
        rollingBeta[i] = b;
        rollingR2[i] = r2;
        if (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) {
          residualReturns[i] = rawReturns[i] - a - b * benchReturns[i];
        }
      }
    }
  }

  let latestBeta: number | null = null;
  let latestR2: number | null = null;
  for (let i = returnDates.length - 1; i >= 0; i--) {
    if (latestBeta === null && rollingBeta[i] !== null) latestBeta = rollingBeta[i];
    if (latestR2 === null && rollingR2[i] !== null) latestR2 = rollingR2[i];
    if (latestBeta !== null && latestR2 !== null) break;
  }

  const optionsTelemetry = buildOptionsTelemetry(options, latestRv21);
  const earningsDates = (fundamentals?.earningsHistory ?? []).map((e) => e.announcementDate);
  const dividendDates = (history.dividends ?? []).map((d) => d.date);
  const earningsCalibration = computeEarningsMoveCalibration(history, fundamentals, optionsTelemetry);

  const cacheKey = `${history.meta.symbol}:${history.meta.interval}:${history.meta.range}:${benchmarkSymbol}:${priceMode}:k${kStates}`;

  return {
    cacheKey,
    dates,
    closes,
    rawReturns,
    returnDates,
    rv21,
    c2c21,
    ewmaVol: ewma.series,
    garchVol: garch.series,
    garchCondVar,
    garchParams: {
      omega: garch.omega,
      alpha: garch.alpha,
      beta: garch.beta,
      persistence: garch.persistence,
      longRunVol: garch.unconditionalVol,
    },
    harRvForecast: har.forecastNextDay,
    harRvFitted: har.fittedVol,
    interval,
    periodsPerYear,
    regimeCount: kStates,
    barRegimes,
    returnRegimes,
    regimeCounts: regimeRes.counts,
    regimeValidTotal,
    regimeMeans: regimeRes.means,
    regimeThresholds: regimeRes.thresholds,
    latestRegime,
    markovMatrix,
    hasBenchmark,
    benchmarkSymbol,
    rollingAlpha,
    rollingBeta,
    rollingR2,
    residualReturns,
    latestBeta,
    latestR2,
    optionsTelemetry,
    earningsDates,
    dividendDates,
    earningsCalibration,
  };
  });
}

/**
 * Helper to return the active return vector (RAW or FACTOR-NEUTRAL RESIDUAL)
 * filtered by the global regime filter, preserving alignment masks.
 */
export function getConditionedReturns(
  ctx: DerivedQuantContext,
  seriesBasis: SeriesBasis,
  regimeFilter: RegimeFilter,
): {
  values: number[];
  dates: string[];
  indices: number[];
  usingFallbackBasis: boolean;
  totalBeforeRegime: number;
} {
  const useResidual = seriesBasis === 'RESIDUAL' && ctx.hasBenchmark;
  const usingFallbackBasis = seriesBasis === 'RESIDUAL' && !ctx.hasBenchmark;

  const values: number[] = [];
  const dates: string[] = [];
  const indices: number[] = [];
  let totalBeforeRegime = 0;

  for (let i = 0; i < ctx.rawReturns.length; i++) {
    const val = useResidual ? ctx.residualReturns[i] : ctx.rawReturns[i];
    if (val === null || !Number.isFinite(val)) continue;
    totalBeforeRegime += 1;
    if (regimeFilter !== 'ALL' && ctx.returnRegimes[i] !== regimeFilter) continue;
    values.push(val);
    dates.push(ctx.returnDates[i]);
    indices.push(i);
  }

  return { values, dates, indices, usingFallbackBasis, totalBeforeRegime };
}

export function createQuantStore() {
  const initialSymbol = readStored('mq_symbol', 'AAPL');
  const initialWorkspace = readStored<WorkspaceId>('mq_workspace', 'TAPE');
  const initialRange = readStored<Range>('mq_range', '2y');
  const initialBenchmark = defaultBenchmarkFor(initialSymbol);
  const initialPortfolio = loadInitialPortfolio();
  const initialGroups = loadWatchlistGroups();
  const storedActiveGroup = readStored(WATCHLIST_ACTIVE_KEY, initialGroups[0]?.id ?? 'core_us');
  const initialActiveGroupId = initialGroups.some((g) => g.id === storedActiveGroup)
    ? storedActiveGroup
    : (initialGroups[0]?.id ?? 'core_us');
  const defaultCrisis = CANONICAL_CRISES.find((c) => c.id === 'covid_2020') ?? CANONICAL_CRISES[0];

  return createStore<QuantStoreState>((set, get) => ({
    symbol: initialSymbol,
    workspace: initialWorkspace,
    range: initialRange,
    interval: readStored<Interval>('mq_interval', '1d'),
    priceMode: 'splitAdj',
    theme: readStored<ThemeMode>('mq_theme', 'dark'),
    benchmark: initialBenchmark,
    peers: DEFAULT_XASSET_PEERS,
    factorPeers: defaultFactorPeersFor(initialSymbol),
    selectedExp: '',

    history: null,
    historyLoading: true,
    historyError: null,

    benchmarkHistory: null,

    options: null,
    optionsLoading: false,

    fundamentals: null,
    fundamentalsLoading: false,

    multi: null,
    multiLoading: false,

    factors: null,
    factorsLoading: false,

    portfolioPositions: initialPortfolio.positions,
    activePresetId: initialPortfolio.presetId,
    presetNeedsLiveAnchor: initialPortfolio.presetId !== null,
    stressData: null,
    stressLoading: false,
    stressError: null,
    activeCrisisId: defaultCrisis.id,
    customCrisisWindow: { start: defaultCrisis.start, end: defaultCrisis.end },

    liveStreamEnabled: false,
    liveStreamStatus: 'off',
    liveTicks: {},
    liveTickFlash: 'flat',
    liveTickCount: 0,
    lastTickAt: null,

    regimeCount: clampRegimeCount(Number(readStored('mq_regime_count', String(DEFAULT_REGIME_COUNT)))),
    regimeFilter: 'ALL',
    seriesBasis: 'RAW',
    showOptionsLevelsOnTape: true,
    zoomWindow: { startIdx: 0, endIdx: 0 },

    quantContext: null,
    reloadNonce: 0,
    toast: null,

    isCommandPaletteOpen: false,
    isShortcutHelpOpen: false,
    isDiagnosticsOpen: false,
    recentCommands: loadRecentCommands(),
    ...(() => {
      const loaded = loadNavHistory({
        symbol: initialSymbol,
        workspace: initialWorkspace,
        range: initialRange,
        ts: Date.now(),
      });
      return { navHistory: loaded.history, navHistoryCursor: loaded.cursor };
    })(),

    isWatchlistOpen: loadInitialWatchlistOpen(),
    watchlistGroups: initialGroups,
    activeWatchlistGroupId: initialActiveGroupId,
    watchlistSort: { key: 'MANUAL', dir: 'ASC' },

    alertRules: loadAlertRules(),
    alertFeed: loadAlertFeed(),
    signalSnapshots: {},
    alertConfig: loadAlertConfig(),
    alertScannerStatus: {
      isScanning: false,
      lastScanAt: null,
      lastError: null,
      lastStats: null,
    },
    criticalAlertToast: null,

    hedgeDraftStructure: null,
    hedgeConfig: { ...DEFAULT_HEDGE_CONFIG },

    pairsLeg2: defaultPairsLeg2For(initialSymbol),
    pairsBasis: 'log',
    pairsEngine: 'kalman',
    pairsKalmanDelta: 1e-4,
    pairsEntryZ: 1.8,
    pairsExitZ: 0.25,
    pairsStopZ: 3.8,
    pairsCostBps: 5,
    pairsLeg2History: null,
    pairsLeg2Loading: false,
    pairsLeg2Error: null,

    allocBasket: (() => {
      if (typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem('mq_alloc_basket_v1');
          if (raw) {
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
              const cleaned = Array.from(
                new Set(
                  parsed
                    .filter((x): x is string => typeof x === 'string')
                    .map((s) => s.trim().toUpperCase())
                    .filter(Boolean),
                ),
              ).slice(0, 15);
              if (cleaned.length >= 3) return cleaned;
            }
          }
        } catch {
          // Ignore storage error
        }
      }
      return [...DEFAULT_ALLOC_BASKET];
    })(),
    allocConfig: { ...DEFAULT_ALLOC_CONFIG },
    allocData: null,
    allocLoading: false,
    allocError: null,

    creditConfig: { ...DEFAULT_CREDIT_CONFIG },
    creditData: null,
    creditLoading: false,
    creditError: null,

    savedScripts: (() => {
      if (typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem('mq_saved_scripts_v1');
          if (raw) {
            const parsed = JSON.parse(raw) as SavedScript[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              const valid = parsed.filter(
                (s) => s && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.formula === 'string',
              );
              if (valid.length > 0) return valid;
            }
          }
        } catch {
          // Ignore storage error
        }
      }
      return STARTER_SCRIPTS.map((s) => ({ ...s }));
    })(),
    activeScriptId: STARTER_SCRIPTS[0].id,
    scriptConfig: { ...DEFAULT_SCRIPT_BACKTEST_CONFIG },
    scriptAlertDraft: null,

    scanUniverse: 'SP500_SECTORS',
    scanCustomSymbols: ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META'],
    scanRows: [],
    scanAutoRunNonce: 0,

    blotterTrades: loadBlotterTrades(),
    pinnedCopilotMemo: loadPinnedCopilotMemo(),
    isCopilotOpen: false,
    copilotWidth: 360,
    copilotAutoMemoNonce: 0,
    logTradeDraft: null,

    setSymbol: (rawSym) => {
      const clean = rawSym.trim().toUpperCase();
      if (!clean) return;
      const cur = get();
      const nextBench = defaultBenchmarkFor(clean);
      const nextFactorPeers = defaultFactorPeersFor(clean);
      const nextLeg2 = defaultPairsLeg2For(clean);
      const hist = pushNavHistory(cur.navHistory, cur.navHistoryCursor, {
        symbol: clean,
        workspace: cur.workspace,
        range: cur.range,
        ts: Date.now(),
      });
      saveNavHistory(hist.history);
      set({
        symbol: clean,
        benchmark: nextBench,
        factorPeers: nextFactorPeers,
        pairsLeg2: nextLeg2,
        pairsLeg2History: null,
        pairsLeg2Error: null,
        selectedExp: '',
        options: null,
        factors: null,
        benchmarkHistory: null,
        regimeFilter: 'ALL',
        quantContext: null,
        navHistory: hist.history,
        navHistoryCursor: hist.cursor,
      });
    },

    setWorkspace: (workspace) => {
      const cur = get();
      const hist = pushNavHistory(cur.navHistory, cur.navHistoryCursor, {
        symbol: cur.symbol,
        workspace,
        range: cur.range,
        ts: Date.now(),
      });
      saveNavHistory(hist.history);
      set({ workspace, navHistory: hist.history, navHistoryCursor: hist.cursor });
    },
    setRange: (range) => {
      const cur = get();
      const hist = pushNavHistory(cur.navHistory, cur.navHistoryCursor, {
        symbol: cur.symbol,
        workspace: cur.workspace,
        range,
        ts: Date.now(),
      });
      saveNavHistory(hist.history);
      set({ range, navHistory: hist.history, navHistoryCursor: hist.cursor });
    },
    setInterval: (interval) => set({ interval }),
    setPriceMode: (priceMode) => {
      const s = get();
      set({
        priceMode,
        quantContext: computeQuantContext(
          s.history,
          s.benchmarkHistory,
          s.options,
          s.fundamentals,
          priceMode,
          s.benchmark,
          s.regimeCount,
        ),
      });
    },
    setTheme: (theme) => set({ theme }),
    toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
    setBenchmark: (benchmark) => {
      const s = get();
      set({
        benchmark,
        quantContext: computeQuantContext(
          s.history,
          s.benchmarkHistory,
          s.options,
          s.fundamentals,
          s.priceMode,
          benchmark,
          s.regimeCount,
        ),
      });
    },
    setPeers: (peers) => set({ peers }),
    setFactorPeers: (factorPeers) => set({ factorPeers }),
    setSelectedExp: (selectedExp) => set({ selectedExp }),

    setHistoryState: (history, historyLoading, historyError = null) => {
      const s = get();
      const zoomWindow = history && history.bars.length > 0
        ? { startIdx: 0, endIdx: history.bars.length - 1 }
        : s.zoomWindow;
      const quantContext = history
        ? computeQuantContext(
            history,
            s.benchmarkHistory,
            s.options,
            s.fundamentals,
            s.priceMode,
            s.benchmark,
            s.regimeCount,
          )
        : null;
      set({ history, historyLoading, historyError, zoomWindow, quantContext });
    },

    setBenchmarkHistory: (benchmarkHistory) => {
      const s = get();
      set({
        benchmarkHistory,
        quantContext: computeQuantContext(
          s.history,
          benchmarkHistory,
          s.options,
          s.fundamentals,
          s.priceMode,
          s.benchmark,
          s.regimeCount,
        ),
      });
    },

    setOptionsState: (options, optionsLoading) => {
      const s = get();
      // Only recompute full context when options actually changed
      const prevCtx = s.quantContext;
      let nextCtx = prevCtx;
      if (prevCtx && !optionsLoading) {
        let latestRv21: number | null = null;
        for (let i = prevCtx.rv21.length - 1; i >= 0; i--) {
          if (prevCtx.rv21[i] !== null) {
            latestRv21 = prevCtx.rv21[i];
            break;
          }
        }
        const optionsTelemetry = buildOptionsTelemetry(options, latestRv21);
        const earningsCalibration = computeEarningsMoveCalibration(s.history, s.fundamentals, optionsTelemetry);
        nextCtx = { ...prevCtx, optionsTelemetry, earningsCalibration };
      }
      set({ options, optionsLoading, quantContext: nextCtx });
    },

    setFundamentalsState: (fundamentals, fundamentalsLoading) => {
      const s = get();
      const prevCtx = s.quantContext;
      let nextCtx = prevCtx;
      if (prevCtx && !fundamentalsLoading) {
        const earningsDates = (fundamentals?.earningsHistory ?? []).map((e) => e.announcementDate);
        const earningsCalibration = computeEarningsMoveCalibration(s.history, fundamentals, prevCtx.optionsTelemetry);
        nextCtx = { ...prevCtx, earningsDates, earningsCalibration };
      }
      set({ fundamentals, fundamentalsLoading, quantContext: nextCtx });
    },

    setMultiState: (multi, multiLoading) => set({ multi, multiLoading }),
    setFactorsState: (factors, factorsLoading) => set({ factors, factorsLoading }),

    addPortfolioPosition: (pos) => {
      const next = [...get().portfolioPositions, pos];
      savePortfolio(next);
      set({ portfolioPositions: next, activePresetId: null, presetNeedsLiveAnchor: false });
    },

    updatePortfolioPosition: (id, patch) => {
      const next = get().portfolioPositions.map((p) =>
        p.id === id ? ({ ...p, ...patch } as PortfolioPosition) : p,
      );
      savePortfolio(next);
      set({ portfolioPositions: next, activePresetId: null, presetNeedsLiveAnchor: false });
    },

    removePortfolioPosition: (id) => {
      const next = get().portfolioPositions.filter((p) => p.id !== id);
      savePortfolio(next);
      set({ portfolioPositions: next, activePresetId: null, presetNeedsLiveAnchor: false });
    },

    clearPortfolio: () => {
      savePortfolio([]);
      set({ portfolioPositions: [], activePresetId: null, presetNeedsLiveAnchor: false });
    },

    loadPortfolioPreset: (presetId, spots, ivs, divYields, riskFreeRate) => {
      const curData = get().stressData;
      const effSpots = spots ?? curData?.spots ?? {};
      const hasLiveSpots = Object.keys(effSpots).length > 0;
      const next = buildPortfolioPreset(
        presetId,
        effSpots,
        ivs ?? curData?.atmIVs ?? {},
        divYields ?? curData?.dividendYields ?? {},
        riskFreeRate ?? curData?.riskFreeRate ?? 0.043,
      );
      savePortfolio(next);
      set({ portfolioPositions: next, activePresetId: presetId, presetNeedsLiveAnchor: !hasLiveSpots });
    },

    importStrategyToBook: (symbol, legs, expiryDate, spot, dividendYield, includeUnderlyingShares = 0) => {
      const cleanSym = symbol.trim().toUpperCase();
      if (!cleanSym) return 0;
      const safeExp = /^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ? expiryDate : futureExpiryIso(45);
      const T = Math.max(1 / 365, (Date.parse(`${safeExp}T00:00:00Z`) - Date.now()) / (365 * 86400000));
      const rf = get().stressData?.riskFreeRate ?? get().options?.riskFreeRate ?? 0.043;
      const added: PortfolioPosition[] = [];

      if (includeUnderlyingShares > 0 && spot > 0) {
        added.push({
          id: makePosId(cleanSym.toLowerCase()),
          kind: 'EQUITY',
          symbol: cleanSym,
          side: 'LONG',
          quantity: Math.round(includeUnderlyingShares),
          entryPrice: Number(spot.toFixed(2)),
          currentPrice: Number(spot.toFixed(2)),
        });
      }

      for (const leg of legs) {
        const sigma = leg.iv > 0.01 ? leg.iv : 0.25;
        const legExp = /^\d{4}-\d{2}-\d{2}$/.test(leg.expiration) ? leg.expiration : safeExp;
        const legT = Math.max(1 / 365, (Date.parse(`${legExp}T00:00:00Z`) - Date.now()) / (365 * 86400000));
        const prem =
          leg.entryPrice > 0
            ? leg.entryPrice
            : Math.max(0.05, blackScholesGreeks(leg.type, spot, leg.strike, legT, rf, sigma, dividendYield).price);
        added.push({
          id: makePosId(`${cleanSym.toLowerCase()}_${leg.type}`),
          kind: 'OPTION',
          symbol: cleanSym,
          optionType: leg.type === 'call' ? 'CALL' : 'PUT',
          side: leg.side === 'long' ? 'LONG' : 'SHORT',
          strike: leg.strike,
          expiryDate: legExp,
          contracts: Math.max(1, Math.round(leg.quantity)),
          multiplier: 100,
          entryPrice: Number(prem.toFixed(2)),
          currentPrice: Number(prem.toFixed(2)),
          impliedVol: Number(sigma.toFixed(4)),
          dividendYield: Math.max(0, dividendYield),
        });
      }

      if (added.length > 0) {
        const next = [...get().portfolioPositions, ...added];
        savePortfolio(next);
        set({ portfolioPositions: next, activePresetId: null, presetNeedsLiveAnchor: false });
      }
      return added.length;
    },

    addActiveTickerToBook: (symbol, price, quantity = 100) => {
      const cleanSym = symbol.trim().toUpperCase();
      if (!cleanSym || !Number.isFinite(price) || price <= 0) return;
      const pos: PortfolioPosition = {
        id: makePosId(cleanSym.toLowerCase()),
        kind: 'EQUITY',
        symbol: cleanSym,
        side: 'LONG',
        quantity: Math.max(1, Math.round(quantity)),
        entryPrice: Number(price.toFixed(2)),
        currentPrice: Number(price.toFixed(2)),
      };
      const next = [...get().portfolioPositions, pos];
      savePortfolio(next);
      set({ portfolioPositions: next, activePresetId: null, presetNeedsLiveAnchor: false });
    },

    setStressState: (stressData, stressLoading, stressError = null) => {
      if (stressData && !stressLoading) {
        const { presetNeedsLiveAnchor, activePresetId, portfolioPositions } = get();
        // Auto-reanchor untouched preset strikes/premiums once live market spots arrive
        if (presetNeedsLiveAnchor && activePresetId) {
          const reanchored = buildPortfolioPreset(
            activePresetId as PortfolioPresetId,
            stressData.spots,
            stressData.atmIVs,
            stressData.dividendYields,
            stressData.riskFreeRate,
          );
          savePortfolio(reanchored);
          set({
            stressData,
            stressLoading,
            stressError,
            portfolioPositions: reanchored,
            presetNeedsLiveAnchor: false,
          });
          return;
        }
        // Refresh live marks without overwriting user entry prices
        const updatedPositions = portfolioPositions.map((p) => {
          if (p.kind === 'EQUITY') {
            const spot = stressData.spots[p.symbol];
            return spot && spot > 0 ? { ...p, currentPrice: Number(spot.toFixed(2)) } : p;
          }
          const spot = stressData.spots[p.symbol];
          const div = stressData.dividendYields[p.symbol] ?? p.dividendYield;
          if (spot && spot > 0) {
            const T = Math.max(1 / 3650, (Date.parse(`${p.expiryDate}T00:00:00Z`) - Date.now()) / (365 * 86400000));
            const mark = blackScholesGreeks(
              p.optionType === 'CALL' ? 'call' : 'put',
              spot,
              p.strike,
              T,
              stressData.riskFreeRate,
              p.impliedVol,
              div,
            ).price;
            return { ...p, currentPrice: Number(Math.max(0.01, mark).toFixed(2)), dividendYield: div };
          }
          return p;
        });
        savePortfolio(updatedPositions);
        set({ stressData, stressLoading, stressError, portfolioPositions: updatedPositions });
        return;
      }
      set({ stressData, stressLoading, stressError });
    },

    setCrisisSelection: (activeCrisisId, customWindow) => {
      const preset = CANONICAL_CRISES.find((c) => c.id === activeCrisisId);
      if (customWindow) {
        set({ activeCrisisId, customCrisisWindow: customWindow });
      } else if (preset) {
        set({ activeCrisisId, customCrisisWindow: { start: preset.start, end: preset.end } });
      } else {
        set({ activeCrisisId });
      }
    },

    setLiveStreamEnabled: (liveStreamEnabled) =>
      set(
        liveStreamEnabled
          ? { liveStreamEnabled, liveStreamStatus: 'connecting' }
          : { liveStreamEnabled, liveStreamStatus: 'off', liveTickFlash: 'flat' },
      ),

    toggleLiveStream: () => {
      const next = !get().liveStreamEnabled;
      set(
        next
          ? { liveStreamEnabled: true, liveStreamStatus: 'connecting' }
          : { liveStreamEnabled: false, liveStreamStatus: 'off', liveTickFlash: 'flat' },
      );
    },

    setLiveStreamStatus: (liveStreamStatus) => set({ liveStreamStatus }),

    ingestLiveTick: (tick) => {
      if (!tick || !tick.symbol || !Number.isFinite(tick.price) || tick.price <= 0) return;
      const s = get();
      const prevTick = s.liveTicks[tick.symbol];
      const nextTicks = { ...s.liveTicks, [tick.symbol]: tick };

      let nextFlash = s.liveTickFlash;
      let nextHistory = s.history;
      let nextOptions = s.options;

      if (tick.symbol === s.symbol) {
        const refPrice = prevTick?.price ?? s.history?.meta.regularMarketPrice ?? null;
        nextFlash = computeTickFlash(refPrice, tick.price);
        if (s.history) {
          nextHistory = applyTickToHistory(s.history, tick);
        }
        if (s.options && s.options.symbol === tick.symbol && s.options.spot !== tick.price) {
          nextOptions = { ...s.options, spot: tick.price, provenance: 'LIVE' };
        }
      }

      // Also update live spots on STRESS book if tick belongs to a portfolio underlying
      let nextStressData = s.stressData;
      let nextPositions = s.portfolioPositions;
      const inBook = s.portfolioPositions.some((p) => p.symbol === tick.symbol);
      if (inBook && s.stressData && s.stressData.spots[tick.symbol] !== tick.price) {
        nextStressData = {
          ...s.stressData,
          spots: { ...s.stressData.spots, [tick.symbol]: tick.price },
          provenance: 'LIVE',
        };
        nextPositions = s.portfolioPositions.map((p) => {
          if (p.symbol !== tick.symbol) return p;
          if (p.kind === 'EQUITY') {
            return { ...p, currentPrice: Number(tick.price.toFixed(2)) };
          }
          const T = Math.max(1 / 3650, (Date.parse(`${p.expiryDate}T00:00:00Z`) - Date.now()) / (365 * 86400000));
          const mark = blackScholesGreeks(
            p.optionType === 'CALL' ? 'call' : 'put',
            tick.price,
            p.strike,
            T,
            s.stressData!.riskFreeRate,
            p.impliedVol,
            p.dividendYield,
          ).price;
          return { ...p, currentPrice: Number(Math.max(0.01, mark).toFixed(2)) };
        });
      }

      set({
        liveTicks: nextTicks,
        liveTickFlash: nextFlash,
        liveTickCount: s.liveTickCount + 1,
        lastTickAt: tick.receivedAt || Date.now(),
        history: nextHistory,
        options: nextOptions,
        stressData: nextStressData,
        portfolioPositions: nextPositions,
      });
    },

    setRegimeCount: (rawCount) => {
      const nextCount = clampRegimeCount(rawCount);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('mq_regime_count', String(nextCount));
        } catch {
          // Ignore storage quota errors
        }
      }
      const s = get();
      const nextFilter =
        s.regimeFilter !== 'ALL' && s.regimeFilter >= nextCount ? 'ALL' : s.regimeFilter;
      const quantContext = s.history
        ? computeQuantContext(
            s.history,
            s.benchmarkHistory,
            s.options,
            s.fundamentals,
            s.priceMode,
            s.benchmark,
            nextCount,
          )
        : null;
      set({ regimeCount: nextCount, regimeFilter: nextFilter, quantContext });
    },
    setRegimeFilter: (regimeFilter) => set({ regimeFilter }),
    setSeriesBasis: (seriesBasis) => set({ seriesBasis }),
    setShowOptionsLevelsOnTape: (showOptionsLevelsOnTape) => set({ showOptionsLevelsOnTape }),
    setZoomWindow: (zoomWindow) => set({ zoomWindow }),
    triggerReload: () => set((s) => ({ reloadNonce: s.reloadNonce + 1 })),
    setToast: (toast) => set({ toast }),

    openCommandPalette: () => set({ isCommandPaletteOpen: true, isShortcutHelpOpen: false }),
    closeCommandPalette: () => set({ isCommandPaletteOpen: false }),
    toggleShortcutHelp: () =>
      set((s) => ({
        isShortcutHelpOpen: !s.isShortcutHelpOpen,
        isCommandPaletteOpen: s.isShortcutHelpOpen ? s.isCommandPaletteOpen : false,
      })),
    setShortcutHelpOpen: (isShortcutHelpOpen) => set({ isShortcutHelpOpen }),
    setDiagnosticsOpen: (isDiagnosticsOpen) => set({ isDiagnosticsOpen }),
    recordCommand: (raw) => {
      const cleaned = raw.trim().replace(/\s+/g, ' ').toUpperCase();
      if (!cleaned) return;
      const next = [cleaned, ...get().recentCommands.filter((c) => c !== cleaned)].slice(0, 12);
      saveRecentCommands(next);
      set({ recentCommands: next });
    },

    toggleWatchlist: () => {
      const next = !get().isWatchlistOpen;
      if (typeof window !== 'undefined' && window.innerWidth >= 1280) {
        try {
          window.localStorage.setItem(WATCHLIST_OPEN_KEY, String(next));
        } catch {
          // Ignore
        }
      }
      set({ isWatchlistOpen: next });
    },
    setWatchlistOpen: (open) => {
      if (typeof window !== 'undefined' && window.innerWidth >= 1280) {
        try {
          window.localStorage.setItem(WATCHLIST_OPEN_KEY, String(open));
        } catch {
          // Ignore
        }
      }
      set({ isWatchlistOpen: open });
    },
    setActiveWatchlistGroup: (id) => {
      const exists = get().watchlistGroups.some((g) => g.id === id);
      if (!exists) return;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(WATCHLIST_ACTIVE_KEY, id);
        } catch {
          // Ignore
        }
      }
      set({ activeWatchlistGroupId: id });
    },
    addSymbolToWatchlist: (rawSym) => {
      const clean = rawSym.trim().toUpperCase();
      if (!/^[A-Z0-9^][A-Z0-9.\-^=]{0,15}$/.test(clean)) return false;
      const { watchlistGroups, activeWatchlistGroupId } = get();
      const targetGroup = watchlistGroups.find((g) => g.id === activeWatchlistGroupId);
      if (!targetGroup) return false;
      if (targetGroup.symbols.includes(clean)) return false;
      if (targetGroup.symbols.length >= 30) return false;
      const next = watchlistGroups.map((g) =>
        g.id === activeWatchlistGroupId ? { ...g, symbols: [...g.symbols, clean] } : g,
      );
      saveWatchlistGroups(next);
      set({ watchlistGroups: next });
      return true;
    },
    removeSymbolFromWatchlist: (rawSym) => {
      const clean = rawSym.trim().toUpperCase();
      const { watchlistGroups, activeWatchlistGroupId } = get();
      const next = watchlistGroups.map((g) =>
        g.id === activeWatchlistGroupId ? { ...g, symbols: g.symbols.filter((s) => s !== clean) } : g,
      );
      saveWatchlistGroups(next);
      set({ watchlistGroups: next });
    },
    createWatchlistGroup: (rawName) => {
      const name = rawName.trim().toUpperCase().slice(0, 16);
      if (!name) return null;
      const id = `wl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const next = [...get().watchlistGroups, { id, name, symbols: [] }];
      saveWatchlistGroups(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(WATCHLIST_ACTIVE_KEY, id);
        } catch {
          // Ignore
        }
      }
      set({ watchlistGroups: next, activeWatchlistGroupId: id });
      return id;
    },
    deleteWatchlistGroup: (id) => {
      const { watchlistGroups, activeWatchlistGroupId } = get();
      if (watchlistGroups.length <= 1) return;
      const next = watchlistGroups.filter((g) => g.id !== id);
      if (next.length === 0) return;
      const nextActive = next.some((g) => g.id === activeWatchlistGroupId) ? activeWatchlistGroupId : next[0].id;
      saveWatchlistGroups(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(WATCHLIST_ACTIVE_KEY, nextActive);
        } catch {
          // Ignore
        }
      }
      set({ watchlistGroups: next, activeWatchlistGroupId: nextActive });
    },
    setWatchlistSort: (watchlistSort) => set({ watchlistSort }),

    runSignalScan: async (symbolsOverride) => {
      const s = get();
      if (s.alertScannerStatus.isScanning) return [];

      const activeGroup = s.watchlistGroups.find((g) => g.id === s.activeWatchlistGroupId) ?? s.watchlistGroups[0];
      const activeSet = new Set((activeGroup?.symbols ?? []).map((x) => x.toUpperCase()));
      const allSet = new Set<string>();
      for (const g of s.watchlistGroups) {
        for (const sym of g.symbols) allSet.add(sym.toUpperCase());
      }

      const needsAllGroups = s.alertRules.some((r) => r.enabled && r.scope === 'ALL_WATCHLISTS');
      const symbolScoped = s.alertRules
        .filter((r) => r.enabled && r.scope === 'SYMBOL' && r.symbol)
        .map((r) => r.symbol!.toUpperCase());

      const targetSymbols = symbolsOverride
        ? Array.from(new Set(symbolsOverride.map((x) => x.trim().toUpperCase()).filter(Boolean))).slice(0, 25)
        : Array.from(new Set([...(needsAllGroups ? allSet : activeSet), ...symbolScoped])).slice(0, 25);

      if (targetSymbols.length === 0) return [];

      set({
        alertScannerStatus: {
          ...s.alertScannerStatus,
          isScanning: true,
          lastError: null,
        },
      });

      try {
        const res = await fetch('/api/market/signals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbols: targetSymbols,
            includeOptions: get().alertConfig.includeOptions,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          snapshots: TickerSignalSnapshot[];
          scannedAt: string;
          stats: AlertScannerStatus['lastStats'];
        };

        const latest = get();
        const nextSnapshots: Record<string, TickerSignalSnapshot> = { ...latest.signalSnapshots };
        for (const snap of data.snapshots ?? []) {
          nextSnapshots[snap.symbol.toUpperCase()] = snap;
        }

        const newlyTriggered = evaluateAlertRules({
          rules: latest.alertRules,
          snapshots: data.snapshots ?? [],
          existingAlerts: latest.alertFeed,
          nowMs: Date.now(),
          activeWatchlistSymbols: activeSet,
          allWatchlistSymbols: allSet,
        });

        const nextFeed = newlyTriggered.length > 0
          ? [...newlyTriggered.reverse(), ...latest.alertFeed].slice(0, 200)
          : latest.alertFeed;
        if (newlyTriggered.length > 0) saveAlertFeed(nextFeed);

        const firstCritical = !latest.alertConfig.muted
          ? newlyTriggered.find((a) => a.severity === 'CRITICAL') ?? null
          : null;

        if (
          firstCritical &&
          latest.alertConfig.browserNotifications &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(firstCritical.headline, { body: firstCritical.detailLine });
          } catch {
            // Ignore notification errors in restricted contexts
          }
        }

        set({
          signalSnapshots: nextSnapshots,
          alertFeed: nextFeed,
          alertScannerStatus: {
            isScanning: false,
            lastScanAt: data.scannedAt || new Date().toISOString(),
            lastError: null,
            lastStats: data.stats ?? null,
          },
          ...(firstCritical ? { criticalAlertToast: firstCritical } : {}),
        });

        return newlyTriggered;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Signal scan failed.';
        set((prev) => ({
          alertScannerStatus: {
            ...prev.alertScannerStatus,
            isScanning: false,
            lastError: msg,
          },
        }));
        return [];
      }
    },

    addAlertRule: (ruleInput) => {
      const rule: AlertRule = {
        ...ruleInput,
        id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
      };
      const next = [rule, ...get().alertRules];
      saveAlertRules(next);
      set({ alertRules: next });
      return rule;
    },

    updateAlertRule: (id, patch) => {
      const next = get().alertRules.map((r) => (r.id === id ? { ...r, ...patch } : r));
      saveAlertRules(next);
      set({ alertRules: next });
    },

    deleteAlertRule: (id) => {
      const next = get().alertRules.filter((r) => r.id !== id);
      saveAlertRules(next);
      set({ alertRules: next });
    },

    toggleAlertRule: (id) => {
      const next = get().alertRules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
      saveAlertRules(next);
      set({ alertRules: next });
    },

    markAlertRead: (id) => {
      const next = get().alertFeed.map((a) => (a.id === id ? { ...a, read: true } : a));
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    markAllAlertsRead: () => {
      const next = get().alertFeed.map((a) => (a.read ? a : { ...a, read: true }));
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    acknowledgeAlert: (id) => {
      const next = get().alertFeed.map((a) => (a.id === id ? { ...a, read: true, acknowledged: true } : a));
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    acknowledgeAllAlerts: () => {
      const next = get().alertFeed.map((a) => ({ ...a, read: true, acknowledged: true }));
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    deleteAlert: (id) => {
      const next = get().alertFeed.filter((a) => a.id !== id);
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    clearAcknowledgedAlerts: () => {
      const next = get().alertFeed.filter((a) => !a.acknowledged);
      saveAlertFeed(next);
      set({ alertFeed: next });
    },

    clearAllAlerts: () => {
      saveAlertFeed([]);
      set({ alertFeed: [] });
    },

    setAlertConfig: (patch) => {
      const next = { ...get().alertConfig, ...patch };
      saveAlertConfig(next);
      set({ alertConfig: next });
    },

    dismissCriticalAlertToast: () => set({ criticalAlertToast: null }),

    updateHedgeConfig: (patch) =>
      set((s) => ({
        hedgeConfig: { ...s.hedgeConfig, ...patch },
      })),

    sendStrategyToHedge: (symbol, legs, spot, iv = 0.28) => {
      const cleanSym = symbol.trim().toUpperCase();
      if (!cleanSym || legs.length === 0 || !(spot > 0)) return 0;
      const rf = get().options?.riskFreeRate ?? 0.043;
      const div = get().options?.dividendYield ?? 0.005;
      const fallbackDays = get().hedgeConfig.horizonDays;
      const hedgeLegs = convertStrategyLegsToHedgeLegs(legs, spot, fallbackDays, rf, div, 252);
      if (hedgeLegs.length === 0) return 0;
      const avgIv =
        hedgeLegs.reduce((acc, l) => acc + l.iv, 0) / hedgeLegs.length || iv;
      const maxDays = Math.max(
        7,
        Math.min(180, Math.round(Math.max(...hedgeLegs.map((l) => l.expiryYears)) * 365)),
      );
      set((s) => ({
        symbol: cleanSym === s.symbol ? s.symbol : cleanSym,
        hedgeDraftStructure: {
          symbol: cleanSym,
          legs: hedgeLegs,
          spot,
          iv: avgIv,
          createdAt: Date.now(),
        },
        hedgeConfig: {
          ...s.hedgeConfig,
          horizonDays: maxDays,
          entryIvPct: Number((avgIv * 100).toFixed(1)),
        },
        workspace: 'HEDGE',
      }));
      return hedgeLegs.length;
    },

    clearHedgeDraft: () => set({ hedgeDraftStructure: null }),

    setPairsLeg2: (rawSym) => {
      const clean = rawSym.trim().toUpperCase();
      if (!clean) return;
      if (clean === get().pairsLeg2) return;
      set({
        pairsLeg2: clean,
        pairsLeg2History: null,
        pairsLeg2Error: null,
      });
    },

    setPairsBasis: (pairsBasis) => set({ pairsBasis }),
    setPairsEngine: (pairsEngine) => set({ pairsEngine }),
    setPairsKalmanDelta: (delta) =>
      set({ pairsKalmanDelta: Math.max(1e-7, Math.min(0.05, delta)) }),

    updatePairsBacktestConfig: (patch) =>
      set((s) => ({
        pairsEntryZ: patch.entryZ !== undefined ? Math.max(0.5, Math.min(4.0, patch.entryZ)) : s.pairsEntryZ,
        pairsExitZ: patch.exitZ !== undefined ? Math.max(0, Math.min(2.0, patch.exitZ)) : s.pairsExitZ,
        pairsStopZ: patch.stopZ !== undefined ? Math.max(1.5, Math.min(8.0, patch.stopZ)) : s.pairsStopZ,
        pairsCostBps: patch.costBps !== undefined ? Math.max(0, Math.min(100, patch.costBps)) : s.pairsCostBps,
      })),

    setPairsLeg2HistoryState: (pairsLeg2History, pairsLeg2Loading, pairsLeg2Error = null) =>
      set({ pairsLeg2History, pairsLeg2Loading, pairsLeg2Error }),

    sendPeerToPairs: (peerSym) => {
      const clean = peerSym.trim().toUpperCase();
      if (!clean) return;
      const s = get();
      const leg2 = clean === s.symbol ? defaultPairsLeg2For(s.symbol) : clean;
      set({
        pairsLeg2: leg2,
        pairsLeg2History: leg2 === s.pairsLeg2 ? s.pairsLeg2History : null,
        pairsLeg2Error: null,
        workspace: 'PAIRS',
      });
    },

    setAllocBasket: (symbols) => {
      const cleaned = Array.from(
        new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)),
      ).slice(0, 15);
      if (cleaned.length < 3) return;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('mq_alloc_basket_v1', JSON.stringify(cleaned));
        } catch {
          // Ignore storage error
        }
      }
      set({ allocBasket: cleaned, allocData: null, allocError: null });
    },

    updateAllocConfig: (patch) =>
      set((s) => ({
        allocConfig: { ...s.allocConfig, ...patch },
      })),

    setAllocDataState: (allocData, allocLoading, allocError = null) =>
      set({ allocData, allocLoading, allocError }),

    sendAllocationToStress: (symbols, weights, lastPrices, notionalArg, modeArg) => {
      const s = get();
      const notional = Math.max(1000, notionalArg ?? s.allocConfig.capitalNotional ?? 100000);
      const mode = modeArg ?? s.allocConfig.stressExportMode ?? 'replace';
      const newPositions: PortfolioPosition[] = [];
      for (let i = 0; i < Math.min(symbols.length, weights.length, lastPrices.length); i++) {
        const w = weights[i];
        const px = lastPrices[i];
        const sym = symbols[i]?.trim().toUpperCase();
        if (!sym || !(w > 0.002) || !(px > 0)) continue;
        const qty = Math.max(0.01, Number(((notional * w) / px).toFixed(4)));
        newPositions.push({
          id: makePosId(`alloc_${sym.toLowerCase().replace(/[^a-z0-9]/g, '')}`),
          kind: 'EQUITY',
          symbol: sym,
          side: 'LONG',
          quantity: qty,
          entryPrice: Number(px.toFixed(4)),
          currentPrice: Number(px.toFixed(4)),
        });
      }
      if (newPositions.length === 0) return 0;
      const merged = mode === 'append' ? [...s.portfolioPositions, ...newPositions] : newPositions;
      savePortfolio(merged);
      set({
        portfolioPositions: merged,
        activePresetId: null,
        presetNeedsLiveAnchor: false,
        stressData: null,
        workspace: 'STRESS',
      });
      return newPositions.length;
    },

    updateCreditConfig: (patch) =>
      set((s) => ({
        creditConfig: { ...s.creditConfig, ...patch },
      })),

    resetCreditShocks: () =>
      set((s) => ({
        creditConfig: {
          ...s.creditConfig,
          equityShockPct: 0,
          volShockPts: 0,
          debtShockPct: 0,
        },
      })),

    setCreditDataState: (creditData, creditLoading, creditError = null) =>
      set({ creditData, creditLoading, creditError }),

    saveScript: (script) =>
      set((s) => {
        const idx = s.savedScripts.findIndex((x) => x.id === script.id);
        const next = idx >= 0
          ? s.savedScripts.map((x, i) => (i === idx ? script : x))
          : [script, ...s.savedScripts];
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('mq_saved_scripts_v1', JSON.stringify(next));
          } catch {
            // Ignore
          }
        }
        return { savedScripts: next, activeScriptId: script.id };
      }),

    deleteScript: (id) =>
      set((s) => {
        const next = s.savedScripts.filter((x) => x.id !== id);
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('mq_saved_scripts_v1', JSON.stringify(next));
          } catch {
            // Ignore
          }
        }
        const activeScriptId = s.activeScriptId === id ? (next[0]?.id ?? '') : s.activeScriptId;
        return { savedScripts: next, activeScriptId };
      }),

    setActiveScriptId: (activeScriptId) => set({ activeScriptId }),

    updateScriptConfig: (patch) =>
      set((s) => ({ scriptConfig: { ...s.scriptConfig, ...patch } })),

    setScriptAlertDraft: (scriptAlertDraft) => set({ scriptAlertDraft }),

    setScanUniverse: (scanUniverse) => set({ scanUniverse }),

    setScanCustomSymbols: (scanCustomSymbols) => set({ scanCustomSymbols }),

    setScanRows: (scanRows) => set({ scanRows }),

    triggerScanRun: () => set((s) => ({ scanAutoRunNonce: s.scanAutoRunNonce + 1 })),

    addBlotterTrade: (trade) => {
      set((s) => {
        const next = [trade, ...s.blotterTrades];
        saveBlotterTrades(next);
        return { blotterTrades: next };
      });
    },

    updateBlotterTrade: (id, patch) => {
      set((s) => {
        const next = s.blotterTrades.map((t) =>
          t.id === id ? { ...t, ...patch, updatedAt: new Date().toISOString() } : t,
        );
        saveBlotterTrades(next);
        return { blotterTrades: next };
      });
    },

    closeBlotterTrade: (id, exitPrice, exitDate, fees) => {
      set((s) => {
        const next = s.blotterTrades.map((t) =>
          t.id === id
            ? {
                ...t,
                status: 'CLOSED' as const,
                exitPrice,
                exitDate,
                fees: fees !== undefined ? fees : t.fees,
                updatedAt: new Date().toISOString(),
              }
            : t,
        );
        saveBlotterTrades(next);
        return { blotterTrades: next };
      });
    },

    deleteBlotterTrade: (id) => {
      set((s) => {
        const next = s.blotterTrades.filter((t) => t.id !== id);
        saveBlotterTrades(next);
        return { blotterTrades: next };
      });
    },

    loadSampleBlotter: () => {
      const copy = SAMPLE_BLOTTER_TRADES.map((t) => ({
        ...t,
        tags: [...t.tags],
        entrySnapshot: { ...t.entrySnapshot },
      }));
      saveBlotterTrades(copy);
      set({
        blotterTrades: copy,
        toast: { message: 'Loaded 8-trade institutional sample journal.', tone: 'success' },
      });
    },

    clearBlotter: () => {
      saveBlotterTrades([]);
      set({
        blotterTrades: [],
        toast: { message: 'Cleared trade blotter journal.', tone: 'info' },
      });
    },

    setPinnedCopilotMemo: (memo) => {
      savePinnedCopilotMemo(memo);
      set({ pinnedCopilotMemo: memo });
    },

    toggleCopilot: () => set((s) => ({ isCopilotOpen: !s.isCopilotOpen })),
    setCopilotOpen: (isCopilotOpen) => set({ isCopilotOpen }),
    setCopilotWidth: (copilotWidth) => set({ copilotWidth }),
    triggerCopilotMemo: () => set((s) => ({ isCopilotOpen: true, copilotAutoMemoNonce: s.copilotAutoMemoNonce + 1 })),
    openLogTradeModal: (logTradeDraft) => set({ logTradeDraft }),
    closeLogTradeModal: () => set({ logTradeDraft: null }),

    attachCopilotNoteToTrade: (noteMarkdown) => {
      const s = get();
      const firstOpen = s.blotterTrades.find((t) => t.status === 'OPEN' && t.symbol === s.symbol);
      if (firstOpen) {
        const next = s.blotterTrades.map((t) =>
          t.id === firstOpen.id
            ? { ...t, copilotMemo: noteMarkdown.slice(0, 4000), updatedAt: new Date().toISOString() }
            : t,
        );
        saveBlotterTrades(next);
        set({
          blotterTrades: next,
          toast: { message: `Attached Co-Pilot note to open ${firstOpen.symbol} trade.`, tone: 'success' },
        });
        return 'attached';
      }
      const spot = s.liveTicks[s.symbol]?.price ?? s.history?.meta.regularMarketPrice ?? s.history?.bars.at(-1)?.splitAdjClose ?? 0;
      set({
        logTradeDraft: {
          symbol: s.symbol,
          direction: 'LONG',
          assetClass: 'EQUITY',
          quantity: 100,
          entryPrice: spot > 0 ? Number(spot.toFixed(2)) : undefined,
          sourceWorkspace: s.workspace,
          thesis: noteMarkdown.slice(0, 400),
          copilotMemo: noteMarkdown.slice(0, 4000),
        },
      });
      return 'drafted';
    },

    applyCompoundNav: (patch) => {
      const cur = get();
      const next: Partial<QuantStoreState> = {};
      if (patch.symbol) {
        const clean = patch.symbol.trim().toUpperCase();
        if (clean && clean !== cur.symbol) {
          next.symbol = clean;
          next.benchmark = defaultBenchmarkFor(clean);
          next.factorPeers = defaultFactorPeersFor(clean);
          next.pairsLeg2 = defaultPairsLeg2For(clean);
          next.pairsLeg2History = null;
          next.pairsLeg2Error = null;
          next.creditData = null;
          next.creditError = null;
          next.selectedExp = '';
          next.options = null;
          next.factors = null;
          next.benchmarkHistory = null;
          next.regimeFilter = 'ALL';
          next.quantContext = null;
        }
      }
      if (patch.pairsLeg2) {
        const cleanLeg2 = patch.pairsLeg2.trim().toUpperCase();
        if (cleanLeg2 && cleanLeg2 !== cur.pairsLeg2) {
          next.pairsLeg2 = cleanLeg2;
          next.pairsLeg2History = null;
          next.pairsLeg2Error = null;
        }
      }
      if (patch.allocBasket && patch.allocBasket.length >= 3) {
        const cleaned = Array.from(
          new Set(patch.allocBasket.map((s) => s.trim().toUpperCase()).filter(Boolean)),
        ).slice(0, 15);
        if (cleaned.length >= 3) {
          next.allocBasket = cleaned;
          next.allocData = null;
          next.allocError = null;
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.setItem('mq_alloc_basket_v1', JSON.stringify(cleaned));
            } catch {
              // Ignore
            }
          }
        }
      }
      if (patch.scanUniverse) {
        next.scanUniverse = patch.scanUniverse;
      }
      if (patch.autoRunScan) {
        next.scanAutoRunNonce = cur.scanAutoRunNonce + 1;
      }
      if (patch.workspace) next.workspace = patch.workspace;
      if (patch.range) next.range = patch.range;
      if (patch.interval) next.interval = patch.interval;
      if (Object.keys(next).length > 0) {
        const targetSymbol = next.symbol ?? cur.symbol;
        const targetWorkspace = next.workspace ?? cur.workspace;
        const targetRange = next.range ?? cur.range;
        const hist = pushNavHistory(cur.navHistory, cur.navHistoryCursor, {
          symbol: targetSymbol,
          workspace: targetWorkspace,
          range: targetRange,
          ts: Date.now(),
        });
        saveNavHistory(hist.history);
        next.navHistory = hist.history;
        next.navHistoryCursor = hist.cursor;
        set(next);
      }
    },

    goBackNav: () => {
      const cur = get();
      const stepped = stepNavHistory(cur.navHistory, cur.navHistoryCursor, -1);
      if (!stepped.entry) return;
      const target = stepped.entry;
      const symbolChanged = target.symbol !== cur.symbol;
      const next: Partial<QuantStoreState> = {
        navHistoryCursor: stepped.cursor,
        symbol: target.symbol,
        workspace: target.workspace,
        range: target.range,
      };
      if (symbolChanged) {
        next.benchmark = defaultBenchmarkFor(target.symbol);
        next.factorPeers = defaultFactorPeersFor(target.symbol);
        next.pairsLeg2 = defaultPairsLeg2For(target.symbol);
        next.pairsLeg2History = null;
        next.pairsLeg2Error = null;
        next.creditData = null;
        next.creditError = null;
        next.selectedExp = '';
        next.options = null;
        next.factors = null;
        next.benchmarkHistory = null;
        next.regimeFilter = 'ALL';
        next.quantContext = null;
      }
      set(next);
    },

    goForwardNav: () => {
      const cur = get();
      const stepped = stepNavHistory(cur.navHistory, cur.navHistoryCursor, 1);
      if (!stepped.entry) return;
      const target = stepped.entry;
      const symbolChanged = target.symbol !== cur.symbol;
      const next: Partial<QuantStoreState> = {
        navHistoryCursor: stepped.cursor,
        symbol: target.symbol,
        workspace: target.workspace,
        range: target.range,
      };
      if (symbolChanged) {
        next.benchmark = defaultBenchmarkFor(target.symbol);
        next.factorPeers = defaultFactorPeersFor(target.symbol);
        next.pairsLeg2 = defaultPairsLeg2For(target.symbol);
        next.pairsLeg2History = null;
        next.pairsLeg2Error = null;
        next.creditData = null;
        next.creditError = null;
        next.selectedExp = '';
        next.options = null;
        next.factors = null;
        next.benchmarkHistory = null;
        next.regimeFilter = 'ALL';
        next.quantContext = null;
      }
      set(next);
    },

    stepWatchlist: (delta) => {
      const cur = get();
      const group = cur.watchlistGroups.find((g) => g.id === cur.activeWatchlistGroupId) ?? cur.watchlistGroups[0];
      if (!group || group.symbols.length === 0) return;
      const nextSym = stepWatchlistSymbol(group.symbols, cur.symbol, delta);
      if (nextSym && nextSym !== cur.symbol) {
        cur.setSymbol(nextSym);
      }
    },

    applyBackupBundle: (data) => {
      const cur = get();
      const nextGroups = data.watchlistGroups && data.watchlistGroups.length > 0
        ? data.watchlistGroups
        : cur.watchlistGroups;
      const nextActiveGroupId =
        data.activeWatchlistGroupId && nextGroups.some((g) => g.id === data.activeWatchlistGroupId)
          ? data.activeWatchlistGroupId
          : nextGroups[0]?.id ?? cur.activeWatchlistGroupId;

      if (data.watchlistGroups && data.watchlistGroups.length > 0) {
        saveWatchlistGroups(nextGroups);
      }
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(WATCHLIST_ACTIVE_KEY, nextActiveGroupId);
        } catch {
          // Ignore
        }
      }

      if (data.alertConfig) {
        const mergedAlertCfg: AlertConfig = { ...cur.alertConfig, ...data.alertConfig };
        saveAlertConfig(mergedAlertCfg);
        set({ alertConfig: mergedAlertCfg });
      }
      if (data.recentCommands) {
        saveRecentCommands(data.recentCommands);
        set({ recentCommands: data.recentCommands });
      }
      if (data.navHistory && data.navHistory.length > 0) {
        saveNavHistory(data.navHistory);
        set({ navHistory: data.navHistory, navHistoryCursor: data.navHistory.length - 1 });
      }
      if (data.watchlistSort) {
        set({ watchlistSort: data.watchlistSort });
      }

      set({
        watchlistGroups: nextGroups,
        activeWatchlistGroupId: nextActiveGroupId,
      });

      cur.applySnapshot({
        symbol: data.symbol,
        workspace: data.workspace,
        range: data.range,
        interval: data.interval,
        priceMode: data.priceMode,
        theme: data.theme,
        benchmark: data.benchmark,
        peers: data.peers,
        factorPeers: data.factorPeers,
        regimeCount: data.regimeCount,
        regimeFilter: data.regimeFilter,
        seriesBasis: data.seriesBasis,
        showOptionsLevelsOnTape: data.showOptionsLevelsOnTape,
        activeCrisisId: data.activeCrisisId,
        customCrisisWindow: data.customCrisisWindow,
        portfolioPositions: data.portfolioPositions,
        alertRules: data.alertRules,
        pairsLeg2: data.pairsLeg2,
        pairsBasis: data.pairsBasis,
        pairsEngine: data.pairsEngine,
        pairsKalmanDelta: data.pairsKalmanDelta,
        allocBasket: data.allocBasket,
        allocConfig:
          data.allocLinkage || data.allocShrinkage || data.allocCap !== undefined
            ? {
                ...(data.allocLinkage ? { linkage: data.allocLinkage } : {}),
                ...(data.allocShrinkage ? { shrinkageTarget: data.allocShrinkage } : {}),
                ...(data.allocCap !== undefined ? { maxWeightCap: data.allocCap } : {}),
              }
            : undefined,
        creditConfig: data.creditHorizon ? { horizonYears: data.creditHorizon } : undefined,
        savedScripts: data.savedScripts,
        activeScriptId: data.activeScriptId,
        scanUniverse: data.scanUniverse,
        blotterTrades: data.blotterTrades,
        pinnedCopilotMemo: data.pinnedCopilotMemo,
      });

      const finalState = get();
      const uniqueSymbols = new Set<string>();
      for (const g of finalState.watchlistGroups) {
        for (const s of g.symbols) uniqueSymbols.add(s.toUpperCase());
      }
      return {
        watchlists: finalState.watchlistGroups.length,
        symbols: uniqueSymbols.size,
        alertRules: finalState.alertRules.length,
        savedScripts: finalState.savedScripts.length,
        blotterTrades: finalState.blotterTrades.length,
        portfolioPositions: finalState.portfolioPositions.length,
        recentCommands: finalState.recentCommands.length,
        navHistory: finalState.navHistory.length,
        hasPinnedMemo: Boolean(finalState.pinnedCopilotMemo),
      };
    },

    applySnapshot: (patch) => {
      const cur = get();
      const nextSymbol = patch.symbol ?? cur.symbol;
      const symbolChanged = nextSymbol !== cur.symbol;
      const next: Partial<QuantStoreState> = {};

      if (patch.symbol) {
        next.symbol = patch.symbol;
        if (symbolChanged) {
          next.options = null;
          next.factors = null;
          next.benchmarkHistory = null;
          next.creditData = null;
          next.creditError = null;
          next.selectedExp = '';
          next.quantContext = null;
        }
      }
      if (patch.workspace) next.workspace = patch.workspace;
      if (patch.range) next.range = patch.range;
      if (patch.interval) next.interval = patch.interval;
      if (patch.priceMode) next.priceMode = patch.priceMode;
      if (patch.theme) next.theme = patch.theme;
      if (patch.benchmark) next.benchmark = patch.benchmark;
      else if (symbolChanged) next.benchmark = defaultBenchmarkFor(nextSymbol);
      if (patch.peers && patch.peers.length > 0) next.peers = patch.peers;
      if (patch.factorPeers && patch.factorPeers.length > 0) next.factorPeers = patch.factorPeers;
      else if (symbolChanged) next.factorPeers = defaultFactorPeersFor(nextSymbol);
      if (patch.pairsLeg2) {
        next.pairsLeg2 = patch.pairsLeg2;
        if (patch.pairsLeg2 !== cur.pairsLeg2) {
          next.pairsLeg2History = null;
          next.pairsLeg2Error = null;
        }
      } else if (symbolChanged) {
        next.pairsLeg2 = defaultPairsLeg2For(nextSymbol);
        next.pairsLeg2History = null;
      }
      if (patch.pairsBasis) next.pairsBasis = patch.pairsBasis;
      if (patch.pairsEngine) next.pairsEngine = patch.pairsEngine;
      if (patch.pairsKalmanDelta !== undefined) next.pairsKalmanDelta = patch.pairsKalmanDelta;
      if (patch.hedgeConfig) {
        next.hedgeConfig = { ...cur.hedgeConfig, ...patch.hedgeConfig };
      }
      if (patch.allocBasket && patch.allocBasket.length >= 3) {
        const cleaned = Array.from(
          new Set(patch.allocBasket.map((s) => s.trim().toUpperCase()).filter(Boolean)),
        ).slice(0, 15);
        if (cleaned.length >= 3) {
          next.allocBasket = cleaned;
          next.allocData = null;
          next.allocError = null;
        }
      }
      if (patch.allocConfig) {
        next.allocConfig = { ...cur.allocConfig, ...patch.allocConfig };
      }
      if (patch.creditConfig) {
        next.creditConfig = { ...cur.creditConfig, ...patch.creditConfig };
      }
      if (patch.regimeCount !== undefined) {
        const k = clampRegimeCount(patch.regimeCount);
        next.regimeCount = k;
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('mq_regime_count', String(k));
          } catch {
            // Ignore
          }
        }
      }
      if (patch.regimeFilter !== undefined) {
        const targetK = next.regimeCount ?? cur.regimeCount;
        next.regimeFilter =
          patch.regimeFilter === 'ALL' || (patch.regimeFilter >= 0 && patch.regimeFilter < targetK)
            ? patch.regimeFilter
            : 'ALL';
      }
      if (patch.seriesBasis) next.seriesBasis = patch.seriesBasis;
      if (patch.showOptionsLevelsOnTape !== undefined) next.showOptionsLevelsOnTape = patch.showOptionsLevelsOnTape;
      if (patch.activeCrisisId) next.activeCrisisId = patch.activeCrisisId;
      if (patch.customCrisisWindow) next.customCrisisWindow = patch.customCrisisWindow;
      if (patch.portfolioPositions && patch.portfolioPositions.length > 0) {
        savePortfolio(patch.portfolioPositions);
        next.portfolioPositions = patch.portfolioPositions;
        next.activePresetId = null;
        next.presetNeedsLiveAnchor = false;
      }
      if (patch.alertRules && patch.alertRules.length > 0) {
        saveAlertRules(patch.alertRules);
        next.alertRules = patch.alertRules;
      }
      if (patch.savedScripts && patch.savedScripts.length > 0) {
        next.savedScripts = patch.savedScripts;
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('mq_saved_scripts_v1', JSON.stringify(patch.savedScripts));
          } catch {
            // Ignore
          }
        }
      }
      if (patch.activeScriptId) next.activeScriptId = patch.activeScriptId;
      if (patch.scanUniverse) next.scanUniverse = patch.scanUniverse;
      if (Array.isArray(patch.blotterTrades)) {
        saveBlotterTrades(patch.blotterTrades);
        next.blotterTrades = patch.blotterTrades;
      }
      if (patch.pinnedCopilotMemo !== undefined) {
        savePinnedCopilotMemo(patch.pinnedCopilotMemo);
        next.pinnedCopilotMemo = patch.pinnedCopilotMemo;
      }

      set(next);
    },
  }));
}

export type QuantStoreApi = ReturnType<typeof createQuantStore>;
