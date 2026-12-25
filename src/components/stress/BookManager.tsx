import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2, RefreshCw, Briefcase } from 'lucide-react';
import type { PortfolioPosition, StressApiResponse } from '../../lib/quant/types';
import type { PortfolioTelemetry } from '../../lib/quant/stress';
import { blackScholesGreeks, timeToExpiryYears } from '../../lib/quant/options';
import { PORTFOLIO_PRESETS, type PortfolioPresetId } from '../../stores/quant-store';
import { KpiStrip, Panel } from '../terminal/Panel';
import { DataBadge } from '../terminal/DataBadge';
import { fmtNum, fmtPrice } from '../../lib/format';

interface BookManagerProps {
  positions: PortfolioPosition[];
  telemetry: PortfolioTelemetry;
  activePresetId: string | null;
  activeSymbol: string;
  activeSymbolPrice: number | null;
  stressData: StressApiResponse | null;
  stressLoading: boolean;
  onAddPosition: (pos: PortfolioPosition) => void;
  onUpdatePosition: (id: string, patch: Partial<PortfolioPosition>) => void;
  onRemovePosition: (id: string) => void;
  onClearPortfolio: () => void;
  onLoadPreset: (presetId: PortfolioPresetId) => void;
  onAddActiveTicker: () => void;
  onRefreshData: () => void;
}

