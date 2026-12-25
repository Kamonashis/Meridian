import React, { useMemo, useState } from 'react';
import { LineStyle, type SeriesMarker, type Time } from 'lightweight-charts';
import { useShallow } from 'zustand/react/shallow';
import type { EquationItem, HistoryResponse, ThemeMode } from '../../lib/quant/types';
import {
  analyzePairs,
  type PairBasis,
  type PairEngineMode,
  type PairsAnalysisSummary,
  type PairsTradeRecord,
  type StructuralBreakPoint,
} from '../../lib/quant/pairs';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { MASTER_SYNC_GROUP } from '../charts/SyncedChart';
import { LightweightChart, type LightweightSeriesDef } from '../charts/LightweightChart';
import {
  parseBarTime,
  timeSortKey,
  toLinePoints,
  type VerticalMarkerLine,
} from '../charts/lightweightAdapter';
import { TERMINAL_TOKENS } from '../../lib/charts/terminal-theme';
import { fmtNum, fmtPct } from '../../lib/format';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { TerminalPanel } from '../ui/TerminalPanel';
import { SegmentedControl } from '../ui/SegmentedControl';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { StatusPill } from '../ui/StatusPill';
import { TerminalSkeleton } from '../ui/TerminalSkeleton';
import { EquationDrawer } from '../terminal/EquationDrawer';

interface PairsWorkspaceProps {
  history: HistoryResponse;
  theme: ThemeMode;
}

type DiagTab = 'cusum' | 'hurst' | 'equity';

const QUICK_PAIRS: [string, string][] = [
  ['NVDA', 'AMD'],
  ['KO', 'PEP'],
  ['SPY', 'QQQ'],
  ['HDFCBANK.NS', 'ICICIBANK.NS'],
  ['GLD', 'SLV'],
];

interface CointMatrixRow {
  id: string;
  test: string;
  stat: string;
  crit: string;
  status: string;
  tone: 'pass' | 'fail' | 'warn' | 'neutral';
}

