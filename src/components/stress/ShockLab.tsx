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
import { baseAxisStyle, baseTooltipStyle, fmtNum, fmtPct, getChartPalette } from '../../lib/format';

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

  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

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

  // Pairwise choices for custom correlation override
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
        ...tooltip,
        formatter: (params: { data: [number, number, number] }) => {
          const [x, y, v] = params.data;
          return `${titleLabel}<br/>${yLabels[y]} vs ${corrRisk.symbols[x]}: <b>${v.toFixed(2)}</b>`;
        },
      },
      grid: { left: 56, right: 16, top: 14, bottom: 44 },
      xAxis: { type: 'category', data: corrRisk.symbols, ...axis },
      yAxis: { type: 'category', data: yLabels, ...axis },
      visualMap: {
        min: -1,
        max: 1,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 110,
        textStyle: { color: p.axis, fontSize: 9 },
        inRange: {
          color: theme === 'dark'
            ? ['#be123c', '#1e293b', '#06b6d4']
            : ['#dc2626', '#f1f5f9', '#0e7490'],
        },
      },
      series: [
        {
          type: 'heatmap',
          data,
          label: {
            show: corrRisk.symbols.length <= 7,
            fontSize: 9,
            fontFamily: 'JetBrains Mono, monospace',
            color: theme === 'dark' ? '#eef2f7' : '#0f172a',
            formatter: (params: { data: [number, number, number] }) => params.data[2].toFixed(2),
          },
        },
      ],
    };
  };

  const baseCorrOption = useMemo(() => buildCorrOption(corrRisk.baseCorr, 'Baseline Corr'), [corrRisk, p, axis, tooltip, theme]);
  const stressedCorrOption = useMemo(() => buildCorrOption(corrRisk.stressedCorr, 'Stressed Corr'), [corrRisk, p, axis, tooltip, theme]);

  // 2D Stress Surface Heatmap (Spot x IV or Spot x Lambda ES99)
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
          ...tooltip,
          formatter: (params: { data: [number, number, number] }) => {
            const [xi, yi, v] = params.data;
            return `Spot ${spotGrid[xi] >= 0 ? '+' : ''}${spotGrid[xi]}% · IV ${ivGrid[yi] >= 0 ? '+' : ''}${ivGrid[yi]}v<br/>Full P&L: <b>${fmtUsd(v)}</b>`;
          },
        },
        grid: { left: 48, right: 14, top: 14, bottom: 48 },
        xAxis: { type: 'category', data: spotGrid.map((s) => `${s >= 0 ? '+' : ''}${s}%`), ...axis },
        yAxis: { type: 'category', data: ivGrid.map((v) => `${v >= 0 ? '+' : ''}${v}v`), ...axis },
        visualMap: {
          min: -maxAbs,
          max: maxAbs,
          orient: 'horizontal',
          left: 'center',
          bottom: 2,
          itemWidth: 10,
          itemHeight: 130,
          textStyle: { color: p.axis, fontSize: 9 },
          inRange: { color: theme === 'dark' ? ['#be123c', '#1e293b', '#059669'] : ['#dc2626', '#f1f5f9', '#047857'] },
        },
        series: [
          {
            type: 'heatmap',
            data,
            label: {
              show: true,
              fontSize: 8.5,
              fontFamily: 'JetBrains Mono, monospace',
              color: theme === 'dark' ? '#eef2f7' : '#0f172a',
              formatter: (params: { data: [number, number, number] }) => {
                const v = params.data[2];
                return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);
              },
            },
          },
        ],
      };
    } else {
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
          // Combine directional shock loss + 1d ES99 tail loss
          const combined = Math.round(r.fullPnL - cr.stressedEs99);
          if (Math.abs(combined) > maxVal) maxVal = Math.abs(combined);
          data.push([xi, yi, combined]);
        });
      });
      return {
        animation: false,
        tooltip: {
          ...tooltip,
          formatter: (params: { data: [number, number, number] }) => {
            const [xi, yi, v] = params.data;
            return `Spot ${spotGrid[xi] >= 0 ? '+' : ''}${spotGrid[xi]}% · λ=${lamGrid[yi].toFixed(1)}<br/>Shock−ES99: <b>${fmtUsd(v)}</b>`;
          },
        },
        grid: { left: 48, right: 14, top: 14, bottom: 48 },
        xAxis: { type: 'category', data: spotGrid.map((s) => `${s >= 0 ? '+' : ''}${s}%`), ...axis },
        yAxis: { type: 'category', data: lamGrid.map((l) => `λ=${l.toFixed(1)}`), ...axis },
        visualMap: {
          min: -maxVal,
          max: maxVal,
          orient: 'horizontal',
          left: 'center',
          bottom: 2,
          itemWidth: 10,
          itemHeight: 130,
          textStyle: { color: p.axis, fontSize: 9 },
          inRange: { color: theme === 'dark' ? ['#be123c', '#1e293b', '#059669'] : ['#dc2626', '#f1f5f9', '#047857'] },
        },
        series: [
          {
            type: 'heatmap',
            data,
            label: {
              show: true,
              fontSize: 8.5,
              fontFamily: 'JetBrains Mono, monospace',
              color: theme === 'dark' ? '#eef2f7' : '#0f172a',
              formatter: (params: { data: [number, number, number] }) => {
                const v = params.data[2];
                return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);
              },
            },
          },
        ],
      };
    }
  }, [surfaceMode, positions, spots, rf, shocks, lookbackReturns, useStressSwap, customOverrides, p, axis, tooltip, theme]);

  const sortedEuler = useMemo(() => {
    const arr = [...corrRisk.eulerRows];
    arr.sort((a, b) => Math.abs(b[sortCol]) - Math.abs(a[sortCol]));
    return arr;
  }, [corrRisk.eulerRows, sortCol]);

  const eulerBarOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { type: 'scroll', top: 0, left: 8, right: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { left: 120, right: 20, top: 32, bottom: 26 },
    xAxis: { type: 'value', name: '$ ES99', nameTextStyle: { color: p.axis, fontSize: 9 }, ...axis },
    yAxis: {
      type: 'category',
      data: sortedEuler.map((r) => r.label),
      ...axis,
      axisLabel: { ...axis.axisLabel, width: 112, overflow: 'truncate' },
    },
    series: [
      {
        name: 'Baseline CES99',
        type: 'bar',
        data: sortedEuler.map((r) => Math.round(r.baseCES)),
        itemStyle: { color: p.cyan },
      },
      {
        name: 'Stressed CES99',
        type: 'bar',
        data: sortedEuler.map((r) => Math.round(r.stressedCES)),
        itemStyle: { color: p.rose },
      },
    ],
  }), [sortedEuler, p, axis, tooltip]);

  if (positions.length === 0) {
    return (
      <div className="p-6 text-center font-mono text-xs t-text-muted border t-border t-surface m-2">
        Add at least one position in the Portfolio Book above to run parametric shocks and correlation breakdown stress tests.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Shock Control Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 border t-border t-surface px-3 py-2.5 font-mono text-[10px]">
        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Spot Shock</span>
            <span className="num text-[var(--accent-amber)]">{shocks.globalSpotShockPct >= 0 ? '+' : ''}{shocks.globalSpotShockPct}%</span>
          </div>
          <input type="range" min={-40} max={40} step={1} value={shocks.globalSpotShockPct} onChange={(e) => setShocks((s) => ({ ...s, globalSpotShockPct: Number(e.target.value) }))} className="accent-[var(--accent-amber)] cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Parallel IV Shift</span>
            <span className="num text-[var(--accent-cyan)]">{shocks.parallelIvShiftVolPts >= 0 ? '+' : ''}{shocks.parallelIvShiftVolPts}v</span>
          </div>
          <input type="range" min={-15} max={40} step={1} value={shocks.parallelIvShiftVolPts} onChange={(e) => setShocks((s) => ({ ...s, parallelIvShiftVolPts: Number(e.target.value) }))} className="accent-[var(--accent-cyan)] cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Skew Tilt (Put−Call)</span>
            <span className="num text-[var(--accent-rose)]">{shocks.skewTiltVolPts >= 0 ? '+' : ''}{shocks.skewTiltVolPts}v</span>
          </div>
          <input type="range" min={-15} max={15} step={1} value={shocks.skewTiltVolPts} onChange={(e) => setShocks((s) => ({ ...s, skewTiltVolPts: Number(e.target.value) }))} className="accent-[var(--accent-rose)] cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Rate Shift (bps)</span>
            <span className="num t-text">{shocks.rateShiftBps >= 0 ? '+' : ''}{shocks.rateShiftBps} bps</span>
          </div>
          <input type="range" min={-200} max={200} step={10} value={shocks.rateShiftBps} onChange={(e) => setShocks((s) => ({ ...s, rateShiftBps: Number(e.target.value) }))} className="accent-[var(--accent-emerald)] cursor-pointer" />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Horizon Days</span>
            <span className="num text-[var(--accent-emerald)]">T+{shocks.horizonDays}d</span>
          </div>
          <input type="range" min={0} max={90} step={1} value={shocks.horizonDays} onChange={(e) => setShocks((s) => ({ ...s, horizonDays: Number(e.target.value) }))} className="accent-[var(--accent-emerald)] cursor-pointer" />
        </label>
        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="t-text-muted">Corr Convergence (λ)</span>
            <span className="num text-[var(--accent-rose)]">{lambda.toFixed(2)}</span>
          </div>
          <input type="range" min={0} max={1} step={0.05} value={lambda} onChange={(e) => setLambda(Number(e.target.value))} className="accent-[var(--accent-rose)] cursor-pointer" />
        </label>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <ToggleChip active={shocks.spotVolCoupling} onClick={() => setShocks((s) => ({ ...s, spotVolCoupling: !s.spotVolCoupling }))} colorDot={p.amber}>
              Spot-Vol κ={shocks.spotVolKappa.toFixed(1)}
            </ToggleChip>
            <ToggleChip active={useStressSwap} onClick={() => setUseStressSwap((v) => !v)} colorDot={p.rose}>
              Stress Cov
            </ToggleChip>
          </div>
          <input type="range" min={0} max={2.0} step={0.1} value={shocks.spotVolKappa} disabled={!shocks.spotVolCoupling} onChange={(e) => setShocks((s) => ({ ...s, spotVolKappa: Number(e.target.value) }))} className="accent-[var(--accent-amber)] cursor-pointer disabled:opacity-40" />
        </div>
        <div className="flex flex-col gap-1">
          <span className="t-text-muted">Custom Pair Override</span>
          <div className="flex items-center gap-1">
            <select
              value={overridePair}
              onChange={(e) => setOverridePair(e.target.value)}
              aria-label="Pairwise override symbols"
              className="num rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text min-w-0 flex-1"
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
              className="num w-12 rounded-sm border t-border t-surface-alt px-1 py-0.5 text-[10px] t-text"
            />
            <button
              type="button"
              onClick={() => {
                if (!overridePair) return;
                setCustomOverrides((prev) => ({ ...prev, [overridePair]: overrideRho }));
              }}
              className="rounded-sm border border-[var(--accent-amber)] px-1.5 py-0.5 text-[10px] text-[var(--accent-amber)] cursor-pointer"
            >
              Set
            </button>
          </div>
          {Object.keys(customOverrides).length > 0 && (
            <button
              type="button"
              onClick={() => setCustomOverrides({})}
              className="text-left text-[9px] text-[var(--accent-rose)] cursor-pointer"
            >
              Clear {Object.keys(customOverrides).length} override(s)
            </button>
          )}
        </div>
      </div>

      {corrRisk.wasRepaired && (
        <div className="flex items-center gap-2 border border-[var(--accent-amber)]/50 bg-[var(--accent-amber-soft)] px-3 py-1.5 text-[11px] font-mono text-[var(--accent-amber)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            Correlation matrix was non-PSD (min λ = {corrRisk.minEigenBefore.toFixed(4)}). Repaired via Jacobi spectral floor (ε = 1e-8) and diagonal renormalization.
          </span>
        </div>
      )}

      {/* Full Reval vs Taylor Nonlinearity KPI Strip */}
      <div className="border t-border t-surface">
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
      </div>

      {/* Side-by-Side Correlation Heatmaps + 2D Stress Surface */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
        <Panel title="Baseline Correlation Matrix" subtitle={`${stressData?.lookbackDates.length ?? 0}d aligned sample`}>
          <SyncedChart option={baseCorrOption} height={240} testId="stress-base-corr" />
        </Panel>
        <Panel title="Stressed Correlation Matrix" subtitle={useStressSwap ? `Stress regime + λ=${lambda.toFixed(2)}` : `Shrinkage λ=${lambda.toFixed(2)}`}>
          <SyncedChart option={stressedCorrOption} height={240} testId="stress-stressed-corr" />
        </Panel>
        <Panel
          title="2D Stress Surface Heatmap"
          subtitle={surfaceMode === 'spot_iv' ? 'Full Reval P&L ($)' : 'Shock P&L − Stressed ES99 ($)'}
          actions={
            <div className="flex items-center gap-1">
              <ToggleChip active={surfaceMode === 'spot_iv'} onClick={() => setSurfaceMode('spot_iv')}>Spot×IV</ToggleChip>
              <ToggleChip active={surfaceMode === 'spot_lambda'} onClick={() => setSurfaceMode('spot_lambda')}>Spot×λ</ToggleChip>
            </div>
          }
        >
          <SyncedChart option={surfaceOption} height={240} testId="stress-surface-heatmap" />
        </Panel>
      </div>

      {/* Euler Component ES Chart & Sortable Table */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <Panel title="Euler Component ES99 Attribution" subtitle="Baseline vs. stressed marginal tail contribution ($)">
          <SyncedChart option={eulerBarOption} height={250} testId="stress-euler-bar" />
        </Panel>
        <Panel
          title="Position Revaluation & Risk Contribution"
          subtitle="Click column headers to sort by tail risk contribution"
        >
          <div className="overflow-x-auto max-h-[250px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono">
              <thead className="sticky top-0 t-surface-alt">
                <tr className="border-b t-border t-text-muted">
                  <th className="px-2 py-1">Position</th>
                  <th className="px-2 py-1 text-right">Full P&L</th>
                  <th className="px-2 py-1 text-right">Resid.</th>
                  <th className="px-2 py-1 text-right cursor-pointer hover:t-text" onClick={() => setSortCol('baseCES')}>
                    Base CES {sortCol === 'baseCES' ? '▼' : ''}
                  </th>
                  <th className="px-2 py-1 text-right cursor-pointer hover:t-text" onClick={() => setSortCol('stressedCES')}>
                    Stress CES {sortCol === 'stressedCES' ? '▼' : ''}
                  </th>
                  <th className="px-2 py-1 text-right cursor-pointer hover:t-text" onClick={() => setSortCol('deltaSharePct')}>
                    Δ Share {sortCol === 'deltaSharePct' ? '▼' : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedEuler.map((er) => {
                  const rv = reval.positions.find((x) => x.id === er.id);
                  return (
                    <tr key={er.id} className="border-b t-border last:border-b-0">
                      <td className="px-2 py-1 num font-semibold t-text whitespace-nowrap">{er.label}</td>
                      <td className={`px-2 py-1 text-right num ${(rv?.fullPnL ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {rv ? fmtUsd(rv.fullPnL) : '—'}
                      </td>
                      <td className="px-2 py-1 text-right num text-[var(--accent-amber)]">
                        {rv ? fmtUsd(rv.convexityResidual) : '—'}
                      </td>
                      <td className="px-2 py-1 text-right num t-text-secondary">
                        {fmtUsd(er.baseCES)} <span className="text-[9px] t-text-muted">({fmtNum(er.baseCESSharePct, 0)}%)</span>
                      </td>
                      <td className="px-2 py-1 text-right num t-text">
                        {fmtUsd(er.stressedCES)} <span className="text-[9px] t-text-muted">({fmtNum(er.stressedCESSharePct, 0)}%)</span>
                      </td>
                      <td className={`px-2 py-1 text-right num ${er.deltaSharePct > 0 ? 'text-[var(--accent-rose)]' : 'text-[var(--accent-emerald)]'}`}>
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
