import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts';
import {
  buildGEXStrikeProfile,
  type GEXProfileScope,
  type GEXProfileView,
  type InterpolatedAxisPos,
} from '../../lib/quant/gex-profile';
import type { GEXRangeFilter, GEXWeightMode } from '../../lib/quant/gex-heatmap';
import { OptionsResponse, ThemeMode } from '../../lib/quant/types';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel, ToggleChip } from '../terminal/Panel';
import { fmtNum, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  getRightYAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { buildProfileHoverPayload, fmtSignedM } from './gexHoverCard';
import {
  PersistentHoverCard,
  type PersistentHoverCardHandle,
} from './PersistentHoverCard';
import {
  findNearestStrikeIndex,
  type StrikeSyncBus,
} from './strikeLink';

interface GexProfilePanelProps {
  options: OptionsResponse;
  theme: ThemeMode;
  linkedStrike?: number | null;
  onSelectStrike?: (strike: number) => void;
  strikeSyncBus?: StrikeSyncBus;
}

const SCOPE_OPTIONS: { id: GEXProfileScope; label: string }[] = [
  { id: 'all', label: 'All Exps' },
  { id: 'selected', label: 'Primary' },
];

const VIEW_OPTIONS: { id: GEXProfileView; label: string }[] = [
  { id: 'net', label: 'Net Bars' },
  { id: 'split', label: 'Call / Put' },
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

function fmtCompactBarLabel(val: number): string {
  const abs = Math.abs(val);
  if (abs < 0.05) return '';
  const sign = val < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}B`;
  if (abs >= 100) return `${sign}${Math.round(abs)}`;
  if (abs >= 10) return `${sign}${abs.toFixed(0)}`;
  return `${sign}${abs.toFixed(1)}`;
}

function buildVerticalRefSeries(
  id: string,
  pos: InterpolatedAxisPos,
  label: string,
  stroke: string,
  textColor: string,
  topOffsetPx: number,
  alignLeft?: boolean,
) {
  return {
    id,
    type: 'custom',
    xAxisIndex: 0,
    yAxisIndex: 0,
    silent: true,
    z: 12,
    tooltip: { show: false },
    data: [[pos.loIdx, 0]],
    renderItem: (
      params: unknown,
      api: { coord: (val: [number, number]) => [number, number] },
    ) => {
      const cs = (params as { coordSys?: { x: number; y: number; width: number; height: number } })?.coordSys;
      if (!cs) return null;
      const xLo = api.coord([pos.loIdx, 0])[0];
      const xHi = api.coord([pos.hiIdx, 0])[0];
      const x = pos.loIdx === pos.hiIdx ? xLo : xLo + (xHi - xLo) * pos.frac;
      const y1 = cs.y;
      const y2 = cs.y + cs.height;
      const badgeW = label.length * 5.7 + 10;
      const badgeH = 14;
      const rawX = alignLeft ? x - badgeW - 3 : x + 3;
      const badgeX = Math.max(cs.x + 2, Math.min(cs.x + cs.width - badgeW - 2, rawX));
      const badgeY = y1 + topOffsetPx;

      return {
        type: 'group',
        children: [
          {
            type: 'line',
            shape: { x1: x, y1, x2: x, y2 },
            style: {
              stroke,
              lineWidth: 1.4,
              lineDash: [4, 3],
            },
          },
          {
            type: 'rect',
            shape: { x: badgeX, y: badgeY, width: badgeW, height: badgeH, r: 2 },
            style: { fill: stroke },
          },
          {
            type: 'text',
            style: {
              text: label,
              x: badgeX + badgeW / 2,
              y: badgeY + badgeH / 2 + 0.5,
              fill: textColor,
              font: `700 8.5px ${TERMINAL_MONO_STACK}`,
              textAlign: 'center',
              textVerticalAlign: 'middle',
            },
          },
        ],
      };
    },
  };
}

export const GexProfilePanel: React.FC<GexProfilePanelProps> = ({
  options,
  theme,
  linkedStrike = null,
  onSelectStrike,
  strikeSyncBus,
}) => {
  const [scope, setScope] = useState<GEXProfileScope>('all');
  const [view, setView] = useState<GEXProfileView>('net');
  const [weight, setWeight] = useState<GEXWeightMode>('oi');
  const [rangePct, setRangePct] = useState<GEXRangeFilter>('15');
  const [showCumulative, setShowCumulative] = useState(true);
  const [showValues, setShowValues] = useState(false);

  const t = TERMINAL_TOKENS[theme];
  const yLeft = useMemo(() => getRightYAxisDefaults(theme, 'left'), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);

  const profile = useMemo(
    () =>
      buildGEXStrikeProfile(options, {
        scope,
        weight,
        rangePct,
        maxBars: 44,
      }),
    [options, scope, weight, rangePct],
  );

  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const chartInstRef = useRef<ECharts | null>(null);
  const syncedBarIdxRef = useRef<number>(-1);
  const hoverCardRef = useRef<PersistentHoverCardHandle | null>(null);
  const hoveredBarRef = useRef<number | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerInsideRef = useRef(false);
  const latestRef = useRef({ profile, weight, theme, view, onSelectStrike, strikeSyncBus });
  latestRef.current = { profile, weight, theme, view, onSelectStrike, strikeSyncBus };

  // Subscribe to sibling strike hover events (zero React re-renders)
  useEffect(() => {
    if (!strikeSyncBus) return;
    return strikeSyncBus.subscribe((evt) => {
      if (evt.sourceId === 'gex-profile') return;
      const inst = chartInstRef.current;
      if (!inst || inst.isDisposed()) return;
      const prevIdx = syncedBarIdxRef.current;
      const activeSeriesId = latestRef.current.view === 'net' ? 'gex-prof-net' : 'gex-prof-call';
      if (prevIdx >= 0) {
        inst.dispatchAction({ type: 'downplay', seriesId: activeSeriesId, dataIndex: prevIdx });
        syncedBarIdxRef.current = -1;
      }
      if (evt.strike === null) return;
      const idx = findNearestStrikeIndex(
        latestRef.current.profile.bars.map((b) => b.strike),
        evt.strike,
      );
      if (idx >= 0) {
        syncedBarIdxRef.current = idx;
        inst.dispatchAction({ type: 'highlight', seriesId: activeSeriesId, dataIndex: idx });
        inst.dispatchAction({ type: 'updateAxisPointer', xAxisIndex: 0, value: idx });
      }
    });
  }, [strikeSyncBus]);

  // Patch existing hover-info card DOM in place on WebSocket spot updates
  useEffect(() => {
    const idx = hoveredBarRef.current;
    if (idx === null || !hoverCardRef.current) return;
    if (!profile.hasData) {
      hoveredBarRef.current = null;
      hoverCardRef.current.hide();
      return;
    }
    const payload = buildProfileHoverPayload(profile, idx, weight, theme);
    if (payload) {
      hoverCardRef.current.update(payload, theme);
    } else {
      hoveredBarRef.current = null;
      hoverCardRef.current.hide();
    }
  }, [profile, weight, theme]);

  const handleChartReady = useCallback((instance: ECharts) => {
    chartInstRef.current = instance;
    instance.off('click');
    instance.on('click', (params: unknown) => {
      const p = params as { dataIndex?: number };
      if (typeof p.dataIndex !== 'number') return;
      const bar = latestRef.current.profile.bars[p.dataIndex];
      if (bar) latestRef.current.onSelectStrike?.(bar.strike);
    });

    const showFromEvent = (params: unknown) => {
      const p = params as { dataIndex?: number; seriesId?: string; event?: { offsetX?: number; offsetY?: number; event?: MouseEvent } };
      if (typeof p.dataIndex !== 'number') return;
      hoveredBarRef.current = p.dataIndex;
      const { profile: latestProf, weight: latestW, theme: latestT, strikeSyncBus: bus } = latestRef.current;
      const bar = latestProf.bars[p.dataIndex];
      if (bar) bus?.emitHover('gex-profile', bar.strike);
      const payload = buildProfileHoverPayload(latestProf, p.dataIndex, latestW, latestT);
      if (!payload) return;
      let px = pointerPosRef.current.x;
      let py = pointerPosRef.current.y;
      if (p.event?.event && chartWrapRef.current) {
        const rect = chartWrapRef.current.getBoundingClientRect();
        px = p.event.event.clientX - rect.left;
        py = p.event.event.clientY - rect.top;
        pointerPosRef.current = { x: px, y: py };
      } else if (typeof p.event?.offsetX === 'number' && typeof p.event?.offsetY === 'number') {
        px = p.event.offsetX;
        py = p.event.offsetY + 26;
        pointerPosRef.current = { x: px, y: py };
      }
      hoverCardRef.current?.show(payload, px, py, latestT);
    };

    instance.off('mouseover');
    instance.on('mouseover', showFromEvent);
    instance.off('mousemove');
    instance.on('mousemove', showFromEvent);
    instance.off('globalout');
    instance.on('globalout', () => {
      // Ignore spurious globalout emitted by ECharts during WebSocket setOption redraws
      if (pointerInsideRef.current) return;
      hoveredBarRef.current = null;
      hoverCardRef.current?.hide();
      latestRef.current.strikeSyncBus?.emitLeave('gex-profile');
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
    if (hoveredBarRef.current !== null) {
      hoverCardRef.current?.move(px, py);
    }
  }, []);

  const handleWrapPointerLeave = useCallback(() => {
    pointerInsideRef.current = false;
    hoveredBarRef.current = null;
    hoverCardRef.current?.hide();
    latestRef.current.strikeSyncBus?.emitLeave('gex-profile');
  }, []);

  const option = useMemo<EChartsCoreOption>(() => {
    if (!profile.hasData || profile.bars.length === 0) return {};

    const labels = profile.bars.map((b) => b.label);
    const maxAbsNet = Math.max(...profile.bars.map((b) => Math.abs(b.netGEX)), 1e-3);
    const maxAbsSplit = Math.max(
      ...profile.bars.map((b) => Math.max(b.callGEX, Math.abs(b.putGEX))),
      1e-3,
    );
    const barPeak = view === 'split' ? maxAbsSplit : maxAbsNet;
    const labelCutoff = barPeak * 0.08;

    const series: Record<string, unknown>[] = [];

    if (view === 'net') {
      series.push({
        id: 'gex-prof-net',
        name: 'Net Dealer GEX ($M)',
        type: 'bar',
        yAxisIndex: 0,
        barMaxWidth: 28,
        itemStyle: { color: t.pos },
        data: profile.bars.map((b) => ({
          value: Number(b.netGEX.toFixed(3)),
          itemStyle: {
            color: b.netGEX >= 0 ? t.pos : t.neg,
            borderColor: b.isCallWall || b.isPutWall ? t.accentPrimary : 'transparent',
            borderWidth: b.isCallWall || b.isPutWall ? 1.2 : 0,
            borderRadius: b.netGEX >= 0 ? [1.5, 1.5, 0, 0] : [0, 0, 1.5, 1.5],
          },
          label: showValues && Math.abs(b.netGEX) >= labelCutoff
            ? {
                show: true,
                position: b.netGEX >= 0 ? 'top' : 'bottom',
                distance: 3,
                color: b.netGEX >= 0 ? t.pos : t.neg,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 8.5,
                formatter: () => fmtCompactBarLabel(b.netGEX),
              }
            : { show: false },
        })),
        markLine: {
          silent: true,
          symbol: 'none',
          animation: false,
          lineStyle: { color: t.borderStrong, width: 1 },
          label: { show: false },
          data: [{ yAxis: 0 }],
        },
      });
    } else {
      series.push(
        {
          id: 'gex-prof-call',
          name: 'Call Dealer GEX ($M)',
          type: 'bar',
          stack: 'gex-split',
          yAxisIndex: 0,
          barMaxWidth: 28,
          itemStyle: { color: t.pos },
          data: profile.bars.map((b) => ({
            value: Number(b.callGEX.toFixed(3)),
            itemStyle: {
              color: t.pos,
              borderColor: b.isCallWall ? t.accentPrimary : 'transparent',
              borderWidth: b.isCallWall ? 1.2 : 0,
              borderRadius: [1.5, 1.5, 0, 0],
            },
            label: showValues && b.callGEX >= labelCutoff
              ? {
                  show: true,
                  position: 'top',
                  distance: 3,
                  color: t.pos,
                  fontFamily: TERMINAL_MONO_STACK,
                  fontSize: 8.5,
                  formatter: () => fmtCompactBarLabel(b.callGEX),
                }
              : { show: false },
          })),
        },
        {
          id: 'gex-prof-put',
          name: 'Put Dealer GEX ($M)',
          type: 'bar',
          stack: 'gex-split',
          yAxisIndex: 0,
          barMaxWidth: 28,
          itemStyle: { color: t.neg },
          data: profile.bars.map((b) => ({
            value: Number(b.putGEX.toFixed(3)),
            itemStyle: {
              color: t.neg,
              borderColor: b.isPutWall ? t.accentPrimary : 'transparent',
              borderWidth: b.isPutWall ? 1.2 : 0,
              borderRadius: [0, 0, 1.5, 1.5],
            },
            label: showValues && Math.abs(b.putGEX) >= labelCutoff
              ? {
                  show: true,
                  position: 'bottom',
                  distance: 3,
                  color: t.neg,
                  fontFamily: TERMINAL_MONO_STACK,
                  fontSize: 8.5,
                  formatter: () => fmtCompactBarLabel(b.putGEX),
                }
              : { show: false },
          })),
          markLine: {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: t.borderStrong, width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      );
    }

    if (showCumulative) {
      series.push({
        id: 'gex-prof-cum',
        name: 'Cumulative Net GEX ($M)',
        type: 'line',
        yAxisIndex: 1,
        data: profile.bars.map((b) => Number(b.cumNetGEX.toFixed(3))),
        showSymbol: false,
        smooth: 0.15,
        lineStyle: {
          color: theme === 'dark' ? '#E2E8F0' : '#334155',
          width: 1.6,
        },
        itemStyle: {
          color: theme === 'dark' ? '#E2E8F0' : '#334155',
        },
        z: 6,
      });
    }

    // Exact pixel-interpolated SPOT & ZERO-FLIP reference lines (avoid badge overlap when close)
    const refClose =
      profile.spotPos &&
      profile.flipPos &&
      Math.abs(profile.spotPos.loIdx + profile.spotPos.frac - (profile.flipPos.loIdx + profile.flipPos.frac)) < 3.5;

    if (profile.spotPos) {
      series.push(
        buildVerticalRefSeries(
          'gex-prof-spot-line',
          profile.spotPos,
          `SPOT ${fmtPrice(profile.spot, profile.currency)}`,
          t.accentPrimary,
          theme === 'dark' ? '#08090B' : '#FFFFFF',
          4,
          refClose ? profile.spot >= (profile.zeroGammaFlip ?? profile.spot) : false,
        ),
      );
    }
    if (profile.flipPos && profile.zeroGammaFlip !== null) {
      series.push(
        buildVerticalRefSeries(
          'gex-prof-flip-line',
          profile.flipPos,
          `FLIP ${fmtPrice(profile.zeroGammaFlip, profile.currency)}`,
          t.series[3],
          theme === 'dark' ? '#08090B' : '#FFFFFF',
          refClose ? 22 : 4,
          refClose ? profile.zeroGammaFlip < profile.spot : false,
        ),
      );
    }

    const linkedIdx = findNearestStrikeIndex(
      profile.bars.map((b) => b.strike),
      linkedStrike,
    );
    if (linkedIdx >= 0) {
      const linkedBar = profile.bars[linkedIdx];
      series.push(
        buildVerticalRefSeries(
          'gex-prof-linked-line',
          { loIdx: linkedIdx, hiIdx: linkedIdx, frac: 0, price: linkedBar.strike },
          `K ${fmtNum(linkedBar.strike, linkedBar.strike % 1 === 0 ? 0 : 1)}`,
          t.accentPrimary,
          theme === 'dark' ? '#08090B' : '#FFFFFF',
          40,
          linkedIdx > profile.bars.length / 2,
        ),
      );
    }

    const fmtAxisM = (v: number) => {
      const abs = Math.abs(v);
      if (abs < 0.01) return '0';
      const sign = v < 0 ? '−' : '';
      if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}B`;
      if (abs >= 100) return `${sign}${abs.toFixed(0)}M`;
      return `${sign}${abs.toFixed(1)}M`;
    };

    const yPad = barPeak * 1.18;

    return {
      animation: false,
      legend: {
        top: 6,
        left: 60,
        right: 68,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        itemWidth: 10,
        itemHeight: 6,
        itemGap: 14,
        selectedMode: true,
      },
      // Native tooltip disabled: hover-info card persists & patches strictly in place via refs
      tooltip: {
        show: false,
      },
      grid: {
        left: 60,
        right: showCumulative ? 68 : 20,
        top: 46,
        bottom: 42,
      },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: t.borderSubtle } },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: {
          color: t.textSecondary,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 9.5,
          margin: 6,
          interval: (idx: number) => {
            if (profile.bars.length <= 34) return true;
            const b = profile.bars[idx];
            if (b && (b.isCallWall || b.isPutWall)) return true;
            return idx % 2 === 0;
          },
          formatter: (val: string, idx: number) => {
            const b = profile.bars[idx];
            if (!b) return val;
            if (b.isCallWall && b.isPutWall) return `{k|${val}}\n{cw|CW} {pw|PW}`;
            if (b.isCallWall) return `{k|${val}}\n{cw|CW}`;
            if (b.isPutWall) return `{k|${val}}\n{pw|PW}`;
            return `{k|${val}}`;
          },
          rich: {
            k: { color: t.textSecondary, fontFamily: TERMINAL_MONO_STACK, fontSize: 9.5 },
            cw: { color: t.pos, fontFamily: TERMINAL_MONO_STACK, fontSize: 8, fontWeight: 700 },
            pw: { color: t.neg, fontFamily: TERMINAL_MONO_STACK, fontSize: 8, fontWeight: 700 },
          },
        },
      },
      yAxis: [
        {
          type: 'value',
          min: view === 'net' && profile.bars.every((b) => b.netGEX >= 0) ? 0 : -yPad,
          max: view === 'net' && profile.bars.every((b) => b.netGEX <= 0) ? 0 : yPad,
          name: 'GEX ($M)',
          nameGap: 8,
          nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          splitNumber: 4,
          ...yLeft,
          axisLabel: { ...yLeft.axisLabel, formatter: fmtAxisM },
        },
        {
          type: 'value',
          show: showCumulative,
          scale: true,
          name: 'Cum ($M)',
          nameGap: 8,
          nameTextStyle: {
            color: theme === 'dark' ? '#CBD5E1' : '#475569',
            fontSize: 9,
            fontFamily: TERMINAL_MONO_STACK,
          },
          splitNumber: 4,
          ...yRight,
          splitLine: { show: false },
          axisLabel: { ...yRight.axisLabel, formatter: fmtAxisM },
        },
      ],
      series,
    };
  }, [profile, view, showCumulative, showValues, t, yLeft, yRight, theme, linkedStrike]);

  const regimeColor =
    profile.gammaRegime === 'LONG'
      ? 'text-[var(--pos)]'
      : profile.gammaRegime === 'SHORT'
        ? 'text-[var(--neg)]'
        : 'text-[var(--text-secondary)]';

  const regimeLabel =
    profile.gammaRegime === 'LONG'
      ? 'LONG γ · Pinning'
      : profile.gammaRegime === 'SHORT'
        ? 'SHORT γ · Expanding'
        : 'NEUTRAL';

  const subtitle = `${profile.scopeLabel} · ${profile.bars.length} ${profile.bucketed ? `buckets ($${profile.bucketStep})` : 'strikes'} · $M hedge flow per 1% spot move`;

  return (
    <Panel
      title="Net Gamma Exposure (GEX) Profile by Strike"
      subtitle={subtitle}
      noPad
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX profile expiration scope">
            {SCOPE_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={scope === opt.id} onClick={() => setScope(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX profile bar mode">
            {VIEW_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={view === opt.id} onClick={() => setView(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX profile weighting">
            {WEIGHT_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={weight === opt.id} onClick={() => setWeight(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="GEX profile strike range">
            {RANGE_OPTIONS.map((opt) => (
              <ToggleChip key={opt.id} active={rangePct === opt.id} onClick={() => setRangePct(opt.id)}>
                {opt.label}
              </ToggleChip>
            ))}
          </div>
          <ToggleChip active={showCumulative} onClick={() => setShowCumulative((v) => !v)}>
            Cum
          </ToggleChip>
          <ToggleChip active={showValues} onClick={() => setShowValues((v) => !v)}>
            Values
          </ToggleChip>
        </div>
      }
    >
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-px bg-[var(--bg-seam)] border-b border-[var(--border-subtle)]">
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Gamma Regime</div>
          <div className={`font-mono text-[11px] font-semibold truncate ${regimeColor}`}>{regimeLabel}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Net GEX</div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold truncate ${profile.totalNetGEX >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
            {fmtSignedM(profile.totalNetGEX)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Above Spot</div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold truncate ${profile.netAboveSpot >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
            {fmtSignedM(profile.netAboveSpot)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Below Spot</div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold truncate ${profile.netBelowSpot >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
            {fmtSignedM(profile.netBelowSpot)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Zero-Gamma Flip</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--series-4)]">
            {profile.zeroGammaFlip !== null ? fmtPrice(profile.zeroGammaFlip, options.currency) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Call Wall</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--pos)]">
            {profile.callWall !== null ? `${fmtNum(profile.callWall, profile.bucketStep < 1 ? 1 : 0)} (${fmtSignedM(profile.callWallGEX)})` : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-3 py-1.5 min-w-0">
          <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Put Wall</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--neg)]">
            {profile.putWall !== null ? `${fmtNum(profile.putWall, profile.bucketStep < 1 ? 1 : 0)} (${fmtSignedM(profile.putWallGEX)})` : '—'}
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
          height={320}
          theme={theme}
          onChartReady={handleChartReady}
          exportTitle={`Net GEX Profile — ${options.symbol} (${scope === 'all' ? 'All Exps' : options.selectedExpiration})`}
          testId="opt-gex-profile-chart"
          emptyMessage={
            profile.hasData
              ? undefined
              : `No positive ${weight === 'volume' ? 'volume' : 'open interest'} gamma exposure found for ${options.symbol} within this range.`
          }
        />
        <PersistentHoverCard
          ref={hoverCardRef}
          containerRef={chartWrapRef}
          testId="gex-profile-hover-card"
        />
      </div>
    </Panel>
  );
};
