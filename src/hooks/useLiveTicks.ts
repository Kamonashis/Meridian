import { useEffect, useRef } from 'react';
import type { LiveTick } from '../lib/quant/types';
import { buildWsUrl } from '../lib/quant/liveTicks';
import { MACRO_ASSET_SYMBOLS } from '../lib/quant/macro-correlation';
import { useQuantStore } from '../providers/QuantStoreProvider';

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];

/**
 * Manages the client WebSocket connection to `/ws/ticks` when toggled ON.
 * Subscribes idempotently to the active ticker (and portfolio underlyings when on STRESS),
 * auto-reconnects with exponential backoff, and tears down cleanly when toggled OFF.
 */
export function useLiveTicks(): void {
  const enabled = useQuantStore((s) => s.liveStreamEnabled);
  const symbol = useQuantStore((s) => s.symbol);
  const workspace = useQuantStore((s) => s.workspace);
  const portfolioPositions = useQuantStore((s) => s.portfolioPositions);
  const watchlistGroups = useQuantStore((s) => s.watchlistGroups);
  const activeWatchlistGroupId = useQuantStore((s) => s.activeWatchlistGroupId);
  const isWatchlistOpen = useQuantStore((s) => s.isWatchlistOpen);

  const setStatus = useQuantStore((s) => s.setLiveStreamStatus);
  const ingestTick = useQuantStore((s) => s.ingestLiveTick);

  const wsRef = useRef<WebSocket | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bookSymbolsKey =
    workspace === 'STRESS'
      ? Array.from(new Set(portfolioPositions.map((p) => p.symbol))).sort().slice(0, 12).join(',')
      : '';

  const activeWatchlistGroup = watchlistGroups.find((g) => g.id === activeWatchlistGroupId) ?? watchlistGroups[0];
  const watchlistSymbolsKey =
    isWatchlistOpen && activeWatchlistGroup
      ? activeWatchlistGroup.symbols.slice(0, 15).join(',')
      : '';

  const macroSymbolsKey = workspace === 'XASSET' ? MACRO_ASSET_SYMBOLS.join(',') : '';

  const targetSymbolsKey = Array.from(
    new Set([
      symbol,
      ...(macroSymbolsKey ? macroSymbolsKey.split(',').filter(Boolean) : []),
      ...(bookSymbolsKey ? bookSymbolsKey.split(',').filter(Boolean) : []),
      ...(watchlistSymbolsKey ? watchlistSymbolsKey.split(',').filter(Boolean) : []),
    ]),
  )
    .slice(0, 16)
    .join(',');

  const symbolsRef = useRef<string[]>([]);
  symbolsRef.current = targetSymbolsKey ? targetSymbolsKey.split(',').filter(Boolean) : [];

  useEffect(() => {
    if (!enabled) {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'unsubscribe' }));
          }
          wsRef.current.close(1000, 'User toggled stream off');
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }
      retryCountRef.current = 0;
      setStatus('off');
      return;
    }

    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      setStatus(retryCountRef.current === 0 ? 'connecting' : 'reconnecting');

      const url = buildWsUrl(window.location.protocol, window.location.host, '/ws/ticks');
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setStatus('error');
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        retryCountRef.current = 0;
        setStatus('live');
        if (symbolsRef.current.length > 0) {
          ws.send(JSON.stringify({ type: 'subscribe', symbols: symbolsRef.current }));
        }
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        let msg: unknown;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        const rec = msg as Record<string, unknown>;
        if (rec.type === 'tick' && rec.data && typeof rec.data === 'object') {
          setStatus('live');
          ingestTick(rec.data as LiveTick);
        } else if (rec.type === 'error') {
          setStatus('reconnecting');
        }
      };

      ws.onerror = () => {
        if (!cancelled) {
          setStatus('reconnecting');
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (cancelled) return;
        const delay = RECONNECT_DELAYS_MS[Math.min(RECONNECT_DELAYS_MS.length - 1, retryCountRef.current)];
        retryCountRef.current += 1;
        setStatus('reconnecting');
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          connect();
        }, delay);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Cleanup');
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
    };
  }, [enabled, setStatus, ingestTick]);

  // Idempotent re-subscribe when active ticker or STRESS book changes while already connected
  useEffect(() => {
    if (!enabled) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'subscribe', symbols: symbolsRef.current }));
    }
  }, [enabled, targetSymbolsKey]);
}
