import { describe, expect, it } from 'vitest';
import { fmtBps, fmtCompact, fmtNum, fmtPct, fmtPrice } from '@/src/lib/format';
import { decodeSnapshotFromSearch, encodeSnapshotUrl } from '@/src/lib/export/snapshot';
import { createQuantStore } from '@/src/stores/quant-store';
import type { PortfolioPosition, WorkspaceId } from '@/src/lib/quant/types';

describe('format.ts & snapshot.ts — Safe Formatting and URL Round-Trip Integrity', () => {
  it('format helpers never emit NaN/Infinity and return established em-dash placeholder for invalid values', () => {
    const badValues = [NaN, Infinity, -Infinity, null, undefined];
    for (const v of badValues) {
      expect(fmtNum(v)).toBe('—');
      expect(fmtPct(v)).toBe('—');
      expect(fmtBps(v)).toBe('—');
      expect(fmtCompact(v)).toBe('—');
      expect(fmtPrice(v)).toBe('—');
    }
    expect(fmtNum(12.3456, 2)).toBe('12.35');
    expect(fmtPct(0.0525, 2, true)).toBe('+5.25%');
    expect(fmtBps(25, 1)).toBe('25.0 bps');
  });

  it('snapshot URL codec round-trips all 12 workspaces, enforces <= 2,000-char budget, and recovers from tampered URLs', () => {
    const store = createQuantStore();
    const workspaces: WorkspaceId[] = [
      'TAPE', 'STAT', 'VOL', 'EVT', 'OPT', 'FUND',
      'XASSET', 'FACTOR', 'VAL', 'STRAT', 'SYNTH', 'STRESS',
    ];

    for (const ws of workspaces) {
      store.getState().setWorkspace(ws);
      store.getState().setSymbol('MSFT');
      const encoded = encodeSnapshotUrl(store.getState(), 'https://terminal.local/');
      expect(encoded.length).toBeLessThanOrEqual(2000);
      expect(encoded.overBudget).toBe(false);

      const decoded = decodeSnapshotFromSearch(encoded.queryString);
      expect(decoded.warning).toBeNull();
      expect(decoded.workspace).toBe(ws);
      expect(decoded.symbol).toBe('MSFT');
    }

    // 25 high-entropy option positions exceed the 2,000-char URL budget and trigger shedding
    const hugeBook: PortfolioPosition[] = Array.from({ length: 25 }, (_, i) => ({
      id: `opt_${i.toString(16).padStart(2, '0')}_${((i * 2654435761) >>> 0).toString(16).padStart(8, '0')}_${((i * 1597334677) >>> 0).toString(16).padStart(8, '0')}`,
      kind: 'OPTION',
      symbol: `SYM${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + ((i * 7) % 26))}${i}`,
      optionType: i % 2 === 0 ? 'CALL' : 'PUT',
      side: i % 3 === 0 ? 'SHORT' : 'LONG',
      strike: 100.25 + i * 7.37,
      expiryDate: `2027-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 25) + 1).padStart(2, '0')}`,
      contracts: 1 + ((i * 19) % 47),
      multiplier: 100,
      entryPrice: 3.14159 + i * 1.23456,
      currentPrice: 4.98765 + i * 0.91234,
      impliedVol: 0.18 + (i * 0.0173),
      dividendYield: 0.005 + (i * 0.0019),
    }));
    store.setState({ workspace: 'STRESS', portfolioPositions: hugeBook });
    const largeEncoded = encodeSnapshotUrl(store.getState(), 'https://terminal.local/');
    expect(largeEncoded.length).toBeLessThanOrEqual(2000);
    expect(largeEncoded.droppedFields.length).toBeGreaterThan(0);

    // Corrupted snapshot degrades gracefully without throwing
    const bad = decodeSnapshotFromSearch('?sym=NVDA&ws=VOL&snap=!!!corrupt@@@');
    expect(bad.symbol).toBe('NVDA');
    expect(bad.workspace).toBe('VOL');
    expect(bad.warning).toBeTruthy();
  });
});
