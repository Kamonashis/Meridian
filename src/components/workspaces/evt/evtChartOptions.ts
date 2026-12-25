import type { EChartsCoreOption } from 'echarts';
import type { ThemeMode } from '../../../lib/quant/types';
import type {
  GpdFitResult,
  HillResult,
  MeanExcessResult,
  RollingBreachStats,
  RollingVaRSeries,
  SurvivalDiagnostics,
  TailLossDistribution,
  VaRResult,
} from '../../../lib/quant/evt';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
  type TooltipFormatterEntry,
} from '../../../lib/charts/terminal-theme';
import { fmtPct } from '../../../lib/format';

export interface RollingSeriesVisibility {
  hist: boolean;
  normal: boolean;
  cf: boolean;
  evt: boolean;
  es: boolean;
}

export type HillMetricMode = 'alpha' | 'xi';
export type SurvivalScaleMode = 'log' | 'linear';

/**
 * Pure ECharts custom polygon series for rendering clean confidence ribbons or
 * shortfall bands on numeric/category cartesian axes without polluting tooltips
 * or legend items. Works identically for linear and log-transformed axes.
 */
function buildPolygonBandSeries(
  name: string,
  upperPts: [number, number][],
  lowerPts: [number, number][],
  fillColor: string,
  z = 1,
) {
  const polygonCoords: [number, number][] = [];
  for (let i = 0; i < upperPts.length; i++) {
    const [x, y] = upperPts[i];
    if (Number.isFinite(x) && Number.isFinite(y)) polygonCoords.push([x, y]);
  }
  for (let i = lowerPts.length - 1; i >= 0; i--) {
    const [x, y] = lowerPts[i];
    if (Number.isFinite(x) && Number.isFinite(y)) polygonCoords.push([x, y]);
  }
  return {
    name,
    type: 'custom',
    silent: true,
    z,
    clip: true,
    tooltip: { show: false },
    data: polygonCoords.length >= 3 ? [0] : [],
    renderItem: (
      _params: unknown,
      api: {
        coord: (val: [number, number]) => [number, number];
      },
    ) => {
      if (polygonCoords.length < 3) return null;
      const points = polygonCoords.map((pt) => api.coord(pt));
      return {
        type: 'polygon',
        shape: { points },
        style: {
          fill: fillColor,
          stroke: 'none',
        },
        silent: true,
      };
    },
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtPctSigned(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${(v * 100).toFixed(digits)}%`;
}

export function buildRollingVarOption(params: {
  dates: string[];
  rets: number[];
  rolling: RollingVaRSeries;
  breachStats: RollingBreachStats;
  visibility: RollingSeriesVisibility;
  confidence: number;
  theme: ThemeMode;
}): EChartsCoreOption {
  const { dates, rets, rolling, breachStats, visibility, confidence, theme } = params;
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const breachPts: [number, number][] = [];
  for (let i = 0; i < rets.length; i++) {
    if (rolling.breaches[i] && Number.isFinite(rets[i])) {
      breachPts.push([i, rets[i]]);
    }
  }

  // Shaded ES shortfall cushion between EVT VaR and EVT ES
  const esUpper: [number, number][] = [];
  const esLower: [number, number][] = [];
  if (visibility.evt && visibility.es) {
    for (let i = 0; i < rets.length; i++) {
      const ev = rolling.evtVaR[i];
      const es = rolling.evtES[i];
      if (typeof ev === 'number' && typeof es === 'number' && Number.isFinite(ev) && Number.isFinite(es)) {
        esUpper.push([i, ev]);
        esLower.push([i, es]);
      }
    }
  }

  const bandFill = theme === 'dark' ? 'rgba(167, 139, 250, 0.14)' : 'rgba(109, 40, 217, 0.10)';
  const warmupFill = theme === 'dark' ? 'rgba(255, 255, 255, 0.025)' : 'rgba(15, 18, 24, 0.032)';
  const posBarColor = theme === 'dark' ? 'rgba(18, 184, 134, 0.22)' : 'rgba(11, 122, 75, 0.20)';
  const negBarColor = theme === 'dark' ? 'rgba(240, 68, 82, 0.28)' : 'rgba(201, 42, 62, 0.26)';
  const breachBarColor = theme === 'dark' ? 'rgba(240, 68, 82, 0.92)' : 'rgba(201, 42, 62, 0.92)';

  const markAreaData =
    breachStats.warmupBars > 1 && breachStats.warmupBars < dates.length
      ? [
          [
            {
              xAxis: 0,
              name: `Warmup (${breachStats.warmupBars}d)`,
              itemStyle: { color: warmupFill },
              label: {
                show: true,
                position: 'insideTopLeft',
                distance: 8,
                color: t.textMuted,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 9,
              },
            },
            { xAxis: breachStats.warmupBars - 1 },
          ],
        ]
      : [];

  const series: Record<string, unknown>[] = [];

  if (esUpper.length >= 2) {
    series.push(buildPolygonBandSeries('ES Shortfall Band', esUpper, esLower, bandFill, 1));
  }

  series.push({
    name: 'Log Return',
    type: 'bar',
    barMaxWidth: 5,
    z: 2,
    data: rets.map((r, i) => ({
      value: Number.isFinite(r) ? r : 0,
      itemStyle: {
        color: rolling.breaches[i] ? breachBarColor : r >= 0 ? posBarColor : negBarColor,
        borderRadius: r >= 0 ? [1, 1, 0, 0] : [0, 0, 1, 1],
      },
    })),
    markLine: {
      symbol: 'none',
      silent: true,
      lineStyle: { color: t.borderStrong, width: 1, type: 'solid' },
      label: { show: false },
      data: [{ yAxis: 0 }],
    },
    ...(markAreaData.length > 0 ? { markArea: { silent: true, data: markAreaData } } : {}),
  });

  if (visibility.hist) {
    series.push({
      name: 'Hist VaR',
      type: 'line',
      data: rolling.histVaR,
      showSymbol: false,
      z: 3,
      lineStyle: { color: t.textSecondary, width: 1.15, type: 'dotted' },
      itemStyle: { color: t.textSecondary },
    });
  }
  if (visibility.normal) {
    series.push({
      name: 'Normal VaR',
      type: 'line',
      data: rolling.paramVaR,
      showSymbol: false,
      z: 3,
      lineStyle: { color: t.series[3], width: 1.25, type: 'dashed' },
      itemStyle: { color: t.series[3] },
    });
  }
  if (visibility.cf) {
    series.push({
      name: 'Cornish-Fisher',
      type: 'line',
      data: rolling.cfVaR,
      showSymbol: false,
      z: 4,
      lineStyle: { color: t.accentPrimary, width: 1.3 },
      itemStyle: { color: t.accentPrimary },
    });
  }
  if (visibility.evt) {
    series.push({
      name: 'EVT-GPD VaR',
      type: 'line',
      data: rolling.evtVaR,
      showSymbol: false,
      z: 5,
      lineStyle: { color: t.neg, width: 1.85 },
      itemStyle: { color: t.neg },
    });
  }
  if (visibility.es) {
    series.push({
      name: 'EVT ES',
      type: 'line',
      data: rolling.evtES,
      showSymbol: false,
      z: 4,
      lineStyle: { color: t.series[4], width: 1.4, type: 'dashed' },
      itemStyle: { color: t.series[4] },
    });
  }

  series.push({
    name: 'EVT Breach',
    type: 'scatter',
    data: breachPts,
    symbol: 'triangle',
    symbolRotate: 180,
    symbolSize: 8,
    z: 6,
    itemStyle: {
      color: t.neg,
      borderColor: t.bgPanel,
      borderWidth: 1,
    },
    emphasis: { scale: 1.45 },
  });

  const cLabel = `${(confidence * 100).toFixed(confidence === 0.995 ? 1 : 0)}%`;

  return {
    animation: false,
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
      formatter: (raw: TooltipFormatterEntry | TooltipFormatterEntry[]) => {
        const entries = (Array.isArray(raw) ? raw : [raw]).filter(
          (e) => e.seriesName && e.seriesName !== 'ES Shortfall Band',
        );
        if (entries.length === 0) return '';
        const idx = (entries[0] as { dataIndex?: number }).dataIndex ?? -1;
        const dateStr = entries[0].axisValueLabel ?? (idx >= 0 ? dates[idx] : '') ?? '';
        const isBreach = idx >= 0 && rolling.breaches[idx];
        const headerBadge = isBreach
          ? `<span style="color:${t.neg};font-weight:600;margin-left:8px;">BREACH</span>`
          : '';
        const rows = entries
          .map((e) => {
            const rawVal = e.value;
            const num = Array.isArray(rawVal)
              ? (typeof rawVal[1] === 'number' ? rawVal[1] : null)
              : typeof rawVal === 'number'
                ? rawVal
                : (rawVal as { value?: number } | null)?.value ?? null;
            if (e.seriesName === 'EVT Breach') return '';
            const swatch =
              typeof e.color === 'string'
                ? e.color
                : e.seriesName === 'Log Return'
                  ? (num !== null && num >= 0 ? t.pos : t.neg)
                  : t.accentPrimary;
            const text =
              typeof num === 'number' && Number.isFinite(num)
                ? e.seriesName === 'Log Return'
                  ? fmtPctSigned(num, 2)
                  : fmtPct(num, 2)
                : '—';
            const valueColor =
              e.seriesName === 'Log Return' && num !== null
                ? (isBreach ? t.neg : num >= 0 ? t.pos : t.textPrimary)
                : t.textPrimary;
            return (
              `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;line-height:1.55;">` +
              `<span style="display:flex;align-items:center;gap:6px;font-size:10px;color:${t.textSecondary};white-space:nowrap;">` +
              `<span style="display:inline-block;width:6px;height:6px;border-radius:1px;background:${escapeHtml(swatch)};"></span>` +
              `${escapeHtml(e.seriesName ?? '')}</span>` +
              `<span style="font-family:${TERMINAL_MONO_STACK};font-size:11px;font-weight:500;font-variant-numeric:tabular-nums;color:${valueColor};white-space:nowrap;">${escapeHtml(text)}</span>` +
              `</div>`
            );
          })
          .join('');
        const sub = idx >= 0 && idx < breachStats.warmupBars
          ? `<div style="font-size:9px;color:${t.textMuted};margin-top:4px;border-top:1px solid ${t.borderSubtle};padding-top:3px;">Initial ${breachStats.warmupBars}d estimation window</div>`
          : '';
        return (
          `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;` +
          `box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});font-family:${TERMINAL_MONO_STACK};min-width:170px;">` +
          `<div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;letter-spacing:0.05em;color:${t.textMuted};padding-bottom:5px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};">` +
          `<span>${escapeHtml(String(dateStr))} · ${cLabel}</span>${headerBadge}</div>` +
          `${rows}${sub}</div>`
        );
      },
    },
    grid: { left: 14, right: 56, top: 18, bottom: 44 },
    xAxis: { type: 'category', data: dates, ...xDefaults },
    yAxis: {
      type: 'value',
      ...yRight,
      splitNumber: 5,
      axisLabel: {
        ...yRight.axisLabel,
        formatter: (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`,
      },
    },
    dataZoom: [
      { type: 'inside', start: 0, end: 100 },
      getMinimalDataZoom(theme, 0),
    ],
    series,
  };
}

export function buildHillOption(params: {
  hill: HillResult;
  metric: HillMetricMode;
  tailSide: 'left' | 'right';
  theme: ThemeMode;
}): EChartsCoreOption {
  const { hill, metric, tailSide, theme } = params;
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const isAlpha = metric === 'alpha';
  const lineColor = isAlpha ? t.series[3] : t.accentPrimary;
  const bandFill = isAlpha
    ? (theme === 'dark' ? 'rgba(34, 184, 207, 0.14)' : 'rgba(14, 116, 144, 0.11)')
    : (theme === 'dark' ? 'rgba(229, 160, 13, 0.14)' : 'rgba(180, 105, 14, 0.11)');
  const plateauFill = theme === 'dark' ? 'rgba(255, 255, 255, 0.035)' : 'rgba(15, 18, 24, 0.04)';

  const mainPts: [number, number][] = [];
  const ciUpper: [number, number][] = [];
  const ciLower: [number, number][] = [];

  for (let i = 0; i < hill.ks.length; i++) {
    const k = hill.ks[i];
    if (isAlpha) {
      mainPts.push([k, Number(hill.alpha[i].toFixed(3))]);
      ciUpper.push([k, Number(hill.alphaUpper[i].toFixed(3))]);
      ciLower.push([k, Number(hill.alphaLower[i].toFixed(3))]);
    } else {
      mainPts.push([k, Number(hill.xi[i].toFixed(3))]);
      ciUpper.push([k, Number(hill.xiUpper[i].toFixed(3))]);
      ciLower.push([k, Number(hill.xiLower[i].toFixed(3))]);
    }
  }

  const stableVal = isAlpha ? hill.stableAlpha : hill.stableXi;
  const yMax = isAlpha
    ? Math.min(15, Math.max(8, Math.ceil(Math.max(hill.stableAlpha, 3) * 2.0)))
    : Math.max(0.6, Math.ceil(Math.max(...hill.xi, hill.stableXi) * 1.3 * 10) / 10);

  // Reference moment thresholds
  const refLines: Record<string, unknown>[] = [];
  if (hill.stableK > 0) {
    refLines.push({
      xAxis: hill.stableK,
      lineStyle: { color: t.accentPrimary, width: 1.1, type: 'dashed' },
      label: {
        show: true,
        position: 'insideEndTop',
        align: 'right',
        distance: 5,
        formatter: `k*=${hill.stableK}`,
        color: t.accentPrimary,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 4],
        borderRadius: 2,
      },
    });
  }
  if (isAlpha) {
    if (4 <= yMax * 0.95) {
      refLines.push({
        yAxis: 4,
        lineStyle: { color: t.textMuted, width: 1, type: 'dotted' },
        label: {
          show: true,
          position: 'insideStartTop',
          formatter: 'α=4 (finite kurtosis)',
          color: t.textMuted,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 9,
        },
      });
    }
    if (2 <= yMax * 0.95) {
      refLines.push({
        yAxis: 2,
        lineStyle: { color: t.neg, width: 1, type: 'dotted' },
        label: {
          show: true,
          position: 'insideStartTop',
          formatter: 'α=2 (finite variance)',
          color: t.neg,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 9,
        },
      });
    }
  } else {
    if (0.25 <= yMax * 0.95) {
      refLines.push({
        yAxis: 0.25,
        lineStyle: { color: t.textMuted, width: 1, type: 'dotted' },
        label: {
          show: true,
          position: 'insideStartTop',
          formatter: 'ξ=0.25 (α=4)',
          color: t.textMuted,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 9,
        },
      });
    }
    if (0.5 <= yMax * 0.95) {
      refLines.push({
        yAxis: 0.5,
        lineStyle: { color: t.neg, width: 1, type: 'dotted' },
        label: {
          show: true,
          position: 'insideStartTop',
          formatter: 'ξ=0.50 (α=2)',
          color: t.neg,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 9,
        },
      });
    }
  }

  // Clamp CI ribbon points to visible yMax so polygon never shoots outside the frame
  const clampedUpper: [number, number][] = ciUpper.map(([k, v]) => [k, Math.min(yMax, v)]);
  const clampedLower: [number, number][] = ciLower.map(([k, v]) => [k, Math.max(0, v)]);

  return {
    animation: false,
    legend: {
      show: true,
      top: 4,
      left: 10,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 12,
      itemHeight: 3,
      data: [isAlpha ? 'Hill α̂(k)' : 'Hill ξ̂(k)'],
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: { type: 'line', lineStyle: { color: t.crosshair, width: 1, type: 'dashed' } },
      formatter: (raw: TooltipFormatterEntry | TooltipFormatterEntry[]) => {
        const entries = Array.isArray(raw) ? raw : [raw];
        const pt = entries.find((e) => e.seriesName === (isAlpha ? 'Hill α̂(k)' : 'Hill ξ̂(k)'));
        if (!pt) return '';
        const idx = (pt as { dataIndex?: number }).dataIndex ?? 0;
        const k = hill.ks[idx];
        if (k === undefined) return '';
        const sideLabel = tailSide === 'left' ? 'LOSS TAIL' : 'GAIN TAIL';
        const alphaVal = hill.alpha[idx];
        const xiVal = hill.xi[idx];
        const ciLo = isAlpha ? hill.alphaLower[idx] : hill.xiLower[idx];
        const ciHi = isAlpha ? hill.alphaUpper[idx] : hill.xiUpper[idx];
        return (
          `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;` +
          `box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});font-family:${TERMINAL_MONO_STACK};min-width:170px;">` +
          `<div style="font-size:10px;letter-spacing:0.05em;color:${t.textMuted};padding-bottom:4px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};">${sideLabel} · k = ${k}</div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;line-height:1.55;">` +
          `<span style="color:${t.textSecondary};">α̂(k)</span><span style="color:${t.textPrimary};font-variant-numeric:tabular-nums;font-weight:500;">${alphaVal.toFixed(2)}</span></div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;line-height:1.55;">` +
          `<span style="color:${t.textSecondary};">ξ̂(k) = 1/α̂</span><span style="color:${t.textPrimary};font-variant-numeric:tabular-nums;font-weight:500;">${xiVal.toFixed(3)}</span></div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:10px;line-height:1.55;margin-top:2px;padding-top:3px;border-top:1px solid ${t.borderSubtle};">` +
          `<span style="color:${t.textMuted};">95% CI</span><span style="color:${t.textSecondary};font-variant-numeric:tabular-nums;">[${ciLo.toFixed(isAlpha ? 2 : 3)}, ${ciHi.toFixed(isAlpha ? 2 : 3)}]</span></div>` +
          `</div>`
        );
      },
    },
    grid: { left: 16, right: 52, top: 32, bottom: 38 },
    xAxis: {
      type: 'value',
      name: 'Tail rank k',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      min: hill.ks[0] ?? 5,
      max: hill.ks[hill.ks.length - 1] ?? 50,
      ...xDefaults,
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: yMax,
      splitNumber: 4,
      ...yRight,
      axisLabel: {
        ...yRight.axisLabel,
        formatter: (v: number) => (isAlpha ? v.toFixed(1) : v.toFixed(2)),
      },
    },
    series: [
      buildPolygonBandSeries('95% CI', clampedUpper, clampedLower, bandFill, 1),
      {
        name: isAlpha ? 'Hill α̂(k)' : 'Hill ξ̂(k)',
        type: 'line',
        data: mainPts,
        showSymbol: false,
        smooth: false,
        z: 3,
        lineStyle: { color: lineColor, width: 1.75 },
        itemStyle: { color: lineColor },
        markLine: { symbol: 'none', silent: true, data: refLines },
        ...(hill.plateauEndK > hill.plateauStartK
          ? {
              markArea: {
                silent: true,
                itemStyle: { color: plateauFill },
                data: [[{ xAxis: hill.plateauStartK }, { xAxis: hill.plateauEndK }]],
              },
            }
          : {}),
        ...(hill.stableK > 0
          ? {
              markPoint: {
                symbol: 'circle',
                symbolSize: 7,
                itemStyle: { color: t.accentPrimary, borderColor: t.bgPanel, borderWidth: 1.5 },
                label: {
                  show: true,
                  position: 'top',
                  distance: 6,
                  formatter: () => (isAlpha ? `${stableVal.toFixed(2)}` : `${stableVal.toFixed(3)}`),
                  color: t.textPrimary,
                  fontFamily: TERMINAL_MONO_STACK,
                  fontSize: 9,
                  backgroundColor: t.bgElevated,
                  borderColor: t.borderStrong,
                  borderWidth: 1,
                  padding: [1, 4],
                  borderRadius: 2,
                },
                data: [{ coord: [hill.stableK, Math.min(yMax * 0.96, stableVal)] }],
              },
            }
          : {}),
      },
    ],
  };
}

