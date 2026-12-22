import { describe, expect, it } from 'vitest';
import {
  evaluateFormulaScalar,
  evaluateFormulaSeries,
  extractExternalSymbols,
  parseFormula,
  STARTER_SCRIPTS,
  tokenizeForHighlight,
  type SeriesBindings,
} from '../script-engine';
import { runScriptBacktest } from '../script-backtest';

function makeBindings(closes: number[], extra: Partial<SeriesBindings['vars']> = {}): SeriesBindings {
  const n = closes.length;
  const ret = closes.map((c, i) => (i === 0 ? NaN : Math.log(c / closes[i - 1])));
  return {
    length: n,
    close: closes,
    high: closes.map((c) => c * 1.01),
    low: closes.map((c) => c * 0.99),
    vars: {
      open: closes,
      high: closes.map((c) => c * 1.01),
      low: closes.map((c) => c * 0.99),
      close: closes,
      volume: closes.map(() => 1_000_000),
      ret,
      vwap: closes,
      amihud: closes.map(() => 1e-6),
      spread: closes.map(() => 0.001),
      rv21: closes.map(() => 0.2),
      ewma: closes.map(() => 0.2),
      garch: closes.map(() => 0.22),
      harrv: closes.map(() => 0.19),
      regime: closes.map(() => 1),
      dd: closes.map(() => -0.05),
      bm: closes.map((c) => c * 2),
      bm_ret: ret,
      res: ret.map((r) => (Number.isFinite(r) ? r * 0.5 : NaN)),
      beta: closes.map(() => 1.1),
      ...extra,
    },
  };
}

describe('sandboxed AST script engine', () => {
  it('enforces operator precedence and right-associative exponentiation', () => {
    const bindings = makeBindings([100, 101, 102]);
    const r1 = evaluateFormulaSeries('2 + 3 * 4 ^ 2', bindings);
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.values).toEqual([50, 50, 50]);
    }

    const r2 = evaluateFormulaSeries('2 ^ 3 ^ 2', bindings);
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.values).toEqual([512, 512, 512]);
    }
  });

  it('handles unary negation, boolean logic, and conditional if()', () => {
    const bindings = makeBindings([10, 20, 30]);
    const neg = evaluateFormulaSeries('-close', bindings);
    expect(neg.ok).toBe(true);
    if (neg.ok) expect(neg.values).toEqual([-10, -20, -30]);

    const cond = evaluateFormulaSeries('if(close >= 20 and not (close == 30), 1, -1)', bindings);
    expect(cond.ok).toBe(true);
    if (cond.ok) expect(cond.values).toEqual([-1, 1, -1]);

    const orRes = evaluateFormulaSeries('if(close == 10 or close == 30, 5, 0)', bindings);
    expect(orRes.ok).toBe(true);
    if (orRes.ok) expect(orRes.values).toEqual([5, 0, 5]);
  });

  it('safely rejects adversarial injection attempts and malformed syntax', () => {
    const adversarial = [
      'window.alert(1)',
      'globalThis.process',
      'constructor',
      '__proto__',
      'eval("1+1")',
      'Function("return 1")()',
      'sma(close, 2.5)',
      'sma(close, 0)',
      'sma(close, -3)',
      'sma(close)',
      'close +',
      '(close + 1',
      'unknownVar * 2',
    ];
    for (const expr of adversarial) {
      const parsed = parseFormula(expr);
      expect(parsed.ok, `Expected "${expr}" to fail`).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error.line).toBeGreaterThanOrEqual(1);
        expect(parsed.error.column).toBeGreaterThanOrEqual(1);
        expect(parsed.error.message.length).toBeGreaterThan(0);
      }
    }
  });

  it('extracts external symbols from sym() calls', () => {
    const parsed = parseFormula('zscore(log(close / sym("^GSPC")), 21) + sym("SMH") - sym("^gspc")');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(extractExternalSymbols(parsed.ast).sort()).toEqual(['SMH', '^GSPC']);
      expect(parsed.externalSymbols.sort()).toEqual(['SMH', '^GSPC']);
    }
  });

  it('parses all starter script templates cleanly and produces highlight tokens', () => {
    for (const tpl of STARTER_SCRIPTS) {
      const parsed = parseFormula(tpl.formula);
      expect(parsed.ok, `Starter template "${tpl.name}" failed`).toBe(true);
      const spans = tokenizeForHighlight(tpl.formula);
      expect(spans.length).toBeGreaterThan(0);
      expect(spans.map((s) => s.text).join('')).toBe(tpl.formula);
    }
  });

  it('evaluates rolling, lag, math, and indicator functions with NaN/div-zero safety', () => {
    const closes = [10, 12, 14, 16, 18, 20, 19, 21, 23, 25, 24, 26, 28, 30, 32, 31];
    const bindings = makeBindings(closes);

    const sma3 = evaluateFormulaSeries('sma(close, 3)', bindings);
    expect(sma3.ok).toBe(true);
    if (sma3.ok) {
      expect(Number.isNaN(sma3.values[0])).toBe(true);
      expect(Number.isNaN(sma3.values[1])).toBe(true);
      expect(sma3.values[2]).toBeCloseTo(12, 6);
      expect(sma3.values[3]).toBeCloseTo(14, 6);
    }

    const lag1 = evaluateFormulaSeries('lag(close, 1)', bindings);
    expect(lag1.ok).toBe(true);
    if (lag1.ok) {
      expect(Number.isNaN(lag1.values[0])).toBe(true);
      expect(lag1.values[1]).toBe(10);
    }

    const diff1 = evaluateFormulaSeries('diff(close, 1)', bindings);
    expect(diff1.ok).toBe(true);
    if (diff1.ok) {
      expect(Number.isNaN(diff1.values[0])).toBe(true);
      expect(diff1.values[1]).toBe(2);
    }

    const div0 = evaluateFormulaSeries('close / 0', bindings);
    expect(div0.ok).toBe(true);
    if (div0.ok) {
      expect(Number.isNaN(div0.values[0])).toBe(true);
    }

    const z = evaluateFormulaSeries('zscore(close, 5)', bindings);
    expect(z.ok).toBe(true);
    if (z.ok) {
      expect(Number.isFinite(z.values[10])).toBe(true);
    }

    const ema3 = evaluateFormulaSeries('ema(close, 3)', bindings);
    const rsi5 = evaluateFormulaSeries('rsi(close, 5)', bindings);
    const th = evaluateFormulaSeries('tanh(clip(close, -2, 2))', bindings);
    const cr = evaluateFormulaSeries('corr(close, close, 5)', bindings);
    expect(ema3.ok && Number.isFinite(ema3.values[10])).toBe(true);
    expect(rsi5.ok && rsi5.values[10] >= 0 && rsi5.values[10] <= 100).toBe(true);
    expect(th.ok && Math.abs(th.values[0] - Math.tanh(2)) < 1e-9).toBe(true);
    expect(cr.ok && Math.abs(cr.values[10] - 1) < 1e-6).toBe(true);
  });

  it('supports scalar evaluation mode for screener predicates', () => {
    const res = evaluateFormulaScalar('regime == 2 and vrp > 5', {
      regime: 2,
      vrp: 8.4,
    }, new Set(['regime', 'vrp']));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toBe(1);
  });
});

