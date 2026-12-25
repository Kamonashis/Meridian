import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { OptionsResponse } from '../../lib/quant/types';
import { timeToExpiryYears } from '../../lib/quant/options';
import {
  buildEnrichedOptionsChain,
  filterAndSortChain,
  type ChainMoneynessFilter,
  type ChainRangeFilter,
  type ChainSortKey,
  type EnrichedChainSide,
} from '../../lib/quant/options-chain';
import { Panel, ToggleChip } from '../terminal/Panel';
import { fmtCompact, fmtNum, fmtPct } from '../../lib/format';
import { findNearestStrikeIndex } from './strikeLink';

interface OptionsChainPanelProps {
  options: OptionsResponse;
  maxPain: number | null;
  linkedStrike?: number | null;
  onSelectStrike?: (strike: number) => void;
  onExpirationChange: (exp: string) => void;
  onAddLeg: (type: 'call' | 'put', side: 'buy' | 'sell', strike: number, expiration: string, premium: number, iv: number) => void;
}

const RANGE_OPTIONS: { id: ChainRangeFilter; label: string }[] = [
  { id: '5', label: '±5%' },
  { id: '10', label: '±10%' },
  { id: '20', label: '±20%' },
  { id: 'all', label: 'All' },
];

const MONEYNESS_OPTIONS: { id: ChainMoneynessFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'itm', label: 'ITM' },
  { id: 'otm', label: 'OTM' },
];

function fmtGexShort(val: number): string {
  if (Math.abs(val) < 0.01) return '0';
  return `${val > 0 ? '+' : ''}${Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(1)}`;
}

function fmtCount(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val < 1000) return Math.round(val).toString();
  return fmtCompact(val);
}

