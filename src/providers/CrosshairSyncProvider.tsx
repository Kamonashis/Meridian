import React, { createContext, useContext, useMemo, useRef } from 'react';
import type { ECharts } from 'echarts';
import {
  findNearestTemporalIndex,
  formatCrosshairReadout,
  type AxisTemporalData,
} from '../lib/charts/crosshairSync';

export interface CrosshairHudPayload {
  epochMs: number | null;
  hasTime: boolean;
  label: string;
  sourceId: string | null;
}

export interface EChartsCrosshairParticipant {
  id: string;
  instance: ECharts;
  getTemporalData: () => AxisTemporalData | null;
  getMaxGapMs?: () => number | undefined;
  onSyncHover?: (dataIndex: number, epochMs: number, instance: ECharts) => boolean | void;
  onSyncClear?: (instance: ECharts) => void;
}

export interface LightweightCrosshairParticipant {
  id: string;
  getAxisMs: () => readonly number[];
  onSyncHover: (dataIndex: number, epochMs: number) => void;
  onSyncClear: () => void;
}

export interface CrosshairSyncApi {
  registerECharts: (participant: EChartsCrosshairParticipant) => () => void;
  registerLightweight: (participant: LightweightCrosshairParticipant) => () => void;
  emitTime: (sourceId: string, epochMs: number, hasTime?: boolean, label?: string) => void;
  clearTime: (sourceId: string) => void;
  subscribeHud: (listener: (payload: CrosshairHudPayload) => void) => () => void;
  getCurrent: () => CrosshairHudPayload;
  getParticipantIds: () => string[];
}

const CrosshairSyncContext = createContext<CrosshairSyncApi | null>(null);

/**
 * Global ref-based crosshair synchronization provider coordinating date and time
 * across all participating ECharts and LightweightCharts instances with zero React
 * re-renders per mouse move and strict re-entrancy guards against event loops.
 */
export const CrosshairSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const echartsMapRef = useRef<Map<string, EChartsCrosshairParticipant>>(new Map());
  const lightweightMapRef = useRef<Map<string, LightweightCrosshairParticipant>>(new Map());
  const hudListenersRef = useRef<Set<(payload: CrosshairHudPayload) => void>>(new Set());
  const broadcastingRef = useRef(false);
  const currentRef = useRef<CrosshairHudPayload>({
    epochMs: null,
    hasTime: false,
    label: '',
    sourceId: null,
  });

  const api = useMemo<CrosshairSyncApi>(() => {
    const notifyHud = (payload: CrosshairHudPayload) => {
      currentRef.current = payload;
      hudListenersRef.current.forEach((fn) => fn(payload));
    };

    return {
      registerECharts: (participant) => {
        echartsMapRef.current.set(participant.id, participant);
        return () => {
          const existing = echartsMapRef.current.get(participant.id);
          if (existing === participant) {
            echartsMapRef.current.delete(participant.id);
          }
          if (currentRef.current.sourceId === participant.id) {
            notifyHud({ epochMs: null, hasTime: false, label: '', sourceId: null });
          }
        };
      },

      registerLightweight: (participant) => {
        lightweightMapRef.current.set(participant.id, participant);
        return () => {
          const existing = lightweightMapRef.current.get(participant.id);
          if (existing === participant) {
            lightweightMapRef.current.delete(participant.id);
          }
          if (currentRef.current.sourceId === participant.id) {
            notifyHud({ epochMs: null, hasTime: false, label: '', sourceId: null });
          }
        };
      },

      emitTime: (sourceId, epochMs, hasTime = false, label) => {
        if (!Number.isFinite(epochMs)) return;
        if (broadcastingRef.current) return;
        const prev = currentRef.current;
        if (prev.sourceId === sourceId && prev.epochMs === epochMs) return;

        const nextLabel = label ?? formatCrosshairReadout(epochMs, hasTime);
        broadcastingRef.current = true;
        try {
          notifyHud({ epochMs, hasTime, label: nextLabel, sourceId });

          // Coordinate all sibling ECharts instances by exact timestamp
          for (const [id, entry] of echartsMapRef.current.entries()) {
            if (id === sourceId) continue;
            const inst = entry.instance;
            if (!inst || inst.isDisposed()) continue;
            const temporal = entry.getTemporalData();
            if (!temporal || temporal.axisMs.length === 0) continue;
            const idx = findNearestTemporalIndex(epochMs, temporal.axisMs, entry.getMaxGapMs?.());
            if (idx < 0) {
              try {
                entry.onSyncClear?.(inst);
                inst.dispatchAction({ type: 'hideTip' });
              } catch {
                // Safe ignore during unmount/resize
              }
              continue;
            }
            try {
              const handled = entry.onSyncHover?.(idx, epochMs, inst);
              if (handled !== true) {
                inst.dispatchAction({
                  type: 'showTip',
                  seriesIndex: 0,
                  dataIndex: idx,
                });
              }
            } catch {
              // Safe ignore if chart instance is mid-reconciliation
            }
          }

          // Coordinate all sibling LightweightCharts instances by exact timestamp
          for (const [id, entry] of lightweightMapRef.current.entries()) {
            if (id === sourceId) continue;
            const axisMs = entry.getAxisMs();
            if (axisMs.length === 0) continue;
            const idx = findNearestTemporalIndex(epochMs, axisMs);
            try {
              if (idx >= 0) entry.onSyncHover(idx, epochMs);
              else entry.onSyncClear();
            } catch {
              // Safe ignore during unmount
            }
          }
        } finally {
          broadcastingRef.current = false;
        }
      },

      clearTime: (sourceId) => {
        if (broadcastingRef.current) return;
        if (currentRef.current.sourceId !== sourceId) {
          return;
        }
        broadcastingRef.current = true;
        try {
          notifyHud({ epochMs: null, hasTime: false, label: '', sourceId: null });

          for (const [id, entry] of echartsMapRef.current.entries()) {
            if (id === sourceId) continue;
            const inst = entry.instance;
            if (!inst || inst.isDisposed()) continue;
            try {
              entry.onSyncClear?.(inst);
              inst.dispatchAction({ type: 'hideTip' });
              inst.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
            } catch {
              // Safe ignore
            }
          }

          for (const [id, entry] of lightweightMapRef.current.entries()) {
            if (id === sourceId) continue;
            try {
              entry.onSyncClear();
            } catch {
              // Safe ignore
            }
          }
        } finally {
          broadcastingRef.current = false;
        }
      },

      subscribeHud: (listener) => {
        hudListenersRef.current.add(listener);
        listener(currentRef.current);
        return () => {
          hudListenersRef.current.delete(listener);
        };
      },

      getCurrent: () => currentRef.current,
      getParticipantIds: () => [
        ...Array.from(echartsMapRef.current.keys()),
        ...Array.from(lightweightMapRef.current.keys()),
      ],
    };
  }, []);

  return (
    <CrosshairSyncContext.Provider value={api}>
      {children}
    </CrosshairSyncContext.Provider>
  );
};

export function useCrosshairSync(): CrosshairSyncApi | null {
  return useContext(CrosshairSyncContext);
}
