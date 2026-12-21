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
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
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
  const [decompMode, setDecompMode] = useState<'additive' | 'multiplicative'>('additive');
  const [decompPeriod, setDecompPeriod] = useState(21);

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const seriesBasis = useQuantStore((s) => s.seriesBasis);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);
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
    const corr = computeCorrelogram(corrSeries, Math.max(5, Math.min(30, Math.floor(rets.length / 3) || 5)));
    const roll = rollingMoments(rets, Math.min(rollWindow, Math.max(10, Math.floor(rets.length / 2) || 10)));
    const decomp = decomposeTimeSeries(closes, decompPeriod, decompMode);

    const basisLabel = seriesBasis === 'RESIDUAL' && !conditioned.usingFallbackBasis
      ? `RESIDUAL vs ${quantContext?.benchmarkSymbol ?? '^GSPC'}`
      : 'RAW';
    const regimeLabel = regimeFilter === 'ALL'
      ? 'ALL'
      : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS';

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
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 50, right: 16, top: 28, bottom: 26 },
    xAxis: {
      type: 'category',
      data: data.hist.bins.map((b) => `${(b * 100).toFixed(2)}%`),
      ...axis,
    },
    yAxis: { type: 'value', ...axis, splitNumber: 4 },
    series: [
      {
        name: 'Empirical Density',
        type: 'bar',
        data: data.hist.densities.map((d) => Number(d.toFixed(3))),
        barWidth: '92%',
        itemStyle: { color: theme === 'dark' ? 'rgba(6, 182, 212, 0.45)' : 'rgba(14, 116, 144, 0.4)' },
      },
      {
        name: 'Normal PDF',
        type: 'line',
        data: data.hist.normalCurve.map((d) => Number(d.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: p.amber, width: 1.8, type: 'dashed' },
      },
      {
        name: `Student-t (ν=${data.hist.studentTFit.nu.toFixed(1)})`,
        type: 'line',
        data: data.hist.studentTCurve.map((d) => Number(d.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: p.rose, width: 1.8 },
      },
    ],
  }), [data.hist, p, axis, tooltip, theme]);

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
        ...tooltip,
        trigger: 'item',
        formatter: (params: { data: [number, number] }) =>
          `Theoretical Z: ${params.data[0].toFixed(2)}<br/>Empirical r: ${(params.data[1] * 100).toFixed(2)}%`,
      },
      grid: { left: 54, right: 16, top: 20, bottom: 28 },
      xAxis: { type: 'value', name: 'Normal Z', nameLocation: 'middle', nameGap: 18, nameTextStyle: { color: p.axis, fontSize: 10 }, ...axis },
      yAxis: {
        type: 'value',
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` },
      },
      series: [
        {
          name: 'Q-Q',
          type: 'scatter',
          symbolSize: 4,
          data: data.qq.points.map((pt) => [pt.theoretical, pt.empirical]),
          itemStyle: { color: p.cyan, opacity: 0.75 },
        },
        {
          name: 'Normal Line',
          type: 'line',
          data: linePts,
          showSymbol: false,
          lineStyle: { color: p.amber, width: 1.3, type: 'dashed' },
        },
      ],
    };
  }, [data.qq, p, axis, tooltip]);

  const makeStemOption = (values: number[], title: string, color: string): EChartsCoreOption => ({
    animation: false,
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 48, right: 12, top: 18, bottom: 24 },
    xAxis: { type: 'category', data: data.corr.lags.map(String), ...axis },
    yAxis: { type: 'value', min: -1, max: 1, ...axis, splitNumber: 4 },
    series: [
      {
        name: title,
        type: 'bar',
        barWidth: 4,
        data: values.map((v) => ({
          value: Number(v.toFixed(4)),
          itemStyle: { color: Math.abs(v) > data.corr.band ? p.rose : color },
        })),
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: p.amber, type: 'dashed', width: 1 },
          data: [{ yAxis: data.corr.band }, { yAxis: -data.corr.band }, { yAxis: 0, lineStyle: { color: p.border, type: 'solid' } }],
        },
      },
    ],
  });

  const acfOption = useMemo(() => makeStemOption(data.corr.acf, 'ACF', p.cyan), [data.corr, p, axis, tooltip]);
  const pacfOption = useMemo(() => makeStemOption(data.corr.pacf, 'PACF', p.indigo), [data.corr, p, axis, tooltip]);

  const rollOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 50, right: 48, top: 38, bottom: 24 },
    xAxis: { type: 'category', data: data.retDates, ...axis },
    yAxis: [
      { type: 'value', name: 'Skew', nameTextStyle: { color: p.cyan, fontSize: 9 }, ...axis, splitNumber: 3 },
      { type: 'value', name: 'Ex. Kurt', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      { name: `Skew (${rollWindow}d)`, type: 'line', yAxisIndex: 0, data: data.roll.skew, showSymbol: false, lineStyle: { color: p.cyan, width: 1.4 } },
      { name: `Ex. Kurtosis (${rollWindow}d)`, type: 'line', yAxisIndex: 1, data: data.roll.excessKurtosis, showSymbol: false, lineStyle: { color: p.amber, width: 1.4 } },
    ],
  }), [data.retDates, data.roll, rollWindow, p, axis, tooltip]);

  const decompOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: { ...tooltip, trigger: 'axis' },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: [
      { left: 56, right: 14, top: 18, height: '24%' },
      { left: 56, right: 14, top: '40%', height: '20%' },
      { left: 56, right: 14, top: '69%', height: '20%' },
    ],
    xAxis: [
      { type: 'category', data: data.dates, gridIndex: 0, axisLabel: { show: false }, axisLine: { lineStyle: { color: p.border } } },
      { type: 'category', data: data.dates, gridIndex: 1, axisLabel: { show: false }, axisLine: { lineStyle: { color: p.border } } },
      { type: 'category', data: data.dates, gridIndex: 2, ...axis },
    ],
    yAxis: [
      { type: 'value', scale: true, gridIndex: 0, name: 'Trend', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis, splitNumber: 2 },
      { type: 'value', scale: true, gridIndex: 1, name: 'Seasonal', nameTextStyle: { color: p.cyan, fontSize: 9 }, ...axis, splitNumber: 2 },
      { type: 'value', scale: true, gridIndex: 2, name: 'Resid', nameTextStyle: { color: p.rose, fontSize: 9 }, ...axis, splitNumber: 2 },
    ],
    dataZoom: [{ type: 'inside', xAxisIndex: [0, 1, 2], start: 0, end: 100 }],
    series: [
      { name: 'Observed', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: data.decomp.observed, showSymbol: false, lineStyle: { color: p.slate, width: 1, opacity: 0.7 } },
      { name: 'Trend', type: 'line', xAxisIndex: 0, yAxisIndex: 0, data: data.decomp.trend, showSymbol: false, lineStyle: { color: p.amber, width: 1.6 } },
      { name: 'Seasonal', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: data.decomp.seasonal, showSymbol: false, lineStyle: { color: p.cyan, width: 1.2 } },
      { name: 'Residual', type: 'bar', xAxisIndex: 2, yAxisIndex: 2, data: data.decomp.residual, itemStyle: { color: theme === 'dark' ? 'rgba(244,63,94,0.6)' : 'rgba(190,18,60,0.6)' } },
    ],
  }), [data.dates, data.decomp, p, axis, tooltip, theme]);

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
      label: 'Decomposition Strength',
      latex: 'F_T = \\max\\!\\left(0,\\, 1 - \\frac{\\mathrm{Var}(R_t)}{\\mathrm{Var}(T_t + R_t)}\\right)',
      value: `Trend ${fmtPct(data.decomp.trendStrength, 1)} · Seas ${fmtPct(data.decomp.seasonalStrength, 1)}`,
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

      <div className="p-2 flex flex-col gap-2">
        {(regimeFilter !== 'ALL' || seriesBasis === 'RESIDUAL' || data.nObs < 60) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border t-border t-surface-alt font-mono text-[10px]">
            <span className="t-text-secondary">
              Conditioned sample: <strong className="t-text">{data.basisLabel}</strong> · Regime <strong className="t-text">{data.regimeLabel}</strong> · N = <strong className="num t-text">{data.nObs}</strong>
            </span>
            {data.nObs < 60 && (
              <span className="text-[var(--accent-amber)] font-semibold">
                Low statistical power (n &lt; 60) — interpret tail kurtosis &amp; Student-t ν with caution
              </span>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          <Panel title="Log Return Distribution" subtitle={`${data.basisLabel} · ${data.regimeLabel} (N=${data.nObs}) vs. Normal & Student-t PDF`}>
            <SyncedChart option={histOption} height={245} testId="stat-hist-chart" />
          </Panel>
          <Panel title="Normal Q-Q Plot" subtitle="Theoretical normal quantiles vs. empirical log returns">
            <SyncedChart option={qqOption} height={245} testId="stat-qq-chart" />
          </Panel>
        </div>

        <Panel
          title="ACF & PACF Correlograms"
          subtitle={`Lags 1–30 · ±1.96/√N = ±${fmtNum(data.corr.band, 3)} · Ljung-Box Q(10) = ${fmtNum(data.corr.ljungBoxQ, 1)}`}
          actions={
            <>
              <ToggleChip active={corrMode === 'raw'} onClick={() => setCorrMode('raw')}>Raw r_t</ToggleChip>
              <ToggleChip active={corrMode === 'squared'} onClick={() => setCorrMode('squared')}>Squared r_t²</ToggleChip>
              <ToggleChip active={corrMode === 'abs'} onClick={() => setCorrMode('abs')}>Abs |r_t|</ToggleChip>
            </>
          }
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-0">
            <SyncedChart option={acfOption} height={200} testId="stat-acf-chart" />
            <div className="border-t lg:border-t-0 lg:border-l t-border">
              <SyncedChart option={pacfOption} height={200} testId="stat-pacf-chart" />
            </div>
          </div>
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel
            title="Rolling Skewness & Excess Kurtosis"
            subtitle={`Window: ${rollWindow} bars`}
            actions={
              <div className="flex items-center gap-1">
                {[21, 63, 126].map((w) => (
                  <ToggleChip key={w} active={rollWindow === w} onClick={() => setRollWindow(w)}>{w}d</ToggleChip>
                ))}
              </div>
            }
          >
            <SyncedChart option={rollOption} height={225} syncGroup="master-sync" testId="stat-rolling-chart" />
          </Panel>
          <Panel
            title="Time Series Decomposition"
            subtitle={`Period ${decompPeriod} · ${decompMode === 'additive' ? 'Log-price additive' : 'Raw multiplicative'}`}
            actions={
              <>
                <ToggleChip active={decompMode === 'additive'} onClick={() => setDecompMode('additive')}>Additive</ToggleChip>
                <ToggleChip active={decompMode === 'multiplicative'} onClick={() => setDecompMode('multiplicative')}>Mult.</ToggleChip>
                <select
                  value={decompPeriod}
                  onChange={(e) => setDecompPeriod(Number(e.target.value))}
                  aria-label="Decomposition seasonal period"
                  className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                >
                  <option value={5}>P=5</option>
                  <option value={21}>P=21</option>
                  <option value={63}>P=63</option>
                </select>
              </>
            }
          >
            <SyncedChart option={decompOption} height={225} syncGroup="master-sync" testId="stat-decomp-chart" />
          </Panel>
        </div>

        <Panel title="Econometric Specification">
          <EquationDrawer equations={equations} defaultOpen />
        </Panel>
      </div>
    </div>
  );
};
