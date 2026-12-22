import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { Briefcase } from 'lucide-react';
import {
  EquationItem,
  FundamentalsResponse,
  HistoryResponse,
  PriceMode,
  ThemeMode,
} from '../../lib/quant/types';
import {
  computeBollingerBands,
  computeEMA,
  computeMACD,
  computeMicrostructure,
  computeRSI,
  computeSMA,
  computeTWAP,
  computeVWAP,
  computeVolumeByPrice,
} from '../../lib/quant/decomposition';
import { computeLogReturns, computeMoments } from '../../lib/quant/stats';
import { classifyVolatilityRegimes, fitGarch11 } from '../../lib/quant/volatility';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtBps, fmtCompact, fmtNum, fmtPct, fmtPrice, getChartPalette } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';

interface TapeWorkspaceProps {
  history: HistoryResponse;
  fundamentals: FundamentalsResponse | null;
  theme: ThemeMode;
  priceMode: PriceMode;
  onPriceModeChange: (m: PriceMode) => void;
}

type ChartStyle = 'candle' | 'ohlc' | 'line' | 'area';

export const TapeWorkspace: React.FC<TapeWorkspaceProps> = ({
  history,
  fundamentals,
  theme,
  priceMode,
  onPriceModeChange,
}) => {
  const [chartStyle, setChartStyle] = useState<ChartStyle>('candle');
  const [showSMA, setShowSMA] = useState(true);
  const [showEMA, setShowEMA] = useState(false);
  const [showBB, setShowBB] = useState(false);
  const [showVWAP, setShowVWAP] = useState(true);
  const [showTWAP, setShowTWAP] = useState(false);
  const [showVBP, setShowVBP] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [showGarchRegimes, setShowGarchRegimes] = useState(true);
  const [showDollarVol, setShowDollarVol] = useState(false);

  const [addedToStress, setAddedToStress] = useState(false);

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const showOptionsLevelsOnTape = useQuantStore((s) => s.showOptionsLevelsOnTape);
  const addActiveTickerToBook = useQuantStore((s) => s.addActiveTickerToBook);
  const openLogTradeModal = useQuantStore((s) => s.openLogTradeModal);

  const p = getChartPalette(theme);
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const yLeft = useMemo(() => getRightYAxisDefaults(theme, 'left'), [theme]);
  const bars = history.bars;
  const currency = history.meta.currency || 'USD';

  const derived = useMemo(() => {
    const dates = bars.map((b) => b.time);
    const closes = bars.map((b) =>
      priceMode === 'nominal'
        ? b.close
        : priceMode === 'totalReturn'
          ? b.totalReturnIndex
          : b.splitAdjClose,
    );
    const ratio = bars.map((b, i) => (b.splitAdjClose > 0 ? closes[i] / b.splitAdjClose : 1));
    const ohlc = bars.map((b, i) => [b.open * ratio[i], closes[i], b.low * ratio[i], b.high * ratio[i]]);
    const scaledBars = bars.map((b, i) => ({
      ...b,
      open: b.open * ratio[i],
      high: b.high * ratio[i],
      low: b.low * ratio[i],
      close: closes[i],
    }));

    const isIntraday = ['1m', '5m', '15m', '1h'].includes(history.meta.interval);
    const vwap = computeVWAP(scaledBars, isIntraday);
    const twap = computeTWAP(scaledBars, 20);
    const sma20 = computeSMA(closes, 20);
    const sma50 = computeSMA(closes, 50);
    const sma200 = computeSMA(closes, 200);
    const ema20 = computeEMA(closes, 20);
    const ema50 = computeEMA(closes, 50);
    const bb = computeBollingerBands(closes, 20, 2);
    const rsi = computeRSI(closes, 14);
    const macd = computeMACD(closes, 12, 26, 9);
    const micro = computeMicrostructure(bars, 21);
    const vbp = computeVolumeByPrice(scaledBars, 20);
    const rets = computeLogReturns(closes);
    const mom = computeMoments(rets);

    const lastClose = closes.at(-1) ?? 0;
    const firstClose = closes[0] ?? 1;
    const periodRet = firstClose > 0 ? lastClose / firstClose - 1 : 0;
    const lastVwap = vwap.filter((v): v is number => v !== null).at(-1) ?? null;
    const lastRsi = rsi.filter((v): v is number => v !== null).at(-1) ?? null;
    const avgVol = bars.length > 0 ? bars.reduce((s, b) => s + b.volume, 0) / bars.length : 0;
    const totalDollarVol = bars.length > 0 ? bars.reduce((s, b) => s + b.dollarVolume, 0) / bars.length : 0;

    // Event markers aligned to nearest bar index
    const dateIdx = new Map<string, number>();
    dates.forEach((d, i) => dateIdx.set(d.slice(0, 10), i));

    const markers: {
      name: string;
      coord: [number, number];
      value: string;
      labelText: string;
      color: string;
    }[] = [];

    if (showEvents) {
      for (const div of history.dividends) {
        const idx = dateIdx.get(div.date);
        if (idx !== undefined) {
          markers.push({
            name: `Dividend ${div.date}`,
            coord: [idx, scaledBars[idx].low * 0.99],
            value: `Dividend: ${fmtPrice(div.amount, currency)} on ${div.date}`,
            labelText: 'D',
            color: p.cyan,
          });
        }
      }
      for (const sp of history.splits) {
        const idx = dateIdx.get(sp.date);
        if (idx !== undefined) {
          markers.push({
            name: `Split ${sp.date}`,
            coord: [idx, scaledBars[idx].high * 1.015],
            value: `Split ${sp.label} on ${sp.date}`,
            labelText: 'S',
            color: p.amber,
          });
        }
      }
      for (const earn of fundamentals?.earningsHistory ?? []) {
        const target = earn.announcementDate;
        let idx = dateIdx.get(target);
        if (idx === undefined) {
          // Find first trading day >= target
          for (let i = 0; i < dates.length; i++) {
            if (dates[i].slice(0, 10) >= target) {
              idx = i;
              break;
            }
          }
        }
        if (idx !== undefined) {
          const beat = (earn.surprisePercent ?? 0) >= 0;
          markers.push({
            name: `Earnings ${earn.quarter}`,
            coord: [idx, scaledBars[idx].high * 1.018],
            value: `EPS ${fmtNum(earn.epsActual)} vs ${fmtNum(earn.epsEstimate)} (${fmtPct(earn.surprisePercent, 1, true)})${earn.pitEstimated ? ' · PIT +35d' : ''}`,
            labelText: 'E',
            color: beat ? p.emerald : p.rose,
          });
        }
      }
    }

    return {
      dates,
      closes,
      ohlc,
      rets,
      vwap,
      twap,
      sma20,
      sma50,
      sma200,
      ema20,
      ema50,
      bb,
      rsi,
      macd,
      micro,
      vbp,
      mom,
      periodRet,
      lastVwap,
      lastRsi,
      avgVol,
      totalDollarVol,
      markers,
    };
  }, [bars, priceMode, history.meta.interval, history.dividends, history.splits, fundamentals, showEvents, currency, p.cyan, p.amber, p.emerald, p.rose]);

  const garchRegimeData = useMemo(() => {
    const n = derived.dates.length;
    if (n < 21) {
      return {
        alignedVol: new Array<number | null>(n).fill(null),
        regimes: new Array<0 | 1 | 2 | null>(n).fill(null),
        thresholds: [0.2, 0.32] as [number, number],
        counts: [0, 0, 0] as [number, number, number],
        validTotal: 0,
        latestState: null as 0 | 1 | 2 | null,
        latestVol: null as number | null,
      };
    }
    const useCtx = quantContext && quantContext.garchVol.length + 1 === n;
    const rawGarch = useCtx ? quantContext.garchVol : fitGarch11(derived.rets).series;
    const alignedVol: (number | null)[] = [null, ...rawGarch];
    const classified = classifyVolatilityRegimes(alignedVol);
    const validTotal = classified.counts[0] + classified.counts[1] + classified.counts[2];
    let latestState: 0 | 1 | 2 | null = null;
    let latestVol: number | null = null;
    for (let i = n - 1; i >= 0; i--) {
      if (latestState === null && classified.regimes[i] !== null) latestState = classified.regimes[i];
      if (latestVol === null && alignedVol[i] !== null && Number.isFinite(alignedVol[i]!)) latestVol = alignedVol[i];
      if (latestState !== null && latestVol !== null) break;
    }
    return {
      alignedVol,
      regimes: classified.regimes,
      thresholds: classified.thresholds,
      counts: classified.counts,
      validTotal,
      latestState,
      latestVol,
    };
  }, [derived.dates.length, derived.rets, quantContext]);

  const mainOption = useMemo<EChartsCoreOption>(() => {
    const series: Record<string, unknown>[] = [];
    // GARCH(1,1) volatility regime background shading (3-state EM GMM on conditional log-vol)
    const regimeAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
    const activeRegimes = showGarchRegimes && garchRegimeData.validTotal > 0
      ? garchRegimeData.regimes
      : (quantContext && quantContext.barRegimes.length === derived.dates.length ? quantContext.barRegimes : null);
    if (activeRegimes && (showGarchRegimes || regimeFilter !== 'ALL')) {
      const getTint = (state: 0 | 1 | 2): string | null => {
        if (regimeFilter !== 'ALL' && state !== regimeFilter) return null;
        const emphasized = regimeFilter !== 'ALL';
        if (state === 0) {
          return theme === 'dark'
            ? (emphasized ? 'rgba(18, 184, 134, 0.14)' : 'rgba(18, 184, 134, 0.085)')
            : (emphasized ? 'rgba(11, 122, 75, 0.11)' : 'rgba(11, 122, 75, 0.07)');
        }
        if (state === 1) {
          return theme === 'dark'
            ? (emphasized ? 'rgba(34, 184, 207, 0.11)' : 'rgba(34, 184, 207, 0.055)')
            : (emphasized ? 'rgba(14, 116, 144, 0.09)' : 'rgba(14, 116, 144, 0.045)');
        }
        return theme === 'dark'
          ? (emphasized ? 'rgba(240, 68, 82, 0.18)' : 'rgba(240, 68, 82, 0.13)')
          : (emphasized ? 'rgba(201, 42, 62, 0.14)' : 'rgba(201, 42, 62, 0.105)');
      };

      let runStart = -1;
      let runState: 0 | 1 | 2 | null = null;
      for (let i = 0; i <= derived.dates.length; i++) {
        const st = i < derived.dates.length ? activeRegimes[i] : null;
        if (st !== runState) {
          if (runState !== null && runStart !== -1) {
            const color = getTint(runState);
            if (color) {
              const endIdx = Math.min(derived.dates.length - 1, i);
              regimeAreas.push([
                { xAxis: derived.dates[runStart], itemStyle: { color } },
                { xAxis: derived.dates[endIdx] },
              ]);
            }
          }
          runStart = st !== null ? i : -1;
          runState = st;
        }
      }
    }

    // Optional options-implied levels overlay (Zero-Gamma Flip, Call Wall, Put Wall)
    const levelLines: Record<string, unknown>[] = [];
    const optTel = quantContext?.optionsTelemetry;
    if (showOptionsLevelsOnTape && priceMode !== 'totalReturn' && optTel) {
      if (optTel.zeroGammaFlip && optTel.zeroGammaFlip > 0) {
        levelLines.push({
          yAxis: optTel.zeroGammaFlip,
          name: 'γ-Flip',
          lineStyle: { color: p.amber, type: 'dashed', width: 1.3 },
          label: { show: true, position: 'insideEndTop', color: p.amber, fontSize: 9, formatter: `γ-Flip ${fmtNum(optTel.zeroGammaFlip, 1)}` },
        });
      }
      if (optTel.callWall && optTel.callWall > 0) {
        levelLines.push({
          yAxis: optTel.callWall,
          name: 'Call Wall',
          lineStyle: { color: p.emerald, type: 'dotted', width: 1.25 },
          label: { show: true, position: 'insideEndTop', color: p.emerald, fontSize: 9, formatter: `CW ${fmtNum(optTel.callWall, 1)}` },
        });
      }
      if (optTel.putWall && optTel.putWall > 0) {
        levelLines.push({
          yAxis: optTel.putWall,
          name: 'Put Wall',
          lineStyle: { color: p.rose, type: 'dotted', width: 1.25 },
          label: { show: true, position: 'insideEndBottom', color: p.rose, fontSize: 9, formatter: `PW ${fmtNum(optTel.putWall, 1)}` },
        });
      }
    }

    const markAreaCfg = regimeAreas.length > 0 ? { silent: true, z: 0, data: regimeAreas } : undefined;
    const markLineCfg = levelLines.length > 0 ? { silent: true, symbol: 'none', data: levelLines } : undefined;

    if (chartStyle === 'candle') {
      series.push({
        name: history.meta.symbol,
        type: 'candlestick',
        data: derived.ohlc,
        itemStyle: {
          color: p.up,
          color0: p.down,
          borderColor: p.up,
          borderColor0: p.down,
        },
        markArea: markAreaCfg,
        markLine: markLineCfg,
        markPoint: derived.markers.length > 0 ? {
          symbol: 'pin',
          symbolSize: 22,
          data: derived.markers.map((m) => ({
            name: m.name,
            coord: m.coord,
            value: m.labelText,
            itemStyle: { color: m.color },
            label: { color: '#fff', fontSize: 9, fontWeight: 700 },
            tooltip: { formatter: () => m.value },
          })),
        } : undefined,
      });
    } else if (chartStyle === 'ohlc') {
      series.push({
        name: history.meta.symbol,
        type: 'custom',
        renderItem: (_params: unknown, api: { value: (i: number) => number; coord: (v: [number, number]) => [number, number]; size: (v: [number, number]) => [number, number] }) => {
          const x = api.coord([api.value(0), 0])[0];
          const openPt = api.coord([api.value(0), api.value(1)]);
          const closePt = api.coord([api.value(0), api.value(2)]);
          const lowPt = api.coord([api.value(0), api.value(3)]);
          const highPt = api.coord([api.value(0), api.value(4)]);
          const halfW = Math.max(1, Math.min(4, api.size([1, 0])[0] * 0.35));
          const col = api.value(2) >= api.value(1) ? p.up : p.down;
          return {
            type: 'group',
            children: [
              { type: 'line', shape: { x1: x, y1: highPt[1], x2: x, y2: lowPt[1] }, style: { stroke: col, lineWidth: 1 } },
              { type: 'line', shape: { x1: x - halfW, y1: openPt[1], x2: x, y2: openPt[1] }, style: { stroke: col, lineWidth: 1 } },
              { type: 'line', shape: { x1: x, y1: closePt[1], x2: x + halfW, y2: closePt[1] }, style: { stroke: col, lineWidth: 1 } },
            ],
          };
        },
        data: derived.ohlc.map((o, i) => [i, o[0], o[1], o[2], o[3]]),
        markArea: markAreaCfg,
        markLine: markLineCfg,
      });
    } else {
      series.push({
        name: history.meta.symbol,
        type: 'line',
        data: derived.closes,
        showSymbol: false,
        lineStyle: { color: p.amber, width: 1.7 },
        markArea: markAreaCfg,
        markLine: markLineCfg,
        areaStyle: chartStyle === 'area' ? {
          color: {
            type: 'linear',
            x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: theme === 'dark' ? 'rgba(245, 158, 11, 0.24)' : 'rgba(180, 83, 9, 0.20)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0)' },
            ],
          },
        } : undefined,
      });
    }

    if (showSMA) {
      series.push(
        { name: 'SMA 20', type: 'line', data: derived.sma20, showSymbol: false, lineStyle: { color: p.cyan, width: 1.2 } },
        { name: 'SMA 50', type: 'line', data: derived.sma50, showSymbol: false, lineStyle: { color: p.amber, width: 1.2 } },
        { name: 'SMA 200', type: 'line', data: derived.sma200, showSymbol: false, lineStyle: { color: p.indigo, width: 1.3 } },
      );
    }
    if (showEMA) {
      series.push(
        { name: 'EMA 20', type: 'line', data: derived.ema20, showSymbol: false, lineStyle: { color: p.emerald, width: 1.1, type: 'dashed' } },
        { name: 'EMA 50', type: 'line', data: derived.ema50, showSymbol: false, lineStyle: { color: p.violet, width: 1.1, type: 'dashed' } },
      );
    }
    if (showBB) {
      series.push(
        { name: 'BB Upper', type: 'line', data: derived.bb.upper, showSymbol: false, lineStyle: { color: p.slate, width: 1, type: 'dotted' } },
        { name: 'BB Lower', type: 'line', data: derived.bb.lower, showSymbol: false, lineStyle: { color: p.slate, width: 1, type: 'dotted' } },
      );
    }
    if (showVWAP) {
      series.push({ name: 'VWAP', type: 'line', data: derived.vwap, showSymbol: false, lineStyle: { color: '#ec4899', width: 1.25 } });
    }
    if (showTWAP) {
      series.push({ name: 'TWAP(20)', type: 'line', data: derived.twap, showSymbol: false, lineStyle: { color: '#eab308', width: 1.1, type: 'dotted' } });
    }

    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 60,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        itemWidth: 10,
        itemHeight: 3,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        axisPointer: {
          type: 'cross',
          lineStyle: { color: t.crosshair, width: 1, type: 'dashed' },
          crossStyle: { color: t.crosshair, width: 1, type: 'dashed' },
          label: {
            backgroundColor: t.bgActive,
            borderColor: t.borderStrong,
            borderWidth: 1,
            color: t.textPrimary,
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: 10,
            padding: [3, 6],
            borderRadius: 2,
          },
        },
        formatter: buildTerminalTooltip(
          theme,
          (val, name) => {
            if (Array.isArray(val) && val.length >= 4 && name === history.meta.symbol) {
              return `O ${fmtNum(Number(val[1]), 2)} · C ${fmtNum(Number(val[2]), 2)} · L ${fmtNum(Number(val[3]), 2)} · H ${fmtNum(Number(val[4]), 2)}`;
            }
            if (typeof val === 'number') return priceMode === 'totalReturn' ? val.toFixed(2) : fmtNum(val, 2);
            return '—';
          },
          (entries) => {
            const rawDate = String(entries[0]?.axisValueLabel ?? entries[0]?.axisValue ?? '');
            if (!showGarchRegimes || garchRegimeData.validTotal === 0) return rawDate;
            const idx = derived.dates.indexOf(rawDate);
            if (idx < 0) return rawDate;
            const st = garchRegimeData.regimes[idx];
            const gv = garchRegimeData.alignedVol[idx];
            if (st === null || gv === null) return rawDate;
            const label = st === 0 ? 'LOW VOL' : st === 1 ? 'NORMAL' : 'STRESS';
            return `${rawDate} · GARCH ${label} ${fmtPct(gv, 1)}`;
          },
        ),
      },
      grid: { left: 12, right: 60, top: 24, bottom: 44 },
      xAxis: {
        type: 'category',
        data: derived.dates,
        boundaryGap: true,
        ...xDefaults,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...yRight,
        axisLabel: {
          ...yRight.axisLabel,
          formatter: (v: number) => (priceMode === 'totalReturn' ? v.toFixed(1) : fmtNum(v, 2)),
        },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        getMinimalDataZoom(theme, 0),
      ],
      series,
    };
  }, [derived, chartStyle, showSMA, showEMA, showBB, showVWAP, showTWAP, history.meta.symbol, p, t, xDefaults, yRight, priceMode, theme, quantContext, regimeFilter, showOptionsLevelsOnTape, showGarchRegimes, garchRegimeData]);

  const vbpOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    grid: { left: 4, right: 6, top: 24, bottom: 44 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: { type: 'shadow' },
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? fmtCompact(val) : '—')),
    },
    xAxis: { type: 'value', show: false },
    yAxis: {
      type: 'category',
      data: derived.vbp.map((b) => fmtNum(b.priceMid, 1)),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
    },
    series: [
      {
        name: 'Up Vol',
        type: 'bar',
        stack: 'vbp',
        data: derived.vbp.map((b) => Math.round(b.buyVolume)),
        itemStyle: { color: theme === 'dark' ? 'rgba(18, 184, 134, 0.48)' : 'rgba(11, 122, 75, 0.48)' },
      },
      {
        name: 'Down Vol',
        type: 'bar',
        stack: 'vbp',
        data: derived.vbp.map((b) => Math.round(b.sellVolume)),
        itemStyle: { color: theme === 'dark' ? 'rgba(240, 68, 82, 0.48)' : 'rgba(201, 42, 62, 0.48)' },
      },
    ],
  }), [derived.vbp, theme]);

  const volumeOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: { type: 'shadow' },
      formatter: buildTerminalTooltip(theme, (val) =>
        typeof val === 'number' ? fmtCompact(val, showDollarVol ? '$' : '') : '—',
      ),
    },
    grid: { left: 12, right: 60, top: 8, bottom: 20 },
    xAxis: { type: 'category', data: derived.dates, ...xDefaults },
    yAxis: {
      type: 'value',
      ...yRight,
      splitNumber: 2,
      axisLabel: { ...yRight.axisLabel, formatter: (v: number) => fmtCompact(v) },
    },
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: showDollarVol ? 'Dollar Vol' : 'Volume',
        type: 'bar',
        data: bars.map((b) => ({
          value: showDollarVol ? b.dollarVolume : b.volume,
          itemStyle: {
            color: b.close >= b.open
              ? (theme === 'dark' ? 'rgba(18,184,134,0.65)' : 'rgba(11,122,75,0.6)')
              : (theme === 'dark' ? 'rgba(240,68,82,0.65)' : 'rgba(201,42,62,0.6)'),
          },
        })),
      },
    ],
  }), [bars, derived.dates, showDollarVol, xDefaults, yRight, theme]);

  const microOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: {
      type: 'scroll',
      top: 2,
      left: 10,
      right: 54,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 10,
      itemHeight: 3,
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? fmtNum(val, 2) : '—')),
    },
    grid: { left: 48, right: 54, top: 44, bottom: 22 },
    xAxis: { type: 'category', data: derived.dates, ...xDefaults },
    yAxis: [
      { type: 'value', name: 'bps / Z', nameGap: 8, nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yLeft, splitNumber: 3 },
      { type: 'value', name: 'Amihud', nameGap: 8, nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      { name: 'CS Spread (bps)', type: 'line', yAxisIndex: 0, data: derived.micro.corwinSchultzSpread, showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.3 } },
      { name: 'Vol Z-Score', type: 'bar', yAxisIndex: 0, data: derived.micro.volumeZScore, itemStyle: { color: theme === 'dark' ? 'rgba(167,139,250,0.32)' : 'rgba(109,40,217,0.22)' } },
      { name: 'Amihud (×1e9)', type: 'line', yAxisIndex: 1, data: derived.micro.amihudIlliquidity, showSymbol: false, lineStyle: { color: t.series[3], width: 1.25 } },
    ],
  }), [derived.dates, derived.micro, t, xDefaults, yLeft, yRight, theme]);

  const momentumOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: {
      type: 'scroll',
      top: 2,
      left: 10,
      right: 54,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      itemWidth: 10,
      itemHeight: 3,
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? fmtNum(val, 2) : '—')),
    },
    grid: { left: 42, right: 54, top: 44, bottom: 22 },
    xAxis: { type: 'category', data: derived.dates, ...xDefaults },
    yAxis: [
      { type: 'value', min: 0, max: 100, name: 'RSI', nameGap: 8, nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yLeft, splitNumber: 3 },
      { type: 'value', name: 'MACD', nameGap: 8, nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yRight, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: 'RSI(14)',
        type: 'line',
        yAxisIndex: 0,
        data: derived.rsi,
        showSymbol: false,
        lineStyle: { color: t.accentPrimary, width: 1.3 },
        markLine: {
          silent: true,
          symbol: 'none',
          label: { position: 'insideStartTop', fontSize: 9, color: t.textMuted, fontFamily: TERMINAL_MONO_STACK },
          lineStyle: { color: t.borderStrong, type: 'dotted', width: 1 },
          data: [{ yAxis: 30 }, { yAxis: 70 }],
        },
      },
      {
        name: 'MACD Hist',
        type: 'bar',
        yAxisIndex: 1,
        data: derived.macd.histogram.map((v) => ({
          value: v,
          itemStyle: {
            color: (v ?? 0) >= 0
              ? (theme === 'dark' ? 'rgba(18,184,134,0.52)' : 'rgba(11,122,75,0.48)')
              : (theme === 'dark' ? 'rgba(240,68,82,0.52)' : 'rgba(201,42,62,0.48)'),
          },
        })),
      },
      { name: 'MACD', type: 'line', yAxisIndex: 1, data: derived.macd.macd, showSymbol: false, lineStyle: { color: t.series[3], width: 1.1 } },
      { name: 'Signal', type: 'line', yAxisIndex: 1, data: derived.macd.signalLine, showSymbol: false, lineStyle: { color: t.neg, width: 1.0, type: 'dashed' } },
    ],
  }), [derived.dates, derived.rsi, derived.macd, t, xDefaults, yLeft, yRight, theme]);

  const equations: EquationItem[] = [
    {
      label: 'Amihud Illiquidity (21d)',
      latex: '\\mathrm{ILLIQ}_t = \\frac{1}{W} \\sum_{i=0}^{W-1} \\frac{|r_{t-i}|}{\\mathrm{DollarVol}_{t-i}} \\times 10^9',
      value: fmtNum(derived.micro.avgAmihud, 3),
      note: 'Average absolute return per $1B traded dollar volume.',
    },
    {
      label: 'Corwin-Schultz Spread',
      latex: 'S_t = \\frac{2(e^{\\alpha}-1)}{1+e^{\\alpha}},\\quad \\alpha = \\frac{\\sqrt{2\\beta}-\\sqrt{\\beta}}{3-2\\sqrt{2}} - \\sqrt{\\frac{\\gamma}{3-2\\sqrt{2}}}',
      value: fmtBps(derived.micro.avgSpreadBps, 1),
      note: 'High-low estimator separating daily volatility from effective bid-ask spread.',
    },
    {
      label: 'VWAP (Anchored)',
      latex: '\\mathrm{VWAP}_t = \\frac{\\sum_{i=1}^{t} P^{\\mathrm{typ}}_i \\cdot V_i}{\\sum_{i=1}^{t} V_i}',
      value: derived.lastVwap !== null ? (priceMode === 'totalReturn' ? fmtNum(derived.lastVwap, 2) : fmtPrice(derived.lastVwap, currency)) : '—',
      note: 'Typical price (H+L+C)/3 weighted by bar volume.',
    },
    {
      label: 'Wilder RSI(14)',
      latex: '\\mathrm{RSI}_t = 100 - \\frac{100}{1 + \\overline{G}_{14} / \\overline{L}_{14}}',
      value: derived.lastRsi !== null ? fmtNum(derived.lastRsi, 1) : '—',
      note: 'Smoothed momentum oscillator bounded in [0, 100].',
    },
    {
      label: 'MACD(12, 26, 9)',
      latex: '\\mathrm{Hist}_t = (\\mathrm{EMA}_{12} - \\mathrm{EMA}_{26}) - \\mathrm{EMA}_9(\\mathrm{MACD})',
      value: fmtNum(derived.macd.histogram.filter((v): v is number => v !== null).at(-1), 3),
    },
    {
      label: 'Annualized Realized Return',
      latex: '\\mu_{\\mathrm{ann}} = 252 \\cdot \\bar{r},\\quad \\sigma_{\\mathrm{ann}} = \\sqrt{252} \\cdot s_r',
      value: `${fmtPct(derived.mom.annualizedReturn, 1, true)} / ${fmtPct(derived.mom.annualizedVolatility, 1)}`,
    },
    {
      label: 'GARCH(1,1) Volatility Regimes',
      latex: '\\sigma_t^2 = \\omega + \\alpha\\varepsilon_{t-1}^2 + \\beta\\sigma_{t-1}^2,\\quad \\ln\\sigma_t \\sim \\sum_{k=1}^{3} \\pi_k\\mathcal{N}(\\mu_k, s_k^2)',
      value: garchRegimeData.validTotal > 0
        ? `Low <${fmtPct(garchRegimeData.thresholds[0], 1)} · Stress >${fmtPct(garchRegimeData.thresholds[1], 1)}`
        : '—',
      note: '3-state EM GMM classification over conditional GARCH(1,1) annualized volatility.',
    },
  ];

  const last = bars.at(-1);
  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'Last Price', value: priceMode === 'totalReturn' ? fmtNum(derived.closes.at(-1), 2) : fmtPrice(last?.splitAdjClose, currency), sub: priceMode === 'totalReturn' ? 'TRI Base 100' : history.meta.exchangeName },
          { label: 'Period Return', value: fmtPct(derived.periodRet, 2, true), tone: derived.periodRet >= 0 ? 'positive' : 'negative', sub: `${bars.length} bars` },
          { label: 'Avg Volume', value: fmtCompact(derived.avgVol), sub: `${fmtCompact(derived.totalDollarVol, '$')}/bar` },
          { label: 'VWAP', value: derived.lastVwap !== null ? (priceMode === 'totalReturn' ? fmtNum(derived.lastVwap, 2) : fmtPrice(derived.lastVwap, currency)) : '—', tone: 'cyan' },
          { label: 'CS Spread Est.', value: fmtBps(derived.micro.avgSpreadBps, 1), tone: 'amber', sub: '21d mean' },
          { label: 'Amihud ILLIQ', value: fmtNum(derived.micro.avgAmihud, 3), sub: 'bps / $1B' },
          { label: 'RSI (14)', value: fmtNum(derived.lastRsi, 1), tone: (derived.lastRsi ?? 50) > 70 ? 'negative' : (derived.lastRsi ?? 50) < 30 ? 'positive' : 'default' },
          { label: '52W Range', value: `${fmtNum(history.meta.fiftyTwoWeekLow, 1)}–${fmtNum(history.meta.fiftyTwoWeekHigh, 1)}`, sub: history.meta.interval },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        <Panel
          title={`${history.meta.symbol} Price Tape`}
          subtitle={`${history.meta.longName} · ${history.meta.interval}`}
          noPad
          actions={
            <>
              <SegmentedControl<ChartStyle>
                size="xs"
                value={chartStyle}
                onChange={setChartStyle}
                ariaLabel="Chart style"
                options={[
                  { value: 'candle', label: 'CNDL' },
                  { value: 'ohlc', label: 'OHLC' },
                  { value: 'line', label: 'LINE' },
                  { value: 'area', label: 'AREA' },
                ]}
              />
              <SegmentedControl<PriceMode>
                size="xs"
                value={priceMode}
                onChange={onPriceModeChange}
                ariaLabel="Price adjustment mode"
                options={[
                  { value: 'splitAdj', label: 'Adj' },
                  { value: 'nominal', label: 'Nom' },
                  { value: 'totalReturn', label: 'TRI' },
                ]}
              />
              <ToggleChip active={showSMA} onClick={() => setShowSMA((v) => !v)} colorDot={p.cyan}>SMA</ToggleChip>
              <ToggleChip active={showEMA} onClick={() => setShowEMA((v) => !v)} colorDot={p.emerald}>EMA</ToggleChip>
              <ToggleChip active={showBB} onClick={() => setShowBB((v) => !v)} colorDot={p.slate}>BB</ToggleChip>
              <ToggleChip active={showVWAP} onClick={() => setShowVWAP((v) => !v)} colorDot="#ec4899">VWAP</ToggleChip>
              <ToggleChip active={showTWAP} onClick={() => setShowTWAP((v) => !v)} colorDot="#eab308">TWAP</ToggleChip>
              <ToggleChip active={showVBP} onClick={() => setShowVBP((v) => !v)}>VBP</ToggleChip>
              <ToggleChip active={showEvents} onClick={() => setShowEvents((v) => !v)}>Events</ToggleChip>
              <ToggleChip active={showGarchRegimes} onClick={() => setShowGarchRegimes((v) => !v)} colorDot={t.neg}>GARCH</ToggleChip>
              <button
                type="button"
                onClick={() => {
                  const spot = history.meta.regularMarketPrice || bars.at(-1)?.splitAdjClose || 0;
                  if (spot > 0) {
                    addActiveTickerToBook(history.meta.symbol, spot, 100);
                    setAddedToStress(true);
                    setTimeout(() => setAddedToStress(false), 2200);
                  }
                }}
                className="flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--series-4)] bg-[var(--bg-control)] px-2 text-[10px] font-mono font-medium text-[var(--series-4)] hover:bg-[var(--series-4)] hover:text-[#08090B] cursor-pointer whitespace-nowrap transition-colors"
                title="Add 100 shares of active ticker to STRESS portfolio book"
              >
                <Briefcase className="h-3 w-3 shrink-0" />
                {addedToStress ? 'Added +100' : 'Add to STRESS'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const spot = history.meta.regularMarketPrice || bars.at(-1)?.splitAdjClose || 0;
                  openLogTradeModal({
                    symbol: history.meta.symbol,
                    direction: 'LONG',
                    assetClass: 'EQUITY',
                    quantity: 100,
                    entryPrice: spot > 0 ? Number(spot.toFixed(2)) : undefined,
                    sourceWorkspace: 'TAPE',
                  });
                }}
                className="flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2 text-[10px] font-mono font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[#08090B] cursor-pointer whitespace-nowrap transition-colors"
                title="Log trade in BLOTTER with frozen TAPE entry snapshot"
              >
                Log → BLOTTER
              </button>
            </>
          }
        >
          {showGarchRegimes && garchRegimeData.validTotal > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-3 min-h-[24px] py-0.5 font-mono text-[10px]">
              <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
                <span className="uppercase tracking-[0.06em] text-[var(--text-muted)]">GARCH(1,1) Regimes</span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="inline-block h-2 w-2 rounded-[1px] border border-[var(--pos)]/50" style={{ backgroundColor: theme === 'dark' ? 'rgba(18, 184, 134, 0.28)' : 'rgba(11, 122, 75, 0.22)' }} />
                  <span>LOW &lt;{fmtPct(garchRegimeData.thresholds[0], 1)}</span>
                  <span className="text-[var(--text-muted)] tabular-nums">({garchRegimeData.counts[0]})</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="inline-block h-2 w-2 rounded-[1px] border border-[var(--series-4)]/50" style={{ backgroundColor: theme === 'dark' ? 'rgba(34, 184, 207, 0.22)' : 'rgba(14, 116, 144, 0.18)' }} />
                  <span>NORM {fmtPct(garchRegimeData.thresholds[0], 1)}–{fmtPct(garchRegimeData.thresholds[1], 1)}</span>
                  <span className="text-[var(--text-muted)] tabular-nums">({garchRegimeData.counts[1]})</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="inline-block h-2 w-2 rounded-[1px] border border-[var(--neg)]/50" style={{ backgroundColor: theme === 'dark' ? 'rgba(240, 68, 82, 0.30)' : 'rgba(201, 42, 62, 0.24)' }} />
                  <span>STRESS &gt;{fmtPct(garchRegimeData.thresholds[1], 1)}</span>
                  <span className="text-[var(--text-muted)] tabular-nums">({garchRegimeData.counts[2]})</span>
                </span>
              </div>
              {garchRegimeData.latestState !== null && garchRegimeData.latestVol !== null && (
                <div className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                  <span className="text-[var(--text-muted)] uppercase tracking-[0.05em]">Now</span>
                  <span
                    className={`font-semibold ${
                      garchRegimeData.latestState === 0
                        ? 'text-[var(--pos)]'
                        : garchRegimeData.latestState === 2
                          ? 'text-[var(--neg)]'
                          : 'text-[var(--series-4)]'
                    }`}
                  >
                    {garchRegimeData.latestState === 0 ? 'LOW VOL' : garchRegimeData.latestState === 1 ? 'NORMAL' : 'STRESS'} {fmtPct(garchRegimeData.latestVol, 1)}
                  </span>
                </div>
              )}
            </div>
          )}
          <div className={`grid gap-0 ${showVBP ? 'grid-cols-1 lg:grid-cols-[1fr_104px]' : 'grid-cols-1'}`}>
            <SyncedChart id="tape-price-chart" className="echarts-container" option={mainOption} height={370} syncGroup="master-sync" testId="tape-main-chart" />
            {showVBP && (
              <div className="hidden lg:block border-l border-[var(--border-subtle)]">
                <SyncedChart option={vbpOption} height={370} testId="tape-vbp-chart" />
              </div>
            )}
          </div>
          <EquationDrawer equations={equations} />
        </Panel>

        <Panel
          title={showDollarVol ? 'Dollar Turnover' : 'Share Volume'}
          subtitle="Colored by close vs. open direction"
          noPad
          actions={
            <ToggleChip active={showDollarVol} onClick={() => setShowDollarVol((v) => !v)}>
              Dollar Turnover
            </ToggleChip>
          }
        >
          <SyncedChart option={volumeOption} height={116} syncGroup="master-sync" testId="tape-volume-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Liquidity & Microstructure"
            subtitle="Corwin-Schultz spread (bps), Amihud illiquidity & volume Z-score"
            className="xl:col-span-6"
            noPad
          >
            <SyncedChart option={microOption} height={195} syncGroup="master-sync" testId="tape-micro-chart" />
          </Panel>
          <Panel
            title="Momentum Oscillators"
            subtitle="RSI(14) & MACD(12, 26, 9) histogram"
            className="xl:col-span-6"
            noPad
          >
            <SyncedChart option={momentumOption} height={195} syncGroup="master-sync" testId="tape-momentum-chart" />
          </Panel>
        </div>
      </div>
    </div>
  );
};
