import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { Play, Square } from 'lucide-react';
import type { PortfolioPosition, StressApiResponse, ThemeMode } from '../../lib/quant/types';
import {
  runStationaryBlockBootstrap,
  type BootstrapConfig,
  type BootstrapResult,
} from '../../lib/quant/bootstrap';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { baseAxisStyle, baseTooltipStyle, fmtNum, getChartPalette } from '../../lib/format';

interface BootstrapLabProps {
  positions: PortfolioPosition[];
  stressData: StressApiResponse | null;
  theme: ThemeMode;
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function fmtPctPt(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}%`;
}

export const BootstrapLab: React.FC<BootstrapLabProps> = ({ positions, stressData, theme }) => {
  const [config, setConfig] = useState<BootstrapConfig>({
    paths: 1000,
    horizonDays: 63,
    expectedBlockLength: 10,
    mode: 'fhs',
    stressOversampleMult: 1,
    lossThresholdPct: 10,
    vixBeta: 0.85,
  });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<BootstrapResult | null>(null);
  const cancelRef = useRef(false);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

  const handleRun = async () => {
    if (!stressData || positions.length === 0 || running) return;
    cancelRef.current = false;
    setRunning(true);
    setProgress(0);
    try {
      const res = await runStationaryBlockBootstrap(positions, stressData, config, {
        onProgress: (pct) => setProgress(pct),
        shouldCancel: () => cancelRef.current,
      });
      if (!cancelRef.current && res) setResult(res);
    } finally {
      setRunning(false);
    }
  };

  const handleCancel = () => {
    cancelRef.current = true;
  };

  // Auto-run once on initial mount when live data is ready
  const autoRanRef = useRef(false);
  useEffect(() => {
    if (!autoRanRef.current && stressData && positions.length > 0 && !result && !running) {
      autoRanRef.current = true;
      void handleRun();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stressData, positions.length]);

  const fanOption = useMemo<EChartsCoreOption>(() => {
    if (!result) return {};
    const xLabels = result.coneDates.map((d) => `T+${d}`);
    const faintColor = theme === 'dark' ? 'rgba(148,163,184,0.16)' : 'rgba(71,85,105,0.14)';
    const sampleSeries = result.samplePaths.slice(0, 15).map((path, idx) => ({
      name: `Sample ${idx + 1}`,
      type: 'line',
      data: path.map((v) => Math.round(v)),
      showSymbol: false,
      silent: true,
      lineStyle: { color: faintColor, width: 1 },
      tooltip: { show: false },
    }));

    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 2,
        left: 8,
        right: 8,
        data: ['P5', 'P10', 'P25', 'Median P50', 'P75', 'P90', 'P95'],
        textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
      },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtUsd(v) : String(v ?? '—')),
      },
      grid: { left: 60, right: 16, top: 46, bottom: 28 },
      xAxis: { type: 'category', data: xLabels, ...axis },
      yAxis: {
        type: 'value',
        scale: true,
        name: 'Value ($)',
        nameGap: 10,
        nameTextStyle: { color: p.axis, fontSize: 9 },
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`) },
      },
      series: [
        ...sampleSeries,
        { name: 'P5', type: 'line', data: result.p5.map(Math.round), showSymbol: false, lineStyle: { color: p.rose, width: 1.5, type: 'dashed' } },
        { name: 'P10', type: 'line', data: result.p10.map(Math.round), showSymbol: false, lineStyle: { color: p.rose, width: 1, opacity: 0.7 } },
        { name: 'P25', type: 'line', data: result.p25.map(Math.round), showSymbol: false, lineStyle: { color: p.cyan, width: 1.1 } },
        { name: 'Median P50', type: 'line', data: result.p50.map(Math.round), showSymbol: false, lineStyle: { color: p.amber, width: 2.2 } },
        { name: 'P75', type: 'line', data: result.p75.map(Math.round), showSymbol: false, lineStyle: { color: p.cyan, width: 1.1 } },
        { name: 'P90', type: 'line', data: result.p90.map(Math.round), showSymbol: false, lineStyle: { color: p.emerald, width: 1, opacity: 0.7 } },
        { name: 'P95', type: 'line', data: result.p95.map(Math.round), showSymbol: false, lineStyle: { color: p.emerald, width: 1.5, type: 'dashed' } },
      ],
    };
  }, [result, p, axis, tooltip, theme]);

  const termHistOption = useMemo<EChartsCoreOption>(() => {
    if (!result) return {};
    const barColors = result.histBins.map((lbl) => {
      const n = Number(lbl.replace(/[^0-9.\-]/g, ''));
      const scaled = lbl.toLowerCase().includes('k') ? n * 1000 : n;
      return Number.isFinite(scaled) && scaled <= -result.var95
        ? p.rose
        : p.cyan;
    });
    return {
      animation: false,
      tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 44, right: 14, top: 20, bottom: 38 },
      xAxis: { type: 'category', data: result.histBins, ...axis, axisLabel: { ...axis.axisLabel, rotate: 28, fontSize: 9 } },
      yAxis: { type: 'value', ...axis },
      series: [
        {
          name: 'Paths',
          type: 'bar',
          data: result.histCounts.map((c, idx) => ({ value: c, itemStyle: { color: barColors[idx] } })),
        },
      ],
    };
  }, [result, p, axis, tooltip]);

  const ddHistOption = useMemo<EChartsCoreOption>(() => {
    if (!result) return {};
    return {
      animation: false,
      tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 44, right: 14, top: 20, bottom: 38 },
      xAxis: { type: 'category', data: result.ddHistBins, ...axis, axisLabel: { ...axis.axisLabel, rotate: 28, fontSize: 9 } },
      yAxis: { type: 'value', ...axis },
      series: [
        {
          name: 'Paths',
          type: 'bar',
          data: result.ddHistCounts,
          itemStyle: { color: p.amber },
        },
      ],
    };
  }, [result, p, axis, tooltip]);

  return (
    <div className="flex flex-col gap-2">
      {/* Bootstrap Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border t-border t-surface px-3 py-2 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="t-text-muted">Paths:</span>
            <select value={config.paths} onChange={(e) => setConfig((c) => ({ ...c, paths: Number(e.target.value) as 1000 | 2500 | 5000 }))} className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 t-text">
              <option value={1000}>1,000</option>
              <option value={2500}>2,500</option>
              <option value={5000}>5,000</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="t-text-muted">Horizon:</span>
            <select value={config.horizonDays} onChange={(e) => setConfig((c) => ({ ...c, horizonDays: Number(e.target.value) as 5 | 21 | 63 | 126 | 252 }))} className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 t-text">
              <option value={5}>5d</option>
              <option value={21}>21d</option>
              <option value={63}>63d</option>
              <option value={126}>126d</option>
              <option value={252}>252d</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="t-text-muted">Block L:</span>
            <select value={config.expectedBlockLength} onChange={(e) => setConfig((c) => ({ ...c, expectedBlockLength: Number(e.target.value) as 5 | 10 | 20 | 40 }))} className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 t-text">
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={40}>40</option>
            </select>
          </label>
          <div className="flex items-center gap-1">
            <ToggleChip active={config.mode === 'raw'} onClick={() => setConfig((c) => ({ ...c, mode: 'raw' }))}>Raw Stationary</ToggleChip>
            <ToggleChip active={config.mode === 'fhs'} onClick={() => setConfig((c) => ({ ...c, mode: 'fhs' }))} colorDot={p.cyan}>EWMA FHS</ToggleChip>
          </div>
          <label className="flex items-center gap-1">
            <span className="t-text-muted">Stress Mult:</span>
            <select value={config.stressOversampleMult} onChange={(e) => setConfig((c) => ({ ...c, stressOversampleMult: Number(e.target.value) }))} className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 t-text">
              {[1, 2, 3, 4, 5].map((m) => (
                <option key={m} value={m}>{m}×</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="t-text-muted">Loss Thr %:</span>
            <input type="number" min={1} max={80} value={config.lossThresholdPct} onChange={(e) => setConfig((c) => ({ ...c, lossThresholdPct: Math.max(1, Math.min(80, Number(e.target.value) || 10)) }))} className="num w-12 rounded-sm border t-border t-surface-alt px-1 py-0.5 t-text" />
          </label>
        </div>

        <div className="flex items-center gap-2">
          {running ? (
            <button
              type="button"
              onClick={handleCancel}
              className="flex items-center gap-1 rounded-sm border border-[var(--accent-rose)] bg-[var(--accent-rose)]/15 px-3 py-1 text-[10px] font-semibold text-[var(--accent-rose)] cursor-pointer"
            >
              <Square className="h-3 w-3" /> Cancel ({Math.round(progress)}%)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRun()}
              disabled={!stressData || positions.length === 0}
              className="flex items-center gap-1 rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber)] px-3 py-1 text-[10px] font-semibold text-slate-950 disabled:opacity-40 cursor-pointer"
            >
              <Play className="h-3 w-3" /> Run Bootstrap
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      {running && (
        <div className="h-1.5 w-full t-surface-alt border t-border overflow-hidden">
          <div
            className="h-full bg-[var(--accent-amber)] transition-all duration-150"
            style={{ width: `${Math.max(2, Math.min(100, progress))}%` }}
          />
        </div>
      )}

      {result && (
        <>
          <div className="border t-border t-surface">
            <KpiStrip
              items={[
                { label: 'Paths / Horizon', value: `${result.pathsCompleted.toLocaleString()} · ${result.horizonSteps}d`, sub: config.mode === 'fhs' ? 'EWMA FHS' : 'Stationary' },
                { label: 'VaR 95% / ES 95%', value: `${fmtUsd(-result.var95).replace(/(\d{1,3}),(\d{3})/, (_, a, b) => `${a}.${b[0]}k`)} / ${fmtUsd(-result.es95).replace(/(\d{1,3}),(\d{3})/, (_, a, b) => `${a}.${b[0]}k`)}`, tone: 'amber' },
                { label: 'VaR 99% / ES 99%', value: `${fmtUsd(-result.var99).replace(/(\d{1,3}),(\d{3})/, (_, a, b) => `${a}.${b[0]}k`)} / ${fmtUsd(-result.es99).replace(/(\d{1,3}),(\d{3})/, (_, a, b) => `${a}.${b[0]}k`)}`, tone: 'negative' },
                { label: 'ES 99.5%', value: fmtUsd(-result.es995), tone: 'negative' },
                { label: `P(Loss > ${config.lossThresholdPct}%)`, value: fmtPctPt(result.probLossExceedsPct, 2), tone: result.probLossExceedsPct > 10 ? 'negative' : 'positive' },
                { label: 'Med / P99 Max DD', value: `${fmtPctPt(result.medianMaxDrawdownPct, 1)} / ${fmtPctPt(result.p99MaxDrawdownPct, 1)}`, tone: 'cyan' },
              ]}
            />
          </div>

          <Panel title="Simulated Portfolio P&L Fan Chart" subtitle="P5/P10/P25/P50/P75/P90/P95 quantile cones + 15 faint Monte Carlo paths">
            <SyncedChart option={fanOption} height={270} testId="bootstrap-fan-chart" />
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            <Panel title="Terminal P&L Distribution" subtitle={`Rose bars highlight losses beyond VaR95 (${fmtUsd(-result.var95)})`}>
              <SyncedChart option={termHistOption} height={230} testId="bootstrap-term-hist" />
            </Panel>
            <Panel title="Max Drawdown Distribution" subtitle="Worst intra-path peak-to-trough percentage loss across simulated paths">
              <SyncedChart option={ddHistOption} height={230} testId="bootstrap-dd-hist" />
            </Panel>
          </div>

          <Panel title="Simulated Tail Risk Attribution (Euler CES99)" subtitle="Expected contribution of each position across the worst 1% terminal scenarios">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1">Position</th>
                    <th className="px-2 py-1 text-right">Mean Path P&L</th>
                    <th className="px-2 py-1 text-right">Sim CES99 ($)</th>
                    <th className="px-2 py-1 text-right">Share of ES99</th>
                  </tr>
                </thead>
                <tbody>
                  {result.positionCES.map((row) => (
                    <tr key={row.id} className="border-b t-border last:border-b-0">
                      <td className="px-2 py-1 num font-semibold t-text whitespace-nowrap">{row.label}</td>
                      <td className={`px-2 py-1 text-right num ${row.meanPnL >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtUsd(row.meanPnL)}
                      </td>
                      <td className="px-2 py-1 text-right num text-[var(--accent-rose)]">{fmtUsd(-row.ces99)}</td>
                      <td className="px-2 py-1 text-right num t-text">{fmtNum(row.ces99SharePct, 1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};
