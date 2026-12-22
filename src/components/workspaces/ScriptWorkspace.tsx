import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellPlus,
  Layers,
  Play,
  Save,
  Trash2,
} from 'lucide-react';
import type { EChartsCoreOption } from 'echarts';
import { useShallow } from 'zustand/react/shallow';
import type {
  EquationItem,
  HistoryResponse,
  MultiResponse,
  PriceMode,
  ThemeMode,
} from '../../lib/quant/types';
import { selectPriceSeries } from '../../lib/quant/stats';
import { computeDrawdowns } from '../../lib/quant/volatility';
import {
  evaluateFormulaSeries,
  extractExternalSymbols,
  parseFormula,
  tokenizeForHighlight,
  type HighlightKind,
  type SeriesBindings,
} from '../../lib/quant/script-engine';
import {
  runScriptBacktest,
  type ScriptRegimeGate,
  type ScriptSizingMode,
} from '../../lib/quant/script-backtest';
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
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalChartBase,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface ScriptWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

const SIZING_OPTIONS: { value: ScriptSizingMode; label: string }[] = [
  { value: 'BINARY_LONG_FLAT', label: 'LONG/FLAT' },
  { value: 'BINARY_LONG_SHORT', label: 'LONG/SHORT' },
  { value: 'CONTINUOUS_VOL_SCALED', label: 'TANH VOL' },
];

const GATE_OPTIONS: { value: ScriptRegimeGate; label: string }[] = [
  { value: 'NONE', label: 'NO GATE' },
  { value: 'FLAT_IN_STRESS', label: 'FLAT STRESS' },
  { value: 'LOW_NORMAL_ONLY', label: 'LOW/NORM' },
];

const FORMULA_REF_GROUPS: { title: string; items: { label: string; snippet: string }[] }[] = [
  {
    title: 'Series',
    items: [
      { label: 'close', snippet: 'close' },
      { label: 'open', snippet: 'open' },
      { label: 'high', snippet: 'high' },
      { label: 'low', snippet: 'low' },
      { label: 'volume', snippet: 'volume' },
      { label: 'ret', snippet: 'ret' },
      { label: 'vwap', snippet: 'vwap' },
      { label: 'amihud', snippet: 'amihud' },
      { label: 'spread', snippet: 'spread' },
      { label: 'rv21', snippet: 'rv21' },
      { label: 'ewma', snippet: 'ewma' },
      { label: 'garch', snippet: 'garch' },
      { label: 'harrv', snippet: 'harrv' },
      { label: 'regime', snippet: 'regime' },
      { label: 'dd', snippet: 'dd' },
      { label: 'bm', snippet: 'bm' },
      { label: 'bm_ret', snippet: 'bm_ret' },
      { label: 'res', snippet: 'res' },
      { label: 'beta', snippet: 'beta' },
    ],
  },
  {
    title: 'Rolling & Lag',
    items: [
      { label: 'sma(x,n)', snippet: 'sma(close, 21)' },
      { label: 'ema(x,n)', snippet: 'ema(close, 21)' },
      { label: 'std(x,n)', snippet: 'std(ret, 21)' },
      { label: 'zscore(x,n)', snippet: 'zscore(close, 63)' },
      { label: 'min(x,n)', snippet: 'min(low, 21)' },
      { label: 'max(x,n)', snippet: 'max(high, 21)' },
      { label: 'lag(x,k)', snippet: 'lag(close, 1)' },
      { label: 'diff(x,k)', snippet: 'diff(close, 5)' },
      { label: 'cumsum(x)', snippet: 'cumsum(res)' },
      { label: 'corr(x,y,n)', snippet: 'corr(ret, bm_ret, 63)' },
    ],
  },
  {
    title: 'Math & Logic',
    items: [
      { label: 'rsi(x,n)', snippet: 'rsi(close, 14)' },
      { label: 'atr(n)', snippet: 'atr(14)' },
      { label: 'tanh(x)', snippet: 'tanh(zscore(ret, 21))' },
      { label: 'clip(x,lo,hi)', snippet: 'clip(zscore(ret, 21), -2, 2)' },
      { label: 'log(x)', snippet: 'log(close / sym("^GSPC"))' },
      { label: 'abs(x)', snippet: 'abs(ret)' },
      { label: 'if(c,a,b)', snippet: 'if(regime < 2, 1, 0)' },
      { label: 'sym("T")', snippet: 'sym("^GSPC")' },
    ],
  },
];

