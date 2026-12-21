import type { Server as HttpServer, IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { LiveTick } from '../lib/quant/types';
import { fetchLiveQuotesBatch, sanitizeSymbol } from './yahooService';

const WS_PATH = '/ws/ticks';
const MAX_CLIENTS = 100;
const MAX_SYMBOLS_PER_CLIENT = 16;
const MAX_PAYLOAD_BYTES = 4096;
const BASE_POLL_MS = 1000;
const MAX_BACKOFF_MS = 10000;
const HEARTBEAT_MS = 25000;

interface ClientMeta {
  ws: WebSocket;
  isAlive: boolean;
  symbols: Set<string>;
}

/**
 * Server-authoritative WebSocket hub broadcasting live batched Yahoo Finance ticks
 * on `/ws/ticks`. Only polls symbols that have at least one active subscriber.
 */
export function attachTickHub(server: HttpServer): { close: () => void } {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  const clients = new Map<WebSocket, ClientMeta>();
  const rooms = new Map<string, Set<WebSocket>>();
  const lastSnapshot = new Map<string, LiveTick>();

  let pollTimer: NodeJS.Timeout | null = null;
  let inFlight = false;
  let backoffMs = BASE_POLL_MS;
  let closed = false;

  const sendJson = (ws: WebSocket, payload: unknown): void => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const detachSymbols = (meta: ClientMeta): void => {
    for (const sym of meta.symbols) {
      const members = rooms.get(sym);
      if (!members) continue;
      members.delete(meta.ws);
      if (members.size === 0) {
        rooms.delete(sym);
      }
    }
    meta.symbols.clear();
  };

  const setClientSymbols = (meta: ClientMeta, rawList: unknown): string[] => {
    if (!Array.isArray(rawList)) return [];
    const clean = Array.from(
      new Set(rawList.map((s) => sanitizeSymbol(s)).filter((s): s is string => s !== null)),
    ).slice(0, MAX_SYMBOLS_PER_CLIENT);

    detachSymbols(meta);
    for (const sym of clean) {
      meta.symbols.add(sym);
      let members = rooms.get(sym);
      if (!members) {
        members = new Set<WebSocket>();
        rooms.set(sym, members);
      }
      members.add(meta.ws);

      // Deliver last cached snapshot immediately if fresh (< 15s)
      const cached = lastSnapshot.get(sym);
      if (cached && Date.now() - cached.receivedAt < 15000) {
        sendJson(meta.ws, { type: 'tick', data: cached });
      }
    }
    return clean;
  };

  const schedulePoll = (delayMs: number): void => {
    if (closed || pollTimer !== null) return;
    if (rooms.size === 0) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void runPollCycle();
    }, delayMs);
  };

  const runPollCycle = async (): Promise<void> => {
    if (closed || inFlight || rooms.size === 0) return;
    inFlight = true;
    const activeSymbols = Array.from(rooms.keys());
    const t0 = Date.now();
    try {
      const ticks = await fetchLiveQuotesBatch(activeSymbols);
      backoffMs = BASE_POLL_MS;
      for (const tick of ticks) {
        lastSnapshot.set(tick.symbol, tick);
        const members = rooms.get(tick.symbol);
        if (!members || members.size === 0) continue;
        const msg = JSON.stringify({ type: 'tick', data: tick });
        for (const ws of members) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(msg);
          }
        }
      }
    } catch {
      backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
      const errMsg = JSON.stringify({
        type: 'error',
        message: 'Upstream quote feed temporarily unavailable; retrying.',
      });
      for (const ws of clients.keys()) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(errMsg);
        }
      }
    } finally {
      inFlight = false;
      if (!closed && rooms.size > 0) {
        // Keep ~1s cadence relative to cycle start without piling up overlapping requests
        const elapsed = Date.now() - t0;
        const nextDelay = Math.max(250, backoffMs - elapsed);
        schedulePoll(nextDelay);
      }
    }
  };

  wss.on('connection', (ws: WebSocket) => {
    if (clients.size >= MAX_CLIENTS) {
      ws.close(1013, 'Server connection limit reached.');
      return;
    }

    const meta: ClientMeta = { ws, isAlive: true, symbols: new Set() };
    clients.set(ws, meta);
    sendJson(ws, { type: 'connected', serverTime: Date.now() });

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON payload.' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const rec = msg as Record<string, unknown>;
      const type = rec.type;

      if (type === 'subscribe') {
        const subscribed = setClientSymbols(meta, rec.symbols);
        sendJson(ws, { type: 'subscribed', symbols: subscribed });
        if (subscribed.length > 0) {
          // Kick off immediate poll if not already running
          if (!inFlight && pollTimer === null) {
            void runPollCycle();
          } else {
            schedulePoll(200);
          }
        }
      } else if (type === 'unsubscribe') {
        detachSymbols(meta);
        sendJson(ws, { type: 'subscribed', symbols: [] });
      } else if (type === 'ping') {
        sendJson(ws, { type: 'pong', serverTime: Date.now() });
      }
    });

    ws.on('close', () => {
      detachSymbols(meta);
      clients.delete(ws);
    });

    ws.on('error', () => {
      detachSymbols(meta);
      clients.delete(ws);
    });
  });

  // Periodic ping/pong heartbeat to cull stale sockets
  const heartbeat = setInterval(() => {
    for (const [ws, meta] of clients) {
      if (!meta.isAlive) {
        detachSymbols(meta);
        clients.delete(ws);
        ws.terminate();
        continue;
      }
      meta.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = '';
    try {
      const host = req.headers.host || 'localhost';
      pathname = new URL(req.url || '/', `http://${host}`).pathname;
    } catch {
      return;
    }
    if (pathname !== WS_PATH) return;

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  server.on('upgrade', onUpgrade);

  return {
    close: () => {
      closed = true;
      clearInterval(heartbeat);
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      server.off('upgrade', onUpgrade);
      for (const ws of clients.keys()) {
        ws.close(1001, 'Server shutting down.');
      }
      clients.clear();
      rooms.clear();
      wss.close();
    },
  };
}
