import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { captureFrozenSnapshot } from '../../stores/quant-store';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import type { BlotterTrade, TradeAssetClass, TradeDirection } from '../../lib/quant/blotter';
import { fmtNum, fmtPct } from '../../lib/format';

export const LogTradeModal: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const { draft, closeLogTradeModal, addBlotterTrade, setToast } = useQuantStore(
    useShallow((s) => ({
      draft: s.logTradeDraft,
      closeLogTradeModal: s.closeLogTradeModal,
      addBlotterTrade: s.addBlotterTrade,
      setToast: s.setToast,
    })),
  );

  const [symbol, setSymbol] = useState('');
  const [direction, setDirection] = useState<TradeDirection>('LONG');
  const [assetClass, setAssetClass] = useState<TradeAssetClass>('EQUITY');
  const [quantity, setQuantity] = useState('100');
  const [entryPrice, setEntryPrice] = useState('');
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [stopLoss, setStopLoss] = useState('');
  const [target, setTarget] = useState('');
  const [fees, setFees] = useState('0');
  const [tags, setTags] = useState('');
  const [thesis, setThesis] = useState('');

  useEffect(() => {
    if (!draft) return;
    setSymbol(draft.symbol.toUpperCase());
    setDirection(draft.direction ?? 'LONG');
    setAssetClass(draft.assetClass ?? 'EQUITY');
    setQuantity(String(draft.quantity ?? 100));
    setEntryPrice(draft.entryPrice && draft.entryPrice > 0 ? String(Number(draft.entryPrice.toFixed(4))) : '');
    setEntryDate(new Date().toISOString().slice(0, 10));
    setStopLoss(draft.stopLossPrice ? String(draft.stopLossPrice) : '');
    setTarget(draft.targetPrice ? String(draft.targetPrice) : '');
    setFees('0');
    setTags((draft.tags ?? []).join(', '));
    setThesis(draft.thesis ?? '');
  }, [draft]);

  const previewSnap = useMemo(
    () => (draft ? captureFrozenSnapshot(storeApi.getState(), draft.sourceWorkspace, draft.headlineNote) : null),
    [draft, storeApi],
  );

  if (!draft || !previewSnap) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = symbol.trim().toUpperCase();
    const qty = Number(quantity);
    const px = Number(entryPrice);
    if (!sym || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(px) || px <= 0) {
      setToast({ message: 'Enter valid symbol, positive quantity, and entry price.', tone: 'warn' });
      return;
    }
    const stopVal = stopLoss.trim() ? Number(stopLoss) : null;
    const targetVal = target.trim() ? Number(target) : null;
    const feeVal = Number(fees);
    const now = new Date().toISOString();

    const trade: BlotterTrade = {
      id: `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      symbol: sym,
      direction,
      assetClass,
      status: 'OPEN',
      quantity: qty,
      entryDate: /^\d{4}-\d{2}-\d{2}$/.test(entryDate) ? entryDate : now.slice(0, 10),
      entryPrice: px,
      stopLossPrice: stopVal !== null && Number.isFinite(stopVal) && stopVal > 0 ? stopVal : null,
      targetPrice: targetVal !== null && Number.isFinite(targetVal) && targetVal > 0 ? targetVal : null,
      exitDate: null,
      exitPrice: null,
      fees: Number.isFinite(feeVal) && feeVal >= 0 ? feeVal : 0,
      thesis: thesis.trim(),
      postMortem: '',
      tags: tags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 8),
      sourceWorkspace: draft.sourceWorkspace,
      entrySnapshot: captureFrozenSnapshot(storeApi.getState(), draft.sourceWorkspace, draft.headlineNote),
      ...(draft.copilotMemo ? { copilotMemo: draft.copilotMemo } : {}),
      createdAt: now,
      updatedAt: now,
    };

    addBlotterTrade(trade);
    setToast({
      message: `Logged ${trade.direction} ${trade.quantity} ${trade.symbol} @ ${trade.entryPrice} with frozen ${draft.sourceWorkspace} snapshot.`,
      tone: 'success',
    });
    closeLogTradeModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3"
      onClick={closeLogTradeModal}
      role="dialog"
      aria-modal="true"
      aria-label="Log Trade to Blotter"
      data-testid="log-trade-modal"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-[460px] max-w-[calc(100vw-24px)] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_16px_48px_rgba(0,0,0,0.45)] flex flex-col"
      >
        <div className="h-9 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
              Log Trade → BLOTTER
            </span>
            <span className="font-mono text-[9px] px-1.5 py-0.5 border border-[var(--accent-primary)]/40 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
              {draft.sourceWorkspace}
            </span>
          </div>
          <button
            type="button"
            onClick={closeLogTradeModal}
            aria-label="Close modal"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Frozen Entry-State Snapshot Preview */}
        <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9px] text-[var(--text-muted)]">
          <span>
            REG: <strong className="text-[var(--text-primary)]">{previewSnap.regimeLabel}</strong>
          </span>
          <span>
            RV21: <strong className="text-[var(--text-primary)]">{previewSnap.rv21 !== null ? fmtPct(previewSnap.rv21, 1) : '—'}</strong>
          </span>
          <span>
            VRP: <strong className="text-[var(--text-primary)]">{previewSnap.vrpVolPts !== null ? `${fmtNum(previewSnap.vrpVolPts, 1)}v` : '—'}</strong>
          </span>
          <span>
            β63: <strong className="text-[var(--text-primary)]">{previewSnap.beta63 !== null ? fmtNum(previewSnap.beta63, 2) : '—'}</strong>
          </span>
          <span>
            γ-Flip: <strong className="text-[var(--text-primary)]">{previewSnap.zeroGammaFlip !== null ? fmtNum(previewSnap.zeroGammaFlip, 2) : '—'}</strong>
          </span>
        </div>

        <div className="p-3 space-y-2.5 text-[11px]">
          <div className="grid grid-cols-3 gap-2">
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Symbol
              <input
                type="text"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                required
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Direction
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as TradeDirection)}
                className="mt-0.5 w-full h-7 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Class
              <select
                value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as TradeAssetClass)}
                className="mt-0.5 w-full h-7 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="EQUITY">EQUITY</option>
                <option value="PAIR">PAIR</option>
                <option value="OPTION_STRUCTURE">OPT STRUCT</option>
                <option value="PORTFOLIO">PORTFOLIO</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Quantity
              <input
                type="number"
                step="any"
                min="0.0001"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Entry Price
              <input
                type="number"
                step="any"
                min="0.0001"
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                required
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Entry Date
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                required
                className="mt-0.5 w-full h-7 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Stop Loss (1R)
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="Optional"
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Target
              <input
                type="number"
                step="any"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="Optional"
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
            <label className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Fees ($)
              <input
                type="number"
                step="any"
                min="0"
                value={fees}
                onChange={(e) => setFees(e.target.value)}
                className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </label>
          </div>

          <label className="block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Tags (comma-separated)
            <input
              type="text"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="gamma-flip, momentum, earnings"
              className="mt-0.5 w-full h-7 px-2 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>

          <label className="block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Entry Thesis
            <textarea
              value={thesis}
              onChange={(e) => setThesis(e.target.value)}
              rows={3}
              placeholder="Describe entry edge, regime alignment, and invalidation..."
              className="mt-0.5 w-full px-2 py-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-sans text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </label>
        </div>

        <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={closeLogTradeModal}
            className="h-7 px-3 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] uppercase text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-7 px-3 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] font-mono text-[10px] font-semibold uppercase cursor-pointer transition-colors"
          >
            Save Trade Snapshot
          </button>
        </div>
      </form>
    </div>
  );
};