function highlightColor(kind: HighlightKind, theme: ThemeMode): string {
  const t = TERMINAL_TOKENS[theme];
  switch (kind) {
    case 'keyword': return t.accentPrimary;
    case 'func': return theme === 'dark' ? '#38BDF8' : '#0B6AA2';
    case 'number': return t.pos;
    case 'string': return theme === 'dark' ? '#E5A84B' : '#B4690E';
    case 'op': return theme === 'dark' ? '#C084FC' : '#7C3AED';
    case 'ident': return t.textPrimary;
    case 'punct': return t.textSecondary;
    default: return t.textPrimary;
  }
}

export const ScriptWorkspace: React.FC<ScriptWorkspaceProps> = ({ history, theme, priceMode }) => {
  const {
    savedScripts,
    activeScriptId,
    scriptConfig,
    quantContext,
    benchmarkHistory,
    range,
    saveScript,
    deleteScript,
    setActiveScriptId,
    updateScriptConfig,
    setScriptAlertDraft,
    applyCompoundNav,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      savedScripts: s.savedScripts,
      activeScriptId: s.activeScriptId,
      scriptConfig: s.scriptConfig,
      quantContext: s.quantContext,
      benchmarkHistory: s.benchmarkHistory,
      range: s.range,
      saveScript: s.saveScript,
      deleteScript: s.deleteScript,
      setActiveScriptId: s.setActiveScriptId,
      updateScriptConfig: s.updateScriptConfig,
      setScriptAlertDraft: s.setScriptAlertDraft,
      applyCompoundNav: s.applyCompoundNav,
      setToast: s.setToast,
    })),
  );

  const activeSaved = savedScripts.find((s) => s.id === activeScriptId) ?? savedScripts[0] ?? null;

  const [scriptName, setScriptName] = useState(activeSaved?.name ?? 'Custom Signal');
  const [editorText, setEditorText] = useState(activeSaved?.formula ?? 'tanh(sma(ret, 21) / (std(ret, 21) + 1e-6))');
  const [committedFormula, setCommittedFormula] = useState(editorText);
  const [externalCloses, setExternalCloses] = useState<Record<string, (number | null)[]>>({});
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (activeSaved) {
      setScriptName(activeSaved.name);
      setEditorText(activeSaved.formula);
      setCommittedFormula(activeSaved.formula);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeScriptId]);

  const liveParse = useMemo(() => parseFormula(editorText), [editorText]);
  const committedParse = useMemo(() => parseFormula(committedFormula), [committedFormula]);

  const requiredExtSymbols = useMemo(
    () => (committedParse.ok ? extractExternalSymbols(committedParse.ast) : []),
    [committedParse],
  );
  const extKey = requiredExtSymbols.join(',');

  // Fetch external sym("...") series automatically via /api/market/multi
  useEffect(() => {
    if (!extKey) {
      setExternalCloses({});
      setExtError(null);
      return;
    }
    const controller = new AbortController();
    setExtLoading(true);
    setExtError(null);
    fetch(
      `/api/market/multi?primary=${encodeURIComponent(history.meta.symbol)}&peers=${encodeURIComponent(extKey)}&range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as MultiResponse;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        // Align multi dates back to history.bars dates
        const dateIndex = new Map<string, number>();
        data.alignedDates.forEach((d, idx) => dateIndex.set(d, idx));
        const aligned: Record<string, (number | null)[]> = {};
        for (const sym of requiredExtSymbols) {
          const item = data.series[sym];
          if (!item) continue;
          let lastKnown: number | null = null;
          aligned[sym] = history.bars.map((b) => {
            const idx = dateIndex.get(b.time.slice(0, 10));
            const v = idx !== undefined ? item.closes[idx] : null;
            if (v !== null && v !== undefined && Number.isFinite(v)) lastKnown = v;
            return lastKnown;
          });
        }
        setExternalCloses(aligned);
        setExtLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setExtError(err instanceof Error ? err.message : 'External symbol fetch failed');
        setExtLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extKey, history.meta.symbol, history.bars.length, range]);

  // Build SeriesBindings aligned to history.bars
  const bindings = useMemo<SeriesBindings>(() => {
    const bars = history.bars;
    const n = bars.length;
    const closes = selectPriceSeries(bars, priceMode);
    const opens = bars.map((b) => b.open);
    const highs = bars.map((b) => b.high);
    const lows = bars.map((b) => b.low);
    const vols = bars.map((b) => b.volume);
    const rets = closes.map((c, i) => (i === 0 || closes[i - 1] <= 0 || c <= 0 ? NaN : Math.log(c / closes[i - 1])));
    const dd = computeDrawdowns(bars, closes, 3).series;

    // Align benchmark closes/returns by date
    const bmByDate = new Map<string, number>();
    if (benchmarkHistory?.bars?.length) {
      for (const b of benchmarkHistory.bars) {
        bmByDate.set(b.time.slice(0, 10), b.splitAdjClose);
      }
    }
    let lastBm: number | null = null;
    const bmCloses: (number | null)[] = bars.map((b) => {
      const hit = bmByDate.get(b.time.slice(0, 10));
      if (hit !== undefined && hit > 0) lastBm = hit;
      return lastBm ?? b.splitAdjClose;
    });
    const bmRets: number[] = bmCloses.map((c, i) => {
      const p0 = i > 0 ? bmCloses[i - 1] : null;
      return p0 !== null && c !== null && p0 > 0 && c > 0 ? Math.log(c / p0) : NaN;
    });

    const retOffset = quantContext ? n - quantContext.returnDates.length : 0;
    const padAlign = (arr: (number | null)[] | undefined): (number | null)[] => {
      if (!arr) return new Array(n).fill(null);
      if (arr.length === n) return arr;
      const out = new Array<number | null>(n).fill(null);
      for (let i = 0; i < arr.length; i++) {
        const idx = i + retOffset;
        if (idx >= 0 && idx < n) out[idx] = arr[i];
      }
      return out;
    };

    return {
      length: n,
      close: closes,
      high: highs,
      low: lows,
      externalSeries: externalCloses,
      vars: {
        open: opens,
        high: highs,
        low: lows,
        close: closes,
        volume: vols,
        ret: rets,
        vwap: closes,
        amihud: bars.map((b, i) => (b.dollarVolume > 0 && Number.isFinite(rets[i]) ? Math.abs(rets[i]) / b.dollarVolume : NaN)),
        spread: bars.map((b) => (b.high > b.low && b.low > 0 ? Math.log(b.high / b.low) : 0)),
        rv21: quantContext?.rv21 ?? new Array(n).fill(null),
        ewma: quantContext?.ewmaVol ?? new Array(n).fill(null),
        garch: quantContext?.garchVol ?? new Array(n).fill(null),
        harrv: quantContext?.harRvFitted ?? new Array(n).fill(null),
        regime: (quantContext?.barRegimes ?? new Array(n).fill(null)).map((r) => (r === null ? NaN : r)),
        dd,
        bm: bmCloses,
        bm_ret: bmRets,
        res: padAlign(quantContext?.residualReturns),
        beta: padAlign(quantContext?.rollingBeta),
      },
    };
  }, [history.bars, priceMode, quantContext, benchmarkHistory, externalCloses]);

  const evalResult = useMemo(
    () => evaluateFormulaSeries(committedFormula, bindings),
    [committedFormula, bindings],
  );

  const backtest = useMemo(() => {
    const dates = history.bars.map((b) => b.time);
    const closes = selectPriceSeries(history.bars, priceMode);
    const simpleRets = closes.map((c, i) => (i === 0 || closes[i - 1] <= 0 ? 0 : c / closes[i - 1] - 1));
    const sig = evalResult.ok ? evalResult.values : new Array<number>(dates.length).fill(NaN);
    return runScriptBacktest({
      dates,
      returns: simpleRets,
      signal: sig,
      regimes: quantContext?.barRegimes,
      causalVolAnn: quantContext?.rv21,
      config: scriptConfig,
    });
  }, [history.bars, priceMode, evalResult, quantContext, scriptConfig]);

  const highlightSpans = useMemo(() => tokenizeForHighlight(editorText), [editorText]);

  const handleRun = () => {
    setCommittedFormula(editorText);
  };

  const handleSave = () => {
    const parsed = parseFormula(editorText);
    if (!parsed.ok) {
      setToast({ message: `Cannot save invalid formula: ${parsed.error.message}`, tone: 'warn' });
      return;
    }
    const cleanName = scriptName.trim() || 'Untitled Script';
    const existing = savedScripts.find((s) => s.id === activeScriptId && s.name === cleanName && !s.id.startsWith('tpl_'));
    const id = existing ? existing.id : `scr_${Date.now().toString(36)}`;
    saveScript({
      id,
      name: cleanName,
      formula: editorText.trim(),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });
    setCommittedFormula(editorText);
    setToast({ message: `Saved "${cleanName}" to Script Library & SYNTH/ALERT.`, tone: 'success' });
  };

  const handlePushSynth = () => {
    handleSave();
    applyCompoundNav({ workspace: 'SYNTH' });
  };

  const handleCreateAlert = () => {
    const parsed = parseFormula(editorText);
    if (!parsed.ok) {
      setToast({ message: `Fix formula error before creating alert.`, tone: 'warn' });
      return;
    }
    const cleanName = scriptName.trim() || 'Untitled Script';
    const existing = savedScripts.find((s) => s.name === cleanName && s.formula === editorText.trim());
    const id = existing ? existing.id : `scr_${Date.now().toString(36)}`;
    if (!existing) {
      saveScript({ id, name: cleanName, formula: editorText.trim(), createdAt: new Date().toISOString() });
    }
    setScriptAlertDraft({ scriptId: id, formula: editorText.trim(), name: cleanName });
    applyCompoundNav({ workspace: 'ALERT' });
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setEditorText((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? editorText.length;
    const end = el.selectionEnd ?? editorText.length;
    const next = editorText.slice(0, start) + snippet + editorText.slice(end);
    setEditorText(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yRight = getRightYAxisDefaults(theme, 'right');

  const equityOption = useMemo<EChartsCoreOption>(() => {
    const splitDate = backtest.oosSplitDate;
    return {
      ...getTerminalChartBase(theme),
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtNum(v, 3) : '—')),
      },
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { left: 12, right: 60, top: 26, bottom: 20 },
      xAxis: { type: 'category', data: backtest.dates, ...xBase },
      yAxis: {
        type: 'value',
        ...yRight,
        scale: true,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${v.toFixed(2)}x` },
      },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }],
      series: [
        {
          name: 'Strategy (Net)',
          type: 'line',
          showSymbol: false,
          data: backtest.equityCurve.map((v) => Number(v.toFixed(5))),
          lineStyle: { color: t.accentPrimary, width: 1.8 },
          markLine: splitDate
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: t.warn, type: 'dashed', width: 1 },
                label: {
                  formatter: 'OOS SPLIT',
                  color: t.warn,
                  fontSize: 9,
                  fontFamily: TERMINAL_MONO_STACK,
                  position: 'insideEndTop',
                },
                data: [{ xAxis: splitDate }],
              }
            : undefined,
        },
        {
          name: 'Buy & Hold',
          type: 'line',
          showSymbol: false,
          data: backtest.bhEquityCurve.map((v) => Number(v.toFixed(5))),
          lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' },
        },
      ],
    };
  }, [backtest, theme, t, xBase, yRight]);

  const ddOption = useMemo<EChartsCoreOption>(() => {
    return {
      ...getTerminalChartBase(theme),
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtPct(v, 2) : '—')),
      },
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { left: 12, right: 60, top: 24, bottom: 20 },
      xAxis: { type: 'category', data: backtest.dates, ...xBase },
      yAxis: {
        type: 'value',
        ...yRight,
        max: 0,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }],
      series: [
        {
          name: 'Strategy DD',
          type: 'line',
          showSymbol: false,
          data: backtest.drawdownPct,
          lineStyle: { color: t.neg, width: 1.3 },
          areaStyle: { color: theme === 'dark' ? 'rgba(240,68,82,0.16)' : 'rgba(201,42,62,0.14)' },
        },
        {
          name: 'B&H DD',
          type: 'line',
          showSymbol: false,
          data: backtest.bhDrawdownPct,
          lineStyle: { color: t.textMuted, width: 1, type: 'dashed' },
        },
      ],
    };
  }, [backtest, theme, t, xBase, yRight]);

  const sigPosOption = useMemo<EChartsCoreOption>(() => {
    return {
      ...getTerminalChartBase(theme),
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtNum(v, 3) : '—')),
      },
      legend: {
        type: 'scroll',
        top: 2,
        left: 10,
        right: 64,
        itemWidth: 10,
        itemHeight: 3,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      grid: { left: 12, right: 60, top: 24, bottom: 44 },
      xAxis: { type: 'category', data: backtest.dates, ...xBase },
      yAxis: {
        type: 'value',
        ...yRight,
        scale: true,
      },
      dataZoom: [{ type: 'inside', start: 0, end: 100 }, getMinimalDataZoom(theme, 0)],
      series: [
        {
          name: 'Signal (raw)',
          type: 'line',
          showSymbol: false,
          data: backtest.signal.map((v) => (Number.isFinite(v) ? v : null)),
          lineStyle: { color: t.series[4], width: 1.2 },
        },
        {
          name: 'Weight w(t-1)',
          type: 'bar',
          data: backtest.positions.map((w) => ({
            value: w,
            itemStyle: {
              color: w >= 0
                ? (theme === 'dark' ? 'rgba(18,184,134,0.38)' : 'rgba(11,122,75,0.34)')
                : (theme === 'dark' ? 'rgba(240,68,82,0.38)' : 'rgba(201,42,62,0.34)'),
            },
          })),
        },
      ],
    };
  }, [backtest, theme, t, xBase, yRight]);

  type MatrixRow = {
    split: string;
    nBars: number;
    totalReturn: number;
    cagr: number;
    annVol: number;
    sharpe: number;
    sortino: number;
    maxDrawdown: number;
    winRate: number;
    annTurnover: number;
    totalCostPct: number;
    infoRatio: number;
  };

  const matrixRows: MatrixRow[] = [
    { split: 'FULL', ...backtest.full },
    { split: 'IN-SAMPLE', ...backtest.inSample },
    { split: 'OOS', ...backtest.outOfSample },
    { split: 'BUY & HOLD', ...backtest.buyAndHold },
  ];

  const matrixCols: DataTableColumn<MatrixRow>[] = [
    { key: 'split', header: 'Slice', render: (r) => <span className="font-semibold text-[var(--text-primary)]">{r.split}</span> },
    { key: 'nBars', header: 'Bars', align: 'right', render: (r) => fmtNum(r.nBars, 0) },
    {
      key: 'totalReturn',
      header: 'Tot Ret',
      align: 'right',
      render: (r) => <span className={r.totalReturn >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>{fmtPct(r.totalReturn, 1)}</span>,
    },
    { key: 'cagr', header: 'CAGR', align: 'right', render: (r) => fmtPct(r.cagr, 1) },
    { key: 'annVol', header: 'Vol', align: 'right', render: (r) => fmtPct(r.annVol, 1) },
    {
      key: 'sharpe',
      header: 'Sharpe',
      align: 'right',
      render: (r) => <span className={r.sharpe >= 0.5 ? 'text-[var(--pos)]' : r.sharpe < 0 ? 'text-[var(--neg)]' : ''}>{fmtNum(r.sharpe, 2)}</span>,
    },
    { key: 'sortino', header: 'Sortino', align: 'right', render: (r) => fmtNum(r.sortino, 2) },
    { key: 'maxDrawdown', header: 'Max DD', align: 'right', render: (r) => <span className="text-[var(--neg)]">-{fmtPct(r.maxDrawdown, 1)}</span> },
    { key: 'winRate', header: 'Win%', align: 'right', render: (r) => fmtPct(r.winRate, 1) },
    { key: 'annTurnover', header: 'Turn/yr', align: 'right', render: (r) => `${fmtNum(r.annTurnover, 1)}x` },
    { key: 'totalCostPct', header: 'Costs', align: 'right', render: (r) => fmtPct(r.totalCostPct, 2) },
    { key: 'infoRatio', header: 'IR', align: 'right', render: (r) => fmtNum(r.infoRatio, 2) },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Strict Causal Execution Lag (No Look-Ahead)',
      latex: 'r_{p,t} = w_{t-1}\\,r_t - c_{\\text{bps}}\\,|w_{t-1} - w_{t-2}|',
      value: `${scriptConfig.costBps} bps/turn`,
    },
    {
      label: 'Continuous Vol-Scaled Tanh Sizing',
      latex: 'w_t = \\mathrm{clip}\\!\\left(\\tanh\\!\\left(\\frac{S_t}{s}\\right)\\cdot\\frac{\\sigma_{\\text{target}}}{\\hat{\\sigma}_{t,21}},\\;-L_{\\max},\\;L_{\\max}\\right)',
      value: `s=${scriptConfig.signalScale}, σ*=${(scriptConfig.targetVolAnn * 100).toFixed(0)}%, L=${scriptConfig.maxLeverage}x`,
    },
    {
      label: 'Annualized Sharpe Ratio',
      latex: '\\mathrm{SR} = \\frac{\\bar{r}_p}{\\hat{s}_p}\\sqrt{252}',
      value: `IS=${fmtNum(backtest.inSample.sharpe, 2)} · OOS=${fmtNum(backtest.outOfSample.sharpe, 2)}`,
    },
  ];

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0" data-testid="script-workspace">
      {/* Formula Toolbar & Editor */}
      <TerminalPanel
        title="Sandboxed Formula Console (AST)"
        subtitle={`CIX-style vectorized engine · zero eval() · ${history.meta.symbol}`}
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            {requiredExtSymbols.map((sym) => (
              <StatusPill key={sym} variant={extError ? 'fail' : extLoading ? 'warn' : 'live'}>
                sym({sym})
              </StatusPill>
            ))}
            {backtest.oosDegradationAlert && (
              <StatusPill variant="warn">OOS DEGRADATION</StatusPill>
            )}
            <button
              type="button"
              onClick={handlePushSynth}
              className="h-[22px] inline-flex items-center gap-1 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Layers className="h-3 w-3" /> Push → SYNTH
            </button>
            <button
              type="button"
              onClick={handleCreateAlert}
              className="h-[22px] inline-flex items-center gap-1 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <BellPlus className="h-3 w-3" /> Create → ALERT
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={scriptName}
              onChange={(e) => setScriptName(e.target.value)}
              placeholder="Script name..."
              aria-label="Script name"
              className="h-7 w-52 px-2 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="button"
              data-testid="script-run-btn"
              onClick={handleRun}
              className="h-7 inline-flex items-center gap-1 px-3 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[#08090B] cursor-pointer"
            >
              <Play className="h-3 w-3" /> Run
            </button>
            <button
              type="button"
              data-testid="script-save-btn"
              onClick={handleSave}
              className="h-7 inline-flex items-center gap-1 px-2.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              <Save className="h-3 w-3" /> Save
            </button>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              Ctrl+Enter / Cmd+Enter to execute
            </span>
          </div>

          {/* Highlighted formula editor */}
          <div className="relative min-h-[78px] w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[12px] leading-[1.5]">
            <pre
              aria-hidden="true"
              className="pointer-events-none m-0 p-2.5 whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.5] min-h-[78px]"
            >
              {highlightSpans.map((sp, i) => (
                <span key={`${sp.start}-${i}`} style={{ color: highlightColor(sp.kind, theme) }}>
                  {sp.text}
                </span>
              ))}
              {editorText.endsWith('\n') ? ' ' : ''}
            </pre>
            <textarea
              ref={textareaRef}
              value={editorText}
              data-testid="script-editor"
              spellCheck={false}
              onChange={(e) => setEditorText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleRun();
                }
              }}
              aria-label="Formula expression editor"
              className="absolute inset-0 w-full h-full p-2.5 bg-transparent text-transparent caret-[var(--accent-primary)] resize-none font-mono text-[12px] leading-[1.5] focus:outline-none"
            />
          </div>

          {/* Syntax / Evaluation Diagnostics */}
          {!liveParse.ok ? (
            <div
              role="alert"
              data-testid="script-error-banner"
              className="flex items-center gap-2 px-2.5 py-1.5 border border-[var(--neg)]/60 bg-[var(--neg-soft)] font-mono text-[11px] text-[var(--neg)]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Ln {liveParse.error.line}, Col {liveParse.error.column}: {liveParse.error.message}
              </span>
            </div>
          ) : !evalResult.ok ? (
            <div
              role="alert"
              data-testid="script-error-banner"
              className="flex items-center gap-2 px-2.5 py-1.5 border border-[var(--neg)]/60 bg-[var(--neg-soft)] font-mono text-[11px] text-[var(--neg)]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Ln {evalResult.error.line}, Col {evalResult.error.column}: {evalResult.error.message}
              </span>
            </div>
          ) : null}

          {extError && (
            <div className="px-2.5 py-1 border border-[var(--warn)]/60 bg-[var(--warn-soft)] font-mono text-[10px] text-[var(--warn)]">
              External symbol fetch error: {extError}
            </div>
          )}

          {/* Backtest Controls Strip */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 border-t border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Sizing</span>
              <SegmentedControl
                size="xs"
                options={SIZING_OPTIONS}
                value={scriptConfig.sizingMode}
                onChange={(sizingMode) => updateScriptConfig({ sizingMode })}
                ariaLabel="Sizing mode"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">Gate</span>
              <SegmentedControl
                size="xs"
                options={GATE_OPTIONS}
                value={scriptConfig.regimeGate}
                onChange={(regimeGate) => updateScriptConfig({ regimeGate })}
                ariaLabel="Regime gate"
              />
            </div>

            <label className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-[var(--text-muted)]">
              <span>Cost</span>
              <input
                type="number"
                min={0}
                max={50}
                step={1}
                value={scriptConfig.costBps}
                onChange={(e) => updateScriptConfig({ costBps: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
                className="h-[22px] w-14 px-1.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[11px] text-[var(--text-primary)] tabular-nums"
              />
              <span>bps</span>
            </label>

            <label className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-[var(--text-muted)]">
              <span>IS Split</span>
              <input
                type="range"
                min={0.5}
                max={0.9}
                step={0.05}
                value={scriptConfig.isFraction}
                onChange={(e) => updateScriptConfig({ isFraction: Number(e.target.value) })}
                className="w-20 accent-[var(--accent-primary)]"
              />
              <span className="tabular-nums text-[var(--text-primary)]">{Math.round(scriptConfig.isFraction * 100)}%</span>
            </label>

            {scriptConfig.sizingMode === 'CONTINUOUS_VOL_SCALED' && (
              <>
                <label className="flex items-center gap-1 text-[10px] font-mono uppercase text-[var(--text-muted)]">
                  <span>σ*</span>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    step={1}
                    value={Math.round(scriptConfig.targetVolAnn * 100)}
                    onChange={(e) => updateScriptConfig({ targetVolAnn: Math.max(0.05, Math.min(0.5, (Number(e.target.value) || 15) / 100)) })}
                    className="h-[22px] w-12 px-1 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[11px] text-[var(--text-primary)] tabular-nums"
                  />
                  <span>%</span>
                </label>
                <label className="flex items-center gap-1 text-[10px] font-mono uppercase text-[var(--text-muted)]">
                  <span>MaxL</span>
                  <input
                    type="number"
                    min={0.5}
                    max={3}
                    step={0.25}
                    value={scriptConfig.maxLeverage}
                    onChange={(e) => updateScriptConfig({ maxLeverage: Math.max(0.5, Math.min(3, Number(e.target.value) || 1.5)) })}
                    className="h-[22px] w-12 px-1 border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[11px] text-[var(--text-primary)] tabular-nums"
                  />
                  <span>x</span>
                </label>
              </>
            )}
          </div>
        </div>
      </TerminalPanel>

      {/* 6-Cell KPI Strip */}
      <KpiStrip>
        <KpiCell
          label="OOS Sharpe"
          value={fmtNum(backtest.outOfSample.sharpe, 2)}
          sub={`IS ${fmtNum(backtest.inSample.sharpe, 2)}`}
          tone={backtest.outOfSample.sharpe >= 0.5 ? 'pos' : backtest.outOfSample.sharpe < 0 ? 'neg' : 'default'}
        />
        <KpiCell
          label="Full CAGR"
          value={fmtPct(backtest.full.cagr, 1)}
          sub={`B&H ${fmtPct(backtest.buyAndHold.cagr, 1)}`}
          tone={backtest.full.cagr >= 0 ? 'pos' : 'neg'}
        />
        <KpiCell
          label="Max Drawdown"
          value={`-${fmtPct(backtest.full.maxDrawdown, 1)}`}
          sub={`B&H -${fmtPct(backtest.buyAndHold.maxDrawdown, 1)}`}
          tone="neg"
        />
        <KpiCell
          label="OOS Win Rate"
          value={fmtPct(backtest.outOfSample.winRate, 1)}
          sub={`${backtest.outOfSample.nBars} bars`}
          tone="default"
        />
        <KpiCell
          label="Ann. Turnover"
          value={`${fmtNum(backtest.full.annTurnover, 1)}x`}
          sub={`Cost ${fmtPct(backtest.full.totalCostPct, 2)}`}
          tone="default"
        />
        <KpiCell
          label="Latest Signal / Wt"
          value={backtest.latestSignal !== null ? fmtNum(backtest.latestSignal, 3) : '—'}
          sub={`w = ${fmtNum(backtest.latestWeight, 2)}x`}
          tone={backtest.latestWeight > 0 ? 'pos' : backtest.latestWeight < 0 ? 'neg' : 'default'}
        />
      </KpiStrip>

      {/* 3 Synced Charts */}
      <TerminalPanel title="Strategy Equity Curve (Net of Costs)" subtitle={`Strict t−1 execution lag · OOS Split ${backtest.oosSplitDate ?? '—'}`}>
        <SyncedChart option={equityOption} height={225} syncGroup="master-sync" testId="script-equity-chart" />
      </TerminalPanel>
      <TerminalPanel title="Underwater Drawdown" subtitle="Strategy vs Buy & Hold peak-to-trough decline">
        <SyncedChart option={ddOption} height={150} syncGroup="master-sync" testId="script-dd-chart" />
      </TerminalPanel>
      <TerminalPanel title="Signal Output & Lagged Position Weight" subtitle="Raw AST evaluation vs applied bar position w(t−1)">
        <SyncedChart option={sigPosOption} height={165} syncGroup="master-sync" testId="script-signal-chart" />
      </TerminalPanel>

      {/* Bottom 3-Column Grid */}
      <TerminalGrid cols="grid-cols-1 lg:grid-cols-3">
        <TerminalPanel title="IS / OOS / Full Tear-Sheet" subtitle="Disjoint sample validation">
          <DataTable
            columns={matrixCols}
            rows={matrixRows}
            rowKey={(r) => r.split}
            maxHeight="260px"
          />
        </TerminalPanel>

        <TerminalPanel title="Saved Script Library" subtitle={`${savedScripts.length} scripts (localStorage)`}>
          <div className="flex flex-col divide-y divide-[var(--border-subtle)] max-h-[260px] overflow-y-auto">
            {savedScripts.map((sc) => {
              const isActive = sc.id === activeScriptId;
              return (
                <div
                  key={sc.id}
                  className={`flex items-start justify-between gap-2 px-2 py-2 cursor-pointer transition-colors ${
                    isActive ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                  onClick={() => {
                    setActiveScriptId(sc.id);
                    setScriptName(sc.name);
                    setEditorText(sc.formula);
                    setCommittedFormula(sc.formula);
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-semibold text-[var(--text-primary)] truncate">
                      {sc.name}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                      {sc.formula}
                    </div>
                  </div>
                  {!sc.id.startsWith('tpl_') && (
                    <button
                      type="button"
                      aria-label={`Delete ${sc.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteScript(sc.id);
                      }}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </TerminalPanel>

        <TerminalPanel title="Formula Reference" subtitle="Click any token to insert">
          <div className="flex flex-col gap-2 max-h-[260px] overflow-y-auto pr-1">
            {FORMULA_REF_GROUPS.map((grp) => (
              <div key={grp.title}>
                <div className="text-[9px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)] mb-1">
                  {grp.title}
                </div>
                <div className="flex flex-wrap gap-1">
                  {grp.items.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => insertSnippet(item.snippet)}
                      className="px-1.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </TerminalPanel>
      </TerminalGrid>

      <div className="bg-[var(--bg-panel)]">
        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
