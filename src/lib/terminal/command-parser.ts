import type { Interval, Range, RegimeFilter, SeriesBasis, WorkspaceId } from '../quant/types';
import type { UniverseId } from '../data/universes';

export interface WorkspaceMeta {
  id: WorkspaceId;
  title: string;
  shortDesc: string;
}

export const WORKSPACE_CATALOG: readonly WorkspaceMeta[] = [
  { id: 'TAPE', title: 'Price Mechanics, Liquidity & Microstructure', shortDesc: 'Price & Liq' },
  { id: 'STAT', title: 'Statistical Diagnostics & Decomposition', shortDesc: 'Diagnostics' },
  { id: 'VOL', title: 'Volatility Models, Drawdowns & Regimes', shortDesc: 'Vol Models' },
  { id: 'EVT', title: 'Extreme Value Theory & Tail Risk', shortDesc: 'Tail Risk' },
  { id: 'OPT', title: 'Derivatives, Skew, GEX & RND', shortDesc: 'Skew & GEX' },
  { id: 'FUND', title: 'Point-in-Time Fundamentals & Catalysts', shortDesc: 'Fundamentals' },
  { id: 'XASSET', title: 'Cross-Asset, Macro & Correlation Matrix', shortDesc: 'Macro' },
  { id: 'FACTOR', title: 'Multi-Factor Attribution & Peer Scorecard', shortDesc: 'Attribution' },
  { id: 'VAL', title: 'Model Validation, VaR Backtest & DM Tests', shortDesc: 'Backtest' },
  { id: 'STRAT', title: 'Multi-Leg Options Strategy Lab', shortDesc: 'Options Lab' },
  { id: 'SYNTH', title: 'Composable Multi-Pane Research Canvas', shortDesc: 'Canvas' },
  { id: 'STRESS', title: 'Portfolio Stress Testing, Crisis Replay & Bootstrap', shortDesc: 'Portfolio' },
  { id: 'ALERT', title: 'Signals, Regime Flips, VaR Breaches & Alerts Engine', shortDesc: 'Signals' },
  { id: 'HEDGE', title: 'Dynamic Delta-Hedging & Gamma Scalping Simulator', shortDesc: 'Delta Hedge' },
  { id: 'PAIRS', title: 'Cointegration, Kalman Hedge Ratios & Structural Breaks', shortDesc: 'Pairs Arb' },
  { id: 'ALLOC', title: 'Portfolio Optimization & Allocation Lab (HRP / ERC / BL)', shortDesc: 'Alloc Lab' },
  { id: 'CREDIT', title: 'Yield Curve, Credit Spreads & Merton Structural Risk', shortDesc: 'Rates/Credit' },
  { id: 'SCRIPT', title: 'Sandboxed Formula Console & Vectorized Backtester', shortDesc: 'Formula Lab' },
  { id: 'SCAN', title: 'Full-Universe Quantitative Screener (NIFTY / NDX / Sectors)', shortDesc: 'Screener' },
  { id: 'BLOTTER', title: 'Trade Blotter, MAE/MFE & Thesis Journal', shortDesc: 'Journal' },
] as const;

export const WORKSPACE_IDS = new Set<WorkspaceId>(WORKSPACE_CATALOG.map((w) => w.id));

export const WORKSPACE_ALIASES: Record<string, WorkspaceId> = {
  TAPE: 'TAPE',
  PRICE: 'TAPE',
  CHART: 'TAPE',
  STAT: 'STAT',
  STATS: 'STAT',
  STATISTICS: 'STAT',
  VOL: 'VOL',
  VOLATILITY: 'VOL',
  GARCH: 'VOL',
  EVT: 'EVT',
  TAIL: 'EVT',
  RISK: 'EVT',
  OPT: 'OPT',
  OPTION: 'OPT',
  OPTIONS: 'OPT',
  SKEW: 'OPT',
  GEXCHAIN: 'OPT',
  FUND: 'FUND',
  FUNDAMENTAL: 'FUND',
  FUNDAMENTALS: 'FUND',
  EARNINGS: 'FUND',
  XASSET: 'XASSET',
  MACRO: 'XASSET',
  CORR: 'XASSET',
  FACTOR: 'FACTOR',
  FACTORS: 'FACTOR',
  ALPHA: 'FACTOR',
  VAL: 'VAL',
  BACKTEST: 'VAL',
  VALIDATION: 'VAL',
  VAR: 'VAL',
  STRAT: 'STRAT',
  STRATEGY: 'STRAT',
  LAB: 'STRAT',
  SYNTH: 'SYNTH',
  CANVAS: 'SYNTH',
  STRESS: 'STRESS',
  PORTFOLIO: 'STRESS',
  BOOKVIEW: 'STRESS',
  CRISIS: 'STRESS',
  ALERT: 'ALERT',
  ALERTS: 'ALERT',
  SIGNAL: 'ALERT',
  SIGNALS: 'ALERT',
  HEDGE: 'HEDGE',
  SCALP: 'HEDGE',
  DELTAHEDGE: 'HEDGE',
  PAIRS: 'PAIRS',
  COINT: 'PAIRS',
  KALMAN: 'PAIRS',
  STATARB: 'PAIRS',
  ALLOC: 'ALLOC',
  HRP: 'ALLOC',
  MVO: 'ALLOC',
  BL: 'ALLOC',
  OPTIMIZE: 'ALLOC',
  CREDIT: 'CREDIT',
  YIELD: 'CREDIT',
  CURVE: 'CREDIT',
  MERTON: 'CREDIT',
  RATES: 'CREDIT',
  SCRIPT: 'SCRIPT',
  CIX: 'SCRIPT',
  FORMULA: 'SCRIPT',
  BACKTESTER: 'SCRIPT',
  SCAN: 'SCAN',
  SCREENER: 'SCAN',
  BLOTTER: 'BLOTTER',
  JOURNAL: 'BLOTTER',
  TRADES: 'BLOTTER',
  LOGBOOK: 'BLOTTER',
};

