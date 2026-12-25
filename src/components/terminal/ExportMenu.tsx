import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, FileJson, Upload, Moon, Sun, Check, Archive, RotateCcw } from 'lucide-react';
import { useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { useChartRegistry } from '../../providers/ChartRegistryProvider';
import { exportActiveWorkspacePdf, exportExecutiveDossierPdf } from '../../lib/export/pdf-report';
import {
  buildJsonSnapshot,
  buildWorkspaceCsv,
  parseAndValidateJsonSnapshot,
  triggerFileDownload,
} from '../../lib/export/csv-export';
import {
  buildBackupBundle,
  formatBackupRestoreSummary,
  parseAndValidateBackupBundle,
} from '../../lib/export/backup-bundle';
import type { ThemeMode } from '../../lib/quant/types';

export const ExportMenu: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const chartRegistry = useChartRegistry();
  const [open, setOpen] = useState(false);
  const [pdfTheme, setPdfTheme] = useState<ThemeMode>('light');
  const [includeMetaHeader, setIncludeMetaHeader] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleTearSheet = () => {
    const state = storeApi.getState();
    setBusy('tearsheet');
    setTimeout(() => {
      try {
        const charts = chartRegistry?.captureWorkspaceCharts(pdfTheme) ?? [];
        const file = exportActiveWorkspacePdf(state, charts, pdfTheme);
        state.setToast({ message: `Saved ${file} (${charts.length} chart${charts.length === 1 ? '' : 's'}).`, tone: 'success' });
      } catch (err) {
        state.setToast({ message: err instanceof Error ? err.message : 'PDF tear-sheet export failed.', tone: 'warn' });
      } finally {
        setBusy(null);
        setOpen(false);
      }
    }, 30);
  };

  const handleDossier = () => {
    const state = storeApi.getState();
    setBusy('dossier');
    setTimeout(() => {
      try {
        const file = exportExecutiveDossierPdf(state, pdfTheme);
        state.setToast({ message: `Saved 4-page Executive Risk Dossier (${file}).`, tone: 'success' });
      } catch (err) {
        state.setToast({ message: err instanceof Error ? err.message : 'Executive Dossier PDF export failed.', tone: 'warn' });
      } finally {
        setBusy(null);
        setOpen(false);
      }
    }, 30);
  };

  const handleCsv = () => {
    const state = storeApi.getState();
    try {
      const { filename, csv, rowCount } = buildWorkspaceCsv(state.workspace, state, includeMetaHeader);
      triggerFileDownload(filename, csv, 'text/csv;charset=utf-8;');
      state.setToast({ message: `Exported ${rowCount} rows to ${filename}.`, tone: 'success' });
    } catch (err) {
      state.setToast({ message: err instanceof Error ? err.message : 'CSV export failed.', tone: 'warn' });
    }
    setOpen(false);
  };

  const handleJsonExport = () => {
    const state = storeApi.getState();
    const snap = buildJsonSnapshot(state);
    const symSafe = state.symbol.replace(/[^A-Z0-9._-]/gi, '_');
    const filename = `aleph_${symSafe}_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
    triggerFileDownload(filename, JSON.stringify(snap, null, 2), 'application/json;charset=utf-8;');
    state.setToast({ message: `Exported full workspace snapshot (${filename}).`, tone: 'success' });
    setOpen(false);
  };

  const handleJsonImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const state = storeApi.getState();
    if (file.size > 2_000_000) {
      state.setToast({ message: 'Snapshot JSON exceeds 2 MB limit.', tone: 'warn' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const { snapshot, error } = parseAndValidateJsonSnapshot(text);
      if (error || !snapshot) {
        state.setToast({ message: error || 'Invalid JSON snapshot.', tone: 'warn' });
        return;
      }
      state.applySnapshot(snapshot);
      state.setToast({
        message: `Restored snapshot: ${snapshot.symbol ?? state.symbol} [${snapshot.workspace ?? state.workspace}]${snapshot.portfolioPositions ? ` · ${snapshot.portfolioPositions.length} book positions` : ''}.`,
        tone: 'success',
      });
      setOpen(false);
    };
    reader.onerror = () => {
      state.setToast({ message: 'Failed to read JSON file.', tone: 'warn' });
    };
    reader.readAsText(file);
  };

  const handleBackupExport = () => {
    const state = storeApi.getState();
    const bundle = buildBackupBundle(state);
    const filename = `aleph_full_backup_${new Date().toISOString().slice(0, 10)}.json`;
    triggerFileDownload(filename, JSON.stringify(bundle, null, 2), 'application/json;charset=utf-8;');
    state.setToast({
      message: `Saved backup bundle (${formatBackupRestoreSummary(bundle.counts)}).`,
      tone: 'success',
    });
    setOpen(false);
  };

  const handleBackupImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const state = storeApi.getState();
    if (file.size > 5_000_000) {
      state.setToast({ message: 'Backup bundle exceeds 5 MB limit.', tone: 'warn' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const { data, error } = parseAndValidateBackupBundle(text);
      if (error || !data) {
        state.setToast({ message: error || 'Invalid backup bundle file.', tone: 'warn' });
        return;
      }
      const restored = state.applyBackupBundle(data);
      state.setToast({
        message: `Backup restored: ${formatBackupRestoreSummary(restored)}.`,
        tone: 'success',
      });
      setOpen(false);
    };
    reader.onerror = () => {
      state.setToast({ message: 'Failed to read backup file.', tone: 'warn' });
    };
    reader.readAsText(file);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        data-testid="export-menu-button"
        title="Export PDF tear-sheet, executive dossier, CSV, or JSON snapshot"
        className="flex items-center gap-1 h-[26px] rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="h-3 w-3 shrink-0" />
        <span className="hidden sm:inline">Export</span>
      </button>

      {open && (
        <div
          role="menu"
          data-testid="export-menu-dropdown"
          className="absolute right-0 top-8 z-50 w-[308px] max-w-[calc(100vw-24px)] rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-[0_16px_40px_rgba(0,0,0,0.4)] p-2 flex flex-col gap-1.5 text-[11px]"
        >
          <div className="px-1.5 pt-0.5 pb-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold text-[var(--accent-primary)] uppercase tracking-[0.06em]">
              Institutional Export
            </span>
            <span className="font-mono text-[9px] text-[var(--text-muted)]">2× Vector + Canvas</span>
          </div>

          {/* PDF Theme Toggle */}
          <div className="flex items-center justify-between gap-1 px-1.5 py-1 rounded-[3px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">PDF Style</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setPdfTheme('light')}
                className={`flex items-center gap-1 h-[20px] px-1.5 rounded-[2px] font-mono text-[9px] cursor-pointer transition-colors ${
                  pdfTheme === 'light'
                    ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Sun className="h-2.5 w-2.5" />
                Light Print
              </button>
              <button
                type="button"
                onClick={() => setPdfTheme('dark')}
                className={`flex items-center gap-1 h-[20px] px-1.5 rounded-[2px] font-mono text-[9px] cursor-pointer transition-colors ${
                  pdfTheme === 'dark'
                    ? 'bg-[var(--series-4)] text-[var(--text-on-accent)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Moon className="h-2.5 w-2.5" />
                Dark
              </button>
            </div>
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={handleTearSheet}
            disabled={busy !== null}
            className="flex items-start gap-2 rounded-[2px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-[var(--accent-primary)] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-[var(--text-primary)] leading-tight">
                {busy === 'tearsheet' ? 'Generating Tear-Sheet...' : 'Active Workspace Tear-Sheet (PDF)'}
              </div>
              <div className="text-[10px] text-[var(--text-muted)] leading-tight mt-0.5">
                KPI strip, live 2× charts & fitted equations
              </div>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={handleDossier}
            disabled={busy !== null}
            className="flex items-start gap-2 rounded-[2px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-[var(--series-4)] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-[var(--text-primary)] leading-tight">
                {busy === 'dossier' ? 'Building 4-Page Dossier...' : 'Executive Risk Dossier (4-Page PDF)'}
              </div>
              <div className="text-[10px] text-[var(--text-muted)] leading-tight mt-0.5">
                Vol, Markov, EVT, VaR backtest & Stress book
              </div>
            </div>
          </button>

          <div className="h-px bg-[var(--border-subtle)] my-0.5" />

          <button
            type="button"
            role="menuitem"
            onClick={() => setIncludeMetaHeader((v) => !v)}
            className="flex items-center justify-between px-2 py-1 text-[10px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[2px] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <span>Include 4-line # metadata header</span>
            <span className={`flex h-3.5 w-3.5 items-center justify-center rounded-[2px] border ${includeMetaHeader ? 'border-[var(--pos)] bg-[var(--pos-soft)] text-[var(--pos)]' : 'border-[var(--border-strong)]'}`}>
              {includeMetaHeader && <Check className="h-2.5 w-2.5" />}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={handleCsv}
            className="flex items-start gap-2 rounded-[2px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--pos)] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium text-[var(--text-primary)] leading-tight">Download Workspace CSV</div>
              <div className="text-[10px] text-[var(--text-muted)] leading-tight mt-0.5">
                RFC-4180 UTF-8 · Formula-safe · ISO dates
              </div>
            </div>
          </button>

          <div className="h-px bg-[var(--border-subtle)] my-0.5" />

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              role="menuitem"
              onClick={handleJsonExport}
              className="flex items-center justify-center gap-1 h-[26px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)] cursor-pointer transition-colors"
            >
              <FileJson className="h-3 w-3 shrink-0" />
              Save JSON
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-1 h-[26px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--series-4)] cursor-pointer transition-colors"
            >
              <Upload className="h-3 w-3 shrink-0" />
              Load JSON
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleJsonImport}
            className="hidden"
          />

          <div className="h-px bg-[var(--border-subtle)] my-0.5" />

          <div className="px-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] whitespace-nowrap">
              Full Local Backup
            </span>
            <span className="font-mono text-[8px] text-[var(--text-muted)] whitespace-nowrap">
              Lists · Rules · Scripts · Trades
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              role="menuitem"
              data-testid="export-backup-bundle-btn"
              onClick={handleBackupExport}
              className="flex items-center justify-center gap-1 h-[26px] rounded-[2px] border border-[var(--accent-primary)]/45 bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer transition-colors"
            >
              <Archive className="h-3 w-3 shrink-0" />
              Backup All
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="import-backup-bundle-btn"
              onClick={() => backupFileInputRef.current?.click()}
              className="flex items-center justify-center gap-1 h-[26px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--pos)] cursor-pointer transition-colors"
            >
              <RotateCcw className="h-3 w-3 shrink-0" />
              Restore
            </button>
          </div>
          <input
            ref={backupFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleBackupImport}
            data-testid="import-backup-bundle-input"
            className="hidden"
          />
        </div>
      )}
    </div>
  );
};
