import { describe, expect, it } from 'vitest';
import {
  buildTickerSignalSnapshot,
  evaluateAlertRules,
  type AlertRule,
  type TickerSignalSnapshot,
} from '../signals';
import { createRandn } from './test-utils';

function makeBaseSnapshot(overrides: Partial<TickerSignalSnapshot> = {}): TickerSignalSnapshot {
  return {
    symbol: 'NVDA',
    signalDate: '2026-12-18',
    spot: 140,
    prevClose: 141,
    dailyReturn: -0.007,
    provenance: 'LIVE',
    rv21: 0.35,
    rv63: 0.32,
    prevRegime: 1,
    currentRegime: 1,
    regimeFlipped: false,
    histVar95: 0.025,
    histVar99: 0.04,
    histVar995: 0.05,
    histEs99: 0.055,
    var95: 0.026,
    var99: 0.042,
    var995: 0.052,
    es99: 0.058,
    breachedVar95: false,
    breachedVar99: false,
    breachedEs99: false,
    lossToVar99Ratio: 0.007 / 0.042,
    optionsAvailable: true,
    atmIv: 0.40,
    vrp: 5.0,
    zeroGammaFlip: 138,
    callWall: 150,
    putWall: 130,
    zeroGammaCross: 'NONE',
    zeroGammaDistPct: (140 - 138) / 138,
    callWallDistPct: (140 - 150) / 150,
    putWallDistPct: (140 - 130) / 130,
    ...overrides,
  };
}

