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
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtBps, fmtCompact, fmtNum, fmtPct, fmtPrice, getChartPalette } from '../../lib/format';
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
  const [showDollarVol, setShowDollarVol] = useState(false);

  const [addedToStress, setAddedToStress] = useState(false);

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const showOptionsLevelsOnTape = useQuantStore((s) => s.showOptionsLevelsOnTape);
  const addActiveTickerToBook = useQuantStore((s) => s.addActiveTickerToBook);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);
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

  const mainOption = useMemo<EChartsCoreOption>(() => {
    const series: Record<string, unknown>[] = [];
    // Regime markArea highlighting when a specific volatility regime filter is active
    const regimeAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
    if (regimeFilter !== 'ALL' && quantContext && quantContext.barRegimes.length === derived.dates.length) {
      const tint = regimeFilter === 0
        ? (theme === 'dark' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(4, 120, 87, 0.10)')
        : regimeFilter === 1
          ? (theme === 'dark' ? 'rgba(6, 182, 212, 0.14)' : 'rgba(14, 116, 144, 0.10)')
          : (theme === 'dark' ? 'rgba(244, 63, 94, 0.17)' : 'rgba(190, 18, 60, 0.12)');
      let startIdx = -1;
      for (let i = 0; i <= derived.dates.length; i++) {
        const match = i < derived.dates.length && quantContext.barRegimes[i] === regimeFilter;
        if (match && startIdx === -1) startIdx = i;
        else if (!match && startIdx !== -1) {
          regimeAreas.push([{ xAxis: derived.dates[startIdx], itemStyle: { color: tint } }, { xAxis: derived.dates[i - 1] }]);
          startIdx = -1;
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

    const markAreaCfg = regimeAreas.length > 0 ? { silent: true, data: regimeAreas } : undefined;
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
        top: 0,
        left: 8,
        right: 8,
        textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        itemWidth: 12,
        itemHeight: 6,
      },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        axisPointer: { type: 'cross', ...tooltip.axisPointer },
      },
      grid: { left: 58, right: 14, top: 28, bottom: 48 },
      xAxis: {
        type: 'category',
        data: derived.dates,
        boundaryGap: true,
        ...axis,
      },
      yAxis: {
        type: 'value',
        scale: true,
        position: 'left',
        ...axis,
        axisLabel: {
          ...axis.axisLabel,
          formatter: (v: number) => (priceMode === 'totalReturn' ? v.toFixed(1) : fmtNum(v, 2)),
        },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        {
          type: 'slider',
          height: 16,
          bottom: 4,
          borderColor: p.border,
          fillerColor: theme === 'dark' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(180, 83, 9, 0.14)',
          textStyle: { color: p.axis, fontSize: 9 },
        },
      ],
      series,
    };
  }, [derived, chartStyle, showSMA, showEMA, showBB, showVWAP, showTWAP, history.meta.symbol, p, axis, tooltip, priceMode, theme, quantContext, regimeFilter, showOptionsLevelsOnTape]);

  const vbpOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    grid: { left: 4, right: 4, top: 28, bottom: 48 },
    tooltip: {
      ...tooltip,
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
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
        itemStyle: { color: theme === 'dark' ? 'rgba(16, 185, 129, 0.55)' : 'rgba(4, 120, 87, 0.55)' },
      },
      {
        name: 'Down Vol',
        type: 'bar',
        stack: 'vbp',
        data: derived.vbp.map((b) => Math.round(b.sellVolume)),
        itemStyle: { color: theme === 'dark' ? 'rgba(244, 63, 94, 0.55)' : 'rgba(190, 18, 60, 0.55)' },
      },
    ],
  }), [derived.vbp, tooltip, theme]);

  const volumeOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 58, right: 14, top: 10, bottom: 20 },
    xAxis: { type: 'category', data: derived.dates, ...axis },
    yAxis: {
      type: 'value',
      ...axis,
      splitNumber: 2,
      axisLabel: { ...axis.axisLabel, formatter: (v: number) => fmtCompact(v) },
    },
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: showDollarVol ? 'Dollar Vol' : 'Volume',
        type: 'bar',
        data: bars.map((b) => ({
          value: showDollarVol ? b.dollarVolume : b.volume,
          itemStyle: { color: b.close >= b.open ? (theme === 'dark' ? 'rgba(16,185,129,0.7)' : 'rgba(4,120,87,0.7)') : (theme === 'dark' ? 'rgba(244,63,94,0.7)' : 'rgba(190,18,60,0.7)') },
        })),
      },
    ],
  }), [bars, derived.dates, showDollarVol, axis, tooltip, theme]);

  const microOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: {
      type: 'scroll',
      top: 0,
      left: 8,
      right: 8,
      textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
    },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 58, right: 54, top: 44, bottom: 22 },
    xAxis: { type: 'category', data: derived.dates, ...axis },
    yAxis: [
      { type: 'value', name: 'bps / VolZ', nameTextStyle: { color: p.axis, fontSize: 9 }, ...axis, splitNumber: 3 },
      { type: 'value', name: 'Amihud', nameTextStyle: { color: p.cyan, fontSize: 9 }, ...axis, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      { name: 'CS Spread (bps)', type: 'line', yAxisIndex: 0, data: derived.micro.corwinSchultzSpread, showSymbol: false, lineStyle: { color: p.amber, width: 1.3 } },
      { name: 'Vol Z-Score', type: 'bar', yAxisIndex: 0, data: derived.micro.volumeZScore, itemStyle: { color: theme === 'dark' ? 'rgba(129,140,248,0.35)' : 'rgba(67,56,202,0.28)' } },
      { name: 'Amihud (×1e9)', type: 'line', yAxisIndex: 1, data: derived.micro.amihudIlliquidity, showSymbol: false, lineStyle: { color: p.cyan, width: 1.25 } },
    ],
  }), [derived.dates, derived.micro, p, axis, tooltip, theme]);

  const momentumOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: {
      type: 'scroll',
      top: 0,
      left: 8,
      right: 8,
      textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
    },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 58, right: 50, top: 44, bottom: 22 },
    xAxis: { type: 'category', data: derived.dates, ...axis },
    yAxis: [
      { type: 'value', min: 0, max: 100, name: 'RSI', nameTextStyle: { color: p.axis, fontSize: 9 }, ...axis, splitNumber: 3 },
      { type: 'value', name: 'MACD', nameTextStyle: { color: p.cyan, fontSize: 9 }, ...axis, splitLine: { show: false }, splitNumber: 3 },
    ],
    dataZoom: [{ type: 'inside', start: 0, end: 100 }],
    series: [
      {
        name: 'RSI(14)',
        type: 'line',
        yAxisIndex: 0,
        data: derived.rsi,
        showSymbol: false,
        lineStyle: { color: p.amber, width: 1.3 },
        markLine: {
          silent: true,
          symbol: 'none',
          label: { position: 'insideStartTop', fontSize: 9, color: p.axis },
          lineStyle: { color: p.slate, type: 'dotted', width: 1 },
          data: [{ yAxis: 30 }, { yAxis: 70 }],
        },
      },
      {
        name: 'MACD Hist',
        type: 'bar',
        yAxisIndex: 1,
        data: derived.macd.histogram.map((v) => ({
          value: v,
          itemStyle: { color: (v ?? 0) >= 0 ? (theme === 'dark' ? 'rgba(16,185,129,0.55)' : 'rgba(4,120,87,0.55)') : (theme === 'dark' ? 'rgba(244,63,94,0.55)' : 'rgba(190,18,60,0.55)') },
        })),
      },
      { name: 'MACD', type: 'line', yAxisIndex: 1, data: derived.macd.macd, showSymbol: false, lineStyle: { color: p.cyan, width: 1.1 } },
      { name: 'Signal', type: 'line', yAxisIndex: 1, data: derived.macd.signalLine, showSymbol: false, lineStyle: { color: p.rose, width: 1.0, type: 'dashed' } },
    ],
  }), [derived.dates, derived.rsi, derived.macd, p, axis, tooltip, theme]);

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

      <div className="p-2 flex flex-col gap-2">
        <Panel
          title={`${history.meta.symbol} Price Tape`}
          subtitle={`${history.meta.longName} · ${history.meta.interval}`}
          actions={
            <>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {(['candle', 'ohlc', 'line', 'area'] as ChartStyle[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setChartStyle(s)}
                    className={`px-1.5 py-0.5 text-[10px] font-medium uppercase rounded-sm cursor-pointer ${
                      chartStyle === s ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-0.5 border t-border rounded-sm p-0.5 t-surface-alt">
                {([
                  ['splitAdj', 'Adj'],
                  ['nominal', 'Nom'],
                  ['totalReturn', 'TRI'],
                ] as [PriceMode, string][]).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onPriceModeChange(m)}
                    className={`px-1.5 py-0.5 text-[10px] font-medium rounded-sm cursor-pointer ${
                      priceMode === m ? 'bg-[var(--accent-cyan)] text-slate-950 font-semibold' : 't-text-muted hover:t-text'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <ToggleChip active={showSMA} onClick={() => setShowSMA((v) => !v)} colorDot={p.cyan}>SMA</ToggleChip>
              <ToggleChip active={showEMA} onClick={() => setShowEMA((v) => !v)} colorDot={p.emerald}>EMA</ToggleChip>
              <ToggleChip active={showBB} onClick={() => setShowBB((v) => !v)} colorDot={p.slate}>BB</ToggleChip>
              <ToggleChip active={showVWAP} onClick={() => setShowVWAP((v) => !v)} colorDot="#ec4899">VWAP</ToggleChip>
              <ToggleChip active={showTWAP} onClick={() => setShowTWAP((v) => !v)} colorDot="#eab308">TWAP</ToggleChip>
              <ToggleChip active={showVBP} onClick={() => setShowVBP((v) => !v)}>VBP</ToggleChip>
              <ToggleChip active={showEvents} onClick={() => setShowEvents((v) => !v)}>Events</ToggleChip>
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
                className="flex items-center gap-1 rounded-sm border border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-slate-950 cursor-pointer whitespace-nowrap transition-colors"
                title="Add 100 shares of active ticker to STRESS portfolio book"
              >
                <Briefcase className="h-3 w-3" />
                {addedToStress ? 'Added +100' : 'Add to STRESS'}
              </button>
            </>
          }
        >
          <div className={`grid gap-0 ${showVBP ? 'grid-cols-1 lg:grid-cols-[1fr_110px]' : 'grid-cols-1'}`}>
            <SyncedChart option={mainOption} height={360} syncGroup="master-sync" testId="tape-main-chart" />
            {showVBP && (
              <div className="hidden lg:block border-l t-border">
                <SyncedChart option={vbpOption} height={360} testId="tape-vbp-chart" />
              </div>
            )}
          </div>
          <EquationDrawer equations={equations} />
        </Panel>

        <Panel
          title={showDollarVol ? 'Dollar Turnover' : 'Share Volume'}
          subtitle="Colored by close vs. open direction"
          actions={
            <ToggleChip active={showDollarVol} onClick={() => setShowDollarVol((v) => !v)}>
              Dollar Turnover
            </ToggleChip>
          }
        >
          <SyncedChart option={volumeOption} height={115} syncGroup="master-sync" testId="tape-volume-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel title="Liquidity & Microstructure" subtitle="Corwin-Schultz spread (bps), Amihud illiquidity & volume Z-score">
            <SyncedChart option={microOption} height={190} syncGroup="master-sync" testId="tape-micro-chart" />
          </Panel>
          <Panel title="Momentum Oscillators" subtitle="RSI(14) & MACD(12, 26, 9) histogram">
            <SyncedChart option={momentumOption} height={190} syncGroup="master-sync" testId="tape-momentum-chart" />
          </Panel>
        </div>
      </div>
    </div>
  );
};
