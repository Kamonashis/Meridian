import type {
  PinnedCopilotMemo,
  QuantStoreState,
  WatchlistGroup,
  WatchlistSort,
  AlertConfig,
} from '../../stores/quant-store';
import type {
  Interval,
  PortfolioPosition,
  PriceMode,
  Range,
  RegimeFilter,
  SeriesBasis,
  ThemeMode,
  WorkspaceId,
} from '../quant/types';
import type { AlertRule, AlertRuleScope, AlertSeverity, SignalRuleType } from '../quant/signals';
import type { SavedScript } from '../quant/script-engine';
import type { UniverseId } from '../data/universes';
import type { BlotterTrade } from '../quant/blotter';
import type { NavHistoryEntry } from '../terminal/workspace-flow';
import {
  SYMBOL_SAFE_RE,
  VALID_INTERVALS,
  VALID_PRICE_MODES,
  VALID_RANGES,
  VALID_WORKSPACES,
  isValidPortfolioPosition,
} from './csv-export';
import type { HrpLinkage, ShrinkageTarget } from '../quant/allocation';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WATCHLIST_SYM_RE = /^[A-Z0-9^][A-Z0-9.\-^=]{0,15}$/;

export interface AlephBackupBundleCounts {
  watchlists: number;
  symbols: number;
  alertRules: number;
  savedScripts: number;
  blotterTrades: number;
  portfolioPositions: number;
  recentCommands: number;
  navHistory: number;
  hasPinnedMemo: boolean;
}

export interface AlephBackupBundleData {
  // Active workspace context
  symbol: string;
  workspace: WorkspaceId;
  range: Range;
  interval: Interval;
  priceMode: PriceMode;
  theme: ThemeMode;
  benchmark: string;
  peers: string[];
  factorPeers: string[];
  regimeCount: number;
  regimeFilter: RegimeFilter;
  seriesBasis: SeriesBasis;
  showOptionsLevelsOnTape: boolean;
  activeCrisisId: string;
  customCrisisWindow: { start: string; end: string };
  // Watchlists & preferences
  watchlistGroups: WatchlistGroup[];
  activeWatchlistGroupId: string;
  watchlistSort: WatchlistSort;
  recentCommands: string[];
  navHistory: NavHistoryEntry[];
  // Alerts, scripts, trades, portfolio, notes
  alertRules: AlertRule[];
  alertConfig: AlertConfig;
  savedScripts: SavedScript[];
  activeScriptId: string;
  blotterTrades: BlotterTrade[];
  portfolioPositions: PortfolioPosition[];
  pinnedCopilotMemo: PinnedCopilotMemo | null;
  // Workspace tool configs
  pairsLeg2: string;
  pairsBasis: 'log' | 'level';
  pairsEngine: 'kalman' | 'rolling_ols';
  pairsKalmanDelta: number;
  allocBasket: string[];
  allocLinkage: HrpLinkage;
  allocShrinkage: ShrinkageTarget;
  allocCap: number;
  creditHorizon: 1 | 2 | 5;
  scanUniverse: UniverseId;
}

export interface AlephBackupBundle {
  format: 'aleph-backup-bundle';
  version: 1;
  exportedAt: string;
  counts: AlephBackupBundleCounts;
  data: AlephBackupBundleData;
}

function countSymbols(groups: WatchlistGroup[]): number {
  const unique = new Set<string>();
  for (const g of groups) {
    for (const s of g.symbols) {
      unique.add(s.toUpperCase());
    }
  }
  return unique.size;
}