export const RANGE_TOKEN_MAP: Record<string, Range> = {
  '1D': '1d',
  '5D': '5d',
  '1M': '1mo',
  '1MO': '1mo',
  '3M': '3mo',
  '3MO': '3mo',
  '6M': '6mo',
  '6MO': '6mo',
  '1Y': '1y',
  '2Y': '2y',
  '5Y': '5y',
  '10Y': '10y',
  MAX: 'max',
};

export const INTERVAL_TOKEN_MAP: Record<string, Interval> = {
  '1M': '1m',
  '5M': '5m',
  '15M': '15m',
  '1H': '1h',
  '1D': '1d',
  '1W': '1wk',
  '1WK': '1wk',
  '1MO': '1mo',
};

export const RANGE_DISPLAY_MAP: Record<Range, string> = {
  '1d': '1D',
  '5d': '5D',
  '1mo': '1M',
  '3mo': '3M',
  '6mo': '6M',
  '1y': '1Y',
  '2y': '2Y',
  '5y': '5Y',
  '10y': '10Y',
  max: 'MAX',
};

export const INTERVAL_DISPLAY_MAP: Record<Interval, string> = {
  '1m': '1M',
  '5m': '5M',
  '15m': '15M',
  '1h': '1H',
  '1d': '1D',
  '1wk': '1WK',
  '1mo': '1MO',
};

export const COMMAND_KEYWORDS = [
  'REG',
  'BASIS',
  'BM',
  'RANGE',
  'INT',
  'ADD',
  'BOOK',
  'GEX',
  'RAIL',
  'WL',
  'THEME',
  'PDF',
  'DOSSIER',
  'CSV',
  'SHARE',
  'DIAG',
  'SCAN',
  'MUTE',
  'ACK',
  'COPILOT',
  'MEMO',
  'LOG',
] as const;

export interface TerminalActionItem {
  command: string;
  label: string;
  desc: string;
}

export const QUICK_TERMINAL_ACTIONS: readonly TerminalActionItem[] = [
  { command: 'REG STRESS', label: 'REG STRESS', desc: 'Filter conditioning ribbon to Stress regime' },
  { command: 'REG ALL', label: 'REG ALL', desc: 'Clear volatility regime filter' },
  { command: 'BASIS RES', label: 'BASIS RES', desc: 'Switch to factor-neutral residual returns' },
  { command: 'BM ^NSEI', label: 'BM ^NSEI', desc: 'Set Nifty 50 as active benchmark' },
  { command: 'BM ^GSPC', label: 'BM ^GSPC', desc: 'Set S&P 500 as active benchmark' },
  { command: 'GEX', label: 'GEX', desc: 'Toggle γ-Flip / Call Wall / Put Wall on TAPE' },
  { command: 'WL', label: 'WL', desc: 'Toggle docked Watchlist Rail' },
  { command: 'PDF', label: 'PDF', desc: 'Export Active Workspace Tear-Sheet PDF' },
  { command: 'DOSSIER', label: 'DOSSIER', desc: 'Export 4-page Executive Risk Dossier PDF' },
  { command: 'CSV', label: 'CSV', desc: 'Export Active Workspace CSV' },
  { command: 'SHARE', label: 'SHARE', desc: 'Update URL snapshot and copy share link' },
  { command: 'THEME', label: 'THEME', desc: 'Toggle Dark / Light terminal theme' },
  { command: 'DIAG', label: 'DIAG', desc: 'Open System Diagnostics modal' },
  { command: 'SCRIPT', label: 'SCRIPT', desc: 'Open Formula Console & Backtester' },
  { command: 'SCAN', label: 'SCAN', desc: 'Open Full-Universe Quant Screener' },
  { command: 'SCAN NIFTY', label: 'SCAN NIFTY', desc: 'Open & run NIFTY 50 Screener' },
  { command: 'SCAN NDX', label: 'SCAN NDX', desc: 'Open & run NASDAQ 100 Screener' },
  { command: 'SCAN SECTORS', label: 'SCAN SECTORS', desc: 'Open & run S&P 500 Sectors Screener' },
  { command: 'ALERT SCAN', label: 'ALERT SCAN', desc: 'Run live signal scan across watchlist' },
  { command: 'MUTE', label: 'MUTE', desc: 'Toggle critical alert toast mute' },
  { command: 'ACK', label: 'ACK', desc: 'Mark all alerts read & acknowledged' },
  { command: 'BLOTTER', label: 'BLOTTER', desc: 'Open Trade Blotter & Thesis Journal' },
  { command: 'COPILOT', label: 'COPILOT', desc: 'Toggle context-aware Quant Co-Pilot drawer' },
  { command: 'MEMO', label: 'MEMO', desc: 'Open Co-Pilot & auto-draft risk memo' },
  { command: 'LOG AAPL LONG 100', label: 'LOG <SYM>', desc: 'Log trade into BLOTTER with frozen entry snapshot' },
] as const;

const RESERVED_KEYWORDS = new Set<string>(COMMAND_KEYWORDS);
const TICKER_PATTERN = /^[A-Z0-9^][A-Z0-9.\-^=]{0,15}$/;

