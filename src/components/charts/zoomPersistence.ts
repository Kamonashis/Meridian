export interface SavedBarZoom {
  /** Number of logical bars visible in the window (`to - from`). */
  barCount: number;
  /** Offset of `to` relative to the latest bar index (`totalBars - 1`). Typically `>= 0` when latest bar is anchored on the right edge. */
  rightGap: number;
}

export interface LogicalRangeBounds {
  from: number;
  to: number;
}

const MIN_BAR_SPAN = 5;

/**
 * Computes a symbol-independent zoom window anchored relative to the latest bar
 * so switching tickers on the same timeframe/interval preserves the user's zoom scale.
 */
export function computeSavedBarZoom(
  range: LogicalRangeBounds | null | undefined,
  totalBars: number,
): SavedBarZoom | null {
  if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to) || totalBars < 2) {
    return null;
  }
  const barCount = range.to - range.from;
  if (!Number.isFinite(barCount) || barCount < MIN_BAR_SPAN) return null;

  const latestIdx = totalBars - 1;
  // If user is showing essentially the full history (within 2% of total span), treat as unzoomed.
  if (range.from <= 1 && range.to >= latestIdx - 1) return null;

  return {
    barCount,
    rightGap: range.to - latestIdx,
  };
}

/**
 * Restores a previously saved zoom span onto a newly loaded ticker series while
 * keeping the latest data point anchored on the right edge.
 */
export function restoreLogicalRangeFromBarZoom(
  saved: SavedBarZoom | null | undefined,
  nextTotalBars: number,
): LogicalRangeBounds | null {
  if (!saved || !Number.isFinite(saved.barCount) || !Number.isFinite(saved.rightGap) || nextTotalBars < 2) {
    return null;
  }
  const latestIdx = nextTotalBars - 1;
  const maxSpan = latestIdx + 2;
  if (saved.barCount >= maxSpan) {
    return null;
  }
  // Cap right gap safely so switching to another ticker never pans completely off-screen.
  const clampedRightGap = Math.max(-latestIdx + MIN_BAR_SPAN, Math.min(saved.rightGap, Math.max(4, saved.barCount * 0.25)));
  const to = latestIdx + clampedRightGap;
  let from = to - saved.barCount;
  if (from < -1) {
    from = -1;
  }
  if (to - from < Math.min(MIN_BAR_SPAN, latestIdx)) {
    return null;
  }
  return { from, to };
}

// ---------------------------------------------------------------------------
// Module-level zoom scope registry shared by LightweightChart & SyncedChart
// (clears saved zooms when interval|range changes, preserves across ticker switches)
// ---------------------------------------------------------------------------

let activeZoomScope = '';
const lightweightZoomMemory = new Map<string, SavedBarZoom>();
const scopeResetListeners = new Set<(nextScope: string) => void>();

export function getActiveZoomScope(): string {
  return activeZoomScope;
}

export function setActiveZoomScope(nextScope: string): void {
  if (nextScope === activeZoomScope) return;
  const hadScope = activeZoomScope.length > 0;
  activeZoomScope = nextScope;
  if (hadScope) {
    lightweightZoomMemory.clear();
    scopeResetListeners.forEach((fn) => fn(nextScope));
  }
}

export function saveLightweightZoom(chartId: string, zoom: SavedBarZoom | null): void {
  if (!chartId) return;
  if (!zoom) {
    lightweightZoomMemory.delete(chartId);
  } else {
    lightweightZoomMemory.set(chartId, zoom);
  }
}

export function getLightweightZoom(chartId: string): SavedBarZoom | null {
  return lightweightZoomMemory.get(chartId) ?? null;
}

export function clearLightweightZoom(chartId: string): void {
  lightweightZoomMemory.delete(chartId);
}

export function clearAllLightweightZooms(): void {
  lightweightZoomMemory.clear();
}

export function subscribeZoomScopeReset(listener: (nextScope: string) => void): () => void {
  scopeResetListeners.add(listener);
  return () => {
    scopeResetListeners.delete(listener);
  };
}