export const OptionsChainPanel: React.FC<OptionsChainPanelProps> = ({
  options,
  maxPain,
  linkedStrike = null,
  onSelectStrike,
  onExpirationChange,
  onAddLeg,
}) => {
  const [rangePct, setRangePct] = useState<ChainRangeFilter>('10');
  const linkedRowRef = useRef<HTMLTableRowElement | null>(null);
  const [moneyness, setMoneyness] = useState<ChainMoneynessFilter>('all');
  const [minOI, setMinOI] = useState<number>(0);
  const [minVol, setMinVol] = useState<number>(0);
  const [showAllGreeks, setShowAllGreeks] = useState(true);
  const [sortBy, setSortBy] = useState<ChainSortKey>('strike');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const T = useMemo(() => timeToExpiryYears(options.selectedExpiration), [options.selectedExpiration]);

  const enriched = useMemo(
    () =>
      buildEnrichedOptionsChain(
        options.calls,
        options.puts,
        options.spot,
        T,
        options.riskFreeRate,
        options.dividendYield,
        maxPain,
      ),
    [options.calls, options.puts, options.spot, T, options.riskFreeRate, options.dividendYield, maxPain],
  );

  const visibleRows = useMemo(
    () =>
      filterAndSortChain(enriched, {
        moneyness,
        rangePct,
        minOI,
        minVolume: minVol,
        sortBy,
        sortDir,
      }),
    [enriched, moneyness, rangePct, minOI, minVol, sortBy, sortDir],
  );

  const linkedVisibleIdx = useMemo(
    () => findNearestStrikeIndex(visibleRows.map((r) => r.strike), linkedStrike),
    [visibleRows, linkedStrike],
  );

  useEffect(() => {
    if (linkedStrike === null || linkedVisibleIdx < 0) return;
    linkedRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [linkedStrike, linkedVisibleIdx]);

  const handleSort = (key: ChainSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'strike' ? 'asc' : 'desc');
    }
  };

  const sortArrow = (key: ChainSortKey) =>
    sortBy === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';

  const renderAddButtons = (type: 'call' | 'put', strike: number, side: EnrichedChainSide | null) => {
    if (!side) return null;
    const prem = Number(Math.max(0.01, side.mid || side.contract.lastPrice).toFixed(2));
    return (
      <span className="inline-flex items-center gap-0.5 ml-1">
        <button
          type="button"
          onClick={() => onAddLeg(type, 'buy', strike, options.selectedExpiration, prem, side.iv)}
          title={`Buy ${type.toUpperCase()} ${strike} @ $${prem} in Strategy Builder`}
          className="h-[15px] w-[15px] rounded-[2px] border border-[var(--pos)]/50 text-[var(--pos)] hover:bg-[var(--pos)] hover:text-[var(--text-on-accent)] font-mono text-[9px] leading-none cursor-pointer"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => onAddLeg(type, 'sell', strike, options.selectedExpiration, prem, side.iv)}
          title={`Sell ${type.toUpperCase()} ${strike} @ $${prem} in Strategy Builder`}
          className="h-[15px] w-[15px] rounded-[2px] border border-[var(--neg)]/50 text-[var(--neg)] hover:bg-[var(--neg)] hover:text-white font-mono text-[9px] leading-none cursor-pointer"
        >
          S
        </button>
      </span>
    );
  };

  const thCls =
    'px-1.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] cursor-pointer select-none hover:text-[var(--text-primary)] whitespace-nowrap';

  return (
    <Panel
      title={`Options Chain — ${options.selectedExpiration}`}
      subtitle={`${visibleRows.length} of ${enriched.length} strikes · click Strike to link charts · B/S adds leg to Strategy Builder`}
      noPad
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={options.selectedExpiration}
            onChange={(e) => onExpirationChange(e.target.value)}
            aria-label="Chain expiration date"
            className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
          >
            {options.expirationDates.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Chain moneyness filter">
            {MONEYNESS_OPTIONS.map((m) => (
              <ToggleChip key={m.id} active={moneyness === m.id} onClick={() => setMoneyness(m.id)}>
                {m.label}
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Chain strike range">
            {RANGE_OPTIONS.map((r) => (
              <ToggleChip key={r.id} active={rangePct === r.id} onClick={() => setRangePct(r.id)}>
                {r.label}
              </ToggleChip>
            ))}
          </div>
          <label className="flex items-center gap-1 font-mono text-[9px] uppercase text-[var(--text-muted)]">
            OI≥
            <input
              type="number"
              min={0}
              step={100}
              value={minOI || ''}
              placeholder="0"
              onChange={(e) => setMinOI(Math.max(0, Number(e.target.value) || 0))}
              aria-label="Minimum open interest"
              className="w-[52px] h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
            />
          </label>
          <label className="flex items-center gap-1 font-mono text-[9px] uppercase text-[var(--text-muted)]">
            Vol≥
            <input
              type="number"
              min={0}
              step={50}
              value={minVol || ''}
              placeholder="0"
              onChange={(e) => setMinVol(Math.max(0, Number(e.target.value) || 0))}
              aria-label="Minimum volume"
              className="w-[52px] h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
            />
          </label>
          <ToggleChip active={showAllGreeks} onClick={() => setShowAllGreeks((v) => !v)}>
            Greeks
          </ToggleChip>
        </div>
      }
    >
      <div className="overflow-x-auto max-h-[420px] overflow-y-auto" data-testid="opt-chain-table">
        <table className="w-full border-collapse text-right font-mono text-[10px] tabular-nums">
          <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)] border-b border-[var(--border-strong)]">
            <tr>
              <th className={thCls} onClick={() => handleSort('callGEX')}>GEX{sortArrow('callGEX')}</th>
              <th className={thCls} onClick={() => handleSort('callOI')}>OI{sortArrow('callOI')}</th>
              <th className={thCls} onClick={() => handleSort('callVol')}>Vol{sortArrow('callVol')}</th>
              {showAllGreeks && (
                <>
                  <th className={`${thCls} normal-case`} onClick={() => handleSort('callVega')}>ν{sortArrow('callVega')}</th>
                  <th className={thCls} onClick={() => handleSort('callTheta')}>Θ{sortArrow('callTheta')}</th>
                  <th className={thCls} onClick={() => handleSort('callGamma')}>Γ{sortArrow('callGamma')}</th>
                  <th className={thCls} onClick={() => handleSort('callDelta')}>Δ{sortArrow('callDelta')}</th>
                </>
              )}
              <th className={thCls} onClick={() => handleSort('callIV')}>IV{sortArrow('callIV')}</th>
              <th className={thCls} onClick={() => handleSort('callMid')}>Mid / B·S{sortArrow('callMid')}</th>

              <th
                className="px-2.5 py-1.5 text-center font-mono text-[9px] uppercase tracking-[0.06em] font-semibold text-[var(--text-primary)] bg-[var(--bg-control)] border-x border-[var(--border-subtle)] cursor-pointer select-none whitespace-nowrap"
                onClick={() => handleSort('strike')}
              >
                Strike{sortArrow('strike')}
              </th>

              <th className={`${thCls} text-left`} onClick={() => handleSort('putMid')}>B·S / Mid{sortArrow('putMid')}</th>
              <th className={thCls} onClick={() => handleSort('putIV')}>IV{sortArrow('putIV')}</th>
              {showAllGreeks && (
                <>
                  <th className={thCls} onClick={() => handleSort('putDelta')}>Δ{sortArrow('putDelta')}</th>
                  <th className={thCls} onClick={() => handleSort('putGamma')}>Γ{sortArrow('putGamma')}</th>
                  <th className={thCls} onClick={() => handleSort('putTheta')}>Θ{sortArrow('putTheta')}</th>
                  <th className={`${thCls} normal-case`} onClick={() => handleSort('putVega')}>ν{sortArrow('putVega')}</th>
                </>
              )}
              <th className={thCls} onClick={() => handleSort('putVol')}>Vol{sortArrow('putVol')}</th>
              <th className={thCls} onClick={() => handleSort('putOI')}>OI{sortArrow('putOI')}</th>
              <th className={thCls} onClick={() => handleSort('putGEX')}>GEX{sortArrow('putGEX')}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={showAllGreeks ? 19 : 11} className="py-8 text-center text-[var(--text-muted)]">
                  No contracts match the active filters.
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const c = row.call;
                const pt = row.put;
                const isLinked = idx === linkedVisibleIdx;
                const cBg = isLinked ? 'bg-[var(--accent-primary-soft)]' : c?.itm ? 'bg-[var(--pos)]/[0.06]' : '';
                const pBg = isLinked ? 'bg-[var(--accent-primary-soft)]' : pt?.itm ? 'bg-[var(--neg)]/[0.06]' : '';
                const atmRing = isLinked
                  ? 'border-y border-[var(--accent-primary)] ring-1 ring-inset ring-[var(--accent-primary)]/60'
                  : row.isATM
                    ? 'border-y border-[var(--accent-primary)]/70'
                    : 'border-b border-[var(--border-subtle)]/60';
                return (
                  <tr
                    key={row.strike}
                    ref={isLinked ? linkedRowRef : undefined}
                    data-linked={isLinked ? 'true' : undefined}
                    className={`${atmRing} hover:bg-[var(--bg-hover)]/60 transition-colors`}
                  >
                    {/* Calls */}
                    <td className={`px-1.5 py-1 text-[var(--pos)] ${cBg}`}>{c ? fmtGexShort(c.gex) : '—'}</td>
                    <td className={`px-1.5 py-1 text-[var(--text-secondary)] ${cBg}`}>{c ? fmtCount(c.contract.openInterest) : '—'}</td>
                    <td className={`px-1.5 py-1 text-[var(--text-secondary)] ${cBg}`}>{c ? fmtCount(c.contract.volume) : '—'}</td>
                    {showAllGreeks && (
                      <>
                        <td className={`px-1.5 py-1 text-[var(--text-muted)] ${cBg}`}>{c ? fmtNum(c.vega, 2) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--neg)]/80 ${cBg}`}>{c ? fmtNum(c.theta, 2) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--text-muted)] ${cBg}`}>{c ? c.gamma.toFixed(3) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--text-primary)] ${cBg}`}>{c ? c.delta.toFixed(2) : '—'}</td>
                      </>
                    )}
                    <td className={`px-1.5 py-1 text-[var(--series-4)] ${cBg}`}>{c ? fmtPct(c.iv, 1) : '—'}</td>
                    <td className={`px-1.5 py-1 whitespace-nowrap ${cBg}`}>
                      <span className="font-semibold text-[var(--text-primary)]">{c ? fmtNum(c.mid, 2) : '—'}</span>
                      {renderAddButtons('call', row.strike, c)}
                    </td>

                    {/* Strike Center Column */}
                    <td
                      onClick={() => onSelectStrike?.(row.strike)}
                      title={onSelectStrike ? `Pin strike ${row.strike} across all OPT charts` : undefined}
                      className={`px-2 py-1 text-center font-semibold border-x border-[var(--border-subtle)] whitespace-nowrap transition-colors ${
                        onSelectStrike ? 'cursor-pointer hover:bg-[var(--accent-primary-soft)]' : ''
                      } ${
                        isLinked
                          ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-control)] text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{fmtNum(row.strike, row.strike % 1 === 0 ? 0 : 1)}</span>
                      <span className="ml-1 inline-flex items-center gap-0.5 align-middle">
                        {isLinked && (
                          <span className="px-1 rounded-[1px] bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-[8px] font-bold">PIN</span>
                        )}
                        {row.isATM && (
                          <span className="px-1 rounded-[1px] bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-[8px] font-bold">ATM</span>
                        )}
                        {row.isCallWall && (
                          <span className="px-1 rounded-[1px] bg-[var(--pos)]/20 text-[var(--pos)] text-[8px] font-bold">CW</span>
                        )}
                        {row.isPutWall && (
                          <span className="px-1 rounded-[1px] bg-[var(--neg)]/20 text-[var(--neg)] text-[8px] font-bold">PW</span>
                        )}
                        {row.isMaxPain && (
                          <span className="px-1 rounded-[1px] bg-[var(--series-3)]/20 text-[var(--series-3)] text-[8px] font-bold">MP</span>
                        )}
                      </span>
                    </td>

                    {/* Puts */}
                    <td className={`px-1.5 py-1 text-left whitespace-nowrap ${pBg}`}>
                      {renderAddButtons('put', row.strike, pt)}
                      <span className="ml-1 font-semibold text-[var(--text-primary)]">{pt ? fmtNum(pt.mid, 2) : '—'}</span>
                    </td>
                    <td className={`px-1.5 py-1 text-[var(--series-4)] ${pBg}`}>{pt ? fmtPct(pt.iv, 1) : '—'}</td>
                    {showAllGreeks && (
                      <>
                        <td className={`px-1.5 py-1 text-[var(--text-primary)] ${pBg}`}>{pt ? pt.delta.toFixed(2) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--text-muted)] ${pBg}`}>{pt ? pt.gamma.toFixed(3) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--neg)]/80 ${pBg}`}>{pt ? fmtNum(pt.theta, 2) : '—'}</td>
                        <td className={`px-1.5 py-1 text-[var(--text-muted)] ${pBg}`}>{pt ? fmtNum(pt.vega, 2) : '—'}</td>
                      </>
                    )}
                    <td className={`px-1.5 py-1 text-[var(--text-secondary)] ${pBg}`}>{pt ? fmtCount(pt.contract.volume) : '—'}</td>
                    <td className={`px-1.5 py-1 text-[var(--text-secondary)] ${pBg}`}>{pt ? fmtCount(pt.contract.openInterest) : '—'}</td>
                    <td className={`px-1.5 py-1 text-[var(--neg)] ${pBg}`}>{pt ? fmtGexShort(pt.gex) : '—'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};
