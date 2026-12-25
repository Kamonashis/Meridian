import { describe, expect, it } from 'vitest';
import {
  getAdjacentWatchlistSymbols,
  getFlowLinks,
  pushNavHistory,
  stepNavHistory,
  stepWatchlistSymbol,
  type NavHistoryEntry,
} from './workspace-flow';

describe('workspace-flow', () => {
  it('returns curated flow links for every workspace', () => {
    const tapeLinks = getFlowLinks('TAPE');
    expect(tapeLinks.length).toBeGreaterThanOrEqual(5);
    expect(tapeLinks.some((l) => l.id === 'OPT')).toBe(true);
    expect(tapeLinks.some((l) => l.id === 'VOL')).toBe(true);

    const optLinks = getFlowLinks('OPT');
    expect(optLinks.some((l) => l.id === 'TAPE')).toBe(true);
    expect(optLinks.some((l) => l.id === 'STRAT')).toBe(true);
  });

  it('pushes history entries, skips consecutive duplicates, truncates forward branch, and caps length', () => {
    const e1: NavHistoryEntry = { symbol: 'AAPL', workspace: 'TAPE', range: '2y', ts: 1 };
    const e2: NavHistoryEntry = { symbol: 'MSFT', workspace: 'TAPE', range: '2y', ts: 2 };
    const e3: NavHistoryEntry = { symbol: 'MSFT', workspace: 'VOL', range: '2y', ts: 3 };
    const e4: NavHistoryEntry = { symbol: 'NVDA', workspace: 'OPT', range: '1y', ts: 4 };

    let state = pushNavHistory([], -1, e1);
    expect(state.history).toHaveLength(1);
    expect(state.cursor).toBe(0);

    // Duplicate consecutive target is ignored
    state = pushNavHistory(state.history, state.cursor, { ...e1, symbol: 'aapl', ts: 99 });
    expect(state.history).toHaveLength(1);

    state = pushNavHistory(state.history, state.cursor, e2);
    state = pushNavHistory(state.history, state.cursor, e3);
    expect(state.history).toHaveLength(3);
    expect(state.cursor).toBe(2);

    // Step back once, then push new entry -> forward branch truncated
    const back = stepNavHistory(state.history, state.cursor, -1);
    expect(back.cursor).toBe(1);
    expect(back.entry?.symbol).toBe('MSFT');
    expect(back.entry?.workspace).toBe('TAPE');

    state = pushNavHistory(state.history, back.cursor, e4);
    expect(state.history.map((h) => `${h.symbol}:${h.workspace}`)).toEqual([
      'AAPL:TAPE',
      'MSFT:TAPE',
      'NVDA:OPT',
    ]);
    expect(state.cursor).toBe(2);

    // Cap enforcement
    let capped = { history: [] as NavHistoryEntry[], cursor: -1 };
    for (let i = 0; i < 40; i++) {
      capped = pushNavHistory(capped.history, capped.cursor, {
        symbol: `SYM${i}`,
        workspace: 'TAPE',
        range: '2y',
        ts: i,
      }, 10);
    }
    expect(capped.history).toHaveLength(10);
    expect(capped.history[0].symbol).toBe('SYM30');
    expect(capped.cursor).toBe(9);
  });

  it('safely handles back/forward boundaries', () => {
    const history: NavHistoryEntry[] = [
      { symbol: 'AAPL', workspace: 'TAPE', range: '2y', ts: 1 },
    ];
    expect(stepNavHistory(history, 0, -1).entry).toBeNull();
    expect(stepNavHistory(history, 0, 1).entry).toBeNull();
    expect(stepNavHistory([], -1, -1).entry).toBeNull();
  });

  it('steps and wraps through watchlist symbols cleanly', () => {
    const list = ['AAPL', 'NVDA', 'MSFT'];
    expect(stepWatchlistSymbol(list, 'AAPL', 1)).toBe('NVDA');
    expect(stepWatchlistSymbol(list, 'MSFT', 1)).toBe('AAPL');
    expect(stepWatchlistSymbol(list, 'AAPL', -1)).toBe('MSFT');
    expect(stepWatchlistSymbol(list, 'TSLA', 1)).toBe('AAPL');
    expect(stepWatchlistSymbol(list, 'TSLA', -1)).toBe('MSFT');
    expect(stepWatchlistSymbol([], 'AAPL', 1)).toBeNull();

    expect(getAdjacentWatchlistSymbols(list, 'NVDA')).toEqual({ prev: 'AAPL', next: 'MSFT' });
    expect(getAdjacentWatchlistSymbols(['AAPL'], 'AAPL')).toEqual({ prev: null, next: null });
  });
});
