import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { Briefcase, Plus, Trash2 } from 'lucide-react';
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
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, fmtPrice, getChartPalette } from '../../lib/format';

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
  const setWorkspace = useQuantStore((s) => s.setWorkspace);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

  const histDailyReturns = useMemo(() => {
    const closes = history.bars.map((b) => b.splitAdjClose);
    return computeLogReturns(closes);
  }, [history.bars]);

  const farExpiration = useMemo(() => {
    if (!options?.expirationDates?.length) return '';
    const idx = options.expirationDates.indexOf(options.selectedExpiration);
    return options.expirationDates[Math.min(options.expirationDates.length - 1, Math.max(0, idx + 2))] ?? options.selectedExpiration;
  }, [options]);

  // Track whether we auto-promoted a 0DTE expiry so user can still pick 0DTE manually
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
      legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: { ...tooltip, trigger: 'axis' },
      grid: { left: 58, right: 54, top: 44, bottom: 28 },
      xAxis: {
        type: 'category',
        data: evaluation.spotGrid.map((s) => fmtNum(s, 1)),
        ...axis,
      },
      yAxis: [
        {
          type: 'value',
          name: 'P&L ($)',
          nameTextStyle: { color: p.amber, fontSize: 9 },
          ...axis,
          splitNumber: 4,
        },
        {
          type: 'value',
          name: 'Density',
          nameTextStyle: { color: p.cyan, fontSize: 9 },
          ...axis,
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
          lineStyle: { color: p.amber, width: 2 },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: p.slate, type: 'dashed', width: 1 },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: `T+${scenario.daysForward}d Theo P&L`,
          type: 'line',
          yAxisIndex: 0,
          data: evaluation.theoPnL.map((v) => Number(v.toFixed(0))),
          showSymbol: false,
          lineStyle: { color: p.emerald, width: 1.5, type: 'dashed' },
        },
        {
          name: 'BL RND Density',
          type: 'line',
          yAxisIndex: 1,
          data: evaluation.rndDensity.map((v) => Number(v.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: p.cyan, width: 1.2 },
          areaStyle: { color: theme === 'dark' ? 'rgba(6, 182, 212, 0.14)' : 'rgba(14, 116, 144, 0.12)' },
        },
        {
          name: 'EVT-GPD Density',
          type: 'line',
          yAxisIndex: 1,
          data: evaluation.evtDensity.map((v) => Number(v.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: p.rose, width: 1.2, type: 'dotted' },
        },
      ],
    };
  }, [evaluation, options, scenario.daysForward, p, axis, tooltip, theme]);

  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!riskSurface) return {};
    const vals = riskSurface.data.map((d) => d[2]);
    const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));
    return {
      animation: false,
      tooltip: {
        ...tooltip,
        position: 'top',
        formatter: (params: { data: [number, number, number] }) => {
          const [x, y, v] = params.data;
          return `Spot ${riskSurface.spots[x]} · IV ${riskSurface.ivShifts[y] >= 0 ? '+' : ''}${riskSurface.ivShifts[y]}v<br/>${heatmapMetric.toUpperCase()}: <b>${v.toFixed(1)}</b>`;
        },
      },
      grid: { left: 52, right: 16, top: 14, bottom: 52 },
      xAxis: { type: 'category', data: riskSurface.spots.map(String), ...axis, axisLabel: { ...axis.axisLabel, rotate: 25 } },
      yAxis: {
        type: 'category',
        data: riskSurface.ivShifts.map((s) => `${s >= 0 ? '+' : ''}${s}v`),
        ...axis,
      },
      visualMap: {
        min: -maxAbs,
        max: maxAbs,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 120,
        textStyle: { color: p.axis, fontSize: 9 },
        inRange: {
          color: theme === 'dark'
            ? ['#be123c', '#1e293b', '#059669']
            : ['#dc2626', '#f1f5f9', '#047857'],
        },
      },
      series: [
        {
          type: 'heatmap',
          data: riskSurface.data,
          label: {
            show: true,
            fontSize: 9,
            fontFamily: 'JetBrains Mono, monospace',
            color: theme === 'dark' ? '#eef2f7' : '#0f172a',
            formatter: (params: { data: [number, number, number] }) => {
              const v = params.data[2];
              return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0);
            },
          },
        },
      ],
    };
  }, [riskSurface, heatmapMetric, p, axis, tooltip, theme]);

  if (optionsLoading) {
    return (
      <div className="p-8 text-center font-mono text-xs t-text-muted">
        Loading live options chain for {history.meta.symbol}...
      </div>
    );
  }

  if (!options || !options.hasOptions) {
    return (
      <div className="p-4">
        <Panel title={`Strategy Lab — ${history.meta.symbol}`} subtitle="Live Options Chain Unavailable">
          <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
            <div className="text-sm font-medium t-text">
              No active listed options chain returned for <span className="num font-bold text-[var(--accent-amber)]">{history.meta.symbol}</span>.
            </div>
            <p className="max-w-md text-xs t-text-muted">
              Jump to a liquid optionable symbol to build multi-leg payoffs, run dual RND + EVT tail overlays, and stress second-order Greeks (Vanna, Charm, Vomma).
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {OPTIONABLE_PICKS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onJumpSymbol(sym)}
                  className="num rounded border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-amber)] hover:bg-[var(--accent-amber)] hover:text-slate-950 cursor-pointer"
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
    <div className="flex flex-col min-w-0">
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

      <div className="p-2 flex flex-col gap-2">
        {/* Preset Selector & Expiry Control */}
        <div className="flex flex-wrap items-center justify-between gap-2 border t-border t-surface px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-mono t-text-muted uppercase">Delta Presets:</span>
            {PRESETS.map((pr) => (
              <button
                key={pr.key}
                type="button"
                onClick={() => handleApplyPreset(pr.key)}
                className="num rounded-sm border t-border t-surface-alt px-2 py-0.5 text-[10px] t-text hover:border-[var(--accent-amber)] hover:text-[var(--accent-amber)] cursor-pointer"
              >
                {pr.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[10px] font-mono t-text-secondary">
            <span>Expiry:</span>
            <select
              value={options.selectedExpiration}
              onChange={(e) => onExpirationChange(e.target.value)}
              className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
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
              <label className="flex items-center gap-1 text-[10px] font-mono t-text-muted">
                <span>+Shares:</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={includeShares}
                  onChange={(e) => setIncludeShares(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  aria-label="Optional underlying shares to include"
                  className="num w-14 rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text"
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
                className="flex items-center gap-1 rounded-sm border border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-slate-950 disabled:opacity-40 cursor-pointer transition-colors"
              >
                <Briefcase className="h-3 w-3" />
                {sentFeedback ?? 'Send Strategy to STRESS Book'}
              </button>
              {sentFeedback && (
                <button
                  type="button"
                  onClick={() => setWorkspace('STRESS')}
                  className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] text-[var(--accent-amber)] hover:border-[var(--accent-amber)] cursor-pointer"
                >
                  Open STRESS →
                </button>
              )}
              <button
                type="button"
                onClick={handleAddLeg}
                className="flex items-center gap-1 rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-amber)] cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Add Leg
              </button>
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono">
              <thead>
                <tr className="border-b t-border t-surface-alt t-text-muted">
                  <th className="px-2 py-1">Side</th>
                  <th className="px-2 py-1">Type</th>
                  <th className="px-2 py-1">Strike</th>
                  <th className="px-2 py-1">Expiry</th>
                  <th className="px-2 py-1">Qty</th>
                  <th className="px-2 py-1">Entry $</th>
                  <th className="px-2 py-1">IV %</th>
                  <th className="px-2 py-1 text-right">Del</th>
                </tr>
              </thead>
              <tbody>
                {legs.map((leg) => (
                  <tr key={leg.id} className="border-b t-border last:border-b-0">
                    <td className="px-2 py-1">
                      <select
                        value={leg.side}
                        onChange={(e) => updateLeg(leg.id, { side: e.target.value as 'long' | 'short' })}
                        className={`rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] font-semibold ${leg.side === 'long' ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}
                      >
                        <option value="long">LONG</option>
                        <option value="short">SHORT</option>
                      </select>
                    </td>
                    <td className="px-2 py-1">
                      <select
                        value={leg.type}
                        onChange={(e) => updateLeg(leg.id, { type: e.target.value as 'call' | 'put' })}
                        className="rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      >
                        <option value="call">CALL</option>
                        <option value="put">PUT</option>
                      </select>
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        step="0.5"
                        value={leg.strike}
                        onChange={(e) => updateLeg(leg.id, { strike: Math.max(0.5, Number(e.target.value)) })}
                        className="num w-20 rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <select
                        value={leg.expiration}
                        onChange={(e) => updateLeg(leg.id, { expiration: e.target.value })}
                        className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      >
                        {options.expirationDates.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={leg.quantity}
                        onChange={(e) => updateLeg(leg.id, { quantity: Math.max(1, Math.round(Number(e.target.value))) })}
                        className="num w-14 rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        step="0.05"
                        value={Number(leg.entryPrice.toFixed(2))}
                        onChange={(e) => updateLeg(leg.id, { entryPrice: Math.max(0.01, Number(e.target.value)) })}
                        className="num w-16 rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        step="0.5"
                        value={Number((leg.iv * 100).toFixed(1))}
                        onChange={(e) => updateLeg(leg.id, { iv: Math.max(0.02, Number(e.target.value) / 100) })}
                        className="num w-16 rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text"
                      />
                    </td>
                    <td className="px-2 py-1 text-right">
                      <button
                        type="button"
                        aria-label="Remove leg"
                        onClick={() => setLegs((prev) => prev.filter((l) => l.id !== leg.id))}
                        className="p-1 t-text-muted hover:text-[var(--accent-rose)] cursor-pointer"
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 border t-border t-surface px-3 py-2 font-mono text-[10px]">
          <label className="flex flex-col gap-1">
            <div className="flex justify-between">
              <span className="t-text-muted">Spot Shock (%)</span>
              <span className="num text-[var(--accent-amber)]">{scenario.spotShockPct >= 0 ? '+' : ''}{scenario.spotShockPct}%</span>
            </div>
            <input
              type="range" min={-30} max={30} step={1}
              value={scenario.spotShockPct}
              onChange={(e) => setScenario((s) => ({ ...s, spotShockPct: Number(e.target.value) }))}
              className="accent-[var(--accent-amber)] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <div className="flex justify-between">
              <span className="t-text-muted">Parallel IV Shift</span>
              <span className="num text-[var(--accent-cyan)]">{scenario.ivShiftVolPts >= 0 ? '+' : ''}{scenario.ivShiftVolPts}v</span>
            </div>
            <input
              type="range" min={-20} max={20} step={1}
              value={scenario.ivShiftVolPts}
              onChange={(e) => setScenario((s) => ({ ...s, ivShiftVolPts: Number(e.target.value) }))}
              className="accent-[var(--accent-cyan)] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <div className="flex justify-between">
              <span className="t-text-muted">Skew Tilt (Put−Call)</span>
              <span className="num text-[var(--accent-rose)]">{scenario.skewTiltVolPts >= 0 ? '+' : ''}{scenario.skewTiltVolPts}v</span>
            </div>
            <input
              type="range" min={-15} max={15} step={1}
              value={scenario.skewTiltVolPts}
              onChange={(e) => setScenario((s) => ({ ...s, skewTiltVolPts: Number(e.target.value) }))}
              className="accent-[var(--accent-rose)] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <div className="flex justify-between">
              <span className="t-text-muted">Days Forward (T+N)</span>
              <span className="num text-[var(--accent-emerald)]">T+{scenario.daysForward}d</span>
            </div>
            <input
              type="range" min={0} max={45} step={1}
              value={scenario.daysForward}
              onChange={(e) => setScenario((s) => ({ ...s, daysForward: Number(e.target.value) }))}
              className="accent-[var(--accent-emerald)] cursor-pointer"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel
            title="Payoff & Dual-Density Overlay"
            subtitle="Expiry & T+N theo P&L vs. Breeden-Litzenberger RND & EVT-GPD horizon density"
          >
            <SyncedChart option={payoffOption} height={270} testId="strat-payoff-chart" />
            <EquationDrawer equations={equations} />
          </Panel>

          <Panel
            title="2D Spot × IV Risk Surface Heatmap"
            subtitle={`T+${scenario.daysForward}d sensitivity matrix`}
            actions={
              <div className="flex items-center gap-1">
                {(['pnl', 'delta', 'gamma', 'vanna'] as RiskHeatmapMetric[]).map((m) => (
                  <ToggleChip key={m} active={heatmapMetric === m} onClick={() => setHeatmapMetric(m)}>
                    {m.toUpperCase()}
                  </ToggleChip>
                ))}
              </div>
            }
          >
            <SyncedChart option={heatmapOption} height={270} testId="strat-heatmap-chart" />
          </Panel>
        </div>
      </div>
    </div>
  );
};
