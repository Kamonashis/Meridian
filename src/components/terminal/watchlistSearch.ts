export interface SymbolSearchItem {
  symbol: string;
  shortName?: string;
  exchange?: string;
  quoteType?: string;
}

export interface WatchlistSearchRow {
  symbol: string;
  shortName: string;
  exchange: string;
  quoteType: string;
  alreadyAdded: boolean;
}

const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.\-^=]{0,15}$/;

export function normalizeWatchlistSymbol(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidWatchlistSymbol(raw: string): boolean {
  return SYMBOL_RE.test(normalizeWatchlistSymbol(raw));
}

/**
 * Deduplicates, annotates, and ranks remote ticker search results for the watchlist
 * quick-add dropdown, keeping exact ticker matches first and capping the visible list.
 */
export function buildWatchlistSearchRows(
  query: string,
  remoteResults: readonly SymbolSearchItem[],
  existingSymbols: readonly string[],
  maxRows = 8,
): WatchlistSearchRow[] {
  const qUpper = normalizeWatchlistSymbol(query);
  const existingSet = new Set(existingSymbols.map((s) => normalizeWatchlistSymbol(s)));
  const seen = new Set<string>();
  const rows: WatchlistSearchRow[] = [];

  for (const item of remoteResults) {
    const sym = normalizeWatchlistSymbol(item.symbol ?? '');
    if (!sym || seen.has(sym) || !isValidWatchlistSymbol(sym)) continue;
    seen.add(sym);
    rows.push({
      symbol: sym,
      shortName: (item.shortName ?? '').trim(),
      exchange: (item.exchange ?? '').trim(),
      quoteType: (item.quoteType ?? '').trim(),
      alreadyAdded: existingSet.has(sym),
    });
  }

  rows.sort((a, b) => {
    const aExact = a.symbol === qUpper ? 0 : 1;
    const bExact = b.symbol === qUpper ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aPrefix = qUpper && a.symbol.startsWith(qUpper) ? 0 : 1;
    const bPrefix = qUpper && b.symbol.startsWith(qUpper) ? 0 : 1;
    if (aPrefix !== bPrefix) return aPrefix - bPrefix;
    return 0;
  });

  return rows.slice(0, Math.max(1, maxRows));
}
