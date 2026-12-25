import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Play,
  Square,
  ListPlus,
  Layers,
  PieChart,
} from 'lucide-react';
import type { EChartsCoreOption } from 'echarts';
import { useShallow } from 'zustand/react/shallow';
import type { EquationItem, ThemeMode } from '../../lib/quant/types';
import { formatRegimeLabel, getRegimeColor } from '../../lib/quant/regimes';
import {
  UNIVERSE_REGISTRY,
  type UniverseId,
} from '../../lib/data/universes';
import {
  DEFAULT_FACTOR_WEIGHTS,
  SCREEN_PRESETS,
  aggregateBySector,
  enrichScanRows,
  filterScanRows,
  type EnrichedScanRow,
  type ScanRow,
  type SectorSummary,
} from '../../lib/quant/screener';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { fmtNum, fmtPct } from '../../lib/format';
import { TerminalGrid, TerminalPanel } from '../ui/TerminalPanel';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusPill } from '../ui/StatusPill';
import { SyncedChart } from '../charts/SyncedChart';
import { EquationDrawer } from '../terminal/EquationDrawer';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getTerminalChartBase,
} from '../../lib/charts/terminal-theme';

interface ScanWorkspaceProps {
  theme: ThemeMode;
}

const UNIVERSE_OPTIONS: { value: UniverseId; label: string }[] = [
  { value: 'SP500_SECTORS', label: 'S&P SECTORS' },
  { value: 'NIFTY50', label: 'NIFTY 50' },
  { value: 'NASDAQ100', label: 'NDX 100' },
  { value: 'CUSTOM', label: 'CUSTOM' },
];

type AxisMetric = 'rv21' | 'resMomZ' | 'beta63' | 'ret21d' | 'mom12_1' | 'vrp' | 'maxDd1y' | 'compositeScore';

const AXIS_LABELS: Record<AxisMetric, string> = {
  rv21: 'RV(21D)',
  resMomZ: 'ResMom Z',
  beta63: 'Beta 63D',
  ret21d: '21D Ret',
  mom12_1: 'Mom 12-1',
  vrp: 'VRP (v)',
  maxDd1y: 'Max DD 1Y',
  compositeScore: 'Composite Z',
};

const MiniSparkline: React.FC<{ data: number[]; positive: boolean }> = ({ data, positive }) => {
  if (!data || data.length < 2) return <span className="text-[var(--text-muted)]">—</span>;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = Math.max(1e-9, max - min);
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * 40;
      const y = 13 - ((v - min) / span) * 11;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = positive ? 'var(--pos)' : 'var(--neg)';
  return (
    <svg width={40} height={14} viewBox="0 0 40 14" className="inline-block align-middle overflow-visible">
      <polyline fill="none" stroke={stroke} strokeWidth={1.25} points={pts} />
    </svg>
  );
};

