import { describe, expect, it } from 'vitest';
import {
  buildWatchlistSearchRows,
  isValidWatchlistSymbol,
  normalizeWatchlistSymbol,
} from './watchlistSearch';

describe('watchlistSearch', () => {
  it('normalizes and validates ticker symbols including indices and suffixes', () => {
    expect(normalizeWatchlistSymbol('  aapl ')).toBe('AAPL');
    expect(isValidWatchlistSymbol('AAPL')).toBe(true);
    expect(isValidWatchlistSymbol('^GSPC')).toBe(true);
    expect(isValidWatchlistSymbol('RELIANCE.NS')).toBe(true);
    expect(isValidWatchlistSymbol('DX-Y.NYB')).toBe(true);
    expect(isValidWatchlistSymbol('')).toBe(false);
    expect(isValidWatchlistSymbol('AAPL MSFT')).toBe(false);
  });

  it('deduplicates, ranks exact and prefix matches first, flags existing symbols, and caps rows', () => {
    const results = [
      { symbol: 'TSLL', shortName: '2X TSLA ETF', exchange: 'NASDAQ', quoteType: 'ETF' },
      { symbol: 'NVDA', shortName: 'NVIDIA Corp', exchange: 'NASDAQ', quoteType: 'EQUITY' },
      { symbol: 'TSLA', shortName: 'Tesla, Inc.', exchange: 'NASDAQ', quoteType: 'EQUITY' },
      { symbol: 'tsla', shortName: 'Duplicate Tesla', exchange: 'NASDAQ', quoteType: 'EQUITY' },
      { symbol: 'ATSL', shortName: 'Other Co', exchange: 'NYSE', quoteType: 'EQUITY' },
    ];

    const rows = buildWatchlistSearchRows('tsl', results, ['NVDA'], 4);
    expect(rows.map((r) => r.symbol)).toEqual(['TSLL', 'TSLA', 'NVDA', 'ATSL']);
    expect(rows.find((r) => r.symbol === 'NVDA')?.alreadyAdded).toBe(true);
    expect(rows.find((r) => r.symbol === 'TSLA')?.alreadyAdded).toBe(false);

    const exact = buildWatchlistSearchRows('TSLA', results, [], 2);
    expect(exact.map((r) => r.symbol)).toEqual(['TSLA', 'TSLL']);
  });

  it('drops invalid or empty symbols from remote search results', () => {
    const rows = buildWatchlistSearchRows('bad', [
      { symbol: '   ', shortName: 'Empty' },
      { symbol: 'NOT VALID', shortName: 'Space' },
      { symbol: 'MSFT', shortName: 'Microsoft', exchange: 'NASDAQ' },
    ], []);
    expect(rows).toEqual([
      { symbol: 'MSFT', shortName: 'Microsoft', exchange: 'NASDAQ', quoteType: '', alreadyAdded: false },
    ]);
  });
});
