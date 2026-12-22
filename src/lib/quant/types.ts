export type ProvenanceStatus = 'LIVE' | 'CACHED' | 'ESTIMATED';

export type Interval = '1m' | '5m' | '15m' | '1h' | '1d' | '1wk' | '1mo';
export type Range = '1d' | '5d' | '1mo' | '3mo' | '6mo' | '1y' | '2y' | '5y' | '10y' | 'max';
export type PriceMode = 'nominal' | 'splitAdj' | 'totalReturn';
export type WorkspaceId =
  | 'TAPE'
  | 'STAT'
  | 'VOL'
  | 'EVT'
  | 'OPT'
  | 'FUND'
  | 'XASSET'
  | 'FACTOR'
  | 'VAL'
  | 'STRAT'
  | 'SYNTH'
  | 'STRESS'
  | 'ALERT'
  | 'HEDGE'
  | 'PAIRS'
  | 'ALLOC'
  | 'CREDIT'
  | 'SCRIPT'
  | 'SCAN'
  | 'BLOTTER';
export type ThemeMode = 'dark' | 'light';
export type RegimeFilter = 'ALL' | 0 | 1 | 2;
export type SeriesBasis = 'RAW' | 'RESIDUAL';

export interface OHLCVBar {
  time: string; // ISO date string or timestamp label
  timestamp: number; // epoch ms
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number;
  splitAdjClose: number;
  totalReturnIndex: number;
  volume: number;
  dollarVolume: number;
}

export interface DividendEvent {
  date: string;
  timestamp: number;
  amount: number;
}

export interface SplitEvent {
  date: string;
  timestamp: number;
  numerator: number;
  denominator: number;
  ratio: number;
  label: string;
}

export interface HistoryMeta {
  symbol: string;
  currency: string;
  exchangeName: string;
  instrumentType: string;
  shortName: string;
  longName: string;
  regularMarketPrice: number;
  previousClose: number;
  regularMarketDayHigh: number;
  regularMarketDayLow: number;
  regularMarketVolume: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  timezone: string;
  interval: Interval;
  range: Range;
}

export interface HistoryResponse {
  meta: HistoryMeta;
  bars: OHLCVBar[];
  dividends: DividendEvent[];
  splits: SplitEvent[];
  provenance: ProvenanceStatus;
  fetchedAt: string;
  warnings?: string[];
}

export interface OptionContract {
  contractSymbol: string;
  strike: number;
  expiration: string;
  lastPrice: number;
  bid: number;
  ask: number;
  mid: number;
  volume: number;
  openInterest: number;
  impliedVolatility: number;
  inTheMoney: boolean;
  ivEstimated?: boolean;
}

export interface OptionsResponse {
  symbol: string;
  spot: number;
  currency: string;
  expirationDates: string[];
  selectedExpiration: string;
  calls: OptionContract[];
  puts: OptionContract[];
  chainsByExpiration?: Record<string, { calls: OptionContract[]; puts: OptionContract[] }>;
  riskFreeRate: number;
  dividendYield: number;
  provenance: ProvenanceStatus;
  hasOptions: boolean;
  fetchedAt: string;
  warnings?: string[];
}

export interface FinancialPeriod {
  fiscalDate: string;
  announcementDate: string;
  pitLagDays: number;
  pitEstimated: boolean;
  periodType: 'quarterly' | 'annual';
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  ebitda: number | null;
  operatingCashFlow: number | null;
  capex: number | null;
  freeCashFlow: number | null;
  totalDebt: number | null;
  cashAndEquivalents: number | null;
  stockholdersEquity: number | null;
  sharesOutstanding: number | null;
  dilutedEPS: number | null;
  marketCap?: number | null;
}

export interface EarningsRecord {
  quarter: string;
  announcementDate: string;
  pitEstimated: boolean;
  pitLagDays: number;
  epsActual: number | null;
  epsEstimate: number | null;
  epsDifference: number | null;
  surprisePercent: number | null;
  period: string;
}

export interface ValuationSummary {
  marketCap: number | null;
  enterpriseValue: number | null;
  trailingPE: number | null;
  forwardPE: number | null;
  priceToSales: number | null;
  priceToBook: number | null;
  evToEbitda: number | null;
  evToRevenue: number | null;
  dividendYield: number | null;
  payoutRatio: number | null;
  beta: number | null;
  profitMargin: number | null;
  operatingMargin: number | null;
  returnOnEquity: number | null;
  returnOnAssets: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  freeCashFlowYield: number | null;
  shortPercentOfFloat: number | null;
  shortRatio: number | null;
  sharesShort: number | null;
  insidersPercentHeld: number | null;
  institutionsPercentHeld: number | null;
  institutionsCount: number | null;
  nextEarningsDate: string | null;
}

export interface FundamentalsResponse {
  symbol: string;
  shortName: string;
  currency: string;
  sector: string | null;
  industry: string | null;
  summary: ValuationSummary;
  quarterly: FinancialPeriod[];
  annual: FinancialPeriod[];
  earningsHistory: EarningsRecord[];
  provenance: ProvenanceStatus;
  pitLagApplied: boolean;
  fetchedAt: string;
  warnings?: string[];
}