describe('look-ahead-free vectorized backtester', () => {
  it('enforces strict t-1 execution lag on a +20% jump at bar 5', () => {
    const dates = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
    const returns = [0, 0, 0, 0, 0, 0.2, 0, 0, 0, 0];
    // Signal turns ON precisely at close of bar 5 (after the jump has already happened)
    const signal = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1];

    const res = runScriptBacktest({
      dates,
      returns,
      signal,
      config: {
        sizingMode: 'BINARY_LONG_FLAT',
        entryThreshold: 0.5,
        exitThreshold: 0.5,
        costBps: 0,
        regimeGate: 'NONE',
      },
    });

    // At bar 5, position must still be 0 (computed from close of bar 4)
    expect(res.positions[5]).toBe(0);
    expect(res.dailyStratReturns[5]).toBe(0);
    // At bar 6, position becomes 1 (computed from close of bar 5)
    expect(res.positions[6]).toBe(1);
    expect(res.equityCurve[9]).toBeCloseTo(1.0, 8);
    expect(res.bhEquityCurve[9]).toBeCloseTo(1.2, 8);
  });

  it('caps continuous tanh vol-scaled leverage and applies monotonic transaction costs', () => {
    const n = 80;
    const dates = Array.from({ length: n }, (_, i) => `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`);
    const returns = dates.map((_, i) => (i % 2 === 0 ? 0.015 : -0.01));
    const signal = dates.map((_, i) => (i % 3 === 0 ? 10 : -10));

    const res0 = runScriptBacktest({
      dates,
      returns,
      signal,
      config: { sizingMode: 'CONTINUOUS_VOL_SCALED', useVolScaling: true, targetVolAnn: 0.3, maxLeverage: 1.5, costBps: 0, isFraction: 0.7 },
    });
    const res25 = runScriptBacktest({
      dates,
      returns,
      signal,
      config: { sizingMode: 'CONTINUOUS_VOL_SCALED', useVolScaling: true, targetVolAnn: 0.3, maxLeverage: 1.5, costBps: 25, isFraction: 0.7 },
    });

    for (const w of res0.positions) {
      expect(Math.abs(w)).toBeLessThanOrEqual(1.5 + 1e-9);
    }
    expect(res25.full.totalReturn).toBeLessThan(res0.full.totalReturn);
    // Disjoint IS + OOS partition
    expect(res0.inSample.nBars + res0.outOfSample.nBars).toBe(n);
    expect(res0.oosSplitIndex).toBe(res0.inSample.nBars);
  });
});
