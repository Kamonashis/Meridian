import { describe, expect, it, vi } from 'vitest';
import {
  clearAllLightweightZooms,
  clearLightweightZoom,
  computeSavedBarZoom,
  getLightweightZoom,
  restoreLogicalRangeFromBarZoom,
  saveLightweightZoom,
  setActiveZoomScope,
  subscribeZoomScopeReset,
} from './zoomPersistence';

describe('zoomPersistence', () => {
  it('computes symbol-independent bar zoom relative to the latest bar and ignores full-fit windows', () => {
    // Full range (unzoomed) returns null
    expect(computeSavedBarZoom({ from: 0, to: 499 }, 500)).toBeNull();
    expect(computeSavedBarZoom({ from: -1, to: 500 }, 500)).toBeNull();

    // Zoomed to last 120 bars anchored cleanly to latest bar
    const saved = computeSavedBarZoom({ from: 380, to: 501 }, 500);
    expect(saved).toEqual({ barCount: 121, rightGap: 2 });

    // Too small span rejected
    expect(computeSavedBarZoom({ from: 497, to: 499 }, 500)).toBeNull();
  });

  it('restores saved zoom span anchored to the latest bar of a newly loaded ticker', () => {
    const saved = { barCount: 120, rightGap: 2 };
    // New ticker with 420 bars
    const restored = restoreLogicalRangeFromBarZoom(saved, 420);
    expect(restored).toEqual({ from: 301, to: 421 });

    // Shorter ticker (100 bars) returns null so full content fits cleanly
    expect(restoreLogicalRangeFromBarZoom(saved, 100)).toBeNull();
  });

  it('clears saved zoom windows and notifies subscribers only when scope changes', () => {
    clearAllLightweightZooms();
    setActiveZoomScope('1d|2y');

    const listener = vi.fn();
    const unsub = subscribeZoomScopeReset(listener);

    saveLightweightZoom('tape-price-chart', { barCount: 100, rightGap: 1 });
    expect(getLightweightZoom('tape-price-chart')).toEqual({ barCount: 100, rightGap: 1 });

    // Same scope does not clear zoom (ticker switch case)
    setActiveZoomScope('1d|2y');
    expect(listener).not.toHaveBeenCalled();
    expect(getLightweightZoom('tape-price-chart')).toEqual({ barCount: 100, rightGap: 1 });

    // Changing timeframe/interval clears zoom and notifies subscribers
    setActiveZoomScope('1h|1mo');
    expect(listener).toHaveBeenCalledWith('1h|1mo');
    expect(getLightweightZoom('tape-price-chart')).toBeNull();

    // Explicit clear removes single chart entry
    saveLightweightZoom('vol-chart', { barCount: 60, rightGap: 0 });
    clearLightweightZoom('vol-chart');
    expect(getLightweightZoom('vol-chart')).toBeNull();

    unsub();
  });
});