export interface MultiSeriesItem {
  symbol: string;
  shortName: string;
  currency: string;
  dates: string[];
  closes: number[];
  logReturns: number[];
  lastPrice: number;
  changePct: number;
}

export interface MultiResponse {
  primary: string;
  symbols: string[];
  alignedDates: string[];
  series: Record<string, {
    symbol: string;
    shortName: string;
    currency: string;
    closes: (number | null)[];
    logReturns: (number | null)[];
    lastPrice: number | null;
  }>;
  provenance: ProvenanceStatus;
  fetchedAt: string;
  warnings?: string[];
}

export interface SearchResult {
  symbol: string;
  shortName: string;
  exchange: string;
  quoteType: string;
}

export interface EquationItem {
  label: string;
  latex: string;
  value?: string;
  note?: string;
}

export interface PeerFactorSnapshot {
  symbol: string;
  shortName: string;
  lastPrice: number | null;
  fiftyTwoWeekHigh: number | null;
  roe: number | null;
  fcfYield: number | null;
  latestSurprisePct: number | null;
  closes: (number | null)[];
  logReturns: (number | null)[];
}

export interface FactorsResponse {
  primary: string;
  peers: string[];
  factorSymbols: string[];
  alignedDates: string[];
  closesMap: Record<string, (number | null)[]>;
  irxPctSeries: (number | null)[];
  peerSnapshots: PeerFactorSnapshot[];
  provenance: ProvenanceStatus;
  fetchedAt: string;
  warnings?: string[];
}

export interface PortfolioEquityPosition {
  id: string;
  kind: 'EQUITY';
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  currentPrice: number;
}

export interface PortfolioOptionPosition {
  id: string;
  kind: 'OPTION';
  symbol: string;
  optionType: 'CALL' | 'PUT';
  side: 'LONG' | 'SHORT';
  strike: number;
  expiryDate: string;
  contracts: number;
  multiplier: 100;
  entryPrice: number;
  currentPrice: number;
  impliedVol: number;
  dividendYield: number;
}

export type PortfolioPosition = PortfolioEquityPosition | PortfolioOptionPosition;

export interface CrisisEpisode {
  id: string;
  label: string;
  shortLabel: string;
  start: string;
  end: string;
  description: string;
}

export interface StressApiResponse {
  symbols: string[];
  macroSymbols: string[];
  spots: Record<string, number>;
  atmIVs: Record<string, number>;
  dividendYields: Record<string, number>;
  riskFreeRate: number;
  lookbackDates: string[];
  lookbackReturns: Record<string, number[]>; // aligned to lookbackDates.slice(1)
  lookbackReturnDates: string[];
  crisisWindow: { start: string; end: string } | null;
  crisisDates: string[];
  crisisCloses: Record<string, (number | null)[]>;
  crisisReturns: Record<string, (number | null)[]>;
  crisisVix: (number | null)[];
  crisisTnx: (number | null)[];
  missingCrisisSymbols: string[];
  provenance: ProvenanceStatus;
  fetchedAt: string;
  warnings?: string[];
}

export type LiveStreamStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'error';

export interface LiveTick {
  symbol: string;
  price: number;
  prevClose: number;
  change: number;
  changePct: number; // decimal, e.g. 0.012 = +1.20%
  volume: number;
  dayHigh: number;
  dayLow: number;
  bid: number | null;
  ask: number | null;
  marketState: string;
  timestamp: number; // unix ms of quote
  isoTime: string; // ISO string
  receivedAt: number; // server broadcast ms
}

export interface CreditBalanceSheetSnapshot {
  symbol: string;
  shortName: string;
  currency: string;
  quoteType: string;
  marketCap: number | null;
  sharesOutstanding: number | null;
  totalDebt: number | null;
  shortTermDebt: number | null;
  longTermDebt: number | null;
  kmvDefaultBarrier: number | null;
  barrierEstimated: boolean;
  totalCash: number | null;
  ebitda: number | null;
  interestExpense: number | null;
  interestCoverage: number | null;
  isIndexOrEtf: boolean;
  hasCorporateDebt: boolean;
  provenance: ProvenanceStatus;
}

export interface CreditApiResponse {
  symbol: string;
  range: Range;
  alignedDates: string[];
  yields: {
    irx: (number | null)[]; // 0.25Y decimal annual yield
    fvx: (number | null)[]; // 5Y decimal annual yield
    tnx: (number | null)[]; // 10Y decimal annual yield
    tyx: (number | null)[]; // 30Y decimal annual yield
  };
  yieldProvenance: Record<'irx' | 'fvx' | 'tnx' | 'tyx', ProvenanceStatus>;
  etfCloses: {
    SHY: (number | null)[];
    IEF: (number | null)[];
    TLT: (number | null)[];
    LQD: (number | null)[];
    HYG: (number | null)[];
    GSPC: (number | null)[];
  };
  symbolCloses: (number | null)[];
  lastSymbolPrice: number | null;
  balanceSheet: CreditBalanceSheetSnapshot;
  provenance: ProvenanceStatus;
  fetchedAt: string;
  warnings?: string[];
}
