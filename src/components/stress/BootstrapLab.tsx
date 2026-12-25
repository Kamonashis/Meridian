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
import { KpiStrip, Panel } from '../terminal/Panel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtNum } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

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

const BOOTSTRAP_MODES: { value: 'raw' | 'fhs'; label: string }[] = [
  { value: 'raw', label: 'Raw Stationary' },
  { value: 'fhs', label: 'EWMA FHS' },
];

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

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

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
    const faintColor = theme === 'dark' ? 'rgba(142,152,168,0.14)' : 'rgba(78,88,105,0.12)';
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
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
        data: ['P5', 'P10', 'P25', 'Median P50', 'P75', 'P90', 'P95'],
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        axisPointer: {
          type: 'line',
          lineStyle: { color: t.crosshair, width: 1, type: 'dashed' },
        },
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtUsd(v) : String(v ?? '—'))),
      },
      grid: { left: 12, right: 62, top: 44, bottom: 26 },
      xAxis: { type: 'category', data: xLabels, ...xBase },
      yAxis: {
        type: 'value',
        scale: true,
        name: 'Value ($)',
        nameGap: 8,
        nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v}`) },
      },
      series: [
        ...sampleSeries,
        { name: 'P5', type: 'line', data: result.p5.map(Math.round), showSymbol: false, lineStyle: { color: t.neg, width: 1.4, type: 'dashed' } },
        { name: 'P10', type: 'line', data: result.p10.map(Math.round), showSymbol: false, lineStyle: { color: t.neg, width: 1, opacity: 0.7 } },
        { name: 'P25', type: 'line', data: result.p25.map(Math.round), showSymbol: false, lineStyle: { color: t.series[3], width: 1.1 } },
        { name: 'Median P50', type: 'line', data: result.p50.map(Math.round), showSymbol: false, lineStyle: { color: t.accentPrimary, width: 2 } },
        { name: 'P75', type: 'line', data: result.p75.map(Math.round), showSymbol: false, lineStyle: { color: t.series[3], width: 1.1 } },
        { name: 'P90', type: 'line', data: result.p90.map(Math.round), showSymbol: false, lineStyle: { color: t.pos, width: 1, opacity: 0.7 } },
        { name: 'P95', type: 'line', data: result.p95.map(Math.round), showSymbol: false, lineStyle: { color: t.pos, width: 1.4, type: 'dashed' } },
      ],
    };
  }, [result, t, xBase, yRight, theme]);

  const termHistOption = useMemo<EChartsCoreOption>(() => {
    if (!result) return {};
    const barColors = result.histBins.map((lbl) => {
      const n = Number(lbl.replace(/[^0-9.\-]/g, ''));
      const scaled = lbl.toLowerCase().includes('k') ? n * 1000 : n;
      return Number.isFinite(scaled) && scaled <= -result.var95
        ? t.neg
        : t.series[3];
    });
    return {
      animation: false,
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        axisPointer: { type: 'shadow' },
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? String(v) : '—')),
      },
      grid: { left: 12, right: 44, top: 16, bottom: 38 },
      xAxis: { type: 'category', data: result.histBins, ...xBase, axisLabel: { ...xBase.axisLabel, rotate: 28, fontSize: 9 } },
      yAxis: { type: 'value', ...yRight },
      series: [
        {
          name: 'Paths',
          type: 'bar',
          data: result.histCounts.map((c, idx) => ({ value: c, itemStyle: { color: barColors[idx] } })),
        },
      ],
    };
  }, [result, t, xBase, yRight, theme]);

  const ddHistOption = useMemo<EChartsCoreOption>(() => {
    if (!result) return {};
    return {
      animation: false,
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        axisPointer: { type: 'shadow' },
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? String(v) : '—')),
      },
      grid: { left: 12, right: 44, top: 16, bottom: 38 },
      xAxis: { type: 'category', data: result.ddHistBins, ...xBase, axisLabel: { ...xBase.axisLabel, rotate: 28, fontSize: 9 } },
      yAxis: { type: 'value', ...yRight },
      series: [
        {
          name: 'Paths',
          type: 'bar',
          data: result.ddHistCounts,
          itemStyle: { color: t.accentPrimary },
        },
      ],
    };
  }, [result, t, xBase, yRight, theme]);

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)]">
      {/* Bootstrap Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] px-3 py-1.5 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Paths</span>
            <select
              value={config.paths}
              onChange={(e) => setConfig((c) => ({ ...c, paths: Number(e.target.value) as 1000 | 2500 | 5000 }))}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            >
              <option value={1000}>1,000</option>
              <option value={2500}>2,500</option>
              <option value={5000}>5,000</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Horizon</span>
            <select
              value={config.horizonDays}
              onChange={(e) => setConfig((c) => ({ ...c, horizonDays: Number(e.target.value) as 5 | 21 | 63 | 126 | 252 }))}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            >
              <option value={5}>5d</option>
              <option value={21}>21d</option>
              <option value={63}>63d</option>
              <option value={126}>126d</option>
              <option value={252}>252d</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Block L</span>
            <select
              value={config.expectedBlockLength}
              onChange={(e) => setConfig((c) => ({ ...c, expectedBlockLength: Number(e.target.value) as 5 | 10 | 20 | 40 }))}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            >
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={40}>40</option>
            </select>
          </label>
          <SegmentedControl
            size="xs"
            options={BOOTSTRAP_MODES}
            value={config.mode}
            onChange={(mode) => setConfig((c) => ({ ...c, mode }))}
            ariaLabel="Bootstrap sampling mode"
          />
          <label className="flex items-center gap-1">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Stress Mult</span>
            <select
              value={config.stressOversampleMult}
              onChange={(e) => setConfig((c) => ({ ...c, stressOversampleMult: Number(e.target.value) }))}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            >
              {[1, 2, 3, 4, 5].map((m) => (
                <option key={m} value={m}>{m}×</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Loss Thr %</span>
            <input
              type="number"
              min={1}
              max={80}
              value={config.lossThresholdPct}
              onChange={(e) => setConfig((c) => ({ ...c, lossThresholdPct: Math.max(1, Math.min(80, Number(e.target.value) || 10)) }))}
              className="h-[22px] w-12 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>
        </div>

        <div className="flex items-center gap-2">
          {running ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1 h-6 rounded-[2px] border border-[var(--neg)]/60 bg-[var(--neg-soft)] px-2.5 text-[10px] font-medium text-[var(--neg)] cursor-pointer"
            >
              <Square className="h-3 w-3" /> Cancel ({Math.round(progress)}%)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRun()}
              disabled={!stressData || positions.length === 0}
              className="inline-flex items-center gap-1 h-6 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 text-[10px] font-semibold text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer hover:brightness-110 transition-all"
            >
              <Play className="h-3 w-3" /> Run Bootstrap
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      {running && (
        <div className="h-1 w-full bg-[var(--bg-control)] overflow-hidden">
          <div
            className="h-full bg-[var(--accent-primary)] transition-all duration-150"
            style={{ width: `${Math.max(2, Math.min(100, progress))}%` }}
          />
        </div>
      )}

      {result && (
        <>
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

          <Panel title="Simulated Portfolio P&L Fan Chart" subtitle="P5/P10/P25/P50/P75/P90/P95 quantile cones + 15 faint Monte Carlo paths">
            <SyncedChart option={fanOption} height={270} testId="bootstrap-fan-chart" />
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <Panel title="Terminal P&L Distribution" subtitle={`Losses beyond VaR95 (${fmtUsd(-result.var95)}) highlighted`}>
              <SyncedChart option={termHistOption} height={230} testId="bootstrap-term-hist" />
            </Panel>
            <Panel title="Max Drawdown Distribution" subtitle="Worst intra-path peak-to-trough percentage loss across simulated paths">
              <SyncedChart option={ddHistOption} height={230} testId="bootstrap-dd-hist" />
            </Panel>
          </div>

          <Panel title="Simulated Tail Risk Attribution (Euler CES99)" subtitle="Expected contribution of each position across the worst 1% terminal scenarios">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-2.5 font-medium">Position</th>
                    <th className="px-2.5 font-medium text-right">Mean Path P&L</th>
                    <th className="px-2.5 font-medium text-right">Sim CES99 ($)</th>
                    <th className="px-2.5 font-medium text-right">Share of ES99</th>
                  </tr>
                </thead>
                <tbody>
                  {result.positionCES.map((row) => (
                    <tr key={row.id} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40">
                      <td className="px-2.5 font-semibold text-[var(--text-primary)] whitespace-nowrap">{row.label}</td>
                      <td className={`px-2.5 text-right ${row.meanPnL >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {fmtUsd(row.meanPnL)}
                      </td>
                      <td className="px-2.5 text-right text-[var(--neg)]">{fmtUsd(-row.ces99)}</td>
                      <td className="px-2.5 text-right text-[var(--text-primary)]">{fmtNum(row.ces99SharePct, 1)}%</td>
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
