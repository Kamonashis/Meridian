export interface StrikeHoverEvent {
  /** Unique panel/chart id emitting the event to prevent feedback loops. */
  sourceId: string;
  /** Numeric strike price under pointer, or null when leaving. */
  strike: number | null;
}

export type StrikeHoverListener = (event: StrikeHoverEvent) => void;

export interface StrikeSyncBus {
  subscribe: (listener: StrikeHoverListener) => () => void;
  emitHover: (sourceId: string, strike: number) => void;
  emitLeave: (sourceId: string) => void;
}

/**
 * Lightweight ref-based pub/sub bus for 60fps cross-chart strike crosshair sync
 * inside the Options workspace with zero React re-renders.
 */
export function createStrikeSyncBus(): StrikeSyncBus {
  const listeners = new Set<StrikeHoverListener>();
  let lastSource: string | null = null;
  let lastStrike: number | null = null;

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emitHover(sourceId, strike) {
      if (!Number.isFinite(strike)) return;
      if (lastSource === sourceId && lastStrike === strike) return;
      lastSource = sourceId;
      lastStrike = strike;
      const evt: StrikeHoverEvent = { sourceId, strike };
      listeners.forEach((fn) => fn(evt));
    },
    emitLeave(sourceId) {
      if (lastSource === sourceId && lastStrike === null) return;
      lastSource = sourceId;
      lastStrike = null;
      const evt: StrikeHoverEvent = { sourceId, strike: null };
      listeners.forEach((fn) => fn(evt));
    },
  };
}

/**
 * Returns the index of the strike closest to `targetStrike` if within
 * `maxRelDiff` (default 3%) or `maxAbsDiff` (default 2.5 units).
 */
export function findNearestStrikeIndex(
  strikes: readonly number[],
  targetStrike: number | null | undefined,
  opts?: { maxRelDiff?: number; maxAbsDiff?: number },
): number {
  if (targetStrike === null || targetStrike === undefined || !Number.isFinite(targetStrike)) {
    return -1;
  }
  if (strikes.length === 0) return -1;

  let bestIdx = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < strikes.length; i++) {
    const s = strikes[i];
    if (!Number.isFinite(s)) continue;
    const diff = Math.abs(s - targetStrike);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return -1;

  const maxRel = opts?.maxRelDiff ?? 0.03;
  const maxAbs = opts?.maxAbsDiff ?? 2.5;
  const tolerance = Math.max(maxAbs, Math.abs(targetStrike) * maxRel);
  return bestDiff <= tolerance ? bestIdx : -1;
}

/**
 * Parses a numeric strike value from a category label like "95% ($330)" or "330.0".
 */
export function parseStrikeFromLabel(label: string): number | null {
  if (!label) return null;
  const parenMatch = label.match(/\$\s*([0-9]+(?:\.[0-9]+)?)/);
  if (parenMatch) {
    const v = Number(parenMatch[1]);
    return Number.isFinite(v) ? v : null;
  }
  const plainMatch = label.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
  if (plainMatch) {
    const v = Number(plainMatch[1]);
    return Number.isFinite(v) ? v : null;
  }
  return null;
}