export const PairsWorkspace: React.FC<PairsWorkspaceProps> = ({ history, theme }) => {
  const {
    symbol,
    pairsLeg2,
    pairsBasis,
    pairsEngine,
    pairsKalmanDelta,
    pairsEntryZ,
    pairsExitZ,
    pairsStopZ,
    pairsCostBps,
    pairsLeg2History,
    pairsLeg2Loading,
    pairsLeg2Error,
    setPairsLeg2,
    setPairsBasis,
    setPairsEngine,
    setPairsKalmanDelta,
    updatePairsBacktestConfig,
    applyCompoundNav,
    openLogTradeModal,
  } = useQuantStore(
    useShallow((s) => ({
      symbol: s.symbol,
      pairsLeg2: s.pairsLeg2,
      pairsBasis: s.pairsBasis,
      pairsEngine: s.pairsEngine,
      pairsKalmanDelta: s.pairsKalmanDelta,
      pairsEntryZ: s.pairsEntryZ,
      pairsExitZ: s.pairsExitZ,
      pairsStopZ: s.pairsStopZ,
      pairsCostBps: s.pairsCostBps,
      pairsLeg2History: s.pairsLeg2History,
      pairsLeg2Loading: s.pairsLeg2Loading,
      pairsLeg2Error: s.pairsLeg2Error,
      setPairsLeg2: s.setPairsLeg2,
      setPairsBasis: s.setPairsBasis,
      setPairsEngine: s.setPairsEngine,
      setPairsKalmanDelta: s.setPairsKalmanDelta,
      updatePairsBacktestConfig: s.updatePairsBacktestConfig,
      applyCompoundNav: s.applyCompoundNav,
      openLogTradeModal: s.openLogTradeModal,
    })),
  );

  const [leg2Draft, setLeg2Draft] = useState(pairsLeg2);
  const [diagTab, setDiagTab] = useState<DiagTab>('cusum');

  // Keep draft synced when store updates pairsLeg2 externally (e.g. CommandPalette or XASSET)
  React.useEffect(() => {
    setLeg2Draft(pairsLeg2);
  }, [pairsLeg2]);

  const analysis = useMemo<PairsAnalysisSummary | null>(() => {
    if (!pairsLeg2History || pairsLeg2History.bars.length < 15 || history.bars.length < 15) {
      return null;
    }
    return analyzePairs({
      barsY: history.bars,
      barsX: pairsLeg2History.bars,
      basis: pairsBasis,
      kalmanDelta: pairsKalmanDelta,
      backtestConfig: {
        entryZ: pairsEntryZ,
        exitZ: pairsExitZ,
        stopZ: pairsStopZ,
        costBps: pairsCostBps,
      },
      rollingOlsWindow: 63,
    });
  }, [
    history.bars,
    pairsLeg2History,
    pairsBasis,
    pairsKalmanDelta,
    pairsEntryZ,
    pairsExitZ,
    pairsStopZ,
    pairsCostBps,
  ]);

  const activeBacktest = analysis
    ? pairsEngine === 'kalman'
      ? analysis.backtestKalman
      : analysis.backtestRollingOls
    : null;

  const t = TERMINAL_TOKENS[theme];

  // Pane 1: Rebased Leg 1 vs Leg 2 + Structural Break vertical lines
  const { rebasedSeries, breakVerticalLines } = useMemo(() => {
    if (!analysis || analysis.aligned.nObs < 5) {
      return { rebasedSeries: [] as LightweightSeriesDef[], breakVerticalLines: [] as VerticalMarkerLine[] };
    }
    const { dates, rawY, rawX } = analysis.aligned;
    const times: Time[] = dates.map((d) => parseBarTime(d) ?? (d as Time));
    const y0 = rawY[0] || 1;
    const x0 = rawX[0] || 1;
    const rebasedY = rawY.map((v) => Number(((v / y0) * 100).toFixed(2)));
    const rebasedX = rawX.map((v) => Number(((v / x0) * 100).toFixed(2)));

    const vLines: VerticalMarkerLine[] = analysis.structuralBreaks.breaks.map((b) => ({
      time: parseBarTime(b.date) ?? (b.date as Time),
      color: t.neg,
      label: `Brk ${b.date.slice(2, 7)}`,
      dashed: true,
    }));

    return {
      breakVerticalLines: vLines,
      rebasedSeries: [
        {
          id: 'leg1',
          label: symbol,
          kind: 'line' as const,
          data: toLinePoints(times, rebasedY),
          color: t.accentPrimary,
          lineWidth: 2 as const,
          valueFormatter: (v: number) => fmtNum(v, 1),
        },
        {
          id: 'leg2',
          label: pairsLeg2,
          kind: 'line' as const,
          data: toLinePoints(times, rebasedX),
          color: t.series[3],
          lineWidth: 1 as const,
          valueFormatter: (v: number) => fmtNum(v, 1),
        },
      ],
    };
  }, [analysis, symbol, pairsLeg2, t]);

  // Pane 2: Spread Z-Score + Thresholds + Trade Entry/Exit Markers
  const zscoreSeries = useMemo<LightweightSeriesDef[]>(() => {
    if (!analysis || !activeBacktest) return [];
    const times: Time[] = activeBacktest.dates.map((d) => parseBarTime(d) ?? (d as Time));
    const markers: SeriesMarker<Time>[] = [];
    for (const tr of activeBacktest.trades) {
      markers.push({
        time: parseBarTime(tr.entryDate) ?? (tr.entryDate as Time),
        position: tr.side === 'LONG SPREAD' ? 'belowBar' : 'aboveBar',
        color: tr.side === 'LONG SPREAD' ? t.pos : t.neg,
        shape: tr.side === 'LONG SPREAD' ? 'arrowUp' : 'arrowDown',
        text: tr.side === 'LONG SPREAD' ? 'L' : 'S',
      });
      markers.push({
        time: parseBarTime(tr.exitDate) ?? (tr.exitDate as Time),
        position: 'inBar',
        color: t.accentPrimary,
        shape: 'circle',
        text: 'X',
      });
    }
    markers.sort((a, b) => timeSortKey(a.time) - timeSortKey(b.time));

    return [
      {
        id: 'zscore',
        label: 'Spread Z',
        kind: 'line',
        data: toLinePoints(times, activeBacktest.zScores.map((z) => (z === null ? null : Number(z.toFixed(3))))),
        color: t.series[0],
        lineWidth: 2,
        priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}σ`, minMove: 0.01 },
        valueFormatter: (v) => `${v.toFixed(2)}σ`,
        markers,
        priceLines: [
          { price: pairsEntryZ, title: `+${pairsEntryZ}`, color: t.neg, lineStyle: LineStyle.Dashed, lineWidth: 1 },
          { price: -pairsEntryZ, title: `-${pairsEntryZ}`, color: t.pos, lineStyle: LineStyle.Dashed, lineWidth: 1 },
          { price: pairsExitZ, title: '', color: t.textMuted, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false },
          { price: -pairsExitZ, title: '', color: t.textMuted, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false },
          { price: pairsStopZ, title: `+${pairsStopZ}`, color: t.warn, lineStyle: LineStyle.Dotted, lineWidth: 1 },
          { price: -pairsStopZ, title: `-${pairsStopZ}`, color: t.warn, lineStyle: LineStyle.Dotted, lineWidth: 1 },
        ],
      },
    ];
  }, [analysis, activeBacktest, pairsEntryZ, pairsExitZ, pairsStopZ, t]);

  // Pane 3: Kalman Beta ±1σ Envelope vs Rolling 63d OLS vs Static OLS
  const betaSeries = useMemo<LightweightSeriesDef[]>(() => {
    if (!analysis) return [];
    const { dates, beta, betaStd } = analysis.kalman;
    const times: Time[] = dates.map((d) => parseBarTime(d) ?? (d as Time));
    const upper = beta.map((b, i) => Number((b + betaStd[i]).toFixed(4)));
    const lower = beta.map((b, i) => Number((b - betaStd[i]).toFixed(4)));
    const staticBeta = Number(analysis.engleGranger.beta.toFixed(4));
    const bandColor = theme === 'dark' ? 'rgba(229,160,13,0.45)' : 'rgba(180,105,14,0.45)';

    return [
      {
        id: 'kalman_beta',
        label: 'Kalman β',
        kind: 'line',
        data: toLinePoints(times, beta.map((b) => Number(b.toFixed(4)))),
        color: t.accentPrimary,
        lineWidth: 2,
        priceFormat: { type: 'custom', formatter: (v: number) => fmtNum(v, 2), minMove: 0.001 },
        valueFormatter: (v) => fmtNum(v, 3),
        priceLines: [
          { price: staticBeta, title: `OLS ${staticBeta.toFixed(2)}`, color: t.textMuted, lineStyle: LineStyle.Dashed, lineWidth: 1 },
        ],
      },
      {
        id: 'kalman_upper',
        label: 'β +1σ',
        kind: 'line',
        data: toLinePoints(times, upper),
        color: bandColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lastValueVisible: false,
        showInLegend: false,
        valueFormatter: (v) => fmtNum(v, 3),
      },
      {
        id: 'kalman_lower',
        label: 'β -1σ',
        kind: 'line',
        data: toLinePoints(times, lower),
        color: bandColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lastValueVisible: false,
        showInLegend: false,
        valueFormatter: (v) => fmtNum(v, 3),
      },
      {
        id: 'rolling_ols',
        label: 'Roll 63d OLS',
        kind: 'line',
        data: toLinePoints(times, analysis.rollingOlsBeta.map((v) => (v === null ? null : Number(v.toFixed(4))))),
        color: t.series[3],
        lineWidth: 1,
        valueFormatter: (v) => fmtNum(v, 3),
      },
    ];
  }, [analysis, theme, t]);

  // Pane 4: Toggleable CUSUM & 5% Bounds | Rolling Hurst (126d) | Spread Equity Curve
  const diagSeries = useMemo<LightweightSeriesDef[]>(() => {
    if (!analysis) return [];
    if (diagTab === 'cusum') {
      const c = analysis.cusum;
      const times: Time[] = c.dates.map((d) => parseBarTime(d) ?? (d as Time));
      return [
        {
          id: 'cusum',
          label: 'CUSUM W_r',
          kind: 'line',
          data: toLinePoints(times, c.cusum.map((v) => (v === null ? null : Number(v.toFixed(3))))),
          color: t.series[3],
          lineWidth: 2,
          valueFormatter: (v) => fmtNum(v, 2),
        },
        {
          id: 'cusum_up',
          label: '+5% Bound',
          kind: 'line',
          data: toLinePoints(times, c.upperBound5pct.map((v) => (v === null ? null : Number(v.toFixed(3))))),
          color: t.neg,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          lastValueVisible: false,
          valueFormatter: (v) => fmtNum(v, 2),
        },
        {
          id: 'cusum_dn',
          label: '-5% Bound',
          kind: 'line',
          data: toLinePoints(times, c.lowerBound5pct.map((v) => (v === null ? null : Number(v.toFixed(3))))),
          color: t.neg,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          lastValueVisible: false,
          valueFormatter: (v) => fmtNum(v, 2),
        },
      ];
    }

    if (diagTab === 'hurst') {
      const times: Time[] = analysis.aligned.dates.map((d) => parseBarTime(d) ?? (d as Time));
      return [
        {
          id: 'hurst',
          label: 'Hurst (126d)',
          kind: 'line',
          data: toLinePoints(times, analysis.rollingHurst126.map((v) => (v === null ? null : Number(v.toFixed(3))))),
          color: t.accentPrimary,
          lineWidth: 2,
          priceFormat: { type: 'custom', formatter: (v: number) => fmtNum(v, 2), minMove: 0.001 },
          valueFormatter: (v) => fmtNum(v, 3),
          priceLines: [
            { price: 0.5, title: '0.50 RW', color: t.textMuted, lineStyle: LineStyle.Dashed, lineWidth: 1 },
            { price: 0.45, title: '0.45 MR', color: t.pos, lineStyle: LineStyle.Dotted, lineWidth: 1 },
            { price: 0.55, title: '0.55 TR', color: t.neg, lineStyle: LineStyle.Dotted, lineWidth: 1 },
          ],
        },
      ];
    }

    const bt = activeBacktest;
    if (!bt) return [];
    const times: Time[] = bt.dates.map((d) => parseBarTime(d) ?? (d as Time));
    return [
      {
        id: 'equity',
        label: 'Equity ($1)',
        kind: 'area',
        priceScaleId: 'right',
        data: toLinePoints(times, bt.equityCurve.map((v) => Number(v.toFixed(4)))),
        lineColor: t.pos,
        topColor: theme === 'dark' ? 'rgba(18,184,134,0.18)' : 'rgba(11,122,75,0.14)',
        bottomColor: 'rgba(18,184,134,0.0)',
        lineWidth: 2,
        priceFormat: { type: 'custom', formatter: (v: number) => fmtNum(v, 2), minMove: 0.001 },
        valueFormatter: (v) => fmtNum(v, 3),
      },
      {
        id: 'position',
        label: 'Pos',
        kind: 'histogram',
        priceScaleId: 'left',
        data: bt.positions.map((pos, i) => ({
          time: times[i],
          value: pos,
          color: pos > 0
            ? (theme === 'dark' ? 'rgba(18,184,134,0.28)' : 'rgba(11,122,75,0.22)')
            : pos < 0
              ? (theme === 'dark' ? 'rgba(240,68,82,0.28)' : 'rgba(201,42,62,0.22)')
              : 'transparent',
        })),
        valueFormatter: (v) => (v > 0 ? '+1 LONG' : v < 0 ? '-1 SHORT' : 'FLAT'),
      },
    ];
  }, [analysis, activeBacktest, diagTab, theme, t]);

  const matrixRows: CointMatrixRow[] = useMemo(() => {
    if (!analysis) return [];
    const eg = analysis.engleGranger;
    const joh = analysis.johansen;
    const ou = analysis.ornsteinUhlenbeck;
    const h = analysis.hurst;
    const vr5 = analysis.varianceRatio.find((r) => r.q === 5);
    const vr10 = analysis.varianceRatio.find((r) => r.q === 10);
    return [
      {
        id: 'eg',
        test: `Engle-Granger ADF (p=${eg.lagsUsed})`,
        stat: fmtNum(eg.adfStat, 3),
        crit: `${fmtNum(eg.critical5pct, 2)} (5%)`,
        status: eg.verdict,
        tone: eg.cointegrated5pct ? 'pass' : 'fail',
      },
      {
        id: 'joh0',
        test: 'Johansen Trace (r=0)',
        stat: fmtNum(joh.traceStats[0], 2),
        crit: `${fmtNum(joh.traceCrit95[0], 2)} (95%)`,
        status: `RANK ${joh.rank95}`,
        tone: joh.rank95 >= 1 ? 'pass' : 'fail',
      },
      {
        id: 'johmax',
        test: 'Johansen Max-Eig (r=0)',
        stat: fmtNum(joh.maxEigenStats[0], 2),
        crit: `${fmtNum(joh.maxCrit95[0], 2)} (95%)`,
        status: `β=${fmtNum(joh.normalizedBeta, 2)}`,
        tone: joh.maxEigenStats[0] > joh.maxCrit95[0] ? 'pass' : 'neutral',
      },
      {
        id: 'ou',
        test: 'OU Mean Reversion',
        stat: ou.halfLifeBars !== null ? `${fmtNum(ou.halfLifeBars, 1)}d` : '∞',
        crit: `κ=${fmtNum(ou.kappa, 3)}`,
        status: ou.isMeanReverting ? 'REVERTING' : 'EXPLOSIVE',
        tone: ou.isMeanReverting && (ou.halfLifeBars ?? 999) <= 45 ? 'pass' : 'warn',
      },
      {
        id: 'hurst',
        test: 'Hurst (R/S · DFA)',
        stat: `${fmtNum(h.hurstRS, 2)} · ${fmtNum(h.hurstDFA, 2)}`,
        crit: `H=${fmtNum(h.hurstComposite, 3)}`,
        status: h.regime,
        tone: h.regime === 'MEAN-REVERTING' ? 'pass' : h.regime === 'TRENDING' ? 'fail' : 'warn',
      },
      {
        id: 'vr5',
        test: 'Lo-MacKinlay VR(5)',
        stat: vr5 ? `${fmtNum(vr5.vr, 2)} (Z=${fmtNum(vr5.zStatRobust, 2)})` : '—',
        crit: vr10 ? `VR(10)=${fmtNum(vr10.vr, 2)}` : '±1.96',
        status: vr5 ? (vr5.significant5pct ? 'SIG 5%' : 'RANDOM') : '—',
        tone: vr5?.significant5pct ? (vr5.vr < 1 ? 'pass' : 'warn') : 'neutral',
      },
    ];
  }, [analysis]);

  const matrixCols: DataTableColumn<CointMatrixRow>[] = [
    { key: 'test', header: 'Test', render: (r) => <span className="text-[var(--text-primary)]">{r.test}</span> },
    { key: 'stat', header: 'Stat', align: 'right', render: (r) => r.stat },
    { key: 'crit', header: 'Ref', align: 'right', render: (r) => <span className="text-[var(--text-muted)]">{r.crit}</span> },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (r) => <StatusPill tone={r.tone}>{r.status}</StatusPill>,
    },
  ];

  const breakCols: DataTableColumn<StructuralBreakPoint>[] = [
    { key: 'date', header: 'Date', render: (b) => b.date },
    { key: 'fstat', header: 'Sup-F', align: 'right', render: (b) => fmtNum(b.fStat, 1) },
    {
      key: 'betas',
      header: 'Pre → Post β',
      align: 'right',
      render: (b) => `${fmtNum(b.preBeta, 2)} → ${fmtNum(b.postBeta, 2)}`,
    },
    {
      key: 'sig',
      header: 'Sig',
      align: 'right',
      render: (b) => (
        <StatusPill tone={b.significant5pct ? 'fail' : 'neutral'}>
          {b.significant5pct ? 'BREAK 5%' : 'OK'}
        </StatusPill>
      ),
    },
  ];

  const tradeCols: DataTableColumn<PairsTradeRecord>[] = [
    {
      key: 'dates',
      header: 'Entry → Exit',
      render: (tr) => `${tr.entryDate.slice(2)} → ${tr.exitDate.slice(2)}`,
    },
    {
      key: 'side',
      header: 'Side',
      render: (tr) => (
        <span className={tr.side === 'LONG SPREAD' ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>
          {tr.side === 'LONG SPREAD' ? 'LONG' : 'SHORT'}
        </span>
      ),
    },
    {
      key: 'ret',
      header: 'Net %',
      align: 'right',
      render: (tr) => (
        <span className={tr.netReturn >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>
          {fmtPct(tr.netReturn, 2, true)}
        </span>
      ),
    },
    {
      key: 'bars',
      header: 'Hold',
      align: 'right',
      render: (tr) => `${tr.barsHeld}d`,
    },
  ];

  const equations: EquationItem[] = [
    {
      label: 'Engle-Granger Residual ADF & MacKinnon (2010)',
      latex: 'y_t = \\alpha + \\beta x_t + u_t,\\qquad \\Delta u_t = \\gamma u_{t-1} + \\sum_{j=1}^p \\phi_j \\Delta u_{t-j} + \\varepsilon_t',
      value: analysis ? `ADF=${fmtNum(analysis.engleGranger.adfStat, 2)} vs ${fmtNum(analysis.engleGranger.critical5pct, 2)}` : '—',
    },
    {
      label: 'Johansen Trace Statistic & Cholesky Whitening',
      latex: '\\lambda_{\\mathrm{trace}}(r) = -T \\sum_{i=r+1}^k \\ln(1 - \\hat{\\lambda}_i),\\quad M = L^{-1} S_{10} S_{00}^{-1} S_{01} L^{-\\top}',
      value: analysis ? `Trace(0)=${fmtNum(analysis.johansen.traceStats[0], 1)} · Rank ${analysis.johansen.rank95}` : '—',
    },
    {
      label: 'Ornstein-Uhlenbeck Half-Life',
      latex: '\\Delta s_t = c + \\theta s_{t-1} + \\eta_t,\\qquad t_{1/2} = \\frac{\\ln 2}{-\\ln(1 + \\theta)}',
      value: analysis?.ornsteinUhlenbeck.halfLifeBars !== null && analysis?.ornsteinUhlenbeck.halfLifeBars !== undefined
        ? `${fmtNum(analysis.ornsteinUhlenbeck.halfLifeBars, 1)} bars`
        : '∞',
    },
    {
      label: 'State-Space Kalman Filter with Joseph Covariance',
      latex: 'P_{t|t} = (I - K_t F_t) P_{t|t-1} (I - K_t F_t)^\\top + R_t K_t K_t^\\top,\\quad z_t = \\frac{e_t}{\\sqrt{F_t P_{t|t-1} F_t^\\top + R_t}}',
      value: analysis ? `β=${fmtNum(analysis.kalman.latestBeta, 3)} ± ${fmtNum(analysis.kalman.latestBetaStd, 3)}` : '—',
    },
    {
      label: 'Lo-MacKinlay Variance Ratio & Hurst Exponent',
      latex: '\\mathrm{VR}(q) = \\frac{\\sigma^2_c(q)}{\\sigma^2_a(1)},\\qquad Z^*(q) = \\frac{\\sqrt{n}\\,(\\mathrm{VR}(q) - 1)}{\\sqrt{\\theta(q)}}',
      value: analysis ? `H=${fmtNum(analysis.hurst.hurstComposite, 3)} (${analysis.hurst.regime})` : '—',
    },
  ];

  const handleLeg2Submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = leg2Draft.trim().toUpperCase();
    if (clean) setPairsLeg2(clean);
  };

  return (
    <div className="flex flex-col min-w-0 bg-[var(--bg-seam)] gap-px" data-testid="pairs-workspace">
      {/* Top Control Ribbon */}
      <div className="bg-[var(--bg-elevated)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Leg 1 <strong className="text-[var(--text-primary)]">{symbol}</strong>
          </span>
          <span className="text-[var(--text-muted)] font-mono text-[10px]">vs</span>
          <form onSubmit={handleLeg2Submit} className="flex items-center gap-1">
            <input
              type="text"
              value={leg2Draft}
              onChange={(e) => setLeg2Draft(e.target.value.toUpperCase())}
              aria-label="Pair Leg 2 ticker"
              placeholder="Leg 2 (e.g. AMD)"
              className="num h-[22px] w-28 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            <button
              type="submit"
              className="h-[22px] px-2 rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] font-mono text-[10px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer transition-colors"
            >
              PAIR
            </button>
          </form>

          <div className="hidden lg:flex items-center gap-1">
            {QUICK_PAIRS.map(([l1, l2]) => {
              const active = symbol === l1 && pairsLeg2 === l2;
              return (
                <button
                  key={`${l1}-${l2}`}
                  type="button"
                  onClick={() => applyCompoundNav({ symbol: l1, pairsLeg2: l2, workspace: 'PAIRS' })}
                  className={`h-[20px] px-1.5 rounded-[2px] border font-mono text-[9px] cursor-pointer transition-colors ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {l1}/{l2}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <SegmentedControl
            size="xs"
            ariaLabel="Price basis"
            value={pairsBasis}
            onChange={(b) => setPairsBasis(b as PairBasis)}
            options={[
              { value: 'log', label: 'LOG' },
              { value: 'level', label: 'LEVEL' },
            ]}
          />

          <SegmentedControl
            size="xs"
            ariaLabel="Spread signal engine"
            value={pairsEngine}
            onChange={(e) => setPairsEngine(e as PairEngineMode)}
            options={[
              { value: 'kalman', label: 'KALMAN' },
              { value: 'rolling_ols', label: 'ROLL OLS' },
            ]}
          />

          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">δ</span>
            <select
              value={String(pairsKalmanDelta)}
              onChange={(e) => setPairsKalmanDelta(Number(e.target.value))}
              aria-label="Kalman process noise delta"
              className="num h-[22px] rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            >
              <option value="0.00001">1e-5</option>
              <option value="0.0001">1e-4</option>
              <option value="0.0005">5e-4</option>
              <option value="0.002">2e-3</option>
            </select>
          </label>

          <button
            type="button"
            onClick={() => {
              const spot = history.meta.regularMarketPrice || history.bars.at(-1)?.splitAdjClose || 0;
              openLogTradeModal({
                symbol,
                direction: 'LONG',
                assetClass: 'PAIR',
                quantity: 100,
                entryPrice: spot > 0 ? Number(spot.toFixed(2)) : undefined,
                sourceWorkspace: 'PAIRS',
                headlineNote: `Pair ${symbol}/${pairsLeg2} (${pairsEngine})`,
                tags: ['pairs', 'stat-arb'],
              });
            }}
            className="h-[22px] rounded-[2px] border border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] px-2 text-[10px] font-mono font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] cursor-pointer whitespace-nowrap transition-colors"
            title="Log pair trade in BLOTTER with frozen entry snapshot"
          >
            Log Pair → BLOTTER
          </button>

          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">Zin</span>
            <input
              type="number"
              min={0.5}
              max={4}
              step={0.1}
              value={pairsEntryZ}
              onChange={(e) => updatePairsBacktestConfig({ entryZ: Number(e.target.value) })}
              aria-label="Entry Z threshold"
              className="num h-[22px] w-11 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">Zout</span>
            <input
              type="number"
              min={0}
              max={1.5}
              step={0.05}
              value={pairsExitZ}
              onChange={(e) => updatePairsBacktestConfig({ exitZ: Number(e.target.value) })}
              aria-label="Exit Z threshold"
              className="num h-[22px] w-11 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-[var(--text-muted)]">Stop</span>
            <input
              type="number"
              min={2}
              max={7}
              step={0.2}
              value={pairsStopZ}
              onChange={(e) => updatePairsBacktestConfig({ stopZ: Number(e.target.value) })}
              aria-label="Stop Z threshold"
              className="num h-[22px] w-11 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-1 text-[var(--text-primary)]"
            />
          </label>
        </div>
      </div>

      {pairsLeg2Loading && !analysis ? (
        <TerminalSkeleton label={`Loading aligned history for ${symbol} vs ${pairsLeg2}`} />
      ) : pairsLeg2Error && !analysis ? (
        <div className="bg-[var(--bg-panel)] p-6 text-center font-mono text-xs text-[var(--neg)]">
          Unable to load Leg 2 ({pairsLeg2}): {pairsLeg2Error}
        </div>
      ) : (
        <>
          {/* 6-Cell Hairline KpiStrip */}
          <KpiStrip>
            <KpiCell
              label="EG ADF / VERDICT"
              value={analysis ? `${fmtNum(analysis.engleGranger.adfStat, 2)} · ${analysis.engleGranger.cointegrated5pct ? 'COINT' : 'NO COINT'}` : '—'}
              tone={analysis?.engleGranger.cointegrated5pct ? 'pos' : 'neg'}
              sub={analysis ? `5% crit ${fmtNum(analysis.engleGranger.critical5pct, 2)} (N=${analysis.aligned.nObs})` : undefined}
            />
            <KpiCell
              label="JOHANSEN RANK"
              value={analysis ? `r = ${analysis.johansen.rank95}` : '—'}
              tone={(analysis?.johansen.rank95 ?? 0) >= 1 ? 'pos' : 'warn'}
              sub={analysis ? `Trace(0) ${fmtNum(analysis.johansen.traceStats[0], 1)} / ${fmtNum(analysis.johansen.traceCrit95[0], 1)}` : undefined}
            />
            <KpiCell
              label="OU HALF-LIFE"
              value={
                analysis?.ornsteinUhlenbeck.halfLifeBars !== null && analysis?.ornsteinUhlenbeck.halfLifeBars !== undefined
                  ? `${fmtNum(analysis.ornsteinUhlenbeck.halfLifeBars, 1)}d`
                  : 'Non-Rev'
              }
              tone={
                analysis?.ornsteinUhlenbeck.isMeanReverting && (analysis.ornsteinUhlenbeck.halfLifeBars ?? 999) <= 45
                  ? 'pos'
                  : 'warn'
              }
              sub={analysis ? `κ=${fmtNum(analysis.ornsteinUhlenbeck.kappa, 3)}` : undefined}
            />
            <KpiCell
              label="KALMAN BETA"
              value={analysis ? `${fmtNum(analysis.kalman.latestBeta, 3)} ± ${fmtNum(analysis.kalman.latestBetaStd, 3)}` : '—'}
              tone="accent"
              sub={analysis ? `Static OLS ${fmtNum(analysis.engleGranger.beta, 3)}` : undefined}
            />
            <KpiCell
              label="HURST REGIME"
              value={analysis ? `${fmtNum(analysis.hurst.hurstComposite, 3)} · ${analysis.hurst.regime}` : '—'}
              tone={
                analysis?.hurst.regime === 'MEAN-REVERTING'
                  ? 'pos'
                  : analysis?.hurst.regime === 'TRENDING'
                    ? 'neg'
                    : 'warn'
              }
              sub={analysis ? `R/S ${fmtNum(analysis.hurst.hurstRS, 2)} · DFA ${fmtNum(analysis.hurst.hurstDFA, 2)}` : undefined}
            />
            <KpiCell
              label="SPREAD SHARPE / RET"
              value={activeBacktest ? `${fmtNum(activeBacktest.sharpe, 2)} / ${fmtPct(activeBacktest.totalReturn, 1, true)}` : '—'}
              tone={(activeBacktest?.totalReturn ?? 0) >= 0 ? 'pos' : 'neg'}
              sub={activeBacktest ? `${activeBacktest.tradeCount} trades · MaxDD ${fmtPct(activeBacktest.maxDrawdown, 1)}` : undefined}
            />
          </KpiStrip>

          {/* Main Asymmetric Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
            {/* Left Column (8 cols): Hero Pair Paths, paired Z-Score/Beta, Stability Diagnostics */}
            <div className="lg:col-span-8 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
              <TerminalPanel
                title={`Aligned Pair Paths (${symbol} vs ${pairsLeg2})`}
                subtitle={`Rebased = 100 · Basis: ${pairsBasis.toUpperCase()} · N=${analysis?.aligned.nObs ?? 0}`}
                noPadding
              >
                <LightweightChart
                  series={rebasedSeries}
                  verticalLines={breakVerticalLines}
                  height={310}
                  syncGroup={MASTER_SYNC_GROUP}
                  theme={theme}
                  dataKey={`${symbol}|${pairsLeg2}|${pairsBasis}|rebased`}
                  testId="pairs-rebased-chart"
                  exportTitle="Aligned Pair Paths"
                />
              </TerminalPanel>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--bg-seam)]">
                <TerminalPanel
                  title="Spread Z-Score"
                  subtitle={pairsEngine === 'kalman' ? 'Kalman Ex-Ante' : 'Rolling 63d OLS'}
                  noPadding
                >
                  <LightweightChart
                    series={zscoreSeries}
                    height={250}
                    syncGroup={MASTER_SYNC_GROUP}
                    theme={theme}
                    dataKey={`${symbol}|${pairsLeg2}|${pairsBasis}|${pairsEngine}|zscore`}
                    testId="pairs-zscore-chart"
                    exportTitle="Spread Z-Score"
                  />
                </TerminalPanel>

                <TerminalPanel
                  title="Hedge Ratio (β)"
                  subtitle="Kalman ±1SD vs 63d OLS"
                  noPadding
                >
                  <LightweightChart
                    series={betaSeries}
                    height={250}
                    syncGroup={MASTER_SYNC_GROUP}
                    theme={theme}
                    dataKey={`${symbol}|${pairsLeg2}|${pairsBasis}|beta`}
                    testId="pairs-beta-chart"
                    exportTitle="Hedge Ratio Beta"
                  />
                </TerminalPanel>
              </div>

              <TerminalPanel
                title="Stability & Equity Diagnostics"
                right={
                  <SegmentedControl
                    size="xs"
                    ariaLabel="Diagnostic pane view"
                    value={diagTab}
                    onChange={(v) => setDiagTab(v as DiagTab)}
                    options={[
                      { value: 'cusum', label: 'CUSUM & 5% BOUNDS' },
                      { value: 'hurst', label: 'ROLLING HURST (126D)' },
                      { value: 'equity', label: 'SPREAD EQUITY CURVE' },
                    ]}
                  />
                }
                noPadding
              >
                <LightweightChart
                  series={diagSeries}
                  height={240}
                  syncGroup={MASTER_SYNC_GROUP}
                  theme={theme}
                  dataKey={`${symbol}|${pairsLeg2}|${pairsBasis}|${pairsEngine}|${diagTab}`}
                  leftAxisLabel={diagTab === 'equity' ? 'Pos' : undefined}
                  testId="pairs-diag-chart"
                  exportTitle="Pairs Diagnostics"
                />
              </TerminalPanel>
            </div>

            {/* Right Column (4 cols): Econometric Matrix, Breaks & Trade Log */}
            <div className="lg:col-span-4 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
              <TerminalPanel
                title="Cointegration & Mean-Reversion Matrix"
                subtitle="MacKinnon (2010) / Osterwald-Lenum"
                noPadding
              >
                <DataTable
                  columns={matrixCols}
                  rows={matrixRows}
                  rowKey={(r) => r.id}
                />
              </TerminalPanel>

              <TerminalPanel
                title="Structural Breaks (Andrews Sup-F & BDE CUSUM)"
                subtitle={`5% crit ${analysis?.structuralBreaks.critical5pct ?? 11.79} · Max ${fmtNum(analysis?.structuralBreaks.maxSupF ?? 0, 1)}`}
                right={
                  analysis ? (
                    <StatusPill tone={analysis.cusum.cusumBreached || analysis.cusum.cusumSqBreached ? 'fail' : 'pass'}>
                      {analysis.cusum.cusumBreached
                        ? 'CUSUM BREACH'
                        : analysis.cusum.cusumSqBreached
                          ? 'CUSUMSQ BREACH'
                          : 'CUSUM STABLE'}
                    </StatusPill>
                  ) : undefined
                }
                noPadding
              >
                <DataTable
                  columns={breakCols}
                  rows={analysis?.structuralBreaks.breaks ?? []}
                  rowKey={(b) => `${b.index}-${b.date}`}
                  emptyMessage="No significant structural breaks detected."
                />
              </TerminalPanel>

              <TerminalPanel
                title="Spread Backtest & Trade Log"
                subtitle={
                  activeBacktest
                    ? `Win ${fmtPct(activeBacktest.winRate, 0)} · Avg ${fmtNum(activeBacktest.avgHoldingDays, 1)}d · Cost ${fmtPct(activeBacktest.totalCostDrag, 2)}`
                    : 'Zero look-ahead execution'
                }
                noPadding
              >
                <DataTable
                  columns={tradeCols}
                  rows={[...(activeBacktest?.trades ?? [])].reverse().slice(0, 30)}
                  rowKey={(tr) => `${tr.entryIndex}-${tr.exitIndex}`}
                  maxHeight="260px"
                  emptyMessage="No completed spread trades under current thresholds."
                />
              </TerminalPanel>
            </div>
          </div>

          <EquationDrawer
            title="Cointegration, State-Space Kalman, Hurst & Variance Ratio Equations"
            equations={equations}
          />
        </>
      )}
    </div>
  );
};