export function buildMeanExcessOption(params: {
  meanExcess: MeanExcessResult;
  gpd: GpdFitResult;
  gpdLine: [number, number][];
  theme: ThemeMode;
}): EChartsCoreOption {
  const { meanExcess, gpd, gpdLine, theme } = params;
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const empPts: [number, number][] = meanExcess.thresholds.map((u, i) => [u, meanExcess.meanExcesses[i]]);
  const ciUpper: [number, number][] = meanExcess.thresholds.map((u, i) => [u, meanExcess.ciUpper[i]]);
  const ciLower: [number, number][] = meanExcess.thresholds.map((u, i) => [u, meanExcess.ciLower[i]]);
  const bandFill = theme === 'dark' ? 'rgba(18, 184, 134, 0.14)' : 'rgba(11, 122, 75, 0.10)';

  const minU = meanExcess.thresholds[0] ?? 0;
  const maxU = Math.max(meanExcess.thresholds[meanExcess.thresholds.length - 1] ?? 0.05, gpd.threshold * 1.15);

  const yCandidates = [
    ...meanExcess.ciUpper,
    ...gpdLine.map((pt) => pt[1]),
  ].filter(Number.isFinite);
  const maxY = yCandidates.length > 0 ? Math.max(...yCandidates) * 1.08 : 0.04;

  const slopeDesc =
    gpd.xi > 0.08 ? 'Heavy (ξ > 0)' : gpd.xi < -0.08 ? 'Bounded (ξ < 0)' : 'Exp-like (ξ ≈ 0)';

  return {
    animation: false,
    legend: {
      show: true,
      top: 4,
      left: 10,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 12,
      itemHeight: 3,
      data: ['Empirical e(u)', 'GPD Implied Line'],
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: { type: 'line', lineStyle: { color: t.crosshair, width: 1, type: 'dashed' } },
      formatter: (raw: TooltipFormatterEntry | TooltipFormatterEntry[]) => {
        const entries = Array.isArray(raw) ? raw : [raw];
        const emp = entries.find((e) => e.seriesName === 'Empirical e(u)');
        if (!emp) return '';
        const idx = (emp as { dataIndex?: number }).dataIndex ?? 0;
        const u = meanExcess.thresholds[idx];
        const eVal = meanExcess.meanExcesses[idx];
        const lo = meanExcess.ciLower[idx];
        const hi = meanExcess.ciUpper[idx];
        const cnt = meanExcess.counts[idx];
        if (u === undefined || eVal === undefined) return '';
        return (
          `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;` +
          `box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});font-family:${TERMINAL_MONO_STACK};min-width:180px;">` +
          `<div style="font-size:10px;letter-spacing:0.05em;color:${t.textMuted};padding-bottom:4px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};">THRESHOLD u = ${(u * 100).toFixed(2)}%</div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;line-height:1.55;">` +
          `<span style="color:${t.textSecondary};">Mean Excess e(u)</span><span style="color:${t.pos};font-variant-numeric:tabular-nums;font-weight:500;">${(eVal * 100).toFixed(3)}%</span></div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:10px;line-height:1.55;">` +
          `<span style="color:${t.textMuted};">95% SE Band</span><span style="color:${t.textSecondary};font-variant-numeric:tabular-nums;">${(lo * 100).toFixed(2)}–${(hi * 100).toFixed(2)}%</span></div>` +
          `<div style="display:flex;justify-content:space-between;gap:14px;font-size:10px;line-height:1.55;">` +
          `<span style="color:${t.textMuted};">Exceedances n_u</span><span style="color:${t.textPrimary};font-variant-numeric:tabular-nums;">${cnt}</span></div>` +
          `<div style="font-size:9px;color:${t.textMuted};margin-top:4px;padding-top:3px;border-top:1px solid ${t.borderSubtle};">GPD slope: ${slopeDesc}</div>` +
          `</div>`
        );
      },
    },
    grid: { left: 16, right: 56, top: 32, bottom: 38 },
    xAxis: {
      type: 'value',
      name: 'Loss threshold u (%)',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      min: Number(minU.toFixed(4)),
      max: Number(maxU.toFixed(4)),
      ...xDefaults,
      axisLabel: {
        ...xDefaults.axisLabel,
        formatter: (v: number) => `${(v * 100).toFixed(1)}%`,
      },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: Number(maxY.toFixed(4)),
      splitNumber: 4,
      ...yRight,
      axisLabel: {
        ...yRight.axisLabel,
        formatter: (v: number) => `${(v * 100).toFixed(2)}%`,
      },
    },
    series: [
      buildPolygonBandSeries('95% SE Band', ciUpper, ciLower, bandFill, 1),
      {
        name: 'Empirical e(u)',
        type: 'line',
        data: empPts,
        symbol: 'circle',
        symbolSize: 4,
        z: 3,
        lineStyle: { color: t.pos, width: 1.6 },
        itemStyle: { color: t.pos, borderColor: t.bgPanel, borderWidth: 0.75 },
        markLine: {
          symbol: 'none',
          silent: true,
          data: [
            {
              xAxis: gpd.threshold,
              lineStyle: { color: t.accentPrimary, width: 1.2, type: 'dashed' },
              label: {
                show: true,
                position: 'insideEndTop',
                formatter: `u=${(gpd.threshold * 100).toFixed(2)}%`,
                color: t.accentPrimary,
                fontFamily: TERMINAL_MONO_STACK,
                fontSize: 9,
                backgroundColor: t.bgElevated,
                padding: [1, 4],
                borderRadius: 2,
              },
            },
          ],
        },
      },
      {
        name: 'GPD Implied Line',
        type: 'line',
        data: gpdLine,
        showSymbol: false,
        z: 4,
        lineStyle: { color: t.neg, width: 1.5, type: 'dashed' },
        itemStyle: { color: t.neg },
      },
    ],
  };
}

