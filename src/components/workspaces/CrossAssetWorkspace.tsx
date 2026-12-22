import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, MultiResponse, ThemeMode } from '../../lib/quant/types';
import { computeCorrelationMatrix, computeRollingBetaAlpha } from '../../lib/quant/stats';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getDivergingHeatmapPalette,
  getMinimalDataZoom,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';

interface CrossAssetWorkspaceProps {
  multi: MultiResponse | null;
  multiLoading: boolean;
  primarySymbol: string;
  benchmark: string;
  peers: string[];
  theme: ThemeMode;
  onBenchmarkChange: (b: string) => void;
  onPeersChange: (p: string[]) => void;
}

const PALETTE_DARK = ['#E5A00D', '#22B8CF', '#12B886', '#F04452', '#A78BFA', '#3B82F6', '#ECEFF4'];
const PALETTE_LIGHT = ['#B4690E', '#0E7490', '#0B7A4B', '#C92A3E', '#6D28D9', '#1D4ED8', '#0F1218'];

export const CrossAssetWorkspace: React.FC<CrossAssetWorkspaceProps> = ({
  multi,
  multiLoading,
  primarySymbol,
  benchmark,
  peers,
  theme,
  onBenchmarkChange,
  onPeersChange,
}) => {
  const [corrMethod, setCorrMethod] = useState<'pearson' | 'spearman'>('pearson');
  const [zoomBounds, setZoomBounds] = useState<[number, number]>([0, 100]);
  const [peerInput, setPeerInput] = useState('');
  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const sendPeerToPairs = useQuantStore((s) => s.sendPeerToPairs);

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const yLeft = useMemo(() => getRightYAxisDefaults(theme, 'left'), [theme]);
  const seriesColors = theme === 'dark' ? PALETTE_DARK : PALETTE_LIGHT;

  const computed = useMemo(() => {
    if (!multi || multi.alignedDates.length === 0) return null;
    const total = multi.alignedDates.length;
    const startIdx = Math.max(0, Math.min(total - 2, Math.floor((zoomBounds[0] / 100) * total)));
    const endIdx = Math.max(startIdx + 2, Math.min(total, Math.ceil((zoomBounds[1] / 100) * total)));
    const winDates = multi.alignedDates.slice(startIdx, endIdx);

    const symbols = multi.symbols;
    // Rebased series starting at 100 at active zoom start
    const rebased: Record<string, (number | null)[]> = {};
    for (const sym of symbols) {
      const s = multi.series[sym];
      if (!s) continue;
      const base = s.closes.slice(startIdx, endIdx).find((v): v is number => v !== null && v > 0) ?? 1;
      rebased[sym] = s.closes.slice(startIdx, endIdx).map((v) => (v !== null ? (v / base) * 100 : null));
    }

    const activeBench = multi.series[benchmark] ? benchmark : (symbols[1] ?? symbols[0]);
    const primSeries = multi.series[primarySymbol];
    const benchSeries = multi.series[activeBench];
    const ratio = primSeries && benchSeries
      ? primSeries.closes.slice(startIdx, endIdx).map((v, i) => {
          const bv = benchSeries.closes[startIdx + i];
          return v !== null && bv !== null && bv > 0 ? v / bv : null;
        })
      : [];

    const rolling = primSeries && benchSeries
      ? computeRollingBetaAlpha(primSeries.logReturns, benchSeries.logReturns, 63, 252)
      : { beta: [], alphaAnnualized: [], rSquared: [] };

    // Filter correlation return observations by active global regimeFilter if set
    const regimeDateMap = new Map<string, 0 | 1 | 2 | null>();
    if (regimeFilter !== 'ALL' && quantContext) {
      quantContext.returnDates.forEach((dt, idx) => {
        regimeDateMap.set(dt.slice(0, 10), quantContext.returnRegimes[idx]);
      });
    }
    const windowedRets: Record<string, (number | null)[]> = {};
    let corrSampleCount = 0;
    const matchIdx: number[] = [];
    for (let i = 0; i < winDates.length; i++) {
      if (regimeFilter === 'ALL') {
        matchIdx.push(i);
      } else {
        const st = regimeDateMap.get(winDates[i].slice(0, 10));
        if (st === regimeFilter) matchIdx.push(i);
      }
    }
    corrSampleCount = matchIdx.length;
    for (const sym of symbols) {
      const fullArr = multi.series[sym]?.logReturns ?? [];
      windowedRets[sym] = matchIdx.map((offset) => fullArr[startIdx + offset] ?? null);
    }
    const corrMatrix = computeCorrelationMatrix(windowedRets, symbols, corrMethod);

    const lastBeta = rolling.beta.filter((v): v is number => v !== null).at(-1) ?? null;
    const lastAlpha = rolling.alphaAnnualized.filter((v): v is number => v !== null).at(-1) ?? null;
    const lastR2 = rolling.rSquared.filter((v): v is number => v !== null).at(-1) ?? null;
    const primWinRet = (() => {
      const arr = rebased[primarySymbol]?.filter((v): v is number => v !== null) ?? [];
      return arr.length > 1 ? arr[arr.length - 1] / arr[0] - 1 : 0;
    })();
    const benchWinRet = (() => {
      const arr = rebased[activeBench]?.filter((v): v is number => v !== null) ?? [];
      return arr.length > 1 ? arr[arr.length - 1] / arr[0] - 1 : 0;
    })();

    return {
      dates: multi.alignedDates,
      winDates,
      symbols,
      rebased,
      activeBench,
      ratio,
      rolling,
      corrMatrix,
      corrSampleCount,
      lastBeta,
      lastAlpha,
      lastR2,
      primWinRet,
      benchWinRet,
    };
  }, [multi, zoomBounds, benchmark, primarySymbol, corrMethod, regimeFilter, quantContext]);

  const handleAddPeer = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = peerInput.trim().toUpperCase();
    if (!sym || peers.includes(sym) || peers.length >= 6) return;
    onPeersChange([...peers, sym]);
    setPeerInput('');
  };

  if (multiLoading && !multi) {
    return <TerminalSkeleton label={`Loading cross-asset macro basket for ${primarySymbol}`} />;
  }

  if (!computed) {
    return (
      <div className="p-8 text-center font-mono text-xs text-[var(--text-muted)]">
        No aligned cross-asset series available.
      </div>
    );
  }

  const rebasedOption: EChartsCoreOption = {
    animation: false,
    legend: { top: 2, left: 10, right: 54, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtNum(v, 2) : '—')),
    },
    grid: { left: 12, right: 54, top: 26, bottom: 44 },
    xAxis: { type: 'category', data: computed.winDates, ...xDefaults },
    yAxis: { type: 'value', scale: true, ...yRight },
    dataZoom: [
      { type: 'inside', start: 0, end: 100 },
      getMinimalDataZoom(theme, 0),
    ],
    series: computed.symbols.map((sym, idx) => ({
      name: sym,
      type: 'line',
      data: computed.rebased[sym],
      showSymbol: false,
      lineStyle: { color: seriesColors[idx % seriesColors.length], width: sym === primarySymbol ? 1.9 : 1.2 },
    })),
  };

  const ratioOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtNum(v, 4) : '—')),
    },
    grid: { left: 12, right: 54, top: 16, bottom: 24 },
    xAxis: { type: 'category', data: computed.winDates, ...xDefaults },
    yAxis: { type: 'value', scale: true, ...yRight, splitNumber: 3 },
    series: [
      {
        name: `${primarySymbol} / ${computed.activeBench}`,
        type: 'line',
        data: computed.ratio,
        showSymbol: false,
        lineStyle: { color: t.series[3], width: 1.5 },
        areaStyle: { color: theme === 'dark' ? 'rgba(34,184,207,0.12)' : 'rgba(14,116,144,0.10)' },
      },
    ],
  };

  const betaOption: EChartsCoreOption = {
    animation: false,
    legend: { top: 2, left: 10, right: 52, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      formatter: buildTerminalTooltip(theme, (v, name) =>
        typeof v === 'number' ? (name.includes('Alpha') ? fmtPct(v, 2, true) : fmtNum(v, 3)) : '—',
      ),
    },
    grid: { left: 44, right: 52, top: 28, bottom: 24 },
    xAxis: { type: 'category', data: computed.dates, ...xDefaults },
    yAxis: [
      { type: 'value', name: 'β / R²', nameTextStyle: { color: t.accentPrimary, fontSize: 9, fontFamily: TERMINAL_MONO_STACK }, ...yLeft, splitNumber: 3 },
      {
        type: 'value',
        name: 'α ann.',
        nameTextStyle: { color: t.pos, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        ...yRight,
        splitLine: { show: false },
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
    ],
    dataZoom: [{ type: 'inside', start: zoomBounds[0], end: zoomBounds[1] }],
    series: [
      { name: 'Beta (63d)', type: 'line', yAxisIndex: 0, data: computed.rolling.beta, showSymbol: false, lineStyle: { color: t.accentPrimary, width: 1.5 } },
      { name: 'R² (63d)', type: 'line', yAxisIndex: 0, data: computed.rolling.rSquared, showSymbol: false, lineStyle: { color: t.series[3], width: 1.2, type: 'dashed' } },
      { name: 'Alpha (ann.)', type: 'line', yAxisIndex: 1, data: computed.rolling.alphaAnnualized, showSymbol: false, lineStyle: { color: t.pos, width: 1.25 } },
    ],
  };

  const heatmapData: [number, number, number][] = [];
  computed.corrMatrix.forEach((row, i) => {
    row.forEach((val, j) => {
      heatmapData.push([j, i, Number(val.toFixed(2))]);
    });
  });

  const corrOption: EChartsCoreOption = {
    animation: false,
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      position: 'top',
      formatter: buildTerminalTooltip(theme, (val) => {
        if (Array.isArray(val) && val.length >= 3) {
          const [x, y, v] = val as [number, number, number];
          return `${computed.symbols[y]} / ${computed.symbols[x]}  ${v.toFixed(2)}`;
        }
        return '—';
      }),
    },
    grid: { left: 72, right: 20, top: 14, bottom: 52 },
    xAxis: { type: 'category', data: computed.symbols, ...xDefaults, axisLabel: { ...xDefaults.axisLabel, rotate: 22 } },
    yAxis: { type: 'category', data: computed.symbols, ...xDefaults },
    visualMap: {
      min: -1,
      max: 1,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 2,
      itemWidth: 10,
      itemHeight: 130,
      textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      inRange: { color: getDivergingHeatmapPalette(theme) },
    },
    series: [
      {
        name: 'Correlation',
        type: 'heatmap',
        data: heatmapData,
        itemStyle: {
          borderColor: t.bgPanel,
          borderWidth: 1,
        },
        label: {
          show: true,
          color: t.textPrimary,
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 10,
        },
      },
    ],
  };

  const equations: EquationItem[] = [
    {
      label: 'Rolling Factor Beta & Alpha',
      latex: '\\beta_t = \\frac{\\mathrm{Cov}(r_{i}, r_m)}{\\mathrm{Var}(r_m)},\\quad \\alpha_t = 252(\\bar{r}_i - \\beta_t \\bar{r}_m)',
      value: `β=${fmtNum(computed.lastBeta, 2)} · α=${fmtPct(computed.lastAlpha, 1, true)}`,
    },
    {
      label: 'Spearman Rank Correlation',
      latex: '\\rho_s = \\mathrm{Corr}(\\mathrm{rank}(r_i),\\, \\mathrm{rank}(r_j))',
      value: corrMethod === 'spearman' ? 'Active' : 'Available',
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: `${primarySymbol} Window`, value: fmtPct(computed.primWinRet, 2, true), tone: computed.primWinRet >= 0 ? 'positive' : 'negative' },
          { label: `${computed.activeBench} Window`, value: fmtPct(computed.benchWinRet, 2, true), tone: computed.benchWinRet >= 0 ? 'positive' : 'negative' },
          { label: 'Active Spread', value: fmtPct(computed.primWinRet - computed.benchWinRet, 2, true), tone: computed.primWinRet >= computed.benchWinRet ? 'positive' : 'negative' },
          { label: 'Rolling Beta (63d)', value: fmtNum(computed.lastBeta, 2), tone: 'amber', sub: `vs ${computed.activeBench}` },
          { label: 'Ann. Alpha (63d)', value: fmtPct(computed.lastAlpha, 2, true), tone: (computed.lastAlpha ?? 0) >= 0 ? 'positive' : 'negative' },
          { label: 'R-Squared (63d)', value: fmtNum(computed.lastR2, 3), tone: 'cyan' },
          { label: 'Basket Size', value: String(computed.symbols.length), sub: `${computed.winDates.length} bars` },
          { label: 'Correlation', value: corrMethod.toUpperCase(), sub: 'Live zoomed' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-elevated)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">Benchmark</span>
            <select
              value={benchmark}
              onChange={(e) => onBenchmarkChange(e.target.value)}
              aria-label="Select benchmark ticker"
              className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
            >
              {['^GSPC', 'SPY', 'QQQ', '^NSEI'].map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <span className="h-3 w-px bg-[var(--border-subtle)] mx-1" aria-hidden="true" />
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">Basket</span>
            {peers.map((sym) => (
              <div
                key={sym}
                className="inline-flex items-center h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] overflow-hidden"
              >
                <span className="num px-1.5 text-[var(--text-primary)]">{sym}</span>
                <button
                  type="button"
                  onClick={() => sendPeerToPairs(sym)}
                  title={`Analyze ${primarySymbol} / ${sym} in PAIRS`}
                  data-testid={`xasset-to-pairs-${sym}`}
                  className="h-full px-1 border-l border-[var(--border-subtle)] text-[9px] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] cursor-pointer transition-colors"
                >
                  → PAIRS
                </button>
                <button
                  type="button"
                  onClick={() => onPeersChange(peers.filter((x) => x !== sym))}
                  title={`Remove ${sym}`}
                  aria-label={`Remove ${sym}`}
                  className="h-full px-1 border-l border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--neg)] cursor-pointer transition-colors"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddPeer} className="flex items-center gap-1">
            <input
              type="text"
              value={peerInput}
              onChange={(e) => setPeerInput(e.target.value)}
              placeholder="Add peer (e.g. MSFT)"
              aria-label="Add peer or macro symbol"
              className="num h-[22px] w-36 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="submit"
              className="h-[22px] rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-semibold text-[var(--accent-primary)] cursor-pointer transition-colors hover:bg-[var(--accent-primary)] hover:text-[#08090B]"
            >
              Add
            </button>
          </form>
        </div>

        <Panel title="Peer & Macro Performance (Rebased = 100)" subtitle="Normalized to start of active window" noPad>
          <SyncedChart option={rebasedOption} height={245} onDataZoom={(s, e) => setZoomBounds([s, e])} testId="xasset-rebased-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title={`Relative Strength Ratio (${primarySymbol} / ${computed.activeBench})`}
            subtitle="Outperformance slope"
            className="xl:col-span-6"
            noPad
          >
            <SyncedChart option={ratioOption} height={215} testId="xasset-ratio-chart" />
          </Panel>
          <Panel
            title={`Rolling Factor Exposure vs ${computed.activeBench}`}
            subtitle="63-day Beta, annualized Alpha & R²"
            className="xl:col-span-6"
            noPad
          >
            <SyncedChart option={betaOption} height={215} testId="xasset-beta-chart" />
          </Panel>
        </div>

        <Panel
          title="Dynamic Return Correlation Matrix"
          subtitle={`Window: ${computed.winDates[0] ?? '—'} → ${computed.winDates.at(-1) ?? '—'} · Regime: ${regimeFilter === 'ALL' ? 'ALL' : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS'} (N=${computed.corrSampleCount})`}
          noPad
          actions={
            <>
              <ToggleChip active={corrMethod === 'pearson'} onClick={() => setCorrMethod('pearson')}>Pearson</ToggleChip>
              <ToggleChip active={corrMethod === 'spearman'} onClick={() => setCorrMethod('spearman')}>Spearman</ToggleChip>
            </>
          }
        >
          <SyncedChart option={corrOption} height={315} testId="xasset-corr-chart" />
          <EquationDrawer equations={equations} />
        </Panel>
      </div>
    </div>
  );
};
