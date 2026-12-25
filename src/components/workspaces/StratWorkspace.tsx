import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { Activity, Briefcase, Plus, Trash2 } from 'lucide-react';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { EquationItem, HistoryResponse, OptionsResponse, ThemeMode } from '../../lib/quant/types';
import { computeBreedenLitzenbergerRND, timeToExpiryYears } from '../../lib/quant/options';
import { computeLogReturns } from '../../lib/quant/stats';
import {
  buildPresetLegs,
  buildRiskSurfaceHeatmap,
  evaluateStrategy,
  type PresetKey,
  type RiskHeatmapMetric,
  type StrategyLeg,
  type StrategyScenario,
} from '../../lib/quant/strategy';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { fmtNum, fmtPct, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getDivergingHeatmapPalette,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface StratWorkspaceProps {
  options: OptionsResponse | null;
  optionsLoading: boolean;
  history: HistoryResponse;
  theme: ThemeMode;
  onExpirationChange: (exp: string) => void;
  onJumpSymbol: (sym: string) => void;
}

const OPTIONABLE_PICKS = ['SPY', 'QQQ', 'AAPL', 'NVDA'];

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'risk_reversal', label: '25Δ Risk Rev' },
  { key: 'jade_lizard', label: 'Jade Lizard' },
  { key: 'iron_condor', label: 'Iron Condor' },
  { key: 'strangle', label: 'Short Strangle' },
  { key: 'calendar', label: 'ATM Calendar' },
  { key: 'vertical_debit', label: 'Call Vertical' },
];

const HEATMAP_METRICS: { value: RiskHeatmapMetric; label: string }[] = [
  { value: 'pnl', label: 'PNL' },
  { value: 'delta', label: 'DELTA' },
  { value: 'gamma', label: 'GAMMA' },
  { value: 'vanna', label: 'VANNA' },
];

