import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import type { WatchlistSort } from '../../stores/quant-store';
import type { ProvenanceStatus, WorkspaceId } from '../../lib/quant/types';
import type { WatchlistItem, WatchlistResponse } from '../../lib/terminal/watchlist-types';
import { fmtNum, fmtPct } from '../../lib/format';
import { StatusPill } from '../ui/StatusPill';

const REGIME_DOT: Record<0 | 1 | 2, { color: string; label: string }> = {
  0: { color: '#10B981', label: 'Regime 0 (10d < 0.85× 45d)' },
  1: { color: '#3B82F6', label: 'Regime 1 (0.85×–1.25× 45d)' },
  2: { color: '#F04452', label: 'Regime 2 (10d > 1.25× 45d)' },
};

const SORT_CYCLE: { key: WatchlistSort['key']; dir: WatchlistSort['dir']; label: string }[] = [
  { key: 'MANUAL', dir: 'ASC', label: 'MAN' },
  { key: 'SYMBOL', dir: 'ASC', label: 'SYM' },
  { key: 'CHG', dir: 'DESC', label: '%' },
  { key: 'VOL', dir: 'DESC', label: 'VOL' },
];

function formatWatchPrice(price: number): string {
  if (!Number.isFinite(price)) return '—';
  if (price >= 1000) return fmtNum(price, 1);
  if (price >= 100) return fmtNum(price, 2);
  if (price >= 1) return fmtNum(price, 2);
  return fmtNum(price, 4);
}

const Sparkline: React.FC<{ values: number[] }> = React.memo(({ values }) => {
  if (!values || values.length < 2) {
    return (
      <svg width={44} height={16} viewBox="0 0 44 16" aria-hidden="true" className="shrink-0">
        <line x1={0} y1={8} x2={44} y2={8} stroke="var(--border-strong)" strokeWidth={1} strokeDasharray="2 2" />
      </svg>
    );
  }

  let min = values[0];
  let max = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  const span = Math.max(max - min, values[0] * 0.0005, 1e-6);
  const w = 44;
  const h = 16;
  const padY = 1.5;
  const innerH = h - padY * 2;
  const stepX = w / (values.length - 1);

  const points = values
    .map((v, i) => {
      const x = i * stepX;
      const y = padY + (1 - (v - min) / span) * innerH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const openY = padY + (1 - (values[0] - min) / span) * innerH;
  const isUp = values[values.length - 1] >= values[0];
  const strokeColor = isUp ? 'var(--pos)' : 'var(--neg)';

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0">
      <line
        x1={0}
        y1={openY}
        x2={w}
        y2={openY}
        stroke="var(--text-muted)"
        strokeOpacity={0.35}
        strokeWidth={0.75}
        strokeDasharray="1.5 2"
        vectorEffect="non-scaling-stroke"
      />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.25}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        points={points}
      />
    </svg>
  );
});
Sparkline.displayName = 'WatchlistSparkline';