export function buildSurvivalOption(params: {
  survival: SurvivalDiagnostics;
  gpd: GpdFitResult;
  scale: SurvivalScaleMode;
  confidence: number;
  theme: ThemeMode;
}): EChartsCoreOption {
  const { survival, gpd, scale, confidence, theme } = params;
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const isLog = scale === 'log';
  const yFloor = 0.002; // down to 0.2% conditional exceedance survival
  const transformY = (p: number) => {
    const clamped = Math.max(yFloor, Math.min(1, p));
    return isLog ? Math.log10(clamped) : clamped;
  };

  const minLogY = Math.floor(
    Math.log10(
      Math.max(
        yFloor,
        Math.min(
          ...survival.empiricalPoints.map((pt) => pt[1]),
          survival.varSurvivalTarget ?? 1,
          0.02,
        ) * 0.65,
      ),
    ),
  );
  const logFloorVal = Math.max(-3, minLogY);

  const empPts: [number, number][] = survival.empiricalPoints.map(([y, p]) => [y, transformY(p)]);
  const gpdPts: [number, number][] = survival.gpdCurve
    .filter(([, p]) => !isLog || p >= Math.pow(10, logFloorVal) * 0.9)
    .map(([y, p]) => [y, isLog ? Math.max(logFloorVal, Math.log10(p)) : p]);
  const expPts: [number, number][] = survival.expCurve
    .filter(([, p]) => !isLog || p >= Math.pow(10, logFloorVal) * 0.9)
    .map(([y, p]) => [y, isLog ? Math.max(logFloorVal, Math.log10(p)) : p]);

  const ciUpper: [number, number][] = survival.ciUpper.map(([y, p]) => [
    y,
    isLog ? Math.max(logFloorVal, Math.log10(Math.max(1e-5, p))) : p,
  ]);
  const ciLower: [number, number][] = survival.ciLower.map(([y, p]) => [
    y,
    isLog ? Math.max(logFloorVal, Math.log10(Math.max(1e-5, p))) : p,
  ]);

  const bandFill = theme === 'dark' ? 'rgba(34, 184, 207, 0.12)' : 'rgba(14, 116, 144, 0.09)';
  const cLabel = `${(confidence * 100).toFixed(confidence === 0.995 ? 1 : 0)}%`;

  const markLineData: Record<string, unknown>[] = [];
  if (survival.varExceedance !== null && survival.varExceedance > 0) {
    markLineData.push({
      xAxis: survival.varExceedance,
      lineStyle: { color: t.accentPrimary, width: 1.15, type: 'dashed' },
      label: {
        show: true,
        position: 'insideEndTop',
        formatter: `VaR ${cLabel}`,
        color: t.accentPrimary,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 4],
        borderRadius: 2,
      },
    });
  }

  return {
    animation: false,
    legend: {
      show: true,
      top: 4,
      left: 10,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 12,
      itemHeight: 3,
      data: ['Empirical S(y)', 'Fitted GPD', 'Exp (ξ=0)'],
    },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(
        theme,
        (val, sName) => {
          if (!Array.isArray(val) || typeof val[1] !== 'number') return '—';
          const prob = isLog ? Math.pow(10, val[1]) : val[1];
          const yVal = typeof val[0] === 'number' ? val[0] : 0;
          return `${(prob * 100).toFixed(prob < 0.05 ? 2 : 1)}% @ y=${(yVal * 100).toFixed(2)}%${sName === 'Fitted GPD' ? '' : ''}`;
        },
        (entries) => {
          const v = entries[0]?.value;
          const y = Array.isArray(v) && typeof v[0] === 'number' ? v[0] : 0;
          return `EXCEEDANCE y = ${(y * 100).toFixed(2)}% (L = ${((y + gpd.threshold) * 100).toFixed(2)}%)`;
        },
      ),
    },
    grid: { left: 16, right: 56, top: 32, bottom: 38 },
    xAxis: {
      type: 'value',
      name: 'Exceedance y = L − u (%)',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      min: 0,
      max: Number((survival.maxExceedance || 0.05).toFixed(4)),
      ...xDefaults,
      axisLabel: {
        ...xDefaults.axisLabel,
        formatter: (v: number) => `${(v * 100).toFixed(1)}%`,
      },
    },
    yAxis: {
      type: 'value',
      min: isLog ? logFloorVal : 0,
      max: isLog ? 0 : 1,
      splitNumber: isLog ? Math.abs(logFloorVal) + 1 : 4,
      ...yRight,
      axisLabel: {
        ...yRight.axisLabel,
        formatter: (v: number) => {
          if (!isLog) return `${(v * 100).toFixed(0)}%`;
          const p = Math.pow(10, v);
          if (p >= 0.99) return '100%';
          if (p >= 0.09) return `${(p * 100).toFixed(0)}%`;
          if (p >= 0.009) return `${(p * 100).toFixed(1)}%`;
          return `${(p * 100).toFixed(2)}%`;
        },
      },
    },
    series: [
      buildPolygonBandSeries('95% CI', ciUpper, ciLower, bandFill, 1),
      {
        name: 'Empirical S(y)',
        type: 'scatter',
        symbolSize: 5,
        z: 3,
        data: empPts,
        itemStyle: {
          color: t.series[3],
          borderColor: t.bgPanel,
          borderWidth: 0.75,
        },
        emphasis: { scale: 1.5 },
      },
      {
        name: 'Exp (ξ=0)',
        type: 'line',
        showSymbol: false,
        z: 2,
        data: expPts,
        lineStyle: { color: t.textMuted, width: 1.25, type: 'dashed' },
        itemStyle: { color: t.textMuted },
      },
      {
        name: 'Fitted GPD',
        type: 'line',
        showSymbol: false,
        z: 4,
        data: gpdPts,
        lineStyle: { color: t.neg, width: 1.85 },
        itemStyle: { color: t.neg },
        ...(markLineData.length > 0 ? { markLine: { symbol: 'none', silent: true, data: markLineData } } : {}),
        ...(survival.varExceedance !== null && survival.varSurvivalTarget !== null
          ? {
              markPoint: {
                symbol: 'diamond',
                symbolSize: 8,
                itemStyle: { color: t.accentPrimary, borderColor: t.bgPanel, borderWidth: 1 },
                label: { show: false },
                data: [
                  {
                    coord: [
                      survival.varExceedance,
                      isLog
                        ? Math.max(logFloorVal, Math.log10(survival.varSurvivalTarget))
                        : survival.varSurvivalTarget,
                    ],
                  },
                ],
              },
            }
          : {}),
      },
    ],
  };
}

