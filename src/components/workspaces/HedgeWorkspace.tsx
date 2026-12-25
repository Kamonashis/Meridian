import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { Play, RotateCcw, ArrowRightLeft } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type {
  EquationItem,
  HistoryResponse,
  Interval,
  OptionsResponse,
  ThemeMode,
} from '../../lib/quant/types';
import {
  buildHedgePresetLegs,
  runHedgeMonteCarloAsync,
  runHistoricalHedgeReplay,
  type HedgeLeg,
  type HedgeMonteCarloResult,
  type HedgePathRun,
  type HedgePresetKey,
  type HorseraceSummaryRow,
  type IvPathMode,
  type RebalanceRuleId,
  type SimulationDynamics,
} from '../../lib/quant/hedge';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import {
  MASTER_SYNC_GROUP,
  SyncedChart,
} from '../charts/SyncedChart';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalChartBase,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { fmtNum, fmtPct, fmtPrice } from '../../lib/format';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { TerminalGrid, TerminalPanel } from '../ui/TerminalPanel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { StatusPill } from '../ui/StatusPill';
import { EquationDrawer } from '../terminal/EquationDrawer';

interface HedgeWorkspaceProps {
  history: HistoryResponse;
  options: OptionsResponse | null;
  theme: ThemeMode;
  interval: Interval;
}

const PRESET_OPTIONS: { key: HedgePresetKey; label: string }[] = [
  { key: 'long_atm_straddle', label: 'Long ATM Straddle' },
  { key: 'short_25d_strangle', label: 'Short 25D Strangle' },
  { key: 'delta_neutral_25d_rr', label: '25D Risk Reversal' },
  { key: 'jade_lizard', label: 'Jade Lizard' },
  { key: 'long_atm_call', label: 'Long ATM Call' },
];

const HORIZON_OPTIONS = [10, 21, 30, 63];

function periodsPerYearFor(interval: Interval): number {
  if (interval === '1h') return 252 * 6.5;
  if (interval === '15m') return 252 * 26;
  if (interval === '5m') return 252 * 78;
  return 252;
}

