import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, MultiResponse, ThemeMode } from '../../lib/quant/types';
import { computeCorrelationMatrix, computeRollingBetaAlpha } from '../../lib/quant/stats';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';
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

const PALETTE = ['#f59e0b', '#06b6d4', '#10b981', '#f43f5e', '#818cf8', '#eab308', '#ec4899'];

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

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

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
    return <div className="p-6 text-center font-mono text-xs t-text-muted">Loading cross-asset macro basket...</div>;
  }

  if (!computed) {
    return <div className="p-6 text-center font-mono text-xs t-text-muted">No aligned cross-asset series available.</div>;
  }

  const rebasedOption: EChartsCoreOption = {
    animation: false,
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis', valueFormatter: (v: unknown) => (typeof v === 'number' ? fmtNum(v, 2) : '—') },
    grid: { left: 52, right: 16, top: 32, bottom: 48 },
    xAxis: { type: 'category', data: computed.winDates, ...axis },
    yAxis: { type: 'value', scale: true, ...axis },
    dataZoom: [
      { type: 'inside', start: 0, end: 100 },
      { type: 'slider', height: 15, bottom: 4, borderColor: p.border },
    ],
    series: computed.symbols.map((sym, idx) => ({
      name: sym,
      type: 'line',
      data: computed.rebased[sym],
      showSymbol: false,
      lineStyle: { color: PALETTE[idx % PALETTE.length], width: sym === primarySymbol ? 2.0 : 1.25 },
    })),
  };

  const ratioOption: EChartsCoreOption = {
    animation: false,
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 52, right: 16, top: 18, bottom: 24 },
    xAxis: { type: 'category', data: computed.winDates, ...axis },
    yAxis: { type: 'value', scale: true, ...axis, splitNumber: 3 },
    series: [
      {
        name: `${primarySymbol} / ${computed.activeBench}`,
        type: 'line',
        data: computed.ratio,
        showSymbol: false,
        lineStyle: { color: p.cyan, width: 1.5 },
        areaStyle: { color: theme === 'dark' ? 'rgba(6,182,212,0.14)' : 'rgba(14,116,144,0.12)' },
      },
    ],
  };

  const betaOption: EChartsCoreOption = {
    animation: false,
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 48, right: 48, top: 38, bottom: 24 },
    xAxis: { type: 'category', data: computed.dates, ...axis },
    yAxis: [
      { type: 'value', name: 'β / R²', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis, splitNumber: 3 },
      {
        type: 'value',
        name: 'α ann.',
        nameTextStyle: { color: p.emerald, fontSize: 9 },
        ...axis,
        splitLine: { show: false },
        axisLabel: { ...axis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
    ],
    dataZoom: [{ type: 'inside', start: zoomBounds[0], end: zoomBounds[1] }],
    series: [
      { name: 'Beta (63d)', type: 'line', yAxisIndex: 0, data: computed.rolling.beta, showSymbol: false, lineStyle: { color: p.amber, width: 1.5 } },
      { name: 'R² (63d)', type: 'line', yAxisIndex: 0, data: computed.rolling.rSquared, showSymbol: false, lineStyle: { color: p.cyan, width: 1.2, type: 'dashed' } },
      { name: 'Alpha (ann.)', type: 'line', yAxisIndex: 1, data: computed.rolling.alphaAnnualized, showSymbol: false, lineStyle: { color: p.emerald, width: 1.25 } },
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
      ...tooltip,
      position: 'top',
      formatter: (params: { data: [number, number, number] }) => {
        const [x, y, v] = params.data;
        return `${computed.symbols[y]} vs ${computed.symbols[x]}: <b>${v.toFixed(2)}</b>`;
      },
    },
    grid: { left: 72, right: 20, top: 16, bottom: 52 },
    xAxis: { type: 'category', data: computed.symbols, ...axis, axisLabel: { ...axis.axisLabel, rotate: 25 } },
    yAxis: { type: 'category', data: computed.symbols, ...axis },
    visualMap: {
      min: -1,
      max: 1,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 2,
      itemWidth: 10,
      itemHeight: 110,
      textStyle: { color: p.axis, fontSize: 9 },
      inRange: {
        color: theme === 'dark'
          ? ['#be123c', '#1e293b', '#059669']
          : ['#dc2626', '#f1f5f9', '#047857'],
      },
    },
    series: [
      {
        name: 'Correlation',
        type: 'heatmap',
        data: heatmapData,
        label: {
          show: true,
          color: theme === 'dark' ? '#eef2f7' : '#0f172a',
          fontFamily: 'JetBrains Mono, monospace',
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

      <div className="p-2 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border t-border t-surface">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] t-text-muted">Benchmark:</span>
            <select
              value={benchmark}
              onChange={(e) => onBenchmarkChange(e.target.value)}
              aria-label="Select benchmark ticker"
              className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[11px] t-text"
            >
              {['^GSPC', 'SPY', 'QQQ', '^NSEI'].map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <span className="h-3 w-px bg-[var(--border-hairline)] mx-1" aria-hidden="true" />
            <span className="text-[10px] t-text-muted">Basket:</span>
            {peers.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onPeersChange(peers.filter((x) => x !== sym))}
                title={`Remove ${sym}`}
                className="num rounded-sm border t-border t-surface-alt px-1.5 py-0.5 text-[10px] t-text hover:border-[var(--accent-rose)] hover:text-[var(--accent-rose)] cursor-pointer"
              >
                {sym} ×
              </button>
            ))}
          </div>
          <form onSubmit={handleAddPeer} className="flex items-center gap-1">
            <input
              type="text"
              value={peerInput}
              onChange={(e) => setPeerInput(e.target.value)}
              placeholder="Add peer (e.g. MSFT)"
              aria-label="Add peer or macro symbol"
              className="num w-32 rounded-sm border t-border t-surface-alt px-2 py-0.5 text-[11px] t-text placeholder:t-text-muted focus:outline-none focus:ring-1 focus:ring-[var(--accent-amber)]"
            />
            <button
              type="submit"
              className="rounded-sm border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-amber)] cursor-pointer"
            >
              Add
            </button>
          </form>
        </div>

        <Panel title="Peer & Macro Performance (Rebased = 100)" subtitle="Normalized to start of active window">
          <SyncedChart option={rebasedOption} height={240} onDataZoom={(s, e) => setZoomBounds([s, e])} testId="xasset-rebased-chart" />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel title={`Relative Strength Ratio (${primarySymbol} / ${computed.activeBench})`} subtitle="Outperformance slope">
            <SyncedChart option={ratioOption} height={210} testId="xasset-ratio-chart" />
          </Panel>
          <Panel title={`Rolling Factor Exposure vs ${computed.activeBench}`} subtitle="63-day Beta, annualized Alpha & R²">
            <SyncedChart option={betaOption} height={210} testId="xasset-beta-chart" />
          </Panel>
        </div>

        <Panel
          title="Dynamic Return Correlation Matrix"
          subtitle={`Window: ${computed.winDates[0] ?? '—'} → ${computed.winDates.at(-1) ?? '—'} · Regime: ${regimeFilter === 'ALL' ? 'ALL' : regimeFilter === 0 ? 'LOW VOL' : regimeFilter === 1 ? 'NORMAL' : 'STRESS'} (N=${computed.corrSampleCount})`}
          actions={
            <>
              <ToggleChip active={corrMethod === 'pearson'} onClick={() => setCorrMethod('pearson')}>Pearson</ToggleChip>
              <ToggleChip active={corrMethod === 'spearman'} onClick={() => setCorrMethod('spearman')}>Spearman</ToggleChip>
            </>
          }
        >
          <SyncedChart option={corrOption} height={310} testId="xasset-corr-chart" />
          <EquationDrawer equations={equations} />
        </Panel>
      </div>
    </div>
  );
};