describe('signals and alerts engine', () => {
  describe('REGIME_FLIP', () => {
    const rule: AlertRule = {
      id: 'r_reg',
      name: 'Regime -> Stress',
      enabled: true,
      scope: 'ACTIVE_WATCHLIST',
      type: 'REGIME_FLIP',
      params: { direction: 'TO_STRESS' },
      severity: 'CRITICAL',
      cooldownHours: 24,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('fires on 0 -> 2 and 1 -> 2 transitions for TO_STRESS', () => {
      const a = evaluateAlertRules({
        rules: [rule],
        snapshots: [
          makeBaseSnapshot({ symbol: 'AAPL', prevRegime: 0, currentRegime: 2, regimeFlipped: true }),
          makeBaseSnapshot({ symbol: 'MSFT', prevRegime: 1, currentRegime: 2, regimeFlipped: true }),
        ],
        existingAlerts: [],
        nowMs: Date.parse('2026-12-18T16:00:00Z'),
      });
      expect(a).toHaveLength(2);
      expect(a[0].targetWorkspace).toBe('VOL');
      expect(a[1].targetWorkspace).toBe('VOL');
    });

    it('does NOT fire when staying in Stress (2 -> 2)', () => {
      const a = evaluateAlertRules({
        rules: [rule],
        snapshots: [
          makeBaseSnapshot({ symbol: 'AAPL', prevRegime: 2, currentRegime: 2, regimeFlipped: false }),
        ],
        existingAlerts: [],
        nowMs: Date.parse('2026-12-18T16:00:00Z'),
      });
      expect(a).toHaveLength(0);
    });
  });

  describe('VAR_BREACH and look-ahead exclusion', () => {
    it('excludes bar t return when computing trailing VaR/ES thresholds', () => {
      const randn = createRandn(42);
      const n = 260;
      const dates: string[] = [];
      const closes: number[] = [100];
      const d0 = Date.parse('2025-01-02T00:00:00Z');
      for (let i = 0; i < n; i++) {
        dates.push(new Date(d0 + i * 86_400_000).toISOString().slice(0, 10));
        if (i > 0) {
          const r = i === n - 1 ? 0 : randn() * 0.01;
          closes.push(closes[i - 1] * Math.exp(r));
        }
      }

      const calmSnap = buildTickerSignalSnapshot({ symbol: 'TEST', dates, closes });
      expect(calmSnap).not.toBeNull();

      // Now inject an extreme crash ONLY on the final bar t
      const crashCloses = [...closes];
      crashCloses[n - 1] = closes[n - 2] * Math.exp(-0.15);
      const crashSnap = buildTickerSignalSnapshot({ symbol: 'TEST', dates, closes: crashCloses });
      expect(crashSnap).not.toBeNull();

      // Thresholds MUST be identical — bar t cannot contaminate its own threshold!
      expect(crashSnap!.histVar99).toBeCloseTo(calmSnap!.histVar99!, 12);
      expect(crashSnap!.var99).toBeCloseTo(calmSnap!.var99!, 12);
      expect(crashSnap!.es99).toBeCloseTo(calmSnap!.es99!, 12);
      expect(crashSnap!.breachedVar99).toBe(true);
      expect(crashSnap!.breachedEs99).toBe(true);
      expect(calmSnap!.breachedVar99).toBe(false);
    });

    it('fires on VaR breach, escalates on ES breach, and stays silent on normal days', () => {
      const rule: AlertRule = {
        id: 'r_var',
        name: '99% EVT Breach',
        enabled: true,
        scope: 'ACTIVE_WATCHLIST',
        type: 'VAR_BREACH',
        params: { confidence: 0.99, estimator: 'EVT_GPD', escalateOnEsBreach: true },
        severity: 'WARNING',
        cooldownHours: 24,
        createdAt: '2026-01-01T00:00:00.000Z',
      };

      const alerts = evaluateAlertRules({
        rules: [rule],
        snapshots: [
          makeBaseSnapshot({ symbol: 'NORMAL', dailyReturn: -0.01, var99: 0.04, es99: 0.055 }),
          makeBaseSnapshot({ symbol: 'VARHIT', dailyReturn: -0.045, var99: 0.04, es99: 0.055 }),
          makeBaseSnapshot({ symbol: 'ESHIT', dailyReturn: -0.07, var99: 0.04, es99: 0.055 }),
        ],
        existingAlerts: [],
        nowMs: Date.parse('2026-12-18T16:00:00Z'),
      });

      expect(alerts).toHaveLength(2);
      const varHit = alerts.find((a) => a.symbol === 'VARHIT')!;
      const esHit = alerts.find((a) => a.symbol === 'ESHIT')!;
      expect(varHit.severity).toBe('WARNING');
      expect(varHit.targetWorkspace).toBe('EVT');
      expect(esHit.severity).toBe('CRITICAL');
      expect(esHit.headline).toContain('ES tail breach');
    });
  });

  describe('VRP_EXTREME', () => {
    const rule: AlertRule = {
      id: 'r_vrp',
      name: 'VRP Extreme',
      enabled: true,
      scope: 'ACTIVE_WATCHLIST',
      type: 'VRP_EXTREME',
      params: { direction: 'EITHER', upperVolPts: 8.0, lowerVolPts: -3.0 },
      severity: 'WARNING',
      cooldownHours: 12,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('fires above upper and below lower threshold, and safely skips optionless tickers', () => {
      const alerts = evaluateAlertRules({
        rules: [rule],
        snapshots: [
          makeBaseSnapshot({ symbol: 'RICH', optionsAvailable: true, vrp: 9.5, atmIv: 0.40, rv21: 0.305 }),
          makeBaseSnapshot({ symbol: 'INV', optionsAvailable: true, vrp: -4.2, atmIv: 0.25, rv21: 0.292 }),
          makeBaseSnapshot({ symbol: 'MID', optionsAvailable: true, vrp: 2.0 }),
          makeBaseSnapshot({ symbol: '^NSEI', optionsAvailable: false, vrp: null }),
        ],
        existingAlerts: [],
        nowMs: Date.parse('2026-12-18T16:00:00Z'),
      });

      expect(alerts.map((a) => a.symbol).sort()).toEqual(['INV', 'RICH']);
      expect(alerts.every((a) => a.targetWorkspace === 'OPT')).toBe(true);
    });
  });

  describe('ZERO_GAMMA_CROSS', () => {
    const rule: AlertRule = {
      id: 'r_gex',
      name: '0-GEX Cross',
      enabled: true,
      scope: 'ACTIVE_WATCHLIST',
      type: 'ZERO_GAMMA_CROSS',
      params: { direction: 'EITHER' },
      severity: 'CRITICAL',
      cooldownHours: 12,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('fires on CROSSED_BELOW and CROSSED_ABOVE and stays silent when remaining strictly below', () => {
      const alerts = evaluateAlertRules({
        rules: [rule],
        snapshots: [
          makeBaseSnapshot({
            symbol: 'DOWN',
            prevClose: 101,
            spot: 99,
            zeroGammaFlip: 100,
            zeroGammaCross: 'CROSSED_BELOW',
          }),
          makeBaseSnapshot({
            symbol: 'UP',
            prevClose: 99,
            spot: 101,
            zeroGammaFlip: 100,
            zeroGammaCross: 'CROSSED_ABOVE',
          }),
          makeBaseSnapshot({
            symbol: 'STAY',
            prevClose: 98,
            spot: 97,
            zeroGammaFlip: 100,
            zeroGammaCross: 'NONE',
          }),
          makeBaseSnapshot({
            symbol: 'NOOPT',
            optionsAvailable: false,
            zeroGammaFlip: null,
            zeroGammaCross: 'NONE',
          }),
        ],
        existingAlerts: [],
        nowMs: Date.parse('2026-12-18T16:00:00Z'),
      });

      expect(alerts.map((a) => a.symbol).sort()).toEqual(['DOWN', 'UP']);
      expect(alerts.find((a) => a.symbol === 'DOWN')?.headline).toContain('below');
      expect(alerts.find((a) => a.symbol === 'UP')?.headline).toContain('above');
    });
  });

  describe('deduplication and cooldown', () => {
    const rule: AlertRule = {
      id: 'r_dup',
      name: 'Regime Stress',
      enabled: true,
      scope: 'ACTIVE_WATCHLIST',
      type: 'REGIME_FLIP',
      params: { direction: 'TO_STRESS' },
      severity: 'CRITICAL',
      cooldownHours: 12,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('never duplicates identical fingerprints on repeat scans', () => {
      const snap = makeBaseSnapshot({
        symbol: 'NVDA',
        signalDate: '2026-12-18',
        prevRegime: 1,
        currentRegime: 2,
        regimeFlipped: true,
      });
      const t0 = Date.parse('2026-12-18T16:00:00Z');
      const first = evaluateAlertRules({ rules: [rule], snapshots: [snap], existingAlerts: [], nowMs: t0 });
      expect(first).toHaveLength(1);

      // Same day, even 48h later: same fingerprint must not duplicate
      const second = evaluateAlertRules({
        rules: [rule],
        snapshots: [snap],
        existingAlerts: first,
        nowMs: t0 + 48 * 3_600_000,
      });
      expect(second).toHaveLength(0);
    });

    it('suppresses repeat triggers inside cooldown window and allows after cooldown elapses', () => {
      const t0 = Date.parse('2026-12-18T16:00:00Z');
      const day1 = makeBaseSnapshot({
        symbol: 'NVDA',
        signalDate: '2026-12-18',
        prevRegime: 1,
        currentRegime: 2,
        regimeFlipped: true,
      });
      const first = evaluateAlertRules({ rules: [rule], snapshots: [day1], existingAlerts: [], nowMs: t0 });
      expect(first).toHaveLength(1);

      const day2 = { ...day1, signalDate: '2026-12-19' };
      // Inside 12h cooldown -> suppressed
      const blocked = evaluateAlertRules({
        rules: [rule],
        snapshots: [day2],
        existingAlerts: first,
        nowMs: t0 + 6 * 3_600_000,
      });
      expect(blocked).toHaveLength(0);

      // After 12h cooldown -> allowed
      const allowed = evaluateAlertRules({
        rules: [rule],
        snapshots: [day2],
        existingAlerts: first,
        nowMs: t0 + 13 * 3_600_000,
      });
      expect(allowed).toHaveLength(1);
    });
  });
});
