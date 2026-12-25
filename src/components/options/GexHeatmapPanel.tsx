import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts';
import {
  buildGEXHeatmapMatrix,
  formatGexCellLabel,
  type GEXGreekMode,
  type GEXMetricMode,
  type GEXRangeFilter,
  type GEXWeightMode,
} from '../../lib/quant/gex-heatmap';
import { OptionsResponse, ThemeMode } from '../../lib/quant/types';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel, ToggleChip } from '../terminal/Panel';
import { fmtNum, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  getDivergingHeatmapPalette,
} from '../../lib/charts/terminal-theme';
import {
  buildHeatmapHoverPayload,
  fmtSignedM,
  type GexHeatmapHoverTarget,
} from './gexHoverCard';
import {
  PersistentHoverCard,
  type PersistentHoverCardHandle,
} from './PersistentHoverCard';
import {
  findNearestStrikeIndex,
  type StrikeSyncBus,
} from './strikeLink';
import { useCrosshairSync } from '../../providers/CrosshairSyncProvider';
import { parseTemporalMs } from '../../lib/charts/crosshairSync';

const HEATMAP_SYNC_X_AXES: readonly number[] = [0, 2];
const EXPIRY_SYNC_MAX_GAP_MS = 45 * 86_400_000;

interface GexHeatmapPanelProps {
  options: OptionsResponse;
  theme: ThemeMode;
  onExpirationChange: (exp: string) => void;
  linkedStrike?: number | null;
  onSelectStrike?: (strike: number) => void;
  strikeSyncBus?: StrikeSyncBus;
}

const GREEK_OPTIONS: { id: GEXGreekMode; label: string; code: string; unit: string; title: string }[] = [
  { id: 'gamma', label: 'Gamma', code: 'GEX', unit: 'per 1% S', title: 'Gamma Exposure (GEX) Strike Heatmap' },
  { id: 'vanna', label: 'Vanna', code: 'VEX', unit: 'per 1v IV', title: 'Vanna Exposure (VEX) Strike Heatmap' },
  { id: 'charm', label: 'Charm', code: 'CEX', unit: 'per day', title: 'Charm Exposure (CEX) Strike Heatmap' },
];

const METRIC_OPTIONS: { id: GEXMetricMode; label: string }[] = [
  { id: 'net', label: 'Net' },
  { id: 'call', label: 'Calls' },
  { id: 'put', label: 'Puts' },
  { id: 'abs', label: 'Gross' },
];

const WEIGHT_OPTIONS: { id: GEXWeightMode; label: string }[] = [
  { id: 'oi', label: 'OI' },
  { id: 'volume', label: 'Vol' },
];

const RANGE_OPTIONS: { id: GEXRangeFilter; label: string }[] = [
  { id: '5', label: '±5%' },
  { id: '10', label: '±10%' },
  { id: '15', label: '±15%' },
  { id: '25', label: '±25%' },
  { id: 'all', label: 'All' },
];

function getSequentialPalette(metric: GEXMetricMode, theme: ThemeMode): string[] {
  if (metric === 'call') {
    return theme === 'dark'
      ? ['#101319', '#112A24', '#0F4A3A', '#0E6F54', '#129A72', '#19C893']
      : ['#F4F6F9', '#D5EFE5', '#9ADCC3', '#52BC96', '#16966C', '#0A6D44'];
  }
  if (metric === 'put') {
    // visualMap spans [-max, 0]: leftmost is most negative (brightest crimson), rightmost is 0 (surface)
    return theme === 'dark'
      ? ['#F04452', '#C93040', '#962332', '#5B1B26', '#2A141A', '#101319']
      : ['#B91C32', '#DC3E52', '#EB7382', '#F4AEB6', '#FADCE0', '#F4F6F9'];
  }
  if (metric === 'abs') {
    return theme === 'dark'
      ? ['#101319', '#162436', '#154C61', '#188196', '#D48A11', '#F5B82E']
      : ['#F4F6F9', '#D7EAF0', '#92CADB', '#2E8FA8', '#D1820E', '#B45309'];
  }
  return getDivergingHeatmapPalette(theme);
}

