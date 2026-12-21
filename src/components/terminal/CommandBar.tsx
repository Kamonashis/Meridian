import React, { useEffect, useRef, useState } from 'react';
import { Activity, Radio, Search, WifiOff, X } from 'lucide-react';
import { Interval, LiveStreamStatus, ProvenanceStatus, Range, SearchResult, ThemeMode, WorkspaceId } from '../../lib/quant/types';
import { formatUtcClock } from '../../lib/quant/liveTicks';
import { ThemeToggle } from './ThemeToggle';
import { DataBadge } from './DataBadge';
import { ExportMenu } from './ExportMenu';
import { ShareSnapshotButton } from './ShareSnapshotButton';
import { DiagnosticsModal } from './DiagnosticsModal';
import { fmtPct, fmtPrice } from '../../lib/format';

export const PRESET_TICKERS = [
  { symbol: 'AAPL', label: 'Apple Inc.' },
  { symbol: 'NVDA', label: 'NVIDIA Corp.' },
  { symbol: 'SPY', label: 'SPDR S&P 500 ETF' },
  { symbol: 'QQQ', label: 'Invesco QQQ Trust' },
  { symbol: '^NSEI', label: 'Nifty 50 Index' },
  { symbol: 'RELIANCE.NS', label: 'Reliance Industries' },
  { symbol: '^VIX', label: 'CBOE Volatility Index' },
  { symbol: '^TNX', label: 'US 10Y Treasury Yield' },
];

const WORKSPACE_SHORTCUTS: { id: WorkspaceId; title: string }[] = [
  { id: 'TAPE', title: 'Price Mechanics, Liquidity & Microstructure' },
  { id: 'STAT', title: 'Statistical Diagnostics & Decomposition' },
  { id: 'VOL', title: 'Volatility Models, Drawdowns & Regimes' },
  { id: 'EVT', title: 'Extreme Value Theory & Tail Risk' },
  { id: 'OPT', title: 'Derivatives, Skew, GEX & RND' },
  { id: 'FUND', title: 'Point-in-Time Fundamentals & Catalysts' },
  { id: 'XASSET', title: 'Cross-Asset, Macro & Correlation Matrix' },
  { id: 'FACTOR', title: 'Multi-Factor Attribution & Peer Scorecard' },
  { id: 'VAL', title: 'Model Validation, VaR Backtest & DM Tests' },
  { id: 'STRAT', title: 'Multi-Leg Options Strategy Lab' },
  { id: 'SYNTH', title: 'Composable Multi-Pane Research Canvas' },
  { id: 'STRESS', title: 'Portfolio Stress Testing, Crisis Replay & Bootstrap' },
];

const RANGES: Range[] = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'];
const INTERVALS: Interval[] = ['1m', '5m', '15m', '1h', '1d', '1wk', '1mo'];

interface CommandBarProps {
  symbol: string;
  shortName: string;
  price: number | null;
  changePct: number | null;
  currency: string;
  range: Range;
  interval: Interval;
  provenance: ProvenanceStatus;
  theme: ThemeMode;
  liveStreamEnabled: boolean;
  liveStreamStatus: LiveStreamStatus;
  liveTickFlash: 'up' | 'down' | 'flat';
  lastTickAt: number | null;
  liveBid?: number | null;
  liveAsk?: number | null;
  onSelectSymbol: (sym: string) => void;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  onRangeChange: (r: Range) => void;
  onIntervalChange: (i: Interval) => void;
  onToggleTheme: () => void;
  onToggleLiveStream: () => void;
}

