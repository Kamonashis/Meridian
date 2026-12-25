import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import type { PortfolioPosition, StressApiResponse, ThemeMode } from '../../lib/quant/types';
import { CANONICAL_CRISES, runHistoricalCrisisReplay } from '../../lib/quant/stress';
import { MASTER_SYNC_GROUP, SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel } from '../terminal/Panel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusPill } from '../ui/StatusPill';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { fmtNum } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface CrisisReplayProps {
  positions: PortfolioPosition[];
  stressData: StressApiResponse | null;
  stressLoading: boolean;
  activeCrisisId: string;
  customWindow: { start: string; end: string };
  onSelectCrisis: (crisisId: string, customWindow?: { start: string; end: string }) => void;
  theme: ThemeMode;
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function fmtPctPt(v: number, digits = 2, signed = false): string {
  if (!Number.isFinite(v)) return '—';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

const DECAY_MODES: { value: 'frozen' | 'rolling'; label: string }[] = [
  { value: 'frozen', label: 'Frozen Maturity' },
  { value: 'rolling', label: 'Rolling Decay' },
];

export const CrisisReplay: React.FC<CrisisReplayProps> = ({
  positions,
  stressData,
  stressLoading,
  activeCrisisId,
  customWindow,
  onSelectCrisis,
  theme,
}) => {
  const [vixBeta, setVixBeta] = useState(0.85);
  const [mode, setMode] = useState<'frozen' | 'rolling'>('frozen');
  const [startDraft, setStartDraft] = useState(customWindow.start);
  const [endDraft, setEndDraft] = useState(customWindow.end);

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');
  const yLeft = getRightYAxisDefaults(theme, 'left');

  const activeEpisode = CANONICAL_CRISES.find((c) => c.id === activeCrisisId);

  const replay = useMemo(() => {
    if (!stressData || stressData.crisisDates.length < 2 || positions.length === 0) return null;
    return runHistoricalCrisisReplay(positions, stressData, { vixBeta, mode });
  }, [positions, stressData, vixBeta, mode]);

  const pnlOption = useMemo<EChartsCoreOption>(() => {
    if (!replay) return {};
    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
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
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? `${v.toFixed(2)}%` : String(v ?? '—'))),
      },
      grid: { left: 12, right: 56, top: 44, bottom: 24 },
      xAxis: { type: 'category', data: replay.dates, ...xBase },
      yAxis: {
        type: 'value',
        name: 'Cum %',
        nameGap: 8,
        nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` },
      },
      series: [
        {
          name: 'Portfolio Cum P&L (%)',
          type: 'line',
          data: replay.cumPnLPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 2 },
        },
        {
          name: '^GSPC Benchmark (%)',
          type: 'line',
          data: replay.benchmarkCumPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.series[3], width: 1.5, type: 'dashed' },
        },
      ],
    };
  }, [replay, t, xBase, yRight, theme]);

  const ddVixOption = useMemo<EChartsCoreOption>(() => {
    if (!replay) return {};
    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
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
        formatter: buildTerminalTooltip(theme, (v, name) => {
          if (typeof v !== 'number') return '—';
          return name.includes('VIX') ? v.toFixed(2) : `${v.toFixed(2)}%`;
        }),
      },
      grid: { left: 44, right: 56, top: 44, bottom: 44 },
      xAxis: { type: 'category', data: replay.dates, ...xBase },
      yAxis: [
        {
          type: 'value',
          name: 'DD %',
          nameGap: 8,
          nameTextStyle: { color: t.neg, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          max: 0,
          ...yRight,
          axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` },
        },
        {
          type: 'value',
          name: '^VIX',
          nameGap: 8,
          nameTextStyle: { color: t.pos, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          ...yLeft,
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: 0 },
        getMinimalDataZoom(theme, 0),
      ],
      series: [
        {
          name: 'Underwater Drawdown (%)',
          type: 'line',
          yAxisIndex: 0,
          data: replay.drawdownPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.neg, width: 1.5 },
          areaStyle: { color: theme === 'dark' ? 'rgba(240,68,82,0.16)' : 'rgba(201,42,62,0.12)' },
        },
        {
          name: '^VIX Close',
          type: 'line',
          yAxisIndex: 1,
          data: replay.vixSeries.map((v) => (v !== null ? Number(v.toFixed(2)) : null)),
          showSymbol: false,
          lineStyle: { color: t.pos, width: 1.3 },
        },
      ],
    };
  }, [replay, t, xBase, yRight, yLeft, theme]);

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)]">
      {/* Episode Pills & Custom Date Window */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] px-3 py-1.5 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-1">
          {CANONICAL_CRISES.map((ep) => (
            <button
              key={ep.id}
              type="button"
              onClick={() => {
                setStartDraft(ep.start);
                setEndDraft(ep.end);
                onSelectCrisis(ep.id);
              }}
              className={`h-[22px] rounded-[2px] border px-2 cursor-pointer transition-colors ${
                activeCrisisId === ep.id
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {ep.shortLabel}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="date"
            value={startDraft}
            onChange={(e) => setStartDraft(e.target.value)}
            aria-label="Crisis start date"
            className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
          />
          <span className="text-[var(--text-muted)]">→</span>
          <input
            type="date"
            value={endDraft}
            onChange={(e) => setEndDraft(e.target.value)}
            aria-label="Crisis end date"
            className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
          />
          <button
            type="button"
            onClick={() => {
              if (startDraft < endDraft) {
                onSelectCrisis('custom', { start: startDraft, end: endDraft });
              }
            }}
            className="h-[22px] rounded-[2px] border border-[var(--series-4)]/50 bg-[var(--accent-cyan-soft)] px-2 text-[10px] font-medium text-[var(--series-4)] hover:bg-[var(--series-4)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-panel)] px-3 py-1.5 font-mono text-[10px]">
        <div className="text-[11px] font-sans text-[var(--text-secondary)] max-w-xl">
          {activeEpisode ? activeEpisode.description : `Custom replay window ${customWindow.start} to ${customWindow.end}`}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">VIX-β (γ)</span>
            <input
              type="range"
              min={0.2}
              max={1.5}
              step={0.05}
              value={vixBeta}
              onChange={(e) => setVixBeta(Number(e.target.value))}
              className="w-24 cursor-pointer"
            />
            <span className="tabular-nums font-medium text-[var(--series-4)] w-8">{vixBeta.toFixed(2)}</span>
          </label>
          <SegmentedControl
            size="xs"
            options={DECAY_MODES}
            value={mode}
            onChange={setMode}
            ariaLabel="Option maturity mode"
          />
        </div>
      </div>

      {stressLoading && !replay && (
        <TerminalSkeleton label="Fetching historical crisis tape for book underlyings" />
      )}

      {replay && (
        <>
          <KpiStrip
            items={[
              { label: 'Max Drawdown', value: fmtPctPt(replay.maxDrawdownPct, 2), tone: 'negative' },
              { label: 'Worst Day P&L', value: fmtUsd(replay.worstDayPnL), tone: 'negative', sub: replay.worstDayDate },
              { label: 'Days to Trough', value: `${replay.daysToTrough}d`, sub: `${replay.dates.length} sessions` },
              { label: 'End-of-Window P&L', value: fmtUsd(replay.endPnL), tone: replay.endPnL >= 0 ? 'positive' : 'negative', sub: fmtPctPt(replay.endPnLPct, 2, true) },
              {
                label: 'Backfilled Assets',
                value: `${replay.backfilledSymbols.length}`,
                tone: replay.backfilledSymbols.length > 0 ? 'amber' : 'positive',
                sub: replay.backfilledSymbols.length > 0 ? replay.backfilledSymbols.join(', ') : 'All LIVE history',
              },
            ]}
          />

          <Panel title="Crisis Cumulative Return Path" subtitle="Day-0 indexed portfolio replay vs. ^GSPC benchmark (synchronized)">
            <SyncedChart option={pnlOption} height={240} syncGroup={MASTER_SYNC_GROUP} testId="crisis-pnl-chart" />
          </Panel>
          <Panel title="Underwater Drawdown & ^VIX Regime" subtitle="Synchronized peak-to-trough portfolio loss and implied volatility spike">
            <SyncedChart option={ddVixOption} height={235} syncGroup={MASTER_SYNC_GROUP} testId="crisis-dd-vix-chart" />
          </Panel>

          <Panel title="Position Crisis Attribution" subtitle="Per-leg entry value, trough impact, worst single session & data provenance">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-2.5 font-medium">Position</th>
                    <th className="px-2.5 font-medium">Provenance</th>
                    <th className="px-2.5 font-medium text-right">Entry Val</th>
                    <th className="px-2.5 font-medium text-right">Trough Val</th>
                    <th className="px-2.5 font-medium text-right">Worst Day</th>
                    <th className="px-2.5 font-medium text-right">End P&L</th>
                    <th className="px-2.5 font-medium text-right">End %</th>
                  </tr>
                </thead>
                <tbody>
                  {replay.attributions.map((row) => (
                    <tr key={row.id} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40">
                      <td className="px-2.5 font-semibold text-[var(--text-primary)] whitespace-nowrap">{row.label}</td>
                      <td className="px-2.5 whitespace-nowrap">
                        {row.provenance === 'LIVE' ? (
                          <StatusPill variant="live">LIVE</StatusPill>
                        ) : (
                          <StatusPill variant="proxy">
                            PROXY BACKFILLED {row.betaUsed !== undefined ? `(β=${fmtNum(row.betaUsed, 2)})` : ''}
                          </StatusPill>
                        )}
                      </td>
                      <td className="px-2.5 text-right text-[var(--text-secondary)]">{fmtUsd(row.entryValue)}</td>
                      <td className="px-2.5 text-right text-[var(--text-secondary)]">{fmtUsd(row.troughValue)}</td>
                      <td className={`px-2.5 text-right ${row.worstDayPnL < 0 ? 'text-[var(--neg)]' : 'text-[var(--text-primary)]'}`}>
                        {fmtUsd(row.worstDayPnL)}
                      </td>
                      <td className={`px-2.5 text-right ${row.endPnL >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {fmtUsd(row.endPnL)}
                      </td>
                      <td className={`px-2.5 text-right ${row.endPnLPct >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {fmtPctPt(row.endPnLPct, 2, true)}
                      </td>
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
