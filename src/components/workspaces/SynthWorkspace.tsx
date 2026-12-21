import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { selectPriceSeries } from '../../lib/quant/stats';
import { computeDrawdowns } from '../../lib/quant/volatility';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { EarningsCalibrationStrip } from '../terminal/EarningsCalibrationStrip';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
import { useQuantStore } from '../../providers/QuantStoreProvider';

interface SynthWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

type SynthModuleId =
  | 'price_regimes'
  | 'garch_ewma_vol'
  | 'rolling_beta'
  | 'drawdown'
  | 'residual_returns'
  | 'har_rv_forecast'
  | 'volume_intensity';

const MODULE_META: Record<SynthModuleId, { title: string; subtitle: string }> = {
  price_regimes: { title: 'Price & 3-State Volatility Regimes', subtitle: 'Close series shaded by active EM GMM volatility state' },
  garch_ewma_vol: { title: 'Realized, EWMA & GARCH(1,1) Volatility', subtitle: 'Annualized conditional volatility models' },
  rolling_beta: { title: 'Rolling 63d OLS Beta & R²', subtitle: 'Factor sensitivity vs. active benchmark' },
  drawdown: { title: 'Underwater Drawdown', subtitle: 'Peak-to-trough percentage decline' },
  residual_returns: { title: 'Factor-Neutral Residual Returns', subtitle: 'Idiosyncratic daily log return εₜ = rₜ − α̂ − β̂rₘ,ₜ' },
  har_rv_forecast: { title: 'HAR-RV Fitted Volatility', subtitle: 'Daily/Weekly/Monthly heterogeneous autoregressive fit' },
  volume_intensity: { title: 'Trading Volume Intensity', subtitle: 'Bar volume colored by close vs. open' },
};

