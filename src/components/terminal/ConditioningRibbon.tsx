import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import type { RegimeFilter } from '../../lib/quant/types';
import { fmtNum, fmtPct } from '../../lib/format';
import { StatusPill } from '../ui/StatusPill';

const REGIME_META: Record<0 | 1 | 2, { short: string; textClass: string; dotColor: string }> = {
  0: { short: 'LOW VOL', textClass: 'text-[var(--pos)]', dotColor: 'var(--pos)' },
  1: { short: 'NORMAL', textClass: 'text-[var(--series-4)]', dotColor: 'var(--series-4)' },
  2: { short: 'STRESS', textClass: 'text-[var(--neg)]', dotColor: 'var(--neg)' },
};

export const ConditioningRibbon: React.FC = () => {
  const {
    ctx,
    provenance,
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
      provenance: s.history?.provenance ?? 'LIVE',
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

  const regimeButtons: { id: RegimeFilter; label: string; count: number | null; dotColor?: string }[] = [
    { id: 'ALL', label: 'ALL', count: total > 0 ? total : null },
    { id: 0, label: 'LOW VOL', count: total > 0 ? counts[0] : null, dotColor: REGIME_META[0].dotColor },
    { id: 1, label: 'NORMAL', count: total > 0 ? counts[1] : null, dotColor: REGIME_META[1].dotColor },
    { id: 2, label: 'STRESS', count: total > 0 ? counts[2] : null, dotColor: REGIME_META[2].dotColor },
  ];

  const provVariant = provenance === 'LIVE' ? 'live' : provenance === 'CACHED' ? 'cached' : 'proxy';

  return (
    <div
      className="min-h-[30px] md:h-[30px] flex flex-wrap md:flex-nowrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1 md:py-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
      role="region"
      aria-label="Global regime and factor conditioning ribbon"
    >
      {/* Left: Regime Filter + Basis Switch + Tape GEX */}
      <div className="flex flex-wrap md:flex-nowrap items-center gap-2 min-w-0">
        <span className="text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)] shrink-0 hidden sm:inline">
          Regime
        </span>
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar" role="group" aria-label="Volatility regime filter">
          {regimeButtons.map((btn) => {
            const active = regimeFilter === btn.id;
            return (
              <button
                key={String(btn.id)}
                type="button"
                aria-pressed={active}
                onClick={() => setRegimeFilter(btn.id)}
                className={`h-5 inline-flex items-center gap-1 px-1.5 rounded-[2px] border font-mono text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-active)] border-[var(--border-strong)] text-[var(--text-primary)]'
                    : 'bg-transparent border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {btn.dotColor && (
                  <span
                    className="inline-block h-[5px] w-[5px] rounded-full shrink-0"
                    style={{ backgroundColor: btn.dotColor }}
                    aria-hidden="true"
                  />
                )}
                <span>{btn.label}</span>
                {btn.count !== null && (
                  <span className="tabular-nums text-[var(--text-muted)]">{btn.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <span className="hidden md:inline-block h-3.5 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />

        {/* RAW | RESID Segmented Switch */}
        <div
          className="inline-flex items-center h-5 p-[1px] rounded-[2px] bg-[var(--bg-control)] border border-[var(--border-subtle)] shrink-0"
          role="group"
          aria-label="Return series basis"
        >
          <button
            type="button"
            aria-pressed={seriesBasis === 'RAW'}
            onClick={() => setSeriesBasis('RAW')}
            className={`h-full px-1.5 rounded-[1px] font-mono text-[10px] font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 ${
              seriesBasis === 'RAW'
                ? 'bg-[var(--bg-panel)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            RAW
          </button>
          <button
            type="button"
            aria-pressed={seriesBasis === 'RESIDUAL'}
            onClick={() => setSeriesBasis('RESIDUAL')}
            title={ctx?.hasBenchmark ? `OLS market-neutral residual vs ${ctx.benchmarkSymbol}` : 'Benchmark history loading'}
            className={`h-full px-1.5 rounded-[1px] font-mono text-[10px] font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 ${
              seriesBasis === 'RESIDUAL'
                ? 'bg-[var(--bg-panel)] text-[var(--series-4)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            RESID
          </button>
        </div>

        {workspace === 'TAPE' && opt && (opt.zeroGammaFlip || opt.callWall || opt.putWall) && (
          <>
            <span className="hidden md:inline-block h-3.5 w-px bg-[var(--border-subtle)] shrink-0" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={showOptionsLevelsOnTape}
              onClick={() => setShowOptionsLevelsOnTape(!showOptionsLevelsOnTape)}
              className={`h-5 px-1.5 rounded-[2px] border font-mono text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                showOptionsLevelsOnTape
                  ? 'border-[var(--series-4)]/50 bg-[var(--accent-cyan-soft)] text-[var(--series-4)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              TAPE GEX
            </button>
          </>
        )}
      </div>

      {/* Right: Compact Live Telemetry Strip */}
      <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums shrink-0 min-w-0 ml-auto">
        <span className="whitespace-nowrap">
          <span className="text-[10px] text-[var(--text-muted)] mr-1">STATE</span>
          <span className={`font-medium ${latestRegime !== null ? REGIME_META[latestRegime].textClass : 'text-[var(--text-muted)]'}`}>
            {latestRegime !== null ? REGIME_META[latestRegime].short : '—'}
          </span>
        </span>
        <span className="h-3 w-px bg-[var(--border-subtle)] hidden sm:inline-block" aria-hidden="true" />
        <span className="whitespace-nowrap hidden sm:inline">
          <span className="text-[10px] text-[var(--text-muted)] mr-1">VRP</span>
          <span
            className={`font-medium ${
              opt?.vrpVolPts === null || opt?.vrpVolPts === undefined
                ? 'text-[var(--text-muted)]'
                : opt.vrpVolPts >= 0
                  ? 'text-[var(--pos)]'
                  : 'text-[var(--neg)]'
            }`}
          >
            {opt?.vrpVolPts !== null && opt?.vrpVolPts !== undefined
              ? `${opt.vrpVolPts >= 0 ? '+' : ''}${fmtNum(opt.vrpVolPts, 1)}v`
              : '—'}
          </span>
        </span>
        <span className="h-3 w-px bg-[var(--border-subtle)] hidden lg:inline-block" aria-hidden="true" />
        <span className="whitespace-nowrap hidden lg:inline">
          <span className="text-[10px] text-[var(--text-muted)] mr-1">0-GAMMA</span>
          <span
            className={`font-medium ${
              opt?.distToFlipPct === null || opt?.distToFlipPct === undefined
                ? 'text-[var(--text-muted)]'
                : opt.distToFlipPct >= 0
                  ? 'text-[var(--pos)]'
                  : 'text-[var(--neg)]'
            }`}
          >
            {opt?.distToFlipPct !== null && opt?.distToFlipPct !== undefined ? fmtPct(opt.distToFlipPct, 1, true) : '—'}
          </span>
        </span>
        <StatusPill variant={provVariant}>{provenance}</StatusPill>
      </div>
    </div>
  );
};
