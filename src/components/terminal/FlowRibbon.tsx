import React, { useMemo } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Compass } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import {
  getAdjacentWatchlistSymbols,
  getFlowLinks,
} from '../../lib/terminal/workspace-flow';

export const FlowRibbon: React.FC = () => {
  const {
    symbol,
    workspace,
    range,
    navHistory,
    navHistoryCursor,
    watchlistGroups,
    activeWatchlistGroupId,
    setWorkspace,
    goBackNav,
    goForwardNav,
    stepWatchlist,
  } = useQuantStore(
    useShallow((s) => ({
      symbol: s.symbol,
      workspace: s.workspace,
      range: s.range,
      navHistory: s.navHistory,
      navHistoryCursor: s.navHistoryCursor,
      watchlistGroups: s.watchlistGroups,
      activeWatchlistGroupId: s.activeWatchlistGroupId,
      setWorkspace: s.setWorkspace,
      goBackNav: s.goBackNav,
      goForwardNav: s.goForwardNav,
      stepWatchlist: s.stepWatchlist,
    })),
  );

  const canGoBack = navHistoryCursor > 0;
  const canGoForward = navHistoryCursor >= 0 && navHistoryCursor < navHistory.length - 1;
  const prevEntry = canGoBack ? navHistory[navHistoryCursor - 1] : null;
  const nextEntry = canGoForward ? navHistory[navHistoryCursor + 1] : null;

  const activeGroup = useMemo(
    () => watchlistGroups.find((g) => g.id === activeWatchlistGroupId) ?? watchlistGroups[0] ?? null,
    [watchlistGroups, activeWatchlistGroupId],
  );
  const adjacent = useMemo(
    () => getAdjacentWatchlistSymbols(activeGroup?.symbols ?? [], symbol),
    [activeGroup, symbol],
  );

  const flowLinks = useMemo(() => getFlowLinks(workspace), [workspace]);

  return (
    <div
      data-testid="flow-ribbon"
      role="navigation"
      aria-label="Workspace flow and history ribbon"
      className="h-[26px] flex items-center justify-between gap-2 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] overflow-x-auto no-scrollbar select-none"
    >
      {/* Left: Back/Forward history + Watchlist J/K ticker stepper */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="inline-flex items-center gap-0.5" role="group" aria-label="Navigation history">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={goBackNav}
            data-testid="flow-back-btn"
            aria-label={prevEntry ? `Back to ${prevEntry.symbol} ${prevEntry.workspace}` : 'Navigate back'}
            title={prevEntry ? `Back to ${prevEntry.symbol} · ${prevEntry.workspace} (${prevEntry.range.toUpperCase()}) [Alt+←]` : 'No earlier history [Alt+←]'}
            className="h-[18px] w-[20px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
          >
            <ArrowLeft className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={goForwardNav}
            data-testid="flow-forward-btn"
            aria-label={nextEntry ? `Forward to ${nextEntry.symbol} ${nextEntry.workspace}` : 'Navigate forward'}
            title={nextEntry ? `Forward to ${nextEntry.symbol} · ${nextEntry.workspace} (${nextEntry.range.toUpperCase()}) [Alt+→]` : 'No forward history [Alt+→]'}
            className="h-[18px] w-[20px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors"
          >
            <ArrowRight className="h-2.5 w-2.5" />
          </button>
        </div>

        {prevEntry && (
          <button
            type="button"
            onClick={goBackNav}
            data-testid="flow-prev-crumb"
            title="Return to previous view [Alt+←]"
            className="hidden md:inline-flex items-center gap-1 h-[18px] px-1.5 rounded-[2px] font-mono text-[9px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors whitespace-nowrap"
          >
            <span>{prevEntry.symbol}</span>
            <span className="opacity-60">·</span>
            <span>{prevEntry.workspace}</span>
          </button>
        )}

        <span className="h-3 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />

        {/* Active Context Stamp */}
        <span className="inline-flex items-center gap-1 font-mono text-[10px] whitespace-nowrap">
          <span className="font-semibold text-[var(--text-primary)]">{symbol}</span>
          <span className="text-[var(--text-muted)]">/</span>
          <span className="text-[var(--accent-primary)] font-semibold">{workspace}</span>
          <span className="hidden sm:inline text-[var(--text-muted)] text-[9px] uppercase">{range}</span>
        </span>

        {/* Watchlist Prev/Next Stepper (K / J) */}
        {(adjacent.prev || adjacent.next) && (
          <>
            <span className="h-3 w-px bg-[var(--border-subtle)] shrink-0 hidden sm:inline-block" aria-hidden="true" />
            <div className="hidden sm:inline-flex items-center gap-0.5" role="group" aria-label="Step through watchlist tickers">
              <button
                type="button"
                onClick={() => stepWatchlist(-1)}
                data-testid="flow-prev-ticker"
                title={`Previous watchlist ticker: ${adjacent.prev} [K]`}
                className="h-[18px] inline-flex items-center gap-0.5 px-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors whitespace-nowrap"
              >
                <ChevronLeft className="h-2.5 w-2.5 shrink-0" />
                <span>{adjacent.prev}</span>
                <span className="hidden xl:inline text-[8px] text-[var(--text-muted)] ml-0.5">K</span>
              </button>
              <button
                type="button"
                onClick={() => stepWatchlist(1)}
                data-testid="flow-next-ticker"
                title={`Next watchlist ticker: ${adjacent.next} [J]`}
                className="h-[18px] inline-flex items-center gap-0.5 px-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors whitespace-nowrap"
              >
                <span className="hidden xl:inline text-[8px] text-[var(--text-muted)] mr-0.5">J</span>
                <span>{adjacent.next}</span>
                <ChevronRight className="h-2.5 w-2.5 shrink-0" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Right: Contextual Cross-Workspace Jump Links (Alt+1..6) */}
      <div className="flex items-center gap-1 shrink-0 ml-auto">
        <span className="hidden lg:inline-flex items-center gap-1 mr-0.5 font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--text-muted)] whitespace-nowrap">
          <Compass className="h-2.5 w-2.5 shrink-0" />
          <span>Jump</span>
        </span>
        {flowLinks.map((link, idx) => (
          <button
            key={link.id}
            type="button"
            onClick={() => setWorkspace(link.id)}
            data-testid={`flow-jump-${link.id}`}
            title={`${link.hint} [Alt+${idx + 1}]`}
            className="h-[18px] inline-flex items-center gap-1 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[9px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors whitespace-nowrap"
          >
            <span className="hidden xl:inline text-[8px] text-[var(--text-muted)]">{idx + 1}</span>
            <span>{link.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
