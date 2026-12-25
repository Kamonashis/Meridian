import React, { useMemo, useState } from 'react';
import { EquationItem, HistoryResponse, PriceMode, ThemeMode } from '../../lib/quant/types';
import { computeLogReturns } from '../../lib/quant/stats';
import {
  computeEVTVaRES,
  computeGpdMeanExcessLine,
  computeHillEstimator,
  computeMeanExcessPlot,
  computeRollingBreachStats,
  computeRollingVaR,
  computeSurvivalDiagnostics,
  computeTailLossDistribution,
  computeVaRComparison,
  fitGPD,
} from '../../lib/quant/evt';
import { formatRegimeLabel } from '../../lib/quant/regimes';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { SegmentedControl } from '../ui/SegmentedControl';
import { fmtNum, fmtPct } from '../../lib/format';
import { TERMINAL_TOKENS } from '../../lib/charts/terminal-theme';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { getConditionedReturns } from '../../stores/quant-store';
import {
  buildHillOption,
  buildMeanExcessOption,
  buildRollingVarOption,
  buildSurvivalOption,
  buildTailDistributionOption,
  type HillMetricMode,
  type RollingSeriesVisibility,
  type SurvivalScaleMode,
} from './evt/evtChartOptions';

interface EvtWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
  priceMode: PriceMode;
}