const ALL_MODULES = Object.keys(MODULE_META) as SynthModuleId[];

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
      if (Array.isArray(parsed) && parsed.length >= 2 && parsed.length <= 4 && parsed.every((k) => k in MODULE_META)) {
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
  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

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
          ? (theme === 'dark' ? 'rgba(16,185,129,0.65)' : 'rgba(4,120,87,0.65)')
          : (theme === 'dark' ? 'rgba(244,63,94,0.65)' : 'rgba(190,18,60,0.65)'),
      },
    }));
    return { dates, closes, dd: dd.series, volumes };
  }, [history.bars, priceMode, theme]);

  const buildOption = (mod: SynthModuleId, isBottom: boolean): EChartsCoreOption => {
    const gridBottom = isBottom ? 48 : 22;
    const zoom: Record<string, unknown>[] = isBottom
      ? [
          { type: 'inside', start: 0, end: 100 },
          { type: 'slider', height: 15, bottom: 4, borderColor: p.border },
        ]
      : [{ type: 'inside', start: 0, end: 100 }];

    if (mod === 'price_regimes') {
      const markAreas: [{ xAxis: string; itemStyle: { color: string } }, { xAxis: string }][] = [];
      if (quantContext) {
        let start = 0;
        let cur = quantContext.barRegimes[0];
        for (let i = 1; i <= seriesData.dates.length; i++) {
          const next = i < seriesData.dates.length ? quantContext.barRegimes[i] : null;
          if (next !== cur) {
            const active = regimeFilter === 'ALL' ? (cur === 0 || cur === 2) : cur === regimeFilter;
            if (active && cur !== null) {
              markAreas.push([
                {
                  xAxis: seriesData.dates[start],
                  itemStyle: {
                    color: cur === 0 ? p.regimeLow : cur === 2 ? p.regimeHigh : 'rgba(6,182,212,0.14)',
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
        tooltip: { ...tooltip, trigger: 'axis' },
        grid: { left: 56, right: 16, top: 18, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...axis },
        yAxis: { type: 'value', scale: true, ...axis, splitNumber: 3 },
        dataZoom: zoom,
        series: [
          {
            name: history.meta.symbol,
            type: 'line',
            data: seriesData.closes,
            showSymbol: false,
            lineStyle: { color: p.amber, width: 1.6 },
            markArea: markAreas.length > 0 ? { silent: true, data: markAreas } : undefined,
          },
        ],
      };
    }

    if (mod === 'garch_ewma_vol') {
      return {
        animation: false,
        legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
        tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—') },
        grid: { left: 56, right: 16, top: 28, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...axis },
        yAxis: { type: 'value', ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          { name: 'RV(21d)', type: 'line', data: quantContext?.rv21 ?? [], showSymbol: false, lineStyle: { color: p.cyan, width: 1.4 } },
          { name: 'EWMA', type: 'line', data: quantContext ? [null, ...quantContext.ewmaVol] : [], showSymbol: false, lineStyle: { color: p.emerald, width: 1.3 } },
          { name: 'GARCH(1,1)', type: 'line', data: quantContext ? [null, ...quantContext.garchVol] : [], showSymbol: false, lineStyle: { color: p.rose, width: 1.5 } },
        ],
      };
    }

    if (mod === 'rolling_beta') {
      return {
        animation: false,
        legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
        tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtNum(v, 3) : '—') },
        grid: { left: 56, right: 16, top: 28, bottom: gridBottom },
        xAxis: { type: 'category', data: quantContext?.returnDates ?? [], ...axis },
        yAxis: { type: 'value', scale: true, ...axis, splitNumber: 3 },
        dataZoom: zoom,
        series: [
          { name: `β (${quantContext?.benchmarkSymbol ?? '^GSPC'})`, type: 'line', data: quantContext?.rollingBeta ?? [], showSymbol: false, lineStyle: { color: p.amber, width: 1.5 } },
          { name: 'R² (63d)', type: 'line', data: quantContext?.rollingR2 ?? [], showSymbol: false, lineStyle: { color: p.cyan, width: 1.2, type: 'dashed' } },
        ],
      };
    }

    if (mod === 'drawdown') {
      return {
        animation: false,
        tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—') },
        grid: { left: 56, right: 16, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...axis },
        yAxis: { type: 'value', max: 0, ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          {
            name: 'Drawdown',
            type: 'line',
            data: seriesData.dd,
            showSymbol: false,
            lineStyle: { color: p.rose, width: 1.4 },
            areaStyle: { color: theme === 'dark' ? 'rgba(244,63,94,0.2)' : 'rgba(190,18,60,0.16)' },
          },
        ],
      };
    }

    if (mod === 'residual_returns') {
      const resid = quantContext?.residualReturns ?? [];
      return {
        animation: false,
        tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2, true) : '—') },
        grid: { left: 56, right: 16, top: 14, bottom: gridBottom },
        xAxis: { type: 'category', data: quantContext?.returnDates ?? [], ...axis },
        yAxis: { type: 'value', ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(1)}%` } },
        dataZoom: zoom,
        series: [
          {
            name: 'Residual εₜ',
            type: 'bar',
            data: resid.map((v) => ({
              value: v ?? 0,
              itemStyle: { color: (v ?? 0) >= 0 ? p.cyan : p.rose },
            })),
          },
        ],
      };
    }

    if (mod === 'har_rv_forecast') {
      return {
        animation: false,
        tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—') },
        grid: { left: 56, right: 16, top: 18, bottom: gridBottom },
        xAxis: { type: 'category', data: seriesData.dates, ...axis },
        yAxis: { type: 'value', ...axis, axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
        dataZoom: zoom,
        series: [
          { name: 'HAR-RV Fitted', type: 'line', data: quantContext?.harRvFitted ?? [], showSymbol: false, lineStyle: { color: p.amber, width: 1.5 } },
          { name: 'RV(21d)', type: 'line', data: quantContext?.rv21 ?? [], showSymbol: false, lineStyle: { color: p.cyan, width: 1.2, type: 'dashed' } },
        ],
      };
    }

    return {
      animation: false,
      tooltip: { ...tooltip, trigger: 'axis' },
      grid: { left: 56, right: 16, top: 14, bottom: gridBottom },
      xAxis: { type: 'category', data: seriesData.dates, ...axis },
      yAxis: { type: 'value', ...axis, splitNumber: 2 },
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
    <div className="flex flex-col min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b t-border t-surface px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-mono t-text-muted uppercase">Presets:</span>
          {PRESETS.map((pr) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => setPanes(pr.panes)}
              className="num rounded-sm border t-border t-surface-alt px-2 py-0.5 text-[10px] t-text hover:border-[var(--accent-amber)] hover:text-[var(--accent-amber)] cursor-pointer"
            >
              {pr.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={panes.length >= 4}
          onClick={addPane}
          className="flex items-center gap-1 rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-amber)] disabled:opacity-40 cursor-pointer"
        >
          <Plus className="h-3 w-3" /> Add Pane ({panes.length}/4)
        </button>
      </div>

      <div className="p-2 flex flex-col gap-2">
        {panes.map((mod, idx) => (
          <Panel
            key={`${mod}-${idx}`}
            title={MODULE_META[mod].title}
            subtitle={MODULE_META[mod].subtitle}
            actions={
              <div className="flex items-center gap-1">
                <select
                  value={mod}
                  aria-label={`Select module for pane ${idx + 1}`}
                  onChange={(e) => {
                    const nextMod = e.target.value as SynthModuleId;
                    setPanes((prev) => prev.map((m, i) => (i === idx ? nextMod : m)));
                  }}
                  className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                >
                  {ALL_MODULES.map((m) => (
                    <option key={m} value={m}>{MODULE_META[m].title}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => movePane(idx, -1)}
                  aria-label="Move pane up"
                  className="p-1 rounded-sm border t-border t-surface-alt t-text-muted hover:t-text disabled:opacity-35 cursor-pointer"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === panes.length - 1}
                  onClick={() => movePane(idx, 1)}
                  aria-label="Move pane down"
                  className="p-1 rounded-sm border t-border t-surface-alt t-text-muted hover:t-text disabled:opacity-35 cursor-pointer"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  disabled={panes.length <= 2}
                  onClick={() => removePane(idx)}
                  aria-label="Remove pane"
                  className="p-1 rounded-sm border t-border t-surface-alt t-text-muted hover:text-[var(--accent-rose)] disabled:opacity-35 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            }
          >
            <SyncedChart
              option={buildOption(mod, idx === panes.length - 1)}
              height={idx === 0 ? 225 : 185}
              syncGroup="master-sync"
              testId={`synth-pane-${idx}`}
            />
          </Panel>
        ))}

        {quantContext && (
          <EarningsCalibrationStrip
            calibration={quantContext.earningsCalibration}
            symbol={history.meta.symbol}
          />
        )}

        <Panel title="Synthesis Specification">
          <EquationDrawer equations={equations} />
        </Panel>
      </div>
    </div>
  );
};
