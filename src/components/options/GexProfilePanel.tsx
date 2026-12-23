import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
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
import { fmtCompact, fmtNum, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  getRightYAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface GexProfilePanelProps {
  options: OptionsResponse;
  theme: ThemeMode;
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

function fmtSignedM(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  const abs = Math.abs(val);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  if (abs >= 100) return `${sign}$${abs.toFixed(0)}M`;
  if (abs >= 10) return `${sign}$${abs.toFixed(1)}M`;
  return `${sign}$${abs.toFixed(2)}M`;
}

function fmtCompactBarLabel(val: number): string {
  const abs = Math.abs(val);
  if (abs < 0.05) return '';
  const sign = val < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}B`;
  if (abs >= 100) return `${sign}${Math.round(abs)}`;
  if (abs >= 10) return `${sign}${abs.toFixed(0)}`;
  return `${sign}${abs.toFixed(1)}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

export const GexProfilePanel: React.FC<GexProfilePanelProps> = ({ options, theme }) => {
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

    const fmtAxisM = (v: number) => {
      const abs = Math.abs(v);
      if (abs < 0.01) return '0';
      const sign = v < 0 ? '−' : '';
      if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}B`;
      if (abs >= 100) return `${sign}${abs.toFixed(0)}M`;
      return `${sign}${abs.toFixed(1)}M`;
    };

    const tooltipFormatter = (rawParams: unknown) => {
      const list = Array.isArray(rawParams) ? rawParams : [rawParams];
      const first = list[0] as { dataIndex?: number } | undefined;
      if (!first || typeof first.dataIndex !== 'number') return '';
      const bar = profile.bars[first.dataIndex];
      if (!bar) return '';

      const tags: string[] = [];
      if (bar.isCallWall) tags.push(`<span style="color:${t.pos};font-weight:700;">CW</span>`);
      if (bar.isPutWall) tags.push(`<span style="color:${t.neg};font-weight:700;">PW</span>`);
      if (bar.isSpotNearest) tags.push(`<span style="color:${t.accentPrimary};font-weight:700;">SPOT</span>`);

      const row = (lbl: string, val: string, color?: string) =>
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;line-height:1.55;">` +
        `<span style="font-size:10px;color:${t.textSecondary};white-space:nowrap;">${escapeHtml(lbl)}</span>` +
        `<span style="font-family:${TERMINAL_MONO_STACK};font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;color:${color ?? t.textPrimary};white-space:nowrap;">${escapeHtml(val)}</span>` +
        `</div>`;

      const wLbl = weight === 'volume' ? 'Volume' : 'OI';
      const cCnt = weight === 'volume' ? bar.callVolume : bar.callOI;
      const pCnt = weight === 'volume' ? bar.putVolume : bar.putOI;

      return (
        `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.48' : '0.16'});font-family:${TERMINAL_MONO_STACK};min-width:196px;">` +
        `<div style="display:flex;justify-content:space-between;gap:12px;font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:${t.textMuted};padding-bottom:5px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};">` +
        `<span>Strike $${escapeHtml(bar.label)} (${bar.moneynessPct >= 0 ? '+' : ''}${bar.moneynessPct.toFixed(1)}%)</span>` +
        `<span>${tags.join(' ')}</span>` +
        `</div>` +
        row('Net Dealer GEX', fmtSignedM(bar.netGEX), bar.netGEX >= 0 ? t.pos : t.neg) +
        row('Call Dealer GEX', fmtSignedM(bar.callGEX), t.pos) +
        row('Put Dealer GEX', fmtSignedM(bar.putGEX), t.neg) +
        row('Cumulative Net GEX', fmtSignedM(bar.cumNetGEX)) +
        `<div style="height:1px;background:${t.borderSubtle};margin:4px 0;"></div>` +
        row(`Call / Put ${wLbl}`, `${fmtCompact(cCnt)} / ${fmtCompact(pCnt)}`) +
        `</div>`
      );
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
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'shadow',
          shadowStyle: {
            color: theme === 'dark' ? 'rgba(236, 239, 244, 0.04)' : 'rgba(15, 18, 24, 0.04)',
          },
        },
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: tooltipFormatter,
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
  }, [profile, view, weight, showCumulative, showValues, t, yLeft, yRight, theme]);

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

      <SyncedChart
        option={option}
        height={320}
        theme={theme}
        exportTitle={`Net GEX Profile — ${options.symbol} (${scope === 'all' ? 'All Exps' : options.selectedExpiration})`}
        testId="opt-gex-profile-chart"
        emptyMessage={
          profile.hasData
            ? undefined
            : `No positive ${weight === 'volume' ? 'volume' : 'open interest'} gamma exposure found for ${options.symbol} within this range.`
        }
      />
    </Panel>
  );
};
