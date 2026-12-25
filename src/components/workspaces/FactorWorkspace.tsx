import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import {
  EquationItem,
  FactorsResponse,
  ThemeMode,
} from '../../lib/quant/types';
import {
  FACTOR_KEYS,
  buildFactorProxiesFromCloses,
  runFactorAttribution,
  scoreCrossSectionalPeers,
  type FactorKey,
  type PeerMetricKey,
  type PeerRawMetrics,
} from '../../lib/quant/factors';
import { mean, stdDev } from '../../lib/quant/stats';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { DataBadge } from '../terminal/DataBadge';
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

interface FactorWorkspaceProps {
  factors: FactorsResponse | null;
  factorsLoading: boolean;
  primarySymbol: string;
  peers: string[];
  theme: ThemeMode;
  onPeersChange: (next: string[]) => void;
}

const FACTOR_COLORS: Record<FactorKey | 'ALPHA' | 'RESID', string> = {
  MKT: '#f59e0b',
  SMB: '#06b6d4',
  HML: '#10b981',
  MOM: '#818cf8',
  QUAL: '#ec4899',
  BAB: '#eab308',
  ALPHA: '#22c55e',
  RESID: '#f43f5e',
};

const PEER_METRIC_LABELS: Record<PeerMetricKey, string> = {
  mom12_1: 'Mom 12-1',
  resMom: 'Res Mom',
  high52w: '52W High',
  bab: 'Low-β BAB',
  ivol: 'Low IVol',
  quality: 'Quality',
  pead: 'PEAD Surp',
  optSignal: 'Opt Signal',
};

const PEER_KEYS: PeerMetricKey[] = [
  'mom12_1',
  'resMom',
  'high52w',
  'bab',
  'ivol',
  'quality',
  'pead',
  'optSignal',
];