function fmtSignedDollar(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e5) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export const HedgeWorkspace: React.FC<HedgeWorkspaceProps> = ({
  history,
  options,
  theme,
  interval,
}) => {
  const {
    hedgeConfig,
    hedgeDraftStructure,
    quantContext,
    updateHedgeConfig,
    clearHedgeDraft,
    setWorkspace,
  } = useQuantStore(
    useShallow((s) => ({
      hedgeConfig: s.hedgeConfig,
      hedgeDraftStructure: s.hedgeDraftStructure,
      quantContext: s.quantContext,
      updateHedgeConfig: s.updateHedgeConfig,
      clearHedgeDraft: s.clearHedgeDraft,
      setWorkspace: s.setWorkspace,
    })),
  );

  // Deferred config for smooth 60fps slider drags
  const deferredCfg = useDeferredValue(hedgeConfig);

  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [mcResult, setMcResult] = useState<HedgeMonteCarloResult | null>(null);
  const [mcRunning, setMcRunning] = useState(false);
  const [mcProgress, setMcProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [mcNonce, setMcNonce] = useState(0);
  const mcAbortRef = useRef<AbortController | null>(null);

  const bars = useMemo(
    () => history.bars.filter((b) => Number.isFinite(b.splitAdjClose) && b.splitAdjClose > 0),
    [history.bars],
  );

  const usingStratDraft = Boolean(
    hedgeDraftStructure &&
      hedgeDraftStructure.symbol === history.meta.symbol &&
      hedgeDraftStructure.legs.length > 0,
  );

  const periodsPerYear = periodsPerYearFor(interval);
  const rf = options?.riskFreeRate ?? 0.043;
  const divYield = options?.dividendYield ?? 0.005;

  // Determine historical slice start index and Day-0 spot
  const historicalSlice = useMemo(() => {
    if (bars.length < 4) return { slice: bars, startIdx: 0 };
    const effectiveH = Math.max(2, Math.min(deferredCfg.horizonDays, bars.length - 1));
    let startIdx = Math.max(0, bars.length - 1 - effectiveH);
    if (customStartDate) {
      const found = bars.findIndex((b) => b.time.slice(0, 10) >= customStartDate);
      if (found >= 0 && found <= bars.length - 4) {
        startIdx = found;
      }
    }
    const endIdx = Math.min(bars.length, startIdx + effectiveH + 1);
    return { slice: bars.slice(startIdx, endIdx), startIdx };
  }, [bars, deferredCfg.horizonDays, customStartDate]);

  const spotDay0 =
    deferredCfg.mode === 'historical'
      ? (historicalSlice.slice[0]?.splitAdjClose ?? history.meta.regularMarketPrice ?? 100)
      : (history.meta.regularMarketPrice ?? bars.at(-1)?.splitAdjClose ?? 100);

  const entryIv = Math.max(0.05, deferredCfg.entryIvPct / 100);
  const realizedVol = Math.max(0.05, deferredCfg.realizedVolPct / 100);

  const activeLegs = useMemo<HedgeLeg[]>(() => {
    if (usingStratDraft && hedgeDraftStructure) {
      return hedgeDraftStructure.legs;
    }
    return buildHedgePresetLegs(
      deferredCfg.preset,
      spotDay0,
      Math.max(5, deferredCfg.horizonDays),
      rf,
      entryIv,
      divYield,
      periodsPerYear,
    );
  }, [
    usingStratDraft,
    hedgeDraftStructure,
    deferredCfg.preset,
    deferredCfg.horizonDays,
    spotDay0,
    rf,
    entryIv,
    divYield,
    periodsPerYear,
  ]);

  // Synchronous Historical Replay (instant across preset/slider changes)
  const historicalRun = useMemo<HedgePathRun | null>(() => {
    if (historicalSlice.slice.length < 4 || activeLegs.length === 0) return null;
    return runHistoricalHedgeReplay(
      historicalSlice.slice,
      {
        horizonDays: Math.max(3, historicalSlice.slice.length - 1),
        periodsPerYear,
        r: rf,
        q: divYield,
        entryIv,
        realizedVol,
        legs: activeLegs,
        slippageBps: deferredCfg.slippageBps,
        fixedStepBars: deferredCfg.fixedStepBars,
        deltaBandThreshold: deferredCfg.deltaBand,
        riskAversionGamma: deferredCfg.riskAversionGamma,
        ivPathMode: deferredCfg.ivPathMode,
        spotVolBeta: deferredCfg.spotVolBeta,
      },
      0,
    );
  }, [
    historicalSlice.slice,
    periodsPerYear,
    rf,
    divYield,
    entryIv,
    realizedVol,
    activeLegs,
    deferredCfg.slippageBps,
    deferredCfg.fixedStepBars,
    deferredCfg.deltaBand,
    deferredCfg.riskAversionGamma,
    deferredCfg.ivPathMode,
    deferredCfg.spotVolBeta,
  ]);

  // Chunked Async Monte Carlo Runner (when mode === 'monte_carlo')
  useEffect(() => {
    if (deferredCfg.mode !== 'monte_carlo') {
      mcAbortRef.current?.abort();
      setMcRunning(false);
      return;
    }
    if (activeLegs.length === 0 || !(spotDay0 > 0)) return;

    mcAbortRef.current?.abort();
    const controller = new AbortController();
    mcAbortRef.current = controller;
    setMcRunning(true);
    setMcProgress({ done: 0, total: deferredCfg.mcPaths });

    const gp = quantContext?.garchParams;
    const garchConfig =
      gp && Number.isFinite(gp.omega) && Number.isFinite(gp.alpha) && Number.isFinite(gp.beta)
        ? {
            omega: gp.omega,
            alpha: gp.alpha,
            beta: gp.beta,
            initialVar: (realizedVol * realizedVol) / 252,
          }
        : undefined;

    void runHedgeMonteCarloAsync(
      {
        s0: spotDay0,
        horizonDays: Math.max(5, deferredCfg.horizonDays),
        periodsPerYear: 252,
        r: rf,
        q: divYield,
        entryIv,
        realizedVol,
        legs: activeLegs,
        slippageBps: deferredCfg.slippageBps,
        fixedStepBars: deferredCfg.fixedStepBars,
        deltaBandThreshold: deferredCfg.deltaBand,
        riskAversionGamma: deferredCfg.riskAversionGamma,
        ivPathMode: deferredCfg.ivPathMode,
        spotVolBeta: deferredCfg.spotVolBeta,
        dynamics: deferredCfg.dynamics,
        garchParams: garchConfig,
        mertonParams: { lambdaJ: 2.5, muJ: -0.04, sigmaJ: 0.08 },
        numPaths: deferredCfg.mcPaths,
      },
      {
        chunkSize: 50,
        signal: controller.signal,
        onProgress: (completed, total) => {
          if (!controller.signal.aborted) setMcProgress({ done: completed, total });
        },
      },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setMcResult(res);
          setMcRunning(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMcRunning(false);
        }
      });

    return () => controller.abort();
  }, [
    deferredCfg.mode,
    deferredCfg.horizonDays,
    deferredCfg.slippageBps,
    deferredCfg.fixedStepBars,
    deferredCfg.deltaBand,
    deferredCfg.riskAversionGamma,
    deferredCfg.ivPathMode,
    deferredCfg.spotVolBeta,
    deferredCfg.dynamics,
    deferredCfg.mcPaths,
    spotDay0,
    rf,
    divYield,
    entryIv,
    realizedVol,
    activeLegs,
    quantContext?.garchParams,
    mcNonce,
  ]);

  const activeRun: HedgePathRun | null =
    deferredCfg.mode === 'monte_carlo' ? (mcResult?.samplePath ?? historicalRun) : historicalRun;

  const focusRuleId = deferredCfg.focusRule;
  const focusRule = activeRun?.rules[focusRuleId] ?? null;
  const unhedgedRule = activeRun?.rules.unhedged ?? null;
  const mcFocusAgg = deferredCfg.mode === 'monte_carlo' ? mcResult?.rules[focusRuleId] ?? null : null;

  const horseraceRows: HorseraceSummaryRow[] =
    deferredCfg.mode === 'monte_carlo' && mcResult
      ? mcResult.horserace
      : (historicalRun?.horserace ?? []);

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yLeft = getRightYAxisDefaults(theme, 'left');
  const yRight = getRightYAxisDefaults(theme, 'right');

  // Pane 1 (260px): Underlying Spot + Buy/Sell Rebalance Pins + Hedged vs Unhedged P&L
  const pane1Option = useMemo<EChartsCoreOption>(() => {
    if (!activeRun || !focusRule || !unhedgedRule) return {};
    const labels = activeRun.labels;
    const spots = activeRun.spots;
    const buyPins: { value: [string, number]; shares: number }[] = [];
    const sellPins: { value: [string, number]; shares: number }[] = [];
    for (const st of focusRule.steps) {
      if (st.tradeAction === 'BUY') {
        buyPins.push({ value: [st.label, st.spot], shares: st.tradeShares });
      } else if (st.tradeAction === 'SELL') {
        sellPins.push({ value: [st.label, st.spot], shares: st.tradeShares });
      }
    }

    const base = getTerminalChartBase(theme, { hasLeftAxis: true, hasZoom: false });
    return {
      ...base,
      animation: false,
      grid: { top: 16, left: 54, right: 58, bottom: 24 },
      tooltip: {
        ...base.tooltip,
        confine: true,
        formatter: buildTerminalTooltip(theme, (val, sName) => {
          if (Array.isArray(val) && val.length >= 2) {
            return `${fmtPrice(Number(val[1]), history.meta.currency)}`;
          }
          const num = Number(val);
          if (!Number.isFinite(num)) return '—';
          if (sName === 'Spot') return fmtPrice(num, history.meta.currency);
          return fmtSignedDollar(num);
        }),
      },
      xAxis: {
        type: 'category',
        data: labels,
        ...xBase,
      },
      yAxis: [
        {
          type: 'value',
          scale: true,
          ...yLeft,
          axisLabel: {
            ...yLeft.axisLabel,
            formatter: (v: number) => fmtNum(v, 1),
          },
        },
        {
          type: 'value',
          scale: true,
          ...yRight,
          splitLine: { show: false },
          axisLabel: {
            ...yRight.axisLabel,
            formatter: (v: number) => fmtSignedDollar(v),
          },
        },
      ],
      series: [
        {
          name: 'Spot',
          type: 'line',
          yAxisIndex: 0,
          data: spots.map((s) => Number(s.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.series[0], width: 1.5 },
        },
        {
          name: 'Buy Hedge',
          type: 'scatter',
          yAxisIndex: 0,
          data: buyPins.map((p) => p.value),
          symbol: 'triangle',
          symbolSize: 8,
          itemStyle: { color: t.pos },
        },
        {
          name: 'Sell Hedge',
          type: 'scatter',
          yAxisIndex: 0,
          data: sellPins.map((p) => p.value),
          symbol: 'triangle',
          symbolRotate: 180,
          symbolSize: 8,
          itemStyle: { color: t.neg },
        },
        {
          name: 'Hedged Net P&L',
          type: 'line',
          yAxisIndex: 1,
          data: focusRule.steps.map((s) => Number(s.cumNetPnL.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.8 },
          areaStyle: {
            color: theme === 'dark' ? 'rgba(229, 160, 13, 0.08)' : 'rgba(180, 105, 14, 0.08)',
          },
        },
        {
          name: 'Unhedged P&L',
          type: 'line',
          yAxisIndex: 1,
          data: unhedgedRule.steps.map((s) => Number(s.cumNetPnL.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.series[1], width: 1.1, type: 'dashed' },
        },
      ],
    };
  }, [activeRun, focusRule, unhedgedRule, history.meta.currency, theme, t, xBase, yLeft, yRight]);

  // Pane 2 (220px): Cumulative Greek Attribution
  const pane2Option = useMemo<EChartsCoreOption>(() => {
    if (!focusRule) return {};
    const base = getTerminalChartBase(theme, { hasLeftAxis: true, hasZoom: false });
    return {
      ...base,
      animation: false,
      grid: { top: 14, left: 54, right: 20, bottom: 24 },
      tooltip: {
        ...base.tooltip,
        confine: true,
        formatter: buildTerminalTooltip(theme, (val) => fmtSignedDollar(Number(val))),
      },
      xAxis: {
        type: 'category',
        data: focusRule.steps.map((s) => s.label),
        ...xBase,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...yLeft,
        axisLabel: {
          ...yLeft.axisLabel,
          formatter: (v: number) => fmtSignedDollar(v),
        },
      },
      series: [
        {
          name: 'Gamma Capture',
          type: 'line',
          data: focusRule.steps.map((s) => Number(s.cumGammaCapture.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.pos, width: 1.6 },
        },
        {
          name: 'Theta Decay',
          type: 'line',
          data: focusRule.steps.map((s) => Number(s.cumThetaCarry.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.neg, width: 1.5 },
        },
        {
          name: 'Vega & Vanna',
          type: 'line',
          data: focusRule.steps.map((s) => Number(s.cumVegaVannaPnL.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.series[3], width: 1.2 },
        },
        {
          name: 'Cost Drag (-)',
          type: 'line',
          data: focusRule.steps.map((s) => Number((-s.cumTransactionCost).toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.warn, width: 1.2, type: 'dashed' },
        },
        {
          name: 'Residual Error',
          type: 'line',
          data: focusRule.steps.map((s) => Number(s.cumResidualPnL.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.series[4], width: 1.1, type: 'dotted' },
        },
      ],
    };
  }, [focusRule, theme, t, xBase, yLeft]);

  // Pane 3 (180px): Net Delta Drift & Dynamic Band Envelope + Share Inventory
  const pane3Option = useMemo<EChartsCoreOption>(() => {
    if (!focusRule) return {};
    const base = getTerminalChartBase(theme, { hasLeftAxis: true, hasZoom: false });
    return {
      ...base,
      animation: false,
      grid: { top: 14, left: 54, right: 58, bottom: 24 },
      tooltip: {
        ...base.tooltip,
        confine: true,
        formatter: buildTerminalTooltip(theme, (val, sName) => {
          const n = Number(val);
          if (!Number.isFinite(n)) return '—';
          return `${n.toFixed(1)} sh${sName.includes('Band') ? '' : ''}`;
        }),
      },
      xAxis: {
        type: 'category',
        data: focusRule.steps.map((s) => s.label),
        ...xBase,
      },
      yAxis: [
        {
          type: 'value',
          scale: true,
          ...yLeft,
          axisLabel: {
            ...yLeft.axisLabel,
            formatter: (v: number) => `${v.toFixed(0)}`,
          },
        },
        {
          type: 'value',
          scale: true,
          ...yRight,
          splitLine: { show: false },
          axisLabel: {
            ...yRight.axisLabel,
            formatter: (v: number) => `${v.toFixed(0)}`,
          },
        },
      ],
      series: [
        {
          name: 'Pre-Trade Net Δ',
          type: 'line',
          yAxisIndex: 0,
          data: focusRule.steps.map((s) => Number(s.preTradeNetDelta.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.5 },
        },
        {
          name: '+Band Edge',
          type: 'line',
          yAxisIndex: 0,
          data: focusRule.steps.map((s) => Number(s.bandHalfWidth.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.textMuted, width: 1, type: 'dashed' },
        },
        {
          name: '-Band Edge',
          type: 'line',
          yAxisIndex: 0,
          data: focusRule.steps.map((s) => Number((-s.bandHalfWidth).toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.textMuted, width: 1, type: 'dashed' },
        },
        {
          name: 'Hedge Shares',
          type: 'bar',
          yAxisIndex: 1,
          data: focusRule.steps.map((s) => Number(s.sharesHeld.toFixed(1))),
          itemStyle: {
            color: theme === 'dark' ? 'rgba(34, 184, 207, 0.28)' : 'rgba(14, 116, 144, 0.22)',
          },
        },
      ],
    };
  }, [focusRule, theme, t, xBase, yLeft, yRight]);

  // Right Rail Distribution Chart: MC Terminal P&L Histogram OR Historical Step P&L Bars
  const distChartOption = useMemo<EChartsCoreOption>(() => {
    if (deferredCfg.mode === 'monte_carlo' && mcResult) {
      const buckets = mcResult.histograms[focusRuleId] ?? [];
      const agg = mcResult.rules[focusRuleId];
      return {
        animation: false,
        backgroundColor: 'transparent',
        textStyle: { fontFamily: TERMINAL_MONO_STACK, fontSize: 10, color: t.textSecondary },
        grid: { top: 14, left: 42, right: 12, bottom: 26 },
        tooltip: {
          trigger: 'axis',
          confine: true,
          backgroundColor: 'transparent',
          borderWidth: 0,
          padding: 0,
          extraCssText: 'box-shadow:none;',
          formatter: buildTerminalTooltip(theme, (val, sName) =>
            sName === 'Paths' ? `${Number(val).toFixed(0)}` : String(val),
          ),
        },
        xAxis: {
          type: 'category',
          data: buckets.map((b) => fmtSignedDollar(b.binCenter)),
          ...xBase,
          axisLabel: { ...xBase.axisLabel, interval: 'auto' },
        },
        yAxis: {
          type: 'value',
          ...yLeft,
        },
        series: [
          {
            name: 'Paths',
            type: 'bar',
            data: buckets.map((b) => ({
              value: b.count,
              itemStyle: {
                color:
                  b.binCenter < (agg?.p05 ?? -Infinity)
                    ? t.neg
                    : b.binCenter >= 0
                      ? t.pos
                      : t.accentPrimary,
              },
            })),
          },
        ],
      };
    }

    if (!focusRule) return {};
    const stepBars = focusRule.steps.slice(1);
    return {
      animation: false,
      backgroundColor: 'transparent',
      textStyle: { fontFamily: TERMINAL_MONO_STACK, fontSize: 10, color: t.textSecondary },
      grid: { top: 14, left: 48, right: 26, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (val) => fmtSignedDollar(Number(val))),
      },
      xAxis: {
        type: 'category',
        data: stepBars.map((s) => s.label),
        ...xBase,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...yLeft,
        axisLabel: {
          ...yLeft.axisLabel,
          formatter: (v: number) => fmtSignedDollar(v),
        },
      },
      series: [
        {
          name: 'Step Net P&L',
          type: 'bar',
          data: stepBars.map((s) => ({
            value: Number(s.stepNetPnL.toFixed(2)),
            itemStyle: { color: s.stepNetPnL >= 0 ? t.pos : t.neg },
          })),
        },
      ],
    };
  }, [deferredCfg.mode, mcResult, focusRuleId, focusRule, theme, t, xBase, yLeft]);

  const horseraceColumns: DataTableColumn<HorseraceSummaryRow>[] = [
    {
      key: 'rule',
      header: 'Rule',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <span className={r.ruleId === focusRuleId ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-primary)]'}>
            {r.ruleLabel}
          </span>
        </div>
      ),
    },
    {
      key: 'pnl',
      header: 'Net P&L',
      align: 'right',
      render: (r) => (
        <span className={r.totalNetPnL >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>
          {fmtSignedDollar(r.totalNetPnL)}
        </span>
      ),
    },
    {
      key: 'err',
      header: 'Err SD',
      align: 'right',
      render: (r) => fmtSignedDollar(r.hedgingErrorStdDev).replace('+', '$').replace('$', ''),
    },
    {
      key: 'trades',
      header: 'Trades',
      align: 'right',
      render: (r) => fmtNum(r.rebalanceCount, deferredCfg.mode === 'monte_carlo' ? 1 : 0),
    },
    {
      key: 'cost',
      header: 'Cost $',
      align: 'right',
      render: (r) => (
        <span className="text-[var(--warn)]">-${fmtNum(r.costDrag, 0)}</span>
      ),
    },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Black-Scholes Gamma-Theta Hedge Identity',
      latex: '\\Delta\\Pi_t \\approx \\frac{1}{2}\\Gamma_{t-1} S_{t-1}^2 \\left(\\sigma_{\\mathrm{real},t}^2 - \\sigma_{\\mathrm{imp},t-1}^2\\right)\\Delta t - \\kappa |\\Delta h_t| S_t',
      value: focusRule ? `Γ=${fmtSignedDollar(focusRule.totalGammaCapture)} · Θ=${fmtSignedDollar(focusRule.totalThetaCarry)}` : '—',
    },
    {
      label: 'Second-Order Taylor Greek Attribution',
      latex: '\\Delta V_t = \\Delta_{t-1}\\Delta S_t + \\frac{1}{2}\\Gamma_{t-1}(\\Delta S_t)^2 + \\Theta_{t-1}\\Delta t + \\mathcal{V}_{t-1}\\Delta\\sigma_t + \\mathrm{Vanna}_{t-1}\\Delta S_t\\Delta\\sigma_t + \\varepsilon_t',
      value: focusRule ? `Resid=${fmtSignedDollar(focusRule.totalResidualPnL)}` : '—',
    },
    {
      label: 'Whalley-Wilmott Asymptotic Hedging Band',
      latex: 'H_t = \\left(\\frac{3 e^{-r\\tau} \\kappa S_t \\Gamma_t^2}{2 \\gamma_a}\\right)^{1/3},\\quad h_t = \\mathrm{clamp}\\left(h_{t-1},\\, -\\Delta_t^{\\mathrm{opt}} - H_t,\\, -\\Delta_t^{\\mathrm{opt}} + H_t\\right)',
      value: `κ=${hedgeConfig.slippageBps}bps · γₐ=${hedgeConfig.riskAversionGamma}`,
    },
  ];

  const displayNetPnL = mcFocusAgg ? mcFocusAgg.meanPnL : focusRule?.totalNetPnL ?? null;
  const displayGamma = mcFocusAgg ? mcFocusAgg.meanGammaCapture : focusRule?.totalGammaCapture ?? null;
  const displayTheta = mcFocusAgg ? mcFocusAgg.meanThetaCarry : focusRule?.totalThetaCarry ?? null;
  const displayCost = mcFocusAgg ? mcFocusAgg.meanCostDrag : focusRule?.totalTransactionCost ?? null;
  const displayReb = mcFocusAgg ? mcFocusAgg.meanRebalances : focusRule?.rebalanceCount ?? null;
  const displayTurnover = mcFocusAgg ? mcFocusAgg.meanTurnoverNotional : focusRule?.shareTurnoverNotional ?? null;
  const realizedDisplay =
    deferredCfg.mode === 'historical'
      ? (historicalRun?.realizedVol ?? realizedVol)
      : realizedVol;

  return (
    <div className="flex flex-col min-w-0 bg-[var(--bg-seam)] gap-px" data-testid="hedge-workspace">
      {/* Compact Top Control Ribbon */}
      <div className="bg-[var(--bg-elevated)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {usingStratDraft ? (
            <div className="flex items-center gap-1.5">
              <StatusPill tone="cached">STRAT IMPORT ({activeLegs.length} LEGS)</StatusPill>
              <button
                type="button"
                onClick={clearHedgeDraft}
                className="h-[22px] px-1.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer flex items-center gap-1"
              >
                <RotateCcw className="h-3 w-3" /> Preset
              </button>
            </div>
          ) : (
            <label className="flex items-center gap-1.5 font-mono text-[10px]">
              <span className="uppercase tracking-[0.06em] text-[var(--text-muted)]">Structure</span>
              <select
                value={hedgeConfig.preset}
                onChange={(e) => updateHedgeConfig({ preset: e.target.value as HedgePresetKey })}
                aria-label="Hedge structure preset"
                className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                {PRESET_OPTIONS.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </label>
          )}

          <SegmentedControl
            size="xs"
            ariaLabel="Simulation mode"
            value={hedgeConfig.mode}
            onChange={(mode) => updateHedgeConfig({ mode })}
            options={[
              { value: 'historical', label: 'HISTORICAL REPLAY' },
              { value: 'monte_carlo', label: 'MONTE CARLO' },
            ]}
          />

          <label className="flex items-center gap-1 font-mono text-[10px]">
            <span className="uppercase tracking-[0.06em] text-[var(--text-muted)]">Rule</span>
            <select
              value={hedgeConfig.focusRule}
              onChange={(e) => updateHedgeConfig({ focusRule: e.target.value as RebalanceRuleId })}
              aria-label="Focus rebalancing rule"
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--accent-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            >
              <option value="whalley_wilmott">Whalley-Wilmott</option>
              <option value="delta_band">Delta-Band</option>
              <option value="fixed">Fixed Step</option>
              <option value="unhedged">Unhedged</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)] uppercase">Hor</span>
            <select
              value={hedgeConfig.horizonDays}
              onChange={(e) => updateHedgeConfig({ horizonDays: Number(e.target.value) })}
              aria-label="Horizon days"
              className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            >
              {HORIZON_OPTIONS.map((d) => (
                <option key={d} value={d}>{d}d</option>
              ))}
            </select>
          </label>

          {hedgeConfig.mode === 'historical' && (
            <label className="flex items-center gap-1">
              <span className="text-[var(--text-muted)] uppercase">Start</span>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                aria-label="Custom replay start date"
                className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)]"
              />
            </label>
          )}

          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)] uppercase">IV%</span>
            <input
              type="number"
              min={5}
              max={150}
              step={1}
              value={hedgeConfig.entryIvPct}
              onChange={(e) => updateHedgeConfig({ entryIvPct: Math.max(5, Math.min(150, Number(e.target.value) || 25)) })}
              aria-label="Entry implied volatility percent"
              className="num h-[22px] w-12 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
          </label>

          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)] uppercase">Cost</span>
            <input
              type="number"
              min={0}
              max={50}
              step={1}
              value={hedgeConfig.slippageBps}
              onChange={(e) => updateHedgeConfig({ slippageBps: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
              aria-label="Slippage in basis points"
              className="num h-[22px] w-11 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
            <span className="text-[var(--text-muted)]">bps</span>
          </label>

          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)] uppercase">Band</span>
            <input
              type="number"
              min={0.02}
              max={0.5}
              step={0.02}
              value={hedgeConfig.deltaBand}
              onChange={(e) => updateHedgeConfig({ deltaBand: Math.max(0.02, Math.min(0.5, Number(e.target.value) || 0.1)) })}
              aria-label="Delta band threshold"
              className="num h-[22px] w-12 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
          </label>

          <button
            type="button"
            onClick={() => {
              if (hedgeConfig.mode === 'monte_carlo') {
                setMcNonce((n) => n + 1);
              } else {
                updateHedgeConfig({ mode: 'monte_carlo' });
              }
            }}
            data-testid="hedge-run-sim-btn"
            className="h-[22px] px-2.5 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] font-mono text-[10px] font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Play className="h-2.5 w-2.5" />
            {mcRunning ? `${mcProgress.done}/${mcProgress.total}` : 'RUN SIM'}
          </button>
        </div>
      </div>

      {/* 6-Cell Hairline KpiStrip */}
      <KpiStrip>
        <KpiCell
          label={deferredCfg.mode === 'monte_carlo' ? 'MEAN HEDGED P&L' : 'NET HEDGED P&L'}
          value={fmtSignedDollar(displayNetPnL)}
          tone={(displayNetPnL ?? 0) >= 0 ? 'pos' : 'neg'}
          sub={focusRule ? focusRule.ruleLabel : '—'}
        />
        <KpiCell
          label="GAMMA CAPTURE"
          value={fmtSignedDollar(displayGamma)}
          tone={(displayGamma ?? 0) >= 0 ? 'pos' : 'neg'}
          sub={focusRule ? `Γ/|Θ| ${fmtNum(focusRule.gammaThetaRatio, 2)}x` : undefined}
        />
        <KpiCell
          label="THETA DECAY"
          value={fmtSignedDollar(displayTheta)}
          tone={(displayTheta ?? 0) >= 0 ? 'pos' : 'neg'}
          sub="Time carry"
        />
        <KpiCell
          label="COST DRAG"
          value={displayCost !== null ? `-$${fmtNum(displayCost, 0)}` : '—'}
          tone="warn"
          sub={`${hedgeConfig.slippageBps} bps one-way`}
        />
        <KpiCell
          label="REBALANCES / TURNOVER"
          value={
            displayReb !== null
              ? `${fmtNum(displayReb, deferredCfg.mode === 'monte_carlo' ? 1 : 0)} / $${fmtNum((displayTurnover ?? 0) / 1000, 1)}k`
              : '—'
          }
          tone="accent"
          sub={hedgeConfig.focusRule === 'fixed' ? `Every ${hedgeConfig.fixedStepBars} bar(s)` : 'Dynamic band'}
        />
        <KpiCell
          label="REALIZED VS IMPLIED VOL"
          value={`${fmtPct(realizedDisplay, 1)} / ${fmtPct(entryIv, 1)}`}
          tone={realizedDisplay >= entryIv ? 'pos' : 'neg'}
          sub={`Spread ${((realizedDisplay - entryIv) * 100).toFixed(1)} vol pts`}
        />
      </KpiStrip>

      {/* Main Asymmetric Layout: Hero Path + Side Rule Horserace / Dist, then paired 6/6 analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
        {/* Top Left (8 cols): Hero Underlying Path & Net P&L */}
        <div className="lg:col-span-8 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
          <TerminalPanel
            title={`${history.meta.symbol} Underlying Path & Net P&L`}
            subtitle={deferredCfg.mode === 'monte_carlo' ? 'Sample MC path #1 + execution pins' : `${historicalSlice.slice.length} bars (${interval})`}
            legend={[
              { label: 'Spot', color: t.series[0] },
              { label: 'Buy Hedge', color: t.pos },
              { label: 'Sell Hedge', color: t.neg },
              { label: 'Hedged P&L', color: t.accentPrimary },
              { label: 'Unhedged P&L', color: t.series[1] },
            ]}
            noPadding
          >
            <SyncedChart
              option={pane1Option}
              height={340}
              syncGroup={MASTER_SYNC_GROUP}
              theme={theme}
              testId="hedge-spot-pnl-chart"
            />
          </TerminalPanel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title="Greek P&L Attribution"
              subtitle="Γ vs Θ + Vega + Cost"
              legend={[
                { label: 'Gamma', color: t.pos },
                { label: 'Theta', color: t.neg },
                { label: 'Vega/Vanna', color: t.series[3] },
                { label: 'Cost', color: t.warn },
                { label: 'Residual', color: t.series[4] },
              ]}
              noPadding
            >
              <SyncedChart
                option={pane2Option}
                height={260}
                syncGroup={MASTER_SYNC_GROUP}
                theme={theme}
                testId="hedge-greek-attribution-chart"
              />
            </TerminalPanel>

            <TerminalPanel
              title="Net Delta & Band"
              subtitle="Pre-trade Δ vs ±Band"
              legend={[
                { label: 'Pre-Trade Δ', color: t.accentPrimary },
                { label: '±Band', color: t.textMuted },
                { label: 'Shares Held', color: t.series[3] },
              ]}
              noPadding
            >
              <SyncedChart
                option={pane3Option}
                height={260}
                syncGroup={MASTER_SYNC_GROUP}
                theme={theme}
                testId="hedge-delta-band-chart"
              />
            </TerminalPanel>
          </div>
        </div>

        {/* Right Column: Rule Horserace + Distribution + Structure & Friction Controls */}
        <div className="lg:col-span-4 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
          <TerminalPanel
            title="Rebalancing Rule Horserace"
            subtitle="Click row to inspect path"
            noPadding
          >
            <DataTable
              columns={horseraceColumns}
              rows={horseraceRows}
              rowKey={(r) => r.ruleId}
              activeRowKey={focusRuleId}
              onRowClick={(r) => updateHedgeConfig({ focusRule: r.ruleId })}
            />
          </TerminalPanel>

          <TerminalPanel
            title={
              deferredCfg.mode === 'monte_carlo'
                ? 'Monte Carlo Terminal P&L Distribution'
                : 'Step-by-Step Net Hedged P&L'
            }
            subtitle={
              mcFocusAgg
                ? `P5 ${fmtSignedDollar(mcFocusAgg.p05)} · P50 ${fmtSignedDollar(mcFocusAgg.medianPnL)} · P95 ${fmtSignedDollar(mcFocusAgg.p95)} · CVaR ${fmtSignedDollar(mcFocusAgg.cvar95)}`
                : 'Bar-by-bar attribution'
            }
            right={
              deferredCfg.mode === 'monte_carlo' && mcFocusAgg ? (
                <StatusPill tone={mcFocusAgg.cvar95 >= -500 ? 'pass' : 'warn'}>
                  Skew {fmtNum(mcFocusAgg.skewness, 2)}
                </StatusPill>
              ) : undefined
            }
            noPadding
          >
            <SyncedChart
              option={distChartOption}
              height={240}
              theme={theme}
              testId="hedge-dist-chart"
            />
          </TerminalPanel>

          <TerminalPanel
            title="Active Legs & Friction / Dynamics"
            subtitle={`Spot₀ ${fmtPrice(spotDay0, history.meta.currency)}`}
            right={
              <button
                type="button"
                onClick={() => setWorkspace('STRAT')}
                className="h-[20px] px-1.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--accent-primary)] hover:border-[var(--accent-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowRightLeft className="h-2.5 w-2.5" /> STRAT
              </button>
            }
          >
            <div className="flex flex-col gap-2.5">
              {/* Compact Leg Summary */}
              <div className="border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50">
                {activeLegs.map((leg) => (
                  <div
                    key={leg.id}
                    className="h-6 px-2 flex items-center justify-between border-b border-[var(--border-subtle)] last:border-b-0 font-mono text-[11px] tabular-nums"
                  >
                    <span className={leg.side === 'long' ? 'text-[var(--pos)] font-medium' : 'text-[var(--neg)] font-medium'}>
                      {leg.side.toUpperCase()} {leg.quantity}x {leg.type.toUpperCase()}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      K={fmtNum(leg.strike, 1)} · IV {fmtPct(leg.iv, 1)} · ${fmtNum(leg.entryPrice, 2)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Dynamics & MC Paths */}
              <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)] uppercase">Path Dynamics</span>
                  <select
                    value={hedgeConfig.dynamics}
                    onChange={(e) => updateHedgeConfig({ dynamics: e.target.value as SimulationDynamics })}
                    aria-label="Monte Carlo path dynamics"
                    className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)]"
                  >
                    <option value="gbm">GBM (Constant Vol)</option>
                    <option value="garch">GARCH(1,1) Stoch Vol</option>
                    <option value="merton_jump">Merton Jump-Diffusion</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)] uppercase">MC Paths / Fixed Step</span>
                  <div className="flex gap-1">
                    <select
                      value={hedgeConfig.mcPaths}
                      onChange={(e) => updateHedgeConfig({ mcPaths: Number(e.target.value) as 250 | 500 | 1000 })}
                      aria-label="Monte Carlo path count"
                      className="num flex-1 h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
                    >
                      <option value={250}>250</option>
                      <option value={500}>500</option>
                      <option value={1000}>1000</option>
                    </select>
                    <select
                      value={hedgeConfig.fixedStepBars}
                      onChange={(e) => updateHedgeConfig({ fixedStepBars: Number(e.target.value) as 1 | 2 | 5 })}
                      aria-label="Fixed step cadence"
                      className="num w-14 h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
                    >
                      <option value={1}>k=1</option>
                      <option value={2}>k=2</option>
                      <option value={5}>k=5</option>
                    </select>
                  </div>
                </label>
              </div>

              {/* IV Path Mode */}
              <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)] uppercase">IV Path Mode</span>
                  <select
                    value={hedgeConfig.ivPathMode}
                    onChange={(e) => updateHedgeConfig({ ivPathMode: e.target.value as IvPathMode })}
                    aria-label="Implied volatility path mode"
                    className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[var(--text-primary)]"
                  >
                    <option value="constant">Constant Entry IV</option>
                    <option value="ewma_tracking">EWMA RV Tracking</option>
                    <option value="spot_vol_coupling">Spot-Vol Coupling</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)]">
                    TRUE REALIZED σ ({hedgeConfig.realizedVolPct}%)
                  </span>
                  <input
                    type="range"
                    min={8}
                    max={120}
                    step={1}
                    value={hedgeConfig.realizedVolPct}
                    onChange={(e) => updateHedgeConfig({ realizedVolPct: Number(e.target.value) })}
                    aria-label="True realized volatility percent"
                    className="accent-[var(--accent-primary)] h-6"
                  />
                </label>
              </div>

              {/* Risk Aversion & Spot-Vol Coupling Sliders */}
              <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)]">
                    WW RISK AVERSION γₐ ({hedgeConfig.riskAversionGamma.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={0.01}
                    max={0.25}
                    step={0.01}
                    value={hedgeConfig.riskAversionGamma}
                    onChange={(e) => updateHedgeConfig({ riskAversionGamma: Number(e.target.value) })}
                    aria-label="Whalley-Wilmott risk aversion"
                    className="accent-[var(--accent-primary)]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[var(--text-muted)]">
                    SPOT-VOL β_sv ({hedgeConfig.spotVolBeta.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={-1.5}
                    max={0.5}
                    step={0.05}
                    value={hedgeConfig.spotVolBeta}
                    onChange={(e) => updateHedgeConfig({ spotVolBeta: Number(e.target.value) })}
                    aria-label="Spot-vol leverage beta"
                    className="accent-[var(--accent-primary)]"
                  />
                </label>
              </div>
            </div>
          </TerminalPanel>
        </div>
      </div>

      <EquationDrawer
        title="Black-Scholes Gamma-Theta Identity, Taylor Attribution & Whalley-Wilmott Optimal Band"
        equations={equations}
      />
    </div>
  );
};
