import { describe, expect, it } from 'vitest';
import { getTabCompletions, parseCommand } from '../../terminal/command-parser';

describe('terminal command parser', () => {
  describe('compound navigation commands', () => {
    it('parses <TICKER> <WORKSPACE>', () => {
      const res = parseCommand('NVDA VOL');
      expect(res.intent).toBe('NAVIGATE');
      expect(res.executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'NVDA',
        workspace: 'VOL',
      });
      expect(res.previewPills.map((p) => `${p.key}:${p.value}`)).toEqual(['SYM:NVDA', 'WS:VOL']);
    });

    it('parses case-insensitive <TICKER> <WORKSPACE> <RANGE>', () => {
      const res = parseCommand('spy opt 1y');
      expect(res.intent).toBe('NAVIGATE');
      expect(res.executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'SPY',
        workspace: 'OPT',
        range: '1y',
      });
      expect(res.previewPills.map((p) => `${p.key}:${p.value}`)).toEqual(['SYM:SPY', 'WS:OPT', 'RANGE:1Y']);
    });

    it('parses exchange-suffixed <TICKER> <WORKSPACE> <RANGE> <INTERVAL>', () => {
      const res = parseCommand('RELIANCE.NS TAPE 5d 5m');
      expect(res.intent).toBe('NAVIGATE');
      expect(res.executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'RELIANCE.NS',
        workspace: 'TAPE',
        range: '5d',
        interval: '5m',
      });
      expect(res.previewPills.map((p) => `${p.key}:${p.value}`)).toEqual([
        'SYM:RELIANCE.NS',
        'WS:TAPE',
        'RANGE:5D',
        'INT:5M',
      ]);
    });

    it('handles multi-space padding and dashed tickers', () => {
      const res = parseCommand('  brk-b   fund  ');
      expect(res.intent).toBe('NAVIGATE');
      expect(res.executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'BRK-B',
        workspace: 'FUND',
      });
    });

    it('handles caret indices with range and interval', () => {
      const res = parseCommand('^NSEI stat 2y');
      expect(res.intent).toBe('NAVIGATE');
      expect(res.executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: '^NSEI',
        workspace: 'STAT',
        range: '2y',
      });
    });

    it('resolves workspace aliases in compound commands', () => {
      expect(parseCommand('AAPL OPTIONS 6M').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'AAPL',
        workspace: 'OPT',
        range: '6mo',
      });
      expect(parseCommand('MSFT BACKTEST').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'MSFT',
        workspace: 'VAL',
      });
      expect(parseCommand('SPY PORTFOLIO').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'SPY',
        workspace: 'STRESS',
      });
    });
  });

  describe('global conditioning and action commands', () => {
    it('parses REG commands', () => {
      expect(parseCommand('REG STRESS').executeDescriptor).toEqual({ kind: 'SET_REGIME', regime: 2 });
      expect(parseCommand('reg low').executeDescriptor).toEqual({ kind: 'SET_REGIME', regime: 0 });
      expect(parseCommand('reg normal').executeDescriptor).toEqual({ kind: 'SET_REGIME', regime: 1 });
      expect(parseCommand('REG ALL').executeDescriptor).toEqual({ kind: 'SET_REGIME', regime: 'ALL' });
    });

    it('parses BASIS commands', () => {
      expect(parseCommand('BASIS RES').executeDescriptor).toEqual({ kind: 'SET_BASIS', basis: 'RESIDUAL' });
      expect(parseCommand('basis residual').executeDescriptor).toEqual({ kind: 'SET_BASIS', basis: 'RESIDUAL' });
      expect(parseCommand('BASIS RAW').executeDescriptor).toEqual({ kind: 'SET_BASIS', basis: 'RAW' });
    });

    it('parses BM, RANGE, INT commands', () => {
      expect(parseCommand('BM ^NSEI').executeDescriptor).toEqual({ kind: 'SET_BENCHMARK', symbol: '^NSEI' });
      expect(parseCommand('RANGE 5Y').executeDescriptor).toEqual({ kind: 'SET_RANGE', range: '5y' });
      expect(parseCommand('INT 15M').executeDescriptor).toEqual({ kind: 'SET_INTERVAL', interval: '15m' });
    });

    it('parses ADD and BOOK commands (with default and custom qty)', () => {
      expect(parseCommand('ADD TCS.NS').executeDescriptor).toEqual({ kind: 'ADD_WATCHLIST', symbol: 'TCS.NS' });
      expect(parseCommand('BOOK NVDA 250').executeDescriptor).toEqual({
        kind: 'BOOK_EQUITY',
        symbol: 'NVDA',
        quantity: 250,
      });
      expect(parseCommand('BOOK AAPL').executeDescriptor).toEqual({
        kind: 'BOOK_EQUITY',
        symbol: 'AAPL',
        quantity: 100,
      });
    });

    it('parses terminal single-keyword action commands', () => {
      expect(parseCommand('PDF').executeDescriptor).toEqual({ kind: 'EXPORT_PDF' });
      expect(parseCommand('DOSSIER').executeDescriptor).toEqual({ kind: 'EXPORT_DOSSIER' });
      expect(parseCommand('CSV').executeDescriptor).toEqual({ kind: 'EXPORT_CSV' });
      expect(parseCommand('SHARE').executeDescriptor).toEqual({ kind: 'SHARE_LINK' });
      expect(parseCommand('THEME').executeDescriptor).toEqual({ kind: 'TOGGLE_THEME' });
      expect(parseCommand('GEX').executeDescriptor).toEqual({ kind: 'TOGGLE_GEX' });
      expect(parseCommand('RAIL').executeDescriptor).toEqual({ kind: 'TOGGLE_RAIL' });
      expect(parseCommand('WL').executeDescriptor).toEqual({ kind: 'TOGGLE_RAIL' });
      expect(parseCommand('DIAG').executeDescriptor).toEqual({ kind: 'OPEN_DIAG' });
      expect(parseCommand('/diag').executeDescriptor).toEqual({ kind: 'OPEN_DIAG' });
      expect(parseCommand('SCAN').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'SCAN' });
      expect(parseCommand('ALERT SCAN').executeDescriptor).toEqual({ kind: 'RUN_SCAN' });
      expect(parseCommand('SCANALERT').executeDescriptor).toEqual({ kind: 'RUN_SCAN' });
      expect(parseCommand('SCAN NIFTY').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'NIFTY50',
        autoRunScan: true,
      });
      expect(parseCommand('SCAN NDX').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'NASDAQ100',
        autoRunScan: true,
      });
      expect(parseCommand('SCAN SECTORS').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'SP500_SECTORS',
        autoRunScan: true,
      });
      expect(parseCommand('NIFTY50').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'NIFTY50',
      });
      expect(parseCommand('NDX').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'NASDAQ100',
      });
      expect(parseCommand('SECTORS').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        workspace: 'SCAN',
        scanUniverse: 'SP500_SECTORS',
      });
      expect(parseCommand('SCRIPT').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'SCRIPT' });
      expect(parseCommand('CIX').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'SCRIPT' });
      expect(parseCommand('NVDA SCRIPT').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'NVDA',
        workspace: 'SCRIPT',
      });
      expect(parseCommand('MUTE').executeDescriptor).toEqual({ kind: 'TOGGLE_MUTE' });
      expect(parseCommand('ACK').executeDescriptor).toEqual({ kind: 'ACK_ALL' });
      expect(parseCommand('ALERT').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'ALERT' });
      expect(parseCommand('ALERTS').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'ALERT' });
      expect(parseCommand('SIGNALS').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'ALERT' });
      expect(parseCommand('NVDA ALERT').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'NVDA',
        workspace: 'ALERT',
      });
      expect(parseCommand('HEDGE').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'HEDGE' });
      expect(parseCommand('SCALP').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'HEDGE' });
      expect(parseCommand('PAIRS').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'PAIRS' });
      expect(parseCommand('KALMAN').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'PAIRS' });
      expect(parseCommand('NVDA AMD PAIRS').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'NVDA',
        pairsLeg2: 'AMD',
        workspace: 'PAIRS',
      });
      expect(parseCommand('PAIRS KO PEP 5Y').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'KO',
        pairsLeg2: 'PEP',
        workspace: 'PAIRS',
        range: '5y',
      });
      expect(parseCommand('ALLOC').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'ALLOC' });
      expect(parseCommand('ALLOC SPY QQQ TLT GLD').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'SPY',
        workspace: 'ALLOC',
        allocBasket: ['SPY', 'QQQ', 'TLT', 'GLD'],
      });
      expect(parseCommand('CREDIT').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'CREDIT' });
      expect(parseCommand('NVDA CREDIT').executeDescriptor).toEqual({
        kind: 'COMPOUND_NAV',
        symbol: 'NVDA',
        workspace: 'CREDIT',
      });
      expect(parseCommand('BLOTTER').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'BLOTTER' });
      expect(parseCommand('JOURNAL').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'BLOTTER' });
      expect(parseCommand('TRADES').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'BLOTTER' });
      expect(parseCommand('LOGBOOK').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'BLOTTER' });
      expect(parseCommand('COPILOT').executeDescriptor).toEqual({ kind: 'TOGGLE_COPILOT' });
      expect(parseCommand('AI').executeDescriptor).toEqual({ kind: 'TOGGLE_COPILOT' });
      expect(parseCommand('CHAT').executeDescriptor).toEqual({ kind: 'TOGGLE_COPILOT' });
      expect(parseCommand('ANALYST').executeDescriptor).toEqual({ kind: 'TOGGLE_COPILOT' });
      expect(parseCommand('MEMO').executeDescriptor).toEqual({ kind: 'DRAFT_MEMO' });
      expect(parseCommand('LOG NVDA SHORT 50').executeDescriptor).toEqual({
        kind: 'LOG_TRADE',
        symbol: 'NVDA',
        direction: 'SHORT',
        quantity: 50,
      });
      expect(parseCommand('LOG AAPL 25').executeDescriptor).toEqual({
        kind: 'LOG_TRADE',
        symbol: 'AAPL',
        direction: 'LONG',
        quantity: 25,
      });
      expect(parseCommand('LOG SPY').executeDescriptor).toEqual({
        kind: 'LOG_TRADE',
        symbol: 'SPY',
        direction: 'LONG',
        quantity: 100,
      });
    });
  });

  describe('single-token ticker vs workspace disambiguation', () => {
    it('routes workspace codes and aliases to WORKSPACE intent', () => {
      expect(parseCommand('VOL').intent).toBe('WORKSPACE');
      expect(parseCommand('VOL').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'VOL' });
      expect(parseCommand('OPTIONS').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'OPT' });
      expect(parseCommand('FACTORS').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'FACTOR' });
      expect(parseCommand('BACKTEST').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'VAL' });
      expect(parseCommand('PORTFOLIO').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'STRESS' });
      expect(parseCommand('DELTAHEDGE').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'HEDGE' });
      expect(parseCommand('STATARB').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'PAIRS' });
      expect(parseCommand('HRP').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'ALLOC' });
      expect(parseCommand('MERTON').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'CREDIT' });
      expect(parseCommand('CURVE').executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', workspace: 'CREDIT' });
    });

    it('routes tickers including single-letter, caret, dot, and equals to SYMBOL intent', () => {
      for (const sym of ['V', 'AAPL', '^VIX', 'TCS.NS', 'USDINR=X']) {
        const res = parseCommand(sym);
        expect(res.intent).toBe('SYMBOL');
        expect(res.executeDescriptor).toEqual({ kind: 'COMPOUND_NAV', symbol: sym });
      }
    });
  });

  describe('edge cases and Tab autocompletion', () => {
    it('handles empty strings and invalid syntax gracefully', () => {
      expect(parseCommand('').intent).toBe('EMPTY');
      expect(parseCommand('   ').intent).toBe('EMPTY');
      expect(parseCommand('!!!').intent).toBe('UNKNOWN');
      expect(parseCommand('REG BOGUS').intent).toBe('UNKNOWN');
      expect(parseCommand('BOOK NVDA -5').intent).toBe('UNKNOWN');
      expect(parseCommand('NVDA VOL 99Z').intent).toBe('UNKNOWN');
      expect(parseCommand('REG').intent).toBe('UNKNOWN');
    });

    it('produces deterministic Tab completions with trailing spaces for chaining', () => {
      const syms = ['NVDA', 'AAPL', 'SPY', 'RELIANCE.NS'];
      expect(getTabCompletions('nv', syms)).toEqual(['NVDA ']);
      expect(getTabCompletions('NVDA op', syms)).toEqual(['NVDA OPT ', 'NVDA ALLOC ']);
      expect(getTabCompletions('NVDA OPT 1', syms)).toEqual([
        'NVDA OPT 1D ',
        'NVDA OPT 1M ',
        'NVDA OPT 1Y ',
        'NVDA OPT 10Y ',
      ]);
      expect(getTabCompletions('reg s', syms)).toEqual(['REG STRESS ']);
      expect(getTabCompletions('basis r', syms)).toEqual(['BASIS RAW ', 'BASIS RES ', 'BASIS RESIDUAL ']);
      expect(getTabCompletions('bm a', syms)).toEqual(['BM AAPL ']);
    });
  });
});