export const CommandBar: React.FC<CommandBarProps> = ({
  symbol,
  shortName,
  price,
  changePct,
  currency,
  range,
  interval,
  provenance,
  theme,
  liveStreamEnabled,
  liveStreamStatus,
  liveTickFlash,
  lastTickAt,
  liveBid,
  liveAsk,
  onSelectSymbol,
  onSelectWorkspace,
  onRangeChange,
  onIntervalChange,
  onToggleTheme,
  onToggleLiveStream,
}) => {
  const [flashTone, setFlashTone] = useState<'up' | 'down' | 'flat'>('flat');

  useEffect(() => {
    if (!liveStreamEnabled || liveTickFlash === 'flat') return;
    setFlashTone(liveTickFlash);
    const t = setTimeout(() => setFlashTone('flat'), 600);
    return () => clearTimeout(t);
  }, [lastTickAt, liveTickFlash, liveStreamEnabled]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !inInput)) {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  useEffect(() => {
    if (paletteOpen) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
      setResults([]);
    }
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    const q = query.trim();
    if (q.length < 1) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (res.ok) {
          const data = (await res.json()) as { results: SearchResult[] };
          setResults(data.results ?? []);
        }
      } catch {
        // Ignore abort
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, paletteOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = query.trim();
    const q = raw.toUpperCase();
    if (!q) return;
    if (q === '/DIAG' || q === 'DIAG' || q === 'DIAGNOSTICS') {
      setPaletteOpen(false);
      setDiagOpen(true);
      return;
    }
    const wsMatch = WORKSPACE_SHORTCUTS.find((w) => w.id === q);
    if (wsMatch) {
      onSelectWorkspace(wsMatch.id);
      setPaletteOpen(false);
      return;
    }
    onSelectSymbol(results[0]?.symbol || q);
    setPaletteOpen(false);
  };

  const pos = (changePct ?? 0) >= 0;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b t-border t-surface px-3 py-1.5 min-h-[44px]">
        {/* Left: Brand & Active Security Quote */}
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs font-bold tracking-tight text-[var(--accent-amber)] whitespace-nowrap shrink-0">
            MERIDIAN
          </span>
          <span className="h-4 w-px bg-[var(--border-hairline)] shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded border t-border t-surface-alt px-2 py-1 text-left transition-colors hover:border-[var(--accent-amber)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-amber)] cursor-pointer min-w-0"
            aria-label={`Search ticker or command. Current ticker ${symbol}`}
          >
            <Search className="h-3 w-3 t-text-muted shrink-0" />
            <span className="num text-xs font-bold t-text whitespace-nowrap">{symbol}</span>
            <span className="hidden sm:inline truncate max-w-[140px] text-[11px] t-text-muted">
              {shortName}
            </span>
            <kbd className="hidden lg:inline font-mono text-[9px] t-text-muted border t-border rounded px-1">
              /
            </kbd>
          </button>

          <div className="hidden md:flex items-baseline gap-2 shrink-0">
            <span
              data-testid="active-live-price"
              className={`num text-xs font-semibold px-1 py-0.5 rounded-sm transition-colors duration-300 ${
                flashTone === 'up'
                  ? 'bg-[var(--accent-emerald)]/20 text-[var(--accent-emerald)]'
                  : flashTone === 'down'
                    ? 'bg-[var(--accent-rose)]/20 text-[var(--accent-rose)]'
                    : 't-text'
              }`}
            >
              {price !== null ? fmtPrice(price, currency) : '—'}
            </span>
            <span
              className={`num text-[11px] font-medium ${
                changePct === null
                  ? 't-text-muted'
                  : pos
                    ? 'text-[var(--accent-emerald)]'
                    : 'text-[var(--accent-rose)]'
              }`}
            >
              {changePct !== null ? fmtPct(changePct, 2, true) : '—'}
            </span>
            {liveStreamEnabled && liveBid && liveAsk && (
              <span className="hidden 2xl:inline num text-[10px] t-text-muted">
                {fmtPrice(liveBid, currency)} × {fmtPrice(liveAsk, currency)}
              </span>
            )}
          </div>
        </div>

        {/* Right: Range, Interval, Provenance, Actions, Theme */}
        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 ml-auto">
          <div className="hidden xl:flex items-center gap-0.5 rounded border t-border t-surface-alt p-0.5" role="group" aria-label="Timeframe range">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onRangeChange(r)}
                className={`num rounded-sm px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  range === r
                    ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold'
                    : 't-text-secondary hover:t-text'
                }`}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>

          <label className="xl:hidden flex items-center">
            <span className="sr-only">Range</span>
            <select
              value={range}
              onChange={(e) => onRangeChange(e.target.value as Range)}
              aria-label="Date range"
              className="num h-8 rounded border t-border t-surface-alt px-1.5 text-[11px] t-text focus:outline-none focus:ring-1 focus:ring-[var(--accent-amber)]"
            >
              {RANGES.map((r) => (
                <option key={r} value={r}>{r.toUpperCase()}</option>
              ))}
            </select>
          </label>

          <label className="flex items-center">
            <span className="sr-only">Bar interval</span>
            <select
              value={interval}
              onChange={(e) => onIntervalChange(e.target.value as Interval)}
              aria-label="Bar interval"
              className="num h-8 rounded border t-border t-surface-alt px-1.5 text-[11px] t-text focus:outline-none focus:ring-1 focus:ring-[var(--accent-amber)]"
            >
              {INTERVALS.map((iv) => (
                <option key={iv} value={iv}>{iv}</option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={onToggleLiveStream}
            aria-pressed={liveStreamEnabled}
            data-testid="ws-stream-toggle"
            title={
              liveStreamEnabled
                ? `Live WebSocket stream (${liveStreamStatus}) · Last tick ${formatUtcClock(lastTickAt)} UTC`
                : 'Enable real-time WebSocket second-by-second tick stream'
            }
            className={`flex items-center gap-1 h-8 rounded border px-2 font-mono text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              liveStreamStatus === 'live'
                ? 'border-[var(--accent-emerald)] bg-[var(--accent-emerald)]/15 text-[var(--accent-emerald)]'
                : liveStreamEnabled
                  ? 'border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]'
                  : 't-border t-surface-alt t-text-muted hover:t-text hover:border-[var(--accent-amber)]'
            }`}
          >
            {liveStreamEnabled ? <Radio className="h-3 w-3 shrink-0" /> : <WifiOff className="h-3 w-3 shrink-0" />}
            <span>
              {liveStreamStatus === 'live'
                ? 'WS LIVE'
                : liveStreamStatus === 'connecting' || liveStreamStatus === 'reconnecting'
                  ? 'WS...'
                  : 'WS OFF'}
            </span>
          </button>

          <div className="hidden sm:flex items-center pl-0.5">
            <DataBadge status={provenance} />
          </div>

          <ShareSnapshotButton />
          <ExportMenu />

          <button
            type="button"
            onClick={() => setDiagOpen(true)}
            data-testid="diagnostics-button"
            aria-label="Open system diagnostics"
            title="System diagnostics, cache stats & workspace readiness (/diag)"
            className="flex items-center justify-center h-8 w-8 rounded border t-border t-surface-alt t-text-secondary hover:t-text hover:border-[var(--accent-cyan)] transition-colors cursor-pointer shrink-0"
          >
            <Activity className="h-3.5 w-3.5" />
          </button>

          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </header>

      <DiagnosticsModal open={diagOpen} onClose={() => setDiagOpen(false)} />

      {/* Command Palette Modal */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-16 sm:pt-24 backdrop-blur-[1px]"
          onClick={() => setPaletteOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Command and ticker search"
        >
          <div
            className="w-full max-w-xl rounded-md border t-border t-surface shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <form onSubmit={handleSubmit} className="flex items-center gap-2 border-b t-border px-3 py-2.5">
              <Search className="h-4 w-4 text-[var(--accent-amber)] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter symbol (AAPL, ^NSEI, RELIANCE.NS) or workspace (VOL, EVT, OPT)..."
                aria-label="Search ticker or workspace"
                className="num w-full bg-transparent text-sm t-text placeholder:t-text-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close command palette"
                className="p-1 t-text-muted hover:t-text cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </form>

            <div className="max-h-[60vh] overflow-y-auto">
              {query.trim().length > 0 && (
                <div className="border-b t-border p-2">
                  <div className="px-2 py-1 text-[10px] font-medium t-text-muted">
                    {loading ? 'Searching Yahoo Finance...' : 'Search Results'}
                  </div>
                  {results.length === 0 && !loading && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSymbol(query.trim().toUpperCase());
                        setPaletteOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-2 text-left text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span className="num font-semibold text-[var(--accent-amber)]">
                        Load "{query.trim().toUpperCase()}"
                      </span>
                      <span className="t-text-muted">Direct lookup</span>
                    </button>
                  )}
                  {results.map((r) => (
                    <button
                      key={`${r.symbol}-${r.exchange}`}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(r.symbol);
                        setPaletteOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="num font-semibold t-text shrink-0 w-24">{r.symbol}</span>
                        <span className="truncate t-text-secondary">{r.shortName}</span>
                      </div>
                      <span className="font-mono text-[10px] t-text-muted shrink-0">
                        {r.exchange} · {r.quoteType}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="p-2 border-b t-border">
                <div className="px-2 py-1 text-[10px] font-medium t-text-muted">Quick Securities</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
                  {PRESET_TICKERS.map((t) => (
                    <button
                      key={t.symbol}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(t.symbol);
                        setPaletteOpen(false);
                      }}
                      className={`rounded border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                        symbol === t.symbol
                          ? 'border-[var(--accent-amber)] bg-[var(--accent-amber-soft)]'
                          : 't-border hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="num text-xs font-semibold t-text">{t.symbol}</div>
                      <div className="truncate text-[10px] t-text-muted">{t.label}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-2">
                <div className="px-2 py-1 text-[10px] font-medium t-text-muted">Jump to Workspace</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {WORKSPACE_SHORTCUTS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(w.id);
                        setPaletteOpen(false);
                      }}
                      className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span className="num font-semibold text-[var(--accent-amber)] w-14 shrink-0">{w.id}</span>
                      <span className="truncate t-text-secondary">{w.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
