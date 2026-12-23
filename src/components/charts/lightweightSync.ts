import type { IChartApi, ISeriesApi, LogicalRange, SeriesType, Time } from 'lightweight-charts';

interface SyncParticipant {
  id: string;
  chart: IChartApi;
  getAnchorSeries: () => ISeriesApi<SeriesType> | null;
  getValueAtTime?: (time: Time) => number | undefined;
}

const groups = new Map<string, Set<SyncParticipant>>();
const activeLocks = new Set<string>();

function getGroup(groupName: string): Set<SyncParticipant> {
  let set = groups.get(groupName);
  if (!set) {
    set = new Set();
    groups.set(groupName, set);
  }
  return set;
}

export function registerSyncParticipant(groupName: string, participant: SyncParticipant): () => void {
  const set = getGroup(groupName);
  set.add(participant);
  return () => {
    set.delete(participant);
    if (set.size === 0) groups.delete(groupName);
  };
}

/**
 * Broadcasts visible horizontal logical range across all sibling charts in the sync group.
 * Guarded against re-entrant event loops.
 */
export function broadcastLogicalRange(groupName: string, sourceId: string, range: LogicalRange | null): void {
  if (!range) return;
  const lockKey = `range:${groupName}`;
  if (activeLocks.has(lockKey)) return;
  const set = groups.get(groupName);
  if (!set || set.size <= 1) return;

  activeLocks.add(lockKey);
  try {
    for (const p of set) {
      if (p.id === sourceId) continue;
      try {
        p.chart.timeScale().setVisibleLogicalRange(range);
      } catch {
        // Chart may be disposing or have empty data
      }
    }
  } finally {
    activeLocks.delete(lockKey);
  }
}

/**
 * Broadcasts crosshair timestamp position across all sibling charts in the sync group.
 */
export function broadcastCrosshairTime(groupName: string, sourceId: string, time: Time | null): void {
  const lockKey = `cross:${groupName}`;
  if (activeLocks.has(lockKey)) return;
  const set = groups.get(groupName);
  if (!set || set.size <= 1) return;

  activeLocks.add(lockKey);
  try {
    for (const p of set) {
      if (p.id === sourceId) continue;
      try {
        if (time === null) {
          p.chart.clearCrosshairPosition();
        } else {
          const anchor = p.getAnchorSeries();
          if (anchor) {
            const val = p.getValueAtTime?.(time) ?? 0;
            p.chart.setCrosshairPosition(val, time, anchor);
          }
        }
      } catch {
        // Target chart may not contain this timestamp
      }
    }
  } finally {
    activeLocks.delete(lockKey);
  }
}
