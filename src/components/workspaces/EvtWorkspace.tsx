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
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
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

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);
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
      legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—'),
      },
      grid: { left: 56, right: 16, top: 32, bottom: 48 },
      xAxis: { type: 'category', data: model.dates, ...axis },
      yAxis: {
        type: 'value',
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        { type: 'slider', height: 15, bottom: 4, borderColor: p.border },
      ],
      series: [
        {
          name: 'Log Return',
          type: 'bar',
          data: model.rets.map((r) => ({
            value: Number.isFinite(r) ? r : 0,
            itemStyle: { color: r >= 0 ? (theme === 'dark' ? 'rgba(16,185,129,0.45)' : 'rgba(4,120,87,0.45)') : (theme === 'dark' ? 'rgba(244,63,94,0.45)' : 'rgba(190,18,60,0.45)') },
          })),
        },
        { name: 'Hist VaR', type: 'line', data: model.rolling.histVaR, showSymbol: false, lineStyle: { color: p.slate, width: 1.2, type: 'dotted' } },
        { name: 'Normal VaR', type: 'line', data: model.rolling.paramVaR, showSymbol: false, lineStyle: { color: p.cyan, width: 1.2, type: 'dashed' } },
        { name: 'Cornish-Fisher', type: 'line', data: model.rolling.cfVaR, showSymbol: false, lineStyle: { color: p.amber, width: 1.3 } },
        { name: 'EVT-GPD VaR', type: 'line', data: model.rolling.evtVaR, showSymbol: false, lineStyle: { color: p.rose, width: 1.5 } },
        { name: 'EVT ES', type: 'line', data: model.rolling.evtES, showSymbol: false, lineStyle: { color: p.violet, width: 1.2, type: 'dashed' } },
        {
          name: 'EVT Breach',
          type: 'scatter',
          data: breachPts,
          symbol: 'triangle',
          symbolSize: 8,
          itemStyle: { color: p.rose },
        },
      ],
    };
  }, [model, p, axis, tooltip, theme]);

  const hillOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 50, right: 48, top: 28, bottom: 26 },
    xAxis: { type: 'category', data: model.hill.ks.map(String), name: 'k', nameTextStyle: { color: p.axis, fontSize: 9 }, ...axis },
    yAxis: [
      { type: 'value', name: 'α̂(k)', nameTextStyle: { color: p.cyan, fontSize: 9 }, ...axis, splitNumber: 3 },
      { type: 'value', name: 'ξ̂(k)', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis, splitLine: { show: false }, splitNumber: 3 },
    ],
    series: [
      { name: 'Tail Index α̂(k)', type: 'line', yAxisIndex: 0, data: model.hill.alpha.map((v) => Number(v.toFixed(3))), showSymbol: false, lineStyle: { color: p.cyan, width: 1.6 } },
      { name: 'Inverse ξ̂(k)', type: 'line', yAxisIndex: 1, data: model.hill.xi.map((v) => Number(v.toFixed(3))), showSymbol: false, lineStyle: { color: p.amber, width: 1.4, type: 'dashed' } },
    ],
  }), [model.hill, p, axis, tooltip]);

  const meanExcessOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      formatter: (params: { dataIndex: number }[]) => {
        const idx = params[0]?.dataIndex ?? 0;
        const u = model.meanExcess.thresholds[idx];
        const e = model.meanExcess.meanExcesses[idx];
        const c = model.meanExcess.counts[idx];
        return `u: ${(u * 100).toFixed(2)}%<br/>e(u): ${(e * 100).toFixed(3)}%<br/>n &gt; u: ${c}`;
      },
    },
    grid: { left: 54, right: 16, top: 20, bottom: 26 },
    xAxis: { type: 'category', data: model.meanExcess.thresholds.map((u) => `${(u * 100).toFixed(2)}%`), ...axis },
    yAxis: {
      type: 'value',
      ...axis,
      axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(2)}%` },
    },
    series: [
      {
        name: 'Mean Excess e(u)',
        type: 'line',
        data: model.meanExcess.meanExcesses,
        symbolSize: 5,
        lineStyle: { color: p.emerald, width: 1.5 },
        itemStyle: { color: p.emerald },
      },
    ],
  }), [model.meanExcess, p, axis, tooltip]);

  const survivalOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 54, right: 16, top: 28, bottom: 26 },
    xAxis: { type: 'category', data: model.gpd.exceedances.map((y) => `${(y * 100).toFixed(2)}%`), ...axis },
    yAxis: { type: 'value', min: 0, max: 1, ...axis, splitNumber: 4 },
    series: [
      {
        name: 'Empirical Survival',
        type: 'scatter',
        symbolSize: 5,
        data: model.gpd.empiricalSurvival.map((v) => Number(v.toFixed(4))),
        itemStyle: { color: p.cyan },
      },
      {
        name: 'Fitted GPD',
        type: 'line',
        showSymbol: false,
        data: model.gpd.fittedSurvival.map((v) => Number(v.toFixed(4))),
        lineStyle: { color: p.rose, width: 1.7 },
      },
    ],
  }), [model.gpd, p, axis, tooltip]);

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

      <div className="p-2 flex flex-col gap-2">
        {(regimeFilter !== 'ALL' || seriesBasis === 'RESIDUAL' || model.nObs < 60) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border t-border t-surface-alt font-mono text-[10px]">
            <span className="t-text-secondary">
              Tail fit basis: <strong className="t-text">{model.basisLabel}</strong> · Regime <strong className="t-text">{model.regimeLabel}</strong> · N = <strong className="num t-text">{model.nObs}</strong> · Exceedances = <strong className="num t-text">{model.gpd.nExceed}</strong>
            </span>
            {model.nObs < 60 && (
              <span
                role="status"
                className="rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-1.5 py-0.5 text-[var(--accent-amber)] font-semibold"
              >
                LOW POWER (n &lt; 60) — GPD ξ/β estimates unreliable
              </span>
            )}
          </div>
        )}
        <Panel
          title="Rolling VaR & Expected Shortfall"
          subtitle={`${model.basisLabel} · ${model.regimeLabel} (N=${model.nObs}) · Historical, Normal, Cornish-Fisher & EVT-GPD`}
          actions={
            <>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {([0.95, 0.99, 0.995] as const).map((cl) => (
                  <button
                    key={cl}
                    type="button"
                    onClick={() => setConfidence(cl)}
                    className={`px-1.5 py-0.5 text-[10px] rounded-sm cursor-pointer ${
                      confidence === cl ? 'bg-[var(--accent-rose)] text-white font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {(cl * 100).toFixed(cl === 0.995 ? 1 : 0)}%
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-[10px] t-text-muted">
                <span>Threshold q:</span>
                <select
                  value={thresholdQ}
                  onChange={(e) => setThresholdQ(Number(e.target.value))}
                  aria-label="POT quantile threshold"
                  className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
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
          <SyncedChart option={rollingOption} height={240} syncGroup="master-sync" testId="evt-rolling-chart" />
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
          <Panel
            title="Hill Tail Index Plot"
            subtitle={`Stable plateau α̂ = ${fmtNum(model.hill.stableAlpha, 2)}`}
            actions={
              <div className="flex items-center gap-1">
                <ToggleChip active={tailSide === 'left'} onClick={() => setTailSide('left')}>Loss</ToggleChip>
                <ToggleChip active={tailSide === 'right'} onClick={() => setTailSide('right')}>Gain</ToggleChip>
              </div>
            }
          >
            <SyncedChart option={hillOption} height={215} testId="evt-hill-chart" />
          </Panel>
          <Panel title="Mean Excess Plot" subtitle="Diagnostic linearity check for POT threshold u">
            <SyncedChart option={meanExcessOption} height={215} testId="evt-me-chart" />
          </Panel>
          <Panel title="GPD Tail Survival Curve" subtitle="Empirical exceedances vs. fitted PWM-MLE GPD">
            <SyncedChart option={survivalOption} height={215} testId="evt-survival-chart" />
          </Panel>
        </div>
      </div>
    </div>
  );
};
