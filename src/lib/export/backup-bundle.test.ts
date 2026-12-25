import { describe, expect, it } from 'vitest';
import {
  buildBackupBundle,
  formatBackupRestoreSummary,
  parseAndValidateBackupBundle,
} from './backup-bundle';
import { createQuantStore } from '../../stores/quant-store';

describe('backup-bundle', () => {
  it('round-trips watchlists, scripts, alert rules, blotter trades, notes, and history', () => {
    const store = createQuantStore();
    store.getState().setSymbol('NVDA');
    store.getState().setWorkspace('OPT');
    store.getState().addSymbolToWatchlist('TSLA');

    const bundle = buildBackupBundle(store.getState());
    expect(bundle.format).toBe('aleph-backup-bundle');
    expect(bundle.version).toBe(1);
    expect(bundle.counts.watchlists).toBeGreaterThanOrEqual(1);
    expect(bundle.counts.navHistory).toBeGreaterThanOrEqual(2);

    const parsed = parseAndValidateBackupBundle(JSON.stringify(bundle));
    expect(parsed.error).toBeNull();
    expect(parsed.data?.symbol).toBe('NVDA');
    expect(parsed.data?.workspace).toBe('OPT');
    expect(parsed.data?.watchlistGroups?.length).toBe(bundle.data.watchlistGroups.length);
    expect(formatBackupRestoreSummary(parsed.counts!)).toContain('list');
  });

  it('rejects malformed files and non-bundle JSON snapshots cleanly', () => {
    expect(parseAndValidateBackupBundle('{bad json').error).toBeTruthy();
    expect(
      parseAndValidateBackupBundle(JSON.stringify({ version: 1, symbol: 'AAPL' })).error,
    ).toContain('not an Aleph backup bundle');
    expect(
      parseAndValidateBackupBundle(
        JSON.stringify({ format: 'aleph-backup-bundle', version: 99, data: {} }),
      ).error,
    ).toContain('Unsupported backup bundle version');
  });

  it('sanitizes invalid watchlist symbols and preserves valid records', () => {
    const payload = {
      format: 'aleph-backup-bundle',
      version: 1,
      exportedAt: new Date().toISOString(),
      counts: {},
      data: {
        symbol: 'msft',
        workspace: 'VOL',
        watchlistGroups: [
          {
            id: 'tech',
            name: 'TECH',
            symbols: ['AAPL', 'BAD SYMBOL', '^GSPC', 'aapl', 'RELIANCE.NS'],
          },
        ],
        recentCommands: ['NVDA VOL', '   ', 'MSFT OPT'],
      },
    };

    const parsed = parseAndValidateBackupBundle(JSON.stringify(payload));
    expect(parsed.error).toBeNull();
    expect(parsed.data?.symbol).toBe('MSFT');
    expect(parsed.data?.watchlistGroups?.[0].symbols).toEqual(['AAPL', '^GSPC', 'RELIANCE.NS']);
    expect(parsed.data?.recentCommands).toEqual(['NVDA VOL', 'MSFT OPT']);
  });
});
