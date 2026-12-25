import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, CheckCheck, RefreshCw, ArrowRight } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import type { SignalRuleType } from '../../lib/quant/signals';

type PopoverFilter = 'ALL' | 'UNREAD' | 'CRITICAL';

const RULE_BADGE: Record<SignalRuleType, string> = {
  REGIME_FLIP: 'REGIME',
  VAR_BREACH: 'VAR',
  VRP_EXTREME: 'VRP',
  ZERO_GAMMA_CROSS: '0-GEX',
  CUSTOM_SCRIPT: 'SCRIPT',
};

function formatRelTime(iso: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return iso.slice(5, 10);
}

export const AlertFeedPopover: React.FC = () => {
  const {
    alertFeed,
    alertConfig,
    scannerStatus,
    watchlistGroups,
    activeWatchlistGroupId,
    runSignalScan,
    markAlertRead,
    markAllAlertsRead,
    setAlertConfig,
    applyCompoundNav,
  } = useQuantStore(
    useShallow((s) => ({
      alertFeed: s.alertFeed,
      alertConfig: s.alertConfig,
      scannerStatus: s.alertScannerStatus,
      watchlistGroups: s.watchlistGroups,
      activeWatchlistGroupId: s.activeWatchlistGroupId,
      runSignalScan: s.runSignalScan,
      markAlertRead: s.markAlertRead,
      markAllAlertsRead: s.markAllAlertsRead,
      setAlertConfig: s.setAlertConfig,
      applyCompoundNav: s.applyCompoundNav,
    })),
  );

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<PopoverFilter>('ALL');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const unreadCount = useMemo(() => alertFeed.filter((a) => !a.read).length, [alertFeed]);
  const hasUnreadCritical = useMemo(
    () => alertFeed.some((a) => !a.read && a.severity === 'CRITICAL'),
    [alertFeed],
  );
  const hasUnreadWarning = useMemo(
    () => alertFeed.some((a) => !a.read && a.severity === 'WARNING'),
    [alertFeed],
  );

  const filtered = useMemo(() => {
    if (filter === 'UNREAD') return alertFeed.filter((a) => !a.read);
    if (filter === 'CRITICAL') return alertFeed.filter((a) => a.severity === 'CRITICAL');
    return alertFeed;
  }, [alertFeed, filter]);

  const monitoredCount = useMemo(() => {
    const grp = watchlistGroups.find((g) => g.id === activeWatchlistGroupId) ?? watchlistGroups[0];
    return grp?.symbols.length ?? 0;
  }, [watchlistGroups, activeWatchlistGroupId]);

  const badgeTone = hasUnreadCritical
    ? 'border-[var(--neg)]/60 bg-[var(--neg-soft)] text-[var(--neg)]'
    : hasUnreadWarning
      ? 'border-[var(--warn)]/60 bg-[var(--warn-soft)] text-[var(--warn)]'
      : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)]';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="alert-feed-trigger"
        title={`Live signals (${unreadCount} unread) · Click to open feed`}
        className={`relative inline-flex items-center gap-1 h-[26px] px-1.5 rounded-[3px] border font-mono text-[10px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 hover:border-[var(--border-strong)] ${badgeTone}`}
      >
        {alertConfig.muted ? (
          <BellOff className="h-3 w-3 shrink-0" />
        ) : (
          <Bell className="h-3 w-3 shrink-0" />
        )}
        <span className="tabular-nums leading-none">{unreadCount}</span>
        {scannerStatus.isScanning && (
          <span
            className="inline-block h-[5px] w-[5px] rounded-full bg-[var(--accent-primary)] animate-pulse"
            aria-label="Scanning signals"
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Live signal alerts feed"
          data-testid="alert-feed-popover"
          className="fixed sm:absolute right-2 sm:right-0 top-[46px] sm:top-8 z-50 w-[390px] max-w-[calc(100vw-16px)] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_14px_36px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col"
        >
          {/* Header (exact 32px) */}
          <div className="h-8 px-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-primary)]">
              Live Signals
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void runSignalScan()}
                disabled={scannerStatus.isScanning}
                title="Scan active watchlist now"
                className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${scannerStatus.isScanning ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
                SCAN
              </button>
              <button
                type="button"
                onClick={markAllAlertsRead}
                title="Mark all alerts read"
                className="h-5 px-1.5 inline-flex items-center gap-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <CheckCheck className="h-2.5 w-2.5" />
                READ
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  applyCompoundNav({ workspace: 'ALERT' });
                }}
                className="h-5 px-1.5 inline-flex items-center gap-0.5 rounded-[2px] border border-[var(--accent-primary)]/50 bg-[var(--accent-primary-soft)] font-mono text-[9px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
              >
                OPEN ALERT
                <ArrowRight className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>

          {/* Filter Strip (exact 26px) */}
          <div className="h-[26px] px-3 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] shrink-0">
            <div className="flex items-center gap-1">
              {(['ALL', 'UNREAD', 'CRITICAL'] as PopoverFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`h-[18px] px-1.5 rounded-[2px] font-mono text-[9px] font-medium cursor-pointer transition-colors ${
                    filter === f
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--border-strong)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAlertConfig({ muted: !alertConfig.muted })}
              className={`h-[18px] px-1.5 rounded-[2px] border font-mono text-[9px] cursor-pointer transition-colors ${
                alertConfig.muted
                  ? 'border-[var(--warn)]/50 bg-[var(--warn-soft)] text-[var(--warn)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {alertConfig.muted ? 'MUTED' : 'MUTE'}
            </button>
          </div>

          {/* Alert Rows (max height 340px) */}
          <div className="max-h-[340px] overflow-y-auto bg-[var(--bg-panel)]">
            {filtered.length === 0 ? (
              <div className="px-3 py-8 text-center font-mono text-[10px] text-[var(--text-muted)]">
                {scannerStatus.isScanning
                  ? 'Scanning monitored tickers…'
                  : 'No signals match this filter. Click SCAN to evaluate live rules.'}
              </div>
            ) : (
              filtered.slice(0, 40).map((alert) => {
                const stripeColor =
                  alert.severity === 'CRITICAL'
                    ? 'var(--neg)'
                    : alert.severity === 'WARNING'
                      ? 'var(--warn)'
                      : 'var(--series-4)';
                return (
                  <button
                    key={alert.id}
                    type="button"
                    onClick={() => {
                      markAlertRead(alert.id);
                      setOpen(false);
                      applyCompoundNav({ symbol: alert.symbol, workspace: alert.targetWorkspace });
                    }}
                    className={`relative w-full px-3 py-2 text-left border-b border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors ${
                      alert.read ? 'opacity-70' : 'bg-[var(--bg-panel)]'
                    }`}
                  >
                    <span
                      className="absolute left-0 top-0 bottom-0 w-[2px]"
                      style={{ backgroundColor: stripeColor }}
                      aria-hidden="true"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                          {alert.symbol}
                        </span>
                        <span className="px-1 h-[15px] inline-flex items-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[8px] font-medium text-[var(--text-secondary)]">
                          {RULE_BADGE[alert.ruleType]}
                        </span>
                        {!alert.read && (
                          <span
                            className="inline-block h-[5px] w-[5px] rounded-full shrink-0"
                            style={{ backgroundColor: stripeColor }}
                          />
                        )}
                      </div>
                      <span className="font-mono text-[9px] text-[var(--text-muted)] tabular-nums shrink-0">
                        {formatRelTime(alert.triggeredAt)}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-secondary)] leading-snug mt-0.5 truncate">
                      {alert.detailLine}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer (exact 24px) */}
          <div className="h-6 px-3 flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[9px] text-[var(--text-muted)] shrink-0">
            <span className="tabular-nums">
              {monitoredCount} MONITORED
            </span>
            <span className="tabular-nums">
              {scannerStatus.lastScanAt
                ? `LAST SCAN ${scannerStatus.lastScanAt.slice(11, 19)} UTC`
                : 'AWAITING SCAN'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
