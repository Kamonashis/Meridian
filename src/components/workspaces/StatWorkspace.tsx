import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import {
  adfTest,
  buildReturnHistogram,
  computeCorrelogram,
  computeLogReturns,
  computeMoments,
  computeNormalQQ,
  rollingMoments,
} from '../../lib/quant/stats';
import { decomposeTimeSeries } from '../../lib/quant/decomposition';
import { formatRegimeLabel } from '../../lib/quant/regimes';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { fmtNum, fmtPct, getChartPalette } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { getConditionedReturns } from '../../stores/quant-store';

interface StatWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const StatWorkspace: React.FC<StatWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [corrMode, setCorrMode] = useState<'raw' | 'squared' | 'abs'>('raw');
  const [rollWindow, setRollWindow] = useState(63);
  const [decompMode, setDecompMode] = useState<'additive' | 'multiplicative'>('multiplicative');
  const [decompPeriod, setDecompPeriod] = useState(21);

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const seriesBasis = useQuantStore((s) => s.seriesBasis);

  const p = getChartPalette(theme);
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const yLeft = useMemo(() => getRightYAxisDefaults(theme, 'left'), [theme]);
  const bars = history.bars;

  const data = useMemo(() => {
    const closes = bars.map((b) =>
      priceMode === 'nominal' ? b.close : priceMode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
    );
    const dates = bars.map((b) => b.time);
    const logPrices = closes.map((c) => Math.log(Math.max(c, 1e-6)));
    const conditioned = quantContext
      ? getConditionedReturns(quantContext, seriesBasis, regimeFilter)
      : { values: computeLogReturns(closes), dates: dates.slice(1), indices: [], usingFallbackBasis: false, totalBeforeRegime: closes.length - 1 };
    const rets = conditioned.values;
    const retDates = conditioned.dates;
    const mom = computeMoments(rets);
    const adfPrice = adfTest(logPrices);
    const adfRet = adfTest(rets);
    const hist = buildReturnHistogram(rets, Math.max(12, Math.min(38, Math.floor(rets.length / 6) || 12)));
    const qq = computeNormalQQ(rets);

    const corrSeries =
      corrMode === 'raw'
        ? rets
        : corrMode === 'squared'
          ? rets.map((r) => (Number.isFinite(r) ? r * r : NaN))
          : rets.map((r) => (Number.isFinite(r) ? Math.abs(r) : NaN));
    const corr = computeCorrelogram(corrSeries, Math.max(5, Math.min(15, Math.floor(rets.length / 3) || 5)));
    const roll = rollingMoments(rets, Math.min(rollWindow, Math.max(10, Math.floor(rets.length / 2) || 10)));
    const decomp = decomposeTimeSeries(closes, decompPeriod, decompMode);

    const basisLabel = seriesBasis === 'RESIDUAL' && !conditioned.usingFallbackBasis
      ? `RESIDUAL vs ${quantContext?.benchmarkSymbol ?? '^GSPC'}`
      : 'RAW';
    const regimeLabel = formatRegimeLabel(regimeFilter);

    return {
      dates,
      retDates,
      mom,
      adfPrice,
      adfRet,
      hist,
      qq,
      corr,
      roll,
      decomp,
      nObs: rets.length,
      basisLabel,
      regimeLabel,
    };
  }, [bars, priceMode, corrMode, rollWindow, decompMode, decompPeriod, quantContext, seriesBasis, regimeFilter]);

  const histOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 10, right: 54, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(3) : '—')),
    },
    grid: { left: 12, right: 54, top: 26, bottom: 24 },
    xAxis: {
      type: 'category',
      data: data.hist.bins.map((b) => `${(b * 100).toFixed(2)}%`),
      ...xDefaults,
    },
    yAxis: { type: 'value', ...yRight, splitNumber: 4 },
    series: [
      {
        name: 'Empirical Density',
        type: 'bar',
        data: data.hist.densities.map((d) => Number(d.toFixed(3))),
        barWidth: '92%',
        itemStyle: { color: theme === 'dark' ? 'rgba(34, 184, 207, 0.36)' : 'rgba(14, 116, 144, 0.30)' },
      },
      {
        name: 'Normal PDF',
        type: 'line',
        data: data.hist.normalCurve.map((d) => Number(d.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: t.accentPrimary, width: 1.5, type: 'dashed' },
      },
      {
        name: `Student-t (ν=${data.hist.studentTFit.nu.toFixed(1)})`,
        type: 'line',
        data: data.hist.studentTCurve.map((d) => Number(d.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: t.neg, width: 1.6 },
      },
    ],
  }), [data.hist, t, xDefaults, yRight, theme]);

  const qqOption = useMemo<EChartsCoreOption>(() => {
    const linePts = data.qq.points.length > 0
      ? [
          [data.qq.points[0].theoretical, data.qq.intercept + data.qq.slope * data.qq.points[0].theoretical],
          [data.qq.points.at(-1)!.theoretical, data.qq.intercept + data.qq.slope * data.qq.points.at(-1)!.theoretical],
        ]
      : [];
    return {
      animation: false,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (val) => {
          if (Array.isArray(val) && val.length >= 2) {
            return `Z ${Number(val[0]).toFixed(2)} · r ${(Number(val[1]) * 100).toFixed(2)}%`;
          }
          return '—';
        }),
      },
      grid: { left: 12, right: 56, top: 18, bottom: 28 },
      xAxis: { type: 'value', name: 'Normal Z', nameLocation: 'middle', nameGap: 18, nameTextStyle: { color: t.textMuted, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, ...xDefaults },
      yAxis: {
        type: 'value',
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` },
      },
      series: [
        {
          name: 'Q-Q',
          type: 'scatter',
          symbolSize: 4,
          data: data.qq.points.map((pt) => [pt.theoretical, pt.empirical]),
          itemStyle: { color: t.series[3], opacity: 0.72 },
        },
        {
          name: 'Normal Line',
          type: 'line',
          data: linePts,
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.3, type: 'dashed' },
        },
      ],
    };
  }, [data.qq, t, xDefaults, yRight, theme]);

  const makeStemOption = (values: number[], title: string, color: string): EChartsCoreOption => {
    const maxAbs = Math.max(
      data.corr.band * 1.6,
      ...values.map((v) => (Number.isFinite(v) ? Math.abs(v) : 0)),
      0.12,
    );
    const bound = Math.min(1, Math.ceil((maxAbs * 1.25) * 20) / 20);
    return {
      animation: false,
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(4) : '—')),
      },
      grid: { left: 12, right: 52, top: 20, bottom: 24 },
      xAxis: { type: 'category', data: data.corr.lags.map(String), ...xDefaults },
      yAxis: {
        type: 'value',
        min: -bound,
        max: bound,
        ...yRight,
        splitNumber: 4,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => v.toFixed(2) },
      },
      series: [
        {
          name: title,
          type: 'bar',
          barMaxWidth: 10,
          barWidth: '35%',
          data: values.map((v) => ({
            value: Number(v.toFixed(4)),
            itemStyle: { color: Math.abs(v) > data.corr.band ? t.neg : color },
          })),
          markLine: {
            silent: true,
            symbol: 'none',
            label: {
              position: 'insideEndTop',
              fontSize: 9,
              fontFamily: TERMINAL_MONO_STACK,
              color: t.accentPrimary,
              formatter: (p: { value?: number }) => (typeof p.value === 'number' && p.value !== 0 ? `${p.value > 0 ? '+' : ''}${p.value.toFixed(2)}` : ''),
            },
            lineStyle: { color: t.accentPrimary, type: 'dashed', width: 1 },
            data: [{ yAxis: data.corr.band }, { yAxis: -data.corr.band }, { yAxis: 0, lineStyle: { color: t.borderStrong, type: 'solid' }, label: { show: false } }],
          },
        },
      ],
    };
  };

  const acfOption = useMemo(() => makeStemOption(data.corr.acf, 'ACF', p.cyan), [data.corr, p.cyan, t, xDefaults, yRight, theme]);
  const pacfOption = useMemo(() => makeStemOption(data.corr.pacf, 'PACF', p.indigo), [data.corr, p.indigo, t, xDefaults, yRight, theme]);

  const rollOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 10, right: 54, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(3) : '—')),
    },
    grid: { left: 46, right: 48, top: 44, bottom: 24 },
    xAxis: { type: 'category', data: data.retDates, ...xDefaults },
    yAxis: [
      { type: 'value', name: 'Skew', nameGap: 8, nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yLeft, splitNumber: 3 },
      { type: 'value', name: 'Ex. Kurt', nameGap: 8, nameTextStyle: { color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      { name: `Skew (${rollWindow}d)`, type: 'line', yAxisIndex: 0, data: data.roll.skew, showSymbol: false, lineStyle: { color: t.series[3], width: 1.35 } },
      { name: `Ex. Kurtosis (${rollWindow}d)`, type: 'line', yAxisIndex: 1, data: data.roll.excessKurtosis, showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.35 } },
    ],
  }), [data.retDates, data.roll, rollWindow, t, xDefaults, yLeft, yRight, theme]);

  const decompOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(3) : '—')),
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: [
      { left: 12, right: 56, top: '5%', height: '19%' },
      { left: 12, right: 56, top: '29%', height: '16%' },
      { left: 12, right: 56, top: '50%', height: '16%' },
      { left: 12, right: 56, top: '71%', height: '16%' },
    ],
    xAxis: [
      { type: 'category', data: data.dates, gridIndex: 0, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      { type: 'category', data: data.dates, gridIndex: 1, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      { type: 'category', data: data.dates, gridIndex: 2, axisLabel: { show: false }, axisLine: { show: false }, axisTick: { show: false } },
      { type: 'category', data: data.dates, gridIndex: 3, ...xDefaults },
    ],
    yAxis: [
      { type: 'value', scale: true, gridIndex: 0, name: 'Trend', nameGap: 6, nameTextStyle: { color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitNumber: 2 },
      { type: 'value', scale: true, gridIndex: 1, name: 'Cyclical', nameGap: 6, nameTextStyle: { color: t.series[4], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitNumber: 2 },
      { type: 'value', scale: true, gridIndex: 2, name: 'Seasonal', nameGap: 6, nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitNumber: 2 },
      { type: 'value', scale: true, gridIndex: 3, name: 'Resid', nameGap: 6, nameTextStyle: { color: t.neg, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitNumber: 2 },
    ],
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1, 2, 3], start: 0, end: 100 }],
    series: [
      { name: 'Observed', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: data.decomp.observed, showSymbol: false, lineStyle: { color: t.textMuted, width: 1, opacity: 0.65 } },
      { name: 'Trend', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: data.decomp.trend, showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.5 } },
      {
        name: 'Cyclical',
        type: 'line',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: data.decomp.cyclical,
        showSymbol: false,
        lineStyle: { color: t.series[4], width: 1.35 },
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: t.borderStrong, type: 'dashed', width: 1 },
          data: [{ yAxis: decompMode === 'additive' ? 0 : 1 }],
        },
      },
      { name: 'Seasonal', type: 'line', xAxisIndex: 2, yAxisIndex: 2, data: data.decomp.seasonal, showSymbol: false, lineStyle: { color: t.series[3], width: 1.2 } },
      { name: 'Residual', type: 'bar', xAxisIndex: 3, yAxisIndex: 3, data: data.decomp.residual, itemStyle: { color: theme === 'dark' ? 'rgba(240,68,82,0.55)' : 'rgba(201,42,62,0.55)' } },
    ],
  }), [data.dates, data.decomp, decompMode, t, xDefaults, yRight, theme]);

  const equations: EquationItem[] = [
    {
      label: 'Jarque-Bera Normality Test',
      latex: 'JB = \\frac{n}{6}\\left(S^2 + \\frac{K_{\\mathrm{ex}}^2}{4}\\right) \\sim \\chi^2_2',
      value: `${fmtNum(data.mom.jarqueBera, 1)} (p=${data.mom.jbPValue < 0.001 ? '<0.001' : fmtNum(data.mom.jbPValue, 3)})`,
    },
    {
      label: 'Augmented Dickey-Fuller',
      latex: '\\Delta y_t = \\alpha + \\gamma y_{t-1} + \\sum_{i=1}^{p} \\phi_i \\Delta y_{t-i} + \\varepsilon_t',
      value: `Ret t=${fmtNum(data.adfRet.tStatistic, 2)} · Price t=${fmtNum(data.adfPrice.tStatistic, 2)}`,
      note: '5% critical value = −2.86 (drift, no trend; BIC lag selection).',
    },
    {
      label: 'Student-t MLE Density',
      latex: 'f(x;\\mu,\\sigma,\\nu) = \\frac{\\Gamma((\\nu+1)/2)}{\\Gamma(\\nu/2)\\sqrt{\\nu\\pi}\\sigma}\\left(1+\\frac{(x-\\mu)^2}{\\nu\\sigma^2}\\right)^{-\\frac{\\nu+1}{2}}',
      value: `ν = ${fmtNum(data.hist.studentTFit.nu, 2)}`,
    },
    {
      label: 'ACF / Significance Band',
      latex: '\\hat{\\rho}_k = \\frac{\\sum_{t=k+1}^n (r_t-\\bar{r})(r_{t-k}-\\bar{r})}{\\sum_{t=1}^n (r_t-\\bar{r})^2},\\quad \\pm\\frac{1.96}{\\sqrt{n}}',
      value: `Band ±${fmtNum(data.corr.band, 3)}`,
      note: `Ljung-Box Q(10) = ${fmtNum(data.corr.ljungBoxQ, 1)} (p=${fmtNum(data.corr.ljungBoxPValue, 3)})`,
    },
    {
      label: 'Decomposition Strength (T · C · S)',
      latex: 'y_t = T_t + C_t + S_t + R_t,\\quad F_X = \\max\\!\\left(0,\\, 1 - \\frac{\\mathrm{Var}(R_t)}{\\mathrm{Var}(X_t + R_t)}\\right)',
      value: `Trend ${fmtPct(data.decomp.trendStrength, 1)} · Cycl ${fmtPct(data.decomp.cyclicalStrength, 1)} · Seas ${fmtPct(data.decomp.seasonalStrength, 1)}`,
      note: 'HP filter splits Trend-Cycle into long-run Trend and medium-term Cyclical swings (cutoff ≈ 4P).',
    },
    {
      label: 'Sharpe / Sortino Ratio',
      latex: 'SR = \\frac{\\mu_{\\mathrm{ann}} - r_f}{\\sigma_{\\mathrm{ann}}},\\quad SoR = \\frac{\\mu_{\\mathrm{ann}} - r_f}{\\sigma_{\\mathrm{down,ann}}}',
      value: `${fmtNum(data.mom.sharpeRatio, 2)} / ${fmtNum(data.mom.sortinoRatio, 2)}`,
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'Ann. Return', value: fmtPct(data.mom.annualizedReturn, 2, true), tone: data.mom.annualizedReturn >= 0 ? 'positive' : 'negative' },
          { label: 'Ann. Volatility', value: fmtPct(data.mom.annualizedVolatility, 2), tone: 'amber' },
          { label: 'Sharpe / Sortino', value: `${fmtNum(data.mom.sharpeRatio, 2)} / ${fmtNum(data.mom.sortinoRatio, 2)}`, sub: 'rf = 4.0%' },
          { label: 'Skewness', value: fmtNum(data.mom.skewness, 3), tone: data.mom.skewness < -0.5 ? 'negative' : 'default' },
          { label: 'Excess Kurtosis', value: fmtNum(data.mom.excessKurtosis, 2), tone: data.mom.excessKurtosis > 3 ? 'amber' : 'default' },
          { label: 'Jarque-Bera', value: fmtNum(data.mom.jarqueBera, 1), sub: `p = ${data.mom.jbPValue < 0.001 ? '<0.001' : fmtNum(data.mom.jbPValue, 3)}`, tone: data.mom.jbPValue < 0.05 ? 'negative' : 'positive' },
          { label: 'ADF Log Price', value: fmtNum(data.adfPrice.tStatistic, 2), sub: data.adfPrice.stationary5pct ? 'Stationary' : 'Unit root', tone: data.adfPrice.stationary5pct ? 'positive' : 'amber' },
          { label: 'ADF Log Returns', value: fmtNum(data.adfRet.tStatistic, 2), sub: data.adfRet.stationary5pct ? 'Stationary' : 'Non-stat.', tone: data.adfRet.stationary5pct ? 'positive' : 'negative' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        {(regimeFilter !== 'ALL' || seriesBasis === 'RESIDUAL' || data.nObs < 60) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-elevated)] font-mono text-[10px]">
            <span className="text-[var(--text-secondary)]">
              Conditioned sample: <strong className="text-[var(--text-primary)]">{data.basisLabel}</strong> · Regime <strong className="text-[var(--text-primary)]">{data.regimeLabel}</strong> · N = <strong className="num text-[var(--text-primary)]">{data.nObs}</strong>
            </span>
            {data.nObs < 60 && (
              <span className="text-[var(--warn)] font-semibold">
                Low statistical power (n &lt; 60) — interpret tail kurtosis &amp; Student-t ν with caution
              </span>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Log Return Distribution"
            subtitle={`${data.basisLabel} · Regime ${data.regimeLabel} (N=${data.nObs}) vs. Normal & Student-t PDF`}
            className="xl:col-span-7"
            noPad
          >
            <SyncedChart option={histOption} height={300} testId="stat-hist-chart" />
          </Panel>
          <Panel
            title="Normal Q-Q Plot"
            subtitle="Theoretical normal quantiles vs. empirical log returns"
            className="xl:col-span-5"
            noPad
          >
            <SyncedChart option={qqOption} height={300} testId="stat-qq-chart" />
          </Panel>
        </div>

        <Panel
          title="ACF & PACF Correlograms"
          subtitle={`Lags 1–15 · ±1.96/√N = ±${fmtNum(data.corr.band, 3)} · Ljung-Box Q(10) = ${fmtNum(data.corr.ljungBoxQ, 1)}`}
          noPad
          actions={
            <>
              <ToggleChip active={corrMode === 'raw'} onClick={() => setCorrMode('raw')}>Raw r_t</ToggleChip>
              <ToggleChip active={corrMode === 'squared'} onClick={() => setCorrMode('squared')}>Squared r_t²</ToggleChip>
              <ToggleChip active={corrMode === 'abs'} onClick={() => setCorrMode('abs')}>Abs |r_t|</ToggleChip>
            </>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <div className="bg-[var(--bg-panel)] min-w-0">
              <SyncedChart option={acfOption} height={220} testId="stat-acf-chart" />
            </div>
            <div className="bg-[var(--bg-panel)] min-w-0">
              <SyncedChart option={pacfOption} height={220} testId="stat-pacf-chart" />
            </div>
          </div>
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Rolling Skewness & Excess Kurtosis"
            subtitle={`Window: ${rollWindow} bars`}
            className="xl:col-span-5"
            noPad
            actions={
              <div className="flex items-center gap-1">
                {[21, 63, 126].map((w) => (
                  <ToggleChip key={w} active={rollWindow === w} onClick={() => setRollWindow(w)}>{w}d</ToggleChip>
                ))}
              </div>
            }
          >
            <SyncedChart option={rollOption} height={340} syncGroup="master-sync" testId="stat-rolling-chart" />
          </Panel>
          <Panel
            title="Time Series Decomposition"
            subtitle={`Period ${decompPeriod} · ${decompMode === 'additive' ? 'Log-price additive' : 'Raw multiplicative'}`}
            className="xl:col-span-7"
            noPad
            actions={
              <>
                <ToggleChip active={decompMode === 'additive'} onClick={() => setDecompMode('additive')}>Additive</ToggleChip>
                <ToggleChip active={decompMode === 'multiplicative'} onClick={() => setDecompMode('multiplicative')}>Mult.</ToggleChip>
                <select
                  value={decompPeriod}
                  onChange={(e) => setDecompPeriod(Number(e.target.value))}
                  aria-label="Decomposition seasonal period"
                  className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
                >
                  <option value={5}>P=5</option>
                  <option value={21}>P=21</option>
                  <option value={63}>P=63</option>
                </select>
              </>
            }
          >
            <SyncedChart option={decompOption} height={340} syncGroup="master-sync" testId="stat-decomp-chart" />
          </Panel>
        </div>

        <EquationDrawer equations={equations} defaultOpen />
      </div>
    </div>
  );
};
