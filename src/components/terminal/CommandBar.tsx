import React, { useEffect, useState } from 'react';
import { PanelRight, Radio, Search, Sparkles, WifiOff } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Interval, LiveStreamStatus, ProvenanceStatus, Range, ThemeMode, WorkspaceId } from '../../lib/quant/types';
import { formatUtcClock } from '../../lib/quant/liveTicks';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { ThemeToggle } from './ThemeToggle';
import { ExportMenu } from './ExportMenu';
import { ShareSnapshotButton } from './ShareSnapshotButton';
import { DiagnosticsModal } from './DiagnosticsModal';
import { AlertFeedPopover } from './AlertFeedPopover';
import { SegmentedControl } from '../ui/SegmentedControl';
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

const INTERVAL_OPTS: { value: Interval; label: string }[] = [
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '1d', label: '1d' },
  { value: '1wk', label: '1wk' },
  { value: '1mo', label: '1mo' },
];

const RANGE_OPTS: { value: Range; label: string }[] = [
  { value: '5d', label: '5D' },
  { value: '1mo', label: '1M' },
  { value: '6mo', label: '6M' },
  { value: '1y', label: '1Y' },
  { value: '2y', label: '2Y' },
  { value: '5y', label: '5Y' },
  { value: 'max', label: 'MAX' },
];

const ALL_RANGES: Range[] = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'];
const ALL_INTERVALS: Interval[] = ['1m', '5m', '15m', '1h', '1d', '1wk', '1mo'];

