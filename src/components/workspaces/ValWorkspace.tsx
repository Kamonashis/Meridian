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
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusPill } from '../ui/StatusPill';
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

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);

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
      legend: { type: 'scroll', top: 2, left: 10, right: 56, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => {
          if (Array.isArray(v)) return typeof v[1] === 'number' ? fmtPct(v[1], 2) : '—';
          return typeof v === 'number' ? fmtPct(v, 2) : '—';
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
          name: 'Daily Return',
          type: 'bar',
          data: model.rets.map((r) => ({
            value: Number.isFinite(r) ? r : 0,
            itemStyle: {
              color: r >= 0
                ? (theme === 'dark' ? 'rgba(18,184,134,0.40)' : 'rgba(11,122,75,0.36)')
                : (theme === 'dark' ? 'rgba(240,68,82,0.40)' : 'rgba(201,42,62,0.36)'),
            },
          })),
        },
        {
          name: `${focusModel} VaR`,
          type: 'line',
          data: bt?.varSeries ?? [],
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.55 },
        },
        {
          name: `${focusModel} ES`,
          type: 'line',
          data: bt?.esSeries ?? [],
          showSymbol: false,
          lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' },
        },
        {
          name: 'Breach',
          type: 'scatter',
          data: breaches,
          symbol: 'triangle',
          symbolSize: 7,
          itemStyle: { color: t.neg },
        },
      ],
    };
  }, [model, focusModel, t, xDefaults, yRight, theme]);

  const omegaOption = useMemo<EChartsCoreOption>(() => ({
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
        (v) => (typeof v === 'number' ? v.toFixed(2) : '—'),
        (entries) => {
          const idx = (entries[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const th = model.omega.thresholdsAnn[idx] ?? 0;
          return `THRESHOLD τ = ${(th * 100).toFixed(1)}% ANN.`;
        },
      ),
    },
    grid: { left: 12, right: 48, top: 18, bottom: 24 },
    xAxis: {
      type: 'category',
      data: model.omega.thresholdsAnn.map((th) => `${(th * 100).toFixed(0)}%`),
      ...xDefaults,
    },
    yAxis: { type: 'value', scale: true, ...yRight, splitNumber: 4 },
    series: [
      {
        name: 'Omega Ω(τ)',
        type: 'line',
        data: model.omega.omegaValues.map((v) => Number(v.toFixed(3))),
        showSymbol: false,
        smooth: true,
        lineStyle: { color: t.pos, width: 1.65 },
        areaStyle: { color: theme === 'dark' ? 'rgba(18,184,134,0.14)' : 'rgba(11,122,75,0.12)' },
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: t.accentPrimary, type: 'dashed', width: 1 },
          data: [{ yAxis: 1, label: { formatter: 'Ω = 1', color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, position: 'insideEndTop' } }],
        },
      },
    ],
  }), [model.omega, t, xDefaults, yRight, theme]);

  const bestVol = [...model.horserace.rows].sort((a, b) => a.qlike - b.qlike)[0];
  const evtRow = model.varBacktests.find((r) => r.model === 'EVT-GPD');
  const zoneTone = (z: 'GREEN' | 'YELLOW' | 'RED') =>
    z === 'GREEN' ? 'pass' : z === 'YELLOW' ? 'warn' : 'fail';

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

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        <Panel
          title="Out-of-Sample Rolling VaR Backtest Scorecard"
          subtitle={`Basis: ${model.basisLabel} · Regime: ${regimeFilter === 'ALL' ? 'ALL' : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS'} · Click any model row to focus breach timeline`}
          noPad
          actions={
            <>
              <SegmentedControl<126 | 250 | 500>
                size="xs"
                value={estWindow}
                onChange={setEstWindow}
                ariaLabel="Estimation window"
                options={[
                  { value: 126, label: '126d' },
                  { value: 250, label: '250d' },
                  { value: 500, label: '500d' },
                ]}
              />
              <SegmentedControl<0.95 | 0.99>
                size="xs"
                value={confidence}
                onChange={setConfidence}
                ariaLabel="VaR confidence level"
                options={[
                  { value: 0.95, label: '95%' },
                  { value: 0.99, label: '99%' },
                ]}
              />
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono">
              <thead>
                <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  <th className="px-3 font-medium">Model</th>
                  <th className="px-2 font-medium text-right">Hits / n</th>
                  <th className="px-2 font-medium text-right">Rate</th>
                  <th className="px-2 font-medium text-right">LR_POF (p)</th>
                  <th className="px-2 font-medium text-right">LR_IND (p)</th>
                  <th className="px-2 font-medium text-right">LR_CC (p)</th>
                  <th className="px-2 font-medium text-center">Zone</th>
                  <th className="px-2 font-medium text-right">Loss/ES</th>
                  <th className="px-2 font-medium text-right">Acerbi Z₂</th>
                  <th className="px-3 font-medium text-center">CC</th>
                </tr>
              </thead>
              <tbody>
                {model.varBacktests.map((r) => {
                  const active = r.model === focusModel;
                  return (
                    <tr
                      key={r.model}
                      onClick={() => setFocusModel(r.model)}
                      className={`h-7 border-b border-[var(--border-subtle)] last:border-b-0 cursor-pointer transition-colors ${active ? 'bg-[var(--accent-primary-soft)]' : 'hover:bg-[var(--bg-hover)]'}`}
                    >
                      <td className={`px-3 font-semibold whitespace-nowrap ${active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'}`}>{r.model}</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">{r.breaches}/{r.nObs}</td>
                      <td className="num px-2 text-right text-[var(--text-primary)] whitespace-nowrap">{fmtPct(r.breachRate, 2)}</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">{fmtNum(r.lrPOF, 2)} ({fmtNum(r.pPOF, 2)})</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">{fmtNum(r.lrIND, 2)} ({fmtNum(r.pIND, 2)})</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">{fmtNum(r.lrCC, 2)} ({fmtNum(r.pCC, 2)})</td>
                      <td className="px-2 text-center whitespace-nowrap">
                        <StatusPill tone={zoneTone(r.baselZone)}>{r.baselZone}</StatusPill>
                      </td>
                      <td className="num px-2 text-right text-[var(--text-primary)]">{fmtNum(r.lossToESRatio, 2)}</td>
                      <td className={`num px-2 text-right ${Math.abs(r.acerbiZ2) > 1.96 ? 'text-[var(--neg)] font-semibold' : 'text-[var(--text-secondary)]'}`}>{fmtNum(r.acerbiZ2, 2)}</td>
                      <td className="px-3 text-center whitespace-nowrap">
                        <StatusPill tone={r.passCC ? 'pass' : 'fail'}>{r.passCC ? 'PASS' : 'FAIL'}</StatusPill>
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
          noPad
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
          <SyncedChart option={timelineOption} height={245} syncGroup="master-sync" testId="val-timeline-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Volatility Forecast Horserace (OOS)"
            subtitle="QLIKE, MSE & Mincer-Zarnowitz calibration"
            className="xl:col-span-6"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-3 font-medium">Model</th>
                    <th className="px-2 font-medium text-right">QLIKE ↓</th>
                    <th className="px-2 font-medium text-right">MSE (×10⁶) ↓</th>
                    <th className="px-2 font-medium text-right">MZ a</th>
                    <th className="px-2 font-medium text-right">MZ b</th>
                    <th className="px-3 font-medium text-right">MZ R²</th>
                  </tr>
                </thead>
                <tbody>
                  {model.horserace.rows.map((r) => (
                    <tr key={r.model} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="px-3 font-medium text-[var(--text-primary)]">{r.model}</td>
                      <td className={`num px-2 text-right ${bestVol?.model === r.model ? 'text-[var(--pos)] font-semibold' : 'text-[var(--text-primary)]'}`}>{fmtNum(r.qlike, 4)}</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(r.mse * 1e6, 2)}</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)]">{r.mzIntercept.toExponential(1)}</td>
                      <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(r.mzSlope, 2)}</td>
                      <td className="num px-3 text-right text-[var(--series-4)]">{fmtNum(r.mzRSquared, 3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-[var(--border-subtle)]">
              <div className="h-7 px-3 flex items-center bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Diebold-Mariano HAC Pairwise Tests (QLIKE Loss Differential)
              </div>
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-3 font-medium">Pair</th>
                    <th className="px-2 font-medium text-right">DM Stat</th>
                    <th className="px-2 font-medium text-right">p-Value</th>
                    <th className="px-3 font-medium text-right">Lower Loss</th>
                  </tr>
                </thead>
                <tbody>
                  {model.horserace.dmTests.map((dm) => (
                    <tr key={`${dm.modelA}-${dm.modelB}`} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="px-3 text-[var(--text-secondary)]">{dm.modelA} vs {dm.modelB}</td>
                      <td className="num px-2 text-right text-[var(--text-primary)]">{fmtNum(dm.dmStat, 2)}</td>
                      <td className={`num px-2 text-right ${dm.pValue < 0.05 ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-muted)]'}`}>
                        {dm.pValue < 0.001 ? '<0.001' : fmtNum(dm.pValue, 3)}
                      </td>
                      <td className="px-3 text-right font-semibold text-[var(--pos)]">{dm.betterModel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title="Dual Unit-Root Matrix (ADF + KPSS)"
            subtitle="Joint stationarity verdict across log price, returns & GARCH vol"
            className="xl:col-span-6"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-3 font-medium">Series</th>
                    <th className="px-2 font-medium text-right">ADF t</th>
                    <th className="px-2 font-medium text-right">KPSS (L)</th>
                    <th className="px-2 font-medium text-right">KPSS (T)</th>
                    <th className="px-3 font-medium text-right">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {model.unitRoot.map((u) => (
                    <tr key={u.seriesName} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="px-3 font-medium text-[var(--text-primary)] whitespace-nowrap">{u.seriesName}</td>
                      <td className={`num px-2 text-right ${u.adfStationary ? 'text-[var(--pos)]' : 'text-[var(--accent-primary)]'}`}>
                        {fmtNum(u.adfStat, 2)}
                      </td>
                      <td className={`num px-2 text-right ${u.kpssLevelStationary ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {fmtNum(u.kpssLevelStat, 2)}
                      </td>
                      <td className={`num px-2 text-right ${u.kpssTrendStationary ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {fmtNum(u.kpssTrendStat, 2)}
                      </td>
                      <td className="px-3 text-right text-[10px] text-[var(--text-secondary)] whitespace-nowrap">{u.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-[var(--border-subtle)]">
              <div className="h-7 px-3 flex items-center bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Empirical Omega Ratio Curve Ω(τ)
              </div>
              <SyncedChart option={omegaOption} height={180} testId="val-omega-chart" />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
};
