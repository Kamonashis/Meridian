import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, CornerDownLeft, Search } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import {
  QUICK_TERMINAL_ACTIONS,
  WORKSPACE_CATALOG,
  getTabCompletions,
  parseCommand,
  type ExecuteDescriptor,
  type PreviewPill,
} from '../../lib/terminal/command-parser';
import { exportActiveWorkspacePdf, exportExecutiveDossierPdf } from '../../lib/export/pdf-report';
import { buildJsonSnapshot, buildWorkspaceCsv, triggerFileDownload } from '../../lib/export/csv-export';
import { encodeSnapshotUrl } from '../../lib/export/snapshot';
import type { SearchResult } from '../../lib/quant/types';

type SectionKey =
  | 'EXECUTE COMMAND'
  | 'MATCHING TICKERS'
  | 'RECENT COMMANDS'
  | 'WORKSPACES'
  | 'TERMINAL ACTIONS';

interface PaletteRow {
  key: string;
  section: SectionKey;
  command: string;
  leftPrimary: string;
  leftSecondary?: string;
  rightLabel?: string;
  pills?: PreviewPill[];
  tabToken?: string;
  execute: ExecuteDescriptor;
}

const PILL_TONE_CLASSES: Record<PreviewPill['tone'], string> = {
  accent: 'border-[var(--accent-primary)]/50 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]',
  cyan: 'border-[var(--series-4)]/50 bg-[var(--accent-cyan-soft)] text-[var(--series-4)]',
  pos: 'border-[var(--pos)]/50 bg-[var(--pos-soft)] text-[var(--pos)]',
  neg: 'border-[var(--neg)]/50 bg-[var(--neg-soft)] text-[var(--neg)]',
  neutral: 'border-[var(--border-strong)] bg-[var(--bg-control)] text-[var(--text-secondary)]',
};

const SECTION_ORDER: SectionKey[] = [
  'EXECUTE COMMAND',
  'MATCHING TICKERS',
  'RECENT COMMANDS',
  'WORKSPACES',
  'TERMINAL ACTIONS',
];

