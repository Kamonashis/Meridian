import React, { useDeferredValue, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { CreditApiResponse, EquationItem, ThemeMode } from '../../lib/quant/types';
import { analyzeCreditWorkspace, type TenorScheduleRow } from '../../lib/quant/credit';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { MASTER_SYNC_GROUP, SyncedChart } from '../charts/SyncedChart';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalChartBase,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { fmtNum, fmtPct } from '../../lib/format';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { TerminalPanel } from '../ui/TerminalPanel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { StatusPill } from '../ui/StatusPill';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { EquationDrawer } from '../terminal/EquationDrawer';

interface CreditWorkspaceProps {
  creditData: CreditApiResponse | null;
  loading: boolean;
  error: string | null;
  theme: ThemeMode;
}

function fmtBillions(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  return `$${val.toFixed(0)}`;
}

export const CreditWorkspace: React.FC<CreditWorkspaceProps> = ({ creditData, loading, error, theme }) => {
  const {
    symbol,
    creditConfig,
    updateCreditConfig,
    resetCreditShocks,
  } = useQuantStore(
    useShallow((s) => ({
      symbol: s.symbol,
      creditConfig: s.creditConfig,
      updateCreditConfig: s.updateCreditConfig,
      resetCreditShocks: s.resetCreditShocks,
    })),
  );

  const [spreadMode, setSpreadMode] = useState<'ratios' | 'zscore'>('ratios');
  const [mertonTab, setMertonTab] = useState<'dd' | 'spread'>('dd');

  const deferredEqShock = useDeferredValue(creditConfig.equityShockPct);
  const deferredVolShock = useDeferredValue(creditConfig.volShockPts);
  const deferredDebtShock = useDeferredValue(creditConfig.debtShockPct);

  const t = TERMINAL_TOKENS[theme];

  const summary = useMemo(() => {
    if (!creditData || creditData.alignedDates.length < 10) return null;
    return analyzeCreditWorkspace(creditData, {
      horizonYears: creditConfig.horizonYears,
      volBasis: creditConfig.volBasis,
      overrideEquity: creditConfig.sandboxEnabled ? creditConfig.overrideEquity : null,
      overrideDebt: creditConfig.sandboxEnabled ? creditConfig.overrideDebt : null,
      overrideVol: creditConfig.sandboxEnabled ? creditConfig.overrideVol : null,
      equityShockPct: deferredEqShock,
      volShockPts: deferredVolShock,
      debtShockPct: deferredDebtShock,
    });
  }, [creditData, creditConfig.horizonYears, creditConfig.volBasis, creditConfig.sandboxEnabled, creditConfig.overrideEquity, creditConfig.overrideDebt, creditConfig.overrideVol, deferredEqShock, deferredVolShock, deferredDebtShock]);

  const merton = summary?.mertonBase ?? null;
  const bs = creditData?.balanceSheet ?? null;

  const enableSandboxWithSample = () => {
    updateCreditConfig({
      sandboxEnabled: true,
      overrideEquity: creditConfig.overrideEquity ?? (bs?.marketCap && bs.marketCap > 0 ? bs.marketCap : 250e9),
      overrideDebt: creditConfig.overrideDebt ?? 65e9,
      overrideVol: creditConfig.overrideVol ?? (summary ? summary.equityVol63d : 0.25),
    });
  };

  // Yield & Instantaneous Forward Curve Chart
  const curveOption = useMemo<EChartsCoreOption>(() => {
    if (!summary || !summary.nsToday) return {};
    const base = getTerminalChartBase(theme);
    const xCats = summary.curveGridTenors.map((tau) => (tau < 1 ? `${Math.round(tau * 12)}M` : `${tau}Y`));

    const obsPoints = summary.nsToday.tenorsObs.map((tau, i) => {
      const idx = summary.curveGridTenors.indexOf(tau);
      return [idx >= 0 ? idx : tau, Number((summary.nsToday!.yieldsObs[i] * 100).toFixed(3))];
    });

    const series: Array<Record<string, unknown>> = [
      {
        name: 'Spot Today',
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        data: summary.curveTodaySpot.map((v) => Number((v * 100).toFixed(3))),
        lineStyle: { color: t.series[2], width: 2.2 },
      },
      {
        name: 'Instantaneous Fwd',
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        data: summary.curveTodayFwd.map((v) => Number((v * 100).toFixed(3))),
        lineStyle: { color: t.series[3], width: 1.6, type: 'dotted' },
      },
      {
        name: 'Observed Tenors',
        type: 'scatter',
        data: obsPoints,
        symbolSize: 8,
        itemStyle: { color: t.accentPrimary, borderColor: t.bgPanel, borderWidth: 1.5 },
        z: 6,
      },
    ];

    if (creditConfig.show3m && summary.curve3mSpot.length > 0) {
      series.push({
        name: '3M Ago',
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        data: summary.curve3mSpot.map((v) => Number((v * 100).toFixed(3))),
        lineStyle: { color: t.series[1], width: 1.25, type: 'dashed' },
      });
    }
    if (creditConfig.show1y && summary.curve1ySpot.length > 0) {
      series.push({
        name: '1Y Ago',
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        data: summary.curve1ySpot.map((v) => Number((v * 100).toFixed(3))),
        lineStyle: { color: t.textMuted, width: 1.2, type: 'dashed' },
      });
    }

    return {
      ...base,
      legend: {
        show: true,
        top: 0,
        left: 6,
        itemWidth: 12,
        itemHeight: 2,
        itemGap: 10,
        textStyle: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { top: 30, left: 46, right: 16, bottom: 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        formatter: buildTerminalTooltip(theme, (val) => {
          const num = Array.isArray(val) ? Number(val[val.length - 1]) : Number(val);
          return Number.isFinite(num) ? `${num.toFixed(2)}%` : '—';
        }),
      },
      xAxis: {
        ...getTerminalXAxisDefaults(theme),
        type: 'category',
        data: xCats,
      },
      yAxis: {
        type: 'value',
        scale: true,
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}%' },
        splitLine: { lineStyle: { color: t.splitLine } },
      },
      series,
    };
  }, [summary, creditConfig.show3m, creditConfig.show1y, theme, t]);

  // 10Y-3M Slope & Inversion vs Equity Price
  const slopeOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const base = getTerminalChartBase(theme);
    const dates = summary.series.map((p) => p.date);
    const slopes = summary.series.map((p) => (p.slope10y3mBps !== null ? Number(p.slope10y3mBps.toFixed(1)) : null));
    const closes = summary.series.map((p) => (p.symbolClose !== null ? Number(p.symbolClose.toFixed(2)) : null));

    const invAreas: Array<[{ xAxis: string }, { xAxis: string }]> = [];
    let startInv: string | null = null;
    for (let i = 0; i < summary.series.length; i++) {
      const inv = summary.series[i].isInverted;
      if (inv && !startInv) startInv = summary.series[i].date;
      if (!inv && startInv) {
        invAreas.push([{ xAxis: startInv }, { xAxis: summary.series[i - 1].date }]);
        startInv = null;
      }
    }
    if (startInv) invAreas.push([{ xAxis: startInv }, { xAxis: summary.series[summary.series.length - 1].date }]);

    return {
      ...base,
      grid: { top: 20, left: 46, right: 54, bottom: 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        formatter: buildTerminalTooltip(theme, (val, sName) => {
          const num = Number(val);
          if (!Number.isFinite(num)) return '—';
          return sName.includes('Slope') ? `${num.toFixed(1)} bp` : num.toFixed(2);
        }),
      },
      xAxis: {
        ...getTerminalXAxisDefaults(theme),
        type: 'category',
        data: dates,
      },
      yAxis: [
        {
          type: 'value',
          axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}bp' },
          splitLine: { lineStyle: { color: t.splitLine } },
        },
        {
          ...getRightYAxisDefaults(theme),
          type: 'value',
          scale: true,
        },
      ],
      series: [
        {
          name: '10Y-3M Slope (bps)',
          type: 'line',
          showSymbol: false,
          data: slopes,
          lineStyle: { color: t.series[2], width: 1.8 },
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: t.neg, type: 'dashed', width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
          markArea:
            invAreas.length > 0
              ? { silent: true, itemStyle: { color: t.regimeStressBg }, data: invAreas }
              : undefined,
        },
        {
          name: `${symbol} Close`,
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          data: closes,
          lineStyle: { color: t.series[0], width: 1.2 },
        },
      ],
    };
  }, [summary, symbol, theme, t]);

  // Credit Spread Ratios & Z-Score Monitor
  const spreadOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const base = getTerminalChartBase(theme);
    const dates = summary.series.map((p) => p.date);

    return {
      ...base,
      legend: {
        show: spreadMode === 'ratios',
        top: 0,
        left: 6,
        itemWidth: 12,
        itemHeight: 2,
        itemGap: 10,
        textStyle: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { top: spreadMode === 'ratios' ? 28 : 20, left: 46, right: 48, bottom: 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        formatter: buildTerminalTooltip(theme, (val) => {
          const num = Number(val);
          if (!Number.isFinite(num)) return '—';
          return spreadMode === 'zscore' ? `${num.toFixed(2)}σ` : num.toFixed(2);
        }),
      },
      xAxis: {
        ...getTerminalXAxisDefaults(theme),
        type: 'category',
        data: dates,
      },
      yAxis: {
        ...getRightYAxisDefaults(theme),
        type: 'value',
        scale: spreadMode === 'ratios',
        axisLabel: {
          color: t.textMuted,
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          formatter: (v: number) => (spreadMode === 'zscore' ? `${v.toFixed(1)}σ` : v.toFixed(0)),
        },
      },
      series:
        spreadMode === 'ratios'
          ? [
              { name: 'HYG/LQD (100)', type: 'line', showSymbol: false, data: summary.series.map((p) => p.hygLqdNorm !== null ? Number(p.hygLqdNorm.toFixed(2)) : null), lineStyle: { color: t.series[5], width: 1.6 } },
              { name: 'HYG/IEF (100)', type: 'line', showSymbol: false, data: summary.series.map((p) => p.hygIefNorm !== null ? Number(p.hygIefNorm.toFixed(2)) : null), lineStyle: { color: t.series[2], width: 1.4 } },
              { name: 'LQD/IEF (100)', type: 'line', showSymbol: false, data: summary.series.map((p) => p.lqdIefNorm !== null ? Number(p.lqdIefNorm.toFixed(2)) : null), lineStyle: { color: t.series[3], width: 1.3 } },
            ]
          : [
              {
                name: 'Credit Stress Z',
                type: 'line',
                showSymbol: false,
                data: summary.series.map((p) => p.creditStressZ !== null ? Number(p.creditStressZ.toFixed(2)) : null),
                lineStyle: { color: t.neg, width: 1.7 },
                areaStyle: { color: t.negSoft },
                markLine: {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: t.warn, type: 'dashed', width: 1 },
                  label: { fontSize: 9, fontFamily: TERMINAL_MONO_STACK, color: t.warn, formatter: '{c}σ' },
                  data: [{ yAxis: 1.5 }, { yAxis: 0 }],
                },
              },
            ],
    };
  }, [summary, spreadMode, theme, t]);

  // Rolling Historical Merton DD / Spread
  const mertonSeriesOption = useMemo<EChartsCoreOption>(() => {
    if (!summary) return {};
    const base = getTerminalChartBase(theme);
    const dates = summary.series.map((p) => p.date);
    const data = summary.series.map((p) => {
      const val = mertonTab === 'dd' ? p.rollingDd : p.rollingSpreadBps;
      return val !== null ? Number(val.toFixed(2)) : null;
    });

    return {
      ...base,
      grid: { top: 20, left: 46, right: 48, bottom: 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        formatter: buildTerminalTooltip(theme, (val) => {
          const num = Number(val);
          if (!Number.isFinite(num)) return '—';
          return mertonTab === 'dd' ? `${num.toFixed(2)}σ` : `${num.toFixed(0)} bp`;
        }),
      },
      xAxis: {
        ...getTerminalXAxisDefaults(theme),
        type: 'category',
        data: dates,
      },
      yAxis: {
        ...getRightYAxisDefaults(theme),
        type: 'value',
        scale: true,
        axisLabel: {
          color: t.textMuted,
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          formatter: (v: number) => (mertonTab === 'dd' ? `${v.toFixed(1)}σ` : `${v.toFixed(0)}bp`),
        },
      },
      series: [
        {
          name: mertonTab === 'dd' ? 'Physical DD (σ)' : 'Implied Spread (bps)',
          type: 'line',
          showSymbol: false,
          data,
          lineStyle: { color: mertonTab === 'dd' ? t.pos : t.series[5], width: 1.7 },
          markLine:
            mertonTab === 'dd'
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: t.warn, type: 'dashed', width: 1 },
                  label: { formatter: 'IG 3.0σ', fontSize: 9, fontFamily: TERMINAL_MONO_STACK, color: t.warn },
                  data: [{ yAxis: 3.0 }],
                }
              : undefined,
        },
      ],
    };
  }, [summary, mertonTab, theme, t]);

  const tenorCols: DataTableColumn<TenorScheduleRow>[] = [
    { key: 'tenor', header: 'Tenor', render: (r) => <span className="font-mono font-semibold text-[var(--text-primary)]">{r.tenorLabel}</span> },
    { key: 'spot', header: 'Spot', align: 'right', render: (r) => `${(r.spotYield * 100).toFixed(2)}%` },
    { key: 'fwd', header: 'Inst Fwd', align: 'right', render: (r) => `${(r.forwardRate * 100).toFixed(2)}%` },
    { key: 'df', header: 'Disc Fac', align: 'right', render: (r) => r.discountFactor.toFixed(4) },
    { key: 's3m', header: '3M Ago', align: 'right', render: (r) => (r.spot3mAgo !== null ? `${(r.spot3mAgo * 100).toFixed(2)}%` : '—') },
    { key: 's1y', header: '1Y Ago', align: 'right', render: (r) => (r.spot1yAgo !== null ? `${(r.spot1yAgo * 100).toFixed(2)}%` : '—') },
    {
      key: 'chg',
      header: '3M Chg',
      align: 'right',
      render: (r) => {
        if (r.spot3mAgo === null) return '—';
        const bps = (r.spotYield - r.spot3mAgo) * 10000;
        return <span className={bps >= 0 ? 'text-[var(--neg)]' : 'text-[var(--pos)]'}>{bps >= 0 ? '+' : ''}{bps.toFixed(0)}bp</span>;
      },
    },
  ];

  const sensRows = useMemo(() => {
    if (!summary) return [];
    return [summary.sensitivityFull, summary.sensitivity63d].filter((x): x is NonNullable<typeof x> => x !== null);
  }, [summary]);

  const sensCols: DataTableColumn<NonNullable<typeof summary>['sensitivityFull'] & object>[] = [
    { key: 'w', header: 'Window', render: (r) => <span className="font-mono font-semibold text-[var(--text-primary)]">{r.windowLabel}</span> },
    { key: 'dur', header: 'Dur/+100', align: 'right', render: (r) => <span className={r.equityRateDurationPct < 0 ? 'text-[var(--neg)]' : 'text-[var(--pos)]'}>{r.equityRateDurationPct.toFixed(2)}%</span> },
    { key: 'cb', header: 'Cred β', align: 'right', render: (r) => fmtNum(r.creditBeta, 2) },
    { key: 'mb', header: 'Mkt β', align: 'right', render: (r) => fmtNum(r.marketBeta, 2) },
    { key: 'r2', header: 'R²', align: 'right', render: (r) => fmtPct(r.rSquared, 1) },
    { key: 'c10', header: 'ρ(10Y)', align: 'right', render: (r) => (r.corr10y63d !== null ? fmtNum(r.corr10y63d, 2) : '—') },
    { key: 'chl', header: 'ρ(HY/IG)', align: 'right', render: (r) => (r.corrHygLqd63d !== null ? fmtNum(r.corrHygLqd63d, 2) : '—') },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Nelson-Siegel Spot Yield Curve',
      latex: 'y(\\tau) = \\beta_0 + \\beta_1 \\frac{1 - e^{-\\tau/\\lambda}}{\\tau/\\lambda} + \\beta_2 \\left(\\frac{1 - e^{-\\tau/\\lambda}}{\\tau/\\lambda} - e^{-\\tau/\\lambda}\\right)',
      value: summary?.nsToday ? `RMSE ${summary.nsToday.rmseBps.toFixed(1)}bp · λ=${summary.nsToday.lambda.toFixed(2)}` : undefined,
      note: 'Fitted via 40-point grid search over lambda in [0.25, 5.0] plus golden-section refinement.',
    },
    {
      label: 'Instantaneous Forward Rate',
      latex: 'f(\\tau) = \\frac{d}{d\\tau}[\\tau y(\\tau)] = \\beta_0 + \\beta_1 e^{-\\tau/\\lambda} + \\beta_2 \\frac{\\tau}{\\lambda} e^{-\\tau/\\lambda}',
    },
    {
      label: 'Merton (1974) Equity & Volatility Coupling',
      latex: 'E = V_A \\Phi(d_1) - D e^{-rT} \\Phi(d_2), \\qquad \\sigma_E E = \\Phi(d_1) \\sigma_A V_A',
      value: merton ? `Res: ${merton.equityResidual.toExponential(1)}` : undefined,
      note: 'Solved simultaneously via damped 2D Newton-Raphson in log space (ln V_A, ln sigma_A).',
    },
    {
      label: 'KMV Distance-to-Default & Implied Spread',
      latex: 'DD = \\frac{\\ln(V_A/D) + (\\mu_A - \\tfrac{1}{2}\\sigma_A^2)T}{\\sigma_A \\sqrt{T}}, \\quad s = -\\frac{1}{T}\\ln\\left(\\frac{V_A - E}{D e^{-rT}}\\right)',
      value: merton ? `DD=${merton.ddPhysical.toFixed(2)}σ · s=${merton.impliedSpreadBps.toFixed(0)}bp` : undefined,
    },
  ];

  const tierTone = (tier: string): 'pass' | 'warn' | 'fail' | 'neutral' => {
    if (tier === 'AAA/AA-LIKE' || tier === 'IG') return 'pass';
    if (tier === 'CROSSOVER') return 'warn';
    if (tier === 'DISTRESSED') return 'fail';
    return 'neutral';
  };

  return (
    <div className="flex flex-col min-w-0 bg-[var(--bg-seam)] gap-px">
      {/* Controls Bar */}
      <div className="bg-[var(--bg-elevated)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">Horizon</span>
            <SegmentedControl<string>
              value={String(creditConfig.horizonYears)}
              onChange={(v) => updateCreditConfig({ horizonYears: Number(v) as 1 | 2 | 5 })}
              options={[
                { value: '1', label: '1Y' },
                { value: '2', label: '2Y' },
                { value: '5', label: '5Y' },
              ]}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">Vol</span>
            <SegmentedControl<'63d' | '252d'>
              value={creditConfig.volBasis}
              onChange={(v) => updateCreditConfig({ volBasis: v })}
              options={[
                { value: '63d', label: '63d' },
                { value: '252d', label: '252d' },
              ]}
            />
          </div>

          <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={creditConfig.show3m}
              onChange={(e) => updateCreditConfig({ show3m: e.target.checked })}
              className="accent-[var(--accent-primary)]"
            />
            3M Ago
          </label>
          <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={creditConfig.show1y}
              onChange={(e) => updateCreditConfig({ show1y: e.target.checked })}
              className="accent-[var(--accent-primary)]"
            />
            1Y Ago
          </label>
        </div>

        <button
          type="button"
          onClick={resetCreditShocks}
          className="h-6 px-2 font-mono text-[10px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="h-3 w-3" /> Reset Shocks
        </button>
      </div>

      {bs && !bs.hasCorporateDebt && !creditConfig.sandboxEnabled && (
        <div className="px-3 py-2 bg-[var(--warn-soft)] text-[var(--warn)] font-mono text-[10px] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <span>
            NO CORPORATE DEBT / INDEX MODE — {symbol} ({bs.quoteType}) has no reported corporate debt barrier. Yield curve and credit spread analytics remain live.
          </span>
          <button
            type="button"
            onClick={enableSandboxWithSample}
            className="h-5 px-2 border border-[var(--warn)] bg-[var(--bg-panel)] text-[var(--warn)] font-mono text-[10px] font-semibold cursor-pointer hover:bg-[var(--warn)] hover:text-[var(--text-on-accent)]"
          >
            Enable Merton Sandbox
          </button>
        </div>
      )}

      {loading && !summary && <TerminalSkeleton label="Fetching Treasury curve, credit ETFs & balance sheet snapshot" />}

      {error && !loading && (
        <div className="p-6 bg-[var(--bg-panel)] font-mono text-[11px] text-[var(--neg)] text-center">
          {error}
        </div>
      )}

      {summary && merton && (
        <>
          <KpiStrip>
            <KpiCell
              label="10Y-3M Slope"
              value={summary.latestSlope10y3mBps !== null ? `${summary.latestSlope10y3mBps >= 0 ? '+' : ''}${summary.latestSlope10y3mBps.toFixed(0)}bp` : '—'}
              sub={summary.latestSlope10y3mBps !== null && summary.latestSlope10y3mBps < 0 ? 'INVERTED' : 'Normal'}
              tone={summary.latestSlope10y3mBps !== null && summary.latestSlope10y3mBps < 0 ? 'neg' : 'pos'}
            />
            <KpiCell
              label="1Y Risk-Free Rate"
              value={`${(summary.riskFree1y * 100).toFixed(2)}%`}
              sub={summary.nsToday ? `NS RMSE ${summary.nsToday.rmseBps.toFixed(1)}bp` : 'Raw ^IRX'}
            />
            <KpiCell
              label="Credit Stress Z"
              value={summary.latestCreditStressZ !== null ? `${summary.latestCreditStressZ >= 0 ? '+' : ''}${summary.latestCreditStressZ.toFixed(2)}σ` : '—'}
              sub="252d HYG/LQD + IEF"
              tone={summary.latestCreditStressZ !== null && summary.latestCreditStressZ >= 1.5 ? 'neg' : 'default'}
            />
            <KpiCell
              label="Merton DD (Phys)"
              value={merton.solvencyTier === 'DEBT-FREE' ? '∞' : `${merton.ddPhysical.toFixed(2)}σ`}
              sub={merton.solvencyTier}
              tone={merton.solvencyTier === 'DISTRESSED' ? 'neg' : merton.solvencyTier === 'CROSSOVER' ? 'warn' : 'pos'}
            />
            <KpiCell
              label={`Implied ${creditConfig.horizonYears}Y PD`}
              value={merton.solvencyTier === 'DEBT-FREE' ? '0.00%' : `${(merton.pdPhysical * 100).toFixed(2)}%`}
              sub={`RN ${(merton.pdRiskNeutral * 100).toFixed(2)}%`}
              tone={merton.pdPhysical > 0.05 ? 'neg' : 'default'}
            />
            <KpiCell
              label="Implied Credit Spread"
              value={merton.solvencyTier === 'DEBT-FREE' ? '0 bp' : `${merton.impliedSpreadBps.toFixed(0)} bp`}
              sub={bs?.barrierEstimated ? 'Est. KMV barrier' : `Horizon ${creditConfig.horizonYears}Y`}
              tone={merton.impliedSpreadBps >= 300 ? 'neg' : merton.impliedSpreadBps >= 150 ? 'warn' : 'accent'}
            />
          </KpiStrip>

          {/* Row 1: Nelson-Siegel Curve + Slope & Inversion */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title="Nelson-Siegel Spot & Instantaneous Forward Curve"
              subtitle={summary.nsToday ? `β0=${(summary.nsToday.beta0 * 100).toFixed(2)}% β1=${(summary.nsToday.beta1 * 100).toFixed(2)}% β2=${(summary.nsToday.beta2 * 100).toFixed(2)}%` : 'Insufficient tenors'}
            >
              <SyncedChart option={curveOption} height={300} syncGroup={false} theme={theme} />
            </TerminalPanel>

            <TerminalPanel
              title={`10Y-3M Slope & Inversion vs ${symbol}`}
              subtitle="Red bands mark curve inversion (< 0 bps)"
            >
              <SyncedChart option={slopeOption} height={300} syncGroup={MASTER_SYNC_GROUP} theme={theme} />
            </TerminalPanel>
          </div>

          {/* Row 2: Credit Spread Monitor + Rolling Merton History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title="Credit Spread Stress Monitor"
              right={
                <SegmentedControl<'ratios' | 'zscore'>
                  value={spreadMode}
                  onChange={setSpreadMode}
                  options={[
                    { value: 'ratios', label: 'Ratios' },
                    { value: 'zscore', label: 'Stress Z' },
                  ]}
                />
              }
            >
              <SyncedChart option={spreadOption} height={270} syncGroup={MASTER_SYNC_GROUP} theme={theme} />
            </TerminalPanel>

            <TerminalPanel
              title={`Rolling Merton ${mertonTab === 'dd' ? 'Distance-to-Default' : 'Implied Spread'}`}
              right={
                <SegmentedControl<'dd' | 'spread'>
                  value={mertonTab}
                  onChange={setMertonTab}
                  options={[
                    { value: 'dd', label: 'DD (σ)' },
                    { value: 'spread', label: 'Spread' },
                  ]}
                />
              }
            >
              {summary.series.some((p) => p.rollingDd !== null) ? (
                <SyncedChart option={mertonSeriesOption} height={270} syncGroup={MASTER_SYNC_GROUP} theme={theme} />
              ) : (
                <div className="h-[270px] flex items-center justify-center font-mono text-[11px] text-[var(--text-muted)]">
                  No historical debt barrier active. Enable Merton Sandbox to model structural solvency.
                </div>
              )}
            </TerminalPanel>
          </div>

          {/* Row 3: Merton Structural Ledger + Stress Test Sliders */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title={`Merton (1974) Structural Solvency Ledger (${symbol})`}
              right={<StatusPill tone={tierTone(merton.solvencyTier)}>{merton.solvencyTier}</StatusPill>}
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">Asset Value (V_A)</div>
                  <div className="text-[var(--text-primary)] font-semibold tabular-nums">{fmtBillions(merton.assetValue)}</div>
                </div>
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">Asset Vol (σ_A)</div>
                  <div className="text-[var(--text-primary)] font-semibold tabular-nums">{(merton.assetVol * 100).toFixed(2)}%</div>
                </div>
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">Leverage (PV(D)/V)</div>
                  <div className="text-[var(--text-primary)] font-semibold tabular-nums">{(merton.leverage * 100).toFixed(1)}%</div>
                </div>
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">Equity (E)</div>
                  <div className="text-[var(--text-primary)] tabular-nums">{fmtBillions(creditConfig.sandboxEnabled ? (creditConfig.overrideEquity ?? bs?.marketCap ?? null) : (bs?.marketCap ?? null))}</div>
                </div>
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">KMV Barrier (D)</div>
                  <div className="text-[var(--text-primary)] tabular-nums">{fmtBillions(creditConfig.sandboxEnabled ? (creditConfig.overrideDebt ?? bs?.kmvDefaultBarrier ?? null) : (bs?.kmvDefaultBarrier ?? null))}</div>
                </div>
                <div className="p-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)]">EBITDA / Interest</div>
                  <div className="text-[var(--text-primary)] tabular-nums">{bs?.interestCoverage !== null && bs?.interestCoverage !== undefined ? `${bs.interestCoverage.toFixed(1)}x` : '—'}</div>
                </div>
              </div>
            </TerminalPanel>

            <TerminalPanel
              title="Merton Stress Shocks & Sandbox Override"
              right={
                <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={creditConfig.sandboxEnabled}
                    onChange={(e) => {
                      if (e.target.checked) enableSandboxWithSample();
                      else updateCreditConfig({ sandboxEnabled: false });
                    }}
                    className="accent-[var(--accent-primary)]"
                  />
                  Sandbox
                </label>
              }
            >
              <div className="flex flex-col gap-2.5 font-mono text-[10px]">
                <label className="flex items-center justify-between gap-3">
                  <span className="text-[var(--text-secondary)] w-28">Equity Shock</span>
                  <input
                    type="range"
                    min={-60}
                    max={40}
                    step={2}
                    value={creditConfig.equityShockPct}
                    onChange={(e) => updateCreditConfig({ equityShockPct: Number(e.target.value) })}
                    className="flex-1 accent-[var(--accent-primary)]"
                  />
                  <span className={`w-12 text-right tabular-nums ${creditConfig.equityShockPct < 0 ? 'text-[var(--neg)]' : creditConfig.equityShockPct > 0 ? 'text-[var(--pos)]' : 'text-[var(--text-primary)]'}`}>
                    {creditConfig.equityShockPct >= 0 ? '+' : ''}{creditConfig.equityShockPct}%
                  </span>
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-[var(--text-secondary)] w-28">Vol Shock (pts)</span>
                  <input
                    type="range"
                    min={-15}
                    max={50}
                    step={1}
                    value={creditConfig.volShockPts}
                    onChange={(e) => updateCreditConfig({ volShockPts: Number(e.target.value) })}
                    className="flex-1 accent-[var(--accent-primary)]"
                  />
                  <span className="w-12 text-right tabular-nums text-[var(--text-primary)]">
                    {creditConfig.volShockPts >= 0 ? '+' : ''}{creditConfig.volShockPts}v
                  </span>
                </label>

                <label className="flex items-center justify-between gap-3">
                  <span className="text-[var(--text-secondary)] w-28">Debt Barrier</span>
                  <input
                    type="range"
                    min={-30}
                    max={100}
                    step={5}
                    value={creditConfig.debtShockPct}
                    onChange={(e) => updateCreditConfig({ debtShockPct: Number(e.target.value) })}
                    className="flex-1 accent-[var(--accent-primary)]"
                  />
                  <span className="w-12 text-right tabular-nums text-[var(--text-primary)]">
                    {creditConfig.debtShockPct >= 0 ? '+' : ''}{creditConfig.debtShockPct}%
                  </span>
                </label>

                {creditConfig.sandboxEnabled && (
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    <label className="flex flex-col gap-0.5 text-[9px] text-[var(--text-muted)]">
                      Equity ($B)
                      <input
                        type="number"
                        step={5}
                        min={1}
                        value={Math.round(((creditConfig.overrideEquity ?? 250e9) / 1e9) * 10) / 10}
                        onChange={(e) => updateCreditConfig({ overrideEquity: Math.max(1, Number(e.target.value) || 1) * 1e9 })}
                        className="h-6 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5 text-[9px] text-[var(--text-muted)]">
                      Debt D ($B)
                      <input
                        type="number"
                        step={5}
                        min={0}
                        value={Math.round(((creditConfig.overrideDebt ?? 65e9) / 1e9) * 10) / 10}
                        onChange={(e) => updateCreditConfig({ overrideDebt: Math.max(0, Number(e.target.value) || 0) * 1e9 })}
                        className="h-6 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5 text-[9px] text-[var(--text-muted)]">
                      Eq Vol (%)
                      <input
                        type="number"
                        step={1}
                        min={5}
                        max={200}
                        value={Math.round((creditConfig.overrideVol ?? summary.equityVol63d) * 100)}
                        onChange={(e) => updateCreditConfig({ overrideVol: Math.max(5, Math.min(200, Number(e.target.value) || 25)) / 100 })}
                        className="h-6 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] tabular-nums"
                      />
                    </label>
                  </div>
                )}
              </div>
            </TerminalPanel>
          </div>

          {/* Row 4: Tenor Schedule & Rate/Credit Sensitivity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel title="Nelson-Siegel Tenor Schedule" noPadding>
              <DataTable
                columns={tenorCols}
                rows={summary.tenorSchedule}
                rowKey={(r) => r.tenorLabel}
              />
            </TerminalPanel>

            <TerminalPanel title={`Equity Rate Duration & Credit Beta (${symbol})`} noPadding>
              <DataTable
                columns={sensCols}
                rows={sensRows}
                rowKey={(r) => r.windowLabel}
                emptyMessage="Insufficient overlapping observations for factor regression."
              />
            </TerminalPanel>
          </div>
        </>
      )}

      <EquationDrawer equations={equations} />
    </div>
  );
};
