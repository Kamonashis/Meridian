import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { selectPriceSeries } from '../../lib/quant/stats';
import { computeDrawdowns } from '../../lib/quant/volatility';
import { getRegimeTint } from '../../lib/quant/regimes';
import { evaluateFormulaSeries, type SeriesBindings } from '../../lib/quant/script-engine';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { EarningsCalibrationStrip } from '../terminal/EarningsCalibrationStrip';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';

interface SynthWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

type SynthBuiltinModuleId =
  | 'price_regimes'
  | 'garch_ewma_vol'
  | 'rolling_beta'
  | 'drawdown'
  | 'residual_returns'
  | 'har_rv_forecast'
  | 'volume_intensity';

type SynthModuleId = SynthBuiltinModuleId | `script:${string}`;

const MODULE_META: Record<SynthBuiltinModuleId, { title: string; subtitle: string }> = {
  price_regimes: { title: 'Price & 3-State Volatility Regimes', subtitle: 'Close series shaded by active EM GMM volatility state' },
  garch_ewma_vol: { title: 'Realized, EWMA & GARCH(1,1) Volatility', subtitle: 'Annualized conditional volatility models' },
  rolling_beta: { title: 'Rolling 63d OLS Beta & R²', subtitle: 'Factor sensitivity vs. active benchmark' },
  drawdown: { title: 'Underwater Drawdown', subtitle: 'Peak-to-trough percentage decline' },
  residual_returns: { title: 'Factor-Neutral Residual Returns', subtitle: 'Idiosyncratic daily log return εₜ = rₜ − α̂ − β̂rₘ,ₜ' },
  har_rv_forecast: { title: 'HAR-RV Fitted Volatility', subtitle: 'Daily/Weekly/Monthly heterogeneous autoregressive fit' },
  volume_intensity: { title: 'Trading Volume Intensity', subtitle: 'Bar volume colored by close vs. open' },
};

const ALL_MODULES = Object.keys(MODULE_META) as SynthBuiltinModuleId[];

const PRESETS: { id: string; label: string; panes: SynthModuleId[] }[] = [
  { id: 'tail_regime', label: 'Tail & Regime Monitor', panes: ['price_regimes', 'garch_ewma_vol', 'drawdown'] },
  { id: 'deriv_flow', label: 'Derivatives vs Realized Flow', panes: ['price_regimes', 'har_rv_forecast', 'volume_intensity'] },
  { id: 'factor_alpha', label: 'Factor & Earnings Alpha', panes: ['price_regimes', 'rolling_beta', 'residual_returns'] },
];

const STORAGE_KEY = 'mq_synth_panes_v1';

function loadInitialPanes(): SynthModuleId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SynthModuleId[];
      if (
        Array.isArray(parsed) &&
        parsed.length >= 2 &&
        parsed.length <= 4 &&
        parsed.every((k) => k in MODULE_META || (typeof k === 'string' && k.startsWith('script:')))
      ) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage error
  }
  return ['price_regimes', 'garch_ewma_vol', 'drawdown'];
}