export const StratWorkspace: React.FC<StratWorkspaceProps> = ({
  options,
  optionsLoading,
  history,
  theme,
  onExpirationChange,
  onJumpSymbol,
}) => {
  const [legs, setLegs] = useState<StrategyLeg[]>([]);
  const [scenario, setScenario] = useState<StrategyScenario>({
    spotShockPct: 0,
    ivShiftVolPts: 0,
    skewTiltVolPts: 0,
    daysForward: 0,
  });
  const [heatmapMetric, setHeatmapMetric] = useState<RiskHeatmapMetric>('pnl');
  const [seededKey, setSeededKey] = useState('');
  const [includeShares, setIncludeShares] = useState(0);
  const [sentFeedback, setSentFeedback] = useState<string | null>(null);

  const importStrategyToBook = useQuantStore((s) => s.importStrategyToBook);
  const sendStrategyToHedge = useQuantStore((s) => s.sendStrategyToHedge);
  const openLogTradeModal = useQuantStore((s) => s.openLogTradeModal);
  const setWorkspace = useQuantStore((s) => s.setWorkspace);

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');
  const yLeft = getRightYAxisDefaults(theme, 'left');

  const histDailyReturns = useMemo(() => {
    const closes = history.bars.map((b) => b.splitAdjClose);
    return computeLogReturns(closes);
  }, [history.bars]);

  const farExpiration = useMemo(() => {
    if (!options?.expirationDates?.length) return '';
    const idx = options.expirationDates.indexOf(options.selectedExpiration);
    return options.expirationDates[Math.min(options.expirationDates.length - 1, Math.max(0, idx + 2))] ?? options.selectedExpiration;
  }, [options]);

  const [autoPromotedSym, setAutoPromotedSym] = useState('');

  useEffect(() => {
    if (!options || !options.hasOptions || !options.selectedExpiration) return;
    const dte = Math.round(timeToExpiryYears(options.selectedExpiration) * 365);
    if (dte < 7 && autoPromotedSym !== options.symbol) {
      const better = options.expirationDates.find((e) => {
        const d = Math.round(timeToExpiryYears(e) * 365);
        return d >= 21 && d <= 60;
      }) ?? options.expirationDates.find((e) => Math.round(timeToExpiryYears(e) * 365) >= 14);
      setAutoPromotedSym(options.symbol);
      if (better && better !== options.selectedExpiration) {
        onExpirationChange(better);
        return;
      }
    }
    const key = `${options.symbol}:${options.selectedExpiration}`;
    if (seededKey === key) return;
    const initial = buildPresetLegs(
      'iron_condor',
      options.calls,
      options.puts,
      options.selectedExpiration,
      farExpiration,
      options.spot,
      options.riskFreeRate,
      options.dividendYield,
    );
    if (initial.length > 0) {
      setLegs(initial);
      setSeededKey(key);
    }
  }, [options, farExpiration, seededKey, autoPromotedSym, onExpirationChange]);

  const rnd = useMemo(() => {
    if (!options || !options.hasOptions || !options.selectedExpiration) return null;
    try {
      const T = timeToExpiryYears(options.selectedExpiration);
      return computeBreedenLitzenbergerRND(
        options.calls,
        options.puts,
        options.spot,
        T,
        options.riskFreeRate,
        options.dividendYield,
      );
    } catch {
      return null;
    }
  }, [options]);

  const evaluation = useMemo(() => {
    if (!options || !options.hasOptions || legs.length === 0) return null;
    return evaluateStrategy(
      legs,
      options.spot,
      options.riskFreeRate,
      options.dividendYield,
      scenario,
      rnd,
      histDailyReturns,
    );
  }, [options, legs, scenario, rnd, histDailyReturns]);

  const riskSurface = useMemo(() => {
    if (!options || !options.hasOptions || legs.length === 0) return null;
    return buildRiskSurfaceHeatmap(
      legs,
      options.spot,
      options.riskFreeRate,
      options.dividendYield,
      scenario.daysForward,
      heatmapMetric,
    );
  }, [options, legs, scenario.daysForward, heatmapMetric]);

  const payoffOption = useMemo<EChartsCoreOption>(() => {
    if (!evaluation || !options) return {};
    return {
      animation: false,
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 10,
        itemWidth: 10,
        itemHeight: 3,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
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
        formatter: buildTerminalTooltip(
          theme,
          (v, name) => {
            if (typeof v !== 'number') return '—';
            if (name.includes('Density')) return v.toFixed(5);
            return `$${Math.round(v).toLocaleString('en-US')}`;
          },
          (entries) => `Spot ${entries[0]?.axisValueLabel ?? entries[0]?.axisValue ?? ''}`,
        ),
      },
      grid: { left: 50, right: 56, top: 44, bottom: 26 },
      xAxis: {
        type: 'category',
        data: evaluation.spotGrid.map((s) => fmtNum(s, 1)),
        ...xBase,
      },
      yAxis: [
        {
          type: 'value',
          name: 'P&L ($)',
          nameGap: 8,
          nameTextStyle: { color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          ...yRight,
          splitNumber: 4,
        },
        {
          type: 'value',
          name: 'Density',
          nameGap: 8,
          nameTextStyle: { color: t.series[3], fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          ...yLeft,
          splitLine: { show: false },
          splitNumber: 3,
        },
      ],
      series: [
        {
          name: 'Expiry P&L ($)',
          type: 'line',
          yAxisIndex: 0,
          data: evaluation.expiryPnL.map((v) => Number(v.toFixed(0))),
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 2 },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: t.borderStrong, type: 'dashed', width: 1 },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: `T+${scenario.daysForward}d Theo P&L`,
          type: 'line',
          yAxisIndex: 0,
          data: evaluation.theoPnL.map((v) => Number(v.toFixed(0))),
          showSymbol: false,
          lineStyle: { color: t.pos, width: 1.5, type: 'dashed' },
        },
        {
          name: 'BL RND Density',
          type: 'line',
          yAxisIndex: 1,
          data: evaluation.rndDensity.map((v) => Number(v.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: t.series[3], width: 1.2 },
          areaStyle: { color: theme === 'dark' ? 'rgba(34, 184, 207, 0.12)' : 'rgba(14, 116, 144, 0.10)' },
        },
        {
          name: 'EVT-GPD Density',
          type: 'line',
          yAxisIndex: 1,
          data: evaluation.evtDensity.map((v) => Number(v.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: t.neg, width: 1.2, type: 'dotted' },
        },
      ],
    };
  }, [evaluation, options, scenario.daysForward, t, xBase, yRight, yLeft, theme]);

  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!riskSurface) return {};
    const vals = riskSurface.data.map((d) => d[2]);
    const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));
    return {
      animation: false,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: (raw: { data: [number, number, number] }) => {
          const [x, y, v] = raw.data;
          const ivStr = `${riskSurface.ivShifts[y] >= 0 ? '+' : ''}${riskSurface.ivShifts[y]}v`;
          const valStr = Math.abs(v) >= 1000 ? `${v >= 0 ? '' : '-'}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}` : v.toFixed(1);
          return buildTerminalTooltip(
            theme,
            () => valStr,
            () => `Spot ${riskSurface.spots[x]} · IV ${ivStr}`,
          )({ seriesName: heatmapMetric.toUpperCase(), color: v >= 0 ? t.pos : t.neg, value: v });
        },
      },
      grid: { left: 48, right: 14, top: 14, bottom: 52 },
      xAxis: {
        type: 'category',
        data: riskSurface.spots.map(String),
        ...xBase,
        axisLabel: { ...xBase.axisLabel, rotate: 25 },
      },
      yAxis: {
        type: 'category',
        data: riskSurface.ivShifts.map((s) => `${s >= 0 ? '+' : ''}${s}v`),
        ...yLeft,
        splitLine: { show: false },
      },
      visualMap: {
        min: -maxAbs,
        max: maxAbs,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 130,
        textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        inRange: {
          color: getDivergingHeatmapPalette(theme),
        },
      },
      series: [
        {
          type: 'heatmap',
          data: riskSurface.data,
          itemStyle: {
            borderColor: t.bgPanel,
            borderWidth: 1,
          },
          label: {
            show: true,
            fontSize: 9,
            fontFamily: TERMINAL_MONO_STACK,
            color: theme === 'dark' ? '#ECEFF4' : '#0F1218',
            formatter: (params: { data: [number, number, number] }) => {
              const v = params.data[2];
              return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0);
            },
          },
        },
      ],
    };
  }, [riskSurface, heatmapMetric, t, xBase, yLeft, theme]);

  if (optionsLoading) {
    return <TerminalSkeleton label={`Loading live options chain for ${history.meta.symbol}`} />;
  }

  if (!options || !options.hasOptions) {
    return (
      <div className="bg-[var(--bg-seam)] p-px">
        <Panel title={`Strategy Lab — ${history.meta.symbol}`} subtitle="Live Options Chain Unavailable">
          <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
            <div className="text-sm font-medium text-[var(--text-primary)]">
              No active listed options chain returned for{' '}
              <span className="font-mono font-semibold text-[var(--accent-primary)]">{history.meta.symbol}</span>.
            </div>
            <p className="max-w-md text-xs text-[var(--text-muted)]">
              Jump to a liquid optionable symbol to build multi-leg payoffs, run dual RND + EVT tail overlays, and stress second-order Greeks (Vanna, Charm, Vomma).
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
              {OPTIONABLE_PICKS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onJumpSymbol(sym)}
                  className="h-7 rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-3 font-mono text-xs font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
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

  const handleApplyPreset = (preset: PresetKey) => {
    const next = buildPresetLegs(
      preset,
      options.calls,
      options.puts,
      options.selectedExpiration,
      farExpiration,
      options.spot,
      options.riskFreeRate,
      options.dividendYield,
    );
    if (next.length > 0) setLegs(next);
  };

  const handleAddLeg = () => {
    const atmStrike = Math.round(options.spot);
    const closest = options.calls.reduce((best, c) =>
      Math.abs(c.strike - atmStrike) < Math.abs(best.strike - atmStrike) ? c : best,
    options.calls[0]);
    if (!closest) return;
    setLegs((prev) => [
      ...prev,
      {
        id: `leg-${Date.now()}`,
        type: 'call',
        side: 'long',
        strike: closest.strike,
        expiration: options.selectedExpiration,
        quantity: 1,
        entryPrice: Math.max(0.05, closest.mid || closest.lastPrice || 1),
        iv: Math.max(0.05, closest.impliedVolatility || 0.25),
      },
    ]);
  };

  const updateLeg = (id: string, patch: Partial<StrategyLeg>) => {
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const g = evaluation?.greeks;
  const equations: EquationItem[] = [
    {
      label: 'Second-Order Greeks (Vanna & Vomma)',
      latex: '\\mathrm{Vanna} = -\\frac{e^{-qT}\\phi(d_1)d_2}{\\sigma},\\quad \\mathrm{Vomma} = \\mathrm{Vega}\\cdot\\frac{d_1 d_2}{\\sigma}',
      value: g ? `Vanna ${fmtNum(g.vanna, 1)} · Vomma ${fmtNum(g.vomma, 1)}` : '—',
    },
    {
      label: 'Charm (Delta Decay)',
      latex: '\\mathrm{Charm} = \\frac{\\partial \\Delta}{\\partial T}',
      value: g ? `${fmtNum(g.charm, 2)} Δ/day` : '—',
    },
    {
      label: 'Risk-Neutral Probability of Profit',
      latex: '\\mathrm{PoP}_{\\mathbb{Q}} = \\int_{\\Pi(S_T)>0} f_{\\mathrm{BL}}(S_T)\\,dS_T',
      value: evaluation ? fmtPct(evaluation.rnProbProfit, 1) : '—',
    },
  ];

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
      <KpiStrip
        items={[
          { label: 'Net Premium', value: g ? `${g.netPremium >= 0 ? '+' : ''}$${fmtNum(g.netPremium, 0)}` : '—', tone: (g?.netPremium ?? 0) >= 0 ? 'positive' : 'negative', sub: g && g.netPremium >= 0 ? 'Credit' : 'Debit' },
          { label: 'Max Profit / Loss', value: evaluation ? `$${fmtNum(evaluation.maxProfit, 0)} / $${fmtNum(evaluation.maxLoss, 0)}` : '—' },
          { label: 'RN Prob Profit', value: evaluation ? fmtPct(evaluation.rnProbProfit, 1) : '—', tone: 'cyan', sub: evaluation?.breakevens.length ? `BE ${evaluation.breakevens.map((b) => fmtNum(b, 1)).join(', ')}` : '—' },
          { label: 'Delta (shares)', value: fmtNum(g?.delta ?? null, 1), tone: 'amber' },
          { label: '$ Gamma (1%)', value: fmtNum(g?.dollarGamma ?? null, 0), tone: (g?.dollarGamma ?? 0) >= 0 ? 'positive' : 'negative' },
          { label: 'Vega ($/vol pt)', value: fmtNum(g?.vega ?? null, 1) },
          { label: 'Theta ($/day)', value: fmtNum(g?.theta ?? null, 1), tone: (g?.theta ?? 0) >= 0 ? 'positive' : 'negative' },
          { label: 'Vanna / Charm / Vomma', value: g ? `${fmtNum(g.vanna, 0)} / ${fmtNum(g.charm, 1)} / ${fmtNum(g.vomma, 0)}` : '—', sub: '2nd-order' },
        ]}
      />

      {/* Preset Selector & Expiry Control */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] px-3 py-1.5 min-h-[34px]">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)] mr-1">Delta Presets</span>
          {PRESETS.map((pr) => (
            <button
              key={pr.key}
              type="button"
              onClick={() => handleApplyPreset(pr.key)}
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {pr.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--text-secondary)]">
          <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Expiry</span>
          <select
            value={options.selectedExpiration}
            onChange={(e) => onExpirationChange(e.target.value)}
            className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
          >
            {options.expirationDates.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </label>
      </div>

      {/* Multi-Leg Position Builder */}
      <Panel
        title={`Position Builder — ${options.symbol} (Spot ${fmtPrice(options.spot, options.currency)})`}
        subtitle="Edit strike, side, type, qty, entry price or IV live"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)]">
              <span>+Shares:</span>
              <input
                type="number"
                min={0}
                step={50}
                value={includeShares}
                onChange={(e) => setIncludeShares(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                aria-label="Optional underlying shares to include"
                className="h-[22px] w-14 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const count = importStrategyToBook(
                  options.symbol,
                  legs,
                  options.selectedExpiration,
                  options.spot,
                  options.dividendYield,
                  includeShares,
                );
                if (count > 0) {
                  setSentFeedback(`Sent ${count} leg${count > 1 ? 's' : ''}`);
                  setTimeout(() => setSentFeedback(null), 2800);
                }
              }}
              disabled={legs.length === 0}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--series-4)]/50 bg-[var(--accent-cyan-soft)] px-2 text-[10px] font-mono font-medium text-[var(--series-4)] hover:bg-[var(--series-4)] hover:text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Briefcase className="h-3 w-3" />
              {sentFeedback ?? 'Send Strategy to STRESS Book'}
            </button>
            <button
              type="button"
              onClick={() => {
                sendStrategyToHedge(
                  options.symbol,
                  legs,
                  options.spot,
                  legs[0]?.iv ?? 0.28,
                );
              }}
              disabled={legs.length === 0}
              data-testid="strat-to-hedge-btn"
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--pos)]/50 bg-[var(--pos-soft)] px-2 text-[10px] font-mono font-medium text-[var(--pos)] hover:bg-[var(--pos)] hover:text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Activity className="h-3 w-3" />
              Simulate Hedging → HEDGE
            </button>
            <button
              type="button"
              onClick={() => {
                openLogTradeModal({
                  symbol: options.symbol,
                  direction: 'LONG',
                  assetClass: 'OPTION_STRUCTURE',
                  quantity: 1,
                  entryPrice: options.spot > 0 ? Number(options.spot.toFixed(2)) : undefined,
                  sourceWorkspace: 'STRAT',
                  headlineNote: `${legs.length}-leg option structure (${options.selectedExpiration || 'n/a'})`,
                  tags: ['options', 'strat'],
                });
              }}
              disabled={legs.length === 0}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--series-4)]/60 bg-[var(--bg-control)] px-2 text-[10px] font-mono font-medium text-[var(--series-4)] hover:border-[var(--series-4)] disabled:opacity-40 cursor-pointer transition-colors"
            >
              Log → BLOTTER
            </button>
            {sentFeedback && (
              <button
                type="button"
                onClick={() => setWorkspace('STRESS')}
                className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
              >
                Open STRESS →
              </button>
            )}
            <button
              type="button"
              onClick={handleAddLeg}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2 text-[10px] font-mono font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
            >
              <Plus className="h-3 w-3" /> Add Leg
            </button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
            <thead>
              <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                <th className="px-2.5 font-medium">Side</th>
                <th className="px-2.5 font-medium">Type</th>
                <th className="px-2.5 font-medium">Strike</th>
                <th className="px-2.5 font-medium">Expiry</th>
                <th className="px-2.5 font-medium">Qty</th>
                <th className="px-2.5 font-medium">Entry $</th>
                <th className="px-2.5 font-medium">IV %</th>
                <th className="px-2.5 font-medium text-right">Del</th>
              </tr>
            </thead>
            <tbody>
              {legs.map((leg) => (
                <tr key={leg.id} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40">
                  <td className="px-2.5">
                    <select
                      value={leg.side}
                      onChange={(e) => updateLeg(leg.id, { side: e.target.value as 'long' | 'short' })}
                      className={`h-5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] font-semibold focus:outline-none focus:border-[var(--accent-primary)] ${leg.side === 'long' ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}
                    >
                      <option value="long">LONG</option>
                      <option value="short">SHORT</option>
                    </select>
                  </td>
                  <td className="px-2.5">
                    <select
                      value={leg.type}
                      onChange={(e) => updateLeg(leg.id, { type: e.target.value as 'call' | 'put' })}
                      className="h-5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                      <option value="call">CALL</option>
                      <option value="put">PUT</option>
                    </select>
                  </td>
                  <td className="px-2.5">
                    <input
                      type="number"
                      step="0.5"
                      value={leg.strike}
                      onChange={(e) => updateLeg(leg.id, { strike: Math.max(0.5, Number(e.target.value)) })}
                      className="h-5 w-20 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </td>
                  <td className="px-2.5">
                    <select
                      value={leg.expiration}
                      onChange={(e) => updateLeg(leg.id, { expiration: e.target.value })}
                      className="h-5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                      {options.expirationDates.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2.5">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={leg.quantity}
                      onChange={(e) => updateLeg(leg.id, { quantity: Math.max(1, Math.round(Number(e.target.value))) })}
                      className="h-5 w-14 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </td>
                  <td className="px-2.5">
                    <input
                      type="number"
                      step="0.05"
                      value={Number(leg.entryPrice.toFixed(2))}
                      onChange={(e) => updateLeg(leg.id, { entryPrice: Math.max(0.01, Number(e.target.value)) })}
                      className="h-5 w-16 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </td>
                  <td className="px-2.5">
                    <input
                      type="number"
                      step="0.5"
                      value={Number((leg.iv * 100).toFixed(1))}
                      onChange={(e) => updateLeg(leg.id, { iv: Math.max(0.02, Number(e.target.value) / 100) })}
                      className="h-5 w-16 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </td>
                  <td className="px-2.5 text-right">
                    <button
                      type="button"
                      aria-label="Remove leg"
                      onClick={() => setLegs((prev) => prev.filter((l) => l.id !== leg.id))}
                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Scenario Shock Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[var(--bg-seam)]">
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2 font-mono text-[10px]">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Spot Shock (%)</span>
            <span className="tabular-nums font-medium text-[var(--accent-primary)]">{scenario.spotShockPct >= 0 ? '+' : ''}{scenario.spotShockPct}%</span>
          </div>
          <input
            type="range" min={-30} max={30} step={1}
            value={scenario.spotShockPct}
            onChange={(e) => setScenario((s) => ({ ...s, spotShockPct: Number(e.target.value) }))}
            className="w-full cursor-pointer"
          />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2 font-mono text-[10px]">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Parallel IV Shift</span>
            <span className="tabular-nums font-medium text-[var(--series-4)]">{scenario.ivShiftVolPts >= 0 ? '+' : ''}{scenario.ivShiftVolPts}v</span>
          </div>
          <input
            type="range" min={-20} max={20} step={1}
            value={scenario.ivShiftVolPts}
            onChange={(e) => setScenario((s) => ({ ...s, ivShiftVolPts: Number(e.target.value) }))}
            className="w-full cursor-pointer"
          />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2 font-mono text-[10px]">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Skew Tilt (Put−Call)</span>
            <span className="tabular-nums font-medium text-[var(--neg)]">{scenario.skewTiltVolPts >= 0 ? '+' : ''}{scenario.skewTiltVolPts}v</span>
          </div>
          <input
            type="range" min={-15} max={15} step={1}
            value={scenario.skewTiltVolPts}
            onChange={(e) => setScenario((s) => ({ ...s, skewTiltVolPts: Number(e.target.value) }))}
            className="w-full cursor-pointer"
          />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2 font-mono text-[10px]">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Days Forward (T+N)</span>
            <span className="tabular-nums font-medium text-[var(--pos)]">T+{scenario.daysForward}d</span>
          </div>
          <input
            type="range" min={0} max={45} step={1}
            value={scenario.daysForward}
            onChange={(e) => setScenario((s) => ({ ...s, daysForward: Number(e.target.value) }))}
            className="w-full cursor-pointer"
          />
        </label>
      </div>

      {/* Payoff & Risk Surface Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
        <Panel
          className="xl:col-span-7"
          title="Payoff & Dual-Density Overlay"
          subtitle="Expiry & T+N theo P&L vs. Breeden-Litzenberger RND & EVT-GPD horizon density"
        >
          <SyncedChart option={payoffOption} height={380} testId="strat-payoff-chart" />
          <EquationDrawer equations={equations} />
        </Panel>

        <Panel
          className="xl:col-span-5"
          title="2D Spot × IV Risk Surface Heatmap"
          subtitle={`T+${scenario.daysForward}d sensitivity matrix`}
          actions={
            <SegmentedControl
              size="xs"
              options={HEATMAP_METRICS}
              value={heatmapMetric}
              onChange={setHeatmapMetric}
              ariaLabel="Risk surface metric"
            />
          }
        >
          <SyncedChart option={heatmapOption} height={380} testId="strat-heatmap-chart" />
        </Panel>
      </div>
    </div>
  );
};
