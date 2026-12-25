import React, { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { useCrosshairSync } from '../../providers/CrosshairSyncProvider';
import type { RegimeFilter } from '../../lib/quant/types';
import {
  REGIME_COUNT_OPTIONS,
  formatRegimeLabel,
  getRegimeColor,
} from '../../lib/quant/regimes';
import { fmtNum, fmtPct } from '../../lib/format';
import { StatusPill } from '../ui/StatusPill';

export const ConditioningRibbon: React.FC = () => {
  const {
    ctx,
    theme,
    provenance,
    regimeCount,
    setRegimeCount,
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
      theme: s.theme,
      provenance: s.history?.provenance ?? 'LIVE',
      regimeCount: s.regimeCount,
      setRegimeCount: s.setRegimeCount,
      regimeFilter: s.regimeFilter,
      setRegimeFilter: s.setRegimeFilter,
      seriesBasis: s.seriesBasis,
      setSeriesBasis: s.setSeriesBasis,
      showOptionsLevelsOnTape: s.showOptionsLevelsOnTape,
      setShowOptionsLevelsOnTape: s.setShowOptionsLevelsOnTape,
      workspace: s.workspace,
    })),
  );
  const crosshairSync = useCrosshairSync();
  const syncBadgeRef = useRef<HTMLSpanElement | null>(null);
  const syncLabelRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!crosshairSync) return;
    return crosshairSync.subscribeHud((payload) => {
      const badge = syncBadgeRef.current;
      const lbl = syncLabelRef.current;
      if (!badge || !lbl) return;
      if (payload.epochMs !== null && payload.label) {
        lbl.textContent = payload.label;
        badge.setAttribute('data-active', 'true');
        badge.style.display = 'inline-flex';
      } else {
        lbl.textContent = '';
        badge.setAttribute('data-active', 'false');
        badge.style.display = 'none';
      }
    });
  }, [crosshairSync]);

  const counts = ctx?.regimeCounts ?? new Array(regimeCount).fill(0);
  const total = ctx?.regimeValidTotal ?? 0;
  const opt = ctx?.optionsTelemetry ?? null;
  const latestRegime = ctx?.latestRegime ?? null;

  const regimeButtons: { id: RegimeFilter; label: string; count: number | null; dotColor?: string }[] = [
    { id: 'ALL', label: 'ALL', count: total > 0 ? total : null },
    ...Array.from({ length: regimeCount }, (_, k) => ({
      id: k as RegimeFilter,
      label: formatRegimeLabel(k),
      count: total > 0 ? (counts[k] ?? 0) : null,
      dotColor: getRegimeColor(k, regimeCount, theme),
    })),
  ];

  const latestColor = latestRegime !== null ? getRegimeColor(latestRegime, regimeCount, theme) : undefined;
  const provVariant = provenance === 'LIVE' ? 'live' : provenance === 'CACHED' ? 'cached' : 'proxy';

  return (
    <div
      className="min-h-[30px] md:h-[30px] flex flex-wrap md:flex-nowrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1 md:py-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
      role="region"
      aria-label="Global regime and factor conditioning ribbon"
    >
      {/* Left: Regime Count + Numeric Filter + Basis Switch + Tape GEX */}
      <div className="flex flex-wrap md:flex-nowrap items-center gap-2 min-w-0">
        <label className="inline-flex items-center gap-1 shrink-0 text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)]">
          <span className="hidden sm:inline">Regimes</span>
          <select
            aria-label="Number of Markov hidden regimes"
            value={regimeCount}
            onChange={(e) => setRegimeCount(Number(e.target.value))}
            className="h-5 px-1 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] font-semibold text-[var(--text-primary)] tabular-nums cursor-pointer focus:outline-none focus:border-[var(--accent-primary)]"
          >
            {REGIME_COUNT_OPTIONS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>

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
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'bg-transparent border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
                style={active && btn.dotColor ? { borderColor: btn.dotColor } : undefined}
              >
                {btn.dotColor && (
                  <span
                    className="inline-block h-[6px] w-[6px] rounded-full shrink-0"
                    style={{ backgroundColor: btn.dotColor }}
                    aria-hidden="true"
                  />
                )}
                <span style={btn.dotColor && active ? { color: btn.dotColor } : undefined}>{btn.label}</span>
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
        <span
          ref={syncBadgeRef}
          data-testid="global-crosshair-readout"
          data-active="false"
          style={{ display: 'none' }}
          className="h-5 items-center gap-1 rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-1.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-primary)] whitespace-nowrap"
          aria-live="off"
        >
          <span aria-hidden="true">⌖</span>
          <span ref={syncLabelRef} />
        </span>
        <span className="whitespace-nowrap inline-flex items-center gap-1">
          <span className="text-[10px] text-[var(--text-muted)]">STATE</span>
          {latestColor && (
            <span className="inline-block h-[6px] w-[6px] rounded-full shrink-0" style={{ backgroundColor: latestColor }} aria-hidden="true" />
          )}
          <span
            className={`font-semibold ${latestColor ? '' : 'text-[var(--text-muted)]'}`}
            style={latestColor ? { color: latestColor } : undefined}
          >
            {formatRegimeLabel(latestRegime)}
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