interface CommandBarProps {
  symbol: string;
  shortName: string;
  price: number | null;
  changePct: number | null;
  currency: string;
  range: Range;
  interval: Interval;
  benchmark?: string;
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
  benchmark = '^GSPC',
  provenance,
  theme,
  liveStreamEnabled,
  liveStreamStatus,
  liveTickFlash,
  lastTickAt,
  liveBid,
  liveAsk,
  onRangeChange,
  onIntervalChange,
  onToggleTheme,
  onToggleLiveStream,
}) => {
  const [flashTone, setFlashTone] = useState<'up' | 'down' | 'flat'>('flat');
  const {
    isWatchlistOpen,
    toggleWatchlist,
    isCopilotOpen,
    toggleCopilot,
    openCommandPalette,
    isDiagnosticsOpen,
    setDiagnosticsOpen,
  } = useQuantStore(
    useShallow((s) => ({
      isWatchlistOpen: s.isWatchlistOpen,
      toggleWatchlist: s.toggleWatchlist,
      isCopilotOpen: s.isCopilotOpen,
      toggleCopilot: s.toggleCopilot,
      openCommandPalette: s.openCommandPalette,
      isDiagnosticsOpen: s.isDiagnosticsOpen,
      setDiagnosticsOpen: s.setDiagnosticsOpen,
    })),
  );

  useEffect(() => {
    if (!liveStreamEnabled || liveTickFlash === 'flat') return;
    setFlashTone(liveTickFlash);
    const t = setTimeout(() => setFlashTone('flat'), 550);
    return () => clearTimeout(t);
  }, [lastTickAt, liveTickFlash, liveStreamEnabled]);

  const pos = (changePct ?? 0) >= 0;
  const dotColor =
    liveStreamStatus === 'live'
      ? 'bg-[var(--pos)]'
      : provenance === 'LIVE'
        ? 'bg-[var(--pos)]'
        : provenance === 'CACHED'
          ? 'bg-[var(--series-4)]'
          : 'bg-[var(--warn)]';

  return (
    <>
      <header className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 min-h-[44px] lg:h-11 px-3 py-1 lg:py-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        {/* Left: Brand Mark + Ticker Command Input + Interval/Range Controls */}
        <div className="flex items-center gap-2 min-w-0">
          {/* Aleph (ℵ) terminal brand mark */}
          <div className="flex items-center gap-2 shrink-0 select-none pl-0.5" data-testid="aleph-brand-mark">
            <span
              className="inline-flex items-center justify-center h-[20px] w-[20px] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--accent-primary)] shrink-0"
              aria-hidden="true"
            >
              <svg viewBox="0 0 32 32" className="h-[15px] w-[15px]" fill="none">
                <path d="M8.5 7.5 L23.5 24.5" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" />
                <path d="M17.8 14.5 C20.6 12.6 22.8 10.6 22.8 7.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="square" />
                <path d="M14.2 17.5 C11.4 19.4 9.2 21.4 9.2 24.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="square" />
                <path d="M6.6 7.5 H11.2 M20.8 24.5 H25.4 M20.4 7.5 H24.8 M7.2 24.5 H11.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
              </svg>
            </span>
            <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-[var(--text-primary)] whitespace-nowrap hidden sm:inline">
              Aleph
            </span>
          </div>

          <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0 hidden sm:inline-block" aria-hidden="true" />

          {/* Ticker & Command Input trigger (opens centralized CommandPalette) */}
          <button
            type="button"
            onClick={openCommandPalette}
            data-testid="command-palette-trigger"
            aria-label={`Search ticker or command. Current ticker ${symbol}`}
            title={`${shortName} · Open Command Palette (/ or Ctrl+K)`}
            className="h-[26px] w-[176px] sm:w-[232px] lg:w-[268px] px-2 rounded-[3px] bg-[var(--bg-control)] border border-[var(--border-strong)] hover:border-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] flex items-center justify-between gap-2 transition-colors duration-150 cursor-pointer min-w-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Search className="h-3 w-3 text-[var(--text-muted)] shrink-0" />
              <span className="font-mono font-semibold text-[12px] text-[var(--text-primary)] whitespace-nowrap">
                {symbol}
              </span>
              <span
                data-testid="active-live-price"
                className={`font-mono tabular-nums text-[11px] font-medium px-1 rounded-[2px] transition-colors duration-200 whitespace-nowrap ${
                  flashTone === 'up'
                    ? 'bg-[var(--pos-soft)] text-[var(--pos)]'
                    : flashTone === 'down'
                      ? 'bg-[var(--neg-soft)] text-[var(--neg)]'
                      : 'text-[var(--text-secondary)]'
                }`}
              >
                {price !== null ? fmtPrice(price, currency) : '—'}
              </span>
              <span
                className={`hidden sm:inline font-mono tabular-nums text-[10px] font-medium whitespace-nowrap ${
                  changePct === null
                    ? 'text-[var(--text-muted)]'
                    : pos
                      ? 'text-[var(--pos)]'
                      : 'text-[var(--neg)]'
                }`}
              >
                {changePct !== null ? fmtPct(changePct, 2, true) : '—'}
              </span>
            </div>
            <kbd className="font-mono text-[9px] text-[var(--text-muted)] border border-[var(--border-subtle)] bg-[var(--bg-panel)] rounded-[2px] px-1 leading-[14px] shrink-0 hidden sm:inline">
              /
            </kbd>
          </button>

          {liveStreamEnabled && liveBid && liveAsk && (
            <span className="hidden 2xl:inline font-mono tabular-nums text-[10px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
              {fmtPrice(liveBid, currency)} × {fmtPrice(liveAsk, currency)}
            </span>
          )}

          {/* Center-Left: Compact Segmented Controls for Interval & Range */}
          <div className="hidden xl:flex items-center gap-2 pl-1 shrink-0">
            <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />
            <SegmentedControl
              options={INTERVAL_OPTS}
              value={interval}
              onChange={onIntervalChange}
              size="sm"
              ariaLabel="Bar interval"
            />
            <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />
            <SegmentedControl
              options={RANGE_OPTS}
              value={range}
              onChange={onRangeChange}
              size="sm"
              ariaLabel="Timeframe range"
            />
          </div>
        </div>

        {/* Right: Mobile Selects, Benchmark Pill, Diagnostics Dot, WS Toggle, Share, Export, Theme */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <label className="xl:hidden flex items-center">
            <span className="sr-only">Interval</span>
            <select
              value={interval}
              onChange={(e) => onIntervalChange(e.target.value as Interval)}
              aria-label="Bar interval"
              className="h-[26px] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            >
              {ALL_INTERVALS.map((iv) => (
                <option key={iv} value={iv}>{iv}</option>
              ))}
            </select>
          </label>

          <label className="xl:hidden flex items-center">
            <span className="sr-only">Range</span>
            <select
              value={range}
              onChange={(e) => onRangeChange(e.target.value as Range)}
              aria-label="Date range"
              className="h-[26px] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            >
              {ALL_RANGES.map((r) => (
                <option key={r} value={r}>{r.toUpperCase()}</option>
              ))}
            </select>
          </label>

          <span className="hidden lg:inline-flex items-center h-[26px] px-2 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] whitespace-nowrap shrink-0">
            <span className="text-[var(--text-muted)] mr-1">BM:</span>
            <span className="text-[var(--text-primary)] font-medium">{benchmark}</span>
          </span>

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
            className={`hidden sm:inline-flex items-center gap-1 h-[26px] rounded-[3px] border px-2 font-mono text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
              liveStreamStatus === 'live'
                ? 'border-[var(--pos)]/50 bg-[var(--pos-soft)] text-[var(--pos)]'
                : liveStreamEnabled
                  ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
          >
            {liveStreamEnabled ? <Radio className="h-3 w-3 shrink-0" /> : <WifiOff className="h-3 w-3 shrink-0" />}
            <span>
              {liveStreamStatus === 'live'
                ? 'LIVE'
                : liveStreamStatus === 'connecting' || liveStreamStatus === 'reconnecting'
                  ? 'SYNC'
                  : 'WS'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDiagnosticsOpen(true)}
            data-testid="diagnostics-button"
            aria-label="Open system diagnostics"
            title={`Data status: ${provenance} · Open diagnostics (DIAG)`}
            className="inline-flex items-center justify-center h-[26px] w-[26px] rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-control)] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer shrink-0"
          >
            <span className={`inline-block h-[6px] w-[6px] rounded-full ${dotColor}`} />
          </button>

          <AlertFeedPopover />

          <button
            type="button"
            onClick={toggleCopilot}
            aria-pressed={isCopilotOpen}
            aria-label="Toggle Quant Co-Pilot"
            data-testid="copilot-toggle-button"
            title="Toggle Quant Co-Pilot Drawer (Ctrl+J)"
            className={`inline-flex items-center gap-1 h-[26px] px-1.5 rounded-[3px] border font-mono text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
              isCopilotOpen
                ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" />
            <span>AI</span>
          </button>

          <ShareSnapshotButton />
          <ExportMenu />
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button
            type="button"
            onClick={toggleWatchlist}
            aria-pressed={isWatchlistOpen}
            aria-label="Toggle Watchlist Rail"
            data-testid="watchlist-toggle-button"
            title="Toggle Watchlist Rail (Ctrl+B or ])"
            className={`inline-flex items-center gap-1 h-[26px] px-1.5 rounded-[3px] border font-mono text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
              isWatchlistOpen
                ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
          >
            <PanelRight className="h-3 w-3 shrink-0" />
            <span>WL</span>
          </button>
        </div>
      </header>

      <DiagnosticsModal open={isDiagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
    </>
  );
};