export function buildBackupBundle(state: QuantStoreState): AlephBackupBundle {
  const data: AlephBackupBundleData = {
    symbol: state.symbol,
    workspace: state.workspace,
    range: state.range,
    interval: state.interval,
    priceMode: state.priceMode,
    theme: state.theme,
    benchmark: state.benchmark,
    peers: [...state.peers],
    factorPeers: [...state.factorPeers],
    regimeCount: state.regimeCount,
    regimeFilter: state.regimeFilter,
    seriesBasis: state.seriesBasis,
    showOptionsLevelsOnTape: state.showOptionsLevelsOnTape,
    activeCrisisId: state.activeCrisisId,
    customCrisisWindow: { ...state.customCrisisWindow },
    watchlistGroups: state.watchlistGroups.map((g) => ({
      id: g.id,
      name: g.name,
      symbols: [...g.symbols],
    })),
    activeWatchlistGroupId: state.activeWatchlistGroupId,
    watchlistSort: { ...state.watchlistSort },
    recentCommands: [...state.recentCommands],
    navHistory: state.navHistory.map((h) => ({ ...h })),
    alertRules: state.alertRules.map((r) => ({ ...r, params: { ...r.params } })),
    alertConfig: { ...state.alertConfig },
    savedScripts: state.savedScripts.map((s) => ({ ...s })),
    activeScriptId: state.activeScriptId,
    blotterTrades: state.blotterTrades.map((t) => ({
      ...t,
      tags: [...t.tags],
      entrySnapshot: { ...t.entrySnapshot },
    })),
    portfolioPositions: state.portfolioPositions.map((p) => ({ ...p })),
    pinnedCopilotMemo: state.pinnedCopilotMemo ? { ...state.pinnedCopilotMemo } : null,
    pairsLeg2: state.pairsLeg2,
    pairsBasis: state.pairsBasis,
    pairsEngine: state.pairsEngine,
    pairsKalmanDelta: state.pairsKalmanDelta,
    allocBasket: [...state.allocBasket],
    allocLinkage: state.allocConfig.linkage,
    allocShrinkage: state.allocConfig.shrinkageTarget,
    allocCap: state.allocConfig.maxWeightCap,
    creditHorizon: state.creditConfig.horizonYears,
    scanUniverse: state.scanUniverse,
  };

  return {
    format: 'aleph-backup-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      watchlists: data.watchlistGroups.length,
      symbols: countSymbols(data.watchlistGroups),
      alertRules: data.alertRules.length,
      savedScripts: data.savedScripts.length,
      blotterTrades: data.blotterTrades.length,
      portfolioPositions: data.portfolioPositions.length,
      recentCommands: data.recentCommands.length,
      navHistory: data.navHistory.length,
      hasPinnedMemo: Boolean(data.pinnedCopilotMemo),
    },
    data,
  };
}

export function formatBackupRestoreSummary(counts: AlephBackupBundleCounts): string {
  const parts = [
    `${counts.watchlists} list${counts.watchlists === 1 ? '' : 's'} (${counts.symbols} sym)`,
    `${counts.alertRules} rule${counts.alertRules === 1 ? '' : 's'}`,
    `${counts.savedScripts} script${counts.savedScripts === 1 ? '' : 's'}`,
    `${counts.blotterTrades} trade${counts.blotterTrades === 1 ? '' : 's'}`,
    `${counts.portfolioPositions} pos`,
  ];
  if (counts.hasPinnedMemo) parts.push('memo');
  return parts.join(' · ');
}

function sanitizeWatchlistGroups(raw: unknown): WatchlistGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const groups: WatchlistGroup[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const g = item as Record<string, unknown>;
    if (typeof g.id !== 'string' || typeof g.name !== 'string' || !Array.isArray(g.symbols)) continue;
    const id = g.id.trim().slice(0, 40);
    const name = g.name.trim().slice(0, 20);
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    const symbols = Array.from(
      new Set(
        g.symbols
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => WATCHLIST_SYM_RE.test(s)),
      ),
    ).slice(0, 30);
    groups.push({ id, name, symbols });
    if (groups.length >= 12) break;
  }
  return groups.length > 0 ? groups : undefined;
}

function sanitizeAlertRules(raw: unknown): AlertRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const validTypes = new Set<SignalRuleType>(['REGIME_FLIP', 'VAR_BREACH', 'VRP_EXTREME', 'ZERO_GAMMA_CROSS', 'CUSTOM_SCRIPT']);
  const validScopes = new Set<AlertRuleScope>(['ACTIVE_WATCHLIST', 'ALL_WATCHLISTS', 'SYMBOL']);
  const validSevs = new Set<AlertSeverity>(['CRITICAL', 'WARNING', 'INFO']);
  const cleaned: AlertRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (
      typeof r.id !== 'string' || r.id.length > 80 ||
      typeof r.name !== 'string' || r.name.length > 100 ||
      typeof r.enabled !== 'boolean' ||
      typeof r.scope !== 'string' || !validScopes.has(r.scope as AlertRuleScope) ||
      typeof r.type !== 'string' || !validTypes.has(r.type as SignalRuleType) ||
      typeof r.severity !== 'string' || !validSevs.has(r.severity as AlertSeverity) ||
      typeof r.cooldownHours !== 'number' || !Number.isFinite(r.cooldownHours) || r.cooldownHours < 0 || r.cooldownHours > 720 ||
      !r.params || typeof r.params !== 'object'
    ) continue;
    cleaned.push({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      scope: r.scope as AlertRuleScope,
      symbol: typeof r.symbol === 'string' && SYMBOL_SAFE_RE.test(r.symbol.trim().toUpperCase())
        ? r.symbol.trim().toUpperCase()
        : undefined,
      type: r.type as SignalRuleType,
      params: r.params as AlertRule['params'],
      severity: r.severity as AlertSeverity,
      cooldownHours: r.cooldownHours,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
    });
    if (cleaned.length >= 60) break;
  }
  return cleaned;
}

