import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { EChartsOption } from 'echarts';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import {
  computeAttribution,
  computeBlotterStats,
  computeTradeExcursion,
  type BlotterAttributionDimension,
  type EnrichedTrade,
  type MtmSymbolPayload,
} from '../../lib/quant/blotter';
import type { ThemeMode } from '../../lib/quant/types';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { TerminalGrid, TerminalPanel } from '../ui/TerminalPanel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusPill } from '../ui/StatusPill';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SyncedChart } from '../charts/SyncedChart';
import {
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getTerminalChartBase,
} from '../../lib/charts/terminal-theme';
import { fmtNum, fmtPct } from '../../lib/format';

interface BlotterWorkspaceProps {
  theme: ThemeMode;
}

const ATTR_OPTS: { value: BlotterAttributionDimension; label: string }[] = [
  { value: 'regime', label: 'Regime' },
  { value: 'source', label: 'Source' },
  { value: 'tag', label: 'Tag' },
];

const STATUS_OPTS: { value: 'ALL' | 'OPEN' | 'CLOSED'; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'OPEN', label: 'Open' },
  { value: 'CLOSED', label: 'Closed' },
];

function fmtUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export const BlotterWorkspace: React.FC<BlotterWorkspaceProps> = ({ theme }) => {
  const {
    trades,
    symbol,
    history,
    loadSampleBlotter,
    clearBlotter,
    deleteBlotterTrade,
    closeBlotterTrade,
    updateBlotterTrade,
    openLogTradeModal,
    setWorkspace,
    setSymbol,
    setCopilotOpen,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      trades: s.blotterTrades,
      symbol: s.symbol,
      history: s.history,
      loadSampleBlotter: s.loadSampleBlotter,
      clearBlotter: s.clearBlotter,
      deleteBlotterTrade: s.deleteBlotterTrade,
      closeBlotterTrade: s.closeBlotterTrade,
      updateBlotterTrade: s.updateBlotterTrade,
      openLogTradeModal: s.openLogTradeModal,
      setWorkspace: s.setWorkspace,
      setSymbol: s.setSymbol,
      setCopilotOpen: s.setCopilotOpen,
      setToast: s.setToast,
    })),
  );

  const [mtmMap, setMtmMap] = useState<Record<string, MtmSymbolPayload>>({});
  const [mtmLoading, setMtmLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [attrDim, setAttrDim] = useState<BlotterAttributionDimension>('regime');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [initialCapital, setInitialCapital] = useState(100_000);
  const [closingTradeId, setClosingTradeId] = useState<string | null>(null);
  const [exitPriceInput, setExitPriceInput] = useState('');
  const [exitDateInput, setExitDateInput] = useState(() => new Date().toISOString().slice(0, 10));

  const fetchMtm = useCallback(async () => {
    if (trades.length === 0) {
      setMtmMap({});
      return;
    }
    setMtmLoading(true);
    try {
      const res = await fetch('/api/market/blotter-mtm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: trades.map((t) => ({ symbol: t.symbol, fromDate: t.entryDate })),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: Record<string, MtmSymbolPayload> };
        if (data.items) setMtmMap(data.items);
      }
    } catch {
      // Non-fatal: MTM_ONLY fallback remains active
    } finally {
      setMtmLoading(false);
    }
  }, [trades]);

  useEffect(() => {
    void fetchMtm();
  }, [fetchMtm]);

  const enrichedAll = useMemo<EnrichedTrade[]>(() => {
    return trades.map((t) => computeTradeExcursion(t, mtmMap[t.symbol.toUpperCase()]));
  }, [trades, mtmMap]);

  const filtered = useMemo(() => {
    if (statusFilter === 'ALL') return enrichedAll;
    return enrichedAll.filter((e) => e.trade.status === statusFilter);
  }, [enrichedAll, statusFilter]);

  const stats = useMemo(
    () => computeBlotterStats(filtered, initialCapital),
    [filtered, initialCapital],
  );

  const attribution = useMemo(
    () => computeAttribution(filtered, attrDim),
    [filtered, attrDim],
  );

  const selectedTrade = useMemo(() => {
    if (selectedId) {
      const hit = enrichedAll.find((e) => e.trade.id === selectedId);
      if (hit) return hit;
    }
    return filtered[0] ?? enrichedAll[0] ?? null;
  }, [selectedId, enrichedAll, filtered]);

  const tokens = TERMINAL_TOKENS[theme];

  const kpiCells: {
    label: string;
    value: string;
    sub: string;
    tone: 'default' | 'pos' | 'neg' | 'warn' | 'accent';
  }[] = [
    {
      label: 'Net P&L',
      value: fmtUsd(stats.netPnl),
      sub: `Real ${fmtUsd(stats.realizedPnl)} · Open ${fmtUsd(stats.openPnl)}`,
      tone: stats.netPnl > 0 ? 'pos' : stats.netPnl < 0 ? 'neg' : 'default',
    },
    {
      label: 'Win Rate',
      value: stats.winRate !== null ? fmtPct(stats.winRate, 1) : '—',
      sub: `${stats.winCount}W / ${stats.lossCount}L (${stats.closedCount} closed)`,
      tone: stats.winRate !== null && stats.winRate >= 0.5 ? 'pos' : stats.winRate !== null ? 'warn' : 'default',
    },
    {
      label: 'Profit Factor',
      value: stats.profitFactor !== null ? fmtNum(stats.profitFactor, 2) : '—',
      sub: stats.lossCount === 0 && stats.winCount > 0 ? 'Zero losses (∞)' : `Fees $${fmtNum(stats.totalFees, 0)}`,
      tone: stats.profitFactor !== null && stats.profitFactor >= 1.5 ? 'pos' : stats.profitFactor !== null && stats.profitFactor < 1 ? 'neg' : 'default',
    },
    {
      label: 'Expectancy (R)',
      value: stats.expectancyR !== null ? `${stats.expectancyR >= 0 ? '+' : ''}${fmtNum(stats.expectancyR, 2)}R` : '—',
      sub: stats.expectancyDollar !== null ? `${fmtUsd(stats.expectancyDollar)} / trade` : 'Needs 1R stop',
      tone: stats.expectancyR !== null && stats.expectancyR > 0 ? 'pos' : stats.expectancyR !== null && stats.expectancyR < 0 ? 'neg' : 'default',
    },
    {
      label: 'Empirical Kelly',
      value: stats.empiricalKelly !== null ? fmtPct(stats.empiricalKelly, 1) : '—',
      sub: stats.tradeSharpe !== null ? `Sharpe ${fmtNum(stats.tradeSharpe, 2)}` : 'Needs W & L',
      tone: stats.empiricalKelly !== null && stats.empiricalKelly > 0 ? 'accent' : stats.empiricalKelly !== null ? 'neg' : 'default',
    },
    {
      label: 'Avg Edge Ratio',
      value: stats.avgEdgeRatio !== null ? fmtNum(stats.avgEdgeRatio, 2) : '—',
      sub: stats.avgCaptureEfficiency !== null ? `Capture ${fmtPct(stats.avgCaptureEfficiency, 0)}` : `Max DD ${fmtPct(stats.maxDrawdownPct, 1)}`,
      tone: stats.avgEdgeRatio !== null && stats.avgEdgeRatio >= 1.5 ? 'pos' : 'default',
    },
  ];

  // 1. Equity Curve & Underwater Drawdown Chart
  const equityOption = useMemo<EChartsOption>(() => {
    const base = getTerminalChartBase(theme);
    const dates = stats.equityCurve.map((p) => p.date);
    const eq = stats.equityCurve.map((p) => Number(p.equity.toFixed(2)));
    const dd = stats.equityCurve.map((p) => Number((p.drawdownPct * 100).toFixed(2)));
    return {
      ...base,
      animation: false,
      grid: [
        { left: 56, right: 20, top: 26, height: '48%' },
        { left: 56, right: 20, top: '69%', height: '21%' },
      ],
      legend: { top: 2, right: 12, textStyle: { color: tokens.textSecondary, fontSize: 10, fontFamily: 'IBM Plex Mono' } },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tokens.bgElevated,
        borderColor: tokens.borderStrong,
        borderWidth: 1,
        textStyle: { color: tokens.textPrimary, fontSize: 10, fontFamily: 'IBM Plex Mono' },
        formatter: buildTerminalTooltip(theme) as never,
      },
      xAxis: [
        { type: 'category', data: dates, gridIndex: 0, axisLabel: { show: false }, axisLine: { lineStyle: { color: tokens.borderStrong } } },
        { type: 'category', data: dates, gridIndex: 1, axisLabel: { color: tokens.textMuted, fontSize: 9, fontFamily: 'IBM Plex Mono' }, axisLine: { lineStyle: { color: tokens.borderStrong } } },
      ],
      yAxis: [
        { type: 'value', scale: true, gridIndex: 0, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9, fontFamily: 'IBM Plex Mono' } },
        { type: 'value', max: 0, gridIndex: 1, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9, fontFamily: 'IBM Plex Mono', formatter: '{value}%' } },
      ],
      series: [
        {
          name: 'Equity ($)',
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: eq,
          showSymbol: true,
          symbolSize: 4,
          lineStyle: { color: tokens.series[0], width: 2 },
          itemStyle: { color: tokens.series[0] },
        },
        {
          name: 'Drawdown (%)',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: dd,
          showSymbol: false,
          lineStyle: { color: tokens.neg, width: 1.5 },
          areaStyle: { color: tokens.neg, opacity: 0.18 },
        },
      ],
    };
  }, [stats.equityCurve, theme, tokens]);

  // 2. MAE% vs Return% Scatter
  const maeOption = useMemo<EChartsOption>(() => {
    const base = getTerminalChartBase(theme);
    const pts = filtered.map((e) => ({
      value: [Number((Math.abs(e.maePct) * 100).toFixed(2)), Number((e.returnPct * 100).toFixed(2))],
      name: `${e.trade.symbol} (${e.trade.direction})`,
      itemStyle: { color: e.netPnl >= 0 ? tokens.pos : tokens.neg },
    }));
    return {
      ...base,
      animation: false,
      grid: { left: 46, right: 16, top: 24, bottom: 32 },
      tooltip: {
        trigger: 'item',
        backgroundColor: tokens.bgElevated,
        borderColor: tokens.borderStrong,
        borderWidth: 1,
        textStyle: { color: tokens.textPrimary, fontSize: 10, fontFamily: 'IBM Plex Mono' },
        formatter: (p: unknown) => {
          const item = p as { name?: string; value?: [number, number] };
          return `${item.name ?? ''}<br/>|MAE|: ${item.value?.[0] ?? 0}% · Ret: ${item.value?.[1] ?? 0}%`;
        },
      },
      xAxis: { type: 'value', name: '|MAE| %', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: tokens.textMuted, fontSize: 9 }, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9 } },
      yAxis: { type: 'value', name: 'Ret %', nameTextStyle: { color: tokens.textMuted, fontSize: 9 }, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9 } },
      series: [{ type: 'scatter', symbolSize: 9, data: pts }],
    };
  }, [filtered, theme, tokens]);

  // 3. MFE% vs Return% Scatter
  const mfeOption = useMemo<EChartsOption>(() => {
    const base = getTerminalChartBase(theme);
    const pts = filtered.map((e) => ({
      value: [Number((e.mfePct * 100).toFixed(2)), Number((e.returnPct * 100).toFixed(2))],
      name: `${e.trade.symbol} (${e.trade.direction})`,
      itemStyle: { color: e.netPnl >= 0 ? tokens.pos : tokens.neg },
    }));
    return {
      ...base,
      animation: false,
      grid: { left: 46, right: 16, top: 24, bottom: 32 },
      tooltip: {
        trigger: 'item',
        backgroundColor: tokens.bgElevated,
        borderColor: tokens.borderStrong,
        borderWidth: 1,
        textStyle: { color: tokens.textPrimary, fontSize: 10, fontFamily: 'IBM Plex Mono' },
        formatter: (p: unknown) => {
          const item = p as { name?: string; value?: [number, number] };
          return `${item.name ?? ''}<br/>MFE: ${item.value?.[0] ?? 0}% · Ret: ${item.value?.[1] ?? 0}%`;
        },
      },
      xAxis: { type: 'value', name: 'MFE %', nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: tokens.textMuted, fontSize: 9 }, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9 } },
      yAxis: { type: 'value', name: 'Ret %', nameTextStyle: { color: tokens.textMuted, fontSize: 9 }, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9 } },
      series: [{ type: 'scatter', symbolSize: 9, data: pts }],
    };
  }, [filtered, theme, tokens]);

  // 4. R-Multiple / Net P&L Histogram
  const histOption = useMemo<EChartsOption>(() => {
    const base = getTerminalChartBase(theme);
    const useR = filtered.some((e) => e.realizedR !== null);
    const vals = useR
      ? filtered.map((e) => e.realizedR).filter((v): v is number => v !== null && Number.isFinite(v))
      : filtered.map((e) => e.netPnl);
    const bins = useR
      ? ['-2R', '-1R', '0R', '+1R', '+2R', '+3R+']
      : ['<-1k', '-1k..0', '0..1k', '1k..2k', '>2k'];
    const counts = new Array(bins.length).fill(0) as number[];
    for (const v of vals) {
      if (useR) {
        if (v < -1.5) counts[0] += 1;
        else if (v < -0.5) counts[1] += 1;
        else if (v < 0.5) counts[2] += 1;
        else if (v < 1.5) counts[3] += 1;
        else if (v < 2.5) counts[4] += 1;
        else counts[5] += 1;
      } else {
        if (v < -1000) counts[0] += 1;
        else if (v < 0) counts[1] += 1;
        else if (v < 1000) counts[2] += 1;
        else if (v < 2000) counts[3] += 1;
        else counts[4] += 1;
      }
    }
    return {
      ...base,
      animation: false,
      grid: { left: 32, right: 12, top: 20, bottom: 26 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tokens.bgElevated,
        borderColor: tokens.borderStrong,
        borderWidth: 1,
        textStyle: { color: tokens.textPrimary, fontSize: 10, fontFamily: 'IBM Plex Mono' },
        formatter: buildTerminalTooltip(theme) as never,
      },
      xAxis: { type: 'category', data: bins, axisLabel: { color: tokens.textMuted, fontSize: 9, fontFamily: 'IBM Plex Mono' }, axisLine: { lineStyle: { color: tokens.borderStrong } } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: tokens.splitLine } }, axisLabel: { color: tokens.textMuted, fontSize: 9 } },
      series: [{
        type: 'bar',
        data: counts.map((c, idx) => ({
          value: c,
          itemStyle: { color: idx <= (useR ? 1 : 1) ? tokens.neg : tokens.pos },
        })),
      }],
    };
  }, [filtered, theme, tokens]);

  const handleOpenNewTrade = () => {
    const spot = history?.meta.regularMarketPrice ?? history?.bars.at(-1)?.splitAdjClose ?? 0;
    openLogTradeModal({
      symbol,
      direction: 'LONG',
      assetClass: 'EQUITY',
      quantity: 100,
      entryPrice: spot > 0 ? Number(spot.toFixed(2)) : undefined,
      sourceWorkspace: 'BLOTTER',
    });
  };

  const handleConfirmClose = (id: string) => {
    const px = Number(exitPriceInput);
    if (!Number.isFinite(px) || px <= 0) {
      setToast({ message: 'Enter a valid positive exit price.', tone: 'warn' });
      return;
    }
    closeBlotterTrade(id, px, exitDateInput);
    setClosingTradeId(null);
    setToast({ message: 'Trade closed and locked into realized P&L.', tone: 'success' });
  };

  return (
    <div className="flex flex-col min-h-full bg-[var(--bg-canvas)]">
      {/* Control Bar */}
      <div className="min-h-[36px] px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
            BLOTTER · Trade Journal &amp; MAE/MFE
          </span>
          <SegmentedControl
            options={STATUS_OPTS}
            value={statusFilter}
            onChange={setStatusFilter}
            size="sm"
            ariaLabel="Filter trades by status"
          />
          <label className="hidden sm:inline-flex items-center gap-1 font-mono text-[9px] text-[var(--text-muted)]">
            <span>CAP $</span>
            <input
              type="number"
              min={1000}
              step={10000}
              value={initialCapital}
              onChange={(e) => setInitialCapital(Math.max(1000, Number(e.target.value) || 100000))}
              className="w-20 h-[22px] px-1.5 bg-[var(--bg-control)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={handleOpenNewTrade}
            data-testid="blotter-log-trade-btn"
            className="h-[22px] px-2 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[#08090B] font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Plus className="h-3 w-3" />
            Log Trade
          </button>
          <button
            type="button"
            onClick={() => void fetchMtm()}
            disabled={mtmLoading || trades.length === 0}
            className="h-[22px] px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 font-mono text-[10px] uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${mtmLoading ? 'animate-spin' : ''}`} />
            MTM
          </button>
          <button
            type="button"
            onClick={loadSampleBlotter}
            data-testid="blotter-load-sample-btn"
            className="h-[22px] px-2 border border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] font-mono text-[10px] uppercase cursor-pointer"
          >
            Load Sample (8)
          </button>
          {trades.length > 0 && (
            <button
              type="button"
              onClick={clearBlotter}
              className="h-[22px] px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--neg)] hover:border-[var(--neg)] font-mono text-[10px] uppercase cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* 6-Cell KPI Strip */}
      <KpiStrip>
        {kpiCells.map((cell) => (
          <KpiCell key={cell.label} label={cell.label} value={cell.value} sub={cell.sub} tone={cell.tone} />
        ))}
      </KpiStrip>

      {trades.length === 0 ? (
        <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
          <div className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-primary)]">
            No Trades Logged in Blotter
          </div>
          <p className="text-[11px] text-[var(--text-muted)] max-w-md">
            Log a trade from any workspace (or via <span className="font-mono text-[var(--accent-primary)]">LOG AAPL LONG 100</span>) to capture an immutable Frozen Entry-State Snapshot, or load the 8-trade institutional sample journal.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadSampleBlotter}
              className="h-7 px-3 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-mono text-[10px] font-semibold uppercase cursor-pointer"
            >
              Load Sample Institutional Journal (8 Trades)
            </button>
            <button
              type="button"
              onClick={handleOpenNewTrade}
              className="h-7 px-3 border border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] font-mono text-[10px] uppercase cursor-pointer"
            >
              + Log Trade
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)] flex-1">
          {/* Left Main Column (xl:col-span-8) */}
          <div className="xl:col-span-8 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
            <TerminalPanel title="Cumulative Equity & Underwater Drawdown" subtitle={`Base $${initialCapital.toLocaleString()}`} className="bg-[var(--bg-panel)]">
              <div className="h-[250px] w-full">
                <SyncedChart option={equityOption} height={250} chartId="blotter-equity" exportTitle="Blotter Equity & Drawdown" syncGroup="master-sync" />
              </div>
            </TerminalPanel>

            <TerminalGrid cols="grid-cols-1 md:grid-cols-2">
              <TerminalPanel title="MAE% vs Return%" subtitle="Adverse excursion efficiency" className="bg-[var(--bg-panel)]">
                <div className="h-[190px] w-full">
                  <SyncedChart option={maeOption} height={190} chartId="blotter-mae" exportTitle="MAE vs Return" />
                </div>
              </TerminalPanel>
              <TerminalPanel title="MFE% vs Return%" subtitle="Favorable excursion capture" className="bg-[var(--bg-panel)]">
                <div className="h-[190px] w-full">
                  <SyncedChart option={mfeOption} height={190} chartId="blotter-mfe" exportTitle="MFE vs Return" />
                </div>
              </TerminalPanel>
            </TerminalGrid>

            <TerminalPanel
              title={`Trade Ledger (${filtered.length})`}
              subtitle="Click row to inspect frozen entry snapshot"
              className="bg-[var(--bg-panel)] flex-1"
            >
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[10px] font-mono tabular-nums">
                  <thead>
                    <tr className="h-7 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[9px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      <th className="px-2 text-left">Symbol</th>
                      <th className="px-1.5 text-left">Side</th>
                      <th className="px-1.5 text-left">Status</th>
                      <th className="px-1.5 text-right">Qty</th>
                      <th className="px-1.5 text-right">Entry</th>
                      <th className="px-1.5 text-right">Mark/Exit</th>
                      <th className="px-1.5 text-right">Net P&amp;L</th>
                      <th className="px-1.5 text-right">R</th>
                      <th className="px-1.5 text-right">MAE%</th>
                      <th className="px-1.5 text-right">MFE%</th>
                      <th className="px-1.5 text-left">Regime</th>
                      <th className="px-1.5 text-left">Basis</th>
                      <th className="px-2 text-right">Act</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((e) => {
                      const isSel = selectedTrade?.trade.id === e.trade.id;
                      const pnlCls = e.netPnl > 0 ? 'text-[var(--pos)]' : e.netPnl < 0 ? 'text-[var(--neg)]' : 'text-[var(--text-secondary)]';
                      return (
                        <React.Fragment key={e.trade.id}>
                          <tr
                            onClick={() => setSelectedId(e.trade.id)}
                            className={`h-7 border-b border-[var(--border-subtle)]/70 cursor-pointer transition-colors ${
                              isSel ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]'
                            }`}
                          >
                            <td className="px-2 font-semibold text-[var(--text-primary)] whitespace-nowrap">{e.trade.symbol}</td>
                            <td className={`px-1.5 whitespace-nowrap ${e.trade.direction === 'LONG' ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                              {e.trade.direction}
                            </td>
                            <td className="px-1.5 whitespace-nowrap">
                              <StatusPill tone={e.trade.status === 'OPEN' ? 'cached' : 'neutral'}>{e.trade.status}</StatusPill>
                            </td>
                            <td className="px-1.5 text-right text-[var(--text-secondary)]">{e.trade.quantity}</td>
                            <td className="px-1.5 text-right text-[var(--text-secondary)]">{fmtNum(e.trade.entryPrice, 2)}</td>
                            <td className="px-1.5 text-right text-[var(--text-primary)]">{fmtNum(e.markPrice, 2)}</td>
                            <td className={`px-1.5 text-right font-semibold ${pnlCls}`}>{fmtUsd(e.netPnl)}</td>
                            <td className={`px-1.5 text-right ${pnlCls}`}>{e.realizedR !== null ? `${e.realizedR >= 0 ? '+' : ''}${fmtNum(e.realizedR, 2)}` : '—'}</td>
                            <td className="px-1.5 text-right text-[var(--neg)]">{fmtPct(e.maePct, 1)}</td>
                            <td className="px-1.5 text-right text-[var(--pos)]">{fmtPct(e.mfePct, 1)}</td>
                            <td className="px-1.5 text-[var(--text-muted)] whitespace-nowrap">{e.trade.entrySnapshot.regimeLabel}</td>
                            <td className="px-1.5 whitespace-nowrap">
                              <span className={`text-[9px] ${e.dataBasis === 'OHLC_PATHWISE' ? 'text-[var(--pos)]' : 'text-[var(--warn)]'}`}>
                                {e.dataBasis === 'OHLC_PATHWISE' ? 'OHLC' : 'MTM-ONLY'}
                              </span>
                            </td>
                            <td className="px-2 text-right whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                              <div className="inline-flex items-center gap-1">
                                {e.trade.status === 'OPEN' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setClosingTradeId(e.trade.id);
                                      setExitPriceInput(String(Number(e.markPrice.toFixed(2))));
                                      setExitDateInput(new Date().toISOString().slice(0, 10));
                                    }}
                                    className="px-1 py-0.5 border border-[var(--accent-primary)]/50 text-[var(--accent-primary)] text-[9px] cursor-pointer hover:bg-[var(--accent-primary-soft)]"
                                  >
                                    Close
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => deleteBlotterTrade(e.trade.id)}
                                  aria-label={`Delete ${e.trade.symbol}`}
                                  className="text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          {closingTradeId === e.trade.id && (
                            <tr className="bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)]">
                              <td colSpan={13} className="px-3 py-1.5">
                                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                                  <span className="text-[var(--accent-primary)]">CLOSE {e.trade.symbol}:</span>
                                  <input
                                    type="number"
                                    step="any"
                                    value={exitPriceInput}
                                    onChange={(ev) => setExitPriceInput(ev.target.value)}
                                    className="w-24 h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] text-[var(--text-primary)] tabular-nums"
                                  />
                                  <input
                                    type="date"
                                    value={exitDateInput}
                                    onChange={(ev) => setExitDateInput(ev.target.value)}
                                    className="h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] text-[var(--text-primary)]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmClose(e.trade.id)}
                                    className="h-6 px-2 border border-[var(--pos)] bg-[var(--pos-soft)] text-[var(--pos)] uppercase cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setClosingTradeId(null)}
                                    className="h-6 px-2 border border-[var(--border-subtle)] text-[var(--text-muted)] uppercase cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </TerminalPanel>
          </div>

          {/* Right Inspector Column (xl:col-span-4) */}
          <div className="xl:col-span-4 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
            <TerminalPanel
              title="Frozen Entry-State & Thesis Inspector"
              subtitle={selectedTrade ? `${selectedTrade.trade.symbol} · ${selectedTrade.trade.entryDate}` : undefined}
              right={
                selectedTrade ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSymbol(selectedTrade.trade.symbol);
                      setWorkspace(selectedTrade.trade.sourceWorkspace);
                    }}
                    className="inline-flex items-center gap-0.5 font-mono text-[9px] uppercase text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    {selectedTrade.trade.sourceWorkspace}
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                ) : undefined
              }
              className="bg-[var(--bg-panel)]"
            >
              {selectedTrade ? (
                <div className="p-2.5 space-y-2.5">
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                    {[
                      ['Entry Regime', selectedTrade.trade.entrySnapshot.regimeLabel],
                      ['RV21 (Entry)', selectedTrade.trade.entrySnapshot.rv21 !== null ? fmtPct(selectedTrade.trade.entrySnapshot.rv21, 1) : '—'],
                      ['GARCH Vol', selectedTrade.trade.entrySnapshot.garchVol !== null ? fmtPct(selectedTrade.trade.entrySnapshot.garchVol, 1) : '—'],
                      ['ATM IV / VRP', `${selectedTrade.trade.entrySnapshot.atmIv !== null ? fmtPct(selectedTrade.trade.entrySnapshot.atmIv, 1) : '—'} / ${selectedTrade.trade.entrySnapshot.vrpVolPts !== null ? `${fmtNum(selectedTrade.trade.entrySnapshot.vrpVolPts, 1)}v` : '—'}`],
                      ['γ-Flip Dist', selectedTrade.trade.entrySnapshot.distToFlipPct !== null ? fmtPct(selectedTrade.trade.entrySnapshot.distToFlipPct, 2, true) : '—'],
                      ['β63 / R²', `${selectedTrade.trade.entrySnapshot.beta63 !== null ? fmtNum(selectedTrade.trade.entrySnapshot.beta63, 2) : '—'} / ${selectedTrade.trade.entrySnapshot.rSquared63 !== null ? fmtNum(selectedTrade.trade.entrySnapshot.rSquared63, 2) : '—'}`],
                      ['EVT VaR 99%', selectedTrade.trade.entrySnapshot.evtVar99Daily !== null ? fmtPct(selectedTrade.trade.entrySnapshot.evtVar99Daily, 2) : '—'],
                      ['Hold / Edge', `${selectedTrade.holdingDays}d / ${selectedTrade.edgeRatio !== null ? fmtNum(selectedTrade.edgeRatio, 2) : '—'}`],
                    ].map(([k, v]) => (
                      <div key={k} className="px-2 py-1 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                        <div className="text-[8px] uppercase tracking-[0.06em] text-[var(--text-muted)]">{k}</div>
                        <div className="text-[10px] font-semibold text-[var(--text-primary)] tabular-nums">{v}</div>
                      </div>
                    ))}
                  </div>

                  {selectedTrade.trade.entrySnapshot.headlineNote && (
                    <div className="px-2 py-1 border border-[var(--accent-primary)]/40 bg-[var(--accent-primary-soft)] font-mono text-[9px] text-[var(--accent-primary)]">
                      {selectedTrade.trade.entrySnapshot.headlineNote}
                    </div>
                  )}

                  <div>
                    <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1">
                      Entry Thesis
                    </div>
                    <div className="text-[11px] leading-snug text-[var(--text-secondary)] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-2">
                      {selectedTrade.trade.thesis || 'No thesis recorded.'}
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1">
                      Post-Mortem Review (Editable)
                    </div>
                    <textarea
                      value={selectedTrade.trade.postMortem}
                      onChange={(e) => updateBlotterTrade(selectedTrade.trade.id, { postMortem: e.target.value })}
                      rows={3}
                      placeholder="Record execution lessons, regime adherence, exit discipline..."
                      className="w-full px-2 py-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-sans text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>

                  {selectedTrade.trade.copilotMemo && (
                    <div>
                      <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--accent-primary)] mb-1">
                        Attached Co-Pilot Note
                      </div>
                      <div className="text-[10px] leading-snug text-[var(--text-secondary)] bg-[var(--bg-canvas)] border border-[var(--accent-primary)]/30 p-2 max-h-28 overflow-y-auto whitespace-pre-wrap">
                        {selectedTrade.trade.copilotMemo}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSymbol(selectedTrade.trade.symbol);
                      setCopilotOpen(true);
                    }}
                    className="w-full h-7 border border-[var(--border-strong)] bg-[var(--bg-control)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] font-mono text-[10px] uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                    Ask Co-Pilot About {selectedTrade.trade.symbol}
                  </button>
                </div>
              ) : null}
            </TerminalPanel>

            <TerminalPanel
              title="Performance Attribution"
              right={
                <SegmentedControl
                  options={ATTR_OPTS}
                  value={attrDim}
                  onChange={setAttrDim}
                  size="sm"
                  ariaLabel="Attribution dimension"
                />
              }
              className="bg-[var(--bg-panel)]"
            >
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[10px] font-mono tabular-nums">
                  <thead>
                    <tr className="h-6 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[9px] uppercase text-[var(--text-muted)]">
                      <th className="px-2 text-left">Bucket</th>
                      <th className="px-1.5 text-right">N</th>
                      <th className="px-1.5 text-right">Win%</th>
                      <th className="px-1.5 text-right">Avg R</th>
                      <th className="px-2 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attribution.map((b) => (
                      <tr key={b.key} className="h-6 border-b border-[var(--border-subtle)]/60 last:border-b-0">
                        <td className="px-2 text-[var(--text-primary)]">{b.label}</td>
                        <td className="px-1.5 text-right text-[var(--text-secondary)]">{b.count}</td>
                        <td className="px-1.5 text-right text-[var(--text-secondary)]">{b.winRate !== null ? fmtPct(b.winRate, 0) : '—'}</td>
                        <td className="px-1.5 text-right text-[var(--text-secondary)]">{b.avgR !== null ? `${b.avgR >= 0 ? '+' : ''}${fmtNum(b.avgR, 2)}` : '—'}</td>
                        <td className={`px-2 text-right font-semibold ${b.netPnl > 0 ? 'text-[var(--pos)]' : b.netPnl < 0 ? 'text-[var(--neg)]' : 'text-[var(--text-secondary)]'}`}>
                          {fmtUsd(b.netPnl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </TerminalPanel>

            <TerminalPanel title="Outcome Distribution" subtitle="Realized R-Multiples / Net P&L" className="bg-[var(--bg-panel)]">
              <div className="h-[175px] w-full">
                <SyncedChart option={histOption} height={175} chartId="blotter-hist" exportTitle="Blotter Outcome Distribution" />
              </div>
            </TerminalPanel>
          </div>
        </div>
      )}

      <EquationDrawer
        title="Trade Analytics & Pathwise Excursion Equations"
        equations={[
          {
            label: 'Pathwise Excursion (LONG)',
            latex: '\\mathrm{MAE}_{L} = \\min_{t \\in [t_0, t_1]} (L_t - P_0) Q, \\quad \\mathrm{MFE}_{L} = \\max_{t \\in [t_0, t_1]} (H_t - P_0) Q',
            note: 'For SHORT positions: adverse excursion uses bar highs (P_0 - H_t)Q and favorable uses bar lows (P_0 - L_t)Q.',
          },
          {
            label: 'Edge Ratio & Capture Efficiency',
            latex: 'E_{\\text{ratio}} = \\frac{\\mathrm{MFE}}{|\\mathrm{MAE}|}, \\quad \\eta_{\\text{cap}} = \\frac{\\mathrm{PnL}_{\\text{net}}}{\\mathrm{MFE}}',
            note: 'Measures reward-to-adverse path quality and share of peak unrealized gain harvested.',
          },
          {
            label: 'Expectancy & Empirical Kelly',
            latex: 'E = p\\,\\bar{W} + q\\,\\bar{L}, \\quad f^* = p - \\frac{q}{b}, \\quad b = \\frac{\\bar{W}}{|\\bar{L}|}',
            note: 'Closed-trade empirical fraction assuming stationary payoff ratio b; Profit Factor is undefined (—) when zero losses occur.',
          },
        ]}
      />
    </div>
  );
};
