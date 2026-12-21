import test from 'node:test';
import assert from 'node:assert/strict';
import { LruCache } from '../server/cache';
import {
  buildCsv,
  escapeCsvCell,
  parseAndValidateJsonSnapshot,
} from './csv-export';
import {
  MAX_SNAPSHOT_URL_LENGTH,
  decodeSnapshotFromSearch,
  encodeSnapshotUrl,
} from './snapshot';
import { createQuantStore } from '../../stores/quant-store';

test('LruCache enforces bounded maxEntries and evicts LRU entries', () => {
  const c = new LruCache(10);
  for (let i = 0; i < 15; i++) {
    c.set(`k:${i}`, i, 60_000, 1000 + i);
  }
  const st = c.stats(1050);
  assert.equal(st.entries, 10);
  assert.equal(st.evictions, 5);
  assert.equal(c.get('k:0', 1050), undefined);
  assert.equal(c.get('k:14', 1050), 14);
});

test('LruCache coalesces concurrent in-flight fetches for identical keys', async () => {
  const c = new LruCache(20);
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { val: 42 };
  };
  const [r1, r2, r3] = await Promise.all([
    c.getOrFetch('history:AAPL:2y:1d', 60_000, fetcher),
    c.getOrFetch('history:AAPL:2y:1d', 60_000, fetcher),
    c.getOrFetch('history:AAPL:2y:1d', 60_000, fetcher),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1.value.val, 42);
  assert.equal(r2.value.val, 42);
  assert.equal(r3.value.val, 42);
  const st = c.stats();
  assert.equal(st.coalesced, 2);
  assert.equal(st.misses, 1);

  const r4 = await c.getOrFetch('history:AAPL:2y:1d', 60_000, fetcher);
  assert.equal(r4.cacheStatus, 'HIT');
  assert.equal(calls, 1);
});

test('CSV RFC-4180 escaping blanks non-finite numbers and neutralizes formula injection', () => {
  assert.equal(escapeCsvCell(NaN), '');
  assert.equal(escapeCsvCell(Infinity), '');
  assert.equal(escapeCsvCell(-Infinity), '');
  assert.equal(escapeCsvCell(null), '');
  assert.equal(escapeCsvCell(undefined), '');
  assert.equal(escapeCsvCell(-0.042), '-0.042');
  assert.equal(escapeCsvCell('=cmd|calc'), "'=cmd|calc");
  assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');

  const csv = buildCsv({
    headers: ['date', 'ret', 'note'],
    rows: [['2026-12-20', NaN, 'a,b']],
    includeMetadataHeader: true,
    metadata: {
      symbol: 'AAPL',
      workspace: 'STAT',
      range: '2y',
      interval: '1d',
      benchmark: '^GSPC',
      conditioning: 'Regime=ALL',
      generatedAt: '2026-12-21T00:00:00Z',
    },
  });
  assert.ok(csv.startsWith('\uFEFF# Meridian Quant Terminal'));
  assert.ok(csv.includes('2026-12-20,,"a,b"'));
  assert.ok(!csv.includes('NaN'));
});

test('URL snapshot round-trip preserves valid state and gracefully sheds oversized payloads', () => {
  const store = createQuantStore();
  store.getState().setSymbol('NVDA');
  store.getState().setWorkspace('STRESS');
  store.getState().setRange('5y');
  store.getState().setRegimeFilter(2);
  store.getState().setSeriesBasis('RESIDUAL');

  const encoded = encodeSnapshotUrl(store.getState(), 'http://localhost:3000/');
  assert.ok(encoded.url.includes('sym=NVDA'));
  assert.ok(encoded.url.includes('ws=STRESS'));
  assert.ok(encoded.url.includes('reg=2'));
  assert.ok(encoded.url.includes('basis=RESIDUAL'));
  assert.ok(encoded.length <= MAX_SNAPSHOT_URL_LENGTH);

  const decoded = decodeSnapshotFromSearch(encoded.queryString);
  assert.equal(decoded.warning, null);
  assert.equal(decoded.symbol, 'NVDA');
  assert.equal(decoded.workspace, 'STRESS');
  assert.equal(decoded.range, '5y');
  assert.equal(decoded.regimeFilter, 2);
  assert.equal(decoded.seriesBasis, 'RESIDUAL');
});

test('URL snapshot decoder handles tampered and truncated inputs safely without throwing', () => {
  const decoded = decodeSnapshotFromSearch('?sym=BAD$$$&ws=NOPE&snap=corrupted!!!');
  assert.equal(decoded.hasParams, true);
  assert.equal(decoded.symbol, undefined);
  assert.equal(decoded.workspace, undefined);
  assert.ok(decoded.warning && decoded.warning.length > 0);
});

test('JSON snapshot validator rejects bad versions and keeps only valid entries', () => {
  const badVer = parseAndValidateJsonSnapshot('{"version":99,"symbol":"AAPL"}');
  assert.equal(badVer.snapshot, null);
  assert.ok(badVer.error);

  const mixed = parseAndValidateJsonSnapshot(
    JSON.stringify({
      version: 1,
      symbol: 'msft',
      workspace: 'VOL',
      portfolioPositions: [
        { id: '1', kind: 'EQUITY', symbol: 'MSFT', side: 'LONG', quantity: 10, entryPrice: 400, currentPrice: 410 },
        { id: '2', kind: 'EQUITY', symbol: 'DROP TABLE', side: 'LONG', quantity: -5, entryPrice: 1, currentPrice: 1 },
      ],
    }),
  );
  assert.equal(mixed.error, null);
  assert.equal(mixed.snapshot?.symbol, 'MSFT');
  assert.equal(mixed.snapshot?.workspace, 'VOL');
  assert.equal(mixed.snapshot?.portfolioPositions?.length, 1);
});