export function buildTailDistributionOption(params: {
  dist: TailLossDistribution;
  gpd: GpdFitResult;
  varCmp: VaRResult;
  confidence: number;
  theme: ThemeMode;
}): EChartsCoreOption {
  const { dist, gpd, varCmp, confidence, theme } = params;
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const bulkFill = theme === 'dark' ? 'rgba(142, 152, 168, 0.28)' : 'rgba(78, 88, 105, 0.22)';
  const bulkBorder = theme === 'dark' ? 'rgba(142, 152, 168, 0.42)' : 'rgba(78, 88, 105, 0.36)';
  const tailFill = theme === 'dark' ? 'rgba(240, 68, 82, 0.42)' : 'rgba(201, 42, 62, 0.36)';
  const tailBorder = theme === 'dark' ? 'rgba(240, 68, 82, 0.78)' : 'rgba(201, 42, 62, 0.72)';

  const maxY = Math.max(
    dist.maxDensity,
    ...dist.normalCurve.map((pt) => pt[1]),
    ...dist.gpdTailCurve.slice(0, 5).map((pt) => pt[1]),
    1,
  ) * 1.12;

  const cLabel = `${(confidence * 100).toFixed(confidence === 0.995 ? 1 : 0)}%`;
  const refLines: Record<string, unknown>[] = [];
  if (gpd.threshold > dist.minLoss && gpd.threshold < dist.maxLoss) {
    refLines.push({
      xAxis: gpd.threshold,
      lineStyle: { color: t.accentPrimary, width: 1.15, type: 'dotted' },
      label: {
        show: true,
        position: 'insideEndTop',
        align: 'right',
        distance: 4,
        formatter: 'u',
        color: t.accentPrimary,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 3],
        borderRadius: 2,
      },
    });
  }
  if (varCmp.parametricVaR > dist.minLoss && varCmp.parametricVaR < dist.maxLoss) {
    refLines.push({
      xAxis: varCmp.parametricVaR,
      lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' },
      label: {
        show: true,
        position: 'insideMiddleTop',
        align: 'right',
        distance: 4,
        formatter: 'Norm',
        color: t.series[3],
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 3],
        borderRadius: 2,
      },
    });
  }
  if (varCmp.evtVaR > dist.minLoss && varCmp.evtVaR < dist.maxLoss) {
    refLines.push({
      xAxis: varCmp.evtVaR,
      lineStyle: { color: t.neg, width: 1.4, type: 'solid' },
      label: {
        show: true,
        position: 'insideEndTop',
        align: 'right',
        distance: 5,
        formatter: `EVT ${cLabel}`,
        color: t.neg,
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 3],
        borderRadius: 2,
      },
    });
  }
  if (varCmp.evtES > dist.minLoss && varCmp.evtES < dist.maxLoss) {
    refLines.push({
      xAxis: varCmp.evtES,
      lineStyle: { color: t.series[4], width: 1.25, type: 'dashed' },
      label: {
        show: true,
        position: 'insideMiddleBottom',
        align: 'left',
        distance: 4,
        formatter: 'ES',
        color: t.series[4],
        fontFamily: TERMINAL_MONO_STACK,
        fontSize: 9,
        backgroundColor: t.bgElevated,
        padding: [1, 3],
        borderRadius: 2,
      },
    });
  }

  return {
    animation: false,
    legend: {
      show: true,
      top: 4,
      left: 10,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 12,
      itemHeight: 3,
      data: ['Empirical Tail', 'Normal PDF', 'GPD Tail PDF'],
    },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: (raw: TooltipFormatterEntry) => {
        if (raw.seriesName === 'Empirical Tail' && Array.isArray(raw.value)) {
          const [left, right, density, count] = raw.value as [number, number, number, number];
          return (
            `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};border-radius:3px;padding:8px 10px;` +
            `box-shadow:0 8px 24px rgba(0,0,0,${theme === 'dark' ? '0.45' : '0.14'});font-family:${TERMINAL_MONO_STACK};min-width:170px;">` +
            `<div style="font-size:10px;letter-spacing:0.05em;color:${t.textMuted};padding-bottom:4px;margin-bottom:5px;border-bottom:1px solid ${t.borderSubtle};">LOSS ${(left * 100).toFixed(2)}% to ${(right * 100).toFixed(2)}%</div>` +
            `<div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;line-height:1.55;"><span style="color:${t.textSecondary};">Obs Count</span><span style="color:${t.textPrimary};font-variant-numeric:tabular-nums;">${count}</span></div>` +
            `<div style="display:flex;justify-content:space-between;gap:14px;font-size:11px;line-height:1.55;"><span style="color:${t.textSecondary};">Density</span><span style="color:${t.textPrimary};font-variant-numeric:tabular-nums;">${density.toFixed(1)}</span></div>` +
            `</div>`
          );
        }
        if (Array.isArray(raw.value)) {
          const [x, y] = raw.value as [number, number];
          return buildTerminalTooltip(
            theme,
            () => y.toFixed(2),
            () => `LOSS = ${(x * 100).toFixed(2)}%`,
          )(raw);
        }
        return '';
      },
    },
    grid: { left: 16, right: 52, top: 32, bottom: 38 },
    xAxis: {
      type: 'value',
      name: 'Loss L = −R (%)',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      min: Number(dist.minLoss.toFixed(4)),
      max: Number(dist.maxLoss.toFixed(4)),
      ...xDefaults,
      axisLabel: {
        ...xDefaults.axisLabel,
        formatter: (v: number) => `${(v * 100).toFixed(1)}%`,
      },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: Number(maxY.toFixed(2)),
      splitNumber: 4,
      ...yRight,
      axisLabel: {
        ...yRight.axisLabel,
        formatter: (v: number) => v.toFixed(0),
      },
    },
    series: [
      {
        name: 'Empirical Tail',
        type: 'custom',
        z: 2,
        clip: true,
        data: dist.bins.map((b) => [b.left, b.right, b.density, b.count, b.isExceedance ? 1 : 0]),
        renderItem: (
          _params: unknown,
          api: {
            value: (idx: number) => number;
            coord: (val: [number, number]) => [number, number];
          },
        ) => {
          const left = api.value(0);
          const right = api.value(1);
          const density = api.value(2);
          const isExc = api.value(4) === 1;
          const pBL = api.coord([left, 0]);
          const pTR = api.coord([right, density]);
          const width = Math.max(1, pTR[0] - pBL[0] - 0.6);
          const height = Math.max(0, pBL[1] - pTR[1]);
          return {
            type: 'rect',
            shape: {
              x: pBL[0],
              y: pTR[1],
              width,
              height,
            },
            style: {
              fill: isExc ? tailFill : bulkFill,
              stroke: isExc ? tailBorder : bulkBorder,
              lineWidth: 0.75,
            },
          };
        },
      },
      {
        name: 'Normal PDF',
        type: 'line',
        showSymbol: false,
        z: 3,
        data: dist.normalCurve,
        lineStyle: { color: t.series[3], width: 1.5, type: 'dashed' },
        itemStyle: { color: t.series[3] },
      },
      {
        name: 'GPD Tail PDF',
        type: 'line',
        showSymbol: false,
        z: 4,
        data: dist.gpdTailCurve,
        lineStyle: { color: t.neg, width: 1.85 },
        itemStyle: { color: t.neg },
        ...(refLines.length > 0 ? { markLine: { symbol: 'none', silent: true, data: refLines } } : {}),
      },
    ],
  };
}
