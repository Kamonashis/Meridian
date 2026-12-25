import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { ArrowUpRight, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { EquationItem, MultiResponse, ThemeMode } from '../../lib/quant/types';
import {
  ALLOC_BASKET_PRESETS,
  alignMultiReturnMatrix,
  runAllocationAnalysis,
  seedViewsFromMomentum,
  type BlackLittermanView,
  type DendrogramNode,
  type HrpLinkage,
  type OptimizerId,
  type RebalanceCadence,
  type ShrinkageTarget,
} from '../../lib/quant/allocation';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { MASTER_SYNC_GROUP, SyncedChart } from '../charts/SyncedChart';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getDivergingHeatmapPalette,
  getRightYAxisDefaults,
  getTerminalChartBase,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { fmtNum, fmtPct } from '../../lib/format';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { TerminalPanel } from '../ui/TerminalPanel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { StatusPill } from '../ui/StatusPill';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { EquationDrawer } from '../terminal/EquationDrawer';

interface AllocWorkspaceProps {
  multi: MultiResponse | null;
  loading: boolean;
  error: string | null;
  theme: ThemeMode;
}

const OPTIMIZER_ORDER: OptimizerId[] = ['hrp', 'erc', 'msr', 'gmv', 'min_cvar', 'bl', 'ew'];

const OPTIMIZER_COLORS: Record<OptimizerId, (t: typeof TERMINAL_TOKENS.dark) => string> = {
  hrp: (t) => t.series[2],
  erc: (t) => t.series[3],
  msr: (t) => t.pos,
  gmv: (t) => t.series[1],
  min_cvar: (t) => t.series[4],
  bl: (t) => t.series[5],
  ew: (t) => t.textMuted,
};

interface HorseraceRow {
  id: OptimizerId;
  label: string;
  annReturn: number;
  annVol: number;
  sharpe: number;
  sortino: number | null;
  maxDrawdown: number | null;
  effectiveBets: number;
  diversificationRatio: number;
  cvar95: number;
  turnover: number | null;
}

interface BreakdownRow {
  symbol: string;
  weight: number;
  notional: number;
  annVol: number;
  mcr: number;
  rcPct: number;
  pi: number;
  muBl: number;
  lastPrice: number;
}

// Pure SVG HRP Dendrogram Component
const HrpDendrogramSvg: React.FC<{
  nodes: DendrogramNode[];
  rootId: number;
  leafOrder: number[];
  symbols: string[];
  theme: ThemeMode;
}> = ({ nodes, rootId, leafOrder, symbols, theme }) => {
  const t = TERMINAL_TOKENS[theme];
  if (nodes.length === 0 || rootId < 0 || leafOrder.length === 0) {
    return (
      <div className="h-[240px] flex items-center justify-center font-mono text-[11px] text-[var(--text-muted)]">
        Insufficient assets for clustering.
      </div>
    );
  }

  const width = 560;
  const height = 240;
  const padLeft = 42;
  const padRight = 28;
  const padTop = 24;
  const padBottom = 46;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const nodeMap = new Map<number, DendrogramNode>(nodes.map((n) => [n.id, n]));
  const leafPos = new Map<number, number>();
  leafOrder.forEach((origIdx, orderPos) => {
    const x =
      leafOrder.length === 1
        ? padLeft + plotW / 2
        : padLeft + (orderPos / (leafOrder.length - 1)) * plotW;
    leafPos.set(origIdx, x);
  });

  const maxH = Math.max(0.05, ...nodes.map((n) => n.height));
  const yOf = (h: number) => padTop + plotH - (h / (maxH * 1.08)) * plotH;

  const xMemo = new Map<number, number>();
  const getX = (id: number): number => {
    if (xMemo.has(id)) return xMemo.get(id)!;
    const nd = nodeMap.get(id);
    if (!nd) return padLeft;
    if (nd.leafIndex !== undefined) {
      const x = leafPos.get(nd.leafIndex) ?? padLeft;
      xMemo.set(id, x);
      return x;
    }
    const xl = nd.left !== null ? getX(nd.left) : padLeft;
    const xr = nd.right !== null ? getX(nd.right) : padLeft;
    const mid = 0.5 * (xl + xr);
    xMemo.set(id, mid);
    return mid;
  };

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const nd of nodes) {
    if (nd.left === null || nd.right === null) continue;
    const leftNd = nodeMap.get(nd.left);
    const rightNd = nodeMap.get(nd.right);
    if (!leftNd || !rightNd) continue;
    const xl = getX(nd.left);
    const xr = getX(nd.right);
    const yl = yOf(leftNd.height);
    const yr = yOf(rightNd.height);
    const yp = yOf(nd.height);
    segments.push({ x1: xl, y1: yl, x2: xl, y2: yp });
    segments.push({ x1: xr, y1: yr, x2: xr, y2: yp });
    segments.push({ x1: xl, y1: yp, x2: xr, y2: yp });
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1.0].map((f) => f * maxH);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      className="w-full h-[300px] block"
      role="img"
      aria-label="HRP hierarchical clustering dendrogram"
    >
      {yTicks.map((val, i) => {
        const y = yOf(val);
        return (
          <g key={i}>
            <line
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke={t.splitLine}
              strokeWidth={1}
            />
            <text
              x={padLeft - 6}
              y={y + 3}
              textAnchor="end"
              fill={t.textMuted}
              fontSize={9}
              fontFamily={TERMINAL_MONO_STACK}
            >
              {val.toFixed(2)}
            </text>
          </g>
        );
      })}

      {segments.map((s, i) => (
        <line
          key={i}
          x1={s.x1}
          y1={s.y1}
          x2={s.x2}
          y2={s.y2}
          stroke={t.series[2]}
          strokeWidth={1.5}
          strokeLinecap="square"
        />
      ))}

      {leafOrder.map((origIdx) => {
        const x = leafPos.get(origIdx) ?? padLeft;
        const sym = symbols[origIdx] ?? '';
        const yBase = yOf(0);
        return (
          <g key={origIdx}>
            <circle cx={x} cy={yBase} r={2.5} fill={t.series[3]} />
            <text
              x={x}
              y={yBase + 14}
              textAnchor="middle"
              fill={t.textSecondary}
              fontSize={9}
              fontFamily={TERMINAL_MONO_STACK}
              transform={leafOrder.length > 7 ? `rotate(-28 ${x} ${yBase + 14})` : undefined}
            >
              {sym.length > 8 ? sym.slice(0, 7) : sym}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

export const AllocWorkspace: React.FC<AllocWorkspaceProps> = ({ multi, loading, error, theme }) => {
  const {
    allocBasket,
    allocConfig,
    regimeFilter,
    watchlistGroups,
    activeWatchlistGroupId,
    setAllocBasket,
    updateAllocConfig,
    sendAllocationToStress,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      allocBasket: s.allocBasket,
      allocConfig: s.allocConfig,
      regimeFilter: s.regimeFilter,
      watchlistGroups: s.watchlistGroups,
      activeWatchlistGroupId: s.activeWatchlistGroupId,
      setAllocBasket: s.setAllocBasket,
      updateAllocConfig: s.updateAllocConfig,
      sendAllocationToStress: s.sendAllocationToStress,
      setToast: s.setToast,
    })),
  );

  const [symbolInput, setSymbolInput] = useState('');
  const [wfMetric, setWfMetric] = useState<'equity' | 'drawdown'>('equity');

  // Black-Litterman builder drafts
  const [viewKind, setViewKind] = useState<'absolute' | 'relative'>('relative');
  const [viewA, setViewA] = useState(allocBasket[0] ?? 'SPY');
  const [viewB, setViewB] = useState(allocBasket[1] ?? 'TLT');
  const [viewRetPct, setViewRetPct] = useState(6);
  const [viewConfPct, setViewConfPct] = useState(60);

  React.useEffect(() => {
    if (!allocBasket.includes(viewA)) setViewA(allocBasket[0] ?? '');
    if (!allocBasket.includes(viewB) || viewB === viewA) {
      setViewB(allocBasket.find((s) => s !== viewA) ?? allocBasket[1] ?? '');
    }
  }, [allocBasket, viewA, viewB]);

  const t = TERMINAL_TOKENS[theme];

  const analysis = useMemo(() => {
    if (!multi || multi.alignedDates.length < 20) return null;
    const aligned = alignMultiReturnMatrix(multi, allocBasket, regimeFilter);
    if (aligned.nAssets < 2 || aligned.nObs < 15) return null;
    return runAllocationAnalysis({
      aligned,
      shrinkageTarget: allocConfig.shrinkageTarget,
      linkage: allocConfig.linkage,
      maxWeightCap: allocConfig.maxWeightCap,
      blViews: allocConfig.blViews,
      blRiskAversion: allocConfig.blRiskAversion,
      blTau: allocConfig.blTau,
      wfWindowDays: allocConfig.wfWindowDays,
      wfCadence: allocConfig.wfCadence,
      wfCostBps: allocConfig.wfCostBps,
    });
  }, [multi, allocBasket, regimeFilter, allocConfig]);

  const activePort = analysis ? analysis.portfolios[allocConfig.selectedOptimizer] : null;

  const handleAddSymbol = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = symbolInput.trim().toUpperCase();
    if (!clean) return;
    if (allocBasket.includes(clean)) {
      setSymbolInput('');
      return;
    }
    if (allocBasket.length >= 15) {
      setToast({ message: 'Maximum 15 symbols per allocation basket.', tone: 'warn' });
      return;
    }
    setAllocBasket([...allocBasket, clean]);
    setSymbolInput('');
  };

  const handleRemoveSymbol = (sym: string) => {
    if (allocBasket.length <= 3) {
      setToast({ message: 'Minimum 3 symbols required for portfolio optimization.', tone: 'warn' });
      return;
    }
    setAllocBasket(allocBasket.filter((s) => s !== sym));
  };

  const handleLoadWatchlist = () => {
    const grp = watchlistGroups.find((g) => g.id === activeWatchlistGroupId) ?? watchlistGroups[0];
    if (!grp || grp.symbols.length < 3) {
      setToast({ message: 'Active watchlist needs at least 3 symbols.', tone: 'warn' });
      return;
    }
    const next = grp.symbols.slice(0, 15);
    setAllocBasket(next);
    setToast({ message: `Loaded ${next.length} symbols from ${grp.name}.`, tone: 'info' });
  };

  const handleAddView = () => {
    if (!viewA) return;
    if (viewKind === 'relative' && (!viewB || viewA === viewB)) {
      setToast({ message: 'Relative view requires two distinct symbols.', tone: 'warn' });
      return;
    }
    const nextView: BlackLittermanView = {
      id: `bl_${Date.now().toString(36)}`,
      kind: viewKind,
      assetA: viewA,
      assetB: viewKind === 'relative' ? viewB : undefined,
      expectedReturnAnn: viewRetPct / 100,
      confidence: Math.max(0.1, Math.min(0.95, viewConfPct / 100)),
    };
    updateAllocConfig({ blViews: [...allocConfig.blViews, nextView] });
  };

  const handleSeedMomentum = () => {
    if (!analysis) return;
    const seeded = seedViewsFromMomentum(analysis.aligned.symbols, analysis.aligned.returns);
    if (seeded.length === 0) {
      setToast({ message: 'Need at least 30 aligned return observations to seed views.', tone: 'warn' });
      return;
    }
    updateAllocConfig({ blViews: seeded, selectedOptimizer: 'bl' });
    setToast({ message: `Seeded ${seeded.length} relative 12-1M momentum views into Black-Litterman.`, tone: 'success' });
  };

  const handleSendToStress = () => {
    if (!analysis || !activePort) return;
    const count = sendAllocationToStress(
      analysis.aligned.symbols,
      activePort.weights,
      analysis.aligned.lastPrices,
      allocConfig.capitalNotional,
      allocConfig.stressExportMode,
    );
    if (count > 0) {
      setToast({
        message: `Exported ${count} ${activePort.label} positions ($${allocConfig.capitalNotional.toLocaleString()}) to STRESS book.`,
        tone: 'success',
      });
    }
  };

  // Efficient Frontier Chart
  const frontierOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    const base = getTerminalChartBase(theme);
    const frontierLine = analysis.frontier.map((pt) => [
      Number((pt.annVol * 100).toFixed(2)),
      Number((pt.annReturn * 100).toFixed(2)),
      Number(pt.sharpe.toFixed(2)),
    ]);

    const assetPoints = analysis.aligned.symbols.map((sym, i) => ({
      name: sym,
      value: [
        Number((analysis.assetVolsAnn[i] * 100).toFixed(2)),
        Number((analysis.muAnn[i] * 100).toFixed(2)),
      ],
    }));

    const labelPositions: Record<OptimizerId, 'top' | 'bottom' | 'left' | 'right' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'> = {
      hrp: 'topLeft',
      erc: 'right',
      msr: 'top',
      gmv: 'bottomLeft',
      min_cvar: 'left',
      bl: 'bottomRight',
      ew: 'topRight',
    };

    const optPoints = OPTIMIZER_ORDER.map((id) => {
      const p = analysis.portfolios[id];
      return {
        name: p.label,
        value: [
          Number((p.annVol * 100).toFixed(2)),
          Number((p.annReturn * 100).toFixed(2)),
          Number(p.sharpe.toFixed(2)),
        ],
        symbolSize: id === allocConfig.selectedOptimizer ? 12 : 8,
        itemStyle: {
          color: OPTIMIZER_COLORS[id](t),
          borderColor: t.bgPanel,
          borderWidth: 1.5,
        },
        label: {
          show: true,
          position: labelPositions[id],
          distance: 5,
          formatter: p.id.toUpperCase().replace('MIN_CVAR', 'CVAR'),
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          color: id === allocConfig.selectedOptimizer ? t.textPrimary : t.textSecondary,
        },
      };
    });

    return {
      ...base,
      grid: { top: 24, left: 48, right: 18, bottom: 32, containLabel: false },
      tooltip: {
        ...base.tooltip,
        trigger: 'item',
        formatter: buildTerminalTooltip(
          theme,
          (val) => {
            const v = Array.isArray(val) ? val : [];
            const vol = typeof v[0] === 'number' && Number.isFinite(v[0]) ? `${v[0].toFixed(2)}%` : '—';
            const ret = typeof v[1] === 'number' && Number.isFinite(v[1]) ? `${v[1].toFixed(2)}%` : '—';
            const sr = v.length >= 3 && typeof v[2] === 'number' && Number.isFinite(v[2]) ? ` · SR ${v[2].toFixed(2)}` : '';
            return `Vol ${vol} · Ret ${ret}${sr}`;
          },
          (entries) => entries[0]?.name || entries[0]?.seriesName || 'Portfolio',
        ),
      },
      xAxis: {
        type: 'value',
        name: 'Ann Vol %',
        nameLocation: 'middle',
        nameGap: 20,
        nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}%' },
        splitLine: { lineStyle: { color: t.splitLine } },
        axisLine: { lineStyle: { color: t.borderSubtle } },
      },
      yAxis: {
        type: 'value',
        name: 'Ret %',
        nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}%' },
        splitLine: { lineStyle: { color: t.splitLine } },
        axisLine: { show: false },
      },
      series: [
        {
          name: 'Efficient Frontier',
          type: 'line',
          data: frontierLine,
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { color: t.series[1], width: 2 },
        },
        {
          name: 'Assets',
          type: 'scatter',
          data: assetPoints,
          symbol: 'diamond',
          symbolSize: 7,
          itemStyle: { color: t.textMuted },
          label: {
            show: true,
            position: 'right',
            formatter: '{b}',
            fontSize: 9,
            fontFamily: TERMINAL_MONO_STACK,
            color: t.textMuted,
          },
        },
        {
          name: 'Optimizers',
          type: 'scatter',
          data: optPoints,
          labelLayout: { moveOverlap: 'shiftY' },
          z: 5,
        },
      ],
    };
  }, [analysis, allocConfig.selectedOptimizer, theme, t]);

  // Quasi-Diagonalized Correlation Heatmap
  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    const base = getTerminalChartBase(theme);
    const syms = analysis.hrp.orderedSymbols;
    const mat = analysis.hrp.orderedCorr;
    const cells: Array<[number, number, number]> = [];
    for (let i = 0; i < syms.length; i++) {
      for (let j = 0; j < syms.length; j++) {
        cells.push([j, i, Number((mat[i][j] ?? 0).toFixed(2))]);
      }
    }

    return {
      ...base,
      grid: { top: 8, left: 66, right: 14, bottom: 48 },
      tooltip: {
        ...base.tooltip,
        trigger: 'item',
        formatter: buildTerminalTooltip(
          theme,
          (val) => {
            const v = Array.isArray(val) ? val : [];
            const corr = typeof v[2] === 'number' && Number.isFinite(v[2]) ? v[2].toFixed(2) : '—';
            return `ρ = ${corr}`;
          },
          (entries) => {
            const v = Array.isArray(entries[0]?.value) ? entries[0].value : [];
            const cx = typeof v[0] === 'number' ? v[0] : -1;
            const cy = typeof v[1] === 'number' ? v[1] : -1;
            return `${syms[cy] ?? '—'} × ${syms[cx] ?? '—'}`;
          },
        ),
      },
      xAxis: {
        type: 'category',
        data: syms,
        axisLabel: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, rotate: syms.length > 7 ? 35 : 0 },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'category',
        data: syms,
        axisLabel: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      visualMap: {
        min: -1,
        max: 1,
        show: false,
        inRange: { color: getDivergingHeatmapPalette(theme) },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: {
            show: syms.length <= 10,
            fontSize: 9,
            fontFamily: TERMINAL_MONO_STACK,
            color: t.textPrimary,
            formatter: (params: unknown) => {
              const p = params as { value: [number, number, number] };
              return p.value[2].toFixed(2);
            },
          },
          itemStyle: { borderColor: t.bgPanel, borderWidth: 1 },
        },
      ],
    };
  }, [analysis, theme, t]);

  // Weight vs Risk Contribution Grouped Bar Chart
  const rcBarOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis || !activePort) return {};
    const base = getTerminalChartBase(theme);
    const syms = analysis.aligned.symbols;
    const weightsPct = activePort.weights.map((w) => Number((w * 100).toFixed(2)));
    const rcPct = activePort.riskContributionsPct.map((v) => Number(v.toFixed(2)));
    const targetPct = 100 / Math.max(1, syms.length);

    return {
      ...base,
      grid: { top: 24, left: 42, right: 16, bottom: syms.length > 7 ? 44 : 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: buildTerminalTooltip(theme, (val) => {
          const num = Number(val);
          return Number.isFinite(num) ? `${num.toFixed(2)}%` : '—';
        }),
      },
      xAxis: {
        type: 'category',
        data: syms,
        axisLabel: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, rotate: syms.length > 7 ? 30 : 0 },
        axisLine: { lineStyle: { color: t.borderSubtle } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}%' },
        splitLine: { lineStyle: { color: t.splitLine } },
      },
      series: [
        {
          name: 'Weight %',
          type: 'bar',
          data: weightsPct,
          itemStyle: { color: t.series[1] },
          barMaxWidth: 20,
        },
        {
          name: 'Risk Contrib %',
          type: 'bar',
          data: rcPct,
          itemStyle: { color: t.series[2] },
          barMaxWidth: 20,
          markLine:
            activePort.id === 'erc'
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: t.pos, type: 'dashed', width: 1 },
                  label: { formatter: `Target ${targetPct.toFixed(1)}%`, fontSize: 9, color: t.pos, fontFamily: TERMINAL_MONO_STACK },
                  data: [{ yAxis: targetPct }],
                }
              : undefined,
        },
      ],
    };
  }, [analysis, activePort, theme, t]);

  // Walk-Forward OOS Chart
  const wfOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis || !analysis.walkForward) return {};
    const base = getTerminalChartBase(theme);
    const wfMap = analysis.walkForward;
    const dates = wfMap.hrp.dates;
    const showIds: OptimizerId[] = Array.from(new Set(['hrp', 'erc', 'gmv', 'msr', 'ew', allocConfig.selectedOptimizer]));

    return {
      ...base,
      legend: {
        show: true,
        top: 0,
        left: 8,
        itemWidth: 12,
        itemHeight: 2,
        itemGap: 12,
        textStyle: { color: t.textSecondary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { top: 28, left: 48, right: 54, bottom: 26 },
      tooltip: {
        ...base.tooltip,
        trigger: 'axis',
        formatter: buildTerminalTooltip(theme, (val) => {
          const num = Number(val);
          if (!Number.isFinite(num)) return '—';
          return wfMetric === 'equity' ? `${num.toFixed(2)}x` : `${num.toFixed(2)}%`;
        }),
      },
      xAxis: {
        ...getTerminalXAxisDefaults(theme),
        type: 'category',
        data: dates,
      },
      yAxis: {
        ...getRightYAxisDefaults(theme),
        type: 'value',
        axisLabel: {
          color: t.textMuted,
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          formatter: (v: number) => (wfMetric === 'equity' ? `${v.toFixed(2)}x` : `${v.toFixed(1)}%`),
        },
      },
      series: showIds.map((id) => {
        const s = wfMap[id];
        const isSel = id === allocConfig.selectedOptimizer;
        return {
          name: s.label,
          type: 'line',
          showSymbol: false,
          data: wfMetric === 'equity' ? s.equityCurve.map((v) => Number(v.toFixed(4))) : s.drawdownPct.map((v) => Number(v.toFixed(2))),
          lineStyle: {
            color: OPTIMIZER_COLORS[id](t),
            width: isSel ? 2.2 : 1.25,
            type: id === 'ew' ? 'dashed' : 'solid',
          },
          z: isSel ? 5 : 2,
        };
      }),
    };
  }, [analysis, wfMetric, allocConfig.selectedOptimizer, theme, t]);

  const horseraceRows = useMemo<HorseraceRow[]>(() => {
    if (!analysis) return [];
    return OPTIMIZER_ORDER.map((id) => {
      const p = analysis.portfolios[id];
      return {
        id,
        label: p.label,
        annReturn: p.annReturn,
        annVol: p.annVol,
        sharpe: p.sharpe,
        sortino: p.sortino ?? null,
        maxDrawdown: p.maxDrawdown ?? null,
        effectiveBets: p.effectiveBets,
        diversificationRatio: p.diversificationRatio,
        cvar95: p.historicalCvar95Daily,
        turnover: p.turnoverAvg ?? null,
      };
    });
  }, [analysis]);

  const horseraceCols: DataTableColumn<HorseraceRow>[] = [
    {
      key: 'label',
      header: 'Optimizer',
      render: (r) => (
        <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium">
          <span
            className="inline-block h-2 w-2 shrink-0"
            style={{ backgroundColor: OPTIMIZER_COLORS[r.id](t) }}
          />
          {r.label}
        </span>
      ),
    },
    { key: 'annReturn', header: 'Ann Ret', align: 'right', render: (r) => <span className={r.annReturn >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(r.annReturn, 1)}</span> },
    { key: 'annVol', header: 'Ann Vol', align: 'right', render: (r) => fmtPct(r.annVol, 1) },
    { key: 'sharpe', header: 'Sharpe', align: 'right', render: (r) => fmtNum(r.sharpe, 2) },
    { key: 'sortino', header: 'Sortino', align: 'right', render: (r) => (r.sortino !== null ? fmtNum(r.sortino, 2) : '—') },
    { key: 'maxDrawdown', header: 'OOS DD', align: 'right', render: (r) => (r.maxDrawdown !== null ? <span className="text-[var(--neg)]">-{fmtPct(r.maxDrawdown, 1)}</span> : '—') },
    { key: 'eff', header: 'Eff Bets', align: 'right', render: (r) => fmtNum(r.effectiveBets, 2) },
    { key: 'div', header: 'Div Ratio', align: 'right', render: (r) => fmtNum(r.diversificationRatio, 2) },
    { key: 'cvar', header: 'CVaR 95%', align: 'right', render: (r) => fmtPct(r.cvar95, 2) },
    { key: 'to', header: 'Turnover', align: 'right', render: (r) => (r.turnover !== null ? fmtPct(r.turnover, 0) : '—') },
  ];

  const breakdownRows = useMemo<BreakdownRow[]>(() => {
    if (!analysis || !activePort) return [];
    return analysis.aligned.symbols.map((sym, i) => ({
      symbol: sym,
      weight: activePort.weights[i] ?? 0,
      notional: (activePort.weights[i] ?? 0) * allocConfig.capitalNotional,
      annVol: analysis.assetVolsAnn[i] ?? 0,
      mcr: activePort.marginalRiskContrib[i] ?? 0,
      rcPct: activePort.riskContributionsPct[i] ?? 0,
      pi: analysis.blackLitterman.impliedReturns[i] ?? 0,
      muBl: analysis.blackLitterman.posteriorReturns[i] ?? 0,
      lastPrice: analysis.aligned.lastPrices[i] ?? 0,
    }));
  }, [analysis, activePort, allocConfig.capitalNotional]);

  const breakdownCols: DataTableColumn<BreakdownRow>[] = [
    { key: 'sym', header: 'Asset', render: (r) => <span className="font-mono font-semibold text-[var(--text-primary)]">{r.symbol}</span> },
    { key: 'w', header: 'Weight', align: 'right', render: (r) => <span className="text-[var(--accent-primary)] font-medium">{fmtPct(r.weight, 1)}</span> },
    { key: 'not', header: 'Notional', align: 'right', render: (r) => `$${Math.round(r.notional).toLocaleString()}` },
    { key: 'vol', header: 'Ann Vol', align: 'right', render: (r) => fmtPct(r.annVol, 1) },
    { key: 'mcr', header: 'MCR', align: 'right', render: (r) => fmtPct(r.mcr, 2) },
    { key: 'rc', header: 'RC %', align: 'right', render: (r) => `${r.rcPct.toFixed(1)}%` },
    { key: 'pi', header: 'BL Π', align: 'right', render: (r) => fmtPct(r.pi, 1) },
    { key: 'mubl', header: 'BL μ*', align: 'right', render: (r) => <span className={r.muBl >= r.pi ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(r.muBl, 1)}</span> },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Ledoit-Wolf Linear Shrinkage',
      latex: '\\hat{\\Sigma}_{\\text{LW}} = (1 - \\hat{\\delta}^*) S + \\hat{\\delta}^* F, \\quad \\hat{\\delta}^* \\in [0, 1]',
      value: analysis ? `δ* = ${analysis.lw.shrinkageIntensity.toFixed(3)}` : undefined,
      note: 'Optimal analytical shrinkage minimizing expected Frobenius loss toward constant-correlation or scaled-identity target.',
    },
    {
      label: 'HRP Correlation Distance & Recursive Bisection',
      latex: 'd_{i,j} = \\sqrt{\\tfrac{1}{2}(1 - \\rho_{i,j})}, \\qquad \\alpha = 1 - \\frac{V_L}{V_L + V_R}',
      value: analysis ? `Linkage: ${allocConfig.linkage}` : undefined,
      note: 'Lopez de Prado (2016): tree clustering, quasi-diagonalization, and inverse-variance split across bisected sub-clusters.',
    },
    {
      label: 'Equal Risk Contribution (Spinu Log-Barrier)',
      latex: '\\min_{y > 0}\\; \\tfrac{1}{2} y^\\top \\hat{\\Sigma}_{\\text{LW}} y - \\frac{1}{N} \\sum_{i=1}^N \\ln y_i, \\quad w_i = \\frac{y_i}{\\sum_j y_j}',
      value: analysis ? `Max RC Dev: ${(analysis.portfolios.erc.maxRcDeviation * 100).toFixed(3)}%` : undefined,
      note: 'Damped Newton-Raphson with exact analytical Hessian guarantees RC_i = sigma_p / N.',
    },
    {
      label: 'Black-Litterman Posterior Mean',
      latex: '\\mu_{\\text{BL}} = \\left[(\\tau \\Sigma)^{-1} + P^\\top \\Omega^{-1} P\\right]^{-1} \\left[(\\tau \\Sigma)^{-1} \\Pi + P^\\top \\Omega^{-1} Q\\right]',
      value: analysis ? `${analysis.blackLitterman.viewCount} views · τ=${allocConfig.blTau}` : undefined,
      note: 'Idzorek confidence-weighted view variance Omega_kk = ((1-c)/c) p_k^T (tau Sigma) p_k.',
    },
    {
      label: 'Rockafellar-Uryasev Min-CVaR (95%)',
      latex: '\\min_{w \\in \\Delta,\\; \\zeta}\\; \\zeta + \\frac{1}{(1-\\alpha) T} \\sum_{t=1}^T \\max(-r_t^\\top w - \\zeta, 0)',
      value: analysis ? `CVaR95: ${fmtPct(analysis.portfolios.min_cvar.historicalCvar95Daily, 2)}` : undefined,
      note: 'Empirical tail-loss minimization over the capped long-only simplex via smooth Huber-ReLU projected gradient.',
    },
  ];

  return (
    <div className="flex flex-col min-w-0 bg-[var(--bg-seam)] gap-px">
      {/* Top Basket & Preset Controls Bar */}
      <div className="bg-[var(--bg-elevated)] px-3 py-2 flex flex-col gap-2 border-b border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {ALLOC_BASKET_PRESETS.map((p) => {
              const active = allocBasket.join(',') === p.symbols.join(',');
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setAllocBasket([...p.symbols])}
                  className={`h-6 px-2 font-mono text-[10px] border cursor-pointer transition-colors ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleLoadWatchlist}
              className="h-6 px-2 font-mono text-[10px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer transition-colors"
            >
              Load Watchlist
            </button>
          </div>

          <form onSubmit={handleAddSymbol} className="flex items-center gap-1">
            <input
              type="text"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              placeholder="+ Ticker (e.g. GLD)"
              className="h-6 w-36 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-2 font-mono text-[10px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="submit"
              aria-label="Add symbol to basket"
              className="h-6 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer flex items-center gap-1 font-mono text-[10px]"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {allocBasket.map((sym) => (
            <span
              key={sym}
              className="inline-flex items-center gap-1 h-5 px-1.5 bg-[var(--bg-control)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-primary)]"
            >
              {sym}
              <button
                type="button"
                aria-label={`Remove ${sym}`}
                onClick={() => handleRemoveSymbol(sym)}
                className="text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer leading-none"
              >
                ×
              </button>
            </span>
          ))}
          <span className="ml-2 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
            {allocBasket.length}/15 assets
            {analysis ? ` · T=${analysis.aligned.nObs} aligned` : ''}
          </span>
        </div>

        {/* Optimizer Hyperparameter Row */}
        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[var(--border-subtle)]">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">Shrinkage</span>
            <SegmentedControl<ShrinkageTarget>
              value={allocConfig.shrinkageTarget}
              onChange={(v) => updateAllocConfig({ shrinkageTarget: v })}
              options={[
                { value: 'constant_corr', label: 'Const Corr' },
                { value: 'scaled_identity', label: 'Scaled Id' },
              ]}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">HRP</span>
            <SegmentedControl<HrpLinkage>
              value={allocConfig.linkage}
              onChange={(v) => updateAllocConfig({ linkage: v })}
              options={[
                { value: 'single', label: 'Single' },
                { value: 'average', label: 'Avg' },
                { value: 'ward', label: 'Ward' },
              ]}
            />
          </div>

          <label className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-secondary)]">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Cap</span>
            <input
              type="range"
              min={0.15}
              max={1.0}
              step={0.05}
              value={allocConfig.maxWeightCap}
              onChange={(e) => updateAllocConfig({ maxWeightCap: Number(e.target.value) })}
              className="w-20 accent-[var(--accent-primary)]"
            />
            <span className="tabular-nums text-[var(--text-primary)]">{Math.round(allocConfig.maxWeightCap * 100)}%</span>
          </label>

          <div className="flex items-center gap-1.5 ml-auto">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">WF</span>
            <SegmentedControl<string>
              value={String(allocConfig.wfWindowDays)}
              onChange={(v) => updateAllocConfig({ wfWindowDays: (v === '252' ? 252 : 126) as 126 | 252 })}
              options={[
                { value: '126', label: '126d' },
                { value: '252', label: '252d' },
              ]}
            />
            <SegmentedControl<RebalanceCadence>
              value={allocConfig.wfCadence}
              onChange={(v) => updateAllocConfig({ wfCadence: v })}
              options={[
                { value: 'monthly', label: 'Mo' },
                { value: 'quarterly', label: 'Qtr' },
              ]}
            />
          </div>
        </div>
      </div>

      {analysis?.aligned.lowSampleWarning && (
        <div className="px-3 py-1.5 bg-[var(--warn-soft)] text-[var(--warn)] font-mono text-[10px] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <span>
            Low aligned sample under active regime filter (T = {analysis.aligned.nObs} &lt; 60). Ledoit-Wolf shrinkage floor reinforced to 0.20 for stability.
          </span>
          <StatusPill tone="warn">LOW SAMPLE</StatusPill>
        </div>
      )}

      {loading && !analysis && <TerminalSkeleton label="Fetching synchronized multi-asset basket & running optimizers" />}

      {error && !loading && (
        <div className="p-6 bg-[var(--bg-panel)] font-mono text-[11px] text-[var(--neg)] text-center">
          {error}
        </div>
      )}

      {analysis && activePort && (
        <>
          {/* 6-Cell KPI Strip */}
          <KpiStrip>
            <KpiCell
              label="Selected Optimizer"
              value={activePort.label}
              sub={`SR ${fmtNum(activePort.sharpe, 2)} · Max W ${fmtPct(Math.max(...activePort.weights), 1)}`}
              tone="accent"
            />
            <KpiCell
              label="Ann Return / Vol"
              value={fmtPct(activePort.annReturn, 1)}
              sub={`Vol ${fmtPct(activePort.annVol, 1)}`}
              tone={activePort.annReturn >= 0 ? 'pos' : 'neg'}
            />
            <KpiCell
              label="Effective Bets (1/HHI)"
              value={fmtNum(activePort.effectiveBets, 2)}
              sub={`of ${analysis.aligned.nAssets} assets`}
            />
            <KpiCell
              label="Diversification Ratio"
              value={fmtNum(activePort.diversificationRatio, 2)}
              sub={`Max RC ${activePort.maxRiskContributionPct.toFixed(1)}%`}
              tone={activePort.diversificationRatio >= 1.25 ? 'pos' : 'default'}
            />
            <KpiCell
              label="LW Shrinkage δ*"
              value={analysis.lw.shrinkageIntensity.toFixed(3)}
              sub={`κ: ${Number.isFinite(analysis.lw.sampleConditionNumber) ? analysis.lw.sampleConditionNumber.toFixed(0) : '∞'} → ${analysis.lw.shrunkConditionNumber.toFixed(0)}`}
            />
            <KpiCell
              label={activePort.oosSharpe !== undefined ? 'OOS Sharpe / MaxDD' : 'Aligned Obs (T)'}
              value={activePort.oosSharpe !== undefined ? fmtNum(activePort.oosSharpe, 2) : String(analysis.aligned.nObs)}
              sub={activePort.maxDrawdown !== undefined ? `DD -${fmtPct(activePort.maxDrawdown, 1)}` : `RF ${fmtPct(analysis.riskFreeRate, 1)}`}
              tone={activePort.oosSharpe !== undefined && activePort.oosSharpe >= 0.5 ? 'pos' : 'default'}
            />
          </KpiStrip>

          {/* Row 1: Efficient Frontier & HRP Dendrogram */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title="25-Point Efficient Frontier & Optimizers"
              subtitle={`Cap ${Math.round(analysis.maxWeightCap * 100)}% · RF ${fmtPct(analysis.riskFreeRate, 1)}`}
              className="lg:col-span-7"
            >
              <SyncedChart option={frontierOption} height={300} syncGroup={false} theme={theme} />
            </TerminalPanel>

            <TerminalPanel
              title={`HRP Merge Dendrogram (${allocConfig.linkage})`}
              subtitle="d = sqrt(0.5 * (1 - rho))"
              className="lg:col-span-5"
            >
              <HrpDendrogramSvg
                nodes={analysis.hrp.nodes}
                rootId={analysis.hrp.rootId}
                leafOrder={analysis.hrp.leafOrder}
                symbols={analysis.aligned.symbols}
                theme={theme}
              />
            </TerminalPanel>
          </div>

          {/* Row 2: Quasi-Diagonalized Correlation & Weight vs Risk Contribution */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title="Quasi-Diagonalized Correlation Matrix"
              subtitle="Ordered by HRP tree traversal"
              className="lg:col-span-5"
            >
              <SyncedChart option={heatmapOption} height={320} syncGroup={false} theme={theme} />
            </TerminalPanel>

            <TerminalPanel
              title={`Weight vs Risk Contribution (${activePort.label})`}
              subtitle={`Max RC dev ${(activePort.maxRcDeviation * 100).toFixed(2)}% vol`}
              className="lg:col-span-7"
            >
              <SyncedChart option={rcBarOption} height={320} syncGroup={false} theme={theme} />
            </TerminalPanel>
          </div>

          {/* Row 3: Walk-Forward Out-of-Sample Chart */}
          <TerminalPanel
            title={`Walk-Forward Out-of-Sample (${allocConfig.wfWindowDays}d / ${allocConfig.wfCadence} / ${allocConfig.wfCostBps} bps)`}
            subtitle={analysis.walkForward ? `${analysis.walkForward.hrp.dates.length} OOS bars` : 'Extend range (2Y/5Y) for walk-forward backtest'}
            right={
              <SegmentedControl<'equity' | 'drawdown'>
                value={wfMetric}
                onChange={setWfMetric}
                options={[
                  { value: 'equity', label: 'Equity' },
                  { value: 'drawdown', label: 'Drawdown' },
                ]}
              />
            }
          >
            {analysis.walkForward ? (
              <SyncedChart option={wfOption} height={280} syncGroup={MASTER_SYNC_GROUP} theme={theme} />
            ) : (
              <div className="h-[180px] flex items-center justify-center font-mono text-[11px] text-[var(--text-muted)]">
                Need at least {allocConfig.wfWindowDays + 20} aligned daily observations. Switch Range to 2Y or 5Y.
              </div>
            )}
          </TerminalPanel>

          {/* Row 4: Optimizer Horserace Table + Export to STRESS Bar */}
          <TerminalPanel
            title="Optimizer Horserace (Click Row to Inspect & Export)"
            noPadding
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                Active: <span className="text-[var(--text-primary)] font-semibold">{activePort.label}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[10px] text-[var(--text-muted)]">Notional $</span>
                <input
                  type="number"
                  min={1000}
                  step={10000}
                  value={allocConfig.capitalNotional}
                  onChange={(e) => updateAllocConfig({ capitalNotional: Math.max(1000, Number(e.target.value) || 100000) })}
                  className="h-5 w-24 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] tabular-nums text-[var(--text-primary)]"
                />
                <SegmentedControl<'replace' | 'append'>
                  value={allocConfig.stressExportMode}
                  onChange={(v) => updateAllocConfig({ stressExportMode: v })}
                  options={[
                    { value: 'replace', label: 'Replace' },
                    { value: 'append', label: 'Append' },
                  ]}
                />
                <button
                  type="button"
                  onClick={handleSendToStress}
                  className="h-5 px-2 bg-[var(--accent-primary-soft)] border border-[var(--accent-primary)] text-[var(--accent-primary)] font-mono text-[10px] font-semibold flex items-center gap-1 cursor-pointer hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] transition-colors whitespace-nowrap"
                >
                  Send to STRESS <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>
            <DataTable
              columns={horseraceCols}
              rows={horseraceRows}
              rowKey={(r) => r.id}
              activeRowKey={allocConfig.selectedOptimizer}
              onRowClick={(r) => updateAllocConfig({ selectedOptimizer: r.id })}
            />
          </TerminalPanel>

          {/* Row 5: Asset Weight Breakdown & Black-Litterman View Builder */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
            <TerminalPanel
              title={`Weight & Risk Ledger (${activePort.label})`}
              noPadding
            >
              <DataTable
                columns={breakdownCols}
                rows={breakdownRows}
                rowKey={(r) => r.symbol}
                maxHeight="260px"
              />
            </TerminalPanel>

            <TerminalPanel
              title="Black-Litterman View Builder"
              subtitle={`τ=${allocConfig.blTau} · λ=${allocConfig.blRiskAversion}`}
              right={
                <button
                  type="button"
                  onClick={handleSeedMomentum}
                  className="h-5 px-2 border border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-primary)] font-mono text-[10px] flex items-center gap-1 hover:border-[var(--accent-primary)] cursor-pointer transition-colors"
                >
                  <Sparkles className="h-3 w-3 text-[var(--accent-primary)]" /> Seed Momentum
                </button>
              }
            >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <SegmentedControl<'absolute' | 'relative'>
                    value={viewKind}
                    onChange={setViewKind}
                    options={[
                      { value: 'relative', label: 'A > B' },
                      { value: 'absolute', label: 'Abs A' },
                    ]}
                  />
                  <select
                    value={viewA}
                    onChange={(e) => setViewA(e.target.value)}
                    className="h-6 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
                  >
                    {analysis.aligned.symbols.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  {viewKind === 'relative' && (
                    <select
                      value={viewB}
                      onChange={(e) => setViewB(e.target.value)}
                      className="h-6 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
                    >
                      {analysis.aligned.symbols.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  )}
                  <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                    Ret%
                    <input
                      type="number"
                      step={0.5}
                      value={viewRetPct}
                      onChange={(e) => setViewRetPct(Number(e.target.value))}
                      className="h-6 w-14 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1 font-mono text-[10px] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                    Conf%
                    <input
                      type="number"
                      min={10}
                      max={95}
                      step={5}
                      value={viewConfPct}
                      onChange={(e) => setViewConfPct(Number(e.target.value))}
                      className="h-6 w-12 bg-[var(--bg-control)] border border-[var(--border-subtle)] px-1 font-mono text-[10px] text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleAddView}
                    className="h-6 px-2 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-mono text-[10px] cursor-pointer"
                  >
                    + Add View
                  </button>
                </div>

                {allocConfig.blViews.length === 0 ? (
                  <div className="py-5 text-center font-mono text-[10px] text-[var(--text-muted)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    No active views — posterior μ* equals equilibrium implied returns Π.
                  </div>
                ) : (
                  <div className="flex flex-col gap-1 max-h-[160px] overflow-y-auto">
                    {allocConfig.blViews.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between px-2 py-1.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px]"
                      >
                        <span className="text-[var(--text-primary)]">
                          {v.kind === 'absolute'
                            ? `${v.assetA} = ${(v.expectedReturnAnn * 100).toFixed(1)}%`
                            : `${v.assetA} outperforms ${v.assetB} by ${(v.expectedReturnAnn * 100).toFixed(1)}%`}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[var(--series-4)] tabular-nums">
                            Conf {Math.round(v.confidence * 100)}%
                          </span>
                          <button
                            type="button"
                            aria-label="Delete view"
                            onClick={() => updateAllocConfig({ blViews: allocConfig.blViews.filter((x) => x.id !== v.id) })}
                            className="text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TerminalPanel>
          </div>
        </>
      )}

      <EquationDrawer equations={equations} />
    </div>
  );
};
