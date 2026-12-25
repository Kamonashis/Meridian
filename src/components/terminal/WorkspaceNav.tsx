import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { WorkspaceId } from '../../lib/quant/types';

export const WORKSPACES: { id: WorkspaceId; label: string; desc: string; group: 0 | 1 | 2 }[] = [
  { id: 'TAPE', label: 'Tape', desc: 'Price & Liq', group: 0 },
  { id: 'STAT', label: 'Stat', desc: 'Diagnostics', group: 0 },
  { id: 'VOL', label: 'Vol', desc: 'Models', group: 0 },
  { id: 'EVT', label: 'EVT', desc: 'Tail Risk', group: 0 },
  { id: 'OPT', label: 'Opt', desc: 'Skew & GEX', group: 1 },
  { id: 'FUND', label: 'Fund', desc: 'Fundamentals', group: 1 },
  { id: 'XASSET', label: 'X-Asset', desc: 'Macro', group: 1 },
  { id: 'FACTOR', label: 'Factor', desc: 'Attribution', group: 2 },
  { id: 'VAL', label: 'Val', desc: 'Backtest', group: 2 },
  { id: 'STRAT', label: 'Strat', desc: 'Options Lab', group: 2 },
  { id: 'SYNTH', label: 'Synth', desc: 'Canvas', group: 2 },
  { id: 'STRESS', label: 'Stress', desc: 'Portfolio', group: 2 },
  { id: 'ALERT', label: 'Alert', desc: 'Signals', group: 2 },
  { id: 'HEDGE', label: 'Hedge', desc: 'Delta Scalp', group: 2 },
  { id: 'PAIRS', label: 'Pairs', desc: 'Coint & Kalman', group: 2 },
  { id: 'ALLOC', label: 'Alloc', desc: 'HRP & BL', group: 2 },
  { id: 'CREDIT', label: 'Credit', desc: 'Curve & Merton', group: 2 },
  { id: 'SCRIPT', label: 'Script', desc: 'Formula Lab', group: 2 },
  { id: 'SCAN', label: 'Scan', desc: 'Screener', group: 2 },
  { id: 'BLOTTER', label: 'Blotter', desc: 'Journal', group: 2 },
];

interface WorkspaceNavProps {
  active: WorkspaceId;
  onChange: (id: WorkspaceId) => void;
  orientation?: 'horizontal' | 'vertical';
}

export const WorkspaceNav: React.FC<WorkspaceNavProps> = ({
  active,
  onChange,
  orientation = 'horizontal',
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const isVertical = orientation === 'vertical';

  const updateScrollState = useCallback(() => {
    if (isVertical) return;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll > 1 && el.scrollLeft < maxScroll - 1);
  }, [isVertical]);

  useEffect(() => {
    if (isVertical) return;
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();

    const onScroll = () => updateScrollState();
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const prev = el.scrollLeft;
        el.scrollLeft += e.deltaY;
        if (el.scrollLeft !== prev) {
          e.preventDefault();
        }
      }
    };

    const ro = new ResizeObserver(() => updateScrollState());
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    document.fonts?.ready.then(() => updateScrollState()).catch(() => {});

    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
    };
  }, [isVertical, updateScrollState]);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [active]);

  const scrollByAmount = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.max(180, Math.round(el.clientWidth * 0.55));
    el.scrollBy({ left: dir * delta, behavior: 'smooth' });
  };

  if (isVertical) {
    return (
      <nav
        aria-label="Analytical workspaces"
        data-testid="workspace-nav-rail"
        className="hidden lg:flex flex-col w-[124px] shrink-0 border-r border-[var(--bg-seam)] bg-[var(--bg-panel)] select-none sticky top-0 h-[calc(100vh-100px)] min-h-[420px]"
      >
        <div className="h-8 px-2.5 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-primary)]">
            Workspaces
          </span>
        </div>

        <div
          ref={scrollRef}
          className="flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden py-0.5 scroll-smooth"
        >
          {WORKSPACES.map((ws, idx) => {
            const isActive = ws.id === active;
            const showDivider = idx > 0 && ws.group !== WORKSPACES[idx - 1].group;
            return (
              <React.Fragment key={ws.id}>
                {showDivider && (
                  <span
                    className="my-1 mx-2.5 h-px bg-[var(--border-subtle)] shrink-0"
                    aria-hidden="true"
                  />
                )}
                <button
                  ref={isActive ? activeTabRef : undefined}
                  type="button"
                  onClick={() => onChange(ws.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={`${ws.id} — ${ws.desc}`}
                  className={`relative h-[36px] w-full flex flex-col items-start justify-center px-2.5 text-left shrink-0 transition-colors duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {isActive && (
                    <span
                      className="absolute left-0 top-0 bottom-0 w-[2px] bg-[var(--accent-primary)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-mono text-[11px] font-semibold tracking-[0.02em] leading-tight">
                    {ws.id}
                  </span>
                  <span className="w-full text-[9px] font-normal text-[var(--text-muted)] leading-tight truncate">
                    {ws.desc}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </nav>
    );
  }

  const hasOverflow = canScrollLeft || canScrollRight;

  return (
    <nav
      aria-label="Analytical workspaces"
      className="relative flex lg:hidden items-stretch border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] select-none"
    >
      {hasOverflow && (
        <button
          type="button"
          onClick={() => scrollByAmount(-1)}
          disabled={!canScrollLeft}
          aria-label="Scroll workspaces left"
          title="Scroll workspaces left"
          className="flex items-center justify-center w-6 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-default cursor-pointer transition-colors duration-150"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      )}

      <div className="relative flex-1 min-w-0">
        <div
          aria-hidden="true"
          data-testid="workspace-nav-fade-left"
          className={`pointer-events-none absolute top-0 left-0 h-8 w-10 sm:w-12 z-10 bg-gradient-to-r from-[var(--bg-panel)] via-[var(--bg-panel)]/75 to-transparent transition-opacity duration-200 ${
            canScrollLeft ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <div
          ref={scrollRef}
          className="flex items-stretch overflow-x-auto overflow-y-hidden px-1 scroll-smooth"
        >
          {WORKSPACES.map((ws, idx) => {
            const isActive = ws.id === active;
            const showDivider = idx > 0 && ws.group !== WORKSPACES[idx - 1].group;
            return (
              <React.Fragment key={ws.id}>
                {showDivider && (
                  <span
                    className="self-center mx-1 h-4 w-px bg-[var(--border-subtle)] shrink-0"
                    aria-hidden="true"
                  />
                )}
                <button
                  ref={isActive ? activeTabRef : undefined}
                  type="button"
                  onClick={() => onChange(ws.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative h-8 flex items-center gap-1.5 px-2.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="font-mono text-[11px] font-semibold tracking-[0.02em]">
                    {ws.id}
                  </span>
                  {isActive && (
                    <span
                      className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--accent-primary)]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div
          aria-hidden="true"
          data-testid="workspace-nav-fade-right"
          className={`pointer-events-none absolute top-0 right-0 h-8 w-10 sm:w-12 z-10 bg-gradient-to-l from-[var(--bg-panel)] via-[var(--bg-panel)]/75 to-transparent transition-opacity duration-200 ${
            canScrollRight ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      {hasOverflow && (
        <button
          type="button"
          onClick={() => scrollByAmount(1)}
          disabled={!canScrollRight}
          aria-label="Scroll workspaces right"
          title="Scroll workspaces right"
          className="flex items-center justify-center w-6 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-default cursor-pointer transition-colors duration-150"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}
    </nav>
  );
};
