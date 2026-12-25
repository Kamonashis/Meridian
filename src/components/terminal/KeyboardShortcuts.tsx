import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { getFlowLinks } from '../../lib/terminal/workspace-flow';

const SHORTCUT_ROWS: { keys: string; action: string; group: string }[] = [
  { group: 'Navigation', keys: '/  or  Ctrl+K', action: 'Open Command Palette' },
  { group: 'Navigation', keys: 'Ctrl+B  or  ]', action: 'Toggle Watchlist Rail' },
  { group: 'Navigation', keys: 'Ctrl+J', action: 'Toggle Quant Co-Pilot Drawer' },
  { group: 'Navigation', keys: '↑ / ↓', action: 'Navigate palette rows' },
  { group: 'Navigation', keys: 'Tab', action: 'Autocomplete active token + space' },
  { group: 'Navigation', keys: 'Enter', action: 'Execute command' },
  { group: 'Navigation', keys: 'Esc', action: 'Close palette, modal, or drawer' },
  { group: 'Flow', keys: 'J / K', action: 'Next / previous ticker in watchlist' },
  { group: 'Flow', keys: 'Alt+← / Alt+→', action: 'Navigate workspace history back / forward' },
  { group: 'Flow', keys: 'Alt+1 … Alt+6', action: 'Jump to linked workspace in Flow ribbon' },
  { group: 'Terminal', keys: 'Shift+T', action: 'Toggle Dark / Light theme' },
  { group: 'Terminal', keys: 'Shift+G', action: 'Toggle TAPE GEX overlays' },
  { group: 'Terminal', keys: '?', action: 'Toggle keyboard shortcuts sheet' },
  { group: 'Syntax', keys: 'NVDA VOL 2Y', action: 'Switch ticker, workspace & range' },
  { group: 'Syntax', keys: 'REG STRESS', action: 'Filter conditioning regime' },
  { group: 'Syntax', keys: 'BOOK AAPL 50', action: 'Append equity to STRESS book' },
  { group: 'Syntax', keys: 'PDF / SHARE', action: 'Export PDF or copy snapshot link' },
];

export const KeyboardShortcuts: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const { isShortcutHelpOpen, setShortcutHelpOpen } = useQuantStore(
    useShallow((s) => ({
      isShortcutHelpOpen: s.isShortcutHelpOpen,
      setShortcutHelpOpen: s.setShortcutHelpOpen,
    })),
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );
      const key = e.key;
      const state = storeApi.getState();

      // Always allow Cmd/Ctrl+K to open or toggle palette
      if ((key === 'k' || key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (state.isCommandPaletteOpen) state.closeCommandPalette();
        else state.openCommandPalette();
        return;
      }

      // Always allow Cmd/Ctrl+B to toggle watchlist rail
      if ((key === 'b' || key === 'B') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        state.toggleWatchlist();
        return;
      }

      // Always allow Cmd/Ctrl+J to toggle Co-Pilot drawer
      if ((key === 'j' || key === 'J') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        state.toggleCopilot();
        return;
      }

      // Escape closes palette, modals, or mobile drawers
      if (key === 'Escape') {
        if (state.logTradeDraft) {
          e.preventDefault();
          state.closeLogTradeModal();
          return;
        }
        if (state.isCommandPaletteOpen) {
          e.preventDefault();
          state.closeCommandPalette();
          return;
        }
        if (state.isShortcutHelpOpen) {
          e.preventDefault();
          state.setShortcutHelpOpen(false);
          return;
        }
        if (state.isDiagnosticsOpen) {
          e.preventDefault();
          state.setDiagnosticsOpen(false);
          return;
        }
        if (state.isCopilotOpen && typeof window !== 'undefined' && window.innerWidth < 1024) {
          e.preventDefault();
          state.setCopilotOpen(false);
          return;
        }
        if (state.isWatchlistOpen && typeof window !== 'undefined' && window.innerWidth < 1024) {
          e.preventDefault();
          state.setWatchlistOpen(false);
        }
        return;
      }

      // Alt-chord flow navigation (works even outside editable focus)
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        if (key === 'ArrowLeft') {
          e.preventDefault();
          state.goBackNav();
          return;
        }
        if (key === 'ArrowRight') {
          e.preventDefault();
          state.goForwardNav();
          return;
        }
        if (!inEditable && key >= '1' && key <= '6') {
          const idx = Number(key) - 1;
          const links = getFlowLinks(state.workspace);
          const targetLink = links[idx];
          if (targetLink) {
            e.preventDefault();
            state.setWorkspace(targetLink.id);
          }
          return;
        }
      }

      // Ignore remaining single-key shortcuts while typing in editable controls
      if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;

      if (key === 'j' || key === 'J') {
        e.preventDefault();
        state.stepWatchlist(1);
        return;
      }

      if (key === 'k' || key === 'K') {
        e.preventDefault();
        state.stepWatchlist(-1);
        return;
      }

      if (key === '/') {
        e.preventDefault();
        state.openCommandPalette();
        return;
      }

      if (key === ']') {
        e.preventDefault();
        state.toggleWatchlist();
        return;
      }

      if (key === '?' || (e.shiftKey && key === '/')) {
        e.preventDefault();
        state.toggleShortcutHelp();
        return;
      }

      if (e.shiftKey && (key === 'T' || key === 't')) {
        e.preventDefault();
        state.toggleTheme();
        return;
      }

      if (e.shiftKey && (key === 'G' || key === 'g')) {
        e.preventDefault();
        const next = !state.showOptionsLevelsOnTape;
        state.setShowOptionsLevelsOnTape(next);
        state.setToast({
          message: next ? 'TAPE GEX overlays enabled (γ-Flip / CW / PW).' : 'TAPE GEX overlays hidden.',
          tone: 'info',
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [storeApi]);

  if (!isShortcutHelpOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-3 pt-[14vh]"
      onClick={() => setShortcutHelpOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts reference"
      data-testid="shortcut-help-modal"
    >
      <div
        className="w-[420px] max-w-[calc(100vw-16px)] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_16px_48px_rgba(0,0,0,0.45)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-9 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <div className="flex items-center gap-2">
            <Keyboard className="h-3.5 w-3.5 text-[var(--accent-primary)] shrink-0" />
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
              Keyboard Shortcuts &amp; Command Grammar
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShortcutHelpOpen(false)}
            aria-label="Close keyboard shortcuts"
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="h-6 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[9px] font-mono uppercase tracking-[0.07em] text-[var(--text-muted)]">
                <th className="text-left font-medium px-3">Binding</th>
                <th className="text-left font-medium px-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUT_ROWS.map((row, idx) => (
                <tr
                  key={`${row.keys}-${idx}`}
                  className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]"
                >
                  <td className="px-3 font-mono text-[10px] font-medium text-[var(--accent-primary)] whitespace-nowrap">
                    {row.keys}
                  </td>
                  <td className="px-3 text-[11px] text-[var(--text-secondary)]">
                    {row.action}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="h-[26px] px-3 flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[9px] text-[var(--text-muted)]">
          <span>PRESS ? TO TOGGLE</span>
          <span>ESC CLOSE</span>
        </div>
      </div>
    </div>
  );
};