export const WatchlistRail: React.FC = () => {
  const {
    isOpen,
    groups,
    activeGroupId,
    sort,
    activeSymbol,
    liveTicks,
    liveStreamEnabled,
    liveStreamStatus,
    alertFeed,
    toggleWatchlist,
    setWatchlistOpen,
    setActiveWatchlistGroup,
    addSymbolToWatchlist,
    removeSymbolFromWatchlist,
    createWatchlistGroup,
    deleteWatchlistGroup,
    setWatchlistSort,
    applyCompoundNav,
  } = useQuantStore(
    useShallow((s) => ({
      isOpen: s.isWatchlistOpen,
      groups: s.watchlistGroups,
      activeGroupId: s.activeWatchlistGroupId,
      sort: s.watchlistSort,
      activeSymbol: s.symbol,
      liveTicks: s.liveTicks,
      liveStreamEnabled: s.liveStreamEnabled,
      liveStreamStatus: s.liveStreamStatus,
      alertFeed: s.alertFeed,
      toggleWatchlist: s.toggleWatchlist,
      setWatchlistOpen: s.setWatchlistOpen,
      setActiveWatchlistGroup: s.setActiveWatchlistGroup,
      addSymbolToWatchlist: s.addSymbolToWatchlist,
      removeSymbolFromWatchlist: s.removeSymbolFromWatchlist,
      createWatchlistGroup: s.createWatchlistGroup,
      deleteWatchlistGroup: s.deleteWatchlistGroup,
      setWatchlistSort: s.setWatchlistSort,
      applyCompoundNav: s.applyCompoundNav,
    })),
  );

  const [itemsBySymbol, setItemsBySymbol] = useState<Record<string, WatchlistItem>>({});
  const [provenance, setProvenance] = useState<ProvenanceStatus>('LIVE');
  const [loading, setLoading] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<string>('—');
  const [addInput, setAddInput] = useState('');
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [flashBySymbol, setFlashBySymbol] = useState<Record<string, 'up' | 'down'>>({});
  const prevTickPricesRef = React.useRef<Record<string, number>>({});

  React.useEffect(() => {
    const prev = prevTickPricesRef.current;
    const changes: Record<string, 'up' | 'down'> = {};
    for (const [sym, tick] of Object.entries(liveTicks)) {
      const oldPrice = prev[sym];
      if (oldPrice !== undefined && tick.price !== oldPrice) {
        changes[sym] = tick.price > oldPrice ? 'up' : 'down';
      }
      prev[sym] = tick.price;
    }
    const keys = Object.keys(changes);
    if (keys.length === 0) return;
    setFlashBySymbol((curr) => ({ ...curr, ...changes }));
    const timer = window.setTimeout(() => {
      setFlashBySymbol((curr) => {
        const next = { ...curr };
        for (const k of keys) delete next[k];
        return next;
      });
    }, 550);
    return () => window.clearTimeout(timer);
  }, [liveTicks]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId],
  );
  const symbolsKey = activeGroup ? activeGroup.symbols.join(',') : '';

  const fetchBatch = useCallback(async (symbolsCsv: string) => {
    if (!symbolsCsv) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/market/watchlist?symbols=${encodeURIComponent(symbolsCsv)}`);
      if (!res.ok) return;
      const data = (await res.json()) as WatchlistResponse;
      setItemsBySymbol((prev) => {
        const next = { ...prev };
        for (const it of data.items ?? []) {
          next[it.symbol.toUpperCase()] = it;
        }
        return next;
      });
      setProvenance(data.provenance ?? 'LIVE');
      const dt = new Date(data.fetchedAt || Date.now());
      setLastRefreshed(dt.toISOString().slice(11, 19));
    } catch {
      // Non-fatal: keep existing quotes visible
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !symbolsKey) return;
    void fetchBatch(symbolsKey);
    const id = window.setInterval(() => {
      void fetchBatch(symbolsKey);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [isOpen, symbolsKey, fetchBatch]);

  const sortedSymbols = useMemo(() => {
    const syms = activeGroup?.symbols ?? [];
    if (sort.key === 'MANUAL') return syms;
    const copy = [...syms];
    copy.sort((a, b) => {
      const ia = itemsBySymbol[a];
      const ib = itemsBySymbol[b];
      if (sort.key === 'SYMBOL') {
        return sort.dir === 'ASC' ? a.localeCompare(b) : b.localeCompare(a);
      }
      if (sort.key === 'CHG') {
        const ca = liveTicks[a]?.changePct ?? ia?.changePct ?? -999;
        const cb = liveTicks[b]?.changePct ?? ib?.changePct ?? -999;
        return sort.dir === 'DESC' ? cb - ca : ca - cb;
      }
      const va = ia?.rv21 ?? -1;
      const vb = ib?.rv21 ?? -1;
      return sort.dir === 'DESC' ? vb - va : va - vb;
    });
    return copy;
  }, [activeGroup, sort, itemsBySymbol, liveTicks]);

  const alertBadgeBySymbol = useMemo(() => {
    const map = new Map<string, { severity: 'CRITICAL' | 'WARNING'; headline: string; count: number }>();
    const rank = { CRITICAL: 2, WARNING: 1 } as const;
    for (const a of alertFeed) {
      if (a.read && a.acknowledged) continue;
      if (a.severity !== 'CRITICAL' && a.severity !== 'WARNING') continue;
      const sym = a.symbol.toUpperCase();
      const existing = map.get(sym);
      if (!existing) {
        map.set(sym, { severity: a.severity, headline: a.headline, count: 1 });
      } else {
        existing.count += 1;
        if (rank[a.severity] > rank[existing.severity]) {
          existing.severity = a.severity;
          existing.headline = a.headline;
        }
      }
    }
    return map;
  }, [alertFeed]);

  const cycleSort = () => {
    const idx = SORT_CYCLE.findIndex((s) => s.key === sort.key);
    const next = SORT_CYCLE[(idx + 1) % SORT_CYCLE.length];
    setWatchlistSort({ key: next.key, dir: next.dir });
  };
  const currentSortLabel = SORT_CYCLE.find((s) => s.key === sort.key)?.label ?? 'MAN';

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = addInput.trim().toUpperCase();
    if (!cleaned) return;
    const ok = addSymbolToWatchlist(cleaned);
    if (ok) {
      setAddInput('');
    }
  };

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) {
      setAddingGroup(false);
      return;
    }
    createWatchlistGroup(newGroupName);
    setNewGroupName('');
    setAddingGroup(false);
  };

  const handleRowSelect = (sym: string, ws?: WorkspaceId) => {
    applyCompoundNav(ws ? { symbol: sym, workspace: ws } : { symbol: sym });
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setWatchlistOpen(false);
    }
  };

  if (!isOpen) return null;

  const railContent = (
    <div className="flex flex-col h-full w-full min-h-0 bg-[var(--bg-panel)] select-none">
      {/* Header (exact 32px height) */}
      <div className="h-8 px-2.5 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-primary)]">
          Watchlist
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void fetchBatch(symbolsKey)}
            disabled={loading}
            aria-label="Refresh watchlist quotes"
            title="Refresh batch quotes"
            className="h-5 w-5 inline-flex items-center justify-center rounded-[2px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
          </button>
          <button
            type="button"
            onClick={toggleWatchlist}
            aria-label="Collapse watchlist rail"
            title="Collapse Watchlist Rail (Ctrl+B)"
            className="h-5 w-5 inline-flex items-center justify-center rounded-[2px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Group Tabs Strip (exact 28px height) */}
      <div className="h-7 flex items-stretch overflow-x-auto no-scrollbar border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] shrink-0">
        {groups.map((grp) => {
          const isActive = grp.id === activeGroup?.id;
          const isCustom = !['core_us', 'india', 'macro'].includes(grp.id);
          return (
            <div key={grp.id} className="group/tab relative flex items-stretch shrink-0">
              <button
                type="button"
                onClick={() => setActiveWatchlistGroup(grp.id)}
                className={`h-full px-2.5 flex items-center gap-1 font-mono text-[10px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[var(--text-primary)] bg-[var(--bg-elevated)]/60'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span>{grp.name}</span>
                {isCustom && groups.length > 1 && (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      deleteWatchlistGroup(grp.id);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.stopPropagation();
                        deleteWatchlistGroup(grp.id);
                      }
                    }}
                    aria-label={`Delete watchlist group ${grp.name}`}
                    className="opacity-0 group-hover/tab:opacity-100 text-[var(--text-muted)] hover:text-[var(--neg)] leading-none"
                  >
                    ×
                  </span>
                )}
              </button>
              {isActive && (
                <span
                  className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--accent-primary)]"
                  aria-hidden="true"
                />
              )}
            </div>
          );
        })}

        {addingGroup ? (
          <form onSubmit={handleCreateGroup} className="flex items-center px-1 shrink-0">
            <input
              type="text"
              autoFocus
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onBlur={() => {
                if (!newGroupName.trim()) setAddingGroup(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setNewGroupName('');
                  setAddingGroup(false);
                }
              }}
              placeholder="LIST"
              maxLength={14}
              aria-label="New watchlist group name"
              className="h-5 w-16 px-1 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--bg-control)] font-mono text-[10px] uppercase text-[var(--text-primary)] focus:outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAddingGroup(true)}
            aria-label="Create watchlist group"
            title="New watchlist group"
            className="h-full px-2 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <Plus className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Quick Add & Sort Strip (exact 28px height) */}
      <div className="h-7 px-2 flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 shrink-0">
        <form onSubmit={handleAddSubmit} className="flex-1 min-w-0">
          <input
            type="text"
            value={addInput}
            onChange={(e) => setAddInput(e.target.value.toUpperCase())}
            placeholder="+ ADD SYM"
            aria-label="Add symbol to watchlist"
            spellCheck={false}
            className="h-5 w-full px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] uppercase tracking-[0.03em] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </form>
        <button
          type="button"
          onClick={cycleSort}
          title={`Sort order: ${sort.key} (${sort.dir}) — click to cycle`}
          className="h-5 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer shrink-0"
        >
          {currentSortLabel}
        </button>
      </div>

      {/* Column Micro-Header (exact 20px height) */}
      <div className="h-5 px-2.5 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)] shrink-0">
        <span className="min-w-0 flex-1 max-w-[92px]">Symbol</span>
        <span className="w-[54px] text-center shrink-0">20D</span>
        <span className="min-w-[74px] text-right shrink-0 whitespace-nowrap">Last / Chg / RV</span>
      </div>

      {/* Ticker Rows (38px exact height each) */}
      <div className="flex-1 min-h-0 overflow-y-auto" role="list" aria-label="Watchlist tickers">
        {sortedSymbols.length === 0 ? (
          <div className="px-3 py-6 text-center font-mono text-[10px] text-[var(--text-muted)]">
            Empty group — type a ticker above and press Enter.
          </div>
        ) : (
          sortedSymbols.map((sym) => {
            const item = itemsBySymbol[sym];
            const live = liveTicks[sym];
            const price = live?.price ?? item?.price ?? null;
            const changePct = live?.changePct ?? item?.changePct ?? null;
            const isActive = sym === activeSymbol;
            const isUp = (changePct ?? 0) >= 0;
            const regime = item?.regimeState ?? 1;
            const regimeMeta = REGIME_DOT[regime];
            const alertBadge = alertBadgeBySymbol.get(sym.toUpperCase());

            return (
              <div
                key={sym}
                role="listitem"
                onClick={() => handleRowSelect(sym)}
                data-testid={`watchlist-row-${sym}`}
                className={`group relative h-[38px] px-2.5 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-[var(--bg-elevated)]'
                    : 'bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {isActive && (
                  <span
                    className="absolute left-0 top-0 bottom-0 w-[2px] bg-[var(--accent-primary)]"
                    aria-hidden="true"
                  />
                )}

                {/* Left Block: Symbol + regime dot / unread alert severity dot / short name */}
                <div className="min-w-0 flex-1 max-w-[92px]">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="font-mono text-[12px] font-semibold text-[var(--text-primary)] leading-tight truncate">
                      {sym}
                    </span>
                    <span
                      title={regimeMeta.label}
                      className="inline-block h-[5px] w-[5px] rounded-full shrink-0"
                      style={{ backgroundColor: regimeMeta.color }}
                    />
                    {alertBadge && (
                      <span
                        data-testid={`watchlist-alert-badge-${sym}`}
                        title={`${alertBadge.count} unread ${alertBadge.severity} alert${alertBadge.count === 1 ? '' : 's'}: ${alertBadge.headline}`}
                        className={`inline-block h-[5px] w-[5px] rounded-full shrink-0 ${
                          alertBadge.severity === 'CRITICAL'
                            ? 'bg-[var(--neg)] animate-pulse'
                            : 'bg-[var(--warn)]'
                        }`}
                      />
                    )}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] leading-tight truncate">
                    {item?.shortName ?? 'Loading…'}
                  </div>
                </div>

                {/* Center Block: Pure Inline SVG Sparkline + Desktop Hover Micro-Actions */}
                <div className="relative flex items-center justify-center w-[54px] shrink-0">
                  <div className="lg:group-hover:opacity-0 transition-opacity duration-100">
                    <Sparkline values={item?.sparkline ?? []} />
                  </div>
                  <div className="hidden lg:flex items-center gap-0.5 absolute inset-0 justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRowSelect(sym, 'OPT');
                      }}
                      title={`Open ${sym} in OPT`}
                      className="h-4 px-1 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-control)] font-mono text-[8px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer leading-none"
                    >
                      OPT
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRowSelect(sym, 'VOL');
                      }}
                      title={`Open ${sym} in VOL`}
                      className="h-4 px-1 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-control)] font-mono text-[8px] font-semibold text-[var(--text-secondary)] hover:text-[var(--series-4)] hover:border-[var(--series-4)] cursor-pointer leading-none"
                    >
                      VOL
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSymbolFromWatchlist(sym);
                      }}
                      aria-label={`Remove ${sym} from watchlist`}
                      title={`Remove ${sym}`}
                      className="h-4 w-4 inline-flex items-center justify-center rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--neg)] hover:border-[var(--neg)] cursor-pointer leading-none"
                    >
                      ×
                    </button>
                  </div>
                </div>

                {/* Right Block: Price / % Chg · 21D RV */}
                <div className="text-right shrink-0 min-w-[74px]">
                  <div
                    className={`font-mono text-[12px] font-medium tabular-nums leading-tight transition-colors duration-300 ${
                      flashBySymbol[sym] === 'up'
                        ? 'text-[var(--pos)]'
                        : flashBySymbol[sym] === 'down'
                          ? 'text-[var(--neg)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {price !== null ? formatWatchPrice(price) : '—'}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums leading-tight whitespace-nowrap">
                    <span className={changePct === null ? 'text-[var(--text-muted)]' : isUp ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>
                      {changePct !== null ? fmtPct(changePct, 2, true) : '—'}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      {item?.rv21 !== null && item?.rv21 !== undefined ? ` · ${Math.round(item.rv21 * 100)}v` : ''}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer (exact 24px height) */}
      <div className="h-6 px-2.5 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] text-[var(--text-muted)] shrink-0">
        <span className="tabular-nums">{sortedSymbols.length} SYM</span>
        <div className="flex items-center gap-1.5">
          {liveStreamEnabled && liveStreamStatus === 'live' && (
            <span className="inline-block h-[5px] w-[5px] rounded-full bg-[var(--pos)] animate-pulse" title="Streaming live WebSocket ticks to watchlist" />
          )}
          <StatusPill
            variant={liveStreamEnabled && liveStreamStatus === 'live' ? 'live' : provenance === 'LIVE' ? 'live' : 'cached'}
            className="!h-[16px] !text-[9px]"
          >
            {liveStreamEnabled && liveStreamStatus === 'live' ? 'STREAM' : provenance}
          </StatusPill>
          <span className="tabular-nums">{lastRefreshed}</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop docked rail (lg+) */}
      <aside
        aria-label="Docked watchlist rail"
        data-testid="watchlist-rail"
        className="hidden lg:flex w-[252px] shrink-0 border-r border-[var(--bg-seam)] bg-[var(--bg-panel)] flex-col sticky top-0 h-[calc(100vh-106px)] min-h-[420px]"
      >
        {railContent}
      </aside>

      {/* Mobile slide-over drawer (< lg) */}
      <div
        className="lg:hidden fixed inset-0 z-50 flex"
        role="dialog"
        aria-modal="true"
        aria-label="Watchlist drawer"
        data-testid="watchlist-drawer-mobile"
      >
        <div
          className="fixed inset-0 bg-black/55"
          onClick={() => setWatchlistOpen(false)}
          aria-hidden="true"
        />
        <aside className="relative z-10 w-[280px] max-w-[85vw] h-full border-r border-[var(--border-strong)] bg-[var(--bg-panel)] flex flex-col">
          {railContent}
        </aside>
      </div>
    </>
  );
};
