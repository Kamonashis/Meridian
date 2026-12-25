import React, { useDeferredValue, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { AlertTriangle } from 'lucide-react';
import type { PortfolioPosition, StressApiResponse, ThemeMode } from '../../lib/quant/types';
import {
  computeCorrelationRiskAnalysis,
  evaluatePortfolioShock,
  type StressShockParams,
} from '../../lib/quant/stress';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getDivergingHeatmapPalette,
  getRightYAxisDefaults,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface ShockLabProps {
  positions: PortfolioPosition[];
  stressData: StressApiResponse | null;
  theme: ThemeMode;
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

const SURFACE_MODES: { value: 'spot_iv' | 'spot_lambda'; label: string }[] = [
  { value: 'spot_iv', label: 'Spot×IV' },
  { value: 'spot_lambda', label: 'Spot×λ' },
];

export const ShockLab: React.FC<ShockLabProps> = ({ positions, stressData, theme }) => {
  const [shocks, setShocks] = useState<StressShockParams>({
    globalSpotShockPct: -10,
    parallelIvShiftVolPts: 8,
    skewTiltVolPts: 3,
    rateShiftBps: 0,
    horizonDays: 5,
    spotVolCoupling: true,
    spotVolKappa: 0.8,
  });
  const [lambda, setLambda] = useState(0.35);
  const [useStressSwap, setUseStressSwap] = useState(false);
  const [surfaceMode, setSurfaceMode] = useState<'spot_iv' | 'spot_lambda'>('spot_iv');
  const [overridePair, setOverridePair] = useState<string>('');
  const [overrideRho, setOverrideRho] = useState<number>(0.9);
  const [customOverrides, setCustomOverrides] = useState<Record<string, number>>({});
  const [sortCol, setSortCol] = useState<'stressedCES' | 'baseCES' | 'deltaSharePct'>('stressedCES');

  const t = TERMINAL_TOKENS[theme];
  const xBase = getTerminalXAxisDefaults(theme);
  const yLeft = getRightYAxisDefaults(theme, 'left');

  const spots = stressData?.spots ?? {};
  const rf = stressData?.riskFreeRate ?? 0.043;
  const lookbackReturns = stressData?.lookbackReturns ?? {};
  const uniqueSymbols = useMemo(() => Array.from(new Set(positions.map((pos) => pos.symbol))), [positions]);

  const deferredShocks = useDeferredValue(shocks);
  const deferredLambda = useDeferredValue(lambda);

  const reval = useMemo(
    () => evaluatePortfolioShock(positions, spots, rf, deferredShocks),
    [positions, spots, rf, deferredShocks],
  );

  const corrRisk = useMemo(
    () =>
      computeCorrelationRiskAnalysis(positions, spots, rf, lookbackReturns, null, {
        lambda: deferredLambda,
        useStressRegimeSwap: useStressSwap,
        customOverrides,
      }),
    [positions, spots, rf, lookbackReturns, deferredLambda, useStressSwap, customOverrides],
  );

  const pairOptions = useMemo(() => {
    const out: string[] = [];
    for (let i = 0; i < uniqueSymbols.length; i++) {
      for (let j = i + 1; j < uniqueSymbols.length; j++) {
        out.push(`${uniqueSymbols[i]}|${uniqueSymbols[j]}`);
      }
    }
    return out;
  }, [uniqueSymbols]);

  const buildCorrOption = (matrix: number[][], titleLabel: string): EChartsCoreOption => {
    const data: [number, number, number][] = [];
    for (let i = 0; i < corrRisk.symbols.length; i++) {
      for (let j = 0; j < corrRisk.symbols.length; j++) {
        data.push([j, corrRisk.symbols.length - 1 - i, Number((matrix[i]?.[j] ?? 0).toFixed(2))]);
      }
    }
    const yLabels = [...corrRisk.symbols].reverse();
    return {
      animation: false,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: (raw: { data: [number, number, number] }) => {
          const [x, y, v] = raw.data;
          return buildTerminalTooltip(
            theme,
            () => v.toFixed(2),
            () => `${titleLabel} · ${yLabels[y]} / ${corrRisk.symbols[x]}`,
          )({ seriesName: 'ρ', color: v >= 0 ? t.pos : t.neg, value: v });
        },
      },
      grid: { left: 52, right: 12, top: 12, bottom: 44 },
      xAxis: { type: 'category', data: corrRisk.symbols, ...xBase },
      yAxis: { type: 'category', data: yLabels, ...yLeft, splitLine: { show: false } },
      visualMap: {
        min: -1,
        max: 1,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 110,
        textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        inRange: {
          color: getDivergingHeatmapPalette(theme),
        },
      },
      series: [
        {
          type: 'heatmap',
          data,
          itemStyle: {
            borderColor: t.bgPanel,
            borderWidth: 1,
          },
          label: {
            show: corrRisk.symbols.length <= 7,
            fontSize: 9,
            fontFamily: TERMINAL_MONO_STACK,
            color: theme === 'dark' ? '#ECEFF4' : '#0F1218',
            formatter: (params: { data: [number, number, number] }) => params.data[2].toFixed(2),
          },
        },
      ],
    };
  };

  const baseCorrOption = useMemo(() => buildCorrOption(corrRisk.baseCorr, 'Baseline Corr'), [corrRisk, t, xBase, yLeft, theme]);
  const stressedCorrOption = useMemo(() => buildCorrOption(corrRisk.stressedCorr, 'Stressed Corr'), [corrRisk, t, xBase, yLeft, theme]);

  const surfaceOption = useMemo<EChartsCoreOption>(() => {
    const spotGrid = [-25, -15, -10, -5, 0, 5, 10, 20];
    if (surfaceMode === 'spot_iv') {
      const ivGrid = [-10, -5, 0, 5, 10, 20, 30];
      const data: [number, number, number][] = [];
      let maxAbs = 100;
      ivGrid.forEach((ivS, yi) => {
        spotGrid.forEach((spS, xi) => {
          const r = evaluatePortfolioShock(positions, spots, rf, {
            ...shocks,
            globalSpotShockPct: spS,
            parallelIvShiftVolPts: ivS,
          });
          const val = Math.round(r.fullPnL);
          if (Math.abs(val) > maxAbs) maxAbs = Math.abs(val);
          data.push([xi, yi, val]);
        });
      });
      return {
        animation: false,
        tooltip: {
          trigger: 'item',
          confine: true,
          backgroundColor: 'transparent',
          borderWidth: 0,
          padding: 0,
          extraCssText: 'box-shadow:none;',
          formatter: (raw: { data: [number, number, number] }) => {
            const [xi, yi, v] = raw.data;
            return buildTerminalTooltip(
              theme,
              () => fmtUsd(v),
              () => `Spot ${spotGrid[xi] >= 0 ? '+' : ''}${spotGrid[xi]}% · IV ${ivGrid[yi] >= 0 ? '+' : ''}${ivGrid[yi]}v`,
            )({ seriesName: 'Full P&L', color: v >= 0 ? t.pos : t.neg, value: v });
          },
        },
        grid: { left: 46, right: 12, top: 12, bottom: 44 },
        xAxis: { type: 'category', data: spotGrid.map((s) => `${s >= 0 ? '+' : ''}${s}%`), ...xBase },
        yAxis: { type: 'category', data: ivGrid.map((v) => `${v >= 0 ? '+' : ''}${v}v`), ...yLeft, splitLine: { show: false } },
        visualMap: {
          min: -maxAbs,
          max: maxAbs,
          orient: 'horizontal',
          left: 'center',
          bottom: 2,
          itemWidth: 10,
          itemHeight: 120,
          textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
          inRange: { color: getDivergingHeatmapPalette(theme) },
        },
        series: [
          {
            type: 'heatmap',
            data,
            itemStyle: { borderColor: t.bgPanel, borderWidth: 1 },
            label: {
              show: true,
              fontSize: 8.5,
              fontFamily: TERMINAL_MONO_STACK,
              color: theme === 'dark' ? '#ECEFF4' : '#0F1218',
              formatter: (params: { data: [number, number, number] }) => {
                const v = params.data[2];
                return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);
              },
            },
          },
        ],
      };
    }

    const lamGrid = [0, 0.2, 0.4, 0.6, 0.8, 1.0];
    const data: [number, number, number][] = [];
    let maxVal = 100;
    lamGrid.forEach((lv, yi) => {
      const cr = computeCorrelationRiskAnalysis(positions, spots, rf, lookbackReturns, null, {
        lambda: lv,
        useStressRegimeSwap: useStressSwap,
        customOverrides,
      });
      spotGrid.forEach((spS, xi) => {
        const r = evaluatePortfolioShock(positions, spots, rf, { ...shocks, globalSpotShockPct: spS });
        const combined = Math.round(r.fullPnL - cr.stressedEs99);
        if (Math.abs(combined) > maxVal) maxVal = Math.abs(combined);
        data.push([xi, yi, combined]);
      });
    });
    return {
      animation: false,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: (raw: { data: [number, number, number] }) => {
          const [xi, yi, v] = raw.data;
          return buildTerminalTooltip(
            theme,
            () => fmtUsd(v),
            () => `Spot ${spotGrid[xi] >= 0 ? '+' : ''}${spotGrid[xi]}% · λ=${lamGrid[yi].toFixed(1)}`,
          )({ seriesName: 'Shock−ES99', color: v >= 0 ? t.pos : t.neg, value: v });
        },
      },
      grid: { left: 46, right: 12, top: 12, bottom: 44 },
      xAxis: { type: 'category', data: spotGrid.map((s) => `${s >= 0 ? '+' : ''}${s}%`), ...xBase },
      yAxis: { type: 'category', data: lamGrid.map((l) => `λ=${l.toFixed(1)}`), ...yLeft, splitLine: { show: false } },
      visualMap: {
        min: -maxVal,
        max: maxVal,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 120,
        textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        inRange: { color: getDivergingHeatmapPalette(theme) },
      },
      series: [
        {
          type: 'heatmap',
          data,
          itemStyle: { borderColor: t.bgPanel, borderWidth: 1 },
          label: {
            show: true,
            fontSize: 8.5,
            fontFamily: TERMINAL_MONO_STACK,
            color: theme === 'dark' ? '#ECEFF4' : '#0F1218',
            formatter: (params: { data: [number, number, number] }) => {
              const v = params.data[2];
              return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);
            },
          },
        },
      ],
    };
  }, [surfaceMode, positions, spots, rf, shocks, lookbackReturns, useStressSwap, customOverrides, t, xBase, yLeft, theme]);

  const sortedEuler = useMemo(() => {
    const arr = [...corrRisk.eulerRows];
    arr.sort((a, b) => Math.abs(b[sortCol]) - Math.abs(a[sortCol]));
    return arr;
  }, [corrRisk.eulerRows, sortCol]);

  const eulerBarOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: {
      type: 'scroll',
      top: 2,
      left: 10,
      right: 10,
      itemWidth: 10,
      itemHeight: 6,
      textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: 'transparent',
      borderWidth: 0,
      padding: 0,
      extraCssText: 'box-shadow:none;',
      axisPointer: { type: 'shadow' },
      formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtUsd(v) : '—')),
    },
    grid: { left: 118, right: 16, top: 30, bottom: 26 },
    xAxis: {
      type: 'value',
      name: '$ ES99',
      nameTextStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
      ...xBase,
      splitLine: { show: true, lineStyle: { color: t.splitLine, width: 1, type: 'dashed' } },
    },
    yAxis: {
      type: 'category',
      data: sortedEuler.map((r) => r.label),
      ...yLeft,
      splitLine: { show: false },
      axisLabel: { ...yLeft.axisLabel, width: 108, overflow: 'truncate' },
    },
    series: [
      {
        name: 'Baseline CES99',
        type: 'bar',
        data: sortedEuler.map((r) => Math.round(r.baseCES)),
        itemStyle: { color: t.series[3] },
      },
      {
        name: 'Stressed CES99',
        type: 'bar',
        data: sortedEuler.map((r) => Math.round(r.stressedCES)),
        itemStyle: { color: t.neg },
      },
    ],
  }), [sortedEuler, t, xBase, yLeft, theme]);

  if (positions.length === 0) {
    return (
      <div className="bg-[var(--bg-panel)] px-4 py-8 text-center font-mono text-xs text-[var(--text-muted)]">
        Add at least one position in the Portfolio Book above to run parametric shocks and correlation breakdown stress tests.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-px bg-[var(--bg-seam)]">
      {/* Shock Control Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[var(--bg-seam)] font-mono text-[10px]">
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Spot Shock</span>
            <span className="tabular-nums font-medium text-[var(--accent-primary)]">{shocks.globalSpotShockPct >= 0 ? '+' : ''}{shocks.globalSpotShockPct}%</span>
          </div>
          <input type="range" min={-40} max={40} step={1} value={shocks.globalSpotShockPct} onChange={(e) => setShocks((s) => ({ ...s, globalSpotShockPct: Number(e.target.value) }))} className="w-full cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Parallel IV Shift</span>
            <span className="tabular-nums font-medium text-[var(--series-4)]">{shocks.parallelIvShiftVolPts >= 0 ? '+' : ''}{shocks.parallelIvShiftVolPts}v</span>
          </div>
          <input type="range" min={-15} max={40} step={1} value={shocks.parallelIvShiftVolPts} onChange={(e) => setShocks((s) => ({ ...s, parallelIvShiftVolPts: Number(e.target.value) }))} className="w-full cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Skew Tilt (Put−Call)</span>
            <span className="tabular-nums font-medium text-[var(--neg)]">{shocks.skewTiltVolPts >= 0 ? '+' : ''}{shocks.skewTiltVolPts}v</span>
          </div>
          <input type="range" min={-15} max={15} step={1} value={shocks.skewTiltVolPts} onChange={(e) => setShocks((s) => ({ ...s, skewTiltVolPts: Number(e.target.value) }))} className="w-full cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Rate Shift (bps)</span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">{shocks.rateShiftBps >= 0 ? '+' : ''}{shocks.rateShiftBps} bps</span>
          </div>
          <input type="range" min={-200} max={200} step={10} value={shocks.rateShiftBps} onChange={(e) => setShocks((s) => ({ ...s, rateShiftBps: Number(e.target.value) }))} className="w-full cursor-pointer" />
        </label>

        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Horizon Days</span>
            <span className="tabular-nums font-medium text-[var(--pos)]">T+{shocks.horizonDays}d</span>
          </div>
          <input type="range" min={0} max={90} step={1} value={shocks.horizonDays} onChange={(e) => setShocks((s) => ({ ...s, horizonDays: Number(e.target.value) }))} className="w-full cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex justify-between">
            <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Corr Convergence (λ)</span>
            <span className="tabular-nums font-medium text-[var(--neg)]">{lambda.toFixed(2)}</span>
          </div>
          <input type="range" min={0} max={1} step={0.05} value={lambda} onChange={(e) => setLambda(Number(e.target.value))} className="w-full cursor-pointer" />
        </label>
        <div className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex items-center justify-between gap-1">
            <ToggleChip active={shocks.spotVolCoupling} onClick={() => setShocks((s) => ({ ...s, spotVolCoupling: !s.spotVolCoupling }))} colorDot={t.accentPrimary}>
              Spot-Vol κ={shocks.spotVolKappa.toFixed(1)}
            </ToggleChip>
            <ToggleChip active={useStressSwap} onClick={() => setUseStressSwap((v) => !v)} colorDot={t.neg}>
              Stress Cov
            </ToggleChip>
          </div>
          <input type="range" min={0} max={2.0} step={0.1} value={shocks.spotVolKappa} disabled={!shocks.spotVolCoupling} onChange={(e) => setShocks((s) => ({ ...s, spotVolKappa: Number(e.target.value) }))} className="w-full cursor-pointer disabled:opacity-40" />
        </div>
        <div className="flex flex-col gap-1.5 bg-[var(--bg-panel)] px-3 py-2">
          <span className="uppercase tracking-[0.05em] text-[var(--text-muted)]">Custom Pair Override</span>
          <div className="flex items-center gap-1">
            <select
              value={overridePair}
              onChange={(e) => setOverridePair(e.target.value)}
              aria-label="Pairwise override symbols"
              className="h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] min-w-0 flex-1 focus:outline-none focus:border-[var(--accent-primary)]"
            >
              <option value="">Select pair...</option>
              {pairOptions.map((po) => (
                <option key={po} value={po}>{po.replace('|', ' / ')}</option>
              ))}
            </select>
            <input
              type="number"
              min={-0.99}
              max={0.99}
              step={0.05}
              value={overrideRho}
              onChange={(e) => setOverrideRho(Math.max(-0.99, Math.min(0.99, Number(e.target.value) || 0)))}
              aria-label="Custom correlation value"
              className="h-[22px] w-12 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="button"
              onClick={() => {
                if (!overridePair) return;
                setCustomOverrides((prev) => ({ ...prev, [overridePair]: overrideRho }));
              }}
              className="h-[22px] rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2 text-[10px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
            >
              Set
            </button>
          </div>
          {Object.keys(customOverrides).length > 0 && (
            <button
              type="button"
              onClick={() => setCustomOverrides({})}
              className="text-left text-[9px] text-[var(--neg)] hover:underline cursor-pointer"
            >
              Clear {Object.keys(customOverrides).length} override(s)
            </button>
          )}
        </div>
      </div>

      {corrRisk.wasRepaired && (
        <div className="flex items-center gap-2 bg-[var(--accent-primary-soft)] px-3 py-1.5 text-[11px] font-mono text-[var(--accent-primary)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            Correlation matrix was non-PSD (min λ = {corrRisk.minEigenBefore.toFixed(4)}). Repaired via Jacobi spectral floor (ε = 1e-8) and diagonal renormalization.
          </span>
        </div>
      )}

      {/* Full Reval vs Taylor Nonlinearity KPI Strip */}
      <KpiStrip
        items={[
          { label: 'Full Reval P&L', value: fmtUsd(reval.fullPnL), tone: reval.fullPnL >= 0 ? 'positive' : 'negative', sub: fmtPct(reval.fullPnLPct, 2, true) },
          { label: '2nd-Order Taylor', value: fmtUsd(reval.taylorPnL), tone: reval.taylorPnL >= 0 ? 'positive' : 'negative' },
          { label: 'Convexity Residual', value: fmtUsd(reval.convexityResidual), tone: Math.abs(reval.convexityResidual) > 250 ? 'amber' : 'default', sub: 'Full − Taylor' },
          { label: 'Base VaR99 / ES99', value: `${fmtUsd(-corrRisk.baseVar99)} / ${fmtUsd(-corrRisk.baseEs99)}`, tone: 'cyan' },
          { label: 'Stressed VaR99 / ES99', value: `${fmtUsd(-corrRisk.stressedVar99)} / ${fmtUsd(-corrRisk.stressedEs99)}`, tone: 'negative' },
          { label: 'Div Ratio (Base → Stress)', value: `${fmtPct(corrRisk.baseDivRatio, 1)} → ${fmtPct(corrRisk.stressedDivRatio, 1)}`, tone: corrRisk.stressedDivRatio < corrRisk.baseDivRatio ? 'amber' : 'default' },
        ]}
      />

      {/* Side-by-Side Correlation Heatmaps + 2D Stress Surface (3 / 3 / 6 widescreen split) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
        <Panel className="xl:col-span-3" title="Baseline Correlation Matrix" subtitle={`${stressData?.lookbackDates.length ?? 0}d aligned sample`}>
          <SyncedChart option={baseCorrOption} height={270} testId="stress-base-corr" />
        </Panel>
        <Panel className="xl:col-span-3" title="Stressed Correlation Matrix" subtitle={useStressSwap ? `Stress regime + λ=${lambda.toFixed(2)}` : `Shrinkage λ=${lambda.toFixed(2)}`}>
          <SyncedChart option={stressedCorrOption} height={270} testId="stress-stressed-corr" />
        </Panel>
        <Panel
          className="xl:col-span-6"
          title="2D Stress Surface Heatmap"
          subtitle={surfaceMode === 'spot_iv' ? 'Full Reval P&L ($)' : 'Shock P&L − Stressed ES99 ($)'}
          actions={
            <SegmentedControl
              size="xs"
              options={SURFACE_MODES}
              value={surfaceMode}
              onChange={setSurfaceMode}
              ariaLabel="Stress surface mode"
            />
          }
        >
          <SyncedChart option={surfaceOption} height={270} testId="stress-surface-heatmap" />
        </Panel>
      </div>

      {/* Euler Component ES Chart & Sortable Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
        <Panel className="xl:col-span-6" title="Euler Component ES99 Attribution" subtitle="Baseline vs. stressed marginal tail contribution ($)">
          <SyncedChart option={eulerBarOption} height={240} testId="stress-euler-bar" />
        </Panel>
        <Panel
          className="xl:col-span-6"
          title="Position Revaluation & Risk Contribution"
          subtitle="Click column headers to sort by tail risk contribution"
        >
          <div className="overflow-x-auto max-h-[256px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg-elevated)] z-10">
                <tr className="h-7 border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  <th className="px-2.5 font-medium">Position</th>
                  <th className="px-2.5 font-medium text-right">Full P&L</th>
                  <th className="px-2.5 font-medium text-right">Resid.</th>
                  <th className="px-2.5 font-medium text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => setSortCol('baseCES')}>
                    Base CES {sortCol === 'baseCES' ? '▼' : ''}
                  </th>
                  <th className="px-2.5 font-medium text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => setSortCol('stressedCES')}>
                    Stress CES {sortCol === 'stressedCES' ? '▼' : ''}
                  </th>
                  <th className="px-2.5 font-medium text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => setSortCol('deltaSharePct')}>
                    Δ Share {sortCol === 'deltaSharePct' ? '▼' : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedEuler.map((er) => {
                  const rv = reval.positions.find((x) => x.id === er.id);
                  return (
                    <tr key={er.id} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40">
                      <td className="px-2.5 font-semibold text-[var(--text-primary)] whitespace-nowrap">{er.label}</td>
                      <td className={`px-2.5 text-right ${(rv?.fullPnL ?? 0) >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                        {rv ? fmtUsd(rv.fullPnL) : '—'}
                      </td>
                      <td className="px-2.5 text-right text-[var(--accent-primary)]">
                        {rv ? fmtUsd(rv.convexityResidual) : '—'}
                      </td>
                      <td className="px-2.5 text-right text-[var(--text-secondary)]">
                        {fmtUsd(er.baseCES)} <span className="text-[9px] text-[var(--text-muted)]">({fmtNum(er.baseCESSharePct, 0)}%)</span>
                      </td>
                      <td className="px-2.5 text-right text-[var(--text-primary)]">
                        {fmtUsd(er.stressedCES)} <span className="text-[9px] text-[var(--text-muted)]">({fmtNum(er.stressedCESSharePct, 0)}%)</span>
                      </td>
                      <td className={`px-2.5 text-right ${er.deltaSharePct > 0 ? 'text-[var(--neg)]' : 'text-[var(--pos)]'}`}>
                        {er.deltaSharePct >= 0 ? '+' : ''}{fmtNum(er.deltaSharePct, 1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
};
