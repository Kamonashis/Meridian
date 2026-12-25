import React, { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, MultiResponse, ThemeMode } from '../../lib/quant/types';
import { computeCorrelationMatrix, computeRollingBetaAlpha } from '../../lib/quant/stats';
import { MACRO_ASSET_SYMBOLS } from '../../lib/quant/macro-correlation';
import { formatRegimeLabel } from '../../lib/quant/regimes';
import { LineStyle, type Time } from 'lightweight-charts';
import { SyncedChart } from '../charts/SyncedChart';
import { LightweightChart, type LightweightSeriesDef } from '../charts/LightweightChart';
import { parseBarTime, toLinePoints } from '../charts/lightweightAdapter';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { MacroCorrelationWidget } from '../xasset/MacroCorrelationWidget';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getDivergingHeatmapPalette,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import type { LiveTick } from '../../lib/quant/types';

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
  const [peerInput, setPeerInput] = useState('');
  const [macroFallback, setMacroFallback] = useState<MultiResponse | null>(null);
  const [macroFallbackLoading, setMacroFallbackLoading] = useState(false);
  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const sendPeerToPairs = useQuantStore((s) => s.sendPeerToPairs);
  const setSymbol = useQuantStore((s) => s.setSymbol);
  const storeApi = useQuantStoreApi();
  const macroTicksKey = useQuantStore((s) => {
    const syms = [primarySymbol, ...MACRO_ASSET_SYMBOLS];
    let key = '';
    for (let i = 0; i < syms.length; i++) {
      const tk = s.liveTicks[syms[i]];
      if (tk) key += `${syms[i]}:${tk.price}:${tk.isoTime}|`;
    }
    return key;
  });
  const macroLiveTicks = useMemo<Record<string, LiveTick>>(() => {
    if (!macroTicksKey) return {};
    const all = storeApi.getState().liveTicks;
    const out: Record<string, LiveTick> = {};
    for (const sym of [primarySymbol, ...MACRO_ASSET_SYMBOLS]) {
      if (all[sym]) out[sym] = all[sym];
    }
    return out;
  }, [macroTicksKey, primarySymbol, storeApi]);

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const seriesColors = theme === 'dark' ? PALETTE_DARK : PALETTE_LIGHT;

  // Ensure 30d macro correlations and 63d rolling factor exposure have sufficient history even on short ranges (5D/1M/3M)
  const needsMacroFallback = useMemo(() => {
    if (!multi) return false;
    const hasAll = MACRO_ASSET_SYMBOLS.every((s) => s === primarySymbol || Boolean(multi.series[s]));
    const hasBench = benchmark === primarySymbol || Boolean(multi.series[benchmark]);
    return !hasAll || !hasBench || multi.alignedDates.length < 80;
  }, [multi, primarySymbol, benchmark]);

  useEffect(() => {
    if (!needsMacroFallback) return;
    const controller = new AbortController();
    setMacroFallbackLoading(true);
    const fallbackPeers = Array.from(new Set([...MACRO_ASSET_SYMBOLS, benchmark])).join(',');
    fetch(
      `/api/market/multi?primary=${encodeURIComponent(primarySymbol)}&peers=${encodeURIComponent(fallbackPeers)}&range=6mo`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? (res.json() as Promise<MultiResponse>) : null))
      .then((data) => {
        if (!controller.signal.aborted && data) setMacroFallback(data);
      })
      .catch(() => {
        // Ignore abort/network errors gracefully
      })
      .finally(() => {
        if (!controller.signal.aborted) setMacroFallbackLoading(false);
      });
    return () => controller.abort();
  }, [needsMacroFallback, primarySymbol, benchmark]);

  const macroMulti = useMemo(() => {
    if (!needsMacroFallback && multi) return multi;
    if (macroFallback && macroFallback.primary === primarySymbol) return macroFallback;
    return multi;
  }, [needsMacroFallback, multi, macroFallback, primarySymbol]);

  const computed = useMemo(() => {
    if (!multi || multi.alignedDates.length === 0) return null;
    const total = multi.alignedDates.length;
    const startIdx = 0;
    const winDates = multi.alignedDates;

    // Keep user-configured basket isolated from background macro proxy fetches
    const allowedBasket = new Set([primarySymbol, benchmark, ...peers]);
    const symbols = multi.symbols.filter((sym) => allowedBasket.has(sym));
    // Rebased series starting at 100 at window start
    const rebased: Record<string, (number | null)[]> = {};
    for (const sym of symbols) {
      const s = multi.series[sym];
      if (!s) continue;
      const base = s.closes.find((v): v is number => v !== null && v > 0) ?? 1;
      rebased[sym] = s.closes.map((v) => (v !== null ? (v / base) * 100 : null));
    }

    const activeBench = multi.series[benchmark] ? benchmark : (symbols[1] ?? symbols[0]);
    const primSeries = multi.series[primarySymbol];
    const benchSeries = multi.series[activeBench];
    const ratio = primSeries && benchSeries
      ? primSeries.closes.map((v, i) => {
          const bv = benchSeries.closes[i];
          return v !== null && bv !== null && bv > 0 ? v / bv : null;
        })
      : [];

    const rawRolling = primSeries && benchSeries
      ? computeRollingBetaAlpha(primSeries.logReturns, benchSeries.logReturns, 63, 252)
      : { beta: [], alphaAnnualized: [], rSquared: [] };
    const rawBetaCount = rawRolling.beta.filter((v): v is number => v !== null).length;

    let rolling = rawRolling;
    let rollingDates = multi.alignedDates;
    let rollingUsingFallback = false;

    if (
      rawBetaCount < 5 &&
      macroFallback &&
      macroFallback.primary === primarySymbol &&
      macroFallback.series[primarySymbol] &&
      macroFallback.series[activeBench]
    ) {
      const fbRolling = computeRollingBetaAlpha(
        macroFallback.series[primarySymbol].logReturns,
        macroFallback.series[activeBench].logReturns,
        63,
        252,
      );
      const fbBetaCount = fbRolling.beta.filter((v): v is number => v !== null).length;
      if (fbBetaCount > rawBetaCount) {
        rolling = fbRolling;
        rollingDates = macroFallback.alignedDates;
        rollingUsingFallback = true;
      }
    }

    // Filter correlation return observations by active global regimeFilter if set
    const regimeDateMap = new Map<string, number | null>();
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
      rollingDates,
      rollingUsingFallback,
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
  }, [multi, macroFallback, benchmark, peers, primarySymbol, corrMethod, regimeFilter, quantContext]);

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

  const lwWinTimes: Time[] = computed.winDates.map((d) => parseBarTime(d) ?? (d as Time));
  const lwRollingTimes: Time[] = computed.rollingDates.map((d) => parseBarTime(d) ?? (d as Time));

  const rebasedSeries: LightweightSeriesDef[] = computed.symbols.map((sym, idx) => ({
    id: sym,
    label: sym,
    kind: 'line' as const,
    data: toLinePoints(lwWinTimes, computed.rebased[sym]),
    color: seriesColors[idx % seriesColors.length],
    lineWidth: sym === primarySymbol ? 2 : 1,
    lastValueVisible: sym === primarySymbol,
    valueFormatter: (v) => fmtNum(v, 1),
  }));

  const ratioSeries: LightweightSeriesDef[] = [
    {
      id: 'ratio',
      label: `${primarySymbol}/${computed.activeBench}`,
      kind: 'area',
      data: toLinePoints(lwWinTimes, computed.ratio),
      lineColor: t.series[3],
      topColor: theme === 'dark' ? 'rgba(34,184,207,0.18)' : 'rgba(14,116,144,0.14)',
      bottomColor: 'rgba(34,184,207,0.0)',
      lineWidth: 2,
      priceFormat: { type: 'custom', formatter: (v: number) => v.toFixed(4), minMove: 0.0001 },
      valueFormatter: (v) => fmtNum(v, 4),
    },
  ];

  const preserveRollingGaps = !computed.rollingUsingFallback;

  const betaSeries: LightweightSeriesDef[] = [
    {
      id: 'beta',
      label: 'Beta(63d)',
      kind: 'line',
      priceScaleId: 'left',
      data: toLinePoints(lwRollingTimes, computed.rolling.beta, preserveRollingGaps),
      color: t.accentPrimary,
      lineWidth: 2,
      valueFormatter: (v) => fmtNum(v, 2),
    },
    {
      id: 'r2',
      label: 'R²(63d)',
      kind: 'line',
      priceScaleId: 'left',
      data: toLinePoints(lwRollingTimes, computed.rolling.rSquared, preserveRollingGaps),
      color: t.series[3],
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      valueFormatter: (v) => fmtNum(v, 3),
    },
    {
      id: 'alpha',
      label: 'Alpha(ann)',
      kind: 'line',
      priceScaleId: 'right',
      data: toLinePoints(lwRollingTimes, computed.rolling.alphaAnnualized, preserveRollingGaps),
      color: t.pos,
      lineWidth: 1,
      priceFormat: { type: 'custom', formatter: (v: number) => `${(v * 100).toFixed(0)}%`, minMove: 0.001 },
      valueFormatter: (v) => fmtPct(v, 2, true),
    },
  ];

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
              className="h-[22px] rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-semibold text-[var(--accent-primary)] cursor-pointer transition-colors hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)]"
            >
              Add
            </button>
          </form>
        </div>

        <MacroCorrelationWidget
          multi={macroMulti}
          primarySymbol={primarySymbol}
          liveTicks={macroLiveTicks}
          theme={theme}
          loading={macroFallbackLoading || multiLoading}
          onSelectSymbol={setSymbol}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Peer & Macro Performance (Rebased = 100)"
            subtitle="Normalized to start of active window"
            className="lg:col-span-8"
            noPad
          >
            <LightweightChart
              series={rebasedSeries}
              height={340}
              theme={theme}
              syncGroup="xasset-sync"
              dataKey={`${primarySymbol}|${computed.activeBench}|${computed.symbols.join(',')}|${computed.winDates.length}|${computed.winDates[0] ?? ''}|rebased`}
              testId="xasset-rebased-chart"
              exportTitle="Peer & Macro Performance"
            />
          </Panel>
          <Panel
            title="Dynamic Return Correlation Matrix"
            subtitle={`Regime: ${formatRegimeLabel(regimeFilter)} (N=${computed.corrSampleCount})`}
            className="lg:col-span-4"
            noPad
            actions={
              <>
                <ToggleChip active={corrMethod === 'pearson'} onClick={() => setCorrMethod('pearson')}>Pearson</ToggleChip>
                <ToggleChip active={corrMethod === 'spearman'} onClick={() => setCorrMethod('spearman')}>Spearman</ToggleChip>
              </>
            }
          >
            <SyncedChart option={corrOption} height={340} testId="xasset-corr-chart" />
          </Panel>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title={`Relative Strength Ratio (${primarySymbol} / ${computed.activeBench})`}
            subtitle="Outperformance slope"
            className="xl:col-span-6"
            noPad
          >
            <LightweightChart
              series={ratioSeries}
              height={260}
              theme={theme}
              syncGroup="xasset-sync"
              dataKey={`${primarySymbol}|${computed.activeBench}|${computed.winDates.length}|${computed.winDates[0] ?? ''}|ratio`}
              testId="xasset-ratio-chart"
              exportTitle="Relative Strength Ratio"
            />
          </Panel>
          <Panel
            title={`Rolling Factor Exposure vs ${computed.activeBench}`}
            subtitle={computed.rollingUsingFallback ? '63-day Beta, annualized Alpha & R² (6M lookback)' : '63-day Beta, annualized Alpha & R²'}
            className="xl:col-span-6"
            noPad
          >
            <LightweightChart
              series={betaSeries}
              height={260}
              theme={theme}
              syncGroup={computed.rollingUsingFallback ? false : 'xasset-sync'}
              dataKey={`${primarySymbol}|${computed.activeBench}|${computed.rollingDates.length}|${computed.rollingDates[0] ?? ''}|${computed.rollingUsingFallback ? 'fb' : 'raw'}|beta`}
              leftAxisLabel="β / R²"
              rightAxisLabel="α ann."
              emptyMessage={macroFallbackLoading ? 'Loading 6M lookback for 63-day rolling regression…' : 'Insufficient overlapping history for 63-day rolling regression.'}
              testId="xasset-beta-chart"
              exportTitle="Rolling Factor Exposure"
            />
          </Panel>
        </div>
        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