export const CommandPalette: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const chartRegistry = useChartRegistry();
  const {
    isOpen,
    recentCommands,
    watchlistGroups,
    activeSymbol,
    activeWorkspace,
    closeCommandPalette,
  } = useQuantStore(
    useShallow((s) => ({
      isOpen: s.isCommandPaletteOpen,
      recentCommands: s.recentCommands,
      watchlistGroups: s.watchlistGroups,
      activeSymbol: s.symbol,
      activeWorkspace: s.workspace,
      closeCommandPalette: s.closeCommandPalette,
    })),
  );

  const [input, setInput] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [remoteResults, setRemoteResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Focus input immediately on open, reset state on close
  useEffect(() => {
    if (isOpen) {
      setInput('');
      setActiveIdx(0);
      setRemoteResults([]);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [isOpen]);

  // All local watchlist symbols for instant matching + Tab completion
  const localSymbols = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const grp of watchlistGroups) {
      for (const sym of grp.symbols) {
        const up = sym.toUpperCase();
        if (!seen.has(up)) {
          seen.add(up);
          out.push(up);
        }
      }
    }
    return out;
  }, [watchlistGroups]);

  const parsed = useMemo(() => parseCommand(input), [input]);

  // Debounced live Yahoo Finance search when typing a company name or single ticker token (>= 2 chars)
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = input.trim();
    const tokenCount = trimmed.split(/\s+/).filter(Boolean).length;
    if (trimmed.length < 2 || tokenCount > 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const queryToken = tokenCount === 1 ? trimmed : trimmed.split(/\s+/)[0];
        if (queryToken.length < 2) {
          setRemoteResults([]);
          return;
        }
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(queryToken)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { results?: SearchResult[] };
          setRemoteResults(Array.isArray(data.results) ? data.results : []);
        }
      } catch {
        // Ignore abort / network errors silently
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input, isOpen]);

  const rows = useMemo<PaletteRow[]>(() => {
    const out: PaletteRow[] = [];
    const qUpper = input.trim().toUpperCase();

    // 1. EXECUTE COMMAND (whenever a valid compound, conditioning, or action command is parsed)
    if (parsed.executeDescriptor && parsed.intent !== 'EMPTY' && parsed.intent !== 'UNKNOWN') {
      out.push({
        key: 'exec:primary',
        section: 'EXECUTE COMMAND',
        command: input.trim().toUpperCase(),
        leftPrimary: parsed.label,
        rightLabel: 'PRESS ENTER',
        pills: parsed.previewPills,
        execute: parsed.executeDescriptor,
      });
    } else if (parsed.intent === 'UNKNOWN' && parsed.tokens.length >= 2) {
      const completions = getTabCompletions(input, localSymbols);
      if (completions.length > 0) {
        const topCompleted = parseCommand(completions[0]);
        if (topCompleted.executeDescriptor && topCompleted.intent !== 'UNKNOWN' && topCompleted.intent !== 'EMPTY') {
          out.push({
            key: 'exec:completed',
            section: 'EXECUTE COMMAND',
            command: completions[0].trim().toUpperCase(),
            leftPrimary: topCompleted.label,
            rightLabel: 'PRESS ENTER',
            pills: topCompleted.previewPills,
            tabToken: completions[0],
            execute: topCompleted.executeDescriptor,
          });
        }
      }
    }

    // 2. MATCHING TICKERS (local watchlist + live Yahoo Finance search matches)
    if (qUpper.length > 0) {
      const seenSyms = new Set<string>();
      const localMatches = localSymbols.filter((s) => s.includes(qUpper)).slice(0, 6);
      for (const sym of localMatches) {
        seenSyms.add(sym);
        out.push({
          key: `local:${sym}`,
          section: 'MATCHING TICKERS',
          command: sym,
          leftPrimary: sym,
          leftSecondary: 'Watchlist',
          rightLabel: sym === activeSymbol ? 'ACTIVE' : 'LOAD',
          tabToken: `${sym} `,
          execute: { kind: 'COMPOUND_NAV', symbol: sym },
        });
      }
      for (const r of remoteResults) {
        const up = r.symbol.toUpperCase();
        if (seenSyms.has(up)) continue;
        seenSyms.add(up);
        out.push({
          key: `remote:${up}:${r.exchange}`,
          section: 'MATCHING TICKERS',
          command: up,
          leftPrimary: up,
          leftSecondary: r.shortName,
          rightLabel: [r.exchange, r.quoteType].filter(Boolean).join(' · '),
          tabToken: `${up} `,
          execute: { kind: 'COMPOUND_NAV', symbol: up },
        });
      }
    }

    // 3. RECENT COMMANDS (when input is empty or partially matches history)
    const filteredRecent = qUpper
      ? recentCommands.filter((c) => c.includes(qUpper) && c !== qUpper).slice(0, 5)
      : recentCommands.slice(0, 5);
    for (const cmd of filteredRecent) {
      const p = parseCommand(cmd);
      if (!p.executeDescriptor) continue;
      out.push({
        key: `recent:${cmd}`,
        section: 'RECENT COMMANDS',
        command: cmd,
        leftPrimary: cmd,
        leftSecondary: p.label,
        rightLabel: 'RECENT',
        tabToken: `${cmd} `,
        execute: p.executeDescriptor,
      });
    }

    // 4. WORKSPACES (all 12 codes + concise descriptions)
    const wsMatches = qUpper
      ? WORKSPACE_CATALOG.filter(
          (w) =>
            w.id.includes(qUpper) ||
            w.title.toUpperCase().includes(qUpper) ||
            w.shortDesc.toUpperCase().includes(qUpper),
        )
      : WORKSPACE_CATALOG;
    for (const w of wsMatches) {
      out.push({
        key: `ws:${w.id}`,
        section: 'WORKSPACES',
        command: w.id,
        leftPrimary: w.id,
        leftSecondary: w.title,
        rightLabel: w.id === activeWorkspace ? 'CURRENT' : 'WS',
        tabToken: `${w.id} `,
        execute: { kind: 'COMPOUND_NAV', workspace: w.id },
      });
    }

    // 5. TERMINAL ACTIONS
    const actMatches = qUpper
      ? QUICK_TERMINAL_ACTIONS.filter(
          (a) => a.command.includes(qUpper) || a.desc.toUpperCase().includes(qUpper),
        )
      : QUICK_TERMINAL_ACTIONS;
    for (const a of actMatches) {
      const p = parseCommand(a.command);
      if (!p.executeDescriptor) continue;
      out.push({
        key: `act:${a.command}`,
        section: 'TERMINAL ACTIONS',
        command: a.command,
        leftPrimary: a.label,
        leftSecondary: a.desc,
        rightLabel: 'ACTION',
        tabToken: `${a.command} `,
        execute: p.executeDescriptor,
      });
    }

    return out;
  }, [input, parsed, localSymbols, remoteResults, recentCommands, activeSymbol, activeWorkspace]);

  // Clamp active index when rows change
  useEffect(() => {
    setActiveIdx(0);
  }, [input]);

  useEffect(() => {
    const safeIdx = Math.min(activeIdx, Math.max(0, rows.length - 1));
    if (safeIdx !== activeIdx) setActiveIdx(safeIdx);
    rowRefs.current[safeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, rows.length]);

  const executeDescriptor = async (desc: ExecuteDescriptor, rawCommandLabel: string) => {
    if (!desc) return;
    const state = storeApi.getState();
    const record = rawCommandLabel.trim().toUpperCase();
    if (record) state.recordCommand(record);
    closeCommandPalette();

    switch (desc.kind) {
      case 'COMPOUND_NAV': {
        state.applyCompoundNav({
          symbol: desc.symbol,
          workspace: desc.workspace,
          range: desc.range,
          interval: desc.interval,
          pairsLeg2: desc.pairsLeg2,
          allocBasket: desc.allocBasket,
          scanUniverse: desc.scanUniverse,
          autoRunScan: desc.autoRunScan,
        });
        break;
      }
      case 'SET_REGIME': {
        state.setRegimeFilter(desc.regime);
        const name = desc.regime === 'ALL' ? 'ALL' : desc.regime === 0 ? 'LOW VOL' : desc.regime === 1 ? 'NORMAL' : 'STRESS';
        state.setToast({ message: `Regime filter set to ${name}.`, tone: 'info' });
        break;
      }
      case 'SET_BASIS': {
        state.setSeriesBasis(desc.basis);
        state.setToast({ message: `Series basis set to ${desc.basis}.`, tone: 'info' });
        break;
      }
      case 'SET_BENCHMARK': {
        state.setBenchmark(desc.symbol);
        state.setToast({ message: `Benchmark set to ${desc.symbol}.`, tone: 'info' });
        break;
      }
      case 'SET_RANGE': {
        state.setRange(desc.range);
        break;
      }
      case 'SET_INTERVAL': {
        state.setInterval(desc.interval);
        break;
      }
      case 'ADD_WATCHLIST': {
        const added = state.addSymbolToWatchlist(desc.symbol);
        if (!state.isWatchlistOpen && typeof window !== 'undefined' && window.innerWidth >= 1024) {
          state.setWatchlistOpen(true);
        }
        state.setToast({
          message: added
            ? `Added ${desc.symbol} to active watchlist.`
            : `${desc.symbol} is already in this watchlist (or limit reached).`,
          tone: added ? 'success' : 'info',
        });
        break;
      }
      case 'BOOK_EQUITY': {
        let price =
          desc.symbol === state.symbol
            ? (state.liveTicks[desc.symbol]?.price ??
               state.history?.meta.regularMarketPrice ??
               state.history?.bars.at(-1)?.splitAdjClose ??
               0)
            : (state.liveTicks[desc.symbol]?.price ?? state.stressData?.spots[desc.symbol] ?? 0);

        if (!(price > 0)) {
          try {
            const res = await fetch(`/api/market/watchlist?symbols=${encodeURIComponent(desc.symbol)}`);
            if (res.ok) {
              const data = (await res.json()) as { items?: { symbol: string; price: number }[] };
              price = data.items?.[0]?.price ?? 0;
            }
          } catch {
            // Fall through to warning toast
          }
        }

        if (price > 0) {
          state.addActiveTickerToBook(desc.symbol, price, desc.quantity);
          state.setToast({
            message: `Booked LONG ${desc.quantity} ${desc.symbol} @ ${price.toFixed(2)} into STRESS portfolio.`,
            tone: 'success',
          });
        } else {
          state.setToast({
            message: `Could not resolve live spot price for ${desc.symbol}.`,
            tone: 'warn',
          });
        }
        break;
      }
      case 'TOGGLE_GEX': {
        const next = !state.showOptionsLevelsOnTape;
        state.setShowOptionsLevelsOnTape(next);
        state.setToast({
          message: next ? 'TAPE GEX overlays enabled.' : 'TAPE GEX overlays hidden.',
          tone: 'info',
        });
        break;
      }
      case 'TOGGLE_RAIL': {
        state.toggleWatchlist();
        break;
      }
      case 'TOGGLE_THEME': {
        state.toggleTheme();
        break;
      }
      case 'EXPORT_PDF': {
        setTimeout(() => {
          try {
            const latest = storeApi.getState();
            const charts = chartRegistry?.captureWorkspaceCharts('light') ?? [];
            const file = exportActiveWorkspacePdf(latest, charts, 'light');
            latest.setToast({ message: `Saved ${file} (${charts.length} chart${charts.length === 1 ? '' : 's'}).`, tone: 'success' });
          } catch (err) {
            storeApi.getState().setToast({ message: err instanceof Error ? err.message : 'PDF export failed.', tone: 'warn' });
          }
        }, 40);
        break;
      }
      case 'EXPORT_DOSSIER': {
        setTimeout(() => {
          try {
            const latest = storeApi.getState();
            const file = exportExecutiveDossierPdf(latest, 'light');
            latest.setToast({ message: `Saved 4-page Executive Risk Dossier (${file}).`, tone: 'success' });
          } catch (err) {
            storeApi.getState().setToast({ message: err instanceof Error ? err.message : 'Dossier export failed.', tone: 'warn' });
          }
        }, 40);
        break;
      }
      case 'EXPORT_CSV': {
        try {
          const { filename, csv, rowCount } = buildWorkspaceCsv(state.workspace, state, true);
          triggerFileDownload(filename, csv, 'text/csv;charset=utf-8;');
          state.setToast({ message: `Exported ${rowCount} rows to ${filename}.`, tone: 'success' });
        } catch (err) {
          state.setToast({ message: err instanceof Error ? err.message : 'CSV export failed.', tone: 'warn' });
        }
        break;
      }
      case 'SHARE_LINK': {
        const encoded = encodeSnapshotUrl(state);
        try {
          window.history.replaceState(null, '', encoded.queryString);
        } catch {
          // Ignore
        }
        try {
          await navigator.clipboard?.writeText(encoded.url);
        } catch {
          // Ignore
        }
        if (encoded.overBudget) {
          state.setToast({
            message: `URL shortened (${encoded.length} chars) to stay under 2,000-char limit.`,
            tone: 'warn',
            fallbackJson: JSON.stringify(buildJsonSnapshot(state)),
          });
        } else {
          state.setToast({
            message: `Shareable snapshot link copied (${encoded.length} chars).`,
            tone: 'success',
          });
        }
        break;
      }
      case 'OPEN_DIAG': {
        state.setDiagnosticsOpen(true);
        break;
      }
      case 'RUN_SCAN': {
        state.setToast({ message: 'Running batch signal scan…', tone: 'info' });
        void state.runSignalScan().then((created) => {
          const latest = storeApi.getState();
          const err = latest.alertScannerStatus.lastError;
          if (err) {
            latest.setToast({ message: `Signal scan error: ${err}`, tone: 'warn' });
          } else {
            latest.setToast({
              message: created.length > 0
                ? `Scan complete — ${created.length} new signal${created.length === 1 ? '' : 's'} triggered.`
                : 'Scan complete — no new rule triggers.',
              tone: created.length > 0 ? 'warn' : 'success',
            });
          }
        });
        break;
      }
      case 'TOGGLE_MUTE': {
        const nextMuted = !state.alertConfig.muted;
        state.setAlertConfig({ muted: nextMuted });
        state.setToast({
          message: nextMuted ? 'Alert toast notifications muted.' : 'Alert toast notifications unmuted.',
          tone: 'info',
        });
        break;
      }
      case 'ACK_ALL': {
        const unacked = state.alertFeed.filter((a) => !a.acknowledged).length;
        state.acknowledgeAllAlerts();
        state.setToast({
          message: unacked > 0 ? `Acknowledged ${unacked} alert${unacked === 1 ? '' : 's'}.` : 'All alerts already acknowledged.',
          tone: 'success',
        });
        break;
      }
      case 'TOGGLE_COPILOT': {
        state.toggleCopilot();
        break;
      }
      case 'DRAFT_MEMO': {
        state.triggerCopilotMemo();
        break;
      }
      case 'LOG_TRADE': {
        const spot =
          desc.symbol === state.symbol
            ? (state.liveTicks[desc.symbol]?.price ??
               state.history?.meta.regularMarketPrice ??
               state.history?.bars.at(-1)?.splitAdjClose ??
               0)
            : (state.liveTicks[desc.symbol]?.price ?? 0);
        state.openLogTradeModal({
          symbol: desc.symbol,
          direction: desc.direction,
          assetClass: 'EQUITY',
          quantity: desc.quantity,
          entryPrice: spot > 0 ? Number(spot.toFixed(2)) : undefined,
          sourceWorkspace: state.workspace,
        });
        break;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (rows.length > 0) setActiveIdx((i) => Math.min(rows.length - 1, i + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length > 0) setActiveIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const selected = rows[activeIdx];
      // Prefer deterministic token completions first for seamless multi-token chaining
      const known = Array.from(new Set([...localSymbols, ...remoteResults.map((r) => r.symbol.toUpperCase())]));
      const completions = getTabCompletions(input, known);
      if (selected && selected.section === 'MATCHING TICKERS' && selected.tabToken && input.trim().split(/\s+/).length === 1) {
        setInput(selected.tabToken);
      } else if (completions.length > 0) {
        setInput(completions[0]);
      } else if (selected?.tabToken) {
        setInput(selected.tabToken);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const selected = rows[activeIdx];
      if (selected?.execute) {
        void executeDescriptor(selected.execute, selected.command);
      } else if (parsed.executeDescriptor) {
        void executeDescriptor(parsed.executeDescriptor, input);
      }
    }
  };

  if (!isOpen) return null;

  // Group rows cleanly in exact canonical section order
  const grouped = SECTION_ORDER.map((section) => ({
    section,
    items: rows
      .map((row, flatIndex) => ({ row, flatIndex }))
      .filter(({ row }) => row.section === section),
  })).filter((g) => g.items.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-[11vh] px-2"
      onClick={closeCommandPalette}
      role="dialog"
      aria-modal="true"
      aria-label="Bloomberg-style terminal command palette"
      data-testid="command-palette-modal"
    >
      <div
        className="w-[580px] max-w-[calc(100vw-16px)] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_16px_48px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Input Row (exact 40px height) */}
        <div className="h-10 px-3 flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
          <ChevronRight className="h-4 w-4 text-[var(--accent-primary)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoComplete="off"
            data-testid="command-palette-input"
            placeholder="Command or ticker: NVDA AMD PAIRS · AAPL HEDGE · REG STRESS · PDF"
            aria-label="Terminal command input"
            className="flex-1 min-w-0 bg-transparent border-0 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <div className="hidden sm:flex items-center gap-1 shrink-0">
            {parsed.previewPills.map((pill, idx) => (
              <span
                key={`${pill.key}-${idx}`}
                className={`inline-flex items-center h-[18px] px-1.5 rounded-[2px] border font-mono text-[9px] font-semibold tracking-[0.04em] whitespace-nowrap ${PILL_TONE_CLASSES[pill.tone]}`}
              >
                {pill.key}: {pill.value}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={closeCommandPalette}
            className="inline-flex items-center justify-center h-[18px] px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-panel)] font-mono text-[9px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer shrink-0"
            aria-label="Close command palette"
          >
            ESC
          </button>
        </div>

        {/* Result List (max height 380px) */}
        <div className="max-h-[380px] overflow-y-auto bg-[var(--bg-panel)]">
          {searching && (
            <div className="px-3 py-1 flex items-center gap-1.5 border-b border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-muted)]">
              <Search className="h-3 w-3 animate-pulse text-[var(--accent-primary)]" />
              Searching Yahoo Finance…
            </div>
          )}

          {grouped.length === 0 ? (
            <div className="px-3 py-8 text-center font-mono text-[11px] text-[var(--text-muted)]">
              {parsed.label || 'No matching tickers, workspaces, or commands.'}
            </div>
          ) : (
            grouped.map(({ section, items }) => (
              <div key={section}>
                <div className="sticky top-0 z-10 h-6 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                  <span>{section}</span>
                  {section === 'EXECUTE COMMAND' && (
                    <span className="text-[9px] font-medium text-[var(--accent-primary)]">PRESS ENTER TO EXECUTE</span>
                  )}
                </div>
                {items.map(({ row, flatIndex }) => {
                  const selected = flatIndex === activeIdx;
                  return (
                    <button
                      key={row.key}
                      ref={(el) => {
                        rowRefs.current[flatIndex] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setActiveIdx(flatIndex)}
                      onClick={() => void executeDescriptor(row.execute, row.command)}
                      className={`relative w-full h-7 px-3 flex items-center justify-between gap-2 text-left border-b border-[var(--border-subtle)]/60 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {selected && (
                        <span
                          className="absolute left-0 top-0 bottom-0 w-[2px] bg-[var(--accent-primary)]"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex items-center gap-2 min-w-0">
                        {row.section === 'EXECUTE COMMAND' ? (
                          <CornerDownLeft className="h-3 w-3 text-[var(--accent-primary)] shrink-0" />
                        ) : null}
                        <span
                          className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                            row.section === 'WORKSPACES'
                              ? 'text-[var(--accent-primary)] w-14'
                              : row.section === 'MATCHING TICKERS'
                                ? 'text-[var(--text-primary)] min-w-[78px]'
                                : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {row.leftPrimary}
                        </span>
                        {row.leftSecondary && (
                          <span className="text-[11px] text-[var(--text-muted)] truncate">
                            {row.leftSecondary}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {row.pills?.map((pill, pIdx) => (
                          <span
                            key={`${pill.key}-${pIdx}`}
                            className={`inline-flex items-center h-[16px] px-1 rounded-[2px] border font-mono text-[9px] font-semibold whitespace-nowrap ${PILL_TONE_CLASSES[pill.tone]}`}
                          >
                            {pill.key}: {pill.value}
                          </span>
                        ))}
                        {row.rightLabel && !row.pills && (
                          <span className="font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] whitespace-nowrap">
                            {row.rightLabel}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Strip (exact 26px height) */}
        <div className="h-[26px] px-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[9px] text-[var(--text-muted)] shrink-0 overflow-hidden">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span><kbd className="text-[var(--text-secondary)]">↑↓</kbd> NAV</span>
            <span><kbd className="text-[var(--text-secondary)]">TAB</kbd> COMPLETE</span>
            <span><kbd className="text-[var(--text-secondary)]">↵</kbd> RUN</span>
            <span><kbd className="text-[var(--text-secondary)]">ESC</kbd> CLOSE</span>
          </div>
          <span className="hidden sm:inline truncate">SYNTAX: &lt;SYM&gt; &lt;WS&gt; [RANGE] [INT]</span>
        </div>
      </div>
    </div>
  );
};
