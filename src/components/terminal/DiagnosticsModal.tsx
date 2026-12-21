import React, { useEffect, useState } from 'react';
import { Activity, RefreshCw, X } from 'lucide-react';
import { useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import { getDiagnosticsSnapshot } from '../../lib/diagnostics';
import type { CacheStats } from '../../lib/server/cache';
import type { WorkspaceId } from '../../lib/quant/types';
import { fmtNum, fmtPct } from '../../lib/format';

interface DiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ReadinessItem {
  workspace: WorkspaceId;
  status: 'READY' | 'LIMITED' | 'UNAVAILABLE';
  reason: string;
}

export const DiagnosticsModal: React.FC<DiagnosticsModalProps> = ({ open, onClose }) => {
  const storeApi = useQuantStoreApi();
  const chartRegistry = useChartRegistry();
  const [serverStats, setServerStats] = useState<CacheStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  const loadCacheStats = () => {
    setLoading(true);
    fetch('/api/system/cache-stats', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<CacheStats>) : null))
      .then((data) => setServerStats(data))
      .catch(() => setServerStats(null))
      .finally(() => setLoading(false));
    setTick((n) => n + 1);
  };

  useEffect(() => {
    if (!open) return;
    loadCacheStats();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const state = storeApi.getState();
  const clientDiag = getDiagnosticsSnapshot();
  const barCount = state.history?.bars.length ?? 0;
  const optCount = (state.options?.calls.length ?? 0) + (state.options?.puts.length ?? 0);
  const chartCount = chartRegistry?.getRegisteredCount() ?? 0;
  const chartTitles = chartRegistry?.getRegisteredTitles() ?? [];

  const readiness: ReadinessItem[] = [
    {
      workspace: 'TAPE',
      status: barCount >= 20 ? 'READY' : barCount > 0 ? 'LIMITED' : 'UNAVAILABLE',
      reason: barCount > 0 ? `${barCount} OHLCV bars loaded` : 'No price history',
    },
    {
      workspace: 'STAT',
      status: barCount >= 60 ? 'READY' : barCount >= 15 ? 'LIMITED' : 'UNAVAILABLE',
      reason: barCount >= 60 ? `Full diagnostics (N=${barCount})` : `Short sample (N=${barCount})`,
    },
    {
      workspace: 'VOL',
      status: barCount >= 100 ? 'READY' : barCount >= 30 ? 'LIMITED' : 'UNAVAILABLE',
      reason: barCount >= 100 ? `GARCH/HAR/Regimes ready` : `Limited window (N=${barCount})`,
    },
    {
      workspace: 'EVT',
      status: barCount >= 250 ? 'READY' : barCount >= 60 ? 'LIMITED' : 'UNAVAILABLE',
      reason: barCount >= 250 ? `POT-GPD tail calibrated` : barCount >= 60 ? `Thin tail sample (N=${barCount})` : 'Insufficient tail history',
    },
    {
      workspace: 'OPT',
      status: state.options?.hasOptions && optCount > 0 ? 'READY' : state.options ? 'UNAVAILABLE' : 'LIMITED',
      reason: state.options?.hasOptions ? `${optCount} contracts · ${state.options.selectedExpiration}` : state.options ? 'No listed options chain' : 'Awaiting chain load',
    },
    {
      workspace: 'FUND',
      status: state.fundamentals && state.fundamentals.quarterly.length >= 4 ? 'READY' : state.fundamentals ? 'LIMITED' : 'UNAVAILABLE',
      reason: state.fundamentals ? `${state.fundamentals.quarterly.length} quarters (PIT lag)` : 'Fundamentals not loaded',
    },
    {
      workspace: 'XASSET',
      status: state.multi && state.multi.symbols.length >= 2 ? 'READY' : 'LIMITED',
      reason: state.multi ? `${state.multi.symbols.length} aligned series` : 'Loads on XASSET tab open',
    },
    {
      workspace: 'FACTOR',
      status: state.factors && state.factors.alignedDates.length >= 60 ? 'READY' : 'LIMITED',
      reason: state.factors ? `${state.factors.factorSymbols.length} factor proxies · ${state.factors.peerSnapshots.length} peers` : 'Loads on FACTOR tab open',
    },
    {
      workspace: 'VAL',
      status: barCount >= 260 ? 'READY' : barCount >= 90 ? 'LIMITED' : 'UNAVAILABLE',
      reason: barCount >= 260 ? 'Rolling 250d OOS VaR backtest' : `Needs ≥260 bars (have ${barCount})`,
    },
    {
      workspace: 'STRAT',
      status: state.options?.hasOptions ? 'READY' : 'UNAVAILABLE',
      reason: state.options?.hasOptions ? 'Live options pricing active' : 'No options chain for ticker',
    },
    {
      workspace: 'SYNTH',
      status: barCount >= 20 ? 'READY' : 'UNAVAILABLE',
      reason: state.quantContext ? 'Feature bundle synced' : 'Awaiting quant context',
    },
    {
      workspace: 'STRESS',
      status: state.portfolioPositions.length > 0 && state.stressData ? 'READY' : state.portfolioPositions.length > 0 ? 'LIMITED' : 'UNAVAILABLE',
      reason: state.stressData
        ? `${state.portfolioPositions.length} positions · ${state.stressData.lookbackDates.length} lookback bars`
        : `${state.portfolioPositions.length} positions (loads on STRESS tab)`,
    },
  ];

  const badgeClass = (status: ReadinessItem['status']) =>
    status === 'READY'
      ? 'text-[var(--accent-emerald)] border-[var(--accent-emerald)]/40 bg-[var(--accent-emerald)]/10'
      : status === 'LIMITED'
        ? 'text-[var(--accent-amber)] border-[var(--accent-amber)]/40 bg-[var(--accent-amber)]/10'
        : 'text-[var(--accent-rose)] border-[var(--accent-rose)]/40 bg-[var(--accent-rose)]/10';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="System Diagnostics"
      data-testid="diagnostics-modal"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] overflow-y-auto rounded border t-border t-surface shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b t-border px-3 py-2.5 sticky top-0 t-surface z-10">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="h-4 w-4 text-[var(--accent-cyan)] shrink-0" />
            <span className="font-mono text-xs font-semibold t-text truncate">
              SYSTEM DIAGNOSTICS & READINESS
            </span>
            <span className="hidden sm:inline font-mono text-[10px] t-text-muted">
              {state.symbol} · {state.workspace}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadCacheStats}
              className="flex items-center gap-1 rounded border t-border t-surface-alt px-2 py-1 font-mono text-[10px] t-text-secondary hover:t-text cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close diagnostics modal"
              className="rounded border t-border t-surface-alt p-1 t-text-muted hover:t-text cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="p-3 flex flex-col gap-3 text-[11px]" data-refresh={tick}>
          {/* Top Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[var(--border-hairline)] border t-border">
            <div className="t-surface-alt px-2.5 py-2">
              <div className="font-mono text-[9px] t-text-muted uppercase">Server LRU Cache</div>
              <div className="num text-xs font-semibold t-text mt-0.5">
                {serverStats ? `${serverStats.entries} / ${serverStats.maxEntries}` : '—'}
              </div>
              <div className="num text-[9px] t-text-muted">
                Hit rate: {serverStats ? fmtPct(serverStats.hitRate, 1) : '—'}
              </div>
            </div>
            <div className="t-surface-alt px-2.5 py-2">
              <div className="font-mono text-[9px] t-text-muted uppercase">Hits / Miss / Coal.</div>
              <div className="num text-xs font-semibold text-[var(--accent-cyan)] mt-0.5">
                {serverStats ? `${serverStats.hits} / ${serverStats.misses} / ${serverStats.coalesced}` : '—'}
              </div>
              <div className="num text-[9px] t-text-muted">
                Evictions: {serverStats ? serverStats.evictions : '—'}
              </div>
            </div>
            <div className="t-surface-alt px-2.5 py-2">
              <div className="font-mono text-[9px] t-text-muted uppercase">Mounted ECharts</div>
              <div className="num text-xs font-semibold text-[var(--accent-amber)] mt-0.5">
                {chartCount} active
              </div>
              <div className="num text-[9px] t-text-muted truncate">
                {chartTitles[0] || 'None registered'}
              </div>
            </div>
            <div className="t-surface-alt px-2.5 py-2">
              <div className="font-mono text-[9px] t-text-muted uppercase">WS Live Stream</div>
              <div className="num text-xs font-semibold t-text mt-0.5 uppercase">
                {state.liveStreamStatus}
              </div>
              <div className="num text-[9px] t-text-muted">
                Ticks rx: {state.liveTickCount}
              </div>
            </div>
          </div>

          {/* Active QuantStore Cache Key */}
          <div className="border t-border t-surface-alt px-2.5 py-1.5 font-mono text-[10px] break-all">
            <span className="t-text-muted">Active QuantStore Key: </span>
            <span className="text-[var(--accent-amber)]">{state.quantContext?.cacheKey || 'uninitialized'}</span>
          </div>

          {/* Two-column: Compute Timings + API X-Cache */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="border t-border">
              <div className="px-2.5 py-1.5 border-b t-border t-surface-alt font-mono text-[10px] font-semibold t-text-secondary">
                Client Quant Compute Timings
              </div>
              <div className="p-2 flex flex-col gap-1 font-mono text-[10px]">
                {clientDiag.quantTimings.length === 0 && (
                  <span className="t-text-muted">No timings recorded yet.</span>
                )}
                {clientDiag.quantTimings.map((t) => (
                  <div key={t.name} className="flex items-center justify-between gap-2">
                    <span className="truncate t-text-secondary">{t.name}</span>
                    <span className="num shrink-0 t-text">
                      {fmtNum(t.lastMs, 1)}ms <span className="t-text-muted">(max {fmtNum(t.maxMs, 1)}ms · {t.runs}×)</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="border t-border">
              <div className="px-2.5 py-1.5 border-b t-border t-surface-alt font-mono text-[10px] font-semibold t-text-secondary">
                Recent API X-Cache Provenance
              </div>
              <div className="p-2 flex flex-col gap-1 font-mono text-[10px]">
                {clientDiag.apiCacheEvents.length === 0 && (
                  <span className="t-text-muted">No API headers captured yet.</span>
                )}
                {clientDiag.apiCacheEvents.map((ev) => (
                  <div key={ev.route} className="flex items-center justify-between gap-2">
                    <span className="truncate t-text-secondary">{ev.route}</span>
                    <span className="num shrink-0 flex items-center gap-1.5">
                      <span
                        className={
                          ev.status === 'HIT'
                            ? 'text-[var(--accent-emerald)] font-semibold'
                            : ev.status === 'MISS'
                              ? 'text-[var(--accent-amber)] font-semibold'
                              : 't-text-muted'
                        }
                      >
                        {ev.status}
                      </span>
                      <span className="t-text-muted">{fmtNum(ev.durationMs, 0)}ms</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 12-Workspace Data Readiness Checklist */}
          <div className="border t-border">
            <div className="px-2.5 py-1.5 border-b t-border t-surface-alt font-mono text-[10px] font-semibold t-text-secondary">
              12-Workspace Data Readiness Matrix
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[var(--border-hairline)]">
              {readiness.map((item) => (
                <div key={item.workspace} className="t-surface px-2.5 py-2 flex flex-col gap-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold t-text">{item.workspace}</span>
                    <span className={`font-mono text-[9px] font-semibold px-1 py-0.5 border rounded-sm ${badgeClass(item.status)}`}>
                      {item.status}
                    </span>
                  </div>
                  <span className="text-[10px] t-text-muted truncate" title={item.reason}>
                    {item.reason}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