function sanitizeAlertConfig(raw: unknown): Partial<AlertConfig> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const c = raw as Record<string, unknown>;
  const out: Partial<AlertConfig> = {};
  if (c.autoScanMinutes === 0 || c.autoScanMinutes === 5 || c.autoScanMinutes === 15 || c.autoScanMinutes === 30) {
    out.autoScanMinutes = c.autoScanMinutes;
  }
  if (typeof c.includeOptions === 'boolean') out.includeOptions = c.includeOptions;
  if (typeof c.muted === 'boolean') out.muted = c.muted;
  if (typeof c.browserNotifications === 'boolean') out.browserNotifications = c.browserNotifications;
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeSavedScripts(raw: unknown): SavedScript[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: SavedScript[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (
      typeof s.id === 'string' && s.id.length <= 80 &&
      typeof s.name === 'string' && s.name.length <= 100 &&
      typeof s.formula === 'string' && s.formula.length <= 1000
    ) {
      cleaned.push({
        id: s.id,
        name: s.name,
        formula: s.formula,
        description: typeof s.description === 'string' ? s.description.slice(0, 300) : undefined,
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
      });
    }
    if (cleaned.length >= 50) break;
  }
  return cleaned;
}

function sanitizeBlotterTrades(raw: unknown): BlotterTrade[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid: BlotterTrade[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    if (
      typeof t.id === 'string' && t.id.length <= 80 &&
      typeof t.symbol === 'string' && SYMBOL_SAFE_RE.test(t.symbol.trim().toUpperCase()) &&
      (t.direction === 'LONG' || t.direction === 'SHORT') &&
      (t.status === 'OPEN' || t.status === 'CLOSED') &&
      typeof t.quantity === 'number' && Number.isFinite(t.quantity) && t.quantity > 0 &&
      typeof t.entryPrice === 'number' && Number.isFinite(t.entryPrice) && t.entryPrice > 0 &&
      typeof t.entryDate === 'string' && ISO_DATE_RE.test(t.entryDate) &&
      t.entrySnapshot && typeof t.entrySnapshot === 'object'
    ) {
      valid.push({
        ...(item as BlotterTrade),
        symbol: t.symbol.trim().toUpperCase(),
        tags: Array.isArray(t.tags)
          ? t.tags.filter((x): x is string => typeof x === 'string').slice(0, 12)
          : [],
      });
    }
    if (valid.length >= 200) break;
  }
  return valid;
}

function sanitizeNavHistory(raw: unknown): NavHistoryEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: NavHistoryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const h = item as Record<string, unknown>;
    if (
      typeof h.symbol === 'string' && SYMBOL_SAFE_RE.test(h.symbol.trim().toUpperCase()) &&
      typeof h.workspace === 'string' && VALID_WORKSPACES.has(h.workspace as WorkspaceId) &&
      typeof h.range === 'string' && VALID_RANGES.has(h.range as Range) &&
      typeof h.ts === 'number' && Number.isFinite(h.ts)
    ) {
      out.push({
        symbol: h.symbol.trim().toUpperCase(),
        workspace: h.workspace as WorkspaceId,
        range: h.range as Range,
        ts: h.ts,
      });
    }
    if (out.length >= 30) break;
  }
  return out;
}

export interface ParsedBackupBundleResult {
  data: Partial<AlephBackupBundleData> | null;
  counts: AlephBackupBundleCounts | null;
  error: string | null;
}