export const FactorWorkspace: React.FC<FactorWorkspaceProps> = ({
  factors,
  factorsLoading,
  primarySymbol,
  peers,
  theme,
  onPeersChange,
}) => {
  const [peerInput, setPeerInput] = useState('');
  const [visibleFactors, setVisibleFactors] = useState<Record<FactorKey, boolean>>({
    MKT: true,
    SMB: true,
    HML: false,
    MOM: true,
    QUAL: false,
    BAB: false,
  });
  const [sortKey, setSortKey] = useState<'rank' | 'compositeScore' | PeerMetricKey>('rank');
  const [sortAsc, setSortAsc] = useState(true);
  const [weights, setWeights] = useState<Record<PeerMetricKey, number>>({
    mom12_1: 1.0,
    resMom: 1.0,
    high52w: 0.8,
    bab: 0.7,
    ivol: 0.8,
    quality: 1.2,
    pead: 0.8,
    optSignal: 0.5,
  });

  const quantContext = useQuantStore((s) => s.quantContext);
  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yRight = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);

  const model = useMemo(() => {
    if (!factors || factors.alignedDates.length < 30) return null;
    const bundle = buildFactorProxiesFromCloses(
      factors.alignedDates,
      factors.closesMap,
      factors.irxPctSeries,
    );
    const primSnap = factors.peerSnapshots.find((s) => s.symbol === primarySymbol) ?? factors.peerSnapshots[0];
    if (!primSnap) return null;
    const primRet = primSnap.logReturns.slice(1).map((r) => (r !== null && Number.isFinite(r) ? r : 0));
    const attribution = runFactorAttribution(primRet, bundle, 63);

    // Build peer raw metrics
    const mkt = bundle.factors.MKT;
    const mktVar = Math.max(stdDev(mkt) ** 2, 1e-8);
    const mktMean = mean(mkt);

    const optSignalForPrimary = quantContext?.optionsTelemetry?.vrpVolPts ?? null;

    const rawPeers: PeerRawMetrics[] = factors.peerSnapshots.map((snap) => {
      const rets = snap.logReturns.slice(1).map((r) => (r !== null && Number.isFinite(r) ? r : 0));
      const len = rets.length;
      // 12-1 momentum (approx 252 to 21 bars ago; adapt if shorter)
      let mom12_1: number | null = null;
      if (len >= 60) {
        const endIdx = Math.max(10, len - 21);
        const startIdx = Math.max(0, len - 252);
        const slice = rets.slice(startIdx, endIdx);
        mom12_1 = slice.reduce((a, b) => a + b, 0);
      }

      // CAPM beta & residual momentum + idiosyncratic vol vs SPY proxy
      const nAlign = Math.min(len, mkt.length);
      let cov = 0;
      const rMean = mean(rets.slice(0, nAlign));
      for (let i = 0; i < nAlign; i++) {
        cov += (rets[i] - rMean) * (mkt[i] - mktMean);
      }
      const beta = nAlign > 2 ? cov / ((nAlign - 1) * mktVar) : 1;
      const resids: number[] = [];
      for (let i = 0; i < nAlign; i++) {
        resids.push(rets[i] - (rMean - beta * mktMean) - beta * mkt[i]);
      }
      const resMom = resids.length >= 21 ? resids.slice(-126).reduce((a, b) => a + b, 0) : null;
      const ivolAnn = resids.length >= 21 ? stdDev(resids.slice(-63)) * Math.sqrt(252) : null;

      const high52w =
        snap.lastPrice !== null && snap.fiftyTwoWeekHigh !== null && snap.fiftyTwoWeekHigh > 0
          ? snap.lastPrice / snap.fiftyTwoWeekHigh
          : null;

      const qParts: number[] = [];
      if (snap.roe !== null && Number.isFinite(snap.roe)) qParts.push(snap.roe);
      if (snap.fcfYield !== null && Number.isFinite(snap.fcfYield)) qParts.push(snap.fcfYield * 3);
      const quality = qParts.length > 0 ? mean(qParts) : null;

      return {
        symbol: snap.symbol,
        shortName: snap.shortName,
        mom12_1,
        resMom,
        high52w,
        bab: -beta, // higher score = lower beta
        ivol: ivolAnn !== null ? -ivolAnn : null, // higher score = lower idio vol
        quality,
        pead: snap.latestSurprisePct,
        optSignal: snap.symbol === primarySymbol ? optSignalForPrimary : null,
      };
    });

    const scorecard = scoreCrossSectionalPeers(rawPeers, weights);

    return { attribution, scorecard };
  }, [factors, primarySymbol, weights, quantContext]);

  const cumAttribOption = useMemo<EChartsCoreOption>(() => {
    if (!model) return {};
    const a = model.attribution;
    const series: Record<string, unknown>[] = [
      {
        name: 'Actual Excess',
        type: 'line',
        data: a.cumulativeActual,
        showSymbol: false,
        lineStyle: { color: theme === 'dark' ? '#eef2f7' : '#0f172a', width: 2 },
      },
      {
        name: 'Alpha (HAC)',
        type: 'line',
        data: a.cumulativeContrib.ALPHA,
        showSymbol: false,
        lineStyle: { color: FACTOR_COLORS.ALPHA, width: 1.4, type: 'dashed' },
      },
      {
        name: 'Residual',
        type: 'line',
        data: a.cumulativeContrib.RESID,
        showSymbol: false,
        lineStyle: { color: FACTOR_COLORS.RESID, width: 1.2, type: 'dotted' },
      },
    ];
    for (const fk of FACTOR_KEYS) {
      if (visibleFactors[fk]) {
        series.push({
          name: fk,
          type: 'line',
          data: a.cumulativeContrib[fk],
          showSymbol: false,
          lineStyle: { color: FACTOR_COLORS[fk], width: 1.3 },
        });
      }
    }
    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 10, right: 54, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtPct(v, 2, true) : '—')),
      },
      grid: { left: 12, right: 54, top: 28, bottom: 44 },
      xAxis: { type: 'category', data: a.dates, ...xDefaults },
      yAxis: {
        type: 'value',
        ...yRight,
        axisLabel: { ...yRight.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        getMinimalDataZoom(theme, 0),
      ],
      series,
    };
  }, [model, visibleFactors, t, xDefaults, yRight, theme]);

  const rollBetaOption = useMemo<EChartsCoreOption>(() => {
    if (!model) return {};
    const a = model.attribution;
    const series: Record<string, unknown>[] = FACTOR_KEYS
      .filter((fk) => visibleFactors[fk])
      .map((fk) => ({
        name: `β_${fk}`,
        type: 'line',
        data: a.rollingBetas[fk],
        showSymbol: false,
        lineStyle: { color: FACTOR_COLORS[fk], width: 1.35 },
      }));
    return {
      animation: false,
      legend: { type: 'scroll', top: 2, left: 10, right: 48, textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK }, itemWidth: 10, itemHeight: 3 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'transparent',
        borderWidth: 0,
        padding: 0,
        extraCssText: 'box-shadow:none;',
        formatter: buildTerminalTooltip(theme, (v) => (typeof v === 'number' ? fmtNum(v, 3) : '—')),
      },
      grid: { left: 12, right: 48, top: 28, bottom: 44 },
      xAxis: { type: 'category', data: a.dates, ...xDefaults },
      yAxis: { type: 'value', scale: true, ...yRight, splitNumber: 4 },
      dataZoom: [
        { type: 'inside', start: 0, end: 100 },
        getMinimalDataZoom(theme, 0),
      ],
      series,
    };
  }, [model, visibleFactors, t, xDefaults, yRight, theme]);

  const zHeatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!model) return {};
    const rows = model.scorecard;
    const data: [number, number, number][] = [];
    rows.forEach((row, yIdx) => {
      PEER_KEYS.forEach((mk, xIdx) => {
        data.push([xIdx, yIdx, Number((row.zScores[mk] ?? 0).toFixed(2))]);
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
        position: 'top',
        formatter: buildTerminalTooltip(theme, (val) => {
          if (Array.isArray(val) && val.length >= 3) {
            const [x, y, z] = val as [number, number, number];
            return `${rows[y]?.symbol} · ${PEER_METRIC_LABELS[PEER_KEYS[x]]}  ${z >= 0 ? '+' : ''}${z.toFixed(2)}σ`;
          }
          return '—';
        }),
      },
      grid: { left: 72, right: 14, top: 14, bottom: 56 },
      xAxis: {
        type: 'category',
        data: PEER_KEYS.map((k) => PEER_METRIC_LABELS[k]),
        ...xDefaults,
        axisLabel: { ...xDefaults.axisLabel, rotate: 22 },
      },
      yAxis: {
        type: 'category',
        data: rows.map((r) => r.symbol),
        ...xDefaults,
      },
      visualMap: {
        min: -3,
        max: 3,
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
          type: 'heatmap',
          data,
          itemStyle: {
            borderColor: t.bgPanel,
            borderWidth: 1,
          },
          label: {
            show: true,
            color: t.textPrimary,
            fontFamily: TERMINAL_MONO_STACK,
            fontSize: 10,
            formatter: (params: { data: [number, number, number] }) => {
              const v = params.data[2];
              return `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
            },
          },
        },
      ],
    };
  }, [model, t, xDefaults, theme]);

  const sortedScorecard = useMemo(() => {
    if (!model) return [];
    const copy = [...model.scorecard];
    copy.sort((a, b) => {
      const va = sortKey === 'rank' ? a.rank : sortKey === 'compositeScore' ? a.compositeScore : a.zScores[sortKey];
      const vb = sortKey === 'rank' ? b.rank : sortKey === 'compositeScore' ? b.compositeScore : b.zScores[sortKey];
      return sortAsc ? va - vb : vb - va;
    });
    return copy;
  }, [model, sortKey, sortAsc]);

  const handleSort = (key: typeof sortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(key === 'rank');
    }
  };

  const handleAddPeer = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = peerInput.trim().toUpperCase();
    if (!sym || sym === primarySymbol || peers.includes(sym) || peers.length >= 6) return;
    onPeersChange([...peers, sym]);
    setPeerInput('');
  };

  if (factorsLoading && !factors) {
    return <TerminalSkeleton label={`Loading ETF factor proxies & peer snapshots for ${primarySymbol}`} />;
  }

  if (!model) {
    return (
      <div className="p-8 text-center font-mono text-xs text-[var(--text-muted)]">
        Insufficient aligned factor return history for {primarySymbol}. Try selecting a longer date range (1Y+).
      </div>
    );
  }

  const a = model.attribution;
  const alphaRow = a.coefficients.find((c) => c.key === 'ALPHA');
  const mktRow = a.coefficients.find((c) => c.key === 'MKT');

  const equations: EquationItem[] = [
    {
      label: '6-Factor Excess Return Regression (OLS + Newey-West HAC, L=5)',
      latex: 'r_{i,t} - r_{f,t} = \\alpha + \\beta_M \\mathrm{MKT}_t + \\beta_S \\mathrm{SMB}_t + \\beta_H \\mathrm{HML}_t + \\beta_U \\mathrm{MOM}_t + \\beta_Q \\mathrm{QUAL}_t + \\beta_B \\mathrm{BAB}_t + \\varepsilon_t',
      value: `α=${fmtPct(a.alphaAnnualized, 2, true)} · Adj R²=${fmtNum(a.adjRSquared, 3)}`,
      note: 'Proxy legs: MKT=SPY−^IRX, SMB=IWM−IWB, HML=IVE−IVW, MOM=MTUM−SPY, QUAL=QUAL−SPY, BAB=USMV−SPY.',
    },
    {
      label: 'Newey-West HAC Covariance Estimator',
      latex: '\\hat{\\Sigma}_{\\mathrm{NW}} = (X^\\top X)^{-1}\\left(\\hat{S}_0 + \\sum_{\\ell=1}^{L}\\left(1 - \\frac{\\ell}{L+1}\\right)(\\hat{S}_\\ell + \\hat{S}_\\ell^\\top)\\right)(X^\\top X)^{-1}',
      value: `Lag L = 5 · N = ${a.observations}`,
    },
    {
      label: 'Winsorized Cross-Sectional Z-Score',
      latex: 'Z_{i,k} = \\mathrm{clip}\\!\\left(\\frac{x_{i,k} - \\bar{x}_k}{s_k},\\, -3,\\, +3\\right),\\quad S_i = \\frac{\\sum_k w_k Z_{i,k}}{\\sum_k w_k}',
      value: `${model.scorecard.length} peers scored`,
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'Ann. Alpha (HAC)', value: fmtPct(a.alphaAnnualized, 2, true), tone: a.alphaAnnualized >= 0 ? 'positive' : 'negative', sub: alphaRow ? `t=${fmtNum(alphaRow.tStat, 2)}` : undefined },
          { label: 'MKT Beta', value: fmtNum(mktRow?.estimate ?? null, 2), tone: 'amber', sub: mktRow ? `p=${fmtNum(mktRow.pValue, 3)}` : undefined },
          { label: 'Adj. R²', value: fmtNum(a.adjRSquared, 3), tone: 'cyan', sub: `R² ${fmtNum(a.rSquared, 3)}` },
          { label: 'Systematic Var', value: fmtPct(a.systematicVarPct / 100, 1), sub: 'Factor explained' },
          { label: 'Idiosyncratic Var', value: fmtPct(a.idiosyncraticVarPct / 100, 1), tone: 'amber', sub: 'Stock-specific' },
          { label: 'Observations', value: String(a.observations), sub: factors?.provenance ?? 'LIVE' },
          { label: 'Active Peers', value: String(model.scorecard.length), sub: 'Cross-section' },
          { label: 'Risk-Free Proxy', value: '^IRX', sub: '13W T-Bill' },
        ]}
      />

      <div className="flex flex-col gap-px bg-[var(--bg-seam)] border-t border-[var(--bg-seam)]">
        {/* Variance Attribution Bar */}
        <div className="bg-[var(--bg-panel)] px-3 py-2 flex flex-col gap-1.5">
          <div className="flex items-center justify-between font-mono text-[10px]">
            <span className="text-[var(--text-muted)] uppercase tracking-[0.06em]">Variance Attribution Split</span>
            <span className="num text-[var(--text-secondary)]">
              Systematic <strong className="text-[var(--series-4)]">{fmtNum(a.systematicVarPct, 1)}%</strong> · Idiosyncratic <strong className="text-[var(--accent-primary)]">{fmtNum(a.idiosyncraticVarPct, 1)}%</strong>
            </span>
          </div>
          <div className="w-full h-1.5 flex overflow-hidden rounded-[1px] bg-[var(--bg-control)]">
            <div
              className="h-full bg-[var(--series-4)]"
              style={{ width: `${Math.max(0, Math.min(100, a.systematicVarPct))}%` }}
            />
            <div
              className="h-full bg-[var(--accent-primary)]"
              style={{ width: `${Math.max(0, Math.min(100, a.idiosyncraticVarPct))}%` }}
            />
          </div>
        </div>

        {/* Factor Attribution Regression Table */}
        <Panel
          title={`Multi-Factor OLS + Newey-West HAC Attribution — ${primarySymbol}`}
          subtitle="Daily excess return regression with Bartlett lag L = 5 heteroskedasticity & autocorrelation consistent SEs"
          noPad
          actions={<DataBadge status={factors?.provenance ?? 'LIVE'} detail="15m cache" />}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px] font-mono">
              <thead>
                <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  <th className="px-3 font-medium">Factor</th>
                  <th className="px-2 font-medium text-right">Estimate</th>
                  <th className="px-2 font-medium text-right">SE (HAC)</th>
                  <th className="px-2 font-medium text-right">t-Stat</th>
                  <th className="px-2 font-medium text-right">p-Value</th>
                  <th className="px-3 font-medium text-right">Sig (5%)</th>
                </tr>
              </thead>
              <tbody>
                {a.coefficients.map((c) => (
                  <tr key={c.key} className="h-7 border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)] transition-colors">
                    <td className="px-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                      <span
                        className="inline-block h-[6px] w-[6px] rounded-[1px] mr-1.5 align-middle"
                        style={{ backgroundColor: FACTOR_COLORS[c.key] }}
                      />
                      {c.key === 'ALPHA' ? 'ALPHA (ann.)' : c.key}
                    </td>
                    <td className={`num px-2 text-right font-semibold ${c.key === 'ALPHA' ? (c.estimate >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]') : 'text-[var(--text-primary)]'}`}>
                      {c.key === 'ALPHA' ? fmtPct(c.estimate, 2, true) : fmtNum(c.estimate, 3)}
                    </td>
                    <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(c.seHAC, 4)}</td>
                    <td className={`num px-2 text-right ${Math.abs(c.tStat) >= 1.96 ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-secondary)]'}`}>
                      {fmtNum(c.tStat, 2)}
                    </td>
                    <td className="num px-2 text-right text-[var(--text-muted)]">{c.pValue < 0.001 ? '<0.001' : fmtNum(c.pValue, 3)}</td>
                    <td className="px-3 text-right">
                      <span className={c.significant5pct ? 'text-[var(--pos)] font-semibold' : 'text-[var(--text-muted)]'}>
                        {c.significant5pct ? 'YES' : '—'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Cumulative Return Attribution"
            subtitle="Decomposed actual excess return vs. factor legs & residual"
            className="xl:col-span-7"
            noPad
            actions={
              <div className="flex flex-wrap items-center gap-1">
                {FACTOR_KEYS.map((fk) => (
                  <ToggleChip
                    key={fk}
                    active={visibleFactors[fk]}
                    onClick={() => setVisibleFactors((prev) => ({ ...prev, [fk]: !prev[fk] }))}
                    colorDot={FACTOR_COLORS[fk]}
                  >
                    {fk}
                  </ToggleChip>
                ))}
              </div>
            }
          >
            <SyncedChart option={cumAttribOption} height={320} syncGroup="master-sync" testId="factor-cum-chart" />
          </Panel>

          <Panel
            title="Rolling 63d Factor Loadings"
            subtitle="Time-varying OLS betas against orthogonalized ETF legs"
            className="xl:col-span-5"
            noPad
          >
            <SyncedChart option={rollBetaOption} height={320} syncGroup="master-sync" testId="factor-betas-chart" />
          </Panel>
        </div>

        {/* Peer Basket Editor + Live Factor Weights */}
        <div className="bg-[var(--bg-elevated)] px-3 py-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-mono text-[var(--text-muted)] uppercase tracking-[0.05em]">Peer Basket</span>
              <span className="num h-[20px] inline-flex items-center rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-1.5 font-mono text-[10px] font-semibold text-[var(--accent-primary)]">
                {primarySymbol}
              </span>
              {peers.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onPeersChange(peers.filter((x) => x !== sym))}
                  className="num h-[20px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1.5 font-mono text-[10px] text-[var(--text-primary)] hover:border-[var(--neg)] hover:text-[var(--neg)] cursor-pointer transition-colors"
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
                placeholder="Add peer (max 6)"
                aria-label="Add factor peer symbol"
                className="num h-[22px] w-32 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <button
                type="submit"
                className="h-[22px] rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-2 font-mono text-[10px] font-semibold text-[var(--accent-primary)] cursor-pointer transition-colors hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)]"
              >
                Add
              </button>
            </form>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-2 border-t border-[var(--border-subtle)]">
            {PEER_KEYS.map((mk) => (
              <label key={mk} className="flex flex-col gap-1 text-[10px] font-mono">
                <div className="flex justify-between text-[var(--text-secondary)]">
                  <span className="truncate">{PEER_METRIC_LABELS[mk]}</span>
                  <span className="num text-[var(--accent-primary)]">{weights[mk].toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={weights[mk]}
                  onChange={(e) => setWeights((prev) => ({ ...prev, [mk]: Number(e.target.value) }))}
                  className="w-full cursor-pointer"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
          <Panel
            title="Cross-Sectional Z-Score Heatmap"
            subtitle="Winsorized ±3σ across peers · green = top factor rank"
            className="xl:col-span-7"
            noPad
          >
            <SyncedChart option={zHeatmapOption} height={320} testId="factor-zscore-chart" />
          </Panel>

          <Panel
            title="Composite Factor Rank Table"
            subtitle="Click column headers to sort · live weighted composite"
            className="xl:col-span-5"
            noPad
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead>
                  <tr className="h-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                    <th className="px-2.5 cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('rank')}>#</th>
                    <th className="px-2">Symbol</th>
                    <th className="px-2 text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('compositeScore')}>Comp Z</th>
                    <th className="px-2 text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('mom12_1')}>Mom</th>
                    <th className="px-2 text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('quality')}>Qual</th>
                    <th className="px-2 text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('bab')}>BAB</th>
                    <th className="px-2.5 text-right cursor-pointer hover:text-[var(--text-primary)]" onClick={() => handleSort('ivol')}>IVol</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedScorecard.map((row) => {
                    const isPrimary = row.symbol === primarySymbol;
                    return (
                      <tr
                        key={row.symbol}
                        className={`h-7 border-b border-[var(--border-subtle)] last:border-b-0 ${isPrimary ? 'bg-[var(--accent-primary-soft)]' : 'hover:bg-[var(--bg-hover)]'}`}
                      >
                        <td className="num px-2.5 font-medium text-[var(--text-muted)]">{row.rank}</td>
                        <td className={`num px-2 font-semibold ${isPrimary ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'}`}>
                          {row.symbol}
                        </td>
                        <td className={`num px-2 text-right font-semibold ${row.compositeScore >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}`}>
                          {row.compositeScore >= 0 ? '+' : ''}{fmtNum(row.compositeScore, 2)}
                        </td>
                        <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(row.zScores.mom12_1, 2)}</td>
                        <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(row.zScores.quality, 2)}</td>
                        <td className="num px-2 text-right text-[var(--text-secondary)]">{fmtNum(row.zScores.bab, 2)}</td>
                        <td className="num px-2.5 text-right text-[var(--text-secondary)]">{fmtNum(row.zScores.ivol, 2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
};
