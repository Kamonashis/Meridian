import React, { useEffect, useRef } from 'react';
import { AlertOctagon, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';

/**
 * Non-blocking background alert scanner scheduler.
 * - Triggers initial scan 1.5s after client hydration so primary charts load immediately.
 * - Honors `autoScanMinutes` (0 | 5 | 15 | 30) and pauses automatically when tab is hidden.
 * - Renders a single crisp 320px critical alert toast when new unmuted CRITICAL alerts fire.
 */
export const AlertScheduler: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const initialDoneRef = useRef(false);

  const { autoScanMinutes, criticalToast, dismissCriticalAlertToast, applyCompoundNav, markAlertRead } =
    useQuantStore(
      useShallow((s) => ({
        autoScanMinutes: s.alertConfig.autoScanMinutes,
        criticalToast: s.criticalAlertToast,
        dismissCriticalAlertToast: s.dismissCriticalAlertToast,
        applyCompoundNav: s.applyCompoundNav,
        markAlertRead: s.markAlertRead,
      })),
    );

  // Initial non-blocking scan 1.5s post-hydration
  useEffect(() => {
    if (initialDoneRef.current) return;
    initialDoneRef.current = true;
    const t = window.setTimeout(() => {
      if (document.hidden) return;
      void storeApi.getState().runSignalScan();
    }, 1500);
    return () => window.clearTimeout(t);
  }, [storeApi]);

  // Periodic scan interval respecting document.hidden
  useEffect(() => {
    if (!autoScanMinutes || autoScanMinutes <= 0) return;
    const ms = autoScanMinutes * 60_000;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void storeApi.getState().runSignalScan();
    }, ms);
    return () => window.clearInterval(id);
  }, [autoScanMinutes, storeApi]);

  // Auto-dismiss critical toast after 9 seconds
  useEffect(() => {
    if (!criticalToast) return;
    const t = window.setTimeout(() => dismissCriticalAlertToast(), 9000);
    return () => window.clearTimeout(t);
  }, [criticalToast, dismissCriticalAlertToast]);

  if (!criticalToast) return null;

  return (
    <div
      role="alert"
      data-testid="critical-alert-toast"
      className="fixed bottom-3 right-3 z-50 w-[320px] max-w-[calc(100vw-24px)] rounded-[3px] border border-[var(--neg)] bg-[var(--bg-elevated)] shadow-[0_14px_36px_rgba(0,0,0,0.45)] overflow-hidden"
    >
      <div className="flex items-start gap-2.5 p-2.5">
        <AlertOctagon className="h-4 w-4 text-[var(--neg)] shrink-0 mt-0.5" />
        <button
          type="button"
          onClick={() => {
            markAlertRead(criticalToast.id);
            applyCompoundNav({ symbol: criticalToast.symbol, workspace: criticalToast.targetWorkspace });
            dismissCriticalAlertToast();
          }}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--neg)]">
            <span>CRITICAL</span>
            <span className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-primary)]">{criticalToast.symbol}</span>
            <span className="ml-auto text-[9px] text-[var(--accent-primary)]">
              → {criticalToast.targetWorkspace}
            </span>
          </div>
          <div className="font-mono text-[11px] font-medium text-[var(--text-primary)] leading-snug mt-0.5">
            {criticalToast.headline}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)] leading-snug mt-0.5 truncate">
            {criticalToast.detailLine}
          </div>
        </button>
        <button
          type="button"
          onClick={dismissCriticalAlertToast}
          aria-label="Dismiss critical alert"
          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