export const SynthWorkspace: React.FC<SynthWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [panes, setPanes] = useState<SynthModuleId[]>(loadInitialPanes);
  const [gridCols, setGridCols] = useState<1 | 2>(1);
  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const savedScripts = useQuantStore((s) => s.savedScripts);

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const baseTooltip = (
    valueFormatter?: (val: unknown, seriesName: string) => string,
  ) => ({
    trigger: 'axis' as const,
    confine: true,
    backgroundColor: 'transparent',
    borderWidth: 0,
    padding: 0,
    extraCssText: 'box-shadow:none;',
    axisPointer: {
      type: 'line' as const,
      lineStyle: { color: t.crosshair, width: 1, type: 'dashed' as const },
    },
    formatter: buildTerminalTooltip(theme, valueFormatter),
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(panes));
    } catch {
      // Ignore storage error
    }
  }, [panes]);

  const seriesData = useMemo(() => {
    const bars = history.bars;
    const dates = bars.map((b) => b.time);
    const closes = selectPriceSeries(bars, priceMode);
    const dd = computeDrawdowns(bars, closes, 3);
    const volumes = bars.map((b) => ({
      value: b.volume,
      itemStyle: {
        color: b.close >= b.open
          ? (theme === 'dark' ? 'rgba(18,184,134,0.62)' : 'rgba(11,122,75,0.58)')
          : (theme === 'dark' ? 'rgba(240,68,82,0.62)' : 'rgba(201,42,62,0.58)'),
      },
    }));
    return { dates, closes, dd: dd.series, volumes };
  }, [history.bars, priceMode, theme]);

  const scriptBindings = useMemo<SeriesBindings>(() => {
    const bars = history.bars;
    const n = bars.length;
    const closes = seriesData.closes;
    const opens = bars.map((b) => b.open);
    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const vols = bars.map((b) => b.volume);
    const rets = closes.map((c, i) => (i === 0 || closes[i - 1] <= 0 || c <= 0 ? NaN : Math.log(c / closes[i - 1])));
    const retOffset = quantContext ? n - quantContext.returnDates.length : 0;
    const padAlign = (arr: (number | null)[] | undefined): (number | null)[] => {
      if (!arr) return new Array(n).fill(null);
      if (arr.length === n) return arr;
      const out = new Array<number | null>(n).fill(null);
      for (let i = 0; i < arr.length; i++) {
        const idx = i + retOffset;
        if (idx >= 0 && idx < n) out[idx] = arr[i];
      }
      return out;
    };
    return {
      length: n,
      close: closes,
      high: highs,
      low: lows,
      vars: {
        open: opens,
        high: highs,
        low: lows,
        close: closes,
        volume: vols,
        ret: rets,
        vwap: closes,
        amihud: bars.map((b, i) => (b.dollarVolume > 0 && Number.isFinite(rets[i]) ? Math.abs(rets[i]) / b.dollarVolume : NaN)),
        spread: bars.map((b) => (b.high > b.low && b.low > 0 ? Math.log(b.high / b.low) : 0)),
        rv21: quantContext?.rv21 ?? [],
        ewma: quantContext?.ewmaVol ?? [],
        garch: quantContext?.garchVol ?? [],
        harrv: quantContext?.harRvFitted ?? [],
        regime: (quantContext?.barRegimes ?? []).map((r) => (r === null ? NaN : r)),
        dd: seriesData.dd,
        bm: closes,
        bm_ret: rets,
        res: padAlign(quantContext?.residualReturns),
        beta: padAlign(quantContext?.rollingBeta),
      },
    };
  }, [history.bars, seriesData, quantContext]);

  const getModuleMeta = (mod: SynthModuleId): { title: string; subtitle: string } => {
    if (mod.startsWith('script:')) {
      const id = mod.slice(7);
      const found = savedScripts.find((s) => s.id === id);
      return found
        ? { title: `Custom Script: ${found.name}`, subtitle: found.formula }
        : { title: 'Custom Script (Missing)', subtitle: 'Script deleted or unavailable' };
    }
    return MODULE_META[mod as SynthBuiltinModuleId];
  };

  const buildOption = (mod: SynthModuleId, isBottom: boolean): EChartsCoreOption => {
    const gridBottom = isBottom ? 44 : 22;
    const zoom: Record<string, unknown>[] = isBottom
      ? [
          { type: 'inside', start: 0, end: 100 },
          getMinimalDataZoom(theme, 0),
        ]
      : [{ type: 'inside', start: 0, end: 100 }];

    if (mod.startsWith('script:')) {
      const id = mod.slice(7);
      const found = savedScripts.find((s) => s.id === id);
      const ev = found ? evaluateFormulaSeries(found.formula, scriptBindings) : null;
      const values = ev && ev.ok ? ev.values.map((v) => (Number.isFinite(v) ? v : null)) : [];
      return {
        animation: false,
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtNum(v, 4) : '—')),
        grid: { left: 12, right: 58, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...xBase },
        yAxis: { type: 'value', ...yRight },
        dataZoom: zoom,
        series: [
          {
            name: found ? found.name : 'Script',
            type: 'line',
            data: values,
            showSymbol: false,
            lineStyle: { color: t.series[4], width: 1.5 },
          },
        ],
      };
    }

    if (mod === 'price_regimes') {
      const markAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
      if (quantContext) {
        let start = 0;
        let cur = quantContext.barRegimes[0];
        for (let i = 1; i <= seriesData.dates.length; i++) {
          const next = i < seriesData.dates.length ? quantContext.barRegimes[i] : null;
          if (next !== cur) {
            const active = regimeFilter === 'ALL' ? true : cur === regimeFilter;
            if (active && cur !== null) {
              markAreas.push([
                {
                  xAxis: seriesData.dates[start],
                  itemStyle: {
                    color: getRegimeTint(cur, quantContext.regimeCount, theme, regimeFilter !== 'ALL'),
                  },
                },
                { xAxis: seriesData.dates[i - 1] },
              ]);
            }
            start = i;
            cur = next;
          }
        }
      }
      return {
        animation: false,
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtNum(v, 2) : '—')),
        grid: { left: 12, right: 58, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...xBase },
        yAxis: { type: 'value', scale: true, ...yRight, splitNumber: 3 },
        dataZoom: zoom,
        series: [
          {
            name: history.meta.symbol,
            type: 'line',
            data: seriesData.closes,
            showSymbol: false,
            lineStyle: { color: t.accentPrimary, width: 1.6 },
            markArea: markAreas.length > 0 ? { silent: true, data: markAreas } : undefined,
          },
        ],
      };
    }

    if (mod === 'garch_ewma_vol') {
      return {
        animation: false,
        legend: {
          type: 'scroll',
          top: 2,
          left: 10,
          right: 64,
          itemWidth: 10,
          itemHeight: 3,
          textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        },
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
        grid: { left: 12, right: 58, top: 26, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...xBase },
        yAxis: { type: 'value', ...yRight, axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          { name: 'RV(21d)', type: 'line', data: quantContext?.rv21 ?? [], showSymbol: false, lineStyle: { color: t.series[3], width: 1.4 } },
          { name: 'EWMA', type: 'line', data: quantContext ? [null, ...quantContext.ewmaVol] : [], showSymbol: false, lineStyle: { color: t.pos, width: 1.3 } },
          { name: 'GARCH(1,1)', type: 'line', data: quantContext ? [null, ...quantContext.garchVol] : [], showSymbol: false, lineStyle: { color: t.neg, width: 1.5 } },
        ],
      };
    }

    if (mod === 'rolling_beta') {
      return {
        animation: false,
        legend: {
          type: 'scroll',
          top: 2,
          left: 10,
          right: 64,
          itemWidth: 10,
          itemHeight: 3,
          textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        },
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtNum(v, 3) : '—')),
        grid: { left: 12, right: 58, top: 26, bottom: gridBottom },
        xAxis: { type: 'category', data: quantContext?.returnDates ?? [], ...xBase },
        yAxis: { type: 'value', scale: true, ...yRight, splitNumber: 3 },
        dataZoom: zoom,
        series: [
          { name: `β (${quantContext?.benchmarkSymbol ?? '^GSPC'})`, type: 'line', data: quantContext?.rollingBeta ?? [], showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.5 } },
          { name: 'R² (63d)', type: 'line', data: quantContext?.rollingR2 ?? [], showSymbol: false, lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' } },
        ],
      };
    }

    if (mod === 'drawdown') {
      return {
        animation: false,
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
        grid: { left: 12, right: 58, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...xBase },
        yAxis: { type: 'value', max: 0, ...yRight, axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          {
            name: 'Drawdown',
            type: 'line',
            data: seriesData.dd,
            showSymbol: false,
            lineStyle: { color: t.neg, width: 1.4 },
            areaStyle: { color: theme === 'dark' ? 'rgba(240,68,82,0.16)' : 'rgba(201,42,62,0.12)' },
          },
        ],
      };
    }

    if (mod === 'residual_returns') {
      const resid = quantContext?.residualReturns ?? [];
      return {
        animation: false,
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtPct(v, 2, true) : '—')),
        grid: { left: 12, right: 58, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: quantContext?.returnDates ?? [], ...xBase },
        yAxis: { type: 'value', ...yRight, axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` } },
        dataZoom: zoom,
        series: [
          {
            name: 'Residual εₜ',
            type: 'bar',
            data: resid.map((v) => ({
              value: v ?? 0,
              itemStyle: { color: (v ?? 0) >= 0 ? t.series[3] : t.neg },
            })),
          },
        ],
      };
    }

    if (mod === 'har_rv_forecast') {
      return {
        animation: false,
        legend: {
          type: 'scroll',
          top: 2,
          left: 10,
          right: 64,
          itemWidth: 10,
          itemHeight: 3,
          textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        },
        tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
        grid: { left: 12, right: 58, top: 26, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...xBase },
        yAxis: { type: 'value', ...yRight, axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          { name: 'HAR-RV Fitted', type: 'line', data: quantContext?.harRvFitted ?? [], showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.5 } },
          { name: 'RV(21d)', type: 'line', data: quantContext?.rv21 ?? [], showSymbol: false, lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' } },
        ],
      };
    }

    return {
      animation: false,
      tooltip: baseTooltip((v) => (typeof v === 'number' ? fmtNum(v, 0) : '—')),
      grid: { left: 12, right: 58, top: 14, bottom: gridBottom },
      xAxis: { type: 'category', data: seriesData.dates, ...xBase },
      yAxis: { type: 'value', ...yRight, splitNumber: 2 },
      dataZoom: zoom,
      series: [{ name: 'Volume', type: 'bar', data: seriesData.volumes }],
    };
  };

  const movePane = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= panes.length) return;
    setPanes((prev) => {
      const next = [...prev];
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return next;
    });
  };

  const addPane = () => {
    if (panes.length >= 4) return;
    const candidate = ALL_MODULES.find((m) => !panes.includes(m)) ?? 'drawdown';
    setPanes((prev) => [...prev, candidate]);
  };

  const removePane = (idx: number) => {
    if (panes.length <= 2) return;
    setPanes((prev) => prev.filter((_, i) => i !== idx));
  };

  const equations: EquationItem[] = [
    {
      label: 'Market-Neutral Residual Return',
      latex: '\\varepsilon_t = r_t - \\hat{\\alpha}_{t,63} - \\hat{\\beta}_{t,63}\\,r_{m,t}',
      value: quantContext?.latestBeta !== null && quantContext?.latestBeta !== undefined
        ? `β=${fmtNum(quantContext.latestBeta, 2)} · R²=${fmtNum(quantContext.latestR2, 2)}`
        : '—',
    },
    {
      label: 'Synchronized Master Axis',
      latex: '\\mathrm{connect}(\\text{master-sync}) \\implies t_i \\equiv t_j \\; \\forall\\; i,j \\in \\{1,\\dots,K\\}',
      value: `${panes.length} active panes`,
    },
  ];

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] px-3 py-1.5 min-h-[34px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">Presets</span>
          {PRESETS.map((pr) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => setPanes(pr.panes)}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {pr.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] overflow-hidden">
            {([1, 2] as const).map((cols) => (
              <button
                key={cols}
                type="button"
                onClick={() => setGridCols(cols)}
                aria-pressed={gridCols === cols}
                className={`h-[20px] px-2 font-mono text-[10px] cursor-pointer transition-colors ${
                  gridCols === cols
                    ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {cols}-Col
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={panes.length >= 4}
            onClick={addPane}
            className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <Plus className="h-3 w-3" /> Add Pane ({panes.length}/4)
          </button>
        </div>
      </div>

      <div className={`grid gap-px bg-[var(--bg-seam)] ${gridCols === 2 ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'}`}>
        {panes.map((mod, idx) => (
          <Panel
            key={`${mod}-${idx}`}
            title={getModuleMeta(mod).title}
            subtitle={getModuleMeta(mod).subtitle}
            actions={
              <div className="flex items-center gap-1">
                <select
                  value={mod}
                  aria-label={`Select module for pane ${idx + 1}`}
                  onChange={(e) => {
                    const nextMod = e.target.value as SynthModuleId;
                    setPanes((prev) => prev.map((m, i) => (i === idx ? nextMod : m)));
                  }}
                  className="h-[22px] max-w-[200px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                >
                  <optgroup label="Core Quant Modules">
                    {ALL_MODULES.map((m) => (
                      <option key={m} value={m}>{MODULE_META[m].title}</option>
                    ))}
                  </optgroup>
                  {savedScripts.length > 0 && (
                    <optgroup label="Saved Scripts">
                      {savedScripts.map((sc) => (
                        <option key={sc.id} value={`script:${sc.id}`}>
                          Custom Script: {sc.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => movePane(idx, -1)}
                  aria-label="Move pane up"
                  className="inline-flex items-center justify-center h-[22px] w-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === panes.length - 1}
                  onClick={() => movePane(idx, 1)}
                  aria-label="Move pane down"
                  className="inline-flex items-center justify-center h-[22px] w-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={panes.length <= 2}
                  onClick={() => removePane(idx)}
                  aria-label="Remove pane"
                  className="inline-flex items-center justify-center h-[22px] w-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--neg)] hover:border-[var(--neg)]/50 disabled:opacity-35 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            }
          >
            <SyncedChart
              option={buildOption(mod, idx === panes.length - 1)}
              height={gridCols === 2 ? 300 : idx === 0 ? 340 : 260}
              syncGroup="master-sync"
              testId={`synth-pane-${idx}`}
            />
          </Panel>
        ))}
      </div>

      {quantContext && (
        <EarningsCalibrationStrip
          calibration={quantContext.earningsCalibration}
          symbol={history.meta.symbol}
        />
      )}

      <div className="bg-[var(--bg-panel)]">
        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
