import { createStore } from 'zustand/vanilla';
import type {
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
import { CANONICAL_CRISES } from '../lib/quant/stress';
import { type StrategyLeg } from '../lib/quant/strategy';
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

export interface MarkovTransitionMatrix {
  counts: [[number, number, number], [number, number, number], [number, number, number]];
  probs: [[number, number, number], [number, number, number], [number, number, number]];
}

export function computeMarkovTransitions(regimes: (0 | 1 | 2 | null)[]): MarkovTransitionMatrix {
  const counts: [[number, number, number], [number, number, number], [number, number, number]] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < regimes.length - 1; i++) {
    const a = regimes[i];
    const b = regimes[i + 1];
    if (a !== null && b !== null) {
      counts[a][b] += 1;
    }
  }
  const probs: [[number, number, number], [number, number, number], [number, number, number]] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) {
    const rowSum = counts[r][0] + counts[r][1] + counts[r][2];
    if (rowSum > 0) {
      probs[r][0] = counts[r][0] / rowSum;
      probs[r][1] = counts[r][1] / rowSum;
      probs[r][2] = counts[r][2] / rowSum;
    }
  }
  return { counts, probs };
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
  /** Regime state aligned to bars (length = dates.length) */
  barRegimes: (0 | 1 | 2 | null)[];
  /** Regime state aligned to returns (length = dates.length - 1) */
  returnRegimes: (0 | 1 | 2 | null)[];
  regimeCounts: [number, number, number];
  regimeValidTotal: number;
  regimeMeans: [number, number, number];
  regimeThresholds: [number, number];
  latestRegime: 0 | 1 | 2 | null;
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
  regimeFilter: RegimeFilter;
  seriesBasis: SeriesBasis;
  showOptionsLevelsOnTape: boolean;
  zoomWindow: { startIdx: number; endIdx: number };

  // Derived memoized feature bundle
  quantContext: DerivedQuantContext | null;
  reloadNonce: number;

  // Non-blocking toast banner state
  toast: { message: string; tone: 'info' | 'success' | 'warn'; fallbackJson?: string } | null;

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

  setRegimeFilter: (rf: RegimeFilter) => void;
  setSeriesBasis: (sb: SeriesBasis) => void;
  setShowOptionsLevelsOnTape: (show: boolean) => void;
  setZoomWindow: (zw: { startIdx: number; endIdx: number }) => void;
  triggerReload: () => void;
  setToast: (toast: QuantStoreState['toast']) => void;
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
    regimeFilter?: RegimeFilter;
    seriesBasis?: SeriesBasis;
    showOptionsLevelsOnTape?: boolean;
    activeCrisisId?: string;
    customCrisisWindow?: { start: string; end: string };
    portfolioPositions?: PortfolioPosition[];
  }) => void;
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
): DerivedQuantContext | null {
  if (!history || history.bars.length < 10) return null;
  return measureQuant('quantContext (RV/GARCH/HAR/Regimes/OLS)', () => {

  const bars = history.bars;
  const dates = bars.map((b) => b.time);
  const closes = selectPriceSeries(bars, priceMode);
  const rawReturns = computeLogReturns(closes);
  const returnDates = dates.slice(1);

  const c2c21 = closeToCloseVol(closes, 21);
  const yz21 = yangZhangVol(bars, 21);
  const rv21 = yz21.map((v, i) => (v !== null && Number.isFinite(v) && v > 0 ? v : c2c21[i]));

  const ewma = computeEWMA(rawReturns, 0.94, false);
  const garch = fitGarch11(rawReturns);
  const garchCondVar = garch.series.map((v) => (v !== null ? (v * v) / 252 : null));
  const har = fitHarRV(bars);

  const regimeRes = classifyVolatilityRegimes(rv21);
  const barRegimes = regimeRes.regimes;
  const returnRegimes = barRegimes.slice(1);
  const regimeValidTotal = regimeRes.counts[0] + regimeRes.counts[1] + regimeRes.counts[2];
  const markovMatrix = computeMarkovTransitions(barRegimes);

  let latestRegime: 0 | 1 | 2 | null = null;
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
        const a = aAnn !== null ? aAnn / 252 : null;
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

  const cacheKey = `${history.meta.symbol}:${history.meta.interval}:${history.meta.range}:${benchmarkSymbol}:${priceMode}`;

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
  const initialBenchmark = defaultBenchmarkFor(initialSymbol);
  const initialPortfolio = loadInitialPortfolio();
  const defaultCrisis = CANONICAL_CRISES.find((c) => c.id === 'covid_2020') ?? CANONICAL_CRISES[0];

  return createStore<QuantStoreState>((set, get) => ({
    symbol: initialSymbol,
    workspace: readStored<WorkspaceId>('mq_workspace', 'TAPE'),
    range: readStored<Range>('mq_range', '2y'),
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

    regimeFilter: 'ALL',
    seriesBasis: 'RAW',
    showOptionsLevelsOnTape: true,
    zoomWindow: { startIdx: 0, endIdx: 0 },

    quantContext: null,
    reloadNonce: 0,
    toast: null,

    setSymbol: (rawSym) => {
      const clean = rawSym.trim().toUpperCase();
      if (!clean) return;
      const nextBench = defaultBenchmarkFor(clean);
      const nextFactorPeers = defaultFactorPeersFor(clean);
      set({
        symbol: clean,
        benchmark: nextBench,
        factorPeers: nextFactorPeers,
        selectedExp: '',
        options: null,
        factors: null,
        benchmarkHistory: null,
        regimeFilter: 'ALL',
        quantContext: null,
      });
    },

    setWorkspace: (workspace) => set({ workspace }),
    setRange: (range) => set({ range }),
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

    setRegimeFilter: (regimeFilter) => set({ regimeFilter }),
    setSeriesBasis: (seriesBasis) => set({ seriesBasis }),
    setShowOptionsLevelsOnTape: (showOptionsLevelsOnTape) => set({ showOptionsLevelsOnTape }),
    setZoomWindow: (zoomWindow) => set({ zoomWindow }),
    triggerReload: () => set((s) => ({ reloadNonce: s.reloadNonce + 1 })),
    setToast: (toast) => set({ toast }),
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
      if (patch.regimeFilter !== undefined) next.regimeFilter = patch.regimeFilter;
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

      set(next);
    },
  }));
}

export type QuantStoreApi = ReturnType<typeof createQuantStore>;
