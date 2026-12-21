import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { computeLogReturns } from '../../lib/quant/stats';
import {
  classifyVolatilityRegimes,
  closeToCloseVol,
  computeDrawdowns,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  garmanKlassVol,
  parkinsonVol,
  yangZhangVol,
} from '../../lib/quant/volatility';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { computeMarkovTransitions } from '../../stores/quant-store';

interface VolWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const VolWorkspace: React.FC<VolWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [windowDays, setWindowDays] = useState(21);
  const [optEwma, setOptEwma] = useState(false);
  const [showC2C, setShowC2C] = useState(true);
  const [showPark, setShowPark] = useState(false);
  const [showGK, setShowGK] = useState(false);
  const [showYZ, setShowYZ] = useState(true);
  const [showEWMA, setShowEWMA] = useState(true);
  const [showGARCH, setShowGARCH] = useState(true);
  const [showHAR, setShowHAR] = useState(false);
  const [shadeRegimes, setShadeRegimes] = useState(true);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);
  const bars = history.bars;

  const model = useMemo(() => {
    const dates = bars.map((b) => b.time);
    const closes = bars.map((b) =>
      priceMode === 'nominal' ? b.close : priceMode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
    );
    const rets = computeLogReturns(closes);
    const padNull = (arr: (number | null)[]) => [null, ...arr];

    const c2c = closeToCloseVol(closes, windowDays);
    const pk = parkinsonVol(bars, windowDays);
    const gk = garmanKlassVol(bars, windowDays);
    const yz = yangZhangVol(bars, windowDays);
    const ewma = computeEWMA(rets, 0.94, optEwma);
    const garch = fitGarch11(rets);
    const har = fitHarRV(bars);

    const regime = classifyVolatilityRegimes(yz.some((v) => v !== null) ? yz : c2c);
    const drawdowns = computeDrawdowns(bars, closes, 5);

    // Build contiguous regime markArea segments (respecting active global regimeFilter)
    const markAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
    if (shadeRegimes && dates.length > 0) {
      let startIdx = 0;
      let curState = regime.regimes[0];
      for (let i = 1; i <= dates.length; i++) {
        const s = i < dates.length ? regime.regimes[i] : null;
        if (s !== curState) {
          const shouldShade = regimeFilter === 'ALL'
            ? (curState === 0 || curState === 2)
            : curState === regimeFilter;
          if (shouldShade && curState !== null) {
            const color = curState === 0
              ? p.regimeLow
              : curState === 2
                ? p.regimeHigh
                : (theme === 'dark' ? 'rgba(6, 182, 212, 0.14)' : 'rgba(14, 116, 144, 0.11)');
            markAreas.push([
              { xAxis: dates[startIdx], itemStyle: { color } },
              { xAxis: dates[i - 1] },
            ]);
          }
          startIdx = i;
          curState = s;
        }
      }
    }

    const markov = computeMarkovTransitions(regime.regimes);

    return {
      dates,
      closes,
      c2c,
      pk,
      gk,
      yz,
      ewmaSeries: padNull(ewma.series),
      ewmaLambda: ewma.lambda,
      garchSeries: padNull(garch.series),
      garch,
      har,
      regime,
      markov,
      drawdowns,
      markAreas,
    };
  }, [bars, priceMode, windowDays, optEwma, shadeRegimes, p.regimeLow, p.regimeHigh, regimeFilter, theme]);

  const priceRegimeOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 56, right: 16, top: 18, bottom: 22 },
    xAxis: { type: 'category', data: model.dates, ...axis },
    yAxis: { type: 'value', scale: true, ...axis, splitNumber: 4 },
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: history.meta.symbol,
        type: 'line',
        data: model.closes,
        showSymbol: false,
        lineStyle: { color: p.amber, width: 1.5 },
        markArea: shadeRegimes ? { silent: true, data: model.markAreas } : undefined,
      },
    ],
  }), [model.dates, model.closes, model.markAreas, shadeRegimes, history.meta.symbol, p, axis, tooltip]);

  const volModelsOption = useMemo<EChartsCoreOption>(() => {
    const series: Record<string, unknown>[] = [];
    if (showC2C) series.push({ name: `C2C(${windowDays}d)`, type: 'line', data: model.c2c, showSymbol: false, lineStyle: { color: p.slate, width: 1.3 } });
    if (showPark) series.push({ name: `Parkinson(${windowDays}d)`, type: 'line', data: model.pk, showSymbol: false, lineStyle: { color: '#eab308', width: 1.2, type: 'dotted' } });
    if (showGK) series.push({ name: `Garman-Klass`, type: 'line', data: model.gk, showSymbol: false, lineStyle: { color: p.violet, width: 1.2, type: 'dashed' } });
    if (showYZ) series.push({ name: `Yang-Zhang(${windowDays}d)`, type: 'line', data: model.yz, showSymbol: false, lineStyle: { color: p.cyan, width: 1.5 } });
    if (showEWMA) series.push({ name: `EWMA (λ=${model.ewmaLambda.toFixed(2)})`, type: 'line', data: model.ewmaSeries, showSymbol: false, lineStyle: { color: p.emerald, width: 1.3 } });
    if (showGARCH) series.push({ name: 'GARCH(1,1)', type: 'line', data: model.garchSeries, showSymbol: false, lineStyle: { color: p.rose, width: 1.6 } });
    if (showHAR) series.push({ name: 'HAR-RV', type: 'line', data: model.har.fittedVol, showSymbol: false, lineStyle: { color: p.amber, width: 1.3, type: 'dashed' } });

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
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        { type: 'slider', height: 15, bottom: 4, borderColor: p.border },
      ],
      series,
    };
  }, [model, windowDays, showC2C, showPark, showGK, showYZ, showEWMA, showGARCH, showHAR, p, axis, tooltip]);

  const ddOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—'),
    },
    grid: { left: 56, right: 16, top: 14, bottom: 22 },
    xAxis: { type: 'category', data: model.dates, ...axis },
    yAxis: {
      type: 'value',
      max: 0,
      ...axis,
      axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
    },
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: 'Drawdown',
        type: 'line',
        data: model.drawdowns.series,
        showSymbol: false,
        lineStyle: { color: p.rose, width: 1.4 },
        areaStyle: { color: theme === 'dark' ? 'rgba(244, 63, 94, 0.22)' : 'rgba(190, 18, 60, 0.16)' },
      },
    ],
  }), [model.dates, model.drawdowns.series, p, axis, tooltip, theme]);

  const lastGarch = model.garchSeries.filter((v): v is number => v !== null).at(-1) ?? 0;
  const lastYZ = model.yz.filter((v): v is number => v !== null).at(-1) ?? 0;
  const currentRegime = model.regime.regimes.filter((v): v is 0 | 1 | 2 => v !== null).at(-1) ?? 1;
  const regimeLabel = currentRegime === 0 ? 'Low Vol' : currentRegime === 2 ? 'Stress' : 'Normal';

  const equations: EquationItem[] = [
    {
      label: 'GARCH(1,1) QMLE',
      latex: '\\sigma_t^2 = \\omega + \\alpha \\varepsilon_{t-1}^2 + \\beta \\sigma_{t-1}^2',
      value: `α=${model.garch.alpha.toFixed(3)}, β=${model.garch.beta.toFixed(3)}`,
      note: `ω=${model.garch.omega.toExponential(2)} · Persistence=${model.garch.persistence.toFixed(4)} · Half-life=${model.garch.halfLifeDays.toFixed(1)}d`,
    },
    {
      label: 'Unconditional Long-Run Vol',
      latex: '\\sigma_{\\mathrm{LR}} = \\sqrt{\\frac{252\\,\\omega}{1 - \\alpha - \\beta}}',
      value: fmtPct(model.garch.unconditionalVol, 2),
    },
    {
      label: 'Yang-Zhang Estimator',
      latex: '\\sigma_{\\mathrm{YZ}}^2 = \\sigma_o^2 + k\\sigma_c^2 + (1-k)\\sigma_{\\mathrm{RS}}^2',
      value: fmtPct(lastYZ, 2),
      note: 'Drift-independent minimum-variance OHLC volatility.',
    },
    {
      label: 'RiskMetrics EWMA',
      latex: '\\sigma_t^2 = \\lambda \\sigma_{t-1}^2 + (1-\\lambda)r_{t-1}^2',
      value: `λ = ${model.ewmaLambda.toFixed(3)}`,
    },
    {
      label: 'HAR-RV (Corsi, 2009)',
      latex: 'RV_{t+1} = b_0 + b_D RV_t^{(d)} + b_W RV_t^{(w)} + b_M RV_t^{(m)}',
      value: `R²=${fmtNum(model.har.rSquared, 3)} · 1d=${fmtPct(model.har.forecastNextDay, 1)}`,
      note: `b_D=${fmtNum(model.har.betaD, 2)}, b_W=${fmtNum(model.har.betaW, 2)}, b_M=${fmtNum(model.har.betaM, 2)}`,
    },
    {
      label: '3-State GMM Regimes (Log-Vol)',
      latex: 'p(\\ln\\sigma_t) = \\sum_{k=1}^{3} w_k\\,\\mathcal{N}(\\ln\\sigma_t \\mid \\mu_k, s_k^2)',
      value: `${fmtPct(model.regime.means[0], 0)} / ${fmtPct(model.regime.means[1], 0)} / ${fmtPct(model.regime.means[2], 0)}`,
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'GARCH(1,1) Spot', value: fmtPct(lastGarch, 2), tone: 'negative' },
          { label: 'Long-Run Vol', value: fmtPct(model.garch.unconditionalVol, 2), tone: 'amber' },
          { label: 'Persistence α+β', value: fmtNum(model.garch.persistence, 4), sub: `HL ${fmtNum(model.garch.halfLifeDays, 1)}d` },
          { label: `Yang-Zhang (${windowDays}d)`, value: fmtPct(lastYZ, 2), tone: 'cyan' },
          { label: 'HAR-RV Next-Day', value: fmtPct(model.har.forecastNextDay, 2), sub: `R² = ${fmtNum(model.har.rSquared, 2)}` },
          { label: 'Current Regime', value: regimeLabel, tone: currentRegime === 2 ? 'negative' : currentRegime === 0 ? 'positive' : 'default' },
          { label: 'Max Drawdown', value: fmtPct(model.drawdowns.maxDrawdown, 2), tone: 'negative' },
          { label: 'Current DD', value: fmtPct(model.drawdowns.currentDrawdown, 2), tone: model.drawdowns.currentDrawdown < -0.1 ? 'negative' : 'default' },
        ]}
      />

      <div className="p-2 flex flex-col gap-2">
        <Panel
          title="Price & Volatility Regime Shading"
          subtitle="Green: Low-vol regime · Unshaded: Normal · Rose: High-vol stress (3-state EM GMM)"
          actions={
            <ToggleChip active={shadeRegimes} onClick={() => setShadeRegimes((v) => !v)}>
              Regime Shading
            </ToggleChip>
          }
        >
          <SyncedChart option={priceRegimeOption} height={180} syncGroup="master-sync" testId="vol-regime-chart" />
        </Panel>

        <Panel
          title="Multi-Model Annualized Volatility"
          subtitle="Realized, range-based & conditional volatility models"
          actions={
            <>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {[10, 21, 63].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWindowDays(w)}
                    className={`px-1.5 py-0.5 text-[10px] rounded-sm cursor-pointer ${
                      windowDays === w ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {w}d
                  </button>
                ))}
              </div>
              <ToggleChip active={showC2C} onClick={() => setShowC2C((v) => !v)} colorDot={p.slate}>C2C</ToggleChip>
              <ToggleChip active={showPark} onClick={() => setShowPark((v) => !v)} colorDot="#eab308">Park</ToggleChip>
              <ToggleChip active={showGK} onClick={() => setShowGK((v) => !v)} colorDot={p.violet}>GK</ToggleChip>
              <ToggleChip active={showYZ} onClick={() => setShowYZ((v) => !v)} colorDot={p.cyan}>YZ</ToggleChip>
              <ToggleChip active={showEWMA} onClick={() => setShowEWMA((v) => !v)} colorDot={p.emerald}>EWMA</ToggleChip>
              <ToggleChip active={optEwma} onClick={() => setOptEwma((v) => !v)}>MLE λ</ToggleChip>
              <ToggleChip active={showGARCH} onClick={() => setShowGARCH((v) => !v)} colorDot={p.rose}>GARCH</ToggleChip>
              <ToggleChip active={showHAR} onClick={() => setShowHAR((v) => !v)} colorDot={p.amber}>HAR-RV</ToggleChip>
            </>
          }
        >
          <SyncedChart option={volModelsOption} height={250} syncGroup="master-sync" testId="vol-models-chart" />
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_1fr] gap-2">
          <Panel title="Underwater Drawdown" subtitle="Percentage decline from running high-water mark">
            <SyncedChart option={ddOption} height={190} syncGroup="master-sync" testId="vol-drawdown-chart" />
          </Panel>
          <Panel title="Markov 3×3 Regime Transition Matrix" subtitle="Empirical P(Sₜ₊₁ = j | Sₜ = i) · state persistence on diagonal">
            <div className="overflow-x-auto p-1">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1.5 font-medium">From \ To</th>
                    <th className="px-2 py-1.5 font-medium text-right text-[var(--accent-emerald)]">Low Vol</th>
                    <th className="px-2 py-1.5 font-medium text-right text-[var(--accent-cyan)]">Normal</th>
                    <th className="px-2 py-1.5 font-medium text-right text-[var(--accent-rose)]">Stress</th>
                    <th className="px-2 py-1.5 font-medium text-right">n</th>
                  </tr>
                </thead>
                <tbody>
                  {(['Low Vol', 'Normal', 'Stress'] as const).map((label, r) => {
                    const rowCounts = model.markov.counts[r];
                    const rowProbs = model.markov.probs[r];
                    const rowTotal = rowCounts[0] + rowCounts[1] + rowCounts[2];
                    const isActiveRow = regimeFilter === r;
                    return (
                      <tr key={label} className={`border-b t-border last:border-b-0 ${isActiveRow ? 'bg-[var(--accent-amber-soft)]' : 'hover:bg-[var(--bg-hover)]'}`}>
                        <td className="px-2 py-1.5 font-semibold t-text whitespace-nowrap">{label}</td>
                        {[0, 1, 2].map((c) => {
                          const prob = rowProbs[c];
                          const isDiag = r === c;
                          return (
                            <td
                              key={c}
                              className={`num px-2 py-1.5 text-right whitespace-nowrap ${
                                isDiag ? 'font-bold text-[var(--accent-amber)]' : 't-text-secondary'
                              }`}
                            >
                              {fmtPct(prob, 1)} <span className="text-[9px] t-text-muted">({rowCounts[c]})</span>
                            </td>
                          );
                        })}
                        <td className="num px-2 py-1.5 text-right t-text-muted">{rowTotal}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="px-2 pt-2 text-[10px] t-text-muted flex flex-wrap gap-x-3 gap-y-0.5">
                <span>State Centers:</span>
                <span className="num text-[var(--accent-emerald)]">Low {fmtPct(model.regime.means[0], 1)}</span>
                <span className="num text-[var(--accent-cyan)]">Normal {fmtPct(model.regime.means[1], 1)}</span>
                <span className="num text-[var(--accent-rose)]">Stress {fmtPct(model.regime.means[2], 1)}</span>
              </div>
            </div>
          </Panel>
        </div>

        <Panel title="Top 5 Historical Drawdowns" subtitle="Peak, trough, recovery & trading-day duration">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b t-border t-surface-alt t-text-muted">
                  <th className="px-2.5 py-1.5 font-medium">Peak</th>
                  <th className="px-2.5 py-1.5 font-medium">Trough</th>
                  <th className="px-2.5 py-1.5 font-medium">Recovery</th>
                  <th className="px-2.5 py-1.5 font-medium text-right">Depth</th>
                  <th className="px-2.5 py-1.5 font-medium text-right">Days</th>
                </tr>
              </thead>
              <tbody>
                {model.drawdowns.episodes.map((ep) => (
                  <tr key={`${ep.peakDate}-${ep.troughDate}`} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]">
                    <td className="num px-2.5 py-1.5 t-text-secondary whitespace-nowrap">{ep.peakDate}</td>
                    <td className="num px-2.5 py-1.5 t-text-secondary whitespace-nowrap">{ep.troughDate}</td>
                    <td className="num px-2.5 py-1.5 t-text-muted whitespace-nowrap">{ep.recoveryDate ?? 'Open'}</td>
                    <td className="num px-2.5 py-1.5 text-right font-semibold text-[var(--accent-rose)] whitespace-nowrap">{fmtPct(ep.depth, 2)}</td>
                    <td className="num px-2.5 py-1.5 text-right t-text whitespace-nowrap">{ep.durationDays}</td>
                  </tr>
                ))}
                {model.drawdowns.episodes.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-4 text-center t-text-muted">No drawdowns exceeding 0.5% in window.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
};
