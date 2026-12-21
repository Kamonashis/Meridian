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
    <div className="flex flex-col min-w-0">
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

      <div className="px-2 pt-2">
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
                className="flex items-center gap-1 rounded-sm border border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)] hover:text-slate-950 disabled:opacity-40 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Briefcase className="h-3 w-3" />
                Add {activeSymbol}
              </button>
              <button
                type="button"
                onClick={onRefreshData}
                disabled={stressLoading}
                className="flex items-center gap-1 rounded-sm border t-border t-surface-alt px-2 py-0.5 text-[10px] font-mono t-text hover:border-[var(--accent-amber)] cursor-pointer disabled:opacity-50"
                title="Refetch live spots, IVs & lookback returns"
              >
                <RefreshCw className={`h-3 w-3 ${stressLoading ? 'animate-spin' : ''}`} />
                Sync
              </button>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="flex items-center gap-1 rounded-sm border t-border t-surface-alt px-2 py-0.5 text-[10px] font-mono t-text hover:border-[var(--accent-amber)] cursor-pointer"
              >
                {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                {expanded ? 'Hide Book' : 'Edit Book'}
              </button>
            </div>
          }
        >
          {/* Preset Books Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b t-border t-surface-alt">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] font-mono t-text-muted uppercase mr-1">Presets:</span>
              {PORTFOLIO_PRESETS.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => onLoadPreset(pr.id)}
                  title={pr.desc}
                  className={`num rounded-sm border px-2 py-0.5 text-[10px] cursor-pointer transition-colors ${
                    activePresetId === pr.id
                      ? 'border-[var(--accent-amber)] bg-[var(--accent-amber)] text-slate-950 font-semibold'
                      : 't-border t-surface t-text hover:border-[var(--accent-amber)]'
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
                className="text-[10px] font-mono t-text-muted hover:text-[var(--accent-rose)] cursor-pointer"
              >
                Clear Book
              </button>
            )}
          </div>

          {expanded && (
            <div className="flex flex-col">
              {/* Editable Positions Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] font-mono">
                  <thead>
                    <tr className="border-b t-border t-surface-alt t-text-muted">
                      <th className="px-2 py-1">Type</th>
                      <th className="px-2 py-1">Symbol</th>
                      <th className="px-2 py-1">Side</th>
                      <th className="px-2 py-1">Spec (Strike / Exp)</th>
                      <th className="px-2 py-1 text-right">Qty / Ctr</th>
                      <th className="px-2 py-1 text-right">Spot</th>
                      <th className="px-2 py-1 text-right">Mark</th>
                      <th className="px-2 py-1 text-right">IV %</th>
                      <th className="px-2 py-1 text-right">Mkt Val</th>
                      <th className="px-2 py-1 text-right">Δ ($)</th>
                      <th className="px-2 py-1 text-right">Del</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="px-3 py-5 text-center t-text-muted">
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
                          <tr key={pos.id} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]/40">
                            <td className="px-2 py-1">
                              <span
                                className={`num text-[10px] font-semibold px-1 py-0.5 rounded-sm border ${
                                  pos.kind === 'EQUITY'
                                    ? 'border-[var(--accent-cyan)]/40 text-[var(--accent-cyan)]'
                                    : 'border-[var(--accent-amber)]/40 text-[var(--accent-amber)]'
                                }`}
                              >
                                {pos.kind === 'EQUITY' ? 'EQ' : pos.optionType}
                              </span>
                            </td>
                            <td className="px-2 py-1 num font-semibold t-text">{pos.symbol}</td>
                            <td className="px-2 py-1">
                              <button
                                type="button"
                                onClick={() => onUpdatePosition(pos.id, { side: pos.side === 'LONG' ? 'SHORT' : 'LONG' })}
                                className={`num text-[10px] font-semibold px-1.5 py-0.5 rounded-sm border t-border cursor-pointer ${
                                  pos.side === 'LONG' ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'
                                }`}
                              >
                                {pos.side}
                              </button>
                            </td>
                            <td className="px-2 py-1 num text-[10px] t-text-secondary">
                              {pos.kind === 'EQUITY' ? (
                                'Shares'
                              ) : (
                                <span className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    step="1"
                                    value={pos.strike}
                                    onChange={(e) => onUpdatePosition(pos.id, { strike: Math.max(0.5, Number(e.target.value) || pos.strike) })}
                                    aria-label={`${pos.symbol} strike`}
                                    className="num w-14 rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text"
                                  />
                                  <span>{pos.expiryDate}</span>
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1 text-right">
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
                                className="num w-16 text-right rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text"
                              />
                            </td>
                            <td className="px-2 py-1 text-right num t-text-secondary">
                              {spot > 0 ? fmtPrice(spot, 'USD') : '—'}
                            </td>
                            <td className="px-2 py-1 text-right num t-text">
                              {fmtPrice(pos.currentPrice, 'USD')}
                            </td>
                            <td className="px-2 py-1 text-right">
                              {pos.kind === 'OPTION' ? (
                                <input
                                  type="number"
                                  step="0.5"
                                  min={2}
                                  max={300}
                                  value={Number((pos.impliedVol * 100).toFixed(1))}
                                  onChange={(e) => onUpdatePosition(pos.id, { impliedVol: Math.max(0.02, (Number(e.target.value) || 20) / 100) })}
                                  aria-label={`${pos.symbol} implied volatility`}
                                  className="num w-14 text-right rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text"
                                />
                              ) : (
                                <span className="t-text-muted">—</span>
                              )}
                            </td>
                            <td className={`px-2 py-1 text-right num ${(row?.marketValue ?? 0) >= 0 ? 't-text' : 'text-[var(--accent-rose)]'}`}>
                              {row ? fmtUsd(row.marketValue) : '—'}
                            </td>
                            <td className={`px-2 py-1 text-right num ${(row?.deltaDollars ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                              {row ? fmtUsd(row.deltaDollars) : '—'}
                            </td>
                            <td className="px-2 py-1 text-right">
                              <button
                                type="button"
                                aria-label={`Remove ${pos.symbol}`}
                                onClick={() => onRemovePosition(pos.id)}
                                className="p-1 t-text-muted hover:text-[var(--accent-rose)] cursor-pointer"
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
                className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-t t-border t-surface-alt font-mono text-[10px]"
              >
                <span className="t-text-muted uppercase mr-1">Add:</span>
                <select
                  value={addKind}
                  onChange={(e) => setAddKind(e.target.value as 'EQUITY' | 'OPTION')}
                  aria-label="Position kind"
                  className="rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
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
                  className="num w-20 rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
                />
                <select
                  value={sideInput}
                  onChange={(e) => setSideInput(e.target.value as 'LONG' | 'SHORT')}
                  aria-label="Side"
                  className="rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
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
                  className="num w-16 rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
                />
                {addKind === 'OPTION' && (
                  <>
                    <select
                      value={optType}
                      onChange={(e) => setOptType(e.target.value as 'CALL' | 'PUT')}
                      aria-label="Option type"
                      className="rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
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
                      className="num w-16 rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
                    />
                    <input
                      type="date"
                      value={expInput}
                      onChange={(e) => setExpInput(e.target.value)}
                      aria-label="Expiry date"
                      className="num rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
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
                      className="num w-14 rounded-sm border t-border t-surface px-1.5 py-1 text-[10px] t-text"
                    />
                  </>
                )}
                <button
                  type="submit"
                  className="flex items-center gap-1 rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-2.5 py-1 text-[10px] font-semibold text-[var(--accent-amber)] hover:bg-[var(--accent-amber)] hover:text-slate-950 cursor-pointer transition-colors"
                >
                  <Plus className="h-3 w-3" /> Add Position
                </button>
              </form>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};
