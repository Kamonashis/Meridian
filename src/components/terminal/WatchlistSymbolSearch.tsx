import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Search, X } from 'lucide-react';
import {
  buildWatchlistSearchRows,
  isValidWatchlistSymbol,
  normalizeWatchlistSymbol,
  type SymbolSearchItem,
  type WatchlistSearchRow,
} from './watchlistSearch';

interface WatchlistSymbolSearchProps {
  existingSymbols: string[];
  onAddSymbol: (symbol: string) => boolean;
  onSelectExisting?: (symbol: string) => void;
}

export const WatchlistSymbolSearch: React.FC<WatchlistSymbolSearchProps> = ({
  existingSymbols,
  onAddSymbol,
  onSelectExisting,
}) => {
  const listboxId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [remoteResults, setRemoteResults] = useState<SymbolSearchItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const trimmed = query.trim();
  const shouldSearch = trimmed.length >= 2;

  useEffect(() => {
    if (!shouldSearch) {
      setRemoteResults([]);
      setSearching(false);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { results?: SymbolSearchItem[] };
          if (!controller.signal.aborted) {
            setRemoteResults(Array.isArray(data.results) ? data.results : []);
            setHasSearched(true);
          }
        }
      } catch {
        // Ignore abort / transient network errors silently
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, shouldSearch]);

  const rows = useMemo<WatchlistSearchRow[]>(
    () => (shouldSearch ? buildWatchlistSearchRows(trimmed, remoteResults, existingSymbols) : []),
    [shouldSearch, trimmed, remoteResults, existingSymbols],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmed, rows.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [isOpen]);

  const closeAndReset = () => {
    setQuery('');
    setRemoteResults([]);
    setHasSearched(false);
    setIsOpen(false);
    setActiveIndex(0);
  };

  const commitRow = (row: WatchlistSearchRow) => {
    if (row.alreadyAdded) {
      onSelectExisting?.(row.symbol);
      closeAndReset();
      return;
    }
    if (onAddSymbol(row.symbol)) {
      closeAndReset();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isOpen && rows.length > 0 && rows[activeIndex]) {
      commitRow(rows[activeIndex]);
      return;
    }
    const clean = normalizeWatchlistSymbol(query);
    if (!clean || !isValidWatchlistSymbol(clean)) return;
    if (existingSymbols.some((s) => normalizeWatchlistSymbol(s) === clean)) {
      onSelectExisting?.(clean);
      closeAndReset();
      return;
    }
    if (onAddSymbol(clean)) {
      closeAndReset();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (rows.length > 0) {
        e.preventDefault();
        setIsOpen(true);
        setActiveIndex((prev) => (prev + 1) % rows.length);
      }
    } else if (e.key === 'ArrowUp') {
      if (rows.length > 0) {
        e.preventDefault();
        setIsOpen(true);
        setActiveIndex((prev) => (prev - 1 + rows.length) % rows.length);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      } else if (query) {
        e.preventDefault();
        closeAndReset();
      }
    }
  };

  const showDropdown = isOpen && shouldSearch;
  const activeOptionId = showDropdown && rows[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;
  const canAddRaw = isValidWatchlistSymbol(trimmed) && !existingSymbols.some((s) => normalizeWatchlistSymbol(s) === normalizeWatchlistSymbol(trimmed));

  return (
    <div ref={wrapperRef} className="flex-1 min-w-0">
      <form onSubmit={handleSubmit} className="relative flex items-center">
        <span className="pointer-events-none absolute left-1.5 inline-flex items-center text-[var(--text-muted)]">
          {searching ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin text-[var(--accent-primary)]" />
          ) : (
            <Search className="h-2.5 w-2.5" />
          )}
        </span>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          aria-label="Add symbol to watchlist"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onFocus={() => {
            if (shouldSearch) setIsOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            setIsOpen(next.trim().length >= 2);
          }}
          onKeyDown={handleKeyDown}
          placeholder="ADD / SEARCH SYM"
          className="h-5 w-full pl-5 pr-5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] uppercase tracking-[0.03em] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              closeAndReset();
              inputRef.current?.focus();
            }}
            aria-label="Clear symbol search"
            className="absolute right-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        )}
      </form>

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Symbol search results"
          data-testid="watchlist-search-results"
          className="absolute left-2 right-2 top-full mt-[1px] z-40 max-h-[260px] overflow-y-auto rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
        >
          {searching && rows.length === 0 ? (
            <div className="px-2.5 py-2 flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-primary)] shrink-0" />
              <span>Searching symbols…</span>
            </div>
          ) : rows.length > 0 ? (
            rows.map((row, idx) => {
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={`${row.symbol}:${row.exchange}`}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  data-testid={`watchlist-search-option-${row.symbol}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitRow(row)}
                  className={`w-full px-2 py-1.5 flex items-center justify-between gap-2 text-left border-b border-[var(--border-subtle)]/70 last:border-b-0 cursor-pointer transition-colors ${
                    isHighlighted ? 'bg-[var(--bg-hover)]' : 'bg-transparent hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)] leading-none shrink-0">
                        {row.symbol}
                      </span>
                      {row.exchange && (
                        <span className="font-mono text-[8px] uppercase tracking-[0.04em] text-[var(--text-muted)] leading-none truncate">
                          {row.exchange}
                        </span>
                      )}
                    </div>
                    {row.shortName && (
                      <div className="text-[10px] text-[var(--text-secondary)] leading-tight truncate mt-0.5">
                        {row.shortName}
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[9px] uppercase tracking-[0.04em] inline-flex items-center gap-0.5 ${
                      row.alreadyAdded ? 'text-[var(--pos)]' : 'text-[var(--accent-primary)]'
                    }`}
                  >
                    {row.alreadyAdded ? (
                      <>
                        <Check className="h-2.5 w-2.5" />
                        Added
                      </>
                    ) : (
                      '+ Add'
                    )}
                  </span>
                </button>
              );
            })
          ) : hasSearched ? (
            <div className="px-2.5 py-2 font-mono text-[10px] text-[var(--text-muted)]">
              <div>No matching symbols.</div>
              {canAddRaw && (
                <div className="mt-0.5 text-[var(--text-secondary)]">
                  Press Enter to add {normalizeWatchlistSymbol(trimmed)}.
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
