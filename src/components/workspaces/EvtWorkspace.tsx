import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { computeLogReturns } from '../../lib/quant/stats';
import {
  computeEVTVaRES,
  computeHillEstimator,
  computeMeanExcessPlot,
  computeRollingVaR,
  computeVaRComparison,
  fitGPD,
} from '../../lib/quant/evt';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { getConditionedReturns } from '../../stores/quant-store';

interface EvtWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const EvtWorkspace: React.FC<EvtWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [confidence, setConfidence] = useState<0.95 | 0.99 | 0.995>(0.99);
  const [thresholdQ, setThresholdQ] = useState(0.95);
  const [tailSide, setTailSide] = useState<'left' | 'right'>('left');

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const seriesBasis = useQuantStore((s) => s.seriesBasis);

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const yLeft = useMemo(() => getRightYAxisDefaults(theme, 'left'), [theme]);
  const bars = history.bars;

  const model = useMemo(() => {
    const closes = bars.map((b) =>
      priceMode === 'nominal' ? b.close : priceMode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
    );
    const conditioned = quantContext
      ? getConditionedReturns(quantContext, seriesBasis, regimeFilter)
      : { values: computeLogReturns(closes), dates: bars.map((b) => b.time).slice(1), indices: [], usingFallbackBasis: false, totalBeforeRegime: closes.length - 1 };

    const dates = conditioned.dates;
    const rets = conditioned.values;
    const losses = rets.filter(Number.isFinite).map((r) => -r);
    const gains = rets.filter(Number.isFinite);

    const varCmp = computeVaRComparison(rets, confidence, thresholdQ);
    const winLen = Math.max(30, Math.min(126, Math.floor(rets.length * 0.6) || 30));
    const rolling = computeRollingVaR(rets, winLen, confidence, thresholdQ);
    const gpd = fitGPD(losses, thresholdQ);
    const evtRes = computeEVTVaRES(gpd, confidence);
    const hill = computeHillEstimator((tailSide === 'left' ? losses : gains).filter((v) => v > 0));
    const meanExcess = computeMeanExcessPlot(losses, 26);

    const basisLabel = seriesBasis === 'RESIDUAL' && !conditioned.usingFallbackBasis
      ? `RESIDUAL vs ${quantContext?.benchmarkSymbol ?? '^GSPC'}`
      : 'RAW';
    const regimeLabel = regimeFilter === 'ALL'
      ? 'ALL'
      : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS';

    return { dates, rets, losses, varCmp, rolling, gpd, evtRes, hill, meanExcess, nObs: rets.length, basisLabel, regimeLabel };
  }, [bars, priceMode, confidence, thresholdQ, tailSide, quantContext, seriesBasis, regimeFilter]);

  const rollingOption = useMemo<EChartsCoreOption>(() => {
    const breachPts = model.rets
      .map((r, i) => (model.rolling.breaches[i] ? [i, r] : null))
      .filter((x): x is [number, number] => x !== null);
    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 10, right: 56, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (val) => {
          if (Array.isArray(val)) return typeof val[1] === 'number' ? fmtPct(val[1], 2) : '—';
          return typeof val === 'number' ? fmtPct(val, 2) : '—';
        }),
      },
      grid: { left: 12, right: 56, top: 28, bottom: 44 },
      xAxis: { type: 'category', data: model.dates, ...xDefaults },
      yAxis: {
        type: 'value',
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        getMinimalDataZoom(theme, 0),
      ],
      series: [
        {
          name: 'Log Return',
          type: 'bar',
          data: model.rets.map((r) => ({
            value: Number.isFinite(r) ? r : 0,
            itemStyle: {
              color: r >= 0
                ? (theme === 'dark' ? 'rgba(18,184,134,0.42)' : 'rgba(11,122,75,0.38)')
                : (theme === 'dark' ? 'rgba(240,68,82,0.42)' : 'rgba(201,42,62,0.38)'),
            },
          })),
        },
        { name: 'Hist VaR', type: 'line', data: model.rolling.histVaR, showSymbol: false, lineStyle: { color: t.textMuted, width: 1.15, type: 'dotted' } },
        { name: 'Normal VaR', type: 'line', data: model.rolling.paramVaR, showSymbol: false, lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' } },
        { name: 'Cornish-Fisher', type: 'line', data: model.rolling.cfVaR, showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.3 } },
        { name: 'EVT-GPD VaR', type: 'line', data: model.rolling.evtVaR, showSymbol: false, lineStyle: { color: t.neg, width: 1.55 } },
        { name: 'EVT ES', type: 'line', data: model.rolling.evtES, showSymbol: false, lineStyle: { color: t.series[4], width: 1.2, type: 'dashed' } },
        {
          name: 'EVT Breach',
          type: 'scatter',
          data: breachPts,
          symbol: 'triangle',
          symbolSize: 7,
          itemStyle: { color: t.neg },
        },
      ],
    };
  }, [model, t, xDefaults, yRight, theme]);

  const hillOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { type: 'scroll', top: 2, left: 10, right: 48, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(3) : '—')),
    },
    grid: { left: 42, right: 44, top: 26, bottom: 24 },
    xAxis: { type: 'category', data: model.hill.ks.map(String), name: 'k', nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...xDefaults },
    yAxis: [
      { type: 'value', name: 'α̂(k)', nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yLeft, splitNumber: 3 },
      { type: 'value', name: 'ξ̂(k)', nameTextStyle: { color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitLine: { show: false }, splitNumber: 3 },
    ],
    series: [
      { name: 'Tail Index α̂(k)', type: 'line', yAxisIndex: 0, data: model.hill.alpha.map((v) => Number(v.toFixed(3))), showSymbol: false, lineStyle: { color: t.series[3], width: 1.5 } },
      { name: 'Inverse ξ̂(k)', type: 'line', yAxisIndex: 1, data: model.hill.xi.map((v) => Number(v.toFixed(3))), showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.3, type: 'dashed' } },
    ],
  }), [model.hill, t, xDefaults, yLeft, yRight, theme]);

  const meanExcessOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(
        theme,
        (_val, _name, entry) => {
          const idx = (entry as { dataIndex?: number }).dataIndex ?? 0;
          const e = model.meanExcess.meanExcesses[idx];
          const c = model.meanExcess.counts[idx];
          return `${(e * 100).toFixed(3)}% (n=${c})`;
        },
        (entries) => {
          const idx = (entries[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const u = model.meanExcess.thresholds[idx] ?? 0;
          return `THRESHOLD u = ${(u * 100).toFixed(2)}%`;
        },
      ),
    },
    grid: { left: 12, right: 56, top: 18, bottom: 24 },
    xAxis: { type: 'category', data: model.meanExcess.thresholds.map((u) => `${(u * 100).toFixed(2)}%`), ...xDefaults },
    yAxis: {
      type: 'value',
      ...yRight,
      axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(2)}%` },
    },
    series: [
      {
        name: 'Mean Excess e(u)',
        type: 'line',
        data: model.meanExcess.meanExcesses,
        symbolSize: 4,
        lineStyle: { color: t.pos, width: 1.5 },
        itemStyle: { color: t.pos },
      },
    ],
  }), [model.meanExcess, t, xDefaults, yRight, theme]);

  const survivalOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { type: 'scroll', top: 2, left: 10, right: 44, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? val.toFixed(4) : '—')),
    },
    grid: { left: 12, right: 44, top: 26, bottom: 24 },
    xAxis: { type: 'category', data: model.gpd.exceedances.map((y) => `${(y * 100).toFixed(2)}%`), ...xDefaults },
    yAxis: { type: 'value', min: 0, max: 1, ...yRight, splitNumber: 4 },
    series: [
      {
        name: 'Empirical Survival',
        type: 'scatter',
        symbolSize: 4,
        data: model.gpd.empiricalSurvival.map((v) => Number(v.toFixed(4))),
        itemStyle: { color: t.series[3] },
      },
      {
        name: 'Fitted GPD',
        type: 'line',
        showSymbol: false,
        data: model.gpd.fittedSurvival.map((v) => Number(v.toFixed(4))),
        lineStyle: { color: t.neg, width: 1.6 },
      },
    ],
  }), [model.gpd, t, xDefaults, yRight, theme]);

  const equations: EquationItem[] = [
    {
      label: 'GPD Exceedance Distribution',
      latex: 'G_{\\xi,\\beta}(y) = 1 - \\left(1 + \\frac{\\xi y}{\\beta}\\right)^{-1/\\xi},\\quad y = L - u > 0',
      value: `ξ=${fmtNum(model.gpd.xi, 3)}, β=${fmtPct(model.gpd.beta, 3)}`,
      note: `${model.gpd.nExceed} exceedances above u=${fmtPct(model.gpd.threshold, 2)} (${(thresholdQ * 100).toFixed(0)}th pct).`,
    },
    {
      label: `EVT VaR (${(confidence * 100).toFixed(1)}%)`,
      latex: '\\mathrm{VaR}_q = u + \\frac{\\beta}{\\xi}\\left[\\left(\\frac{n}{N_u}(1-q)\\right)^{-\\xi} - 1\\right]',
      value: fmtPct(model.evtRes.varValue, 2),
    },
    {
      label: `EVT Expected Shortfall`,
      latex: '\\mathrm{ES}_q = \\frac{\\mathrm{VaR}_q + \\beta - \\xi u}{1 - \\xi}',
      value: fmtPct(model.evtRes.esValue, 2),
    },
    {
      label: 'Hill Tail Index Estimator',
      latex: '\\hat{\\xi}(k) = \\frac{1}{k}\\sum_{i=1}^{k} \\ln\\frac{X_{(i)}}{X_{(k+1)}},\\quad \\hat{\\alpha}(k) = \\frac{1}{\\hat{\\xi}(k)}',
      value: `α̂=${fmtNum(model.hill.stableAlpha, 2)} (k=${model.hill.stableK})`,
    },
    {
      label: 'Cornish-Fisher Expansion',
      latex: 'z_{\\mathrm{CF}} = z + \\frac{z^2-1}{6}S + \\frac{z^3-3z}{24}K_{\\mathrm{ex}} - \\frac{2z^3-5z}{36}S^2',
      value: fmtPct(model.varCmp.cornishFisherVaR, 2),
    },
    {
      label: 'Mean Excess Function',
      latex: 'e(u) = \\mathbb{E}[X - u \\mid X > u] = \\frac{\\beta + \\xi u}{1 - \\xi}',
      note: 'Linearly upward-sloping region indicates heavy-tail GPD threshold stability (ξ > 0).',
    },
  ];

  const cLabel = `${(confidence * 100).toFixed(1)}%`;
  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: `Hist VaR (${cLabel})`, value: fmtPct(model.varCmp.historicalVaR, 2), sub: `ES ${fmtPct(model.varCmp.historicalES, 2)}` },
          { label: `Normal VaR (${cLabel})`, value: fmtPct(model.varCmp.parametricVaR, 2), sub: `ES ${fmtPct(model.varCmp.parametricES, 2)}`, tone: 'cyan' },
          { label: `Cornish-Fisher`, value: fmtPct(model.varCmp.cornishFisherVaR, 2), sub: `ES ${fmtPct(model.varCmp.cornishFisherES, 2)}`, tone: 'amber' },
          { label: `EVT-GPD VaR`, value: fmtPct(model.varCmp.evtVaR, 2), sub: `ES ${fmtPct(model.varCmp.evtES, 2)}`, tone: 'negative' },
          { label: 'GPD Shape ξ', value: fmtNum(model.gpd.xi, 3), sub: model.gpd.xi > 0 ? 'Heavy-tail' : 'Light-tail', tone: model.gpd.xi > 0.15 ? 'negative' : 'positive' },
          { label: 'GPD Scale β', value: fmtPct(model.gpd.beta, 3), sub: `n_u = ${model.gpd.nExceed}` },
          { label: 'Threshold u', value: fmtPct(model.gpd.threshold, 2), sub: `${(thresholdQ * 100).toFixed(0)}th pct` },
          { label: 'Hill α̂', value: fmtNum(model.hill.stableAlpha, 2), sub: `k = ${model.hill.stableK}`, tone: 'cyan' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        {(regimeFilter !== 'ALL' || seriesBasis === 'RESIDUAL' || model.nObs < 60) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-elevated)] font-mono text-[10px]">
            <span className="text-[var(--text-secondary)]">
              Tail fit basis: <strong className="text-[var(--text-primary)]">{model.basisLabel}</strong> · Regime <strong className="text-[var(--text-primary)]">{model.regimeLabel}</strong> · N = <strong className="num text-[var(--text-primary)]">{model.nObs}</strong> · Exceedances = <strong className="num text-[var(--text-primary)]">{model.gpd.nExceed}</strong>
            </span>
            {model.nObs < 60 && (
              <span
                role="status"
                className="rounded-[2px] border border-[var(--warn)] bg-[var(--warn-soft)] px-1.5 py-0.5 text-[var(--warn)] font-semibold"
              >
                LOW POWER (n &lt; 60) — GPD ξ/β estimates unreliable
              </span>
            )}
          </div>
        )}
        <Panel
          title="Rolling VaR & Expected Shortfall"
          subtitle={`${model.basisLabel} · ${model.regimeLabel} (N=${model.nObs}) · Historical, Normal, Cornish-Fisher & EVT-GPD`}
          noPad
          actions={
            <>
              <SegmentedControl<0.95 | 0.99 | 0.995>
                size="xs"
                value={confidence}
                onChange={setConfidence}
                ariaLabel="VaR confidence level"
                options={[
                  { value: 0.95, label: '95%' },
                  { value: 0.99, label: '99%' },
                  { value: 0.995, label: '99.5%' },
                ]}
              />
              <label className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                <span className="uppercase tracking-[0.04em]">q</span>
                <select
                  value={thresholdQ}
                  onChange={(e) => setThresholdQ(Number(e.target.value))}
                  aria-label="POT quantile threshold"
                  className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
                >
                  <option value={0.9}>90%</option>
                  <option value={0.92}>92%</option>
                  <option value={0.95}>95%</option>
                  <option value={0.97}>97%</option>
                </select>
              </label>
            </>
          }
        >
          <SyncedChart option={rollingOption} height={245} syncGroup="master-sync" testId="evt-rolling-chart" />
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Hill Tail Index Plot"
            subtitle={`Stable plateau α̂ = ${fmtNum(model.hill.stableAlpha, 2)}`}
            noPad
            actions={
              <div className="flex items-center gap-1">
                <ToggleChip active={tailSide === 'left'} onClick={() => setTailSide('left')}>Loss</ToggleChip>
                <ToggleChip active={tailSide === 'right'} onClick={() => setTailSide('right')}>Gain</ToggleChip>
              </div>
            }
          >
            <SyncedChart option={hillOption} height={220} testId="evt-hill-chart" />
          </Panel>
          <Panel title="Mean Excess Plot" subtitle="Diagnostic linearity check for POT threshold u" noPad>
            <SyncedChart option={meanExcessOption} height={220} testId="evt-me-chart" />
          </Panel>
          <Panel title="GPD Tail Survival Curve" subtitle="Empirical exceedances vs. fitted PWM-MLE GPD" noPad>
            <SyncedChart option={survivalOption} height={220} testId="evt-survival-chart" />
          </Panel>
        </div>
      </div>
    </div>
  );
};
