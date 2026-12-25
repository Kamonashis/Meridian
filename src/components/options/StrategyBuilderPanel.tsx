import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import type { OptionsResponse, ThemeMode } from '../../lib/quant/types';
import {
  buildPresetLegs,
  evaluateStrategyPayoff,
  type StrategyLeg,
  type StrategyPresetId,
} from '../../lib/quant/strategy-builder';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel, ToggleChip } from '../terminal/Panel';
import { fmtNum, fmtPct, fmtPrice } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface StrategyBuilderPanelProps {
  options: OptionsResponse;
  theme: ThemeMode;
  legs: StrategyLeg[];
  onLegsChange: (legs: StrategyLeg[]) => void;
}

const PRESETS: { id: StrategyPresetId; label: string }[] = [
  { id: 'long_call', label: 'Long Call' },
  { id: 'long_put', label: 'Long Put' },
  { id: 'straddle', label: 'Straddle' },
  { id: 'strangle', label: 'Strangle' },
  { id: 'bull_call_spread', label: 'Bull Call' },
  { id: 'bear_put_spread', label: 'Bear Put' },
  { id: 'iron_condor', label: 'Iron Condor' },
  { id: 'butterfly', label: 'Butterfly' },
];

function fmtSignedDollar(v: number | null): string {
  if (v === null) return 'Unlimited';
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  const abs = Math.abs(v);
  if (abs >= 10000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

export const StrategyBuilderPanel: React.FC<StrategyBuilderPanelProps> = ({
  options,
  theme,
  legs,
  onLegsChange,
}) => {
  const [daysPassed, setDaysPassed] = useState(0);
  const [ivShockPts, setIvShockPts] = useState(0);
  const [rangePct, setRangePct] = useState(20);
  const [activePreset, setActivePreset] = useState<StrategyPresetId | null>('iron_condor');

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);

  const evalResult = useMemo(
    () =>
      evaluateStrategyPayoff(legs, options.spot, options.riskFreeRate, options.dividendYield, {
        daysPassed,
        ivShockPts,
        rangePct,
        steps: 121,
      }),
    [legs, options.spot, options.riskFreeRate, options.dividendYield, daysPassed, ivShockPts, rangePct],
  );

  const applyPreset = (preset: StrategyPresetId) => {
    setActivePreset(preset);
    setDaysPassed(0);
    setIvShockPts(0);
    onLegsChange(
      buildPresetLegs(
        preset,
        options.spot,
        options.selectedExpiration,
        options.calls,
        options.puts,
        options.riskFreeRate,
        options.dividendYield,
      ),
    );
  };

  const updateLeg = (id: string, patch: Partial<StrategyLeg>) => {
    setActivePreset(null);
    onLegsChange(legs.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const removeLeg = (id: string) => {
    setActivePreset(null);
    onLegsChange(legs.filter((l) => l.id !== id));
  };

  const addBlankLeg = () => {
    if (legs.length >= 8) return;
    setActivePreset(null);
    const atmStrike = options.calls.reduce(
      (best, c) => (Math.abs(c.strike - options.spot) < Math.abs(best - options.spot) ? c.strike : best),
      options.spot,
    );
    const match = options.calls.find((c) => c.strike === atmStrike);
    onLegsChange([
      ...legs,
      {
        id: `leg-custom-${Date.now()}-${legs.length}`,
        type: 'call',
        side: 'buy',
        qty: 1,
        strike: atmStrike,
        expiration: options.selectedExpiration,
        premium: Number(Math.max(0.1, match?.mid || match?.lastPrice || 1).toFixed(2)),
        iv: match && match.impliedVolatility > 0.02 ? match.impliedVolatility : 0.25,
      },
    ]);
  };

  const payoffOption = useMemo<EChartsCoreOption>(() => {
    if (evalResult.spots.length === 0) return {};
    const labels = evalResult.spots.map((s) => fmtNum(s, s < 20 ? 2 : 1));
    const spotIdx = evalResult.spots.reduce(
      (bestIdx, s, i, arr) => (Math.abs(s - options.spot) < Math.abs(arr[bestIdx] - options.spot) ? i : bestIdx),
      0,
    );

    const markLines: Record<string, unknown>[] = [
      { yAxis: 0, lineStyle: { color: t.borderStrong, width: 1 }, label: { show: false } },
      {
        xAxis: spotIdx,
        lineStyle: { color: t.accentPrimary, width: 1.2, type: 'dashed' },
        label: {
          show: true,
          position: 'insideEndTop',
          color: t.accentPrimary,
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          formatter: () => `SPOT ${fmtPrice(options.spot, options.currency)}`,
        },
      },
    ];

    evalResult.breakevens.slice(0, 4).forEach((be) => {
      const beIdx = evalResult.spots.reduce(
        (bestIdx, s, i, arr) => (Math.abs(s - be) < Math.abs(arr[bestIdx] - be) ? i : bestIdx),
        0,
      );
      markLines.push({
        xAxis: beIdx,
        lineStyle: { color: t.series[3], width: 1, type: 'dotted' },
        label: {
          show: true,
          position: 'insideStartBottom',
          color: t.series[3],
          fontSize: 9,
          fontFamily: TERMINAL_MONO_STACK,
          formatter: () => `BE ${fmtNum(be, 1)}`,
        },
      });
    });

    const expiryData = evalResult.expiryPnL.map((v) => Number(v.toFixed(2)));
    const expiryProfitArea = expiryData.map((v) => (v > 0 ? v : 0));
    const expiryLossArea = expiryData.map((v) => (v < 0 ? v : 0));
    const expiryLabel = `At Expiry (${evalResult.minDaysToExpiry}d)`;
    const currentLabel = `T+${daysPassed}d${ivShockPts !== 0 ? ` · ${ivShockPts > 0 ? '+' : ''}${ivShockPts}v` : ''}`;

    return {
      animation: false,
      legend: {
        top: 4,
        left: 10,
        data: [expiryLabel, currentLabel],
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        itemWidth: 12,
        itemHeight: 3,
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: (raw: unknown) => {
          const base = buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtSignedDollar(v) : '—'));
          const arr = Array.isArray(raw) ? raw : [raw];
          const filtered = arr.filter((e) => {
            const name = (e as { seriesName?: string } | null)?.seriesName ?? '';
            return !name.startsWith('_');
          });
          return base(filtered as Parameters<typeof base>[0]);
        },
      },
      grid: { left: 16, right: 62, top: 32, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
        ...xDefaults,
      },
      yAxis: {
        type: 'value',
        ...yRight,
        splitNumber: 4,
        axisLabel: {
          ...yRight.axisLabel,
          formatter: (v: number) => fmtSignedDollar(v),
        },
      },
      series: [
        {
          name: '_profitFill',
          type: 'line',
          data: expiryProfitArea,
          showSymbol: false,
          silent: true,
          tooltip: { show: false },
          lineStyle: { width: 0, opacity: 0 },
          areaStyle: { color: t.pos, opacity: 0.16, origin: 0 },
          z: 1,
        },
        {
          name: '_lossFill',
          type: 'line',
          data: expiryLossArea,
          showSymbol: false,
          silent: true,
          tooltip: { show: false },
          lineStyle: { width: 0, opacity: 0 },
          areaStyle: { color: t.neg, opacity: 0.16, origin: 0 },
          z: 1,
        },
        {
          name: expiryLabel,
          type: 'line',
          data: expiryData,
          showSymbol: false,
          lineStyle: { color: t.textPrimary, width: 2 },
          itemStyle: { color: t.textPrimary },
          z: 3,
          markLine: {
            silent: true,
            symbol: 'none',
            animation: false,
            data: markLines,
          },
        },
        {
          name: currentLabel,
          type: 'line',
          data: evalResult.currentPnL.map((v) => Number(v.toFixed(2))),
          showSymbol: false,
          lineStyle: { color: t.accentPrimary, width: 1.5, type: 'dashed' },
          itemStyle: { color: t.accentPrimary },
          z: 4,
        },
      ],
    };
  }, [evalResult, options.spot, options.currency, daysPassed, ivShockPts, t, xDefaults, yRight, theme]);

  return (
    <Panel
      title="Multi-Leg Strategy Payoff & Greeks Builder"
      subtitle={`${legs.length}/8 legs · interactive expiration & T+${daysPassed}d Black-Scholes scenario P&L`}
      noPad
      actions={
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map((p) => (
            <ToggleChip key={p.id} active={activePreset === p.id} onClick={() => applyPreset(p.id)}>
              {p.label}
            </ToggleChip>
          ))}
          <button
            type="button"
            onClick={addBlankLeg}
            disabled={legs.length >= 8}
            className="h-[22px] rounded-[2px] border border-[var(--accent-primary)]/70 bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer"
          >
            + Leg
          </button>
          <button
            type="button"
            onClick={() => {
              setActivePreset(null);
              onLegsChange([]);
            }}
            className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-muted)] hover:text-[var(--neg)] hover:border-[var(--neg)] cursor-pointer"
          >
            Clear
          </button>
        </div>
      }
    >
      {/* Strategy Metrics & Portfolio Greeks Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-10 gap-px bg-[var(--bg-seam)] border-b border-[var(--border-subtle)]">
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">
            {evalResult.netDebit >= 0 ? 'Net Debit' : 'Net Credit'}
          </div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold ${evalResult.netDebit >= 0 ? 'text-[var(--text-primary)]' : 'text-[var(--pos)]'}`}>
            {fmtSignedDollar(-evalResult.netDebit)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Max Profit</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--pos)]">{fmtSignedDollar(evalResult.maxProfit)}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Max Loss</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--neg)]">{fmtSignedDollar(evalResult.maxLoss)}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">PoP (LN)</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--series-4)]">
            {evalResult.probabilityOfProfit !== null ? fmtPct(evalResult.probabilityOfProfit, 1) : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Breakeven</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold truncate text-[var(--text-primary)]">
            {evalResult.breakevens.length > 0 ? evalResult.breakevens.map((b) => fmtNum(b, 1)).join(' / ') : '—'}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Δ (sh)</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--text-primary)]">{fmtNum(evalResult.greeks.delta, 1)}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Γ (sh/$)</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--text-primary)]">{fmtNum(evalResult.greeks.gamma, 2)}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Θ ($/d)</div>
          <div className={`font-mono tabular-nums text-[11px] font-semibold ${evalResult.greeks.theta >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
            {fmtSignedDollar(evalResult.greeks.theta)}
          </div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono tracking-[0.05em] text-[var(--text-muted)]">ν ($/1v)</div>
          <div className="font-mono tabular-nums text-[11px] font-semibold text-[var(--text-primary)]">{fmtSignedDollar(evalResult.greeks.vega)}</div>
        </div>
        <div className="bg-[var(--bg-elevated)]/40 px-2.5 py-1.5">
          <div className="text-[9px] font-mono uppercase tracking-[0.05em] text-[var(--text-muted)]">Vanna / Charm</div>
          <div className="font-mono tabular-nums text-[10px] font-semibold truncate text-[var(--text-secondary)]">
            {fmtNum(evalResult.greeks.vanna, 1)} / {fmtNum(evalResult.greeks.charm, 1)}
          </div>
        </div>
      </div>

      {/* Main Split: Leg Matrix & Scenario Sliders + Payoff Curve */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
        <div className="xl:col-span-5 bg-[var(--bg-panel)] flex flex-col">
          <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/25 font-mono text-[10px]">
            <label className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] uppercase">T+{daysPassed}d</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, evalResult.minDaysToExpiry)}
                value={daysPassed}
                onChange={(e) => setDaysPassed(Number(e.target.value))}
                className="w-[72px] accent-[var(--accent-primary)]"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] uppercase">IV {ivShockPts >= 0 ? '+' : ''}{ivShockPts}v</span>
              <input
                type="range"
                min={-25}
                max={25}
                value={ivShockPts}
                onChange={(e) => setIvShockPts(Number(e.target.value))}
                className="w-[72px] accent-[var(--series-4)]"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] uppercase">±{rangePct}%</span>
              <input
                type="range"
                min={8}
                max={50}
                value={rangePct}
                onChange={(e) => setRangePct(Number(e.target.value))}
                className="w-[62px] accent-[var(--text-secondary)]"
              />
            </label>
          </div>

          <div className="overflow-x-auto flex-1">
            {legs.length === 0 ? (
              <div className="p-6 text-center font-mono text-[10px] text-[var(--text-muted)]">
                Pick a preset above or click <span className="font-semibold text-[var(--text-primary)]">B / S</span> on any row in the Options Chain.
              </div>
            ) : (
              <table className="w-full border-collapse font-mono text-[10px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[9px] uppercase text-[var(--text-muted)]">
                    <th className="px-2 py-1.5 text-left">Side</th>
                    <th className="px-1.5 py-1.5 text-left">Type</th>
                    <th className="px-1.5 py-1.5 text-right">Qty</th>
                    <th className="px-1.5 py-1.5 text-right">Strike</th>
                    <th className="px-1.5 py-1.5 text-right">Prem $</th>
                    <th className="px-1.5 py-1.5 text-right">IV %</th>
                    <th className="px-1.5 py-1.5"></th>
                  </tr>
                </thead>
                <tbody>
                  {legs.map((leg) => (
                    <tr key={leg.id} className="border-b border-[var(--border-subtle)]/60">
                      <td className="px-2 py-1">
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { side: leg.side === 'buy' ? 'sell' : 'buy' })}
                          className={`px-1.5 py-0.5 rounded-[2px] text-[9px] font-bold cursor-pointer ${
                            leg.side === 'buy'
                              ? 'bg-[var(--pos)]/20 text-[var(--pos)]'
                              : 'bg-[var(--neg)]/20 text-[var(--neg)]'
                          }`}
                        >
                          {leg.side === 'buy' ? 'BUY' : 'SELL'}
                        </button>
                      </td>
                      <td className="px-1.5 py-1">
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { type: leg.type === 'call' ? 'put' : 'call' })}
                          className="px-1.5 py-0.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[9px] font-semibold text-[var(--text-primary)] cursor-pointer"
                        >
                          {leg.type.toUpperCase()}
                        </button>
                      </td>
                      <td className="px-1.5 py-1 text-right">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={leg.qty}
                          onChange={(e) => updateLeg(leg.id, { qty: Math.max(1, Number(e.target.value) || 1) })}
                          className="w-[40px] h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-right text-[10px] text-[var(--text-primary)]"
                        />
                      </td>
                      <td className="px-1.5 py-1 text-right">
                        <input
                          type="number"
                          step={0.5}
                          value={leg.strike}
                          onChange={(e) => updateLeg(leg.id, { strike: Math.max(0.5, Number(e.target.value) || leg.strike) })}
                          className="w-[62px] h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-right text-[10px] text-[var(--text-primary)]"
                        />
                      </td>
                      <td className="px-1.5 py-1 text-right">
                        <input
                          type="number"
                          step={0.05}
                          min={0.01}
                          value={leg.premium}
                          onChange={(e) => updateLeg(leg.id, { premium: Math.max(0.01, Number(e.target.value) || 0.01) })}
                          className="w-[54px] h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-right text-[10px] text-[var(--text-primary)]"
                        />
                      </td>
                      <td className="px-1.5 py-1 text-right">
                        <input
                          type="number"
                          step={1}
                          min={1}
                          max={400}
                          value={Math.round(leg.iv * 100)}
                          onChange={(e) => updateLeg(leg.id, { iv: Math.max(0.01, (Number(e.target.value) || 25) / 100) })}
                          className="w-[44px] h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-right text-[10px] text-[var(--text-primary)]"
                        />
                      </td>
                      <td className="px-1.5 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => removeLeg(leg.id)}
                          aria-label="Remove leg"
                          className="text-[var(--text-muted)] hover:text-[var(--neg)] font-bold cursor-pointer px-1"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="xl:col-span-7 bg-[var(--bg-panel)]">
          <SyncedChart
            option={payoffOption}
            height={300}
            theme={theme}
            testId="opt-strategy-payoff-chart"
            exportTitle={`Strategy Payoff — ${options.symbol}`}
            emptyMessage={legs.length > 0 ? undefined : 'Add at least one option leg to plot expiration and T+0 payoff curves.'}
          />
        </div>
      </div>
    </Panel>
  );
};
