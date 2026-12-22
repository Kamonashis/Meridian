import React, { useEffect, useState } from 'react';
import { Activity, RefreshCw, X } from 'lucide-react';
import { useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import { getDiagnosticsSnapshot } from '../../lib/diagnostics';
import type { CacheStats } from '../../lib/server/cache';
import type { WorkspaceId } from '../../lib/quant/types';
import { fmtNum, fmtPct } from '../../lib/format';
import { StatusPill } from '../ui/StatusPill';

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

  const statusTone = (status: ReadinessItem['status']) =>
    status === 'READY' ? 'pass' : status === 'LIMITED' ? 'warn' : 'fail';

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
        className="w-full max-w-3xl max-h-[86vh] overflow-y-auto rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_24px_64px_rgba(0,0,0,0.55)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 h-8 border-b border-[var(--border-subtle)] px-3 sticky top-0 bg-[var(--bg-panel)] z-10">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
            <span className="font-mono text-[10px] font-semibold tracking-[0.08em] uppercase text-[var(--text-primary)] truncate">
              System Diagnostics & Readiness
            </span>
            <span className="hidden sm:inline font-mono text-[10px] text-[var(--text-muted)]">
              {state.symbol} · {state.workspace}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadCacheStats}
              className="flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close diagnostics modal"
              className="flex items-center justify-center h-[22px] w-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-px bg-[var(--bg-seam)] text-[11px]" data-refresh={tick}>
          {/* Top Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[var(--bg-seam)]">
            <div className="bg-[var(--bg-panel)] px-3 py-2">
              <div className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)] uppercase">Server LRU Cache</div>
              <div className="num font-mono text-[15px] font-medium text-[var(--text-primary)] mt-0.5 leading-tight">
                {serverStats ? `${serverStats.entries} / ${serverStats.maxEntries}` : '—'}
              </div>
              <div className="num font-mono text-[10px] text-[var(--text-muted)] mt-0.5">
                Hit rate {serverStats ? fmtPct(serverStats.hitRate, 1) : '—'}
              </div>
            </div>
            <div className="bg-[var(--bg-panel)] px-3 py-2">
              <div className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)] uppercase">Hits / Miss / Coal.</div>
              <div className="num font-mono text-[15px] font-medium text-[var(--series-4)] mt-0.5 leading-tight">
                {serverStats ? `${serverStats.hits} / ${serverStats.misses} / ${serverStats.coalesced}` : '—'}
              </div>
              <div className="num font-mono text-[10px] text-[var(--text-muted)] mt-0.5">
                Evictions {serverStats ? serverStats.evictions : '—'}
              </div>
            </div>
            <div className="bg-[var(--bg-panel)] px-3 py-2">
              <div className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)] uppercase">Mounted ECharts</div>
              <div className="num font-mono text-[15px] font-medium text-[var(--accent-primary)] mt-0.5 leading-tight">
                {chartCount} active
              </div>
              <div className="font-mono text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                {chartTitles[0] || 'None registered'}
              </div>
            </div>
            <div className="bg-[var(--bg-panel)] px-3 py-2">
              <div className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)] uppercase">WS Live Stream</div>
              <div className="num font-mono text-[15px] font-medium text-[var(--text-primary)] mt-0.5 leading-tight uppercase">
                {state.liveStreamStatus}
              </div>
              <div className="num font-mono text-[10px] text-[var(--text-muted)] mt-0.5">
                Ticks rx {state.liveTickCount}
              </div>
            </div>
          </div>

          {/* Active QuantStore Cache Key */}
          <div className="bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-[10px] break-all">
            <span className="text-[var(--text-muted)] uppercase tracking-[0.05em]">QuantStore Key · </span>
            <span className="text-[var(--accent-primary)]">{state.quantContext?.cacheKey || 'uninitialized'}</span>
          </div>

          {/* Two-column: Compute Timings + API X-Cache */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <div className="bg-[var(--bg-panel)]">
              <div className="h-7 px-3 flex items-center border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                Client Quant Compute Timings
              </div>
              <div className="divide-y divide-[var(--border-subtle)] font-mono text-[10px]">
                {clientDiag.quantTimings.length === 0 && (
                  <div className="px-3 py-2 text-[var(--text-muted)]">No timings recorded yet.</div>
                )}
                {clientDiag.quantTimings.map((t) => (
                  <div key={t.name} className="h-7 px-3 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]">
                    <span className="truncate text-[var(--text-secondary)]">{t.name}</span>
                    <span className="num shrink-0 text-[var(--text-primary)]">
                      {fmtNum(t.lastMs, 1)}ms <span className="text-[var(--text-muted)]">(max {fmtNum(t.maxMs, 1)}ms · {t.runs}×)</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[var(--bg-panel)]">
              <div className="h-7 px-3 flex items-center border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                Recent API X-Cache Provenance
              </div>
              <div className="divide-y divide-[var(--border-subtle)] font-mono text-[10px]">
                {clientDiag.apiCacheEvents.length === 0 && (
                  <div className="px-3 py-2 text-[var(--text-muted)]">No API headers captured yet.</div>
                )}
                {clientDiag.apiCacheEvents.map((ev) => (
                  <div key={ev.route} className="h-7 px-3 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]">
                    <span className="truncate text-[var(--text-secondary)]">{ev.route}</span>
                    <span className="num shrink-0 flex items-center gap-2">
                      <StatusPill
                        tone={ev.status === 'HIT' ? 'pass' : ev.status === 'MISS' ? 'warn' : 'neutral'}
                      >
                        {ev.status}
                      </StatusPill>
                      <span className="text-[var(--text-muted)] w-10 text-right">{fmtNum(ev.durationMs, 0)}ms</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 12-Workspace Data Readiness Checklist */}
          <div className="bg-[var(--bg-panel)]">
            <div className="h-7 px-3 flex items-center border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
              12-Workspace Data Readiness Matrix
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-[var(--bg-seam)]">
              {readiness.map((item) => (
                <div key={item.workspace} className="bg-[var(--bg-panel)] px-3 py-2 flex flex-col gap-1 min-w-0 hover:bg-[var(--bg-hover)] transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">{item.workspace}</span>
                    <StatusPill tone={statusTone(item.status)}>{item.status}</StatusPill>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)] truncate" title={item.reason}>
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
