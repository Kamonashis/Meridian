import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import type { RegimeFilter } from '../../lib/quant/types';
import { fmtNum, fmtPct } from '../../lib/format';

const REGIME_LABELS: Record<0 | 1 | 2, { short: string; colorClass: string; activeBg: string }> = {
  0: {
    short: 'LOW VOL',
    colorClass: 'text-[var(--accent-emerald)]',
    activeBg: 'bg-[var(--accent-emerald)] text-slate-950 border-[var(--accent-emerald)] font-semibold',
  },
  1: {
    short: 'NORMAL',
    colorClass: 'text-[var(--accent-cyan)]',
    activeBg: 'bg-[var(--accent-cyan)] text-slate-950 border-[var(--accent-cyan)] font-semibold',
  },
  2: {
    short: 'STRESS',
    colorClass: 'text-[var(--accent-rose)]',
    activeBg: 'bg-[var(--accent-rose)] text-white border-[var(--accent-rose)] font-semibold',
  },
};

export const ConditioningRibbon: React.FC = () => {
  const {
    ctx,
    regimeFilter,
    setRegimeFilter,
    seriesBasis,
    setSeriesBasis,
    showOptionsLevelsOnTape,
    setShowOptionsLevelsOnTape,
    workspace,
  } = useQuantStore(
    useShallow((s) => ({
      ctx: s.quantContext,
      regimeFilter: s.regimeFilter,
      setRegimeFilter: s.setRegimeFilter,
      seriesBasis: s.seriesBasis,
      setSeriesBasis: s.setSeriesBasis,
      showOptionsLevelsOnTape: s.showOptionsLevelsOnTape,
      setShowOptionsLevelsOnTape: s.setShowOptionsLevelsOnTape,
      workspace: s.workspace,
    })),
  );

  const counts = ctx?.regimeCounts ?? [0, 0, 0];
  const total = ctx?.regimeValidTotal ?? 0;
  const opt = ctx?.optionsTelemetry ?? null;
  const latestRegime = ctx?.latestRegime ?? null;

  const pct = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '—');

  const regimeButtons: { id: RegimeFilter; label: string; countText: string; activeClass: string }[] = [
    {
      id: 'ALL',
      label: 'ALL',
      countText: total > 0 ? `${total}` : '—',
      activeClass: 'bg-[var(--accent-amber)] text-slate-950 border-[var(--accent-amber)] font-semibold',
    },
    {
      id: 0,
      label: 'LOW VOL',
      countText: `${counts[0]}, ${pct(counts[0])}`,
      activeClass: REGIME_LABELS[0].activeBg,
    },
    {
      id: 1,
      label: 'NORMAL',
      countText: `${counts[1]}, ${pct(counts[1])}`,
      activeClass: REGIME_LABELS[1].activeBg,
    },
    {
      id: 2,
      label: 'STRESS',
      countText: `${counts[2]}, ${pct(counts[2])}`,
      activeClass: REGIME_LABELS[2].activeBg,
    },
  ];

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b t-border t-surface-alt px-2.5 py-1.5 text-[10px]"
      role="region"
      aria-label="Global regime and factor conditioning ribbon"
    >
      {/* Left: Regime Filter Pills + Basis Switch */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Volatility regime filter">
          <span className="font-mono uppercase tracking-wider t-text-muted mr-0.5 hidden sm:inline shrink-0">
            Regime
          </span>
          {regimeButtons.map((btn) => {
            const active = regimeFilter === btn.id;
            return (
              <button
                key={String(btn.id)}
                type="button"
                aria-pressed={active}
                onClick={() => setRegimeFilter(btn.id)}
                className={`num whitespace-nowrap shrink-0 rounded-sm border px-1.5 py-0.5 transition-colors cursor-pointer ${
                  active
                    ? btn.activeClass
                    : 't-border t-surface t-text-secondary hover:t-text'
                }`}
              >
                {btn.label} <span className="opacity-85">({btn.countText})</span>
              </button>
            );
          })}
        </div>

        <span className="hidden md:inline h-3.5 w-px bg-[var(--border-hairline)] shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-0.5 rounded-sm border t-border t-surface p-0.5 shrink-0" role="group" aria-label="Return series basis">
          <button
            type="button"
            aria-pressed={seriesBasis === 'RAW'}
            onClick={() => setSeriesBasis('RAW')}
            className={`num rounded-sm px-1.5 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
              seriesBasis === 'RAW'
                ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold'
                : 't-text-secondary hover:t-text'
            }`}
          >
            RAW RETURNS
          </button>
          <button
            type="button"
            aria-pressed={seriesBasis === 'RESIDUAL'}
            onClick={() => setSeriesBasis('RESIDUAL')}
            title={ctx?.hasBenchmark ? `OLS market-neutral residual vs ${ctx.benchmarkSymbol}` : 'Benchmark history loading'}
            className={`num rounded-sm px-1.5 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
              seriesBasis === 'RESIDUAL'
                ? 'bg-[var(--accent-cyan)] text-slate-950 font-semibold'
                : 't-text-secondary hover:t-text'
            }`}
          >
            FACTOR-NEUTRAL
          </button>
        </div>

        {workspace === 'TAPE' && opt && (opt.zeroGammaFlip || opt.callWall || opt.putWall) && (
          <button
            type="button"
            aria-pressed={showOptionsLevelsOnTape}
            onClick={() => setShowOptionsLevelsOnTape(!showOptionsLevelsOnTape)}
            className={`num rounded-sm border px-1.5 py-0.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showOptionsLevelsOnTape
                ? 'border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/15 text-[var(--accent-cyan)] font-medium'
                : 't-border t-surface t-text-muted hover:t-text'
            }`}
          >
            GEX Levels
          </button>
        )}
      </div>

      {/* Right: Unboxed Telemetry Readouts (dot-separated, zero pills) */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[10px] t-text-secondary min-w-0">
        <span>
          <span className="t-text-muted">STATE </span>
          <span className={`font-semibold ${latestRegime !== null ? REGIME_LABELS[latestRegime].colorClass : 't-text-muted'}`}>
            {latestRegime !== null ? REGIME_LABELS[latestRegime].short : '—'}
          </span>
        </span>
        <span className="t-text-muted" aria-hidden="true">·</span>
        <span>
          <span className="t-text-muted">β({ctx?.benchmarkSymbol ?? '^GSPC'}) </span>
          <span className="num font-semibold t-text">
            {ctx?.latestBeta !== null && ctx?.latestBeta !== undefined ? fmtNum(ctx.latestBeta, 2) : '—'}
          </span>
        </span>
        <span className="t-text-muted" aria-hidden="true">·</span>
        <span>
          <span className="t-text-muted">VRP </span>
          <span
            className={`num font-semibold ${
              opt?.vrpVolPts === null || opt?.vrpVolPts === undefined
                ? 't-text-muted'
                : opt.vrpVolPts >= 0
                  ? 'text-[var(--accent-emerald)]'
                  : 'text-[var(--accent-rose)]'
            }`}
          >
            {opt?.vrpVolPts !== null && opt?.vrpVolPts !== undefined
              ? `${opt.vrpVolPts >= 0 ? '+' : ''}${fmtNum(opt.vrpVolPts, 1)}v`
              : '—'}
          </span>
        </span>
        {opt?.zeroGammaFlip !== null && opt?.zeroGammaFlip !== undefined && (
          <>
            <span className="t-text-muted" aria-hidden="true">·</span>
            <span>
              <span className="t-text-muted">γ-FLIP </span>
              <span
                className={`num font-semibold ${
                  (opt.distToFlipPct ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'
                }`}
              >
                {opt.distToFlipPct !== null ? fmtPct(opt.distToFlipPct, 1, true) : '—'}
              </span>
            </span>
          </>
        )}
      </div>
    </div>
  );
};
