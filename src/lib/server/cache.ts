export interface CacheStats {
  entries: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
  coalesced: number;
  inFlight: number;
  hitRate: number;
  byRoute: Record<string, { hits: number; misses: number; entries: number }>;
}

interface LruEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
  route: string;
}

/**
 * Bounded LRU cache with per-entry TTL and in-flight promise coalescing.
 * Prevents duplicate concurrent upstream requests for identical keys and
 * enforces a strict upper bound on retained entries.
 */
export class LruCache {
  private readonly maxEntries: number;
  private readonly map = new Map<string, LruEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private coalesced = 0;
  private readonly routeStats = new Map<string, { hits: number; misses: number }>();

  constructor(maxEntries = 200) {
    this.maxEntries = Math.max(10, Math.floor(maxEntries));
  }

  private routeOf(key: string): string {
    const idx = key.indexOf(':');
    return idx > 0 ? key.slice(0, idx) : 'misc';
  }

  private bumpRoute(route: string, kind: 'hits' | 'misses'): void {
    const cur = this.routeStats.get(route) ?? { hits: 0, misses: 0 };
    cur[kind] += 1;
    this.routeStats.set(route, cur);
  }

  get<T>(key: string, now = Date.now()): T | undefined {
    const entry = this.map.get(key);
    const route = this.routeOf(key);
    if (!entry) {
      return undefined;
    }
    if (now > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Promote to most-recently-used position
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    this.bumpRoute(route, 'hits');
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number, now = Date.now()): void {
    const route = this.routeOf(key);
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      // Purge expired entries first before evicting LRU
      for (const [k, v] of this.map) {
        if (now > v.expiresAt) {
          this.map.delete(k);
          if (this.map.size < this.maxEntries) break;
        }
      }
      while (this.map.size >= this.maxEntries) {
        const oldestKey = this.map.keys().next().value;
        if (oldestKey === undefined) break;
        this.map.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.map.set(key, {
      value,
      expiresAt: now + Math.max(1_000, ttlMs),
      createdAt: now,
      route,
    });
  }

  /**
   * Returns cached data if fresh, joins an existing in-flight fetch if one exists
   * for the same key, or invokes `fetcher` once and caches the resolved value.
   */
  async getOrFetch<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>,
    options?: {
      onHit?: (val: T) => T;
      shouldCache?: (val: T) => boolean;
    },
  ): Promise<{ value: T; cacheStatus: 'HIT' | 'MISS' | 'COALESCED' }> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      const value = options?.onHit ? options.onHit(cached) : cached;
      return { value, cacheStatus: 'HIT' };
    }

    const pending = this.inFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      this.coalesced += 1;
      const resolved = await pending;
      const value = options?.onHit ? options.onHit(resolved) : resolved;
      return { value, cacheStatus: 'COALESCED' };
    }

    const route = this.routeOf(key);
    this.misses += 1;
    this.bumpRoute(route, 'misses');

    const promise = (async () => {
      try {
        const fresh = await fetcher();
        if (!options?.shouldCache || options.shouldCache(fresh)) {
          this.set(key, fresh, ttlMs);
        }
        return fresh;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    const value = await promise;
    return { value, cacheStatus: 'MISS' };
  }

  clear(): void {
    this.map.clear();
    this.inFlight.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.coalesced = 0;
    this.routeStats.clear();
  }

  stats(now = Date.now()): CacheStats {
    const entryCounts = new Map<string, number>();
    for (const [k, v] of this.map) {
      if (now > v.expiresAt) {
        this.map.delete(k);
        continue;
      }
      entryCounts.set(v.route, (entryCounts.get(v.route) ?? 0) + 1);
    }

    const byRoute: CacheStats['byRoute'] = {};
    const allRoutes = new Set([...this.routeStats.keys(), ...entryCounts.keys()]);
    for (const r of allRoutes) {
      const rs = this.routeStats.get(r) ?? { hits: 0, misses: 0 };
      byRoute[r] = {
        hits: rs.hits,
        misses: rs.misses,
        entries: entryCounts.get(r) ?? 0,
      };
    }

    const total = this.hits + this.misses;
    return {
      entries: this.map.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      coalesced: this.coalesced,
      inFlight: this.inFlight.size,
      hitRate: total > 0 ? this.hits / total : 0,
      byRoute,
    };
  }
}

export const marketCache = new LruCache(200);