function fmtUsd(v: number, digits = 0): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export const BookManager: React.FC<BookManagerProps> = ({
  positions,
  telemetry,
  activePresetId,
  activeSymbol,
  activeSymbolPrice,
  stressData,
  stressLoading,
  onAddPosition,
  onUpdatePosition,
  onRemovePosition,
  onClearPortfolio,
  onLoadPreset,
  onAddActiveTicker,
  onRefreshData,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [addKind, setAddKind] = useState<'EQUITY' | 'OPTION'>('EQUITY');
  const [symInput, setSymInput] = useState('MSFT');
  const [sideInput, setSideInput] = useState<'LONG' | 'SHORT'>('LONG');
  const [qtyInput, setQtyInput] = useState(100);
  const [optType, setOptType] = useState<'CALL' | 'PUT'>('PUT');
  const [strikeInput, setStrikeInput] = useState(400);
  const [expInput, setExpInput] = useState(() => new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10));
  const [ivInput, setIvInput] = useState(25);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSym = symInput.trim().toUpperCase();
    if (!cleanSym) return;
    const liveSpot = stressData?.spots[cleanSym] ?? (addKind === 'OPTION' ? strikeInput : 100);
    const id = `${cleanSym.toLowerCase()}_${Date.now().toString(36)}`;
    if (addKind === 'EQUITY') {
      onAddPosition({
        id,
        kind: 'EQUITY',
        symbol: cleanSym,
        side: sideInput,
        quantity: Math.max(1, Math.round(qtyInput)),
        entryPrice: Number(liveSpot.toFixed(2)),
        currentPrice: Number(liveSpot.toFixed(2)),
      });
    } else {
      const ivDec = Math.max(0.05, Math.min(3.0, ivInput / 100));
      onAddPosition({
        id,
        kind: 'OPTION',
        symbol: cleanSym,
        optionType: optType,
        side: sideInput,
        strike: Math.max(0.5, strikeInput),
        expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(expInput)
          ? expInput
          : new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10),
        contracts: Math.max(1, Math.round(qtyInput)),
        multiplier: 100,
        entryPrice: Math.max(0.05, Number((liveSpot * 0.03).toFixed(2))),
        currentPrice: Math.max(0.05, Number((liveSpot * 0.03).toFixed(2))),
        impliedVol: ivDec,
        dividendYield: stressData?.dividendYields[cleanSym] ?? 0,
      });
    }
  };

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
      {/* Live Book Telemetry Ribbon */}
      <KpiStrip
        items={[
          { label: 'Gross Exposure', value: fmtUsd(telemetry.grossExposure), sub: `${positions.length} pos` },
          { label: 'Net Exposure', value: fmtUsd(telemetry.netExposure), tone: telemetry.netExposure >= 0 ? 'positive' : 'negative' },
          { label: 'Total Mkt Value', value: fmtUsd(telemetry.totalMarketValue), tone: 'amber' },
          { label: 'Margin / Cash', value: fmtUsd(telemetry.cashMarginNotional), sub: 'Reg-T est.' },
          { label: 'Net Delta ($)', value: fmtUsd(telemetry.netDeltaDollars), tone: telemetry.netDeltaDollars >= 0 ? 'positive' : 'negative' },
          { label: '$ Gamma (1%)', value: fmtUsd(telemetry.dollarGamma1Pct), tone: telemetry.dollarGamma1Pct >= 0 ? 'positive' : 'negative' },
          { label: 'Vega / +1v', value: fmtUsd(telemetry.vegaPerVolPt), tone: 'cyan' },
          { label: 'Theta ($/d) · Vanna', value: `${fmtUsd(telemetry.thetaPerDay)} · ${fmtNum(telemetry.netVanna, 0)}`, tone: telemetry.thetaPerDay >= 0 ? 'positive' : 'negative' },
        ]}
      />

      <Panel
        title="Multi-Asset Portfolio Book"
        subtitle={stressData ? `${stressData.symbols.length} unique underlyings · Rf ${(stressData.riskFreeRate * 100).toFixed(2)}% · ${stressData.lookbackDates.length} aligned sessions` : 'LocalStorage-persisted equity & options ledger'}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {stressData && <DataBadge status={stressData.provenance} />}
            <button
              type="button"
              onClick={onAddActiveTicker}
              disabled={!activeSymbolPrice || activeSymbolPrice <= 0}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--series-4)]/50 bg-[var(--accent-cyan-soft)] px-2 text-[10px] font-mono font-medium text-[var(--series-4)] hover:bg-[var(--series-4)] hover:text-[var(--text-on-accent)] disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
            >
              <Briefcase className="h-3 w-3" />
              Add {activeSymbol}
            </button>
            <button
              type="button"
              onClick={onRefreshData}
              disabled={stressLoading}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 text-[10px] font-mono text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer disabled:opacity-50"
              title="Refetch live spots, IVs & lookback returns"
            >
              <RefreshCw className={`h-3 w-3 ${stressLoading ? 'animate-spin' : ''}`} />
              Sync
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 text-[10px] font-mono text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
            >
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {expanded ? 'Hide Book' : 'Edit Book'}
            </button>
          </div>
        }
      >
        {/* Preset Books Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)] mr-1">Presets</span>
            {PORTFOLIO_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => onLoadPreset(pr.id)}
                title={pr.desc}
                className={`h-[22px] rounded-[2px] border px-2 font-mono text-[10px] cursor-pointer transition-colors ${
                  activePresetId === pr.id
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {pr.label}
              </button>
            ))}
          </div>
          {positions.length > 0 && (
            <button
              type="button"
              onClick={onClearPortfolio}
              className="text-[10px] font-mono text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer"
            >
              Clear Book
            </button>
          )}
        </div>

        {expanded && (
          <div className="flex flex-col">
            {/* Editable Positions Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-2.5 font-medium">Type</th>
                    <th className="px-2.5 font-medium">Symbol</th>
                    <th className="px-2.5 font-medium">Side</th>
                    <th className="px-2.5 font-medium">Spec (Strike / Exp)</th>
                    <th className="px-2.5 font-medium text-right">Qty / Ctr</th>
                    <th className="px-2.5 font-medium text-right">Spot</th>
                    <th className="px-2.5 font-medium text-right">Mark</th>
                    <th className="px-2.5 font-medium text-right">IV %</th>
                    <th className="px-2.5 font-medium text-right">Mkt Val</th>
                    <th className="px-2.5 font-medium text-right">Δ ($)</th>
                    <th className="px-2.5 font-medium text-right">Del</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-3 py-5 text-center text-[var(--text-muted)]">
                        Book is empty. Select a preset above, add a ticker, or send a strategy from STRAT.
                      </td>
                    </tr>
                  ) : (
                    positions.map((pos) => {
                      const sign = pos.side === 'LONG' ? 1 : -1;
                      const spot = stressData?.spots[pos.symbol] ?? (pos.kind === 'EQUITY' ? pos.currentPrice : 0);
                      const rf = stressData?.riskFreeRate ?? 0.043;
                      let mv = 0;
                      let deltaDollars = 0;
                      if (pos.kind === 'EQUITY') {
                        const effS = spot > 0 ? spot : pos.currentPrice;
                        mv = sign * pos.quantity * effS;
                        deltaDollars = mv;
                      } else {
                        const effS = spot > 0 ? spot : pos.strike;
                        const T = Math.max(1 / 3650, timeToExpiryYears(pos.expiryDate));
                        const g = blackScholesGreeks(pos.optionType === 'CALL' ? 'call' : 'put', effS, pos.strike, T, rf, Math.max(0.03, pos.impliedVol), pos.dividendYield);
                        const mult = sign * pos.contracts * pos.multiplier;
                        mv = mult * g.price;
                        deltaDollars = mult * g.delta * effS;
                      }
                      const row = { marketValue: mv, deltaDollars };
                      return (
                        <tr key={pos.id} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/50 transition-colors">
                          <td className="px-2.5">
                            <span
                              className={`inline-flex items-center h-[18px] text-[10px] font-medium px-1.5 rounded-[2px] border ${
                                pos.kind === 'EQUITY'
                                  ? 'border-[var(--series-4)]/40 bg-[var(--accent-cyan-soft)] text-[var(--series-4)]'
                                  : 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                              }`}
                            >
                              {pos.kind === 'EQUITY' ? 'EQ' : pos.optionType}
                            </span>
                          </td>
                          <td className="px-2.5 font-semibold text-[var(--text-primary)]">{pos.symbol}</td>
                          <td className="px-2.5">
                            <button
                              type="button"
                              onClick={() => onUpdatePosition(pos.id, { side: pos.side === 'LONG' ? 'SHORT' : 'LONG' })}
                              className={`h-[18px] text-[10px] font-semibold px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] cursor-pointer ${
                                pos.side === 'LONG' ? 'text-[var(--pos)]' : 'text-[var(--neg)]'
                              }`}
                            >
                              {pos.side}
                            </button>
                          </td>
                          <td className="px-2.5 text-[10px] text-[var(--text-secondary)]">
                            {pos.kind === 'EQUITY' ? (
                              'Shares'
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                <input
                                  type="number"
                                  step="1"
                                  value={pos.strike}
                                  onChange={(e) => onUpdatePosition(pos.id, { strike: Math.max(0.5, Number(e.target.value) || pos.strike) })}
                                  aria-label={`${pos.symbol} strike`}
                                  className="h-5 w-14 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                                />
                                <span>{pos.expiryDate}</span>
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 text-right">
                            <input
                              type="number"
                              min={1}
                              step={pos.kind === 'EQUITY' ? 10 : 1}
                              value={pos.kind === 'EQUITY' ? pos.quantity : pos.contracts}
                              onChange={(e) => {
                                const v = Math.max(1, Math.round(Number(e.target.value) || 1));
                                if (pos.kind === 'EQUITY') onUpdatePosition(pos.id, { quantity: v });
                                else onUpdatePosition(pos.id, { contracts: v });
                              }}
                              aria-label={`${pos.symbol} quantity`}
                              className="h-5 w-16 text-right rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                            />
                          </td>
                          <td className="px-2.5 text-right text-[var(--text-secondary)]">
                            {spot > 0 ? fmtPrice(spot, 'USD') : '—'}
                          </td>
                          <td className="px-2.5 text-right text-[var(--text-primary)]">
                            {fmtPrice(pos.currentPrice, 'USD')}
                          </td>
                          <td className="px-2.5 text-right">
                            {pos.kind === 'OPTION' ? (
                              <input
                                type="number"
                                step="0.5"
                                min={2}
                                max={300}
                                value={Number((pos.impliedVol * 100).toFixed(1))}
                                onChange={(e) => onUpdatePosition(pos.id, { impliedVol: Math.max(0.02, (Number(e.target.value) || 20) / 100) })}
                                aria-label={`${pos.symbol} implied volatility`}
                                className="h-5 w-14 text-right rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                              />
                            ) : (
                              <span className="text-[var(--text-muted)]">—</span>
                            )}
                          </td>
                          <td className={`px-2.5 text-right ${(row?.marketValue ?? 0) >= 0 ? 'text-[var(--text-primary)]' : 'text-[var(--neg)]'}`}>
                            {row ? fmtUsd(row.marketValue) : '—'}
                          </td>
                          <td className={`px-2.5 text-right ${(row?.deltaDollars ?? 0) >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                            {row ? fmtUsd(row.deltaDollars) : '—'}
                          </td>
                          <td className="px-2.5 text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${pos.symbol}`}
                              onClick={() => onRemovePosition(pos.id)}
                              className="p-0.5 text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Inline Add Position Form */}
            <form
              onSubmit={handleAddSubmit}
              className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 font-mono text-[10px]"
            >
              <span className="text-[var(--text-muted)] uppercase tracking-[0.06em] mr-1">Add</span>
              <select
                value={addKind}
                onChange={(e) => setAddKind(e.target.value as 'EQUITY' | 'OPTION')}
                aria-label="Position kind"
                className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="EQUITY">Equity</option>
                <option value="OPTION">Option</option>
              </select>
              <input
                type="text"
                value={symInput}
                onChange={(e) => setSymInput(e.target.value.toUpperCase())}
                placeholder="Ticker"
                aria-label="Ticker symbol"
                className="h-6 w-20 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <select
                value={sideInput}
                onChange={(e) => setSideInput(e.target.value as 'LONG' | 'SHORT')}
                aria-label="Side"
                className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
              <input
                type="number"
                min={1}
                value={qtyInput}
                onChange={(e) => setQtyInput(Math.max(1, Number(e.target.value) || 1))}
                placeholder={addKind === 'EQUITY' ? 'Shares' : 'Ctr'}
                aria-label={addKind === 'EQUITY' ? 'Shares' : 'Contracts'}
                className="h-6 w-16 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
              {addKind === 'OPTION' && (
                <>
                  <select
                    value={optType}
                    onChange={(e) => setOptType(e.target.value as 'CALL' | 'PUT')}
                    aria-label="Option type"
                    className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  >
                    <option value="CALL">CALL</option>
                    <option value="PUT">PUT</option>
                  </select>
                  <input
                    type="number"
                    step="1"
                    value={strikeInput}
                    onChange={(e) => setStrikeInput(Math.max(0.5, Number(e.target.value) || 100))}
                    placeholder="Strike"
                    aria-label="Strike price"
                    className="h-6 w-16 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <input
                    type="date"
                    value={expInput}
                    onChange={(e) => setExpInput(e.target.value)}
                    aria-label="Expiry date"
                    className="h-6 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <input
                    type="number"
                    step="1"
                    min={5}
                    max={250}
                    value={ivInput}
                    onChange={(e) => setIvInput(Math.max(5, Number(e.target.value) || 25))}
                    placeholder="IV%"
                    aria-label="Implied volatility percent"
                    className="h-6 w-14 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1 h-6 rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2.5 text-[10px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
              >
                <Plus className="h-3 w-3" /> Add Position
              </button>
            </form>
          </div>
        )}
      </Panel>
    </div>
  );
};
