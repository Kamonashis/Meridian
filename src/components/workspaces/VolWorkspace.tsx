import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, Interval, PriceMode, ThemeMode } from '../../lib/quant/types';
import { computeLogReturns } from '../../lib/quant/stats';
import {
  classifyVolatilityRegimes,
  closeToCloseVol,
  computeDrawdowns,
  computeEWMA,
  fitGarch11,
  fitHarRV,
  garmanKlassVol,
  parkinsonVol,
  yangZhangVol,
} from '../../lib/quant/volatility';
import {
  ALL_CANDLE_INTERVALS,
  INTERVAL_DEFAULT_RANGE,
  REGIME_COUNT_OPTIONS,
  formatRegimeLabel,
  getRegimeColor,
  getRegimeTint,
  intervalBarUnit,
  periodsPerYearForInterval,
  type CandleDurationRegimeSummary,
} from '../../lib/quant/regimes';
import {
  buildInitialMultiDurationSummaries,
  computeRegimeSummaryForHistory,
} from '../../lib/quant/multiDurationRegimes';
import { LineStyle, type Time } from 'lightweight-charts';
import { SyncedChart } from '../charts/SyncedChart';
import { LightweightChart, type LightweightSeriesDef } from '../charts/LightweightChart';
import { buildRegimeBands, parseBarTime, timeToKey, toLinePoints } from '../charts/lightweightAdapter';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtNum, fmtPct, getChartPalette } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { computeMarkovTransitions } from '../../stores/quant-store';