export function parseAndValidateBackupBundle(rawJson: string): ParsedBackupBundleResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { data: null, counts: null, error: 'Invalid JSON backup file.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { data: null, counts: null, error: 'Backup root must be a JSON object.' };
  }

  const root = parsed as Record<string, unknown>;
  if (root.format !== 'aleph-backup-bundle') {
    return {
      data: null,
      counts: null,
      error: 'File is not an Aleph backup bundle. Use Load JSON for single workspace snapshots.',
    };
  }
  if (root.version !== 1) {
    return { data: null, counts: null, error: `Unsupported backup bundle version (${String(root.version)}).` };
  }
  if (!root.data || typeof root.data !== 'object') {
    return { data: null, counts: null, error: 'Backup bundle is missing its data payload.' };
  }

  const d = root.data as Record<string, unknown>;
  const out: Partial<AlephBackupBundleData> = {};

  if (typeof d.symbol === 'string' && SYMBOL_SAFE_RE.test(d.symbol.trim().toUpperCase())) {
    out.symbol = d.symbol.trim().toUpperCase();
  }
  if (typeof d.workspace === 'string' && VALID_WORKSPACES.has(d.workspace as WorkspaceId)) {
    out.workspace = d.workspace as WorkspaceId;
  }
  if (typeof d.range === 'string' && VALID_RANGES.has(d.range as Range)) {
    out.range = d.range as Range;
  }
  if (typeof d.interval === 'string' && VALID_INTERVALS.has(d.interval as Interval)) {
    out.interval = d.interval as Interval;
  }
  if (typeof d.priceMode === 'string' && VALID_PRICE_MODES.has(d.priceMode as PriceMode)) {
    out.priceMode = d.priceMode as PriceMode;
  }
  if (d.theme === 'dark' || d.theme === 'light') {
    out.theme = d.theme;
  }
  if (typeof d.benchmark === 'string' && SYMBOL_SAFE_RE.test(d.benchmark.trim().toUpperCase())) {
    out.benchmark = d.benchmark.trim().toUpperCase();
  }
  if (Array.isArray(d.peers)) {
    out.peers = d.peers
      .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
      .map((s) => s.trim().toUpperCase())
      .slice(0, 8);
  }
  if (Array.isArray(d.factorPeers)) {
    out.factorPeers = d.factorPeers
      .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
      .map((s) => s.trim().toUpperCase())
      .slice(0, 6);
  }
  if (typeof d.regimeCount === 'number' && Number.isFinite(d.regimeCount)) {
    out.regimeCount = Math.max(2, Math.min(8, Math.round(d.regimeCount)));
  }
  if (d.regimeFilter === 'ALL' || (typeof d.regimeFilter === 'number' && d.regimeFilter >= 0 && d.regimeFilter <= 7)) {
    out.regimeFilter = d.regimeFilter as RegimeFilter;
  }
  if (d.seriesBasis === 'RAW' || d.seriesBasis === 'RESIDUAL') {
    out.seriesBasis = d.seriesBasis;
  }
  if (typeof d.showOptionsLevelsOnTape === 'boolean') {
    out.showOptionsLevelsOnTape = d.showOptionsLevelsOnTape;
  }
  if (typeof d.activeCrisisId === 'string' && d.activeCrisisId.length <= 40) {
    out.activeCrisisId = d.activeCrisisId;
  }
  if (d.customCrisisWindow && typeof d.customCrisisWindow === 'object') {
    const cw = d.customCrisisWindow as Record<string, unknown>;
    if (
      typeof cw.start === 'string' && ISO_DATE_RE.test(cw.start) &&
      typeof cw.end === 'string' && ISO_DATE_RE.test(cw.end) &&
      cw.start < cw.end
    ) {
      out.customCrisisWindow = { start: cw.start, end: cw.end };
    }
  }

  const groups = sanitizeWatchlistGroups(d.watchlistGroups);
  if (groups) out.watchlistGroups = groups;
  if (typeof d.activeWatchlistGroupId === 'string' && d.activeWatchlistGroupId.trim()) {
    out.activeWatchlistGroupId = d.activeWatchlistGroupId.trim().slice(0, 40);
  }
  if (d.watchlistSort && typeof d.watchlistSort === 'object') {
    const ws = d.watchlistSort as Record<string, unknown>;
    if (
      (ws.key === 'MANUAL' || ws.key === 'SYMBOL' || ws.key === 'CHG' || ws.key === 'VOL') &&
      (ws.dir === 'ASC' || ws.dir === 'DESC')
    ) {
      out.watchlistSort = { key: ws.key, dir: ws.dir };
    }
  }
  if (Array.isArray(d.recentCommands)) {
    out.recentCommands = d.recentCommands
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 80))
      .slice(0, 12);
  }

  const navHistory = sanitizeNavHistory(d.navHistory);
  if (navHistory) out.navHistory = navHistory;

  const alertRules = sanitizeAlertRules(d.alertRules);
  if (alertRules) out.alertRules = alertRules;

  const alertConfig = sanitizeAlertConfig(d.alertConfig);
  if (alertConfig) out.alertConfig = alertConfig as AlertConfig;

  const savedScripts = sanitizeSavedScripts(d.savedScripts);
  if (savedScripts) out.savedScripts = savedScripts;
  if (typeof d.activeScriptId === 'string' && d.activeScriptId.length <= 80) {
    out.activeScriptId = d.activeScriptId;
  }

  const blotterTrades = sanitizeBlotterTrades(d.blotterTrades);
  if (blotterTrades) out.blotterTrades = blotterTrades;

  if (Array.isArray(d.portfolioPositions)) {
    out.portfolioPositions = d.portfolioPositions.filter(isValidPortfolioPosition).slice(0, 50);
  }

  if (d.pinnedCopilotMemo === null) {
    out.pinnedCopilotMemo = null;
  } else if (d.pinnedCopilotMemo && typeof d.pinnedCopilotMemo === 'object') {
    const m = d.pinnedCopilotMemo as Record<string, unknown>;
    if (typeof m.content === 'string' && m.content.trim().length > 0) {
      out.pinnedCopilotMemo = {
        content: m.content.slice(0, 8000),
        symbol: typeof m.symbol === 'string' ? m.symbol.slice(0, 16) : 'AAPL',
        workspace: VALID_WORKSPACES.has(m.workspace as WorkspaceId) ? (m.workspace as WorkspaceId) : 'TAPE',
        pinnedAt: typeof m.pinnedAt === 'string' ? m.pinnedAt : new Date().toISOString(),
        model: typeof m.model === 'string' ? m.model.slice(0, 64) : undefined,
      };
    }
  }

  if (typeof d.pairsLeg2 === 'string' && SYMBOL_SAFE_RE.test(d.pairsLeg2.trim().toUpperCase())) {
    out.pairsLeg2 = d.pairsLeg2.trim().toUpperCase();
  }
  if (d.pairsBasis === 'log' || d.pairsBasis === 'level') out.pairsBasis = d.pairsBasis;
  if (d.pairsEngine === 'kalman' || d.pairsEngine === 'rolling_ols') out.pairsEngine = d.pairsEngine;
  if (typeof d.pairsKalmanDelta === 'number' && Number.isFinite(d.pairsKalmanDelta) && d.pairsKalmanDelta > 0 && d.pairsKalmanDelta <= 0.05) {
    out.pairsKalmanDelta = d.pairsKalmanDelta;
  }
  if (Array.isArray(d.allocBasket)) {
    const cleaned = Array.from(
      new Set(
        d.allocBasket
          .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
          .map((s) => s.trim().toUpperCase()),
      ),
    ).slice(0, 15);
    if (cleaned.length >= 3) out.allocBasket = cleaned;
  }
  if (d.allocLinkage === 'single' || d.allocLinkage === 'average' || d.allocLinkage === 'ward') {
    out.allocLinkage = d.allocLinkage;
  }
  if (d.allocShrinkage === 'constant_corr' || d.allocShrinkage === 'scaled_identity') {
    out.allocShrinkage = d.allocShrinkage;
  }
  if (typeof d.allocCap === 'number' && Number.isFinite(d.allocCap) && d.allocCap >= 0.15 && d.allocCap <= 1.0) {
    out.allocCap = d.allocCap;
  }
  if (d.creditHorizon === 1 || d.creditHorizon === 2 || d.creditHorizon === 5) {
    out.creditHorizon = d.creditHorizon;
  }
  if (
    d.scanUniverse === 'NIFTY50' ||
    d.scanUniverse === 'NASDAQ100' ||
    d.scanUniverse === 'SP500_SECTORS' ||
    d.scanUniverse === 'CUSTOM'
  ) {
    out.scanUniverse = d.scanUniverse;
  }

  const finalGroups = out.watchlistGroups ?? [];
  const counts: AlephBackupBundleCounts = {
    watchlists: finalGroups.length,
    symbols: countSymbols(finalGroups),
    alertRules: out.alertRules?.length ?? 0,
    savedScripts: out.savedScripts?.length ?? 0,
    blotterTrades: out.blotterTrades?.length ?? 0,
    portfolioPositions: out.portfolioPositions?.length ?? 0,
    recentCommands: out.recentCommands?.length ?? 0,
    navHistory: out.navHistory?.length ?? 0,
    hasPinnedMemo: Boolean(out.pinnedCopilotMemo),
  };

  return { data: out, counts, error: null };
}
