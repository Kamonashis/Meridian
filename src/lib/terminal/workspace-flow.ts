import type { Range, WorkspaceId } from '../quant/types';

export interface NavHistoryEntry {
  symbol: string;
  workspace: WorkspaceId;
  range: Range;
  ts: number;
}

export interface FlowJumpLink {
  id: WorkspaceId;
  label: string;
  hint: string;
}

/**
 * Curated cross-workspace research jump links ordered by the natural daily
 * workflow from each active workspace. All links preserve the active symbol
 * and timeframe unless overridden.
 */
export const WORKSPACE_FLOW_LINKS: Record<WorkspaceId, FlowJumpLink[]> = {
  TAPE: [
    { id: 'OPT', label: 'OPT', hint: 'Skew, term structure & GEX walls' },
    { id: 'VOL', label: 'VOL', hint: 'GARCH & realized-vs-implied volatility' },
    { id: 'FUND', label: 'FUND', hint: 'Earnings, valuation & quality' },
    { id: 'XASSET', label: 'XASSET', hint: 'Macro correlation & rolling beta' },
    { id: 'STRESS', label: 'STRESS', hint: 'Portfolio shock & VaR impact' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Trade journal & excursion' },
  ],
  STAT: [
    { id: 'TAPE', label: 'TAPE', hint: 'Price tape & liquidity' },
    { id: 'VOL', label: 'VOL', hint: 'GARCH regime volatility models' },
    { id: 'EVT', label: 'EVT', hint: 'Extreme value tail risk & VaR' },
    { id: 'PAIRS', label: 'PAIRS', hint: 'Cointegration & Kalman spread' },
    { id: 'VAL', label: 'VAL', hint: 'Out-of-sample backtest validation' },
    { id: 'SCRIPT', label: 'SCRIPT', hint: 'Custom formula & signal lab' },
  ],
  VOL: [
    { id: 'OPT', label: 'OPT', hint: 'Implied skew & gamma surface' },
    { id: 'EVT', label: 'EVT', hint: 'Tail-risk GPD & expected shortfall' },
    { id: 'HEDGE', label: 'HEDGE', hint: 'Delta-scalp hedging simulator' },
    { id: 'STRAT', label: 'STRAT', hint: 'Options strategy payoff lab' },
    { id: 'VAL', label: 'VAL', hint: 'Vol forecast horserace' },
    { id: 'TAPE', label: 'TAPE', hint: 'Price tape & GEX overlays' },
  ],
  EVT: [
    { id: 'VOL', label: 'VOL', hint: 'Volatility regime dynamics' },
    { id: 'STRESS', label: 'STRESS', hint: 'Historical crisis replay' },
    { id: 'VAL', label: 'VAL', hint: 'VaR exceedance backtest' },
    { id: 'CREDIT', label: 'CREDIT', hint: 'Merton default & credit curve' },
    { id: 'ALLOC', label: 'ALLOC', hint: 'Tail-aware HRP allocation' },
    { id: 'TAPE', label: 'TAPE', hint: 'Price tape & liquidity' },
  ],
  OPT: [
    { id: 'TAPE', label: 'TAPE', hint: 'Overlay GEX walls on price tape' },
    { id: 'VOL', label: 'VOL', hint: 'Compare IV vs realized vol' },
    { id: 'STRAT', label: 'STRAT', hint: 'Build multi-leg options payoff' },
    { id: 'HEDGE', label: 'HEDGE', hint: 'Simulate delta hedging costs' },
    { id: 'ALERT', label: 'ALERT', hint: 'Set zero-gamma or VRP alert' },
    { id: 'STRESS', label: 'STRESS', hint: 'Shock options book' },
  ],
  FUND: [
    { id: 'TAPE', label: 'TAPE', hint: 'Price reaction & earnings events' },
    { id: 'CREDIT', label: 'CREDIT', hint: 'Balance sheet & Merton PD' },
    { id: 'FACTOR', label: 'FACTOR', hint: 'Style & macro factor attribution' },
    { id: 'OPT', label: 'OPT', hint: 'Implied earnings move & skew' },
    { id: 'SCAN', label: 'SCAN', hint: 'Screen peer universe' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Log fundamental thesis trade' },
  ],
  XASSET: [
    { id: 'FACTOR', label: 'FACTOR', hint: 'Multi-factor beta decomposition' },
    { id: 'PAIRS', label: 'PAIRS', hint: 'Relative-value spread analysis' },
    { id: 'ALLOC', label: 'ALLOC', hint: 'Cross-asset HRP weights' },
    { id: 'CREDIT', label: 'CREDIT', hint: 'Rates curve & credit spreads' },
    { id: 'STRESS', label: 'STRESS', hint: 'Macro shock stress test' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  FACTOR: [
    { id: 'XASSET', label: 'XASSET', hint: 'Rolling macro correlation matrix' },
    { id: 'ALLOC', label: 'ALLOC', hint: 'Risk-parity portfolio weights' },
    { id: 'FUND', label: 'FUND', hint: 'Fundamental quality drivers' },
    { id: 'STRESS', label: 'STRESS', hint: 'Factor-shock book replay' },
    { id: 'PAIRS', label: 'PAIRS', hint: 'Neutralize beta with pair leg' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  VAL: [
    { id: 'VOL', label: 'VOL', hint: 'Inspect GARCH fit & persistence' },
    { id: 'EVT', label: 'EVT', hint: 'Adjust tail quantile thresholds' },
    { id: 'SCRIPT', label: 'SCRIPT', hint: 'Test custom signal formula' },
    { id: 'STAT', label: 'STAT', hint: 'Stationarity & residual diagnostics' },
    { id: 'SYNTH', label: 'SYNTH', hint: 'Synthetic Monte Carlo lab' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  STRAT: [
    { id: 'OPT', label: 'OPT', hint: 'Inspect live chain & skew' },
    { id: 'HEDGE', label: 'HEDGE', hint: 'Dynamic delta-hedge replay' },
    { id: 'VOL', label: 'VOL', hint: 'Vol cone & term structure' },
    { id: 'STRESS', label: 'STRESS', hint: 'Add strategy to stress book' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Log trade entry & thesis' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  SYNTH: [
    { id: 'VAL', label: 'VAL', hint: 'Backtest diagnostics' },
    { id: 'VOL', label: 'VOL', hint: 'Volatility regime calibration' },
    { id: 'EVT', label: 'EVT', hint: 'Tail distribution checks' },
    { id: 'SCRIPT', label: 'SCRIPT', hint: 'Run formula on live tape' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  STRESS: [
    { id: 'EVT', label: 'EVT', hint: 'Extreme value tail quantiles' },
    { id: 'ALLOC', label: 'ALLOC', hint: 'Rebalance with HRP / BL' },
    { id: 'HEDGE', label: 'HEDGE', hint: 'Size tail hedge legs' },
    { id: 'XASSET', label: 'XASSET', hint: 'Cross-asset crisis beta' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Inspect open positions' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  ALERT: [
    { id: 'SCRIPT', label: 'SCRIPT', hint: 'Author custom alert formula' },
    { id: 'SCAN', label: 'SCAN', hint: 'Batch-scan full universe' },
    { id: 'OPT', label: 'OPT', hint: 'Check GEX & VRP triggers' },
    { id: 'VOL', label: 'VOL', hint: 'Check regime transition odds' },
    { id: 'TAPE', label: 'TAPE', hint: 'Inspect triggered chart' },
  ],
  HEDGE: [
    { id: 'OPT', label: 'OPT', hint: 'Live chain & gamma exposure' },
    { id: 'STRAT', label: 'STRAT', hint: 'Options structure payoffs' },
    { id: 'VOL', label: 'VOL', hint: 'Realized vs implied gap' },
    { id: 'STRESS', label: 'STRESS', hint: 'Test hedged book shocks' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Record hedge execution' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  PAIRS: [
    { id: 'XASSET', label: 'XASSET', hint: 'Broad correlation view' },
    { id: 'STAT', label: 'STAT', hint: 'Residual diagnostics' },
    { id: 'FACTOR', label: 'FACTOR', hint: 'Factor neutralization check' },
    { id: 'BLOTTER', label: 'BLOTTER', hint: 'Log pair legs to journal' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  ALLOC: [
    { id: 'STRESS', label: 'STRESS', hint: 'Stress-test target weights' },
    { id: 'FACTOR', label: 'FACTOR', hint: 'Check factor concentration' },
    { id: 'XASSET', label: 'XASSET', hint: 'Correlation cluster matrix' },
    { id: 'EVT', label: 'EVT', hint: 'Portfolio tail-risk bounds' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  CREDIT: [
    { id: 'FUND', label: 'FUND', hint: 'Debt, cash flow & coverage' },
    { id: 'XASSET', label: 'XASSET', hint: 'Rates & credit ETF linkages' },
    { id: 'EVT', label: 'EVT', hint: 'Jump & tail default exposure' },
    { id: 'STRESS', label: 'STRESS', hint: 'Replay credit spread shock' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  SCRIPT: [
    { id: 'ALERT', label: 'ALERT', hint: 'Attach script to live alerts' },
    { id: 'VAL', label: 'VAL', hint: 'Compare against benchmarks' },
    { id: 'STAT', label: 'STAT', hint: 'Check residual distribution' },
    { id: 'SCAN', label: 'SCAN', hint: 'Find new universe candidates' },
    { id: 'TAPE', label: 'TAPE', hint: 'Return to price tape' },
  ],
  SCAN: [
    { id: 'TAPE', label: 'TAPE', hint: 'Inspect selected candidate' },
    { id: 'OPT', label: 'OPT', hint: 'Screen candidate options skew' },
    { id: 'VOL', label: 'VOL', hint: 'Check candidate vol regime' },
    { id: 'FUND', label: 'FUND', hint: 'Check candidate fundamentals' },
    { id: 'ALERT', label: 'ALERT', hint: 'Set automated watch rule' },
  ],
  BLOTTER: [
    { id: 'STRESS', label: 'STRESS', hint: 'Stress-test active holdings' },
    { id: 'TAPE', label: 'TAPE', hint: 'Review entry vs live tape' },
    { id: 'OPT', label: 'OPT', hint: 'Inspect GEX & skew around book' },
    { id: 'ALLOC', label: 'ALLOC', hint: 'Check optimal position sizing' },
    { id: 'FUND', label: 'FUND', hint: 'Revisit earnings & thesis' },
  ],
};

export function getFlowLinks(workspace: WorkspaceId): FlowJumpLink[] {
  return WORKSPACE_FLOW_LINKS[workspace] ?? WORKSPACE_FLOW_LINKS.TAPE;
}

export function sameNavTarget(a: Pick<NavHistoryEntry, 'symbol' | 'workspace' | 'range'>, b: Pick<NavHistoryEntry, 'symbol' | 'workspace' | 'range'>): boolean {
  return a.symbol.toUpperCase() === b.symbol.toUpperCase() && a.workspace === b.workspace && a.range === b.range;
}

export function pushNavHistory(
  history: NavHistoryEntry[],
  cursor: number,
  entry: NavHistoryEntry,
  maxLen = 30,
): { history: NavHistoryEntry[]; cursor: number } {
  const normalized: NavHistoryEntry = {
    symbol: entry.symbol.trim().toUpperCase(),
    workspace: entry.workspace,
    range: entry.range,
    ts: entry.ts,
  };
  if (!normalized.symbol) {
    return { history, cursor };
  }

  const clampedCursor = history.length === 0 ? -1 : Math.max(0, Math.min(cursor, history.length - 1));
  const current = clampedCursor >= 0 ? history[clampedCursor] : null;
  if (current && sameNavTarget(current, normalized)) {
    return { history, cursor: clampedCursor };
  }

  const truncated = clampedCursor >= 0 ? history.slice(0, clampedCursor + 1) : [];
  const next = [...truncated, normalized];
  if (next.length > maxLen) {
    const trimmed = next.slice(next.length - maxLen);
    return { history: trimmed, cursor: trimmed.length - 1 };
  }
  return { history: next, cursor: next.length - 1 };
}

export function stepNavHistory(
  history: NavHistoryEntry[],
  cursor: number,
  delta: -1 | 1,
): { cursor: number; entry: NavHistoryEntry | null } {
  if (history.length === 0) return { cursor: -1, entry: null };
  const clamped = Math.max(0, Math.min(cursor, history.length - 1));
  const nextIdx = clamped + delta;
  if (nextIdx < 0 || nextIdx >= history.length) {
    return { cursor: clamped, entry: null };
  }
  return { cursor: nextIdx, entry: history[nextIdx] };
}

export function stepWatchlistSymbol(
  symbols: string[],
  currentSymbol: string,
  delta: -1 | 1,
): string | null {
  if (!symbols || symbols.length === 0) return null;
  const upperCurrent = currentSymbol.trim().toUpperCase();
  const idx = symbols.findIndex((s) => s.trim().toUpperCase() === upperCurrent);
  if (idx === -1) {
    return delta > 0 ? symbols[0] : symbols[symbols.length - 1];
  }
  if (symbols.length === 1) return symbols[0];
  const nextIdx = (idx + delta + symbols.length) % symbols.length;
  return symbols[nextIdx];
}

export function getAdjacentWatchlistSymbols(
  symbols: string[],
  currentSymbol: string,
): { prev: string | null; next: string | null } {
  if (!symbols || symbols.length < 2) {
    return { prev: null, next: null };
  }
  return {
    prev: stepWatchlistSymbol(symbols, currentSymbol, -1),
    next: stepWatchlistSymbol(symbols, currentSymbol, 1),
  };
}