export const EvtWorkspace: React.FC<EvtWorkspaceProps> = ({ history, theme, priceMode }) => {
  const [confidence, setConfidence] = useState<0.95 | 0.99 | 0.995>(0.99);
  const [thresholdQ, setThresholdQ] = useState(0.95);
  const [tailSide, setTailSide] = useState<'left' | 'right'>('left');
  const [hillMetric, setHillMetric] = useState<HillMetricMode>('alpha');
  const [survivalScale, setSurvivalScale] = useState<SurvivalScaleMode>('log');
  const [rollingVis, setRollingVis] = useState<RollingSeriesVisibility>({
    hist: true,
    normal: true,
    cf: true,
    evt: true,
    es: true,
  });

  const quantContext = useQuantStore((s) => s.quantContext);
  const regimeFilter = useQuantStore((s) => s.regimeFilter);
  const seriesBasis = useQuantStore((s) => s.seriesBasis);

  const t = TERMINAL_TOKENS[theme];
  const bars = history.bars;

  const model = useMemo(() => {
    const closes = bars.map((b) =>
      priceMode === 'nominal' ? b.close : priceMode === 'totalReturn' ? b.totalReturnIndex : b.splitAdjClose,
    );
    const conditioned = quantContext
      ? getConditionedReturns(quantContext, seriesBasis, regimeFilter)
      : {
          values: computeLogReturns(closes),
          dates: bars.map((b) => b.time).slice(1),
          indices: [],
          usingFallbackBasis: false,
          totalBeforeRegime: closes.length - 1,
        };

    const dates = conditioned.dates;
    const rets = conditioned.values;
    const losses = rets.filter(Number.isFinite).map((r) => -r);
    const gains = rets.filter(Number.isFinite);

    const varCmp = computeVaRComparison(rets, confidence, thresholdQ);
    const winLen = Math.max(30, Math.min(126, Math.floor(rets.length * 0.6) || 30));
    const rolling = computeRollingVaR(rets, winLen, confidence, thresholdQ);
    const breachStats = computeRollingBreachStats(rets, rolling, confidence);
    const gpd = fitGPD(losses, thresholdQ);
    const evtRes = computeEVTVaRES(gpd, confidence);
    const hill = computeHillEstimator((tailSide === 'left' ? losses : gains).filter((v) => v > 0));
    const meanExcess = computeMeanExcessPlot(losses, 26);
    const maxMeThreshold = Math.max(
      meanExcess.thresholds[meanExcess.thresholds.length - 1] ?? gpd.threshold * 1.3,
      gpd.threshold * 1.15,
    );
    const gpdMeanExcessLine = computeGpdMeanExcessLine(gpd, maxMeThreshold, 20);
    const survival = computeSurvivalDiagnostics(gpd, confidence, 64);
    const tailDist = computeTailLossDistribution(losses, gpd, 32);

    const basisLabel =
      seriesBasis === 'RESIDUAL' && !conditioned.usingFallbackBasis
        ? `RESIDUAL vs ${quantContext?.benchmarkSymbol ?? '^GSPC'}`
        : 'RAW';
    const regimeLabel = formatRegimeLabel(regimeFilter);

    return {
      dates,
      rets,
      losses,
      varCmp,
      rolling,
      breachStats,
      gpd,
      evtRes,
      hill,
      meanExcess,
      gpdMeanExcessLine,
      survival,
      tailDist,
      nObs: rets.length,
      basisLabel,
      regimeLabel,
    };
  }, [bars, priceMode, confidence, thresholdQ, tailSide, quantContext, seriesBasis, regimeFilter]);

  const rollingOption = useMemo(
    () =>
      buildRollingVarOption({
        dates: model.dates,
        rets: model.rets,
        rolling: model.rolling,
        breachStats: model.breachStats,
        visibility: rollingVis,
        confidence,
        theme,
      }),
    [model.dates, model.rets, model.rolling, model.breachStats, rollingVis, confidence, theme],
  );

  const hillOption = useMemo(
    () =>
      buildHillOption({
        hill: model.hill,
        metric: hillMetric,
        tailSide,
        theme,
      }),
    [model.hill, hillMetric, tailSide, theme],
  );

  const meanExcessOption = useMemo(
    () =>
      buildMeanExcessOption({
        meanExcess: model.meanExcess,
        gpd: model.gpd,
        gpdLine: model.gpdMeanExcessLine,
        theme,
      }),
    [model.meanExcess, model.gpd, model.gpdMeanExcessLine, theme],
  );

  const survivalOption = useMemo(
    () =>
      buildSurvivalOption({
        survival: model.survival,
        gpd: model.gpd,
        scale: survivalScale,
        confidence,
        theme,
      }),
    [model.survival, model.gpd, survivalScale, confidence, theme],
  );

  const tailDistOption = useMemo(
    () =>
      buildTailDistributionOption({
        dist: model.tailDist,
        gpd: model.gpd,
        varCmp: model.varCmp,
        confidence,
        theme,
      }),
    [model.tailDist, model.gpd, model.varCmp, confidence, theme],
  );

  const equations: EquationItem[] = [
    {
      label: 'GPD Exceedance Distribution',
      latex: 'G_{\\xi,\\beta}(y) = 1 - \\left(1 + \\frac{\\xi y}{\\beta}\\right)^{-1/\\xi},\\quad y = L - u > 0',
      value: `ξ=${fmtNum(model.gpd.xi, 3)}, β=${fmtPct(model.gpd.beta, 3)}`,
      note: `${model.gpd.nExceed} exceedances above u=${fmtPct(model.gpd.threshold, 2)} (${(thresholdQ * 100).toFixed(0)}th pct).`,
    },
    {
      label: `EVT VaR (${(confidence * 100).toFixed(1)}%)`,
      latex: '\\mathrm{VaR}_q = u + \\frac{\\beta}{\\xi}\\left[\\left(\\frac{n}{N_u}(1-q)\\right)^{-\\xi} - 1\\right]',
      value: fmtPct(model.evtRes.varValue, 2),
    },
    {
      label: `EVT Expected Shortfall`,
      latex: '\\mathrm{ES}_q = \\frac{\\mathrm{VaR}_q + \\beta - \\xi u}{1 - \\xi}',
      value: fmtPct(model.evtRes.esValue, 2),
    },
    {
      label: 'Hill Tail Index Estimator',
      latex: '\\hat{\\xi}(k) = \\frac{1}{k}\\sum_{i=1}^{k} \\ln\\frac{X_{(i)}}{X_{(k+1)}},\\quad \\hat{\\alpha}(k) = \\frac{1}{\\hat{\\xi}(k)}',
      value: `α̂=${fmtNum(model.hill.stableAlpha, 2)} (k=${model.hill.stableK})`,
    },
    {
      label: 'Cornish-Fisher Expansion',
      latex: 'z_{\\mathrm{CF}} = z + \\frac{z^2-1}{6}S + \\frac{z^3-3z}{24}K_{\\mathrm{ex}} - \\frac{2z^3-5z}{36}S^2',
      value: fmtPct(model.varCmp.cornishFisherVaR, 2),
    },
    {
      label: 'Mean Excess Function',
      latex: 'e(u) = \\mathbb{E}[X - u \\mid X > u] = \\frac{\\beta + \\xi u}{1 - \\xi}',
      note: 'Linearly upward-sloping region indicates heavy-tail GPD threshold stability (ξ > 0).',
    },
  ];

  const toggleRollingSeries = (key: keyof RollingSeriesVisibility) => {
    setRollingVis((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const cLabel = `${(confidence * 100).toFixed(confidence === 0.995 ? 1 : 0)}%`;
  const bs = model.breachStats;
  const tailMultiplier =
    model.varCmp.parametricVaR > 1e-6 ? model.varCmp.evtVaR / model.varCmp.parametricVaR : 1;

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: `Hist VaR (${cLabel})`, value: fmtPct(model.varCmp.historicalVaR, 2), sub: `ES ${fmtPct(model.varCmp.historicalES, 2)}` },
          { label: `Normal VaR (${cLabel})`, value: fmtPct(model.varCmp.parametricVaR, 2), sub: `ES ${fmtPct(model.varCmp.parametricES, 2)}`, tone: 'cyan' },
          { label: `Cornish-Fisher`, value: fmtPct(model.varCmp.cornishFisherVaR, 2), sub: `ES ${fmtPct(model.varCmp.cornishFisherES, 2)}`, tone: 'amber' },
          { label: `EVT-GPD VaR`, value: fmtPct(model.varCmp.evtVaR, 2), sub: `ES ${fmtPct(model.varCmp.evtES, 2)}`, tone: 'negative' },
          { label: 'GPD Shape ξ', value: fmtNum(model.gpd.xi, 3), sub: model.gpd.xi > 0.08 ? 'Heavy-tail' : model.gpd.xi < -0.08 ? 'Light-tail' : 'Exp-like', tone: model.gpd.xi > 0.15 ? 'negative' : 'positive' },
          { label: 'GPD Scale β', value: fmtPct(model.gpd.beta, 3), sub: `n_u = ${model.gpd.nExceed}` },
          { label: 'Threshold u', value: fmtPct(model.gpd.threshold, 2), sub: `${(thresholdQ * 100).toFixed(0)}th pct` },
          { label: 'Hill α̂', value: fmtNum(model.hill.stableAlpha, 2), sub: `k* = ${model.hill.stableK}`, tone: 'cyan' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        {(regimeFilter !== 'ALL' || seriesBasis === 'RESIDUAL' || model.nObs < 60) && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[var(--bg-elevated)] font-mono text-[10px]">
            <span className="text-[var(--text-secondary)]">
              Tail fit basis: <strong className="text-[var(--text-primary)]">{model.basisLabel}</strong> · Regime <strong className="text-[var(--text-primary)]">{model.regimeLabel}</strong> · N = <strong className="num text-[var(--text-primary)]">{model.nObs}</strong> · Exceedances = <strong className="num text-[var(--text-primary)]">{model.gpd.nExceed}</strong>
            </span>
            {model.nObs < 60 && (
              <span
                role="status"
                className="rounded-[2px] border border-[var(--warn)] bg-[var(--warn-soft)] px-1.5 py-0.5 text-[var(--warn)] font-semibold"
              >
                LOW POWER (n &lt; 60) — GPD ξ/β estimates unreliable
              </span>
            )}
          </div>
        )}

        <Panel
          title="Rolling VaR & Expected Shortfall"
          subtitle={`${model.basisLabel} · ${model.regimeLabel} · EVT Breaches ${bs.evtBreaches}/${bs.effectiveObs} (${fmtPct(bs.evtBreachRate, 2)} vs ${fmtPct(bs.expectedRate, 2)} exp, ${bs.evtRatio.toFixed(2)}×)`}
          noPad
          actions={
            <>
              <div className="flex flex-wrap items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Toggle rolling VaR curves">
                <ToggleChip active={rollingVis.hist} onClick={() => toggleRollingSeries('hist')} colorDot={t.textSecondary}>
                  Hist
                </ToggleChip>
                <ToggleChip active={rollingVis.normal} onClick={() => toggleRollingSeries('normal')} colorDot={t.series[3]}>
                  Norm
                </ToggleChip>
                <ToggleChip active={rollingVis.cf} onClick={() => toggleRollingSeries('cf')} colorDot={t.accentPrimary}>
                  CF
                </ToggleChip>
                <ToggleChip active={rollingVis.evt} onClick={() => toggleRollingSeries('evt')} colorDot={t.neg}>
                  EVT
                </ToggleChip>
                <ToggleChip active={rollingVis.es} onClick={() => toggleRollingSeries('es')} colorDot={t.series[4]}>
                  ES Band
                </ToggleChip>
              </div>
              <SegmentedControl<0.95 | 0.99 | 0.995>
                size="xs"
                value={confidence}
                onChange={setConfidence}
                ariaLabel="VaR confidence level"
                options={[
                  { value: 0.95, label: '95%' },
                  { value: 0.99, label: '99%' },
                  { value: 0.995, label: '99.5%' },
                ]}
              />
              <label className="flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                <span className="uppercase tracking-[0.04em]">q</span>
                <select
                  value={thresholdQ}
                  onChange={(e) => setThresholdQ(Number(e.target.value))}
                  aria-label="POT quantile threshold"
                  className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)]"
                >
                  <option value={0.9}>90%</option>
                  <option value={0.92}>92%</option>
                  <option value={0.95}>95%</option>
                  <option value={0.97}>97%</option>
                </select>
              </label>
            </>
          }
        >
          <SyncedChart
            option={rollingOption}
            height={320}
            syncGroup="master-sync"
            exportTitle={`Rolling VaR & ES (${cLabel})`}
            testId="evt-rolling-chart"
          />
        </Panel>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Hill Tail Index Plot"
            subtitle={`95% CI · plateau k* = ${model.hill.stableK} · α̂ = ${fmtNum(model.hill.stableAlpha, 2)} (ξ̂ = ${fmtNum(model.hill.stableXi, 3)})`}
            noPad
            actions={
              <div className="flex items-center gap-1.5">
                <SegmentedControl<HillMetricMode>
                  size="xs"
                  value={hillMetric}
                  onChange={setHillMetric}
                  ariaLabel="Hill plot metric"
                  options={[
                    { value: 'alpha', label: 'α̂(k)' },
                    { value: 'xi', label: 'ξ̂(k)' },
                  ]}
                />
                <div className="flex items-center gap-1">
                  <ToggleChip active={tailSide === 'left'} onClick={() => setTailSide('left')}>Loss</ToggleChip>
                  <ToggleChip active={tailSide === 'right'} onClick={() => setTailSide('right')}>Gain</ToggleChip>
                </div>
              </div>
            }
          >
            <SyncedChart
              option={hillOption}
              height={285}
              exportTitle="Hill Tail Index Plot"
              testId="evt-hill-chart"
            />
          </Panel>

          <Panel
            title="Mean Excess Plot e(u)"
            subtitle={`95% SE band · active u = ${fmtPct(model.gpd.threshold, 2)} · GPD slope ξ = ${fmtNum(model.gpd.xi, 3)}`}
            noPad
          >
            <SyncedChart
              option={meanExcessOption}
              height={285}
              exportTitle="Mean Excess Plot"
              testId="evt-me-chart"
            />
          </Panel>

          <Panel
            title="GPD Tail Survival Curve S(y)"
            subtitle={`Empirical vs. PWM-MLE GPD & Exp (ξ=0) benchmark · n_u = ${model.gpd.nExceed}`}
            noPad
            actions={
              <SegmentedControl<SurvivalScaleMode>
                size="xs"
                value={survivalScale}
                onChange={setSurvivalScale}
                ariaLabel="Survival plot Y-axis scale"
                options={[
                  { value: 'log', label: 'Log' },
                  { value: 'linear', label: 'Linear' },
                ]}
              />
            }
          >
            <SyncedChart
              option={survivalOption}
              height={285}
              exportTitle="GPD Tail Survival Curve"
              testId="evt-survival-chart"
            />
          </Panel>

          <Panel
            title="Left-Tail Loss Distribution & Density"
            subtitle={`EVT/Normal VaR ratio ${tailMultiplier.toFixed(2)}× · exceedance bins ≥ u highlighted`}
            noPad
          >
            <SyncedChart
              option={tailDistOption}
              height={285}
              exportTitle="Left-Tail Loss Distribution"
              testId="evt-dist-chart"
            />
          </Panel>
        </div>

        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
