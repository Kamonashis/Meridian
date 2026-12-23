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
import {
  formatRegimeLabel,
  getRegimeColor,
  getRegimeTint,
  periodsPerYearForInterval,
} from '../../lib/quant/regimes';
import { LineStyle, type SeriesMarker, type Time } from 'lightweight-charts';
import { SyncedChart } from '../charts/SyncedChart';
import {
  LightweightChart,
  type LightweightPriceLineDef,
  type LightweightSeriesDef,
} from '../charts/LightweightChart';
import {
  buildRegimeBands,
  normalizeUniqueTimes,
  parseBarTime,
  timeToKey,
  toLinePoints,
} from '../charts/lightweightAdapter';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtBps, fmtCompact, fmtNum, fmtPct, fmtPrice, getChartPalette } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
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
  const [clipVolOutliers, setClipVolOutliers] = useState(true);

  const [addedToStress, setAddedToStress] = useState(false);

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeCount = useQuantStore((s) => s.regimeCount);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const showOptionsLevelsOnTape = useQuantStore((s) => s.showOptionsLevelsOnTape);
  const addActiveTickerToBook = useQuantStore((s) => s.addActiveTickerToBook);
  const openLogTradeModal = useQuantStore((s) => s.openLogTradeModal);

  const p = getChartPalette(theme);
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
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
    const ppy = periodsPerYearForInterval(history.meta.interval);
    if (n < Math.max(21, regimeCount * 4)) {
      const fallbackMeans = Array.from({ length: regimeCount }, (_, s) => 0.12 + (0.34 * s) / Math.max(1, regimeCount - 1));
      return {
        alignedVol: new Array<number | null>(n).fill(null),
        regimes: new Array<number | null>(n).fill(null),
        thresholds: Array.from({ length: regimeCount - 1 }, (_, s) => Math.sqrt(fallbackMeans[s] * fallbackMeans[s + 1])),
        counts: new Array<number>(regimeCount).fill(0),
        validTotal: 0,
        latestState: null as number | null,
        latestVol: null as number | null,
      };
    }
    const useCtx =
      quantContext &&
      quantContext.garchVol.length + 1 === n &&
      quantContext.interval === history.meta.interval &&
      quantContext.regimeCount === regimeCount;
    const rawGarch = useCtx ? quantContext.garchVol : fitGarch11(derived.rets, ppy).series;
    const alignedVol: (number | null)[] = [null, ...rawGarch];
    const classified = classifyVolatilityRegimes(alignedVol, regimeCount);
    const validTotal = classified.counts.reduce((sum, c) => sum + c, 0);
    let latestState: number | null = null;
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
  }, [derived.dates.length, derived.rets, quantContext, history.meta.interval, regimeCount]);

  const lwTimes = useMemo<Time[]>(() => {
    const out: Time[] = [];
    for (let i = 0; i < derived.dates.length; i++) {
      const parsed = parseBarTime(derived.dates[i]);
      out.push(parsed ?? (`${derived.dates[i].slice(0, 10)}` as Time));
    }
    return out;
  }, [derived.dates]);

  const timeRegimeLookup = useMemo(() => {
    const map = new Map<string, { state: number | null; vol: number | null }>();
    for (let i = 0; i < lwTimes.length; i++) {
      map.set(timeToKey(lwTimes[i]), {
        state: garchRegimeData.regimes[i] ?? null,
        vol: garchRegimeData.alignedVol[i] ?? null,
      });
    }
    return map;
  }, [lwTimes, garchRegimeData]);

  const mainRegimeBands = useMemo(() => {
    const activeRegimes =
      showGarchRegimes && garchRegimeData.validTotal > 0
        ? garchRegimeData.regimes
        : quantContext && quantContext.barRegimes.length === derived.dates.length
          ? quantContext.barRegimes
          : null;
    if (!activeRegimes || (!showGarchRegimes && regimeFilter === 'ALL')) return [];
    return buildRegimeBands(lwTimes, activeRegimes, (state) => {
      if (regimeFilter !== 'ALL' && state !== regimeFilter) return null;
      return getRegimeTint(state, regimeCount, theme, regimeFilter !== 'ALL');
    });
  }, [showGarchRegimes, garchRegimeData, quantContext, derived.dates.length, regimeFilter, lwTimes, regimeCount, theme]);

  const mainSeries = useMemo<LightweightSeriesDef[]>(() => {
    const out: LightweightSeriesDef[] = [];
    const priceLines: LightweightPriceLineDef[] = [];
    const optTel = quantContext?.optionsTelemetry;
    if (showOptionsLevelsOnTape && priceMode !== 'totalReturn' && optTel) {
      if (optTel.zeroGammaFlip && optTel.zeroGammaFlip > 0) {
        priceLines.push({
          price: optTel.zeroGammaFlip,
          title: `γ-Flip ${fmtNum(optTel.zeroGammaFlip, 1)}`,
          color: p.amber,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
        });
      }
      if (optTel.callWall && optTel.callWall > 0) {
        priceLines.push({
          price: optTel.callWall,
          title: `CW ${fmtNum(optTel.callWall, 1)}`,
          color: p.emerald,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
        });
      }
      if (optTel.putWall && optTel.putWall > 0) {
        priceLines.push({
          price: optTel.putWall,
          title: `PW ${fmtNum(optTel.putWall, 1)}`,
          color: p.rose,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
        });
      }
      if (optTel.maxPain && optTel.maxPain > 0) {
        priceLines.push({
          price: optTel.maxPain,
          title: `MP ${fmtNum(optTel.maxPain, 1)}`,
          color: p.violet,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
        });
      }
      if (optTel.expectedMoveUpper && optTel.expectedMoveUpper > 0) {
        priceLines.push({
          price: optTel.expectedMoveUpper,
          title: `EM+ ${fmtNum(optTel.expectedMoveUpper, 1)}`,
          color: p.cyan,
          lineWidth: 1,
          lineStyle: LineStyle.SparseDotted,
        });
      }
      if (optTel.expectedMoveLower && optTel.expectedMoveLower > 0) {
        priceLines.push({
          price: optTel.expectedMoveLower,
          title: `EM− ${fmtNum(optTel.expectedMoveLower, 1)}`,
          color: p.cyan,
          lineWidth: 1,
          lineStyle: LineStyle.SparseDotted,
        });
      }
    }

    const markers: SeriesMarker<Time>[] = derived.markers
      .map((m) => {
        const idx = m.coord[0];
        const tVal = lwTimes[idx];
        if (tVal === undefined) return null;
        return {
          time: tVal,
          position: m.labelText === 'D' ? ('belowBar' as const) : ('aboveBar' as const),
          shape: m.labelText === 'E' ? ('circle' as const) : ('square' as const),
          color: m.color,
          text: m.labelText,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        const ak = typeof a.time === 'number' ? a.time : Date.parse(`${a.time}T00:00:00Z`) / 1000;
        const bk = typeof b.time === 'number' ? b.time : Date.parse(`${b.time}T00:00:00Z`) / 1000;
        return ak - bk;
      });

    const priceFmt = (v: number) => (priceMode === 'totalReturn' ? v.toFixed(2) : fmtNum(v, 2));

    if (chartStyle === 'candle') {
      out.push({
        id: 'price',
        label: history.meta.symbol,
        kind: 'candlestick',
        data: normalizeUniqueTimes(
          derived.ohlc.map((o, i) => ({
            time: lwTimes[i],
            open: o[0],
            high: o[3],
            low: o[2],
            close: o[1],
          })),
        ),
        upColor: p.up,
        downColor: p.down,
        borderUpColor: p.up,
        borderDownColor: p.down,
        wickUpColor: p.up,
        wickDownColor: p.down,
        priceLines,
        markers,
        ohlcFormatter: (b) =>
          `O ${priceFmt(b.open)} H ${priceFmt(b.high)} L ${priceFmt(b.low)} C ${priceFmt(b.close)}`,
      });
    } else if (chartStyle === 'ohlc') {
      out.push({
        id: 'price',
        label: history.meta.symbol,
        kind: 'bar',
        data: normalizeUniqueTimes(
          derived.ohlc.map((o, i) => ({
            time: lwTimes[i],
            open: o[0],
            high: o[3],
            low: o[2],
            close: o[1],
          })),
        ),
        upColor: p.up,
        downColor: p.down,
        priceLines,
        markers,
        ohlcFormatter: (b) =>
          `O ${priceFmt(b.open)} H ${priceFmt(b.high)} L ${priceFmt(b.low)} C ${priceFmt(b.close)}`,
      });
    } else if (chartStyle === 'area') {
      out.push({
        id: 'price',
        label: history.meta.symbol,
        kind: 'area',
        data: toLinePoints(lwTimes, derived.closes),
        lineColor: p.amber,
        topColor: theme === 'dark' ? 'rgba(229, 160, 13, 0.24)' : 'rgba(180, 105, 14, 0.20)',
        bottomColor: 'rgba(229, 160, 13, 0.0)',
        lineWidth: 2,
        priceLines,
        markers,
        valueFormatter: priceFmt,
      });
    } else {
      out.push({
        id: 'price',
        label: history.meta.symbol,
        kind: 'line',
        data: toLinePoints(lwTimes, derived.closes),
        color: p.amber,
        lineWidth: 2,
        priceLines,
        markers,
        valueFormatter: priceFmt,
      });
    }

    if (showSMA) {
      out.push(
        { id: 'sma20', label: 'SMA20', kind: 'line', data: toLinePoints(lwTimes, derived.sma20), color: p.cyan, lineWidth: 1, lastValueVisible: false, valueFormatter: priceFmt },
        { id: 'sma50', label: 'SMA50', kind: 'line', data: toLinePoints(lwTimes, derived.sma50), color: p.amber, lineWidth: 1, lastValueVisible: false, valueFormatter: priceFmt },
        { id: 'sma200', label: 'SMA200', kind: 'line', data: toLinePoints(lwTimes, derived.sma200), color: p.indigo, lineWidth: 1, lastValueVisible: false, valueFormatter: priceFmt },
      );
    }
    if (showEMA) {
      out.push(
        { id: 'ema20', label: 'EMA20', kind: 'line', data: toLinePoints(lwTimes, derived.ema20), color: p.emerald, lineWidth: 1, lineStyle: LineStyle.Dashed, lastValueVisible: false, valueFormatter: priceFmt },
        { id: 'ema50', label: 'EMA50', kind: 'line', data: toLinePoints(lwTimes, derived.ema50), color: p.violet, lineWidth: 1, lineStyle: LineStyle.Dashed, lastValueVisible: false, valueFormatter: priceFmt },
      );
    }
    if (showBB) {
      out.push(
        { id: 'bbu', label: 'BB+', kind: 'line', data: toLinePoints(lwTimes, derived.bb.upper), color: p.slate, lineWidth: 1, lineStyle: LineStyle.Dotted, lastValueVisible: false, valueFormatter: priceFmt },
        { id: 'bbl', label: 'BB-', kind: 'line', data: toLinePoints(lwTimes, derived.bb.lower), color: p.slate, lineWidth: 1, lineStyle: LineStyle.Dotted, lastValueVisible: false, valueFormatter: priceFmt },
      );
    }
    if (showVWAP) {
      out.push({ id: 'vwap', label: 'VWAP', kind: 'line', data: toLinePoints(lwTimes, derived.vwap), color: '#ec4899', lineWidth: 1, lastValueVisible: false, valueFormatter: priceFmt });
    }
    if (showTWAP) {
      out.push({ id: 'twap', label: 'TWAP', kind: 'line', data: toLinePoints(lwTimes, derived.twap), color: '#eab308', lineWidth: 1, lineStyle: LineStyle.Dotted, lastValueVisible: false, valueFormatter: priceFmt });
    }

    return out;
  }, [derived, lwTimes, chartStyle, showSMA, showEMA, showBB, showVWAP, showTWAP, history.meta.symbol, p, priceMode, theme, quantContext, showOptionsLevelsOnTape]);

  const tapeCrosshairSubtext = useMemo(() => {
    if (!showGarchRegimes || garchRegimeData.validTotal === 0) return undefined;
    return (time: Time) => {
      const entry = timeRegimeLookup.get(timeToKey(time));
      if (!entry || entry.state === null || entry.vol === null) return null;
      return `R${formatRegimeLabel(entry.state)} · ${fmtPct(entry.vol, 1)}`;
    };
  }, [showGarchRegimes, garchRegimeData.validTotal, timeRegimeLookup]);

  const vbpOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 10, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    grid: { left: 12, right: 56, top: 28, bottom: 26 },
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
    xAxis: {
      type: 'value',
      splitNumber: 3,
      ...xDefaults,
      axisLabel: {
        ...xDefaults.axisLabel,
        hideOverlap: true,
        margin: 6,
        formatter: (v: number) => (v === 0 ? '0' : fmtCompact(v).replace(/\.00([KMBT])/i, '$1').replace(/\.0([KMBT])/i, '$1')),
      },
    },
    yAxis: {
      type: 'category',
      position: 'right',
      data: derived.vbp.map((b) => fmtNum(b.priceMid, 1)),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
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
  }), [derived.vbp, theme, t, xDefaults]);

  const volumeSeries = useMemo<LightweightSeriesDef[]>(() => {
    const rawVals = bars.map((b) => (showDollarVol ? b.dollarVolume : b.volume));
    const isIntraday = ['1m', '5m', '15m', '1h'].includes(history.meta.interval);
    let capMax: number | null = null;
    if (clipVolOutliers && isIntraday && rawVals.length >= 20) {
      const sorted = rawVals.filter((v) => v > 0).sort((a, b) => a - b);
      if (sorted.length >= 20) {
        const p98 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))];
        const maxVal = sorted[sorted.length - 1];
        if (p98 > 0 && maxVal > p98 * 3.5) {
          capMax = p98 * 1.15;
        }
      }
    }
    return [
      {
        id: 'vol',
        label: showDollarVol ? 'Dollar Vol' : capMax !== null ? 'Vol (P98)' : 'Volume',
        kind: 'histogram',
        priceFormat: {
          type: 'custom',
          minMove: 1,
          formatter: (v: number) => fmtCompact(v, showDollarVol ? '$' : ''),
        },
        data: normalizeUniqueTimes(
          bars.map((b, i) => {
            const raw = rawVals[i];
            const plotted = capMax !== null ? Math.min(raw, capMax) : raw;
            return {
              time: lwTimes[i],
              value: plotted,
              color:
                b.close >= b.open
                  ? theme === 'dark' ? 'rgba(18,184,134,0.65)' : 'rgba(11,122,75,0.60)'
                  : theme === 'dark' ? 'rgba(240,68,82,0.65)' : 'rgba(201,42,62,0.60)',
            };
          }),
        ),
        valueFormatter: (v) => fmtCompact(v, showDollarVol ? '$' : ''),
      },
    ];
  }, [bars, lwTimes, showDollarVol, clipVolOutliers, history.meta.interval, theme]);

  const microSeries = useMemo<LightweightSeriesDef[]>(() => [
    {
      id: 'spread',
      label: 'CS',
      kind: 'line',
      priceScaleId: 'left',
      data: toLinePoints(lwTimes, derived.micro.corwinSchultzSpread),
      color: t.accentPrimary,
      lineWidth: 1,
      valueFormatter: (v) => `${fmtNum(v, 1)}bp`,
    },
    {
      id: 'volz',
      label: 'Vol Z',
      kind: 'histogram',
      priceScaleId: 'left',
      base: 0,
      color: theme === 'dark' ? 'rgba(167,139,250,0.34)' : 'rgba(109,40,217,0.22)',
      data: normalizeUniqueTimes(
        derived.micro.volumeZScore
          .map((v, i) => (typeof v === 'number' && Number.isFinite(v) ? { time: lwTimes[i], value: v, color: theme === 'dark' ? 'rgba(167,139,250,0.34)' : 'rgba(109,40,217,0.22)' } : { time: lwTimes[i] })),
      ),
      valueFormatter: (v) => fmtNum(v, 2),
      lastValueVisible: false,
    },
    {
      id: 'amihud',
      label: 'Amihud',
      kind: 'line',
      priceScaleId: 'right',
      data: toLinePoints(lwTimes, derived.micro.amihudIlliquidity),
      color: t.series[3],
      lineWidth: 1,
      valueFormatter: (v) => fmtNum(v, 4),
    },
  ], [lwTimes, derived.micro, t, theme]);

  const momentumSeries = useMemo<LightweightSeriesDef[]>(() => [
    {
      id: 'rsi',
      label: 'RSI(14)',
      kind: 'line',
      priceScaleId: 'left',
      data: toLinePoints(lwTimes, derived.rsi),
      color: t.accentPrimary,
      lineWidth: 1,
      priceLines: [
        { price: 70, title: '70', color: t.borderStrong, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false },
        { price: 30, title: '30', color: t.borderStrong, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false },
      ],
      valueFormatter: (v) => fmtNum(v, 1),
    },
    {
      id: 'macd-hist',
      label: 'Hist',
      kind: 'histogram',
      priceScaleId: 'right',
      base: 0,
      data: normalizeUniqueTimes(
        derived.macd.histogram.map((v, i) =>
          typeof v === 'number' && Number.isFinite(v)
            ? {
                time: lwTimes[i],
                value: v,
                color:
                  v >= 0
                    ? theme === 'dark' ? 'rgba(18,184,134,0.55)' : 'rgba(11,122,75,0.48)'
                    : theme === 'dark' ? 'rgba(240,68,82,0.55)' : 'rgba(201,42,62,0.48)',
              }
            : { time: lwTimes[i] },
        ),
      ),
      lastValueVisible: false,
      valueFormatter: (v) => fmtNum(v, 2),
    },
    {
      id: 'macd',
      label: 'MACD',
      kind: 'line',
      priceScaleId: 'right',
      data: toLinePoints(lwTimes, derived.macd.macd),
      color: t.series[3],
      lineWidth: 1,
      lastValueVisible: false,
      valueFormatter: (v) => fmtNum(v, 2),
    },
    {
      id: 'signal',
      label: 'Sig',
      kind: 'line',
      priceScaleId: 'right',
      data: toLinePoints(lwTimes, derived.macd.signalLine),
      color: t.neg,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      valueFormatter: (v) => fmtNum(v, 2),
    },
  ], [lwTimes, derived.rsi, derived.macd, t, theme]);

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
              <div className="flex flex-wrap items-center gap-2.5 text-[var(--text-secondary)]">
                <span className="uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  GARCH({regimeCount} States · {history.meta.interval})
                </span>
                {Array.from({ length: regimeCount }, (_, k) => {
                  const color = getRegimeColor(k, regimeCount, theme);
                  const lowT = k > 0 ? garchRegimeData.thresholds[k - 1] : null;
                  const highT = k < regimeCount - 1 ? garchRegimeData.thresholds[k] : null;
                  const rangeLabel =
                    lowT === null && highT !== null
                      ? `<${fmtPct(highT, 1)}`
                      : highT === null && lowT !== null
                        ? `>${fmtPct(lowT, 1)}`
                        : lowT !== null && highT !== null
                          ? `${fmtPct(lowT, 1)}–${fmtPct(highT, 1)}`
                          : '';
                  return (
                    <span key={k} className="inline-flex items-center gap-1 whitespace-nowrap">
                      <span
                        className="inline-block h-2 w-2 rounded-[1px] shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="font-semibold" style={{ color }}>{formatRegimeLabel(k)}</span>
                      {rangeLabel && <span className="text-[var(--text-muted)] tabular-nums">{rangeLabel}</span>}
                      <span className="text-[var(--text-muted)] tabular-nums">({garchRegimeData.counts[k] ?? 0})</span>
                    </span>
                  );
                })}
              </div>
              {garchRegimeData.latestState !== null && garchRegimeData.latestVol !== null && (
                <div className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                  <span className="text-[var(--text-muted)] uppercase tracking-[0.05em]">Now</span>
                  <span
                    className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
                    style={{ backgroundColor: getRegimeColor(garchRegimeData.latestState, regimeCount, theme) }}
                  />
                  <span
                    className="font-semibold"
                    style={{ color: getRegimeColor(garchRegimeData.latestState, regimeCount, theme) }}
                  >
                    {formatRegimeLabel(garchRegimeData.latestState)} · {fmtPct(garchRegimeData.latestVol, 1)}
                  </span>
                </div>
              )}
            </div>
          )}
          <div className={`grid gap-px bg-[var(--bg-seam)] ${showVBP ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'}`}>
            <div className={`bg-[var(--bg-panel)] min-w-0 ${showVBP ? 'lg:col-span-9' : ''}`}>
              <LightweightChart
                id="tape-price-chart"
                series={mainSeries}
                regimeBands={mainRegimeBands}
                crosshairSubtext={tapeCrosshairSubtext}
                height={460}
                theme={theme}
                syncGroup="master-sync"
                dataKey={`${history.meta.symbol}|${history.meta.interval}|${history.meta.range}|${priceMode}|${chartStyle}`}
                testId="tape-main-chart"
                exportTitle="Price Action"
              />
            </div>
            {showVBP && (
              <div className="bg-[var(--bg-panel)] min-w-0 lg:col-span-3">
                <SyncedChart option={vbpOption} height={460} testId="tape-vbp-chart" exportTitle="Volume by Price" />
              </div>
            )}
          </div>
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-px bg-[var(--bg-seam)]">
          <Panel
            title={showDollarVol ? 'Dollar Turnover' : 'Share Volume'}
            subtitle="Colored by close vs. open direction"
            noPad
            actions={
              <div className="flex items-center gap-1">
                {['1m', '5m', '15m', '1h'].includes(history.meta.interval) && (
                  <ToggleChip active={clipVolOutliers} onClick={() => setClipVolOutliers((v) => !v)}>
                    Clip P98
                  </ToggleChip>
                )}
                <ToggleChip active={showDollarVol} onClick={() => setShowDollarVol((v) => !v)}>
                  Dollar Turnover
                </ToggleChip>
              </div>
            }
          >
            <LightweightChart
              series={volumeSeries}
              height={240}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${history.meta.interval}|${history.meta.range}|vol`}
              testId="tape-volume-chart"
              exportTitle="Share Volume"
            />
          </Panel>
          <Panel
            title="Liquidity & Microstructure"
            subtitle="Corwin-Schultz spread (bps), Amihud illiquidity & volume Z-score"
            noPad
          >
            <LightweightChart
              series={microSeries}
              height={240}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${history.meta.interval}|${history.meta.range}|micro`}
              leftAxisLabel="bps / Z"
              rightAxisLabel="Amihud"
              testId="tape-micro-chart"
              exportTitle="Liquidity & Microstructure"
            />
          </Panel>
          <Panel
            title="Momentum Oscillators"
            subtitle="RSI(14) & MACD(12, 26, 9) histogram"
            noPad
          >
            <LightweightChart
              series={momentumSeries}
              height={240}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${history.meta.interval}|${history.meta.range}|mom`}
              leftAxisLabel="RSI"
              rightAxisLabel="MACD"
              testId="tape-momentum-chart"
              exportTitle="Momentum Oscillators"
            />
          </Panel>
        </div>
      </div>
    </div>
  );
};