export type CommandIntent =
  | 'EMPTY'
  | 'NAVIGATE'
  | 'WORKSPACE'
  | 'SYMBOL'
  | 'SET_REGIME'
  | 'SET_BASIS'
  | 'SET_BENCHMARK'
  | 'SET_RANGE'
  | 'SET_INTERVAL'
  | 'ADD_WATCHLIST'
  | 'BOOK_EQUITY'
  | 'TOGGLE_GEX'
  | 'TOGGLE_RAIL'
  | 'TOGGLE_THEME'
  | 'EXPORT_PDF'
  | 'EXPORT_DOSSIER'
  | 'EXPORT_CSV'
  | 'SHARE_LINK'
  | 'OPEN_DIAG'
  | 'RUN_SCAN'
  | 'TOGGLE_MUTE'
  | 'ACK_ALL'
  | 'TOGGLE_COPILOT'
  | 'DRAFT_MEMO'
  | 'LOG_TRADE'
  | 'UNKNOWN';

export type PreviewPillTone = 'accent' | 'cyan' | 'pos' | 'neg' | 'neutral';

export interface PreviewPill {
  key: string;
  value: string;
  tone: PreviewPillTone;
}

export type ExecuteDescriptor =
  | {
      kind: 'COMPOUND_NAV';
      symbol?: string;
      pairsLeg2?: string;
      allocBasket?: string[];
      scanUniverse?: UniverseId;
      autoRunScan?: boolean;
      workspace?: WorkspaceId;
      range?: Range;
      interval?: Interval;
    }
  | { kind: 'SET_REGIME'; regime: RegimeFilter }
  | { kind: 'SET_BASIS'; basis: SeriesBasis }
  | { kind: 'SET_BENCHMARK'; symbol: string }
  | { kind: 'SET_RANGE'; range: Range }
  | { kind: 'SET_INTERVAL'; interval: Interval }
  | { kind: 'ADD_WATCHLIST'; symbol: string }
  | { kind: 'BOOK_EQUITY'; symbol: string; quantity: number }
  | { kind: 'TOGGLE_GEX' }
  | { kind: 'TOGGLE_RAIL' }
  | { kind: 'TOGGLE_THEME' }
  | { kind: 'EXPORT_PDF' }
  | { kind: 'EXPORT_DOSSIER' }
  | { kind: 'EXPORT_CSV' }
  | { kind: 'SHARE_LINK' }
  | { kind: 'OPEN_DIAG' }
  | { kind: 'RUN_SCAN' }
  | { kind: 'TOGGLE_MUTE' }
  | { kind: 'ACK_ALL' }
  | { kind: 'TOGGLE_COPILOT' }
  | { kind: 'DRAFT_MEMO' }
  | { kind: 'LOG_TRADE'; symbol: string; direction: 'LONG' | 'SHORT'; quantity: number }
  | null;

export interface ParsedCommand {
  raw: string;
  intent: CommandIntent;
  tokens: string[];
  label: string;
  previewPills: PreviewPill[];
  executeDescriptor: ExecuteDescriptor;
  confidence: number;
}

export function isValidTickerToken(token: string): boolean {
  if (!token) return false;
  const upper = token.toUpperCase();
  if (!TICKER_PATTERN.test(upper)) return false;
  // Must contain at least one letter or caret/dot/equals indicator, or be numeric-only HK/JP ticker like 0700.HK
  if (!/[A-Z]/.test(upper)) return false;
  return true;
}

export function resolveWorkspaceAlias(token: string): WorkspaceId | null {
  const upper = token.toUpperCase();
  return WORKSPACE_ALIASES[upper] ?? null;
}

export function resolveRangeToken(token: string): Range | null {
  const upper = token.toUpperCase();
  return RANGE_TOKEN_MAP[upper] ?? null;
}

export function resolveIntervalToken(token: string): Interval | null {
  const upper = token.toUpperCase();
  return INTERVAL_TOKEN_MAP[upper] ?? null;
}

function unknownResult(raw: string, tokens: string[], label = 'Unrecognized command syntax'): ParsedCommand {
  return {
    raw,
    intent: 'UNKNOWN',
    tokens,
    label,
    previewPills: [],
    executeDescriptor: null,
    confidence: 0,
  };
}

/**
 * Deterministic, side-effect-free command parser for the Bloomberg-style Command Palette.
 * Case-insensitive, trimmed, and multi-space safe.
 */
