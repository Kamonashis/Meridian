import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, HistoryResponse, OptionsResponse, ThemeMode } from '../../lib/quant/types';
import {
  computeBreedenLitzenbergerRND,
  computeGEXAndSkew,
  timeToExpiryYears,
} from '../../lib/quant/options';
import { closeToCloseVol } from '../../lib/quant/volatility';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { DataBadge } from '../terminal/DataBadge';
import { EarningsCalibrationStrip } from '../terminal/EarningsCalibrationStrip';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { baseAxisStyle, baseTooltipStyle, fmtCompact, fmtNum, fmtPct, fmtPrice, getChartPalette } from '../../lib/format';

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
  const quantContext = useQuantStore((s) => s.quantContext);

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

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

    return { spot, exp, T, r, q, gex, rnd, term };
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
  const expColors = [p.amber, p.cyan, p.rose];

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
        });
      }
    });

    return {
      animation: false,
      legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—'),
      },
      grid: { left: 50, right: 16, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: strikeList.map((k) => `${((k / analysis.spot) * 100).toFixed(0)}% ($${fmtNum(k, 0)})`),
        ...axis,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series,
    };
  }, [activeExps, options, analysis, showCallsSmile, showPutsSmile, p, axis, tooltip]);

  const termOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    return {
      animation: false,
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtPct(v, 2) : '—'),
      },
      grid: { left: 48, right: 20, top: 24, bottom: 26 },
      xAxis: { type: 'category', data: analysis.term.map((t) => `${t.days}d`), ...axis },
      yAxis: {
        type: 'value',
        scale: true,
        ...axis,
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series: [
        {
          name: 'ATM IV',
          type: 'line',
          data: analysis.term.map((t) => t.atmIV),
          symbolSize: 6,
          lineStyle: { color: p.cyan, width: 1.8 },
          itemStyle: { color: p.cyan },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { position: 'insideEndTop', color: p.amber, fontSize: 9, formatter: () => `RV21 ${fmtPct(rv21, 1)}` },
            lineStyle: { color: p.amber, type: 'dashed', width: 1.2 },
            data: [{ yAxis: rv21 }],
          },
        },
      ],
    };
  }, [analysis, rv21, p, axis, tooltip]);

  const gexOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    const filtered = analysis.gex.rows.filter((r) => r.strike >= analysis.spot * 0.72 && r.strike <= analysis.spot * 1.28);
    return {
      animation: false,
      legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: {
        ...tooltip,
        trigger: 'axis',
        valueFormatter: (v: unknown) => (typeof v === 'number' ? `$${fmtNum(v, 2)}M` : '—'),
      },
      grid: { left: 56, right: 54, top: 44, bottom: 26 },
      xAxis: { type: 'category', data: filtered.map((r) => fmtNum(r.strike, 1)), ...axis },
      yAxis: [
        { type: 'value', name: 'GEX $M', nameTextStyle: { color: p.axis, fontSize: 9 }, ...axis, splitNumber: 3 },
        { type: 'value', name: 'Cum $M', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis, splitLine: { show: false }, splitNumber: 3 },
      ],
      series: [
        {
          name: 'Net Dealer GEX ($M)',
          type: 'bar',
          yAxisIndex: 0,
          data: filtered.map((r) => ({
            value: Number(r.netGEX.toFixed(3)),
            itemStyle: { color: r.netGEX >= 0 ? p.emerald : p.rose },
          })),
        },
        {
          name: 'Cumulative GEX',
          type: 'line',
          yAxisIndex: 1,
          data: filtered.map((r) => Number(r.cumNetGEX.toFixed(3))),
          showSymbol: false,
          lineStyle: { color: p.amber, width: 1.4 },
        },
      ],
    };
  }, [analysis, p, axis, tooltip]);

  const rndOption = useMemo<EChartsCoreOption>(() => {
    if (!analysis) return {};
    return {
      animation: false,
      legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
      tooltip: { ...tooltip, trigger: 'axis' },
      grid: { left: 56, right: 16, top: 34, bottom: 26 },
      xAxis: { type: 'category', data: analysis.rnd.strikes.map((k) => fmtNum(k, 1)), ...axis },
      yAxis: { type: 'value', ...axis, splitNumber: 3 },
      series: [
        {
          name: 'Risk-Neutral PDF',
          type: 'line',
          data: analysis.rnd.density.map((d) => Number(d.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: p.cyan, width: 1.8 },
          areaStyle: { color: theme === 'dark' ? 'rgba(6, 182, 212, 0.2)' : 'rgba(14, 116, 144, 0.16)' },
        },
        {
          name: 'Lognormal Benchmark',
          type: 'line',
          data: analysis.rnd.lognormalBenchmark.map((d) => Number(d.toFixed(5))),
          showSymbol: false,
          lineStyle: { color: p.amber, width: 1.3, type: 'dashed' },
        },
      ],
    };
  }, [analysis, p, axis, tooltip, theme]);

  if (optionsLoading) {
    return (
      <div className="p-6 text-center font-mono text-xs t-text-muted">
        Loading options surface for {history.meta.symbol}...
      </div>
    );
  }

  if (!options || !options.hasOptions || !analysis) {
    return (
      <div className="p-4">
        <Panel title={`Options Chain — ${history.meta.symbol}`} subtitle="Derivatives Surface Unavailable">
          <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
            <div className="text-sm font-medium t-text">
              No active listed options chain returned for <span className="num font-bold text-[var(--accent-amber)]">{history.meta.symbol}</span>.
            </div>
            <p className="max-w-md text-xs t-text-muted">
              Select a liquid optionable equity or ETF to inspect Volatility Smile, 25-Delta Skew, Dealer Gamma Exposure (GEX), and Breeden-Litzenberger Risk-Neutral Density.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {OPTIONABLE_PICKS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onJumpSymbol(sym)}
                  className="num rounded border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-amber)] transition-colors hover:bg-[var(--accent-amber)] hover:text-slate-950 cursor-pointer"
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
          { label: 'ATM Implied Vol', value: fmtPct(analysis.gex.atmIV, 2), tone: 'cyan', sub: analysis.exp },
          { label: '21d Realized Vol', value: fmtPct(rv21, 2) },
          { label: 'VRP (IV − RV)', value: `${vrp >= 0 ? '+' : ''}${fmtPct(vrp, 2)}`, tone: vrp >= 0 ? 'positive' : 'negative' },
          { label: '25Δ Skew (P−C)', value: analysis.gex.skew25Delta !== null ? fmtPct(analysis.gex.skew25Delta, 2, true) : '—', tone: 'amber' },
          { label: 'Net Dealer GEX', value: `${fmtNum(analysis.gex.totalNetGEX, 1)}M`, tone: analysis.gex.totalNetGEX >= 0 ? 'positive' : 'negative', sub: 'per 1% move' },
          { label: 'Zero-Gamma Flip', value: analysis.gex.zeroGammaFlip ? fmtPrice(analysis.gex.zeroGammaFlip, options.currency) : '—', tone: 'amber' },
          { label: 'Call / Put Wall', value: `${analysis.gex.callWall ?? '—'} / ${analysis.gex.putWall ?? '—'}`, sub: `Spot ${fmtNum(analysis.spot, 1)}` },
          { label: 'Put/Call OI Ratio', value: fmtNum(analysis.gex.putCallOIRatio, 2), sub: options.provenance },
        ]}
      />

      <div className="p-2 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border t-border t-surface">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] t-text-secondary">
              <span>Primary Expiry:</span>
              <select
                value={options.selectedExpiration}
                onChange={(e) => onExpirationChange(e.target.value)}
                aria-label="Primary option expiration date"
                className="num rounded-sm border t-border t-surface-alt px-2 py-1 text-[11px] t-text"
              >
                {options.expirationDates.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <span className="text-[10px] t-text-muted">Compare up to 2 extra expiries:</span>
            {availableChainExps.filter((e) => e !== options.selectedExpiration).slice(0, 4).map((e) => (
              <ToggleChip key={e} active={selectedExtraExps.includes(e)} onClick={() => toggleExtraExp(e)}>
                {e}
              </ToggleChip>
            ))}
          </div>
          <DataBadge status={options.provenance} detail={`r=${fmtPct(options.riskFreeRate, 2)}`} />
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[1.5fr_1fr] gap-2">
          <Panel
            title="Volatility Smile & Moneyness"
            subtitle="Call (solid) vs. Put (dashed) IV across strikes"
            actions={
              <>
                <ToggleChip active={showCallsSmile} onClick={() => setShowCallsSmile((v) => !v)}>Calls</ToggleChip>
                <ToggleChip active={showPutsSmile} onClick={() => setShowPutsSmile((v) => !v)}>Puts</ToggleChip>
              </>
            }
          >
            <SyncedChart option={smileOption} height={240} testId="opt-smile-chart" />
          </Panel>
          <Panel title="ATM IV Term Structure" subtitle="Dashed amber line = 21d Realized Volatility">
            <SyncedChart option={termOption} height={240} testId="opt-term-chart" />
          </Panel>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel
            title="Dealer Gamma Exposure (GEX) by Strike"
            subtitle={`Call Wall: ${analysis.gex.callWall ?? '—'} · Put Wall: ${analysis.gex.putWall ?? '—'} · Flip: ${analysis.gex.zeroGammaFlip ? fmtNum(analysis.gex.zeroGammaFlip, 1) : '—'}`}
          >
            <SyncedChart option={gexOption} height={250} testId="opt-gex-chart" />
          </Panel>
          <Panel
            title="Breeden-Litzenberger Risk-Neutral Density"
            subtitle={`1σ: [${fmtNum(analysis.rnd.band1Sigma[0], 1)}, ${fmtNum(analysis.rnd.band1Sigma[1], 1)}] · 2σ: [${fmtNum(analysis.rnd.band2Sigma[0], 1)}, ${fmtNum(analysis.rnd.band2Sigma[1], 1)}]`}
          >
            <SyncedChart option={rndOption} height={250} testId="opt-rnd-chart" />
          </Panel>
        </div>

        <Panel title="Derivatives & Pricing Equations">
          <EquationDrawer equations={equations} />
        </Panel>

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
