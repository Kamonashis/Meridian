/**
 * Lightweight ref-style diagnostics recorder that never triggers React re-renders.
 * Tracks client quant compute timings (ms) and recent API X-Cache response headers.
 */

export interface QuantTimingEntry {
  name: string;
  lastMs: number;
  maxMs: number;
  runs: number;
  updatedAt: number;
}

export interface ApiCacheEvent {
  route: string;
  status: 'HIT' | 'MISS' | 'COALESCED' | 'UNKNOWN';
  durationMs: number;
  updatedAt: number;
}

const quantTimings = new Map<string, QuantTimingEntry>();
const apiCacheEvents = new Map<string, ApiCacheEvent>();

export function recordQuantTiming(name: string, durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const prev = quantTimings.get(name);
  quantTimings.set(name, {
    name,
    lastMs: durationMs,
    maxMs: prev ? Math.max(prev.maxMs, durationMs) : durationMs,
    runs: prev ? prev.runs + 1 : 1,
    updatedAt: Date.now(),
  });
}

export function measureQuant<T>(name: string, fn: () => T): T {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    return fn();
  } finally {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    recordQuantTiming(name, t1 - t0);
  }
}

export function recordApiCacheHeader(route: string, response: Response, durationMs: number): void {
  const raw = (response.headers.get('x-cache') || '').toUpperCase();
  const status: ApiCacheEvent['status'] =
    raw === 'HIT' || raw === 'MISS' || raw === 'COALESCED' ? raw : 'UNKNOWN';
  apiCacheEvents.set(route, {
    route,
    status,
    durationMs: Number.isFinite(durationMs) ? durationMs : 0,
    updatedAt: Date.now(),
  });
}

export function getDiagnosticsSnapshot(): {
  quantTimings: QuantTimingEntry[];
  apiCacheEvents: ApiCacheEvent[];
} {
  return {
    quantTimings: Array.from(quantTimings.values()).sort((a, b) => b.lastMs - a.lastMs),
    apiCacheEvents: Array.from(apiCacheEvents.values()).sort((a, b) => a.route.localeCompare(b.route)),
  };
}