export function parseCommand(raw: string): ParsedCommand {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return {
      raw,
      intent: 'EMPTY',
      tokens: [],
      label: 'Type a ticker, workspace, or command',
      previewPills: [],
      executeDescriptor: null,
      confidence: 0,
    };
  }

  // Strip optional leading slash for /DIAG style commands
  const normalized = cleaned.startsWith('/') && cleaned.length > 1 ? cleaned.slice(1).trim() : cleaned;
  const tokens = normalized.toUpperCase().split(' ').filter(Boolean);
  if (tokens.length === 0) {
    return unknownResult(raw, []);
  }

  const [t0, t1, t2, t3] = tokens;

  // 1. Single-token zero-arg action commands
  if (tokens.length === 1) {
    if (t0 === 'GEX') {
      return {
        raw,
        intent: 'TOGGLE_GEX',
        tokens,
        label: 'Toggle TAPE GEX overlays (γ-Flip / Call Wall / Put Wall)',
        previewPills: [{ key: 'ACT', value: 'TOGGLE GEX', tone: 'cyan' }],
        executeDescriptor: { kind: 'TOGGLE_GEX' },
        confidence: 1,
      };
    }
    if (t0 === 'RAIL' || t0 === 'WL' || t0 === 'WATCHLIST') {
      return {
        raw,
        intent: 'TOGGLE_RAIL',
        tokens,
        label: 'Toggle Watchlist Rail',
        previewPills: [{ key: 'ACT', value: 'WATCHLIST', tone: 'cyan' }],
        executeDescriptor: { kind: 'TOGGLE_RAIL' },
        confidence: 1,
      };
    }
    if (t0 === 'THEME') {
      return {
        raw,
        intent: 'TOGGLE_THEME',
        tokens,
        label: 'Toggle Dark / Light terminal theme',
        previewPills: [{ key: 'ACT', value: 'THEME', tone: 'neutral' }],
        executeDescriptor: { kind: 'TOGGLE_THEME' },
        confidence: 1,
      };
    }
    if (t0 === 'PDF') {
      return {
        raw,
        intent: 'EXPORT_PDF',
        tokens,
        label: 'Export Active Workspace Tear-Sheet PDF',
        previewPills: [{ key: 'EXPORT', value: 'PDF', tone: 'accent' }],
        executeDescriptor: { kind: 'EXPORT_PDF' },
        confidence: 1,
      };
    }
    if (t0 === 'DOSSIER') {
      return {
        raw,
        intent: 'EXPORT_DOSSIER',
        tokens,
        label: 'Export Executive Multi-Workspace Risk Dossier PDF',
        previewPills: [{ key: 'EXPORT', value: 'DOSSIER', tone: 'accent' }],
        executeDescriptor: { kind: 'EXPORT_DOSSIER' },
        confidence: 1,
      };
    }
    if (t0 === 'CSV') {
      return {
        raw,
        intent: 'EXPORT_CSV',
        tokens,
        label: 'Export Active Workspace CSV',
        previewPills: [{ key: 'EXPORT', value: 'CSV', tone: 'pos' }],
        executeDescriptor: { kind: 'EXPORT_CSV' },
        confidence: 1,
      };
    }
    if (t0 === 'SHARE') {
      return {
        raw,
        intent: 'SHARE_LINK',
        tokens,
        label: 'Update URL snapshot and copy share link',
        previewPills: [{ key: 'ACT', value: 'SHARE', tone: 'cyan' }],
        executeDescriptor: { kind: 'SHARE_LINK' },
        confidence: 1,
      };
    }
    if (t0 === 'DIAG' || t0 === 'DIAGNOSTICS') {
      return {
        raw,
        intent: 'OPEN_DIAG',
        tokens,
        label: 'Open System Diagnostics',
        previewPills: [{ key: 'ACT', value: 'DIAG', tone: 'neutral' }],
        executeDescriptor: { kind: 'OPEN_DIAG' },
        confidence: 1,
      };
    }
    if (t0 === 'SCANALERT') {
      return {
        raw,
        intent: 'RUN_SCAN',
        tokens,
        label: 'Run live signal scan now',
        previewPills: [{ key: 'ACT', value: 'ALERT SCAN', tone: 'cyan' }],
        executeDescriptor: { kind: 'RUN_SCAN' },
        confidence: 1,
      };
    }
    if (t0 === 'NIFTY50' || t0 === 'NIFTY') {
      return {
        raw,
        intent: 'WORKSPACE',
        tokens,
        label: 'Open SCAN · NIFTY 50 Universe',
        previewPills: [
          { key: 'WS', value: 'SCAN', tone: 'cyan' },
          { key: 'UNIV', value: 'NIFTY 50', tone: 'accent' },
        ],
        executeDescriptor: { kind: 'COMPOUND_NAV', workspace: 'SCAN', scanUniverse: 'NIFTY50' },
        confidence: 0.99,
      };
    }
    if (t0 === 'NDX' || t0 === 'NASDAQ' || t0 === 'NASDAQ100') {
      return {
        raw,
        intent: 'WORKSPACE',
        tokens,
        label: 'Open SCAN · NASDAQ 100 Universe',
        previewPills: [
          { key: 'WS', value: 'SCAN', tone: 'cyan' },
          { key: 'UNIV', value: 'NDX 100', tone: 'accent' },
        ],
        executeDescriptor: { kind: 'COMPOUND_NAV', workspace: 'SCAN', scanUniverse: 'NASDAQ100' },
        confidence: 0.99,
      };
    }
    if (t0 === 'SECTORS' || t0 === 'SP500') {
      return {
        raw,
        intent: 'WORKSPACE',
        tokens,
        label: 'Open SCAN · S&P 500 Sectors Universe',
        previewPills: [
          { key: 'WS', value: 'SCAN', tone: 'cyan' },
          { key: 'UNIV', value: 'SPX SECTORS', tone: 'accent' },
        ],
        executeDescriptor: { kind: 'COMPOUND_NAV', workspace: 'SCAN', scanUniverse: 'SP500_SECTORS' },
        confidence: 0.99,
      };
    }
    if (t0 === 'MUTE') {
      return {
        raw,
        intent: 'TOGGLE_MUTE',
        tokens,
        label: 'Toggle alert toast mute',
        previewPills: [{ key: 'ACT', value: 'MUTE', tone: 'neutral' }],
        executeDescriptor: { kind: 'TOGGLE_MUTE' },
        confidence: 1,
      };
    }
    if (t0 === 'ACK') {
      return {
        raw,
        intent: 'ACK_ALL',
        tokens,
        label: 'Mark all alerts read & acknowledged',
        previewPills: [{ key: 'ACT', value: 'ACK ALL', tone: 'pos' }],
        executeDescriptor: { kind: 'ACK_ALL' },
        confidence: 1,
      };
    }
    if (t0 === 'COPILOT' || t0 === 'AI' || t0 === 'CHAT' || t0 === 'ANALYST') {
      return {
        raw,
        intent: 'TOGGLE_COPILOT',
        tokens,
        label: 'Toggle Quant Co-Pilot Drawer (Ctrl+J)',
        previewPills: [{ key: 'ACT', value: 'COPILOT', tone: 'cyan' }],
        executeDescriptor: { kind: 'TOGGLE_COPILOT' },
        confidence: 1,
      };
    }
    if (t0 === 'MEMO') {
      return {
        raw,
        intent: 'DRAFT_MEMO',
        tokens,
        label: 'Open Co-Pilot & Draft Institutional Risk Memo',
        previewPills: [
          { key: 'AI', value: 'MEMO', tone: 'accent' },
        ],
        executeDescriptor: { kind: 'DRAFT_MEMO' },
        confidence: 1,
      };
    }

    // Workspace code or alias alone (checked before ticker so e.g. VOL switches workspace, V switches ticker)
    const ws = resolveWorkspaceAlias(t0);
    if (ws) {
      return {
        raw,
        intent: 'WORKSPACE',
        tokens,
        label: `Switch workspace to ${ws}`,
        previewPills: [{ key: 'WS', value: ws, tone: 'accent' }],
        executeDescriptor: { kind: 'COMPOUND_NAV', workspace: ws },
        confidence: 0.98,
      };
    }

    // Standalone reserved command keyword awaiting arguments
    if (RESERVED_KEYWORDS.has(t0)) {
      return unknownResult(raw, tokens, `Enter argument for ${t0}`);
    }

    // Single ticker lookup
    if (isValidTickerToken(t0)) {
      return {
        raw,
        intent: 'SYMBOL',
        tokens,
        label: `Load ticker ${t0}`,
        previewPills: [{ key: 'SYM', value: t0, tone: 'accent' }],
        executeDescriptor: { kind: 'COMPOUND_NAV', symbol: t0 },
        confidence: 0.9,
      };
    }

    return unknownResult(raw, tokens);
  }

  // 1b. Two-token ALERT SCAN & SCAN <UNIVERSE> commands
  if (tokens.length === 2 && t0 === 'ALERT' && t1 === 'SCAN') {
    return {
      raw,
      intent: 'RUN_SCAN',
      tokens,
      label: 'Run live signal scan across watchlist',
      previewPills: [{ key: 'ACT', value: 'ALERT SCAN', tone: 'cyan' }],
      executeDescriptor: { kind: 'RUN_SCAN' },
      confidence: 1,
    };
  }

  if (tokens.length === 2 && (t0 === 'SCAN' || t0 === 'SCREENER')) {
    const univMap: Record<string, { id: UniverseId; label: string }> = {
      NIFTY: { id: 'NIFTY50', label: 'NIFTY 50' },
      NIFTY50: { id: 'NIFTY50', label: 'NIFTY 50' },
      NDX: { id: 'NASDAQ100', label: 'NDX 100' },
      NASDAQ: { id: 'NASDAQ100', label: 'NDX 100' },
      NASDAQ100: { id: 'NASDAQ100', label: 'NDX 100' },
      SECTORS: { id: 'SP500_SECTORS', label: 'SPX SECTORS' },
      SP500: { id: 'SP500_SECTORS', label: 'SPX SECTORS' },
      CUSTOM: { id: 'CUSTOM', label: 'CUSTOM' },
    };
    const match = univMap[t1];
    if (match) {
      return {
        raw,
        intent: 'NAVIGATE',
        tokens,
        label: `Open & scan ${match.label} in SCAN`,
        previewPills: [
          { key: 'WS', value: 'SCAN', tone: 'cyan' },
          { key: 'UNIV', value: match.label, tone: 'accent' },
        ],
        executeDescriptor: {
          kind: 'COMPOUND_NAV',
          workspace: 'SCAN',
          scanUniverse: match.id,
          autoRunScan: true,
        },
        confidence: 1,
      };
    }
  }

  // 2. Global Conditioning & Action Commands with arguments
  if (t0 === 'REG') {
    const rest = tokens.slice(1).join(' ');
    let regime: RegimeFilter | null = null;
    let label = '';
    let tone: PreviewPillTone = 'neutral';
    if (rest === 'ALL') {
      regime = 'ALL';
      label = 'Show all volatility regimes';
      tone = 'neutral';
    } else if (/^[0-7]$/.test(rest)) {
      regime = Number(rest);
      label = `Filter to Regime ${rest}`;
      tone = regime === 0 ? 'pos' : regime >= 3 ? 'neg' : 'cyan';
    } else if (rest === 'LOW' || rest === 'LOW VOL') {
      regime = 0;
      label = 'Filter to Regime 0';
      tone = 'pos';
    } else if (rest === 'NORMAL' || rest === 'NORM') {
      regime = 1;
      label = 'Filter to Regime 1';
      tone = 'cyan';
    } else if (rest === 'STRESS' || rest === 'HIGH' || rest === 'HIGH VOL') {
      regime = 2;
      label = 'Filter to Regime 2';
      tone = 'neg';
    }
    if (regime !== null) {
      const displayVal = regime === 'ALL' ? 'ALL' : String(regime);
      return {
        raw,
        intent: 'SET_REGIME',
        tokens,
        label,
        previewPills: [{ key: 'REG', value: displayVal, tone }],
        executeDescriptor: { kind: 'SET_REGIME', regime },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected REG ALL | 0..7');
  }

  if (t0 === 'BASIS' && tokens.length === 2) {
    if (t1 === 'RAW') {
      return {
        raw,
        intent: 'SET_BASIS',
        tokens,
        label: 'Set return series basis to RAW',
        previewPills: [{ key: 'BASIS', value: 'RAW', tone: 'neutral' }],
        executeDescriptor: { kind: 'SET_BASIS', basis: 'RAW' },
        confidence: 1,
      };
    }
    if (t1 === 'RES' || t1 === 'RESID' || t1 === 'RESIDUAL') {
      return {
        raw,
        intent: 'SET_BASIS',
        tokens,
        label: 'Set return series basis to RESIDUAL (factor-neutral)',
        previewPills: [{ key: 'BASIS', value: 'RESIDUAL', tone: 'cyan' }],
        executeDescriptor: { kind: 'SET_BASIS', basis: 'RESIDUAL' },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected BASIS RAW | RES | RESIDUAL');
  }

  if (t0 === 'BM' && tokens.length === 2) {
    if (isValidTickerToken(t1)) {
      return {
        raw,
        intent: 'SET_BENCHMARK',
        tokens,
        label: `Set active benchmark to ${t1}`,
        previewPills: [{ key: 'BM', value: t1, tone: 'cyan' }],
        executeDescriptor: { kind: 'SET_BENCHMARK', symbol: t1 },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected BM <TICKER>');
  }

  if (t0 === 'RANGE' && tokens.length === 2) {
    const r = resolveRangeToken(t1);
    if (r) {
      return {
        raw,
        intent: 'SET_RANGE',
        tokens,
        label: `Set lookback range to ${RANGE_DISPLAY_MAP[r]}`,
        previewPills: [{ key: 'RANGE', value: RANGE_DISPLAY_MAP[r], tone: 'accent' }],
        executeDescriptor: { kind: 'SET_RANGE', range: r },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected RANGE 1D|5D|1M|3M|6M|1Y|2Y|5Y|10Y|MAX');
  }

  if ((t0 === 'INT' || t0 === 'INTERVAL') && tokens.length === 2) {
    const iv = resolveIntervalToken(t1);
    if (iv) {
      return {
        raw,
        intent: 'SET_INTERVAL',
        tokens,
        label: `Set bar interval to ${INTERVAL_DISPLAY_MAP[iv]}`,
        previewPills: [{ key: 'INT', value: INTERVAL_DISPLAY_MAP[iv], tone: 'cyan' }],
        executeDescriptor: { kind: 'SET_INTERVAL', interval: iv },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected INT 1M|5M|15M|1H|1D|1WK|1MO');
  }

  if (t0 === 'ADD' && tokens.length === 2) {
    if (isValidTickerToken(t1)) {
      return {
        raw,
        intent: 'ADD_WATCHLIST',
        tokens,
        label: `Add ${t1} to active watchlist`,
        previewPills: [
          { key: 'WATCH', value: `ADD ${t1}`, tone: 'pos' },
        ],
        executeDescriptor: { kind: 'ADD_WATCHLIST', symbol: t1 },
        confidence: 1,
      };
    }
    return unknownResult(raw, tokens, 'Expected ADD <TICKER>');
  }

  if (t0 === 'BOOK' && (tokens.length === 2 || tokens.length === 3)) {
    if (!isValidTickerToken(t1)) {
      return unknownResult(raw, tokens, 'Expected BOOK <TICKER> [QTY]');
    }
    let quantity = 100;
    if (t2 !== undefined) {
      const parsedQty = Number(t2);
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        return unknownResult(raw, tokens, 'Quantity must be a positive number');
      }
      quantity = Math.max(1, Math.round(parsedQty));
    }
    return {
      raw,
      intent: 'BOOK_EQUITY',
      tokens,
      label: `Book ${quantity} shares of ${t1} to STRESS portfolio`,
      previewPills: [
        { key: 'BOOK', value: t1, tone: 'pos' },
        { key: 'QTY', value: String(quantity), tone: 'neutral' },
      ],
      executeDescriptor: { kind: 'BOOK_EQUITY', symbol: t1, quantity },
      confidence: 1,
    };
  }

  if (t0 === 'LOG' && tokens.length >= 2 && tokens.length <= 4) {
    if (!isValidTickerToken(t1)) {
      return unknownResult(raw, tokens, 'Expected LOG <TICKER> [LONG|SHORT] [QTY]');
    }
    let direction: 'LONG' | 'SHORT' = 'LONG';
    let quantity = 100;
    if (t2 !== undefined) {
      if (t2 === 'LONG' || t2 === 'SHORT') {
        direction = t2;
        if (t3 !== undefined) {
          const parsedQty = Number(t3);
          if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
            return unknownResult(raw, tokens, 'Quantity must be a positive number');
          }
          quantity = Math.max(1, Math.round(parsedQty));
        }
      } else if (tokens.length === 3) {
        const parsedQty = Number(t2);
        if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
          return unknownResult(raw, tokens, 'Expected LOG <TICKER> [LONG|SHORT] [QTY]');
        }
        quantity = Math.max(1, Math.round(parsedQty));
      } else {
        return unknownResult(raw, tokens, 'Expected LOG <TICKER> [LONG|SHORT] [QTY]');
      }
    }
    return {
      raw,
      intent: 'LOG_TRADE',
      tokens,
      label: `Log ${direction} ${quantity} ${t1} to BLOTTER`,
      previewPills: [
        { key: direction, value: t1, tone: direction === 'LONG' ? 'pos' : 'neg' },
        { key: 'QTY', value: String(quantity), tone: 'neutral' },
      ],
      executeDescriptor: { kind: 'LOG_TRADE', symbol: t1, direction, quantity },
      confidence: 1,
    };
  }

  // 2b. Multi-ticker ALLOC basket command: `ALLOC <SYM1> <SYM2> [SYM3 ...]`
  if (resolveWorkspaceAlias(t0) === 'ALLOC' && tokens.length >= 4 && tokens.length <= 16) {
    const rawSyms = tokens.slice(1);
    const allValid = rawSyms.every((tk) => isValidTickerToken(tk) && !RESERVED_KEYWORDS.has(tk) && !resolveRangeToken(tk));
    if (allValid) {
      const uniqueSyms = Array.from(new Set(rawSyms)).slice(0, 15);
      if (uniqueSyms.length >= 3) {
        return {
          raw,
          intent: 'NAVIGATE',
          tokens,
          label: `Optimize basket (${uniqueSyms.join(', ')}) in ALLOC`,
          previewPills: [
            { key: 'WS', value: 'ALLOC', tone: 'cyan' },
            { key: 'N', value: String(uniqueSyms.length), tone: 'accent' },
          ],
          executeDescriptor: {
            kind: 'COMPOUND_NAV',
            symbol: uniqueSyms[0],
            allocBasket: uniqueSyms,
            workspace: 'ALLOC',
          },
          confidence: 0.99,
        };
      }
    }
  }

  // 3. Two-ticker PAIRS shorthand: `<T1> <T2> PAIRS [RANGE]` or `PAIRS <T1> <T2> [RANGE]`
  if (tokens.length >= 3 && tokens.length <= 4) {
    // Pattern A: `PAIRS <T1> <T2> [RANGE]`
    if (
      resolveWorkspaceAlias(t0) === 'PAIRS' &&
      isValidTickerToken(t1) &&
      !resolveWorkspaceAlias(t1) &&
      !RESERVED_KEYWORDS.has(t1) &&
      isValidTickerToken(t2) &&
      !resolveWorkspaceAlias(t2) &&
      !RESERVED_KEYWORDS.has(t2)
    ) {
      const range = t3 ? resolveRangeToken(t3) : null;
      if (t3 && !range) {
        return unknownResult(raw, tokens, `Invalid range "${t3}"`);
      }
      const pills: PreviewPill[] = [
        { key: 'Y', value: t1, tone: 'accent' },
        { key: 'X', value: t2, tone: 'pos' },
        { key: 'WS', value: 'PAIRS', tone: 'cyan' },
      ];
      if (range) pills.push({ key: 'RANGE', value: RANGE_DISPLAY_MAP[range], tone: 'neutral' });
      return {
        raw,
        intent: 'NAVIGATE',
        tokens,
        label: `Analyze Cointegrated Pair ${t1} / ${t2}${range ? ` · ${RANGE_DISPLAY_MAP[range]}` : ''}`,
        previewPills: pills,
        executeDescriptor: {
          kind: 'COMPOUND_NAV',
          symbol: t1,
          pairsLeg2: t2,
          workspace: 'PAIRS',
          ...(range ? { range } : {}),
        },
        confidence: 0.99,
      };
    }

    // Pattern B: `<T1> <T2> PAIRS [RANGE]`
    if (
      !RESERVED_KEYWORDS.has(t0) &&
      isValidTickerToken(t0) &&
      !resolveWorkspaceAlias(t0) &&
      isValidTickerToken(t1) &&
      !resolveWorkspaceAlias(t1) &&
      !RESERVED_KEYWORDS.has(t1) &&
      resolveWorkspaceAlias(t2) === 'PAIRS'
    ) {
      const range = t3 ? resolveRangeToken(t3) : null;
      if (t3 && !range) {
        return unknownResult(raw, tokens, `Invalid range "${t3}"`);
      }
      const pills: PreviewPill[] = [
        { key: 'Y', value: t0, tone: 'accent' },
        { key: 'X', value: t1, tone: 'pos' },
        { key: 'WS', value: 'PAIRS', tone: 'cyan' },
      ];
      if (range) pills.push({ key: 'RANGE', value: RANGE_DISPLAY_MAP[range], tone: 'neutral' });
      return {
        raw,
        intent: 'NAVIGATE',
        tokens,
        label: `Analyze Cointegrated Pair ${t0} / ${t1}${range ? ` · ${RANGE_DISPLAY_MAP[range]}` : ''}`,
        previewPills: pills,
        executeDescriptor: {
          kind: 'COMPOUND_NAV',
          symbol: t0,
          pairsLeg2: t1,
          workspace: 'PAIRS',
          ...(range ? { range } : {}),
        },
        confidence: 0.99,
      };
    }
  }

  // 4. Compound Navigation: <TICKER> <WORKSPACE> [RANGE] [INTERVAL]
  if (tokens.length >= 2 && tokens.length <= 4 && !RESERVED_KEYWORDS.has(t0)) {
    const ws = resolveWorkspaceAlias(t1);
    if (isValidTickerToken(t0) && ws) {
      const range = t2 ? resolveRangeToken(t2) : null;
      const interval = t3 ? resolveIntervalToken(t3) : null;

      if (t2 && !range) {
        return unknownResult(raw, tokens, `Invalid range "${t2}"`);
      }
      if (t3 && !interval) {
        return unknownResult(raw, tokens, `Invalid interval "${t3}"`);
      }

      const pills: PreviewPill[] = [
        { key: 'SYM', value: t0, tone: 'accent' },
        { key: 'WS', value: ws, tone: 'cyan' },
      ];
      if (range) pills.push({ key: 'RANGE', value: RANGE_DISPLAY_MAP[range], tone: 'neutral' });
      if (interval) pills.push({ key: 'INT', value: INTERVAL_DISPLAY_MAP[interval], tone: 'neutral' });

      const parts = [t0, ws];
      if (range) parts.push(RANGE_DISPLAY_MAP[range]);
      if (interval) parts.push(INTERVAL_DISPLAY_MAP[interval]);

      return {
        raw,
        intent: 'NAVIGATE',
        tokens,
        label: `Open ${parts.join(' · ')}`,
        previewPills: pills,
        executeDescriptor: {
          kind: 'COMPOUND_NAV',
          symbol: t0,
          workspace: ws,
          ...(range ? { range } : {}),
          ...(interval ? { interval } : {}),
        },
        confidence: tokens.length === 4 ? 1 : tokens.length === 3 ? 0.99 : 0.97,
      };
    }

    // Also allow <WORKSPACE> <RANGE> [INTERVAL] shorthand on active ticker
    const leadingWs = resolveWorkspaceAlias(t0);
    if (leadingWs && tokens.length <= 3) {
      const range = resolveRangeToken(t1);
      const interval = t2 ? resolveIntervalToken(t2) : null;
      if (range && (!t2 || interval)) {
        const pills: PreviewPill[] = [
          { key: 'WS', value: leadingWs, tone: 'cyan' },
          { key: 'RANGE', value: RANGE_DISPLAY_MAP[range], tone: 'neutral' },
        ];
        if (interval) pills.push({ key: 'INT', value: INTERVAL_DISPLAY_MAP[interval], tone: 'neutral' });
        return {
          raw,
          intent: 'NAVIGATE',
          tokens,
          label: `Switch to ${leadingWs} · ${RANGE_DISPLAY_MAP[range]}${interval ? ` · ${INTERVAL_DISPLAY_MAP[interval]}` : ''}`,
          previewPills: pills,
          executeDescriptor: {
            kind: 'COMPOUND_NAV',
            workspace: leadingWs,
            range,
            ...(interval ? { interval } : {}),
          },
          confidence: 0.95,
        };
      }
    }
  }

  return unknownResult(raw, tokens);
}

/**
 * Computes deterministic Tab-completion candidates for the active token in the command input.
 * Returns full replacement strings ending with a trailing space for seamless chaining.
 */
export function getTabCompletions(raw: string, knownSymbols: string[] = []): string[] {
  const hasTrailingSpace = /\s$/.test(raw);
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  const parts = trimmed ? trimmed.split(' ') : [];
  const prefixTokens = hasTrailingSpace ? parts.map((t) => t.toUpperCase()) : parts.slice(0, -1).map((t) => t.toUpperCase());
  const current = hasTrailingSpace ? '' : (parts[parts.length - 1] ?? '').toUpperCase();

  const dedupeSymbols = Array.from(new Set(knownSymbols.map((s) => s.toUpperCase()).filter(Boolean)));
  const wsCodes = WORKSPACE_CATALOG.map((w) => w.id);
  const rangeCodes = ['1D', '5D', '1M', '3M', '6M', '1Y', '2Y', '5Y', '10Y', 'MAX'];
  const intervalCodes = ['1M', '5M', '15M', '1H', '1D', '1WK', '1MO'];

  let candidates: string[] = [];

  if (prefixTokens.length === 0) {
    // First token: keywords, workspace codes, and known symbols
    const pool = [...dedupeSymbols, ...wsCodes, ...COMMAND_KEYWORDS];
    candidates = current
      ? pool.filter((item) => item.startsWith(current))
      : [...wsCodes.slice(0, 6), ...COMMAND_KEYWORDS.slice(0, 6)];
  } else if (prefixTokens.length === 1) {
    const first = prefixTokens[0];
    if (first === 'REG') {
      candidates = ['ALL', 'LOW', 'NORMAL', 'STRESS'].filter((x) => x.startsWith(current));
    } else if (first === 'BASIS') {
      candidates = ['RAW', 'RES', 'RESIDUAL'].filter((x) => x.startsWith(current));
    } else if (first === 'BM' || first === 'ADD' || first === 'BOOK') {
      candidates = dedupeSymbols.filter((x) => x.startsWith(current));
    } else if (first === 'RANGE') {
      candidates = rangeCodes.filter((x) => x.startsWith(current));
    } else if (first === 'INT') {
      candidates = intervalCodes.filter((x) => x.startsWith(current));
    } else if (isValidTickerToken(first) && !resolveWorkspaceAlias(first)) {
      // After a ticker, complete workspaces (exact code first, then alias match)
      const exact = wsCodes.filter((w) => w.startsWith(current));
      const byAlias = Object.entries(WORKSPACE_ALIASES)
        .filter(([alias]) => alias.startsWith(current))
        .map(([, id]) => id);
      candidates = [...exact, ...byAlias];
    } else if (first === 'SCAN' || first === 'SCREENER') {
      candidates = ['NIFTY', 'NIFTY50', 'NDX', 'NASDAQ', 'SECTORS', 'SP500', 'CUSTOM'].filter((x) =>
        x.startsWith(current),
      );
    } else if (first === 'ALERT') {
      candidates = ['SCAN', ...rangeCodes].filter((x) => x.startsWith(current));
    } else if (resolveWorkspaceAlias(first) === 'PAIRS') {
      candidates = [
        ...dedupeSymbols.filter((x) => x.startsWith(current)),
        ...rangeCodes.filter((x) => x.startsWith(current)),
      ];
    } else if (resolveWorkspaceAlias(first)) {
      candidates = rangeCodes.filter((x) => x.startsWith(current));
    }
  } else if (prefixTokens.length === 2) {
    const first = prefixTokens[0];
    const second = prefixTokens[1];
    if (first === 'BOOK') {
      candidates = ['50', '100', '250', '500'].filter((x) => x.startsWith(current));
    } else if (resolveWorkspaceAlias(first) === 'PAIRS') {
      candidates = dedupeSymbols.filter((x) => x !== second && x.startsWith(current));
    } else if (resolveWorkspaceAlias(second)) {
      candidates = rangeCodes.filter((x) => x.startsWith(current));
    } else if (isValidTickerToken(first) && isValidTickerToken(second) && !resolveWorkspaceAlias(second)) {
      candidates = ['PAIRS'].filter((x) => x.startsWith(current));
    } else if (resolveWorkspaceAlias(first) && resolveRangeToken(second)) {
      candidates = intervalCodes.filter((x) => x.startsWith(current));
    }
  } else if (prefixTokens.length === 3) {
    const first = prefixTokens[0];
    const second = prefixTokens[1];
    const third = prefixTokens[2];
    if (resolveWorkspaceAlias(second) && resolveRangeToken(third)) {
      candidates = intervalCodes.filter((x) => x.startsWith(current));
    } else if (resolveWorkspaceAlias(first) === 'PAIRS' || resolveWorkspaceAlias(third) === 'PAIRS') {
      candidates = rangeCodes.filter((x) => x.startsWith(current));
    }
  }

  const unique = Array.from(new Set(candidates));
  const prefix = prefixTokens.length > 0 ? `${prefixTokens.join(' ')} ` : '';
  return unique.map((c) => `${prefix}${c} `);
}