function median(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

// Tracks the last consumed auto-run nonce across workspace mount/unmount cycles.
let lastHandledScanAutoNonce = 0;

export const ScanWorkspace: React.FC<ScanWorkspaceProps> = ({ theme }) => {
  const {
    scanUniverse,
    scanCustomSymbols,
    scanRows,
    scanAutoRunNonce,
    setScanUniverse,
    setScanCustomSymbols,
    setScanRows,
    addSymbolToWatchlist,
    applyCompoundNav,
    setFactorPeers,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      scanUniverse: s.scanUniverse,
      scanCustomSymbols: s.scanCustomSymbols,
      scanRows: s.scanRows,
      scanAutoRunNonce: s.scanAutoRunNonce,
      setScanUniverse: s.setScanUniverse,
      setScanCustomSymbols: s.setScanCustomSymbols,
      setScanRows: s.setScanRows,
      addSymbolToWatchlist: s.addSymbolToWatchlist,
      applyCompoundNav: s.applyCompoundNav,
      setFactorPeers: s.setFactorPeers,
      setToast: s.setToast,
    })),
  );

  const [rawRows, setRawRows] = useState<ScanRow[]>(scanRows);
  const [customText, setCustomText] = useState(scanCustomSymbols.join(', '));
  const [includeOptions, setIncludeOptions] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number }>({ done: 0, total: 0, failed: 0 });
  const [scanError, setScanError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastUniverseRef = useRef<UniverseId>(scanUniverse);

  // Filters
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [predicate, setPredicate] = useState('');
  const [activePreset, setActivePreset] = useState('all');
  const [regimeFilterSet, setRegimeFilterSet] = useState<Set<0 | 1 | 2>>(new Set([0, 1, 2]));
  const [varBreachOnly, setVarBreachOnly] = useState(false);
  const [regimeFlipOnly, setRegimeFlipOnly] = useState(false);
  const [aboveSma50Only, setAboveSma50Only] = useState(false);

  // Sort
  const [sortKey, setSortKey] = useState<keyof EnrichedScanRow>('compositeRank');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Scatter axes
  const [xAxisMetric, setXAxisMetric] = useState<AxisMetric>('rv21');
  const [yAxisMetric, setYAxisMetric] = useState<AxisMetric>('resMomZ');

  const activeUniv = scanUniverse === 'CUSTOM' ? null : UNIVERSE_REGISTRY[scanUniverse];

  const getTargetSymbols = useCallback((): string[] => {
    if (scanUniverse === 'CUSTOM' || !activeUniv) {
      return Array.from(
        new Set(
          customText
            .split(/[,\s]+/)
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean),
        ),
      ).slice(0, 60);
    }
    return activeUniv.entries.map((e) => e.symbol);
  }, [scanUniverse, customText, activeUniv]);

  const cancelScan = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setScanning(false);
  }, []);

  const runScan = useCallback(async () => {
    cancelScan();
    const symbols = getTargetSymbols();
    if (symbols.length === 0) {
      setToast({ message: 'Enter at least one ticker symbol to scan.', tone: 'warn' });
      return;
    }
    if (scanUniverse === 'CUSTOM') {
      setScanCustomSymbols(symbols);
    }
    const benchmark = scanUniverse === 'NIFTY50' ? '^NSEI' : scanUniverse === 'NASDAQ100' ? 'QQQ' : '^GSPC';
    const chunkSize = 20;
    const chunks: string[][] = [];
    for (let i = 0; i < symbols.length; i += chunkSize) {
      chunks.push(symbols.slice(i, i + chunkSize));
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setScanning(true);
    setScanError(null);
    setRawRows([]);
    setScanRows([]);
    setSelectedSector(null);
    setProgress({ done: 0, total: symbols.length, failed: 0 });
    const accumulated: ScanRow[] = [];
    let failedCount = 0;

    try {
      for (const chunk of chunks) {
        if (controller.signal.aborted) break;
        const res = await fetch('/api/market/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            symbols: chunk,
            benchmark,
            universeId: scanUniverse,
            includeOptions: scanUniverse !== 'NIFTY50' && includeOptions,
          }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as { rows: ScanRow[]; failedSymbols: string[] };
        accumulated.push(...data.rows);
        failedCount += data.failedSymbols.length;
        const copy = [...accumulated];
        setRawRows(copy);
        setScanRows(enrichScanRows(copy, DEFAULT_FACTOR_WEIGHTS));
        setProgress({
          done: accumulated.length + failedCount,
          total: symbols.length,
          failed: failedCount,
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setScanError(err instanceof Error ? err.message : 'Scan failed');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setScanning(false);
      }
    }
  }, [cancelScan, getTargetSymbols, scanUniverse, includeOptions, setScanCustomSymbols, setScanRows, setToast]);

  // Clear stale rows whenever the active universe changes
  useEffect(() => {
    if (scanUniverse !== lastUniverseRef.current) {
      lastUniverseRef.current = scanUniverse;
      cancelScan();
      setRawRows([]);
      setScanRows([]);
      setSelectedSector(null);
      setProgress({ done: 0, total: 0, failed: 0 });
      setScanError(null);
    }
  }, [scanUniverse, cancelScan, setScanRows]);

  // Trigger auto-run when invoked via Command Palette (SCAN NIFTY / NDX / SECTORS)
  useEffect(() => {
    if (scanAutoRunNonce > lastHandledScanAutoNonce) {
      lastHandledScanAutoNonce = scanAutoRunNonce;
      void runScan();
    }
  }, [scanAutoRunNonce, runScan]);

  useEffect(() => {
    return () => cancelScan();
  }, [cancelScan]);

  const enrichedRows = useMemo(
    () => enrichScanRows(rawRows, DEFAULT_FACTOR_WEIGHTS),
    [rawRows],
  );

  const { rows: filteredRows, predicateError } = useMemo(
    () =>
      filterScanRows(enrichedRows, {
        sector: selectedSector,
        regimes: regimeFilterSet,
        varBreachOnly,
        regimeFlipOnly,
        aboveSma50Only,
        predicate,
      }),
    [enrichedRows, selectedSector, regimeFilterSet, varBreachOnly, regimeFlipOnly, aboveSma50Only, predicate],
  );

  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    arr.sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      if (typeof va === 'boolean' && typeof vb === 'boolean') {
        return sortDir === 'asc' ? Number(va) - Number(vb) : Number(vb) - Number(va);
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
    return arr;
  }, [filteredRows, sortKey, sortDir]);

  const sectorSummaries = useMemo(() => aggregateBySector(rawRows), [rawRows]);

  const kpis = useMemo(() => {
    const n = filteredRows.length;
    const smaKnown = filteredRows.filter((r) => typeof r.aboveSma50 === 'boolean');
    const breadth = smaKnown.length > 0 ? smaKnown.filter((r) => r.aboveSma50 === true).length / smaKnown.length : null;
    const regKnown = filteredRows.filter((r) => r.regime !== null);
    const stressPct = regKnown.length > 0 ? regKnown.filter((r) => r.regime === 2).length / regKnown.length : null;
    const breaches = filteredRows.filter((r) => r.var99Breach).length;
    const medRv = median(filteredRows.map((r) => r.rv21).filter((v): v is number => v !== null && Number.isFinite(v)));
    const medVrp = median(filteredRows.map((r) => r.vrp).filter((v): v is number => v !== null && Number.isFinite(v)));
    return { n, breadth, stressPct, breaches, medRv, medVrp };
  }, [filteredRows]);

  const toggleSort = (key: keyof EnrichedScanRow) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'compositeRank' || key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const handleBulkWatchlist = () => {
    const targets = sortedRows.slice(0, 15).map((r) => r.symbol);
    targets.forEach((sym) => addSymbolToWatchlist(sym));
    setToast({ message: `Added ${targets.length} symbols to active watchlist.`, tone: 'success' });
  };

  const handleBulkFactor = () => {
    const targets = sortedRows.slice(0, 6).map((r) => r.symbol);
    if (targets.length === 0) return;
    setFactorPeers(targets.slice(1));
    applyCompoundNav({ symbol: targets[0], workspace: 'FACTOR' });
  };

  const handleBulkAlloc = () => {
    const targets = sortedRows.slice(0, 10).map((r) => r.symbol);
    if (targets.length < 3) {
      setToast({ message: 'Need at least 3 filtered tickers to send to ALLOC.', tone: 'warn' });
      return;
    }
    applyCompoundNav({ symbol: targets[0], allocBasket: targets, workspace: 'ALLOC' });
  };

  const t = TERMINAL_TOKENS[theme];

  const scatterOption = useMemo<EChartsCoreOption>(() => {
    const groups: Record<string, Array<{ value: [number, number]; name: string }>> = {
      Low: [],
      Normal: [],
      Stress: [],
    };
    for (const r of filteredRows) {
      const xv = r[xAxisMetric];
      const yv = r[yAxisMetric];
      if (typeof xv !== 'number' || !Number.isFinite(xv) || typeof yv !== 'number' || !Number.isFinite(yv)) continue;
      const bucket = r.regime === 0 ? 'Low' : r.regime === 2 ? 'Stress' : 'Normal';
      groups[bucket].push({ value: [xv, yv], name: r.symbol });
    }
    const fmtAxis = (m: AxisMetric, v: number) =>
      m === 'rv21' || m === 'ret21d' || m === 'mom12_1' || m === 'maxDd1y'
        ? `${(v * 100).toFixed(0)}%`
        : fmtNum(v, 2);

    return {
      ...getTerminalChartBase(theme),
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        formatter: (params: unknown) => {
          const p = params as { name: string; value: [number, number]; seriesName: string };
          return `<div style="background:${t.bgElevated};border:1px solid ${t.borderStrong};padding:6px 8px;font-family:${TERMINAL_MONO_STACK};font-size:10px;color:${t.textPrimary}">
            <div style="font-weight:700;margin-bottom:2px">${p.name} · ${p.seriesName}</div>
            <div>${AXIS_LABELS[xAxisMetric]}: ${fmtAxis(xAxisMetric, p.value[0])}</div>
            <div>${AXIS_LABELS[yAxisMetric]}: ${fmtAxis(yAxisMetric, p.value[1])}</div>
          </div>`;
        },
      },
      legend: {
        top: 0,
        right: 8,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { left: 48, right: 20, top: 34, bottom: 32 },
      xAxis: {
        type: 'value',
        name: AXIS_LABELS[xAxisMetric],
        nameLocation: 'middle',
        nameGap: 20,
        nameTextStyle: { color: t.textMuted, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: (v: number) => fmtAxis(xAxisMetric, v) },
        splitLine: { lineStyle: { color: t.splitLine } },
      },
      yAxis: {
        type: 'value',
        name: AXIS_LABELS[yAxisMetric],
        nameTextStyle: { color: t.textMuted, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
        axisLabel: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK, formatter: (v: number) => fmtAxis(yAxisMetric, v) },
        splitLine: { lineStyle: { color: t.splitLine } },
      },
      series: [
        { name: 'Low Vol', type: 'scatter', symbolSize: 8, itemStyle: { color: t.pos }, data: groups.Low },
        { name: 'Normal', type: 'scatter', symbolSize: 8, itemStyle: { color: t.series[3] }, data: groups.Normal },
        { name: 'Stress', type: 'scatter', symbolSize: 9, itemStyle: { color: t.neg }, data: groups.Stress },
      ],
    };
  }, [filteredRows, xAxisMetric, yAxisMetric, theme, t]);

  const tableCols: DataTableColumn<EnrichedScanRow>[] = [
    {
      key: 'compositeRank',
      header: '#',
      align: 'right',
      render: (r) => <span className="text-[var(--text-muted)]">{r.compositeRank ?? '—'}</span>,
    },
    {
      key: 'symbol',
      header: 'Ticker',
      render: (r) => (
        <div className="group flex items-center gap-1.5">
          <span className="font-semibold text-[var(--text-primary)]">{r.symbol}</span>
          <span className="hidden group-hover:inline-flex items-center gap-0.5">
            {(['TAPE', 'OPT', 'SCRIPT'] as const).map((ws) => (
              <button
                key={ws}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  applyCompoundNav({ symbol: r.symbol, workspace: ws });
                }}
                className="px-1 py-0 text-[9px] font-mono border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--accent-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
              >
                {ws}
              </button>
            ))}
          </span>
        </div>
      ),
    },
    {
      key: 'sparkline',
      header: '20D',
      render: (r) => <MiniSparkline data={r.sparkline} positive={(r.ret21d ?? 0) >= 0} />,
    },
    { key: 'sector', header: 'Sector', render: (r) => <span className="text-[10px] text-[var(--text-secondary)]">{r.sector}</span> },
    { key: 'last', header: 'Last', align: 'right', render: (r) => fmtNum(r.last, 2) },
    {
      key: 'chg1d',
      header: '1D%',
      align: 'right',
      render: (r) => r.chg1d !== null ? <span className={r.chg1d >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(r.chg1d, 2)}</span> : '—',
    },
    {
      key: 'ret21d',
      header: '21D%',
      align: 'right',
      render: (r) => r.ret21d !== null ? <span className={r.ret21d >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(r.ret21d, 1)}</span> : '—',
    },
    {
      key: 'rv21',
      header: 'RV21',
      align: 'right',
      render: (r) => (r.rv21 !== null ? fmtPct(r.rv21, 1) : '—'),
    },
    {
      key: 'regime',
      header: 'Regime',
      render: (r) =>
        r.regime !== null && r.regime !== undefined ? (
          <span
            className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold px-1.5 h-[18px] rounded-[2px] border"
            style={{
              color: getRegimeColor(r.regime, 3, theme),
              borderColor: getRegimeColor(r.regime, 3, theme),
            }}
          >
            <span className="h-[5px] w-[5px] rounded-full" style={{ backgroundColor: getRegimeColor(r.regime, 3, theme) }} />
            {formatRegimeLabel(r.regime)}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'var99Breach',
      header: 'VaR99',
      align: 'right',
      render: (r) =>
        r.var99Breach ? (
          <StatusPill variant="fail">BREACH</StatusPill>
        ) : r.var99 !== null ? (
          `-${fmtPct(r.var99, 1)}`
        ) : (
          '—'
        ),
    },
    { key: 'beta63', header: 'β63', align: 'right', render: (r) => (r.beta63 !== null ? fmtNum(r.beta63, 2) : '—') },
    {
      key: 'resMomZ',
      header: 'ResZ',
      align: 'right',
      render: (r) =>
        r.resMomZ !== null ? (
          <span className={r.resMomZ >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtNum(r.resMomZ, 2)}</span>
        ) : '—',
    },
    {
      key: 'vrp',
      header: 'VRP',
      align: 'right',
      render: (r) => (r.vrp !== null ? `${r.vrp >= 0 ? '+' : ''}${r.vrp.toFixed(1)}v` : '—'),
    },
    {
      key: 'compositeScore',
      header: 'Score',
      align: 'right',
      render: (r) =>
        r.compositeScore !== null ? (
          <span className={`font-semibold ${r.compositeScore >= 0 ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'}`}>
            {fmtNum(r.compositeScore, 2)}
          </span>
        ) : '—',
    },
  ];

  const sectorCols: DataTableColumn<SectorSummary>[] = [
    {
      key: 'sector',
      header: 'Sector',
      render: (s) => (
        <span className={`font-semibold ${selectedSector === s.sector ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'}`}>
          {s.sector}
        </span>
      ),
    },
    { key: 'count', header: 'N', align: 'right', render: (s) => fmtNum(s.count, 0) },
    {
      key: 'medianChg1d',
      header: 'Med 1D',
      align: 'right',
      render: (s) => s.medianChg1d !== null ? <span className={s.medianChg1d >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(s.medianChg1d, 2)}</span> : '—',
    },
    {
      key: 'medianRet21d',
      header: 'Med 21D',
      align: 'right',
      render: (s) => s.medianRet21d !== null ? <span className={s.medianRet21d >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(s.medianRet21d, 1)}</span> : '—',
    },
    { key: 'medianRv21', header: 'Med RV', align: 'right', render: (s) => (s.medianRv21 !== null ? fmtPct(s.medianRv21, 1) : '—') },
    { key: 'breadthPct', header: '>50D', align: 'right', render: (s) => (s.breadthPct !== null ? fmtPct(s.breadthPct, 0) : '—') },
    {
      key: 'stressPct',
      header: 'Stress%',
      align: 'right',
      render: (s) => s.stressPct !== null ? <span className={s.stressPct >= 0.4 ? 'text-[var(--neg)]' : ''}>{fmtPct(s.stressPct, 0)}</span> : '—',
    },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Winsorized Cross-Sectional Z-Score',
      latex: 'z_{i,k} = \\mathrm{clip}\\!\\left(\\frac{x_{i,k} - \\mu_k}{\\sigma_k},\\;-3.0,\\;3.0\\right)',
      value: '±3σ bounded',
    },
    {
      label: 'Composite Quant Rank Score',
      latex: 'S_i = \\frac{\\sum_{k \\in \\text{avail}(i)} w_k\\, z_{i,k}}{\\sum_{k \\in \\text{avail}(i)} w_k}',
      value: 'ResMom 35% · LowVol 25% · BAB 20% · VRP 20%',
    },
  ];

  const pctDone = progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0" data-testid="scan-workspace">
      {/* Control Strip */}
      <TerminalPanel
        title="Full-Universe Quantitative Screener"
        subtitle={`${activeUniv ? activeUniv.label : 'Custom Basket'} · chunked 20/req · benchmark ${activeUniv ? activeUniv.benchmark : '^GSPC'}`}
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={sortedRows.length === 0}
              onClick={handleBulkWatchlist}
              className="h-[22px] inline-flex items-center gap-1 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              <ListPlus className="h-3 w-3" /> → WATCHLIST
            </button>
            <button
              type="button"
              disabled={sortedRows.length === 0}
              onClick={handleBulkFactor}
              className="h-[22px] inline-flex items-center gap-1 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              <Layers className="h-3 w-3" /> → FACTOR
            </button>
            <button
              type="button"
              data-testid="scan-bulk-alloc-btn"
              disabled={sortedRows.length < 3}
              onClick={handleBulkAlloc}
              className="h-[22px] inline-flex items-center gap-1 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              <PieChart className="h-3 w-3" /> → ALLOC
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl
              size="xs"
              options={UNIVERSE_OPTIONS}
              value={scanUniverse}
              onChange={(u) => setScanUniverse(u)}
              ariaLabel="Universe selector"
            />
            <label className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={includeOptions}
                disabled={scanUniverse === 'NIFTY50'}
                onChange={(e) => setIncludeOptions(e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
              <span>Include Options (US only)</span>
            </label>

            {scanning ? (
              <button
                type="button"
                data-testid="scan-cancel-btn"
                onClick={cancelScan}
                className="h-7 inline-flex items-center gap-1 px-3 border border-[var(--neg)] bg-[var(--neg-soft)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--neg)] cursor-pointer"
              >
                <Square className="h-3 w-3" /> Cancel ({progress.done}/{progress.total})
              </button>
            ) : (
              <button
                type="button"
                data-testid="scan-run-btn"
                onClick={() => void runScan()}
                className="h-7 inline-flex items-center gap-1 px-3 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer"
              >
                <Play className="h-3 w-3" /> Run Scan
              </button>
            )}

            {progress.total > 0 && (
              <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                {progress.done}/{progress.total} scanned{progress.failed > 0 ? ` · ${progress.failed} skipped` : ''}
              </span>
            )}
          </div>

          {scanUniverse === 'CUSTOM' && (
            <input
              type="text"
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="AAPL, MSFT, NVDA, TSLA, SPY, QQQ..."
              aria-label="Custom ticker symbols"
              className="h-7 w-full px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          )}

          {/* 2px Amber Progress Bar */}
          <div className="h-[2px] w-full bg-[var(--border-subtle)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent-primary)] transition-all duration-200"
              style={{ width: `${pctDone}%` }}
            />
          </div>

          {scanError && (
            <div className="px-2 py-1 border border-[var(--neg)]/60 bg-[var(--neg-soft)] font-mono text-[10px] text-[var(--neg)]">
              {scanError}
            </div>
          )}
        </div>
      </TerminalPanel>

      {/* 6-Cell KPI Strip */}
      <KpiStrip>
        <KpiCell label="Filtered / Total" value={`${kpis.n} / ${rawRows.length}`} tone="default" />
        <KpiCell
          label="Breadth (>50D)"
          value={kpis.breadth !== null ? fmtPct(kpis.breadth, 0) : '—'}
          tone={kpis.breadth !== null && kpis.breadth >= 0.5 ? 'pos' : 'neg'}
        />
        <KpiCell
          label="Stress Regime"
          value={kpis.stressPct !== null ? fmtPct(kpis.stressPct, 0) : '—'}
          tone={kpis.stressPct !== null && kpis.stressPct >= 0.35 ? 'neg' : 'default'}
        />
        <KpiCell
          label="99% VaR Breaches"
          value={String(kpis.breaches)}
          tone={kpis.breaches > 0 ? 'neg' : 'pos'}
        />
        <KpiCell
          label="Median RV(21D)"
          value={kpis.medRv !== null ? fmtPct(kpis.medRv, 1) : '—'}
          tone="default"
        />
        <KpiCell
          label="Median VRP"
          value={kpis.medVrp !== null ? `${kpis.medVrp >= 0 ? '+' : ''}${kpis.medVrp.toFixed(1)}v` : '—'}
          tone="default"
        />
      </KpiStrip>

      {/* Filter & Predicate Console */}
      <TerminalPanel title="Filter & Sandboxed Predicate Console" subtitle="6 presets + scalar AST predicate expression">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {SCREEN_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setActivePreset(pr.id);
                  setPredicate(pr.predicate);
                }}
                className={`h-[22px] px-2 border font-mono text-[10px] cursor-pointer transition-colors ${
                  activePreset === pr.id
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {pr.label}
              </button>
            ))}
            {selectedSector && (
              <button
                type="button"
                onClick={() => setSelectedSector(null)}
                className="h-[22px] px-2 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] font-mono text-[10px] text-[var(--accent-primary)] cursor-pointer"
              >
                Sector: {selectedSector} ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              data-testid="scan-predicate-input"
              value={predicate}
              onChange={(e) => {
                setActivePreset('');
                setPredicate(e.target.value);
              }}
              placeholder="e.g. resMomZ > 1.0 and regime < 2 and aboveSma50 == 1"
              aria-label="Predicate filter expression"
              className="h-7 flex-1 min-w-[240px] px-2 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            {([0, 1, 2] as const).map((r) => (
              <label key={r} className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={regimeFilterSet.has(r)}
                  onChange={(e) => {
                    const next = new Set(regimeFilterSet);
                    if (e.target.checked) next.add(r);
                    else next.delete(r);
                    setRegimeFilterSet(next);
                  }}
                  className="accent-[var(--accent-primary)]"
                />
                <span
                  className="inline-flex items-center gap-1 font-semibold"
                  style={{ color: getRegimeColor(r, 3, theme) }}
                >
                  <span className="h-[5px] w-[5px] rounded-full" style={{ backgroundColor: getRegimeColor(r, 3, theme) }} />
                  {formatRegimeLabel(r)}
                </span>
              </label>
            ))}
            <label className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={varBreachOnly} onChange={(e) => setVarBreachOnly(e.target.checked)} className="accent-[var(--accent-primary)]" />
              <span>VaR Breach</span>
            </label>
            <label className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={regimeFlipOnly} onChange={(e) => setRegimeFlipOnly(e.target.checked)} className="accent-[var(--accent-primary)]" />
              <span>Flip</span>
            </label>
            <label className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={aboveSma50Only} onChange={(e) => setAboveSma50Only(e.target.checked)} className="accent-[var(--accent-primary)]" />
              <span>&gt;50D SMA</span>
            </label>
          </div>

          {predicateError && (
            <div className="px-2 py-1 border border-[var(--neg)]/60 bg-[var(--neg-soft)] font-mono text-[10px] text-[var(--neg)]">
              Ln {predicateError.line}, Col {predicateError.column}: {predicateError.message}
            </div>
          )}
        </div>
      </TerminalPanel>

      {/* Main Sortable Screener Table */}
      <TerminalPanel
        title="Cross-Sectional Constituent Matrix"
        subtitle={`Click header to sort · click row to inspect in TAPE (${sortedRows.length} rows)`}
        right={
          <div className="flex flex-wrap items-center gap-1">
            {(['compositeRank', 'chg1d', 'ret21d', 'rv21', 'resMomZ', 'beta63', 'vrp'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => toggleSort(k)}
                className={`px-1.5 py-0.5 font-mono text-[9px] border cursor-pointer ${
                  sortKey === k
                    ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {k === 'compositeRank' ? 'RANK' : k.toUpperCase()} {sortKey === k ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </button>
            ))}
          </div>
        }
      >
        {sortedRows.length === 0 ? (
          <div className="py-10 text-center font-mono text-[11px] text-[var(--text-muted)]">
            {scanning ? 'Streaming chunks from market feed...' : 'Select a universe and click Run Scan to populate live cross-sectional metrics.'}
          </div>
        ) : (
          <DataTable
            columns={tableCols}
            rows={sortedRows}
            rowKey={(r) => r.symbol}
            maxHeight="340px"
            onRowClick={(r) => applyCompoundNav({ symbol: r.symbol, workspace: 'TAPE' })}
          />
        )}
      </TerminalPanel>

      {/* Bottom 2-Column: Scatter Explorer + Sector Contagion Table */}
      <TerminalGrid cols="grid-cols-1 xl:grid-cols-12">
        <TerminalPanel
          title="Regime Scatter"
          subtitle="EM GMM regimes"
          className="xl:col-span-7"
          right={
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <select
                value={xAxisMetric}
                onChange={(e) => setXAxisMetric(e.target.value as AxisMetric)}
                className="h-[22px] px-1 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)]"
              >
                {Object.entries(AXIS_LABELS).map(([k, l]) => <option key={k} value={k}>X: {l}</option>)}
              </select>
              <select
                value={yAxisMetric}
                onChange={(e) => setYAxisMetric(e.target.value as AxisMetric)}
                className="h-[22px] px-1 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)]"
              >
                {Object.entries(AXIS_LABELS).map(([k, l]) => <option key={k} value={k}>Y: {l}</option>)}
              </select>
            </div>
          }
        >
          <SyncedChart option={scatterOption} height={320} testId="scan-scatter-chart" />
        </TerminalPanel>

        <TerminalPanel
          title="Sector Breadth & Contagion"
          subtitle="Click a sector row to filter constituent matrix"
          className="xl:col-span-5"
          right={
            selectedSector ? (
              <button
                type="button"
                onClick={() => setSelectedSector(null)}
                className="font-mono text-[10px] text-[var(--accent-primary)] inline-flex items-center gap-0.5 cursor-pointer"
              >
                Clear Filter <ArrowUpRight className="h-3 w-3" />
              </button>
            ) : undefined
          }
        >
          <DataTable
            columns={sectorCols}
            rows={sectorSummaries}
            rowKey={(s) => s.sector}
            maxHeight="340px"
            onRowClick={(s) => setSelectedSector((prev) => (prev === s.sector ? null : s.sector))}
          />
        </TerminalPanel>
      </TerminalGrid>

      <div className="bg-[var(--bg-panel)]">
        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
