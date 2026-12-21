import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { computeLogReturns, selectPriceSeries } from '../../lib/quant/stats';
import {
  computeOmegaCurve,
  runDualUnitRootMatrix,
  runVaRBacktest,
  runVolatilityHorserace,
  type VaRModelKey,
} from '../../lib/quant/validation';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
import { useQuantStore } from '../../providers/QuantStoreProvider';

interface ValWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const ValWorkspace: React.FC<ValWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [estWindow, setEstWindow] = useState<126 | 250 | 500>(250);
  const [confidence, setConfidence] = useState<0.95 | 0.99>(0.99);
  const [focusModel, setFocusModel] = useState<VaRModelKey>('EVT-GPD');

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const seriesBasis = useQuantStore((s) => s.seriesBasis);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

  const model = useMemo(() => {
    const bars = history.bars;
    const closes = selectPriceSeries(bars, priceMode);
    const rawRets = computeLogReturns(closes);
    const useResidual = seriesBasis === 'RESIDUAL' && Boolean(quantContext?.hasBenchmark);
    const rets = useResidual && quantContext
      ? rawRets.map((r, i) => {
          const res = quantContext.residualReturns[i];
          return res !== null && Number.isFinite(res) ? res : r;
        })
      : rawRets;

    const dates = bars.map((b) => b.time).slice(1);
    const regimeMask = regimeFilter !== 'ALL' && quantContext
      ? quantContext.returnRegimes.map((s) => s === regimeFilter)
      : undefined;

    const effWindow = Math.min(estWindow, Math.max(40, Math.floor(rets.length * 0.6)));
    const varBacktests = runVaRBacktest(rets, confidence, effWindow, regimeMask);
    const horserace = runVolatilityHorserace(bars, rets);
    const logPrices = closes.map((c) => Math.log(Math.max(c, 1e-6)));
    const condVol = (quantContext?.garchVol ?? []).filter((v): v is number => v !== null && Number.isFinite(v));
    const unitRoot = runDualUnitRootMatrix(logPrices, rets, condVol);

    const omegaFiltered = regimeMask ? rets.filter((_, i) => regimeMask[i]) : rets;
    const omega = computeOmegaCurve(omegaFiltered.length >= 10 ? omegaFiltered : rets);

    const activeBacktest = varBacktests.find((b) => b.model === focusModel) ?? varBacktests[0];
    const filteredCount = regimeMask ? regimeMask.filter(Boolean).length : rets.length;

    return {
      dates,
      rets,
      effWindow,
      varBacktests,
      activeBacktest,
      horserace,
      unitRoot,
      omega,
      filteredCount,
      basisLabel: useResidual ? `RESIDUAL vs ${quantContext?.benchmarkSymbol}` : 'RAW',
    };
  }, [history.bars, priceMode, estWindow, confidence, focusModel, quantContext, regimeFilter, seriesBasis]);

  const timelineOption = useMemo<EChartsCoreOption>(() => {
    const bt = model.activeBacktest;
    const breaches: [number, number][] = [];
    if (bt) {
      model.rets.forEach((r, i) => {
        if (bt.breachFlags[i]) breaches.push([i, r]);
      });
    }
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
          name: 'Daily Return',
          type: 'bar',
          data: model.rets.map((r) => ({
            value: Number.isFinite(r) ? r : 0,
            itemStyle: { color: r >= 0 ? (theme === 'dark' ? 'rgba(16,185,129,0.42)' : 'rgba(4,120,87,0.42)') : (theme === 'dark' ? 'rgba(244,63,94,0.42)' : 'rgba(190,18,60,0.42)') },
          })),
        },
        {
          name: `${focusModel} VaR`,
          type: 'line',
          data: bt?.varSeries ?? [],
          showSymbol: false,
          lineStyle: { color: p.amber, width: 1.6 },
        },
        {
          name: `${focusModel} ES`,
          type: 'line',
          data: bt?.esSeries ?? [],
          showSymbol: false,
          lineStyle: { color: p.cyan, width: 1.2, type: 'dashed' },
        },
        {
          name: 'Breach',
          type: 'scatter',
          data: breaches,
          symbol: 'triangle',
          symbolSize: 8,
          itemStyle: { color: p.rose },
        },
      ],
    };
  }, [model, focusModel, p, axis, tooltip, theme]);

  const omegaOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      formatter: (params: { dataIndex: number }[]) => {
        const idx = params[0]?.dataIndex ?? 0;
        const th = model.omega.thresholdsAnn[idx];
        const ov = model.omega.omegaValues[idx];
        return `Threshold τ: ${(th * 100).toFixed(1)}% ann.<br/>Ω(τ): <b>${ov.toFixed(2)}</b>`;
      },
    },
    grid: { left: 50, right: 16, top: 20, bottom: 26 },
    xAxis: {
      type: 'category',
      data: model.omega.thresholdsAnn.map((t) => `${(t * 100).toFixed(0)}%`),
      ...axis,
    },
    yAxis: { type: 'value', scale: true, ...axis, splitNumber: 4 },
    series: [
      {
        name: 'Omega Ω(τ)',
        type: 'line',
        data: model.omega.omegaValues.map((v) => Number(v.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: p.emerald, width: 1.8 },
        areaStyle: { color: theme === 'dark' ? 'rgba(16,185,129,0.16)' : 'rgba(4,120,87,0.14)' },
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: p.amber, type: 'dashed', width: 1 },
          data: [{ yAxis: 1, label: { formatter: 'Ω = 1', color: p.amber, fontSize: 9, position: 'insideEndTop' } }],
        },
      },
    ],
  }), [model.omega, p, axis, tooltip, theme]);

  const bestVol = [...model.horserace.rows].sort((a, b) => a.qlike - b.qlike)[0];
  const evtRow = model.varBacktests.find((r) => r.model === 'EVT-GPD');
  const zoneColor = (z: 'GREEN' | 'YELLOW' | 'RED') =>
    z === 'GREEN'
      ? 'text-[var(--accent-emerald)] font-semibold'
      : z === 'YELLOW'
        ? 'text-[var(--accent-amber)] font-semibold'
        : 'text-[var(--accent-rose)] font-semibold';

  const equations: EquationItem[] = [
    {
      label: 'Kupiec POF Likelihood Ratio',
      latex: 'LR_{\\mathrm{POF}} = -2\\ln\\frac{(1-p)^{n-x}p^x}{(1-\\hat{p})^{n-x}\\hat{p}^x} \\sim \\chi^2_1',
      value: evtRow ? `LR=${fmtNum(evtRow.lrPOF, 2)} (p=${fmtNum(evtRow.pPOF, 3)})` : '—',
    },
    {
      label: 'Christoffersen Conditional Coverage',
      latex: 'LR_{\\mathrm{CC}} = LR_{\\mathrm{POF}} + LR_{\\mathrm{IND}} \\sim \\chi^2_2',
      value: evtRow ? `LR=${fmtNum(evtRow.lrCC, 2)} (${evtRow.passCC ? 'PASS' : 'FAIL'})` : '—',
    },
    {
      label: 'QLIKE Proper Volatility Scoring Rule',
      latex: '\\mathrm{QLIKE}(h_t, \\hat{h}_t) = \\frac{h_t}{\\hat{h}_t} - \\ln\\frac{h_t}{\\hat{h}_t} - 1',
      value: bestVol ? `Best: ${bestVol.model} (${fmtNum(bestVol.qlike, 3)})` : '—',
    },
    {
      label: 'Omega Ratio Curve',
      latex: '\\Omega(\\tau) = \\frac{\\int_\\tau^\\infty (1 - F(r))\\,dr}{\\int_{-\\infty}^\\tau F(r)\\,dr}',
      note: 'Threshold sweep from −25% to +35% annualized return.',
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'Active Focus', value: focusModel, tone: 'amber', sub: `${(confidence * 100).toFixed(0)}% VaR` },
          { label: 'Est. Window', value: `${model.effWindow}d`, sub: model.basisLabel },
          { label: 'OOS Breaches', value: model.activeBacktest ? `${model.activeBacktest.breaches}/${model.activeBacktest.nObs}` : '—', tone: model.activeBacktest?.passPOF ? 'positive' : 'negative', sub: model.activeBacktest ? `Exp ${fmtNum(model.activeBacktest.expectedBreaches, 1)}` : undefined },
          { label: 'Basel Zone', value: model.activeBacktest?.baselZone ?? '—', tone: model.activeBacktest?.baselZone === 'GREEN' ? 'positive' : model.activeBacktest?.baselZone === 'RED' ? 'negative' : 'amber' },
          { label: 'Acerbi Z₂ (ES)', value: fmtNum(model.activeBacktest?.acerbiZ2 ?? null, 2), sub: 'Target ≈ 0' },
          { label: 'Best Vol Model', value: bestVol?.model ?? '—', tone: 'cyan', sub: bestVol ? `QLIKE ${fmtNum(bestVol.qlike, 3)}` : undefined },
          { label: 'Regime Obs', value: String(model.filteredCount), sub: regimeFilter === 'ALL' ? 'Full sample' : `State ${regimeFilter}` },
          { label: 'CC Test', value: model.activeBacktest?.passCC ? 'PASS' : 'FAIL', tone: model.activeBacktest?.passCC ? 'positive' : 'negative' },
        ]}
      />

      <div className="p-2 flex flex-col gap-2">
        <Panel
          title="Out-of-Sample Rolling VaR Backtest Scorecard"
          subtitle={`Basis: ${model.basisLabel} · Regime: ${regimeFilter === 'ALL' ? 'ALL' : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS'} · Click any model row to focus breach timeline`}
          actions={
            <>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {([126, 250, 500] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setEstWindow(w)}
                    className={`num px-1.5 py-0.5 text-[10px] rounded-sm cursor-pointer ${
                      estWindow === w ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {w}d
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {([0.95, 0.99] as const).map((cl) => (
                  <button
                    key={cl}
                    type="button"
                    onClick={() => setConfidence(cl)}
                    className={`num px-1.5 py-0.5 text-[10px] rounded-sm cursor-pointer ${
                      confidence === cl ? 'bg-[var(--accent-rose)] text-white font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {(cl * 100).toFixed(0)}%
                  </button>
                ))}
              </div>
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono">
              <thead>
                <tr className="border-b t-border t-surface-alt t-text-muted">
                  <th className="px-2 py-1.5">Model</th>
                  <th className="px-2 py-1.5 text-right">Hits / n</th>
                  <th className="px-2 py-1.5 text-right">Rate</th>
                  <th className="px-2 py-1.5 text-right">LR_POF (p)</th>
                  <th className="px-2 py-1.5 text-right">LR_IND (p)</th>
                  <th className="px-2 py-1.5 text-right">LR_CC (p)</th>
                  <th className="px-2 py-1.5 text-center">Zone</th>
                  <th className="px-2 py-1.5 text-right">Loss/ES</th>
                  <th className="px-2 py-1.5 text-right">Acerbi Z₂</th>
                  <th className="px-2 py-1.5 text-center">CC</th>
                </tr>
              </thead>
              <tbody>
                {model.varBacktests.map((r) => {
                  const active = r.model === focusModel;
                  return (
                    <tr
                      key={r.model}
                      onClick={() => setFocusModel(r.model)}
                      className={`border-b t-border last:border-b-0 cursor-pointer ${active ? 'bg-[var(--accent-amber-soft)]' : 'hover:bg-[var(--bg-hover)]'}`}
                    >
                      <td className={`px-2 py-1.5 font-semibold whitespace-nowrap ${active ? 'text-[var(--accent-amber)]' : 't-text'}`}>{r.model}</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary whitespace-nowrap">{r.breaches}/{r.nObs}</td>
                      <td className="num px-2 py-1.5 text-right t-text whitespace-nowrap">{fmtPct(r.breachRate, 2)}</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary whitespace-nowrap">{fmtNum(r.lrPOF, 2)} ({fmtNum(r.pPOF, 2)})</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary whitespace-nowrap">{fmtNum(r.lrIND, 2)} ({fmtNum(r.pIND, 2)})</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary whitespace-nowrap">{fmtNum(r.lrCC, 2)} ({fmtNum(r.pCC, 2)})</td>
                      <td className={`px-2 py-1.5 text-center whitespace-nowrap ${zoneColor(r.baselZone)}`}>{r.baselZone}</td>
                      <td className="num px-2 py-1.5 text-right t-text">{fmtNum(r.lossToESRatio, 2)}</td>
                      <td className={`num px-2 py-1.5 text-right ${Math.abs(r.acerbiZ2) > 1.96 ? 'text-[var(--accent-rose)] font-semibold' : 't-text-secondary'}`}>{fmtNum(r.acerbiZ2, 2)}</td>
                      <td className={`px-2 py-1.5 text-center font-semibold ${r.passCC ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {r.passCC ? 'PASS' : 'FAIL'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <EquationDrawer equations={equations} />
        </Panel>

        <Panel
          title={`VaR Breach Timeline — ${focusModel}`}
          subtitle="Synchronized to master time axis · rose triangles mark realized tail breaches"
          actions={
            <div className="flex flex-wrap items-center gap-1">
              {model.varBacktests.map((r) => (
                <ToggleChip key={r.model} active={focusModel === r.model} onClick={() => setFocusModel(r.model)}>
                  {r.model}
                </ToggleChip>
              ))}
            </div>
          }
        >
          <SyncedChart option={timelineOption} height={240} syncGroup="master-sync" testId="val-timeline-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel title="Volatility Forecast Horserace (OOS)" subtitle="QLIKE, MSE & Mincer-Zarnowitz calibration">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1.5">Model</th>
                    <th className="px-2 py-1.5 text-right">QLIKE ↓</th>
                    <th className="px-2 py-1.5 text-right">MSE (×10⁶) ↓</th>
                    <th className="px-2 py-1.5 text-right">MZ a</th>
                    <th className="px-2 py-1.5 text-right">MZ b</th>
                    <th className="px-2 py-1.5 text-right">MZ R²</th>
                  </tr>
                </thead>
                <tbody>
                  {model.horserace.rows.map((r) => (
                    <tr key={r.model} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="px-2 py-1.5 font-semibold t-text">{r.model}</td>
                      <td className={`num px-2 py-1.5 text-right ${bestVol?.model === r.model ? 'text-[var(--accent-emerald)] font-bold' : 't-text'}`}>{fmtNum(r.qlike, 4)}</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary">{fmtNum(r.mse * 1e6, 2)}</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary">{r.mzIntercept.toExponential(1)}</td>
                      <td className="num px-2 py-1.5 text-right t-text-secondary">{fmtNum(r.mzSlope, 2)}</td>
                      <td className="num px-2 py-1.5 text-right text-[var(--accent-cyan)]">{fmtNum(r.mzRSquared, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t t-border mt-2 pt-2">
              <div className="px-2 pb-1 text-[10px] font-mono t-text-muted uppercase">Diebold-Mariano HAC Pairwise Tests (QLIKE Loss Differential)</div>
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1">Pair</th>
                    <th className="px-2 py-1 text-right">DM Stat</th>
                    <th className="px-2 py-1 text-right">p-Value</th>
                    <th className="px-2 py-1 text-right">Lower Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {model.horserace.dmTests.map((dm) => (
                    <tr key={`${dm.modelA}-${dm.modelB}`} className="border-b t-border last:border-b-0">
                      <td className="px-2 py-1 t-text-secondary">{dm.modelA} vs {dm.modelB}</td>
                      <td className="num px-2 py-1 text-right t-text">{fmtNum(dm.dmStat, 2)}</td>
                      <td className={`num px-2 py-1 text-right ${dm.pValue < 0.05 ? 'text-[var(--accent-amber)] font-semibold' : 't-text-muted'}`}>
                        {dm.pValue < 0.001 ? '<0.001' : fmtNum(dm.pValue, 3)}
                      </td>
                      <td className="px-2 py-1 text-right font-semibold text-[var(--accent-emerald)]">{dm.betterModel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Dual Unit-Root Matrix (ADF + KPSS)" subtitle="Joint stationarity verdict across log price, returns & GARCH vol">
            <div className="overflow-x-auto mb-2">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1.5">Series</th>
                    <th className="px-2 py-1.5 text-right">ADF t</th>
                    <th className="px-2 py-1.5 text-right">KPSS (L)</th>
                    <th className="px-2 py-1.5 text-right">KPSS (T)</th>
                    <th className="px-2 py-1.5 text-right">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {model.unitRoot.map((u) => (
                    <tr key={u.seriesName} className="border-b t-border last:border-b-0">
                      <td className="px-2 py-1.5 font-semibold t-text whitespace-nowrap">{u.seriesName}</td>
                      <td className={`num px-2 py-1.5 text-right ${u.adfStationary ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-amber)]'}`}>
                        {fmtNum(u.adfStat, 2)}
                      </td>
                      <td className={`num px-2 py-1.5 text-right ${u.kpssLevelStationary ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtNum(u.kpssLevelStat, 2)}
                      </td>
                      <td className={`num px-2 py-1.5 text-right ${u.kpssTrendStationary ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtNum(u.kpssTrendStat, 2)}
                      </td>
                      <td className="px-2 py-1.5 text-right text-[10px] t-text-secondary whitespace-nowrap">{u.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t t-border pt-2">
              <div className="px-2 pb-1 text-[10px] font-mono t-text-muted uppercase">Empirical Omega Ratio Curve Ω(τ)</div>
              <SyncedChart option={omegaOption} height={175} testId="val-omega-chart" />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
};
