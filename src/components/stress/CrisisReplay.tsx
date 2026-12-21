import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import type { PortfolioPosition, StressApiResponse, ThemeMode } from '../../lib/quant/types';
import { CANONICAL_CRISES, runHistoricalCrisisReplay } from '../../lib/quant/stress';
import { MASTER_SYNC_GROUP, SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { baseAxisStyle, baseTooltipStyle, fmtNum, getChartPalette } from '../../lib/format';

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

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

  const activeEpisode = CANONICAL_CRISES.find((c) => c.id === activeCrisisId);

  const replay = useMemo(() => {
    if (!stressData || stressData.crisisDates.length < 2 || positions.length === 0) return null;
    return runHistoricalCrisisReplay(positions, stressData, { vixBeta, mode });
  }, [positions, stressData, vixBeta, mode]);

  const pnlOption = useMemo<EChartsCoreOption>(() => {
    if (!replay) return {};
    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? `${v.toFixed(2)}%` : String(v ?? '—')),
      },
      grid: { left: 56, right: 16, top: 46, bottom: 26 },
      xAxis: { type: 'category', data: replay.dates, ...axis },
      yAxis: {
        type: 'value',
        name: 'Cum %',
        nameGap: 10,
        nameTextStyle: { color: p.axis, fontSize: 9 },
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` },
      },
      series: [
        {
          name: 'Portfolio Cum P&L (%)',
          type: 'line',
          data: replay.cumPnLPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: p.amber, width: 2 },
        },
        {
          name: '^GSPC Benchmark (%)',
          type: 'line',
          data: replay.benchmarkCumPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: p.cyan, width: 1.5, type: 'dashed' },
        },
      ],
    };
  }, [replay, p, axis, tooltip]);

  const ddVixOption = useMemo<EChartsCoreOption>(() => {
    if (!replay) return {};
    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: { ...tooltip, trigger: 'axis' },
      grid: { left: 56, right: 50, top: 46, bottom: 48 },
      xAxis: { type: 'category', data: replay.dates, ...axis },
      yAxis: [
        {
          type: 'value',
          name: 'DD %',
          nameGap: 10,
          nameTextStyle: { color: p.rose, fontSize: 9 },
          max: 0,
          ...axis,
          axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${v.toFixed(1)}%` },
        },
        {
          type: 'value',
          name: '^VIX',
          nameGap: 10,
          nameTextStyle: { color: p.emerald, fontSize: 9 },
          ...axis,
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: 0 },
        { type: 'slider', xAxisIndex: 0, height: 18, bottom: 6, borderColor: p.grid },
      ],
      series: [
        {
          name: 'Underwater Drawdown (%)',
          type: 'line',
          yAxisIndex: 0,
          data: replay.drawdownPct.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: p.rose, width: 1.5 },
          areaStyle: { color: theme === 'dark' ? 'rgba(244,63,94,0.18)' : 'rgba(190,18,60,0.14)' },
        },
        {
          name: '^VIX Close',
          type: 'line',
          yAxisIndex: 1,
          data: replay.vixSeries.map((v) => (v !== null ? Number(v.toFixed(2)) : null)),
          showSymbol: false,
          lineStyle: { color: p.emerald, width: 1.3 },
        },
      ],
    };
  }, [replay, p, axis, tooltip, theme]);

  return (
    <div className="flex flex-col gap-2">
      {/* Episode Pills & Custom Date Window */}
      <div className="flex flex-wrap items-center justify-between gap-2 border t-border t-surface px-3 py-2 font-mono text-[10px]">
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
              className={`num rounded-sm border px-2 py-1 cursor-pointer transition-colors ${
                activeCrisisId === ep.id
                  ? 'border-[var(--accent-amber)] bg-[var(--accent-amber)] text-slate-950 font-semibold'
                  : 't-border t-surface-alt t-text hover:border-[var(--accent-amber)]'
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
            className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
          />
          <span className="t-text-muted">→</span>
          <input
            type="date"
            value={endDraft}
            onChange={(e) => setEndDraft(e.target.value)}
            aria-label="Crisis end date"
            className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
          />
          <button
            type="button"
            onClick={() => {
              if (startDraft < endDraft) {
                onSelectCrisis('custom', { start: startDraft, end: endDraft });
              }
            }}
            className="rounded-sm border border-[var(--accent-cyan)] px-2 py-0.5 text-[10px] text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-slate-950 cursor-pointer"
          >
            Apply
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border t-border t-surface px-3 py-1.5 font-mono text-[10px]">
        <div className="text-[11px] t-text-secondary max-w-xl">
          {activeEpisode ? activeEpisode.description : `Custom replay window ${customWindow.start} to ${customWindow.end}`}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <span className="t-text-muted">VIX-β (γ):</span>
            <input type="range" min={0.2} max={1.5} step={0.05} value={vixBeta} onChange={(e) => setVixBeta(Number(e.target.value))} className="w-24 accent-[var(--accent-cyan)] cursor-pointer" />
            <span className="num text-[var(--accent-cyan)] w-8">{vixBeta.toFixed(2)}</span>
          </label>
          <div className="flex items-center gap-1">
            <ToggleChip active={mode === 'frozen'} onClick={() => setMode('frozen')}>Frozen Maturity</ToggleChip>
            <ToggleChip active={mode === 'rolling'} onClick={() => setMode('rolling')}>Rolling Decay</ToggleChip>
          </div>
        </div>
      </div>

      {stressLoading && !replay && (
        <div className="p-8 text-center font-mono text-xs t-text-muted border t-border t-surface">
          Fetching historical crisis tape for book underlyings...
        </div>
      )}

      {replay && (
        <>
          <div className="border t-border t-surface">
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
          </div>

          <div className="flex flex-col gap-2">
            <Panel title="Crisis Cumulative Return Path" subtitle="Day-0 indexed portfolio replay vs. ^GSPC benchmark (synchronized)">
              <SyncedChart option={pnlOption} height={240} syncGroup={MASTER_SYNC_GROUP} testId="crisis-pnl-chart" />
            </Panel>
            <Panel title="Underwater Drawdown & ^VIX Regime" subtitle="Synchronized peak-to-trough portfolio loss and implied volatility spike">
              <SyncedChart option={ddVixOption} height={230} syncGroup={MASTER_SYNC_GROUP} testId="crisis-dd-vix-chart" />
            </Panel>
          </div>

          <Panel title="Position Crisis Attribution" subtitle="Per-leg entry value, trough impact, worst single session & data provenance">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2 py-1">Position</th>
                    <th className="px-2 py-1">Provenance</th>
                    <th className="px-2 py-1 text-right">Entry Val</th>
                    <th className="px-2 py-1 text-right">Trough Val</th>
                    <th className="px-2 py-1 text-right">Worst Day</th>
                    <th className="px-2 py-1 text-right">End P&L</th>
                    <th className="px-2 py-1 text-right">End %</th>
                  </tr>
                </thead>
                <tbody>
                  {replay.attributions.map((row) => (
                    <tr key={row.id} className="border-b t-border last:border-b-0">
                      <td className="px-2 py-1 num font-semibold t-text whitespace-nowrap">{row.label}</td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {row.provenance === 'LIVE' ? (
                          <span className="num text-[9px] font-semibold px-1.5 py-0.5 rounded-sm border border-[var(--accent-emerald)]/50 text-[var(--accent-emerald)]">
                            LIVE
                          </span>
                        ) : (
                          <span className="num text-[9px] font-semibold px-1.5 py-0.5 rounded-sm border border-[var(--accent-amber)]/60 bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]">
                            PROXY BACKFILLED {row.betaUsed !== undefined ? `(β=${fmtNum(row.betaUsed, 2)})` : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1 text-right num t-text-secondary">{fmtUsd(row.entryValue)}</td>
                      <td className="px-2 py-1 text-right num t-text-secondary">{fmtUsd(row.troughValue)}</td>
                      <td className={`px-2 py-1 text-right num ${row.worstDayPnL < 0 ? 'text-[var(--accent-rose)]' : 't-text'}`}>
                        {fmtUsd(row.worstDayPnL)}
                      </td>
                      <td className={`px-2 py-1 text-right num ${row.endPnL >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtUsd(row.endPnL)}
                      </td>
                      <td className={`px-2 py-1 text-right num ${row.endPnLPct >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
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