function pickCellLabelColor(
  value: number,
  colorMin: number,
  colorMax: number,
  metric: GEXMetricMode,
  theme: ThemeMode,
): string {
  const span = Math.max(colorMax - colorMin, 1e-9);
  const norm = Math.max(0, Math.min(1, (value - colorMin) / span));
  if (metric === 'net') {
    const intensity = Math.abs(norm - 0.5) * 2; // 0 neutral -> 1 extreme
    if (theme === 'dark') return intensity > 0.38 ? '#F8FAFC' : '#94A3B8';
    return intensity > 0.58 ? '#FFFFFF' : '#1E293B';
  }
  const intensity = metric === 'put' ? 1 - norm : norm;
  if (theme === 'dark') {
    if (metric === 'abs' && intensity > 0.68) return '#08090B';
    return intensity > 0.35 ? '#F8FAFC' : '#94A3B8';
  }
  return intensity > 0.55 ? '#FFFFFF' : '#1E293B';
}

function fmtUnsignedM(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1000) return `$${(abs / 1000).toFixed(2)}B`;
  if (abs >= 100) return `$${abs.toFixed(0)}M`;
  if (abs >= 10) return `$${abs.toFixed(1)}M`;
  return `$${abs.toFixed(2)}M`;
}

export const GexHeatmapPanel: React.FC<GexHeatmapPanelProps> = ({
  options,
  theme,
  onExpirationChange,
  linkedStrike = null,
  onSelectStrike,
  strikeSyncBus,
}) => {
  const [greek, setGreek] = useState<GEXGreekMode>('gamma');
  const [metric, setMetric] = useState<GEXMetricMode>('net');
  const [weight, setWeight] = useState<GEXWeightMode>('oi');
  const [rangePct, setRangePct] = useState<GEXRangeFilter>('15');
  const [showValues, setShowValues] = useState(true);
  const [sqrtScale, setSqrtScale] = useState(true);

  const t = TERMINAL_TOKENS[theme];
  const greekMeta = GREEK_OPTIONS.find((g) => g.id === greek) ?? GREEK_OPTIONS[0];

  const matrix = useMemo(
    () =>
      buildGEXHeatmapMatrix(options, {
        greek,
        metric,
        weight,
        rangePct,
        maxStrikeBins: 30,
      }),
    [options, greek, metric, weight, rangePct],
  );

  const crosshairSync = useCrosshairSync();
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const chartInstRef = useRef<ECharts | null>(null);
  const syncedHighlightIdxRef = useRef<number>(-1);
  const syncedExpIdxRef = useRef<number>(-1);
  const hoverCardRef = useRef<PersistentHoverCardHandle | null>(null);
  const hoveredTargetRef = useRef<GexHeatmapHoverTarget | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerInsideRef = useRef(false);
  const [isCompactWidth, setIsCompactWidth] = useState(false);
  const latestDataRef = useRef({ matrix, greekMeta, weight, theme, onExpirationChange, onSelectStrike, strikeSyncBus, crosshairSync });
  latestDataRef.current = { matrix, greekMeta, weight, theme, onExpirationChange, onSelectStrike, strikeSyncBus, crosshairSync };

  const expSyncValues = useMemo(
    () => matrix.expirations.map((e) => e.exp),
    [matrix.expirations],
  );

  const handleSyncTimeHover = useCallback((dataIndex: number, _epochMs: number, instance: ECharts) => {
    const prevIdx = syncedExpIdxRef.current;
    if (prevIdx >= 0 && prevIdx !== dataIndex) {
      instance.dispatchAction({ type: 'downplay', seriesId: 'gex-hm-exp-bar', dataIndex: prevIdx });
    }
    syncedExpIdxRef.current = dataIndex;
    instance.dispatchAction({ type: 'highlight', seriesId: 'gex-hm-exp-bar', dataIndex });
  }, []);

  const handleSyncTimeClear = useCallback((instance: ECharts) => {
    const prevIdx = syncedExpIdxRef.current;
    if (prevIdx >= 0) {
      instance.dispatchAction({ type: 'downplay', seriesId: 'gex-hm-exp-bar', dataIndex: prevIdx });
      syncedExpIdxRef.current = -1;
    }
  }, []);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 0;
      setIsCompactWidth((prev) => {
        const next = w > 0 && w < 820;
        return prev === next ? prev : next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Subscribe to sibling strike hover events (zero React re-renders)
  useEffect(() => {
    if (!strikeSyncBus) return;
    return strikeSyncBus.subscribe((evt) => {
      if (evt.sourceId === 'gex-heatmap') return;
      const inst = chartInstRef.current;
      if (!inst || inst.isDisposed()) return;
      const prevIdx = syncedHighlightIdxRef.current;
      if (prevIdx >= 0) {
        inst.dispatchAction({ type: 'downplay', seriesId: 'gex-hm-strike-bar', dataIndex: prevIdx });
        syncedHighlightIdxRef.current = -1;
      }
      if (evt.strike === null) return;
      const strikes = latestDataRef.current.matrix.strikes.map((s) => s.strike);
      const idx = findNearestStrikeIndex(strikes, evt.strike);
      if (idx >= 0) {
        syncedHighlightIdxRef.current = idx;
        inst.dispatchAction({ type: 'highlight', seriesId: 'gex-hm-strike-bar', dataIndex: idx });
      }
    });
  }, [strikeSyncBus]);

  // Compact vertical rhythm so heatmap + expiry dates + color legend fit cleanly above the fold on 1440×900
  const chartHeight = useMemo(() => {
    const nRows = matrix.strikes.length;
    return Math.max(412, Math.min(532, nRows * 19 + 156));
  }, [matrix.strikes.length]);

  // Patch the existing hover-info card DOM strictly in place when WebSocket ticks update `matrix`
  useEffect(() => {
    const target = hoveredTargetRef.current;
    if (!target || !hoverCardRef.current) return;
    if (!matrix.hasExposureData) {
      hoveredTargetRef.current = null;
      hoverCardRef.current.hide();
      return;
    }
    const payload = buildHeatmapHoverPayload(matrix, target, greekMeta, weight, theme);
    if (payload) {
      hoverCardRef.current.update(payload, theme);
    } else {
      hoveredTargetRef.current = null;
      hoverCardRef.current.hide();
    }
  }, [matrix, greekMeta, weight, theme]);

  const handleChartReady = useCallback((instance: ECharts) => {
    chartInstRef.current = instance;
    instance.off('click');
    instance.on('click', (params: unknown) => {
      const { matrix: latestMatrix, onExpirationChange: latestOnExp, onSelectStrike: latestOnStrike } = latestDataRef.current;
      const p = params as { seriesId?: string; dataIndex?: number; value?: unknown };
      if (p.seriesId === 'gex-hm-main' && Array.isArray(p.value) && typeof p.value[0] === 'number') {
        const exp = latestMatrix.expirations[p.value[0]];
        if (exp) latestOnExp(exp.exp);
        if (typeof p.value[1] === 'number') {
          const strikeObj = latestMatrix.strikes[p.value[1]];
          if (strikeObj) latestOnStrike?.(strikeObj.strike);
        }
      } else if (p.seriesId === 'gex-hm-strike-bar' && typeof p.dataIndex === 'number') {
        const strikeObj = latestMatrix.strikes[p.dataIndex];
        if (strikeObj) latestOnStrike?.(strikeObj.strike);
      } else if (p.seriesId === 'gex-hm-exp-bar' && typeof p.dataIndex === 'number') {
        const exp = latestMatrix.expirations[p.dataIndex];
        if (exp) latestOnExp(exp.exp);
      }
    });

    const resolveTarget = (params: unknown): GexHeatmapHoverTarget | null => {
      const p = params as { seriesId?: string; dataIndex?: number; value?: unknown };
      if (p.seriesId === 'gex-hm-main' && Array.isArray(p.value)) {
        const expIdx = Number(p.value[0]);
        const sIdx = Number(p.value[1]);
        if (Number.isInteger(expIdx) && Number.isInteger(sIdx)) {
          return { kind: 'cell', expIdx, sIdx };
        }
      } else if (p.seriesId === 'gex-hm-strike-bar' && typeof p.dataIndex === 'number') {
        return { kind: 'strike', sIdx: p.dataIndex };
      } else if (p.seriesId === 'gex-hm-exp-bar' && typeof p.dataIndex === 'number') {
        return { kind: 'exp', expIdx: p.dataIndex };
      }
      return null;
    };

    const showTargetFromEvent = (params: unknown) => {
      const target = resolveTarget(params);
      if (!target) return;
      hoveredTargetRef.current = target;
      const { matrix: m, greekMeta: gm, weight: w, theme: th, strikeSyncBus: bus, crosshairSync: xSync } = latestDataRef.current;
      if (target.kind === 'cell' || target.kind === 'strike') {
        const sRow = m.strikes[target.sIdx];
        if (sRow) bus?.emitHover('gex-heatmap', sRow.strike);
      } else {
        bus?.emitLeave('gex-heatmap');
      }
      if (target.kind === 'cell' || target.kind === 'exp') {
        const expRow = m.expirations[target.expIdx];
        const ms = expRow ? parseTemporalMs(expRow.exp) : null;
        if (ms !== null) xSync?.emitTime('opt-gex-heatmap-chart', ms, false);
      } else {
        xSync?.clearTime('opt-gex-heatmap-chart');
      }
      const payload = buildHeatmapHoverPayload(m, target, gm, w, th);
      if (!payload) return;
      const ev = (params as { event?: { offsetX?: number; offsetY?: number; event?: MouseEvent } })?.event;
      let px = pointerPosRef.current.x;
      let py = pointerPosRef.current.y;
      if (ev?.event && chartWrapRef.current) {
        const rect = chartWrapRef.current.getBoundingClientRect();
        px = ev.event.clientX - rect.left;
        py = ev.event.clientY - rect.top;
        pointerPosRef.current = { x: px, y: py };
      } else if (typeof ev?.offsetX === 'number' && typeof ev?.offsetY === 'number') {
        px = ev.offsetX;
        py = ev.offsetY + 26;
        pointerPosRef.current = { x: px, y: py };
      }
      hoverCardRef.current?.show(payload, px, py, th);
    };

    instance.off('mouseover');
    instance.on('mouseover', showTargetFromEvent);
    instance.off('mousemove');
    instance.on('mousemove', showTargetFromEvent);
    instance.off('globalout');
    instance.on('globalout', () => {
      // Ignore spurious globalout emitted by ECharts during WebSocket setOption redraws
      if (pointerInsideRef.current) return;
      hoveredTargetRef.current = null;
      hoverCardRef.current?.hide();
      latestDataRef.current.strikeSyncBus?.emitLeave('gex-heatmap');
      latestDataRef.current.crosshairSync?.clearTime('opt-gex-heatmap-chart');
    });
  }, []);

  const handleWrapPointerEnter = useCallback(() => {
    pointerInsideRef.current = true;
  }, []);

  const handleWrapPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    pointerInsideRef.current = true;
    const wrap = chartWrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    pointerPosRef.current = { x: px, y: py };
    if (hoveredTargetRef.current) {
      hoverCardRef.current?.move(px, py);
    }
  }, []);

  const handleWrapPointerLeave = useCallback(() => {
    pointerInsideRef.current = false;
    hoveredTargetRef.current = null;
    hoverCardRef.current?.hide();
    latestDataRef.current.strikeSyncBus?.emitLeave('gex-heatmap');
    latestDataRef.current.crosshairSync?.clearTime('opt-gex-heatmap-chart');
  }, []);

  const option = useMemo<EChartsCoreOption>(() => {
    if (!matrix.hasExposureData || matrix.expirations.length === 0 || matrix.strikes.length === 0) {
      return {};
    }

    const palette = getSequentialPalette(metric, theme);
    const shouldRenderCellLabels =
      showValues && matrix.expirations.length <= 14 && matrix.strikes.length <= 32;

    const expLabels = matrix.expirations.map((e) => e.shortLabel);
    const strikeLabels = matrix.strikes.map((s) => s.label);

    // Normalize color dimension [-1..1] for Net, [0..1] for Calls/Gross, [-1..0] for Puts
    // Sqrt scaling reveals secondary gamma walls even when one near-term King Node dominates (e.g. Vol mode).
    const safeAbsMax = Math.max(matrix.maxAbsCell, 1e-9);
    const toColorScore = (val: number): number => {
      const linearNorm = val / safeAbsMax; // in [-1, 1]
      if (!sqrtScale) return Number(linearNorm.toFixed(4));
      return Number((Math.sign(linearNorm) * Math.pow(Math.abs(linearNorm), 0.52)).toFixed(4));
    };

    const scoreMin = metric === 'call' || metric === 'abs' ? 0 : -1;
    const scoreMax = metric === 'put' ? 0 : 1;

    const heatmapData = matrix.cells.map((cell) => {
      const score = toColorScore(cell.value);
      return {
        value: [cell.expIndex, cell.strikeIndex, Number(cell.value.toFixed(4)), score],
        itemStyle: cell.isKingNode
          ? {
              borderColor: t.accentPrimary,
              borderWidth: 2,
            }
          : {
              borderColor: t.bgPanel,
              borderWidth: 1,
            },
        label: shouldRenderCellLabels
          ? {
              show: Math.abs(cell.value) >= matrix.maxAbsCell * 0.01 || cell.isKingNode,
              color: pickCellLabelColor(score, scoreMin, scoreMax, metric, theme),
              fontWeight: cell.isKingNode ? 700 : 500,
            }
          : { show: false },
      };
    });

    const barColorForValue = (val: number): string => {
      if (metric === 'abs') return t.accentPrimary;
      if (metric === 'call') return t.pos;
      if (metric === 'put') return t.neg;
      return val >= 0 ? t.pos : t.neg;
    };

    const linkedStrikeIdx = findNearestStrikeIndex(
      matrix.strikes.map((s) => s.strike),
      linkedStrike,
    );

    const strikeBarData = matrix.strikes.map((s, idx) => ({
      value: Number(s.metricTotal.toFixed(3)),
      itemStyle: {
        color: barColorForValue(s.metricTotal),
        borderColor: idx === linkedStrikeIdx ? t.accentPrimary : 'transparent',
        borderWidth: idx === linkedStrikeIdx ? 1.5 : 0,
        borderRadius: s.metricTotal >= 0 ? [0, 1, 1, 0] : [1, 0, 0, 1],
      },
    }));

    const expBarData = matrix.expirations.map((e) => ({
      value: Number(e.metricTotal.toFixed(3)),
      itemStyle: {
        color: barColorForValue(e.metricTotal),
        borderColor: e.isSelected ? t.accentPrimary : 'transparent',
        borderWidth: e.isSelected ? 1.5 : 0,
        borderRadius: e.metricTotal >= 0 ? [1, 1, 0, 0] : [0, 0, 1, 1],
      },
    }));

    const metricTitle =
      metric === 'net'
        ? 'Net Dealer GEX'
        : metric === 'call'
          ? 'Call Dealer GEX'
          : metric === 'put'
            ? 'Put Dealer GEX'
            : 'Gross |Gamma| Exposure';

    // Identify the two bracketing strike rows for the true pixel-seam SPOT line
    // (category axes snap fractional markLines to integer row centers; a custom series interpolates the exact seam).
    const spotLabel = `SPOT ${fmtPrice(matrix.spot, matrix.currency)}`;
    let spotRowLo = matrix.spotStrikeIndex;
    let spotRowHi = matrix.spotStrikeIndex;
    let spotFrac = 0.5;
    if (matrix.strikes.length >= 2) {
      let loIdx = -1;
      for (let i = 0; i < matrix.strikes.length - 1; i++) {
        if (matrix.spot >= matrix.strikes[i].strike && matrix.spot <= matrix.strikes[i + 1].strike) {
          loIdx = i;
          break;
        }
      }
      if (loIdx >= 0) {
        spotRowLo = loIdx;
        spotRowHi = loIdx + 1;
        const span = Math.max(matrix.strikes[loIdx + 1].strike - matrix.strikes[loIdx].strike, 1e-9);
        // Clamp slightly toward the seam so the dashed line rests between numbers cleanly
        spotFrac = Math.max(0.45, Math.min(0.55, (matrix.spot - matrix.strikes[loIdx].strike) / span));
      } else if (matrix.spot < matrix.strikes[0].strike) {
        spotRowLo = 0;
        spotRowHi = 0;
        spotFrac = 0;
      } else {
        spotRowLo = matrix.strikes.length - 1;
        spotRowHi = matrix.strikes.length - 1;
        spotFrac = 1;
      }
    }

    const selectedExpIdx = matrix.expirations.findIndex((e) => e.isSelected);
    const maxStrikeBar = Math.max(
      ...matrix.strikes.map((s) => Math.abs(s.metricTotal)),
      1e-3,
    );
    const maxExpBar = Math.max(
      ...matrix.expirations.map((e) => Math.abs(e.metricTotal)),
      1e-3,
    );

    return {
      animation: false,
      // Native ECharts tooltip disabled: hover-info card is persisted & patched in place via refs
      tooltip: {
        show: false,
      },
      // Grid 0: Main Strike × Expiry Heatmap
      // Grid 1: Right-hand Aggregate Strike GEX Profile (pixel-aligned rows)
      // Grid 2: Bottom Aggregate Expiry GEX Profile (pixel-aligned columns)
      grid: isCompactWidth
        ? [
            { left: 66, right: '24%', top: 14, bottom: 126 },
            { left: '77.5%', right: 12, top: 14, bottom: 126 },
            { left: 66, right: '24%', bottom: 66, height: 46 },
          ]
        : [
            { left: 78, right: '20.5%', top: 14, bottom: 126 },
            { left: '80.5%', right: 16, top: 14, bottom: 126 },
            { left: 78, right: '20.5%', bottom: 66, height: 46 },
          ],
      dataZoom: [
        {
          type: 'inside',
          xAxisIndex: [0, 2],
          filterMode: 'none',
        },
        {
          type: 'inside',
          yAxisIndex: [0, 1],
          filterMode: 'none',
        },
      ],
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: expLabels,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            show: false, // shown cleanly under Grid 2 so heatmap & expiry bars read as one matrix
          },
        },
        {
          type: 'value',
          gridIndex: 1,
          min: metric === 'call' || metric === 'abs' ? 0 : -maxStrikeBar,
          max: metric === 'put' ? 0 : maxStrikeBar,
          splitNumber: 2,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: t.textMuted,
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: 9,
            showMinLabel: false,
            showMaxLabel: false,
            formatter: (v: number) => (Math.abs(v) < 0.01 ? '0' : `${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}B` : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}`),
          },
          splitLine: {
            show: true,
            lineStyle: { color: t.splitLine, type: 'dashed' },
          },
          name: 'Σ Strike ($M)',
          nameLocation: 'middle',
          nameGap: 19,
          nameTextStyle: { color: t.textMuted, fontFamily: TERMINAL_MONO_STACK, fontSize: 9 },
        },
        {
          type: 'category',
          gridIndex: 2,
          data: expLabels,
          axisLine: { lineStyle: { color: t.borderSubtle } },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            color: (_value: string, index: number) => (index === selectedExpIdx ? t.accentPrimary : t.textSecondary),
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: 9,
            lineHeight: 11,
            margin: 5,
            fontWeight: (_value: string, index: number) => (index === selectedExpIdx ? 700 : 400),
          },
        },
      ],
      yAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: strikeLabels,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: {
            margin: 6,
            formatter: (_val: string, idx: number) => {
              const s = matrix.strikes[idx];
              if (!s) return _val;
              const tags: string[] = [];
              if (idx === linkedStrikeIdx) tags.push('{lk|◆}');
              if (s.isCallWall) tags.push('{cw|CW}');
              if (s.isPutWall) tags.push('{pw|PW}');
              if (s.isSpotNearest) tags.push('{sp|●}');
              return `${tags.length ? tags.join(' ') + ' ' : ''}{${idx === linkedStrikeIdx ? 'klk' : 'k'}|${s.label}}`;
            },
            rich: {
              k: {
                color: t.textSecondary,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 9.5,
                fontWeight: 500,
              },
              klk: {
                color: t.accentPrimary,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 9.5,
                fontWeight: 700,
              },
              lk: {
                color: t.accentPrimary,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 8.5,
                fontWeight: 700,
              },
              cw: {
                color: t.pos,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 8.5,
                fontWeight: 700,
              },
              pw: {
                color: t.neg,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 8.5,
                fontWeight: 700,
              },
              sp: {
                color: t.accentPrimary,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 8.5,
              },
            },
          },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: strikeLabels,
          axisLine: { lineStyle: { color: t.borderSubtle } },
          axisTick: { show: false },
          axisLabel: { show: false },
          splitLine: { show: false },
        },
        {
          type: 'value',
          gridIndex: 2,
          min: metric === 'call' || metric === 'abs' ? 0 : -maxExpBar,
          max: metric === 'put' ? 0 : maxExpBar,
          splitNumber: 1,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: t.textMuted,
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: 8.5,
            showMinLabel: false,
            formatter: (v: number) => (Math.abs(v) < 0.01 ? '0' : `${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}B` : `${v.toFixed(0)}M`}`),
          },
          splitLine: {
            show: true,
            lineStyle: { color: t.splitLine, type: 'dashed' },
          },
        },
      ],
      visualMap: {
        type: 'continuous',
        seriesIndex: 0,
        dimension: 3,
        min: scoreMin,
        max: scoreMax,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 3,
        itemWidth: 9,
        itemHeight: 220,
        text: [
          metric === 'put' ? '$0' : fmtUnsignedM(matrix.colorMax),
          metric === 'call' || metric === 'abs' ? '$0' : `−${fmtUnsignedM(Math.abs(matrix.colorMin))}`,
        ],
        textGap: 8,
        textStyle: {
          color: t.textMuted,
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
        },
        inRange: { color: palette },
      },
      series: [
        {
          id: 'gex-hm-main',
          name: metricTitle,
          type: 'heatmap',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: heatmapData,
          emphasis: {
            itemStyle: {
              borderColor: t.accentPrimary,
              borderWidth: 2,
            },
          },
          label: {
            show: shouldRenderCellLabels,
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: isCompactWidth ? 7.5 : matrix.strikes.length > 24 ? 8.5 : 9.5,
            formatter: (params: { value?: unknown }) => {
              if (!Array.isArray(params.value) || typeof params.value[2] !== 'number') return '';
              return formatGexCellLabel(params.value[2]);
            },
          },
        },
        ...(linkedStrikeIdx >= 0 && matrix.expirations.length > 0
          ? [
              {
                id: 'gex-hm-linked-strike',
                type: 'custom',
                xAxisIndex: 0,
                yAxisIndex: 0,
                silent: true,
                z: 11,
                tooltip: { show: false },
                data: [[0, linkedStrikeIdx]],
                renderItem: (
                  params: unknown,
                  api: {
                    coord: (val: [number, number]) => [number, number];
                    size?: (val: [number, number]) => [number, number];
                  },
                ) => {
                  const cs = (params as { coordSys?: { x: number; width: number } })?.coordSys;
                  if (!cs) return null;
                  const yCenter = api.coord([0, linkedStrikeIdx])[1];
                  const rowH = api.size ? Math.max(12, api.size([0, 1])[1]) : 18;
                  return {
                    type: 'rect',
                    shape: { x: cs.x, y: yCenter - rowH / 2, width: cs.width, height: rowH },
                    style: {
                      fill: theme === 'dark' ? 'rgba(229, 160, 13, 0.08)' : 'rgba(180, 105, 14, 0.08)',
                      stroke: t.accentPrimary,
                      lineWidth: 1.5,
                    },
                  };
                },
              },
            ]
          : []),
        ...(spotRowLo >= 0 && matrix.expirations.length > 0
          ? [
              {
                id: 'gex-hm-spot-seam',
                type: 'custom',
                xAxisIndex: 0,
                yAxisIndex: 0,
                silent: true,
                z: 12,
                tooltip: { show: false },
                data: [[0, spotRowLo, spotRowHi, spotFrac]],
                renderItem: (
                  params: unknown,
                  api: {
                    coord: (val: [number, number]) => [number, number];
                  },
                ) => {
                  const cs = (params as { coordSys?: { x: number; width: number } })?.coordSys;
                  if (!cs) return null;
                  const yLo = api.coord([0, spotRowLo])[1];
                  const yHi = api.coord([0, spotRowHi])[1];
                  const y = spotRowLo === spotRowHi ? yLo : yLo + (yHi - yLo) * spotFrac;
                  const x1 = cs.x;
                  const x2 = cs.x + cs.width;
                  const badgeW = spotLabel.length * 5.8 + 10;
                  const badgeH = 14;
                  return {
                    type: 'group',
                    children: [
                      {
                        type: 'line',
                        shape: { x1, y1: y, x2, y2: y },
                        style: {
                          stroke: t.accentPrimary,
                          lineWidth: 1.5,
                          lineDash: [5, 4],
                        },
                      },
                      {
                        type: 'rect',
                        shape: { x: x2 - badgeW - 3, y: y - badgeH / 2, width: badgeW, height: badgeH, r: 2 },
                        style: {
                          fill: t.accentPrimary,
                        },
                      },
                      {
                        type: 'text',
                        style: {
                          text: spotLabel,
                          x: x2 - badgeW / 2 - 3,
                          y: y + 0.5,
                          fill: theme === 'dark' ? '#08090B' : '#FFFFFF',
                          font: `700 8.5px ${TERMINAL_MONO_STACK}`,
                          textAlign: 'center',
                          textVerticalAlign: 'middle',
                        },
                      },
                    ],
                  };
                },
              },
            ]
          : []),
        {
          id: 'gex-hm-strike-bar',
          name: 'Σ Strike GEX',
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: strikeBarData,
          barMaxWidth: 16,
          markLine: {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: t.borderStrong, width: 1 },
            label: { show: false },
            data: [{ xAxis: 0 }],
          },
        },
        {
          id: 'gex-hm-exp-bar',
          name: 'Σ Expiry GEX',
          type: 'bar',
          xAxisIndex: 2,
          yAxisIndex: 2,
          data: expBarData,
          barMaxWidth: 34,
          markLine: {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: t.borderStrong, width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [matrix, metric, showValues, sqrtScale, t, theme, linkedStrike, isCompactWidth]);

  const subtitleText = `${greekMeta.code} ($M ${greekMeta.unit}) · ${matrix.expirations.length} expiries · ${matrix.strikes.length} ${matrix.bucketed ? `buckets ($${matrix.bucketStep})` : 'strikes'} · click cell to pin strike & expiry`;

  const regimeColor =
    matrix.gammaRegime === 'LONG'
      ? 'text-[var(--pos)]'
      : matrix.gammaRegime === 'SHORT'
        ? 'text-[var(--neg)]'
        : 'text-[var(--text-secondary)]';

  const regimeLabel =
    greek === 'gamma'
      ? matrix.gammaRegime === 'LONG'
        ? 'LONG γ · Pinning'
        : matrix.gammaRegime === 'SHORT'
          ? 'SHORT γ · Expanding'
          : 'NEUTRAL'
      : matrix.gammaRegime === 'LONG'
        ? `NET +${greekMeta.code} · Bid`
        : matrix.gammaRegime === 'SHORT'
          ? `NET −${greekMeta.code} · Offer`
          : 'NEUTRAL';

  return (
    <Panel
      title={greekMeta.title}
      subtitle={subtitleText}
      noPad
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Exposure Greek mode">
            {GREEK_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={greek === opt.id} onClick={() => setGreek(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX heatmap metric">
            {METRIC_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={metric === opt.id} onClick={() => setMetric(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX weighting basis">
            {WEIGHT_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={weight === opt.id} onClick={() => setWeight(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Strike range around spot">
            {RANGE_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={rangePct === opt.id} onClick={() => setRangePct(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <ToggleChip active={sqrtScale} onClick={() => setSqrtScale((v) => !v)}>
            √ Scale
          </ToggleChip>
          <ToggleChip active={showValues} onClick={() => setShowValues((v) => !v)}>
            Values
          </ToggleChip>
        </div>
      }
    >
      {/* Compact aggregate surface telemetry bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-[1.15fr_0.9fr_1.45fr_0.9fr_0.9fr_0.95fr_0.9fr] gap-px bg-[var(--bg-seam)] border-b border-[var(--border-subtle)]">
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">{greekMeta.label} Regime</div>
          <div className={`font-mono text-[11px] font-semibold truncate ${regimeColor}`}>{regimeLabel}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Agg Net {greekMeta.code}</div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold truncate ${matrix.totalNetGEX >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
            {fmtSignedM(matrix.totalNetGEX)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">King Node</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold whitespace-nowrap truncate text-[var(--accent-primary)]">
            {matrix.kingNode
              ? `$${fmtNum(matrix.kingNode.strike, matrix.bucketStep < 1 ? 1 : 0)} · ${matrix.kingNode.exp.slice(5)} · ${fmtSignedM(matrix.kingNode.value)}`
              : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Agg Call Wall</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--pos)]">
            {matrix.callWall !== null ? fmtPrice(matrix.callWall, options.currency) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Agg Put Wall</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--neg)]">
            {matrix.putWall !== null ? fmtPrice(matrix.putWall, options.currency) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Agg Zero Flip</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--text-primary)]">
            {matrix.zeroGammaFlip !== null ? fmtPrice(matrix.zeroGammaFlip, options.currency) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Gross |{greekMeta.code}| ({weight === 'volume' ? 'Vol' : 'OI'})</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--text-primary)]">
            {fmtUnsignedM(matrix.totalGrossGEX)}
          </div>
        </div>
      </div>

      <div
        ref={chartWrapRef}
        className="relative w-full min-w-0"
        onPointerEnter={handleWrapPointerEnter}
        onPointerMove={handleWrapPointerMove}
        onPointerLeave={handleWrapPointerLeave}
      >
        <SyncedChart
          option={option}
          height={chartHeight}
          theme={theme}
          syncGroup="master-sync"
          syncTimeValues={expSyncValues}
          syncXAxisIndices={HEATMAP_SYNC_X_AXES}
          syncMaxGapMs={EXPIRY_SYNC_MAX_GAP_MS}
          onSyncTimeHover={handleSyncTimeHover}
          onSyncTimeClear={handleSyncTimeClear}
          onChartReady={handleChartReady}
          exportTitle={`${greekMeta.code} Strike Heatmap — ${options.symbol}`}
          testId="opt-gex-heatmap-chart"
          emptyMessage={
            matrix.hasExposureData
              ? undefined
              : `No positive ${weight === 'volume' ? 'volume' : 'open interest'} gamma exposure found for ${options.symbol} within this range. Try switching to ${weight === 'volume' ? 'OI' : 'Vol'} or widening the strike filter.`
          }
        />
        <PersistentHoverCard
          ref={hoverCardRef}
          containerRef={chartWrapRef}
          testId="gex-heatmap-hover-card"
        />
      </div>
    </Panel>
  );
};
