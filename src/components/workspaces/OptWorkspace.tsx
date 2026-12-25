import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, OptionsResponse, ThemeMode } from '../../lib/quant/types';
import {
  computeBreedenLitzenbergerRND,
  computeGEXAndSkew,
  timeToExpiryYears,
} from '../../lib/quant/options';
import { computeOptionsLevels } from '../../lib/quant/options-levels';
import { buildPresetLegs, type StrategyLeg } from '../../lib/quant/strategy-builder';
import { closeToCloseVol } from '../../lib/quant/volatility';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { DataBadge } from '../terminal/DataBadge';
import { EarningsCalibrationStrip } from '../terminal/EarningsCalibrationStrip';
import { GexHeatmapPanel } from '../options/GexHeatmapPanel';
import { GexProfilePanel } from '../options/GexProfilePanel';
import { OptionsChainPanel } from '../options/OptionsChainPanel';
import { StrategyBuilderPanel } from '../options/StrategyBuilderPanel';
import { createStrikeSyncBus, findNearestStrikeIndex } from '../options/strikeLink';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { fmtCompact, fmtNum, fmtPct, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface OptWorkspaceProps {
  options: OptionsResponse | null;
  optionsLoading: boolean;
  history: HistoryResponse;
  theme: ThemeMode;
  onExpirationChange: (exp: string) => void;
  onJumpSymbol: (sym: string) => void;
}

const OPTIONABLE_PICKS = ['SPY', 'QQQ', 'AAPL', 'NVDA'];

export const OptWorkspace: React.FC<OptWorkspaceProps> = ({
  options,
  optionsLoading,
  history,
  theme,
  onExpirationChange,
  onJumpSymbol,
}) => {
  const [selectedExtraExps, setSelectedExtraExps] = useState<string[]>([]);
  const [showCallsSmile, setShowCallsSmile] = useState(true);
  const [showPutsSmile, setShowPutsSmile] = useState(true);
  const [strategyLegs, setStrategyLegs] = useState<StrategyLeg[]>([]);
  const [linkedStrike, setLinkedStrike] = useState<number | null>(null);
  const initializedSymbolRef = useRef<string | null>(null);
  const smileChartRef = useRef<ECharts | null>(null);
  const rndChartRef = useRef<ECharts | null>(null);
  const smileStrikesRef = useRef<number[]>([]);
  const rndStrikesRef = useRef<number[]>([]);
  const strikeSyncBus = useMemo(() => createStrikeSyncBus(), []);
  const quantContext = useQuantStore((s) => s.quantContext);

  const handleSelectStrike = useCallback((strike: number) => {
    setLinkedStrike((prev) => (prev !== null && Math.abs(prev - strike) < 1e-6 ? null : strike));
  }, []);

  useEffect(() => {
    if (linkedStrike === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLinkedStrike(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [linkedStrike]);

  // Subscribe Smile & RND charts to cross-chart strike crosshair bus (zero React re-renders)
  useEffect(() => {
    return strikeSyncBus.subscribe((evt) => {
      if (evt.sourceId !== 'opt-smile') {
        const sInst = smileChartRef.current;
        if (sInst && !sInst.isDisposed()) {
          if (evt.strike === null) {
            sInst.dispatchAction({ type: 'hideTip' });
          } else {
            const idx = findNearestStrikeIndex(smileStrikesRef.current, evt.strike);
            if (idx >= 0) {
              sInst.dispatchAction({ type: 'updateAxisPointer', xAxisIndex: 0, value: idx });
            }
          }
        }
      }
      if (evt.sourceId !== 'opt-rnd') {
        const rInst = rndChartRef.current;
        if (rInst && !rInst.isDisposed()) {
          if (evt.strike === null) {
            rInst.dispatchAction({ type: 'hideTip' });
          } else {
            const idx = findNearestStrikeIndex(rndStrikesRef.current, evt.strike);
            if (idx >= 0) {
              rInst.dispatchAction({ type: 'updateAxisPointer', xAxisIndex: 0, value: idx });
            }
          }
        }
      }
    });
  }, [strikeSyncBus]);

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);

  useEffect(() => {
    if (!options || !options.hasOptions) {
      initializedSymbolRef.current = null;
      setStrategyLegs([]);
      setLinkedStrike(null);
      return;
    }
    if (initializedSymbolRef.current === options.symbol) return;
    initializedSymbolRef.current = options.symbol;
    setLinkedStrike(null);
    setStrategyLegs(
      buildPresetLegs(
        'iron_condor',
        options.spot,
        options.selectedExpiration,
        options.calls,
        options.puts,
        options.riskFreeRate,
        options.dividendYield,
      ),
    );
  }, [options]);

  const handleAddStrategyLeg = useCallback(
    (
      type: 'call' | 'put',
      side: 'buy' | 'sell',
      strike: number,
      expiration: string,
      premium: number,
      iv: number,
    ) => {
      setStrategyLegs((prev) => {
        if (prev.length >= 8) return prev;
        return [
          ...prev,
          {
            id: `chain-${type}-${side}-${strike}-${expiration}-${Date.now()}-${prev.length}`,
            type,
            side,
            qty: 1,
            strike,
            expiration,
            premium: Number(Math.max(0.01, premium).toFixed(2)),
            iv: iv > 0.02 ? iv : 0.25,
          },
        ];
      });
    },
    [],
  );

  const rv21 = useMemo(() => {
    const closes = history.bars.map((b) => b.splitAdjClose);
    return closeToCloseVol(closes, 21).filter((v): v is number => v !== null).at(-1) ?? 0.2;
  }, [history.bars]);

  const availableChainExps = useMemo(() => {
    if (!options?.chainsByExpiration) return [];
    return Object.keys(options.chainsByExpiration).sort();
  }, [options]);

  const analysis = useMemo(() => {
    if (!options || !options.hasOptions) return null;
    const spot = options.spot;
    const exp = options.selectedExpiration;
    const T = timeToExpiryYears(exp);
    const r = options.riskFreeRate;
    const q = options.dividendYield;

    const gex = computeGEXAndSkew(options.calls, options.puts, spot, T, r, q);
    const rnd = computeBreedenLitzenbergerRND(options.calls, options.puts, spot, T, r, q);
    const levels = computeOptionsLevels(options.calls, options.puts, spot, T, r, q);

    // Term structure across all fetched expirations
    const term = availableChainExps.map((e) => {
      const ch = options.chainsByExpiration?.[e];
      if (!ch) return { exp: e, atmIV: 0, days: 0 };
      const tExp = timeToExpiryYears(e);
      const sub = computeGEXAndSkew(ch.calls, ch.puts, spot, tExp, r, q);
      return {
        exp: e,
        days: Math.max(1, Math.round(tExp * 365)),
        atmIV: sub.atmIV,
      };
    }).filter((t) => t.atmIV > 0);

    return { spot, exp, T, r, q, gex, rnd, levels, term };
  }, [options, availableChainExps]);

  const toggleExtraExp = (exp: string) => {
    setSelectedExtraExps((prev) => {
      if (prev.includes(exp)) return prev.filter((e) => e !== exp);
      if (prev.length >= 2) return [prev[1], exp];
      return [...prev, exp];
    });
  };

  const vrp = analysis ? analysis.gex.atmIV - rv21 : 0;
  const activeExps = useMemo(() => {
    if (!analysis) return [];
    return [analysis.exp, ...selectedExtraExps.filter((e) => e !== analysis.exp && availableChainExps.includes(e))];
  }, [analysis, selectedExtraExps, availableChainExps]);
  const expColors = [t.accentPrimary, t.series[3], t.neg];

  // Smile across up to 3 expirations
  const smileOption = useMemo<EChartsCoreOption>(() => {
    if (!options || !analysis) return {};
    const allStrikes = new Set<number>();
    for (const e of activeExps) {
      const ch = options.chainsByExpiration?.[e];
      if (!ch) continue;
      for (const c of ch.calls) if (c.strike >= analysis.spot * 0.7 && c.strike <= analysis.spot * 1.3 && c.impliedVolatility > 0.02) allStrikes.add(c.strike);
      for (const pt of ch.puts) if (pt.strike >= analysis.spot * 0.7 && pt.strike <= analysis.spot * 1.3 && pt.impliedVolatility > 0.02) allStrikes.add(pt.strike);
    }
    const strikeList = Array.from(allStrikes).sort((a, b) => a - b);
    smileStrikesRef.current = strikeList;
    const smileLinkedIdx = findNearestStrikeIndex(strikeList, linkedStrike);
    const linkedMarkLine =
      smileLinkedIdx >= 0
        ? {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: t.accentPrimary, width: 1.4, type: 'dashed' },
            label: {
              show: true,
              position: 'insideEndTop',
              align: 'right',
              distance: 4,
              color: t.accentPrimary,
              fontFamily: TERMINAL_MONO_STACK,
              fontSize: 9,
              backgroundColor: t.bgElevated,
              padding: [1, 3],
              borderRadius: 2,
              formatter: () => `K $${fmtNum(strikeList[smileLinkedIdx], strikeList[smileLinkedIdx] % 1 === 0 ? 0 : 1)}`,
            },
            data: [{ xAxis: smileLinkedIdx }],
          }
        : undefined;

    const series: Record<string, unknown>[] = [];
    activeExps.forEach((e, idx) => {
      const ch = options.chainsByExpiration?.[e];
      if (!ch) return;
      const col = expColors[idx % expColors.length];
      if (showCallsSmile) {
        const cMap = new Map(ch.calls.map((c) => [c.strike, c.impliedVolatility > 0.02 && c.impliedVolatility < 2.5 ? c.impliedVolatility : null]));
        series.push({
          name: `${e} Call`,
          type: 'line',
          data: strikeList.map((k) => cMap.get(k) ?? null),
          connectNulls: true,
          showSymbol: idx === 0,
          symbolSize: 3,
          lineStyle: { color: col, width: idx === 0 ? 1.8 : 1.2 },
          ...(series.length === 0 && linkedMarkLine ? { markLine: linkedMarkLine } : {}),
        });
      }
      if (showPutsSmile) {
        const pMap = new Map(ch.puts.map((pt) => [pt.strike, pt.impliedVolatility > 0.02 && pt.impliedVolatility < 2.5 ? pt.impliedVolatility : null]));
        series.push({
          name: `${e} Put`,
          type: 'line',
          data: strikeList.map((k) => pMap.get(k) ?? null),
          connectNulls: true,
          showSymbol: false,
          lineStyle: { color: col, width: 1.2, type: 'dashed' },
          ...(series.length === 0 && linkedMarkLine ? { markLine: linkedMarkLine } : {}),
        });
      }
    });

    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 10, right: 50, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
      },
      grid: { left: 12, right: 50, top: 28, bottom: 24 },
      xAxis: {
        type: 'category',
        data: strikeList.map((k) => `${((k / analysis.spot) * 100).toFixed(0)}% ($${fmtNum(k, 0)})`),
        ...xDefaults,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series,
    };
  }, [activeExps, options, analysis, showCallsSmile, showPutsSmile, t, xDefaults, yRight, theme, linkedStrike]);

  const termOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    return {
      animation: false,
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
      },
      grid: { left: 12, right: 50, top: 20, bottom: 24 },
      xAxis: { type: 'category', data: analysis.term.map((pt) => `${pt.days}d`), ...xDefaults },
      yAxis: {
        type: 'value',
        scale: true,
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series: [
        {
          name: 'ATM IV',
          type: 'line',
          data: analysis.term.map((pt) => pt.atmIV),
          symbolSize: 5,
          lineStyle: { color: t.series[3], width: 1.65 },
          itemStyle: { color: t.series[3] },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { position: 'insideEndTop', color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: () => `RV21 ${fmtPct(rv21, 1)}` },
            lineStyle: { color: t.accentPrimary, type: 'dashed', width: 1.2 },
            data: [{ yAxis: rv21 }],
          },
        },
      ],
    };
  }, [analysis, rv21, t, xDefaults, yRight, theme]);

  const rndOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    const mean = analysis.rnd.impliedMean;
    const std = Math.max(analysis.rnd.impliedStd, analysis.spot * 0.015);
    const minK = mean - 3.8 * std;
    const maxK = mean + 3.8 * std;
    const strikes: number[] = [];
    const density: number[] = [];
    const benchmark: number[] = [];
    for (let i = 0; i < analysis.rnd.strikes.length; i++) {
      const k = analysis.rnd.strikes[i];
      if (k >= minK && k <= maxK) {
        strikes.push(k);
        density.push(Number(analysis.rnd.density[i].toFixed(5)));
        benchmark.push(Number(analysis.rnd.lognormalBenchmark[i].toFixed(5)));
      }
    }
    const useFiltered = strikes.length >= 10;
    const xStrikes = useFiltered ? strikes : analysis.rnd.strikes;
    const yPdf = useFiltered ? density : analysis.rnd.density.map((d) => Number(d.toFixed(5)));
    const yBench = useFiltered ? benchmark : analysis.rnd.lognormalBenchmark.map((d) => Number(d.toFixed(5)));
    rndStrikesRef.current = xStrikes;
    const rndLinkedIdx = findNearestStrikeIndex(xStrikes, linkedStrike);
    return {
      animation: false,
      legend: { top: 2, left: 10, right: 56, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? v.toFixed(5) : '—')),
      },
      grid: { left: 12, right: 56, top: 34, bottom: 24 },
      xAxis: { type: 'category', data: xStrikes.map((k) => fmtNum(k, 1)), ...xDefaults },
      yAxis: { type: 'value', ...yRight, splitNumber: 3 },
      series: [
        {
          name: 'Risk-Neutral PDF',
          type: 'line',
          data: yPdf,
          showSymbol: false,
          lineStyle: { color: t.series[3], width: 1.65 },
          areaStyle: { color: theme === 'dark' ? 'rgba(34, 184, 207, 0.16)' : 'rgba(14, 116, 144, 0.14)' },
          ...(rndLinkedIdx >= 0
            ? {
                markLine: {
                  silent: true,
                  symbol: 'none',
                  animation: false,
                  lineStyle: { color: t.accentPrimary, width: 1.4, type: 'dashed' },
                  label: {
                    show: true,
                    position: 'insideEndTop',
                    align: 'right',
                    distance: 4,
                    color: t.accentPrimary,
                    fontFamily: TERMINAL_MONO_STACK,
                    fontSize: 9,
                    backgroundColor: t.bgElevated,
                    padding: [1, 3],
                    borderRadius: 2,
                    formatter: () => `K $${fmtNum(xStrikes[rndLinkedIdx], xStrikes[rndLinkedIdx] % 1 === 0 ? 0 : 1)}`,
                  },
                  data: [{ xAxis: rndLinkedIdx }],
                },
              }
            : {}),
        },
        {
          name: 'Lognormal Benchmark',
          type: 'line',
          data: yBench,
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.3, type: 'dashed' },
        },
      ],
    };
  }, [analysis, t, xDefaults, yRight, theme, linkedStrike]);

  const handleSmileReady = useCallback((inst: ECharts) => {
    smileChartRef.current = inst;
    inst.off('updateAxisPointer');
    inst.on('updateAxisPointer', (evt: unknown) => {
      const idx = (evt as { axesInfo?: { value?: number }[] })?.axesInfo?.[0]?.value;
      if (typeof idx === 'number' && smileStrikesRef.current[idx] !== undefined) {
        strikeSyncBus.emitHover('opt-smile', smileStrikesRef.current[idx]);
      }
    });
    inst.off('click');
    inst.on('click', (params: unknown) => {
      const idx = (params as { dataIndex?: number })?.dataIndex;
      if (typeof idx === 'number' && smileStrikesRef.current[idx] !== undefined) {
        handleSelectStrike(smileStrikesRef.current[idx]);
      }
    });
    inst.off('globalout');
    inst.on('globalout', () => strikeSyncBus.emitLeave('opt-smile'));
  }, [strikeSyncBus, handleSelectStrike]);

  const handleRndReady = useCallback((inst: ECharts) => {
    rndChartRef.current = inst;
    inst.off('updateAxisPointer');
    inst.on('updateAxisPointer', (evt: unknown) => {
      const idx = (evt as { axesInfo?: { value?: number }[] })?.axesInfo?.[0]?.value;
      if (typeof idx === 'number' && rndStrikesRef.current[idx] !== undefined) {
        strikeSyncBus.emitHover('opt-rnd', rndStrikesRef.current[idx]);
      }
    });
    inst.off('click');
    inst.on('click', (params: unknown) => {
      const idx = (params as { dataIndex?: number })?.dataIndex;
      if (typeof idx === 'number' && rndStrikesRef.current[idx] !== undefined) {
        handleSelectStrike(rndStrikesRef.current[idx]);
      }
    });
    inst.off('globalout');
    inst.on('globalout', () => strikeSyncBus.emitLeave('opt-rnd'));
  }, [strikeSyncBus, handleSelectStrike]);

  const termSyncValues = useMemo(
    () => (analysis?.term ?? []).map((pt) => pt.exp),
    [analysis?.term],
  );

  if (optionsLoading) {
    return <TerminalSkeleton label={`Loading options surface for ${history.meta.symbol}`} />;
  }

  if (!options || !options.hasOptions || !analysis) {
    return (
      <div className="flex flex-col bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        <Panel title={`Options Chain — ${history.meta.symbol}`} subtitle="Derivatives Surface Unavailable">
          <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
            <div className="text-xs font-mono font-medium text-[var(--text-primary)]">
              No active listed options chain returned for <span className="num font-semibold text-[var(--accent-primary)]">{history.meta.symbol}</span>.
            </div>
            <p className="max-w-md text-[11px] text-[var(--text-muted)]">
              Select a liquid optionable equity or ETF to inspect Volatility Smile, 25-Delta Skew, Dealer Gamma Exposure (GEX), and Breeden-Litzenberger Risk-Neutral Density.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
              {OPTIONABLE_PICKS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onJumpSymbol(sym)}
                  className="num h-[26px] rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-3 font-mono text-[10px] font-semibold text-[var(--accent-primary)] transition-colors hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer"
                >
                  Jump to {sym}
                </button>
              ))}
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  const equations: EquationItem[] = [
    {
      label: 'Net Dealer Gamma Exposure',
      latex: '\\mathrm{GEX}_K = (\\mathrm{OI}^C_K - \\mathrm{OI}^P_K) \\cdot \\Gamma_K \\cdot 100 \\cdot S^2 \\cdot 0.01',
      value: `${fmtCompact(analysis.gex.totalNetGEX, '$')}M`,
      note: 'Estimated dollar gamma hedge flow per 1% underlying move.',
    },
    {
      label: 'Breeden-Litzenberger RND',
      latex: 'f(K) = e^{rT} \\frac{\\partial^2 C(K,T)}{\\partial K^2}',
      value: `μ=${fmtPrice(analysis.rnd.impliedMean, options.currency)} · σ=${fmtPrice(analysis.rnd.impliedStd, options.currency)}`,
      note: 'Smoothed over natural cubic spline + Gaussian kernel on OTM implied volatility.',
    },
    {
      label: 'Variance Risk Premium',
      latex: '\\mathrm{VRP} = \\sigma_{\\mathrm{ATM,IV}} - \\sigma_{\\mathrm{RV,21d}}',
      value: `${vrp >= 0 ? '+' : ''}${fmtPct(vrp, 2)}`,
    },
    {
      label: '25-Delta Skew',
      latex: '\\mathrm{Skew}_{25\\Delta} = \\mathrm{IV}_{25\\Delta,\\mathrm{Put}} - \\mathrm{IV}_{25\\Delta,\\mathrm{Call}}',
      value: analysis.gex.skew25Delta !== null ? fmtPct(analysis.gex.skew25Delta, 2, true) : '—',
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          {
            label: 'ATM IV / VRP',
            value: fmtPct(analysis.gex.atmIV, 2),
            tone: 'cyan',
            sub: `VRP ${vrp >= 0 ? '+' : ''}${fmtPct(vrp, 1)} · RV ${fmtPct(rv21, 1)}`,
          },
          {
            label: '25Δ Skew (P−C)',
            value: analysis.gex.skew25Delta !== null ? fmtPct(analysis.gex.skew25Delta, 2, true) : '—',
            tone: 'amber',
            sub: analysis.exp,
          },
          {
            label: 'Net Dealer GEX',
            value: `${fmtNum(analysis.gex.totalNetGEX, 1)}M`,
            tone: analysis.gex.totalNetGEX >= 0 ? 'positive' : 'negative',
            sub: 'per 1% move',
          },
          {
            label: 'Zero-Gamma Flip',
            value: analysis.gex.zeroGammaFlip ? fmtPrice(analysis.gex.zeroGammaFlip, options.currency) : '—',
            tone: 'amber',
            sub: `Spot ${fmtNum(analysis.spot, 1)}`,
          },
          {
            label: 'Max Pain',
            value: analysis.levels.maxPain ? fmtPrice(analysis.levels.maxPain, options.currency) : '—',
            tone: 'amber',
            sub: analysis.levels.maxPain
              ? `${analysis.levels.maxPain >= analysis.spot ? '+' : ''}${fmtPct((analysis.levels.maxPain - analysis.spot) / analysis.spot, 1)} vs spot`
              : 'OI pin',
          },
          {
            label: 'Expected Move (±1σ)',
            value: analysis.levels.expectedMove !== null ? `±${fmtPrice(analysis.levels.expectedMove, options.currency)}` : '—',
            tone: 'cyan',
            sub: analysis.levels.expectedMovePct !== null ? `±${fmtPct(analysis.levels.expectedMovePct, 1)} straddle` : analysis.exp,
          },
          {
            label: 'Call / Put Wall',
            value: `${analysis.gex.callWall ?? '—'} / ${analysis.gex.putWall ?? '—'}`,
            sub: `Strike levels`,
          },
          {
            label: 'Put/Call OI Ratio',
            value: fmtNum(analysis.gex.putCallOIRatio, 2),
            sub: options.provenance,
          },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-elevated)]">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-secondary)]">
              <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Primary Expiry</span>
              <select
                value={options.selectedExpiration}
                onChange={(e) => onExpirationChange(e.target.value)}
                aria-label="Primary option expiration date"
                className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-primary)]"
              >
                {options.expirationDates.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-[var(--text-muted)]">Compare</span>
            {availableChainExps.filter((e) => e !== options.selectedExpiration).slice(0, 4).map((e) => (
              <ToggleChip key={e} active={selectedExtraExps.includes(e)} onClick={() => toggleExtraExp(e)}>
                {e}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {linkedStrike !== null && (
              <button
                type="button"
                data-testid="opt-linked-strike-chip"
                onClick={() => setLinkedStrike(null)}
                title="Clear linked strike across OPT charts (Esc)"
                className="inline-flex h-[22px] items-center gap-1.5 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] transition-colors cursor-pointer"
              >
                <span>◆ K ${fmtNum(linkedStrike, linkedStrike % 1 === 0 ? 0 : 1)}</span>
                <span aria-hidden="true">×</span>
              </button>
            )}
            <DataBadge status={options.provenance} detail={`r=${fmtPct(options.riskFreeRate, 2)}`} />
          </div>
        </div>

        <GexHeatmapPanel
          options={options}
          theme={theme}
          onExpirationChange={onExpirationChange}
          linkedStrike={linkedStrike}
          onSelectStrike={handleSelectStrike}
          strikeSyncBus={strikeSyncBus}
        />

        <GexProfilePanel
          options={options}
          theme={theme}
          linkedStrike={linkedStrike}
          onSelectStrike={handleSelectStrike}
          strikeSyncBus={strikeSyncBus}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Volatility Smile & Moneyness"
            subtitle="Call (solid) vs. Put (dashed) IV across strikes"
            className="lg:col-span-8"
            noPad
            actions={
              <>
                <ToggleChip active={showCallsSmile} onClick={() => setShowCallsSmile((v) => !v)}>Calls</ToggleChip>
                <ToggleChip active={showPutsSmile} onClick={() => setShowPutsSmile((v) => !v)}>Puts</ToggleChip>
              </>
            }
          >
            <SyncedChart option={smileOption} height={340} onChartReady={handleSmileReady} testId="opt-smile-chart" />
          </Panel>
          <Panel
            title="ATM IV Term Structure"
            subtitle="Dashed amber line = 21d Realized Volatility"
            className="lg:col-span-4"
            noPad
          >
            <SyncedChart
              option={termOption}
              height={340}
              syncGroup="master-sync"
              syncTimeValues={termSyncValues}
              syncMaxGapMs={45 * 86_400_000}
              testId="opt-term-chart"
            />
          </Panel>
        </div>

        <Panel
          title="Breeden-Litzenberger Risk-Neutral Density"
          subtitle={`1σ: [${fmtNum(analysis.rnd.band1Sigma[0], 1)}, ${fmtNum(analysis.rnd.band1Sigma[1], 1)}] · 2σ: [${fmtNum(analysis.rnd.band2Sigma[0], 1)}, ${fmtNum(analysis.rnd.band2Sigma[1], 1)}]`}
          noPad
        >
          <SyncedChart option={rndOption} height={290} onChartReady={handleRndReady} testId="opt-rnd-chart" />
        </Panel>

        <OptionsChainPanel
          options={options}
          maxPain={analysis.levels.maxPain}
          linkedStrike={linkedStrike}
          onSelectStrike={handleSelectStrike}
          onExpirationChange={onExpirationChange}
          onAddLeg={handleAddStrategyLeg}
        />

        <StrategyBuilderPanel
          options={options}
          theme={theme}
          legs={strategyLegs}
          onLegsChange={setStrategyLegs}
        />

        <EquationDrawer equations={equations} />

        {quantContext && (
          <EarningsCalibrationStrip
            calibration={quantContext.earningsCalibration}
            symbol={history.meta.symbol}
          />
        )}
      </div>
    </div>
  );
};