interface VolWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const VolWorkspace: React.FC<VolWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [windowDays, setWindowDays] = useState(21);
  const [optEwma, setOptEwma] = useState(false);
  const [showC2C, setShowC2C] = useState(true);
  const [showPark, setShowPark] = useState(false);
  const [showGK, setShowGK] = useState(false);
  const [showYZ, setShowYZ] = useState(true);
  const [showEWMA, setShowEWMA] = useState(true);
  const [showGARCH, setShowGARCH] = useState(true);
  const [showHAR, setShowHAR] = useState(false);
  const [shadeRegimes, setShadeRegimes] = useState(true);

  const regimeCount = useQuantStore((s) => s.regimeCount);
  const setRegimeCount = useQuantStore((s) => s.setRegimeCount);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const setInterval = useQuantStore((s) => s.setInterval);
  const setRange = useQuantStore((s) => s.setRange);

  const symbol = history.meta.symbol;
  const activeInterval = history.meta.interval;
  const periodsPerYear = periodsPerYearForInterval(activeInterval);
  const unit = intervalBarUnit(activeInterval);

  const p = getChartPalette(theme);
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const bars = history.bars;

  // Cache fetched OHLCV histories per symbol::interval so switching K states recomputes instantaneously
  const multiHistCacheRef = useRef<Map<string, HistoryResponse>>(new Map());
  const [multiHistMap, setMultiHistMap] = useState<Partial<Record<Interval, HistoryResponse>>>({});
  const [multiErrors, setMultiErrors] = useState<Partial<Record<Interval, string>>>({});
  const [multiLoading, setMultiLoading] = useState(false);

  // Seed cache with active history immediately
  useEffect(() => {
    const key = `${symbol}::${activeInterval}`;
    multiHistCacheRef.current.set(key, history);
  }, [symbol, activeInterval, history]);

  // Fetch every unique candle duration for the active symbol
  useEffect(() => {
    let cancelled = false;
    const initial: Partial<Record<Interval, HistoryResponse>> = {};
    const toFetch: Interval[] = [];

    for (const iv of ALL_CANDLE_INTERVALS) {
      if (iv === activeInterval) {
        initial[iv] = history;
        multiHistCacheRef.current.set(`${symbol}::${iv}`, history);
        continue;
      }
      const cached = multiHistCacheRef.current.get(`${symbol}::${iv}`);
      if (cached) {
        initial[iv] = cached;
      } else {
        toFetch.push(iv);
      }
    }

    setMultiHistMap(initial);
    setMultiErrors({});

    if (toFetch.length === 0) {
      setMultiLoading(false);
      return;
    }

    setMultiLoading(true);
    Promise.all(
      toFetch.map(async (iv) => {
        const rng = INTERVAL_DEFAULT_RANGE[iv];
        try {
          const res = await fetch(
            `/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(rng)}&interval=${encodeURIComponent(iv)}`,
          );
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const payload = (await res.json()) as HistoryResponse;
          if (!cancelled) {
            multiHistCacheRef.current.set(`${symbol}::${iv}`, payload);
            setMultiHistMap((prev) => ({ ...prev, [iv]: payload }));
          }
        } catch (err) {
          if (!cancelled) {
            setMultiErrors((prev) => ({
              ...prev,
              [iv]: err instanceof Error ? err.message : 'Fetch failed',
            }));
          }
        }
      }),
    ).finally(() => {
      if (!cancelled) setMultiLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [symbol, activeInterval, history]);

  const multiDurationSummaries = useMemo<CandleDurationRegimeSummary[]>(() => {
    const base = buildInitialMultiDurationSummaries(regimeCount);
    return ALL_CANDLE_INTERVALS.map((iv, idx) => {
      const h = iv === activeInterval ? history : multiHistMap[iv];
      if (h) {
        return computeRegimeSummaryForHistory(iv, h, regimeCount, priceMode);
      }
      const err = multiErrors[iv];
      if (err) {
        return { ...base[idx], status: 'error', error: err };
      }
      return base[idx];
    });
  }, [multiHistMap, multiErrors, activeInterval, history, regimeCount, priceMode]);

  const model = useMemo(() => {
    const dates = bars.map((b) => b.time);
    const closes = bars.map((b) =>
      priceMode === 'nominal' ? b.close : priceMode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
    );
    const rets = computeLogReturns(closes);
    const padNull = (arr: (number | null)[]) => [null, ...arr];

    const c2c = closeToCloseVol(closes, windowDays, periodsPerYear);
    const pk = parkinsonVol(bars, windowDays, periodsPerYear);
    const gk = garmanKlassVol(bars, windowDays, periodsPerYear);
    const yz = yangZhangVol(bars, windowDays, periodsPerYear);
    const ewma = computeEWMA(rets, 0.94, optEwma, periodsPerYear);
    const garch = fitGarch11(rets, periodsPerYear);
    const har = fitHarRV(bars, periodsPerYear);

    const volInput = yz.some((v) => v !== null) ? yz : c2c;
    const regime = classifyVolatilityRegimes(volInput, regimeCount);
    const drawdowns = computeDrawdowns(bars, closes, 5);

    // Build contiguous regime markArea segments using unique colors per state
    const markAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
    if (shadeRegimes && dates.length > 0) {
      let startIdx = 0;
      let curState = regime.regimes[0];
      for (let i = 1; i <= dates.length; i++) {
        const s = i < dates.length ? regime.regimes[i] : null;
        if (s !== curState) {
          const shouldShade = regimeFilter === 'ALL' ? true : curState === regimeFilter;
          if (shouldShade && curState !== null) {
            const color = getRegimeTint(curState, regimeCount, theme, regimeFilter !== 'ALL');
            markAreas.push([
              { xAxis: dates[startIdx], itemStyle: { color } },
              { xAxis: dates[i - 1] },
            ]);
          }
          startIdx = i;
          curState = s;
        }
      }
    }

    const markov = computeMarkovTransitions(regime.regimes, regimeCount);

    return {
      dates,
      closes,
      c2c,
      pk,
      gk,
      yz,
      ewmaSeries: padNull(ewma.series),
      ewmaLambda: ewma.lambda,
      garchSeries: padNull(garch.series),
      garch,
      har,
      regime,
      markov,
      drawdowns,
      markAreas,
    };
  }, [bars, priceMode, windowDays, optEwma, shadeRegimes, regimeFilter, regimeCount, periodsPerYear, theme]);

  const lwTimes = useMemo<Time[]>(() => {
    const out: Time[] = [];
    for (let i = 0; i < model.dates.length; i++) {
      const parsed = parseBarTime(model.dates[i]);
      out.push(parsed ?? (`${model.dates[i].slice(0, 10)}` as Time));
    }
    return out;
  }, [model.dates]);

  const regimeByTime = useMemo(() => {
    const map = new Map<string, number | null>();
    for (let i = 0; i < lwTimes.length; i++) {
      map.set(timeToKey(lwTimes[i]), model.regime.regimes[i] ?? null);
    }
    return map;
  }, [lwTimes, model.regime.regimes]);

  const volRegimeBands = useMemo(() => {
    if (!shadeRegimes) return [];
    return buildRegimeBands(lwTimes, model.regime.regimes, (st) => {
      if (regimeFilter !== 'ALL' && st !== regimeFilter) return null;
      return getRegimeTint(st, regimeCount, theme, regimeFilter !== 'ALL');
    });
  }, [shadeRegimes, lwTimes, model.regime.regimes, regimeFilter, regimeCount, theme]);

  const priceRegimeSeries = useMemo<LightweightSeriesDef[]>(() => [
    {
      id: 'price',
      label: history.meta.symbol,
      kind: 'line',
      data: toLinePoints(lwTimes, model.closes),
      color: t.accentPrimary,
      lineWidth: 2,
      valueFormatter: (v) => fmtNum(v, 2),
    },
  ], [history.meta.symbol, lwTimes, model.closes, t.accentPrimary]);

  const volRegimeSubtext = useMemo(() => (time: Time) => {
    const st = regimeByTime.get(timeToKey(time));
    return st !== null && st !== undefined ? `Regime ${formatRegimeLabel(st)}` : null;
  }, [regimeByTime]);

  const volModelsSeries = useMemo<LightweightSeriesDef[]>(() => {
    const pctFmt = (v: number) => fmtPct(v, 2);
    const pFmt = { type: 'custom' as const, formatter: (v: number) => `${(v * 100).toFixed(0)}%`, minMove: 0.001 };
    const out: LightweightSeriesDef[] = [];
    if (showC2C) out.push({ id: 'c2c', label: `C2C(${windowDays})`, kind: 'line', data: toLinePoints(lwTimes, model.c2c), color: t.textMuted, lineWidth: 1, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showPark) out.push({ id: 'park', label: `Park(${windowDays})`, kind: 'line', data: toLinePoints(lwTimes, model.pk), color: '#eab308', lineWidth: 1, lineStyle: LineStyle.Dotted, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showGK) out.push({ id: 'gk', label: 'GK', kind: 'line', data: toLinePoints(lwTimes, model.gk), color: t.series[4], lineWidth: 1, lineStyle: LineStyle.Dashed, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showYZ) out.push({ id: 'yz', label: `YZ(${windowDays})`, kind: 'line', data: toLinePoints(lwTimes, model.yz), color: t.series[3], lineWidth: 2, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showEWMA) out.push({ id: 'ewma', label: `EWMA`, kind: 'line', data: toLinePoints(lwTimes, model.ewmaSeries), color: t.pos, lineWidth: 1, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showGARCH) out.push({ id: 'garch', label: 'GARCH(1,1)', kind: 'line', data: toLinePoints(lwTimes, model.garchSeries), color: t.neg, lineWidth: 2, priceFormat: pFmt, valueFormatter: pctFmt });
    if (showHAR) out.push({ id: 'har', label: 'HAR-RV', kind: 'line', data: toLinePoints(lwTimes, model.har.fittedVol), color: t.accentPrimary, lineWidth: 1, lineStyle: LineStyle.Dashed, priceFormat: pFmt, valueFormatter: pctFmt });
    return out;
  }, [lwTimes, model, windowDays, showC2C, showPark, showGK, showYZ, showEWMA, showGARCH, showHAR, t]);

  const ddSeries = useMemo<LightweightSeriesDef[]>(() => [
    {
      id: 'dd',
      label: 'Drawdown',
      kind: 'area',
      data: toLinePoints(lwTimes, model.drawdowns.series),
      lineColor: t.neg,
      topColor: theme === 'dark' ? 'rgba(240, 68, 82, 0.04)' : 'rgba(201, 42, 62, 0.04)',
      bottomColor: theme === 'dark' ? 'rgba(240, 68, 82, 0.26)' : 'rgba(201, 42, 62, 0.20)',
      lineWidth: 2,
      priceFormat: { type: 'custom', formatter: (v: number) => `${(v * 100).toFixed(0)}%`, minMove: 0.001 },
      valueFormatter: (v) => fmtPct(v, 2),
      priceLines: [{ price: 0, color: t.borderStrong, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false }],
    },
  ], [lwTimes, model.drawdowns.series, t, theme]);

  // Square stacked bar chart comparing regime occupancy across every unique candle duration
  const multiDurationOption = useMemo<EChartsCoreOption>(() => {
    const categories = ALL_CANDLE_INTERVALS.map((iv) => iv);
    const series = Array.from({ length: regimeCount }, (_, k) => ({
      name: formatRegimeLabel(k),
      type: 'bar',
      stack: 'occupancy',
      barMaxWidth: 38,
      itemStyle: { color: getRegimeColor(k, regimeCount, theme) },
      data: multiDurationSummaries.map((s) =>
        s.status === 'ok' ? Number(((s.occupancy[k] ?? 0) * 100).toFixed(1)) : 0,
      ),
    }));

    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 4,
        left: 10,
        right: 10,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        itemWidth: 9,
        itemHeight: 9,
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (val) => (typeof val === 'number' ? `${val.toFixed(1)}%` : '—')),
      },
      grid: { left: 42, right: 16, top: 34, bottom: 28 },
      xAxis: {
        type: 'category',
        data: categories,
        ...xDefaults,
        axisLabel: { ...xDefaults.axisLabel, color: t.textSecondary, fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        axisLabel: { color: t.textMuted, fontSize: 10, fontFamily: TERMINAL_MONO_STACK, formatter: '{value}%' },
        splitLine: { lineStyle: { color: t.splitLine, type: 'dashed' } },
      },
      series,
    };
  }, [multiDurationSummaries, regimeCount, theme, t, xDefaults]);

  const lastGarch = model.garchSeries.filter((v): v is number => v !== null).at(-1) ?? 0;
  const lastYZ = model.yz.filter((v): v is number => v !== null).at(-1) ?? 0;
  const currentRegime = model.regime.regimes.filter((v): v is number => v !== null).at(-1) ?? null;
  const currentRegimeColor = currentRegime !== null ? getRegimeColor(currentRegime, regimeCount, theme) : undefined;
  const stateIndices = useMemo(() => Array.from({ length: regimeCount }, (_, i) => i), [regimeCount]);

  const equations: EquationItem[] = [
    {
      label: 'GARCH(1,1) QMLE',
      latex: '\\sigma_t^2 = \\omega + \\alpha \\varepsilon_{t-1}^2 + \\beta \\sigma_{t-1}^2',
      value: `α=${model.garch.alpha.toFixed(3)}, β=${model.garch.beta.toFixed(3)}`,
      note: `ω=${model.garch.omega.toExponential(2)} · Persistence=${model.garch.persistence.toFixed(4)} · Half-life=${model.garch.halfLifeDays.toFixed(1)}${unit}`,
    },
    {
      label: 'Unconditional Long-Run Vol',
      latex: `\\sigma_{\\mathrm{LR}} = \\sqrt{\\frac{${Math.round(periodsPerYear)}\\,\\omega}{1 - \\alpha - \\beta}}`,
      value: fmtPct(model.garch.unconditionalVol, 2),
      note: `Annualized for ${activeInterval} candles (${Math.round(periodsPerYear).toLocaleString()} bars/yr).`,
    },
    {
      label: 'Yang-Zhang Estimator',
      latex: '\\sigma_{\\mathrm{YZ}}^2 = \\sigma_o^2 + k\\sigma_c^2 + (1-k)\\sigma_{\\mathrm{RS}}^2',
      value: fmtPct(lastYZ, 2),
      note: 'Drift-independent minimum-variance OHLC volatility.',
    },
    {
      label: 'RiskMetrics EWMA',
      latex: '\\sigma_t^2 = \\lambda \\sigma_{t-1}^2 + (1-\\lambda)r_{t-1}^2',
      value: `λ = ${model.ewmaLambda.toFixed(3)}`,
    },
    {
      label: 'HAR-RV (Corsi, 2009)',
      latex: 'RV_{t+1} = b_0 + b_D RV_t^{(d)} + b_W RV_t^{(w)} + b_M RV_t^{(m)}',
      value: `R²=${fmtNum(model.har.rSquared, 3)} · +1=${fmtPct(model.har.forecastNextDay, 1)}`,
      note: `b_D=${fmtNum(model.har.betaD, 2)}, b_W=${fmtNum(model.har.betaW, 2)}, b_M=${fmtNum(model.har.betaM, 2)}`,
    },
    {
      label: `${regimeCount}-State GMM Regimes (Log-Vol)`,
      latex: `p(\\ln\\sigma_t) = \\sum_{k=0}^{${regimeCount - 1}} w_k\\,\\mathcal{N}(\\ln\\sigma_t \\mid \\mu_k, s_k^2)`,
      value: model.regime.means.map((m) => fmtPct(m, 0)).join(' / '),
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'GARCH(1,1) Spot', value: fmtPct(lastGarch, 2), tone: 'negative' },
          { label: 'Long-Run Vol', value: fmtPct(model.garch.unconditionalVol, 2), tone: 'amber' },
          { label: 'Persistence α+β', value: fmtNum(model.garch.persistence, 4), sub: `HL ${fmtNum(model.garch.halfLifeDays, 1)}${unit}` },
          { label: `Yang-Zhang (${windowDays})`, value: fmtPct(lastYZ, 2), tone: 'cyan' },
          { label: `HAR-RV (${activeInterval})`, value: fmtPct(model.har.forecastNextDay, 2), sub: `R² = ${fmtNum(model.har.rSquared, 2)}` },
          {
            label: `Current Regime (${regimeCount})`,
            value: currentRegime !== null ? formatRegimeLabel(currentRegime) : '—',
            sub: `${activeInterval} · ${Math.round(periodsPerYear).toLocaleString()}/yr`,
          },
          { label: 'Max Drawdown', value: fmtPct(model.drawdowns.maxDrawdown, 2), tone: 'negative' },
          { label: 'Current DD', value: fmtPct(model.drawdowns.currentDrawdown, 2), tone: model.drawdowns.currentDrawdown < -0.1 ? 'negative' : 'default' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        {/* Hero Price & Regimes strip above paired volatility models & drawdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title={`Price & ${regimeCount}-State Regimes (${activeInterval})`}
            className="lg:col-span-12"
            subtitle={
              <span className="inline-flex flex-wrap items-center gap-2">
                {stateIndices.map((k) => (
                  <span key={k} className="inline-flex items-center gap-1 font-mono text-[10px]">
                    <span
                      className="inline-block h-2 w-2 rounded-[1px]"
                      style={{ backgroundColor: getRegimeColor(k, regimeCount, theme) }}
                    />
                    <span style={{ color: getRegimeColor(k, regimeCount, theme) }}>{formatRegimeLabel(k)}</span>
                  </span>
                ))}
              </span>
            }
            noPad
            actions={
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Regime count in volatility workspace"
                  value={regimeCount}
                  onChange={(e) => setRegimeCount(Number(e.target.value))}
                  className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 font-mono text-[10px] font-semibold text-[var(--text-primary)] tabular-nums cursor-pointer"
                >
                  {REGIME_COUNT_OPTIONS.map((k) => (
                    <option key={k} value={k}>K={k}</option>
                  ))}
                </select>
                <ToggleChip active={shadeRegimes} onClick={() => setShadeRegimes((v) => !v)}>
                  Shading
                </ToggleChip>
              </div>
            }
          >
            <LightweightChart
              series={priceRegimeSeries}
              regimeBands={volRegimeBands}
              crosshairSubtext={volRegimeSubtext}
              height={340}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${activeInterval}|${history.meta.range}|${priceMode}|vol-reg`}
              testId="vol-regime-chart"
              exportTitle="Price & Volatility Regimes"
            />
          </Panel>

          <Panel
            title="Multi-Model Annualized Volatility"
            subtitle={`Scaled to ${activeInterval} (${Math.round(periodsPerYear).toLocaleString()} bars/yr)`}
            className="lg:col-span-7"
            noPad
            actions={
              <>
                <SegmentedControl<number>
                  size="xs"
                  value={windowDays}
                  onChange={setWindowDays}
                  ariaLabel="Rolling volatility window"
                  options={[
                    { value: 10, label: '10' },
                    { value: 21, label: '21' },
                    { value: 63, label: '63' },
                  ]}
                />
                <ToggleChip active={showC2C} onClick={() => setShowC2C((v) => !v)} colorDot={p.slate}>C2C</ToggleChip>
                <ToggleChip active={showPark} onClick={() => setShowPark((v) => !v)} colorDot="#eab308">Park</ToggleChip>
                <ToggleChip active={showGK} onClick={() => setShowGK((v) => !v)} colorDot={p.violet}>GK</ToggleChip>
                <ToggleChip active={showYZ} onClick={() => setShowYZ((v) => !v)} colorDot={p.cyan}>YZ</ToggleChip>
                <ToggleChip active={showEWMA} onClick={() => setShowEWMA((v) => !v)} colorDot={p.emerald}>EWMA</ToggleChip>
                <ToggleChip active={optEwma} onClick={() => setOptEwma((v) => !v)}>MLE λ</ToggleChip>
                <ToggleChip active={showGARCH} onClick={() => setShowGARCH((v) => !v)} colorDot={p.rose}>GARCH</ToggleChip>
                <ToggleChip active={showHAR} onClick={() => setShowHAR((v) => !v)} colorDot={p.amber}>HAR</ToggleChip>
              </>
            }
          >
            <LightweightChart
              series={volModelsSeries}
              height={280}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${activeInterval}|${history.meta.range}|vol-mod`}
              testId="vol-models-chart"
              exportTitle="Multi-Model Annualized Volatility"
            />
          </Panel>

          <Panel
            title="Underwater Drawdown"
            subtitle="Percentage decline from running high-water mark"
            className="lg:col-span-5"
            noPad
          >
            <LightweightChart
              series={ddSeries}
              height={280}
              theme={theme}
              syncGroup="master-sync"
              dataKey={`${history.meta.symbol}|${activeInterval}|${history.meta.range}|vol-dd`}
              testId="vol-drawdown-chart"
              exportTitle="Underwater Drawdown"
            />
          </Panel>
        </div>

        <EquationDrawer equations={equations} />

        {/* Dynamic K×K Markov Matrix + Historical Drawdowns alongside Multi-Duration Regime Chart */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <div className="lg:col-span-7 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
            <Panel
              title={`Markov ${regimeCount}×${regimeCount} Regime Transition Matrix`}
              subtitle={`Empirical P(Sₜ₊₁ = j | Sₜ = i) · ${activeInterval} bars · diagonal persistence`}
              noPad
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] font-mono" data-testid="markov-matrix-table">
                  <thead>
                    <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      <th className="px-3 font-medium whitespace-nowrap">From \ To</th>
                      {stateIndices.map((c) => {
                        const colColor = getRegimeColor(c, regimeCount, theme);
                        return (
                          <th key={c} className="px-2 font-semibold text-right whitespace-nowrap">
                            <span className="inline-flex items-center justify-end gap-1">
                              <span className="inline-block h-[6px] w-[6px] rounded-full" style={{ backgroundColor: colColor }} />
                              <span style={{ color: colColor }}>{formatRegimeLabel(c)}</span>
                            </span>
                          </th>
                        );
                      })}
                      <th className="px-3 font-medium text-right">n</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stateIndices.map((r) => {
                      const rowColor = getRegimeColor(r, regimeCount, theme);
                      const rowCounts = model.markov.counts[r] ?? [];
                      const rowProbs = model.markov.probs[r] ?? [];
                      const rowTotal = rowCounts.reduce((s, v) => s + v, 0);
                      const isActiveRow = regimeFilter === r;
                      return (
                        <tr
                          key={r}
                          className={`h-8 border-b border-[var(--border-subtle)] last:border-b-0 ${
                            isActiveRow ? 'bg-[var(--accent-primary-soft)]' : 'hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <td className="px-3 font-semibold whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-block h-[7px] w-[7px] rounded-full" style={{ backgroundColor: rowColor }} />
                              <span style={{ color: rowColor }}>{formatRegimeLabel(r)}</span>
                              {r === currentRegime && currentRegimeColor && (
                                <span
                                  className="text-[9px] font-medium px-1 rounded-[1px] border"
                                  style={{ color: currentRegimeColor, borderColor: currentRegimeColor }}
                                >
                                  NOW
                                </span>
                              )}
                            </span>
                          </td>
                          {stateIndices.map((c) => {
                            const prob = rowProbs[c] ?? 0;
                            const cnt = rowCounts[c] ?? 0;
                            const isDiag = r === c;
                            return (
                              <td
                                key={c}
                                className={`num px-2 text-right whitespace-nowrap ${
                                  isDiag ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                                }`}
                                style={
                                  isDiag && prob > 0
                                    ? { backgroundColor: getRegimeTint(r, regimeCount, theme, false) }
                                    : undefined
                                }
                              >
                                {fmtPct(prob, 1)}{' '}
                                <span className="text-[9px] text-[var(--text-muted)]">({cnt})</span>
                              </td>
                            );
                          })}
                          <td className="num px-3 text-right text-[var(--text-muted)]">{rowTotal}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-1">
                  <span className="uppercase tracking-[0.05em]">Vol Centers</span>
                  {stateIndices.map((k) => {
                    const color = getRegimeColor(k, regimeCount, theme);
                    return (
                      <span key={k} className="num inline-flex items-center gap-1" style={{ color }}>
                        <span className="inline-block h-[5px] w-[5px] rounded-full" style={{ backgroundColor: color }} />
                        <span>{formatRegimeLabel(k)} {fmtPct(model.regime.means[k] ?? 0, 1)}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            </Panel>

            <Panel title="Top 5 Historical Drawdowns" subtitle="Peak, trough, recovery & bar duration" noPad>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      <th className="px-3 font-medium">Peak</th>
                      <th className="px-2 font-medium">Trough</th>
                      <th className="px-2 font-medium">Recovery</th>
                      <th className="px-2 font-medium text-right">Depth</th>
                      <th className="px-3 font-medium text-right">Bars</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.drawdowns.episodes.map((ep, idx) => (
                      <tr key={`${ep.peakDate}-${ep.troughDate}-${ep.recoveryDate ?? 'open'}-${idx}`} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)] transition-colors">
                        <td className="num px-3 text-[var(--text-secondary)] whitespace-nowrap">{ep.peakDate}</td>
                        <td className="num px-2 text-[var(--text-secondary)] whitespace-nowrap">{ep.troughDate}</td>
                        <td className="num px-2 text-[var(--text-muted)] whitespace-nowrap">{ep.recoveryDate ?? 'Open'}</td>
                        <td className="num px-2 text-right font-semibold text-[var(--neg)] whitespace-nowrap">{fmtPct(ep.depth, 2)}</td>
                        <td className="num px-3 text-right text-[var(--text-primary)] whitespace-nowrap">{ep.durationDays}</td>
                      </tr>
                    ))}
                    {model.drawdowns.episodes.length === 0 && (
                      <tr><td colSpan={5} className="px-3 py-4 text-center text-[var(--text-muted)]">No drawdowns exceeding 0.5% in window.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>

          <Panel
            title="Regime Occupancy by Candle Duration"
            subtitle={multiLoading ? 'Modeling 1m–1mo histories…' : `${regimeCount}-state occupancy (%) across every unique interval`}
            className="lg:col-span-5"
            noPad
          >
            <SyncedChart
              option={multiDurationOption}
              height={340}
              testId="vol-multiduration-chart"
              exportTitle="Multi-Duration Regime Occupancy"
            />
          </Panel>
        </div>

        {/* Multi-Duration Regime Modeling Table (every unique candle duration) */}
        <Panel
          title={`Multi-Duration Markov Regime Models (${regimeCount} States)`}
          subtitle="Independent GMM + Markov chain fit for every unique candle duration · click any row to switch active interval"
          noPad
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-[11px]" data-testid="multiduration-regime-table">
              <thead>
                <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  <th className="px-3 font-medium">Duration</th>
                  <th className="px-2 font-medium text-right">Range</th>
                  <th className="px-2 font-medium text-right">Bars/Yr</th>
                  <th className="px-2 font-medium text-right">Valid n</th>
                  <th className="px-2 font-medium text-center">State</th>
                  <th className="px-2 font-medium text-right">Vol</th>
                  <th className="px-2 font-medium text-right">P(S→S)</th>
                  <th className="px-2 font-medium">State Occupancy</th>
                  <th className="px-3 font-medium text-right">Centers (0…{regimeCount - 1})</th>
                </tr>
              </thead>
              <tbody>
                {multiDurationSummaries.map((row) => {
                  const isActive = row.interval === activeInterval;
                  const stateColor =
                    row.currentRegime !== null
                      ? getRegimeColor(row.currentRegime, regimeCount, theme)
                      : undefined;
                  return (
                    <tr
                      key={row.interval}
                      onClick={() => {
                        setRange(INTERVAL_DEFAULT_RANGE[row.interval]);
                        setInterval(row.interval);
                      }}
                      className={`h-8 border-b border-[var(--border-subtle)] last:border-b-0 cursor-pointer transition-colors ${
                        isActive ? 'bg-[var(--accent-primary-soft)]' : 'hover:bg-[var(--bg-hover)]'
                      }`}
                      data-interval-row={row.interval}
                    >
                      <td className="px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{row.interval}</span>
                          {isActive && (
                            <span className="text-[9px] text-[var(--accent-primary)] uppercase tracking-[0.05em]">
                              ACTIVE
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="num px-2 text-right text-[var(--text-muted)] uppercase whitespace-nowrap">
                        {row.range}
                      </td>
                      <td className="num px-2 text-right text-[var(--text-muted)] whitespace-nowrap">
                        {Math.round(row.periodsPerYear).toLocaleString()}
                      </td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">
                        {row.status === 'loading' ? '…' : row.status === 'ok' ? row.validRegimeBars : row.barCount}
                      </td>
                      <td className="px-2 text-center whitespace-nowrap">
                        {row.status === 'ok' && row.currentRegime !== null ? (
                          <span
                            className="inline-flex items-center justify-center gap-1 min-w-[26px] h-[18px] px-1.5 rounded-[2px] border text-[10px] font-semibold"
                            style={{
                              color: stateColor,
                              borderColor: stateColor,
                              backgroundColor: getRegimeTint(row.currentRegime, regimeCount, theme, false),
                            }}
                          >
                            {formatRegimeLabel(row.currentRegime)}
                          </span>
                        ) : row.status === 'loading' ? (
                          <span className="text-[10px] text-[var(--text-muted)]">…</span>
                        ) : (
                          <span className="text-[10px] text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                      <td className="num px-2 text-right text-[var(--text-primary)] whitespace-nowrap">
                        {row.latestVol !== null ? fmtPct(row.latestVol, 1) : '—'}
                      </td>
                      <td className="num px-2 text-right text-[var(--text-secondary)] whitespace-nowrap">
                        {row.persistenceProb !== null ? fmtPct(row.persistenceProb, 1) : '—'}
                      </td>
                      <td className="px-2 min-w-[130px]">
                        {row.status === 'ok' ? (
                          <div className="flex h-2.5 w-full overflow-hidden rounded-[1px] bg-[var(--bg-control)]">
                            {stateIndices.map((k) => {
                              const pct = (row.occupancy[k] ?? 0) * 100;
                              if (pct <= 0) return null;
                              return (
                                <div
                                  key={k}
                                  title={`State ${k}: ${pct.toFixed(1)}% (${row.counts[k] ?? 0})`}
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: getRegimeColor(k, regimeCount, theme),
                                  }}
                                />
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {row.status === 'loading' ? 'Loading…' : row.error || 'Unavailable'}
                          </span>
                        )}
                      </td>
                      <td className="num px-3 text-right text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                        {row.meanVols.length > 0
                          ? row.meanVols.map((m, idx) => (
                              <span
                                key={idx}
                                className="ml-1.5 first:ml-0"
                                style={{ color: getRegimeColor(idx, regimeCount, theme) }}
                              >
                                {fmtPct(m, 0)}
                              </span>
                            ))
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
};
