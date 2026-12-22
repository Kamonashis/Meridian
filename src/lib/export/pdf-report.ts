import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { QuantStoreState } from '../../stores/quant-store';
import { getConditionedReturns } from '../../stores/quant-store';
import type { ThemeMode } from '../quant/types';
import type { CapturedChart } from '../../providers/ChartRegistryProvider';
import { renderOptionToDataUrl } from '../../providers/ChartRegistryProvider';
import { computeVaRComparison, fitGPD } from '../quant/evt';
import { runVaRBacktest, runVolatilityHorserace } from '../quant/validation';
import { evaluatePortfolioShock } from '../quant/stress';
import { computeBlotterStats, computeTradeExcursion } from '../quant/blotter';
import { fmtCompact, fmtNum, fmtPct, fmtPrice } from '../format';

interface PdfPalette {
  bg: [number, number, number];
  surface: [number, number, number];
  text: [number, number, number];
  muted: [number, number, number];
  border: [number, number, number];
  accent: [number, number, number];
  accentSoft: [number, number, number];
  cyan: [number, number, number];
  emerald: [number, number, number];
  rose: [number, number, number];
}

function getPalette(mode: ThemeMode): PdfPalette {
  if (mode === 'dark') {
    return {
      bg: [9, 11, 16],
      surface: [17, 21, 30],
      text: [238, 242, 247],
      muted: [124, 135, 155],
      border: [31, 38, 54],
      accent: [245, 158, 11],
      accentSoft: [38, 29, 14],
      cyan: [6, 182, 212],
      emerald: [16, 185, 129],
      rose: [244, 63, 94],
    };
  }
  return {
    bg: [255, 255, 255],
    surface: [244, 246, 250],
    text: [15, 23, 42],
    muted: [71, 85, 105],
    border: [203, 213, 225],
    accent: [180, 83, 9],
    accentSoft: [254, 243, 199],
    cyan: [14, 116, 144],
    emerald: [4, 120, 87],
    rose: [190, 18, 60],
  };
}

function paintBackground(doc: jsPDF, p: PdfPalette): void {
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setFillColor(p.bg[0], p.bg[1], p.bg[2]);
  doc.rect(0, 0, w, h, 'F');
}

function drawHeaderBanner(
  doc: jsPDF,
  p: PdfPalette,
  title: string,
  subtitle: string,
  badge: string,
): number {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(p.surface[0], p.surface[1], p.surface[2]);
  doc.rect(12, 10, w - 24, 20, 'F');
  doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
  doc.setLineWidth(0.3);
  doc.rect(12, 10, w - 24, 20, 'S');

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(p.accent[0], p.accent[1], p.accent[2]);
  doc.text('MERIDIAN QUANT TERMINAL', 16, 16);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(p.text[0], p.text[1], p.text[2]);
  doc.text(title, 16, 23);

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
  doc.text(subtitle, 16, 27.5);

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(p.cyan[0], p.cyan[1], p.cyan[2]);
  doc.text(badge, w - 16, 16, { align: 'right' });

  return 35;
}

function drawKpiStrip(
  doc: jsPDF,
  p: PdfPalette,
  y: number,
  items: { label: string; value: string }[],
): number {
  const w = doc.internal.pageSize.getWidth();
  const inner = w - 24;
  const colW = inner / Math.max(1, items.length);
  const h = 15;

  doc.setFillColor(p.surface[0], p.surface[1], p.surface[2]);
  doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
  doc.setLineWidth(0.25);
  doc.rect(12, y, inner, h, 'FD');

  items.forEach((it, idx) => {
    const x = 12 + idx * colW;
    if (idx > 0) {
      doc.line(x, y, x, y + h);
    }
    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text(it.label.toUpperCase(), x + 2.5, y + 5);

    doc.setFont('courier', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(p.text[0], p.text[1], p.text[2]);
    doc.text(it.value, x + 2.5, y + 11.2);
  });

  return y + h + 5;
}

function drawSectionHeading(doc: jsPDF, p: PdfPalette, y: number, title: string): number {
  const w = doc.internal.pageSize.getWidth();
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(p.accent[0], p.accent[1], p.accent[2]);
  doc.text(title.toUpperCase(), 12, y);
  doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
  doc.setLineWidth(0.25);
  doc.line(12, y + 1.5, w - 12, y + 1.5);
  return y + 5.5;
}

function stampFooters(doc: jsPDF, p: PdfPalette, footnote: string): void {
  const totalPages = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
    doc.setLineWidth(0.2);
    doc.line(12, h - 13, w - 12, h - 13);

    doc.setFont('courier', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text(footnote, 12, h - 9, { maxWidth: w - 50 });
    doc.text(`Page ${i} / ${totalPages}`, w - 12, h - 9, { align: 'right' });
  }
}

function tableStyles(p: PdfPalette) {
  return {
    theme: 'grid' as const,
    styles: {
      font: 'courier',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: p.text,
      fillColor: p.bg,
      lineColor: p.border,
      lineWidth: 0.15,
    },
    headStyles: {
      font: 'courier',
      fontStyle: 'bold' as const,
      fillColor: p.surface,
      textColor: p.accent,
      lineColor: p.border,
      lineWidth: 0.2,
    },
    alternateRowStyles: {
      fillColor: p.surface,
    },
    margin: { left: 12, right: 12 },
  };
}

function buildConditioningText(state: QuantStoreState): string {
  const reg = state.regimeFilter === 'ALL' ? 'ALL' : state.regimeFilter === 0 ? 'LOW VOL' : state.regimeFilter === 1 ? 'NORMAL' : 'STRESS';
  return `Regime: ${reg} · Basis: ${state.seriesBasis} · Price: ${state.priceMode}`;
}

function buildTimestampText(): string {
  const now = new Date();
  const utc = now.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  const local = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${utc} (${local} local)`;
}

/**
 * Mode 1: Active Workspace Tear-Sheet PDF.
 * Captures mounted ECharts canvases at 2x resolution, KPI telemetry, fitted parameters, and tabular summary.
 */
export function exportActiveWorkspacePdf(
  state: QuantStoreState,
  charts: CapturedChart[],
  printTheme: ThemeMode = 'light',
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const p = getPalette(printTheme);
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  paintBackground(doc, p);

  const ctx = state.quantContext;
  const lastPrice = state.liveTicks[state.symbol]?.price ?? state.history?.meta.regularMarketPrice ?? state.history?.bars.at(-1)?.splitAdjClose ?? null;
  const currency = state.history?.meta.currency || 'USD';
  const prov = state.history?.provenance || 'LIVE';

  let y = drawHeaderBanner(
    doc,
    p,
    `${state.symbol} — ${state.workspace} Workspace Tear-Sheet`,
    `${state.range.toUpperCase()} / ${state.interval} · BM ${state.benchmark} · ${buildConditioningText(state)} · ${buildTimestampText()}`,
    `SOURCE: ${prov}`,
  );

  const latestRv = ctx?.rv21.filter((v): v is number => v !== null).at(-1) ?? null;
  y = drawKpiStrip(doc, p, y, [
    { label: 'Last Price', value: lastPrice !== null ? fmtPrice(lastPrice, currency) : '—' },
    { label: '21d RV (YZ)', value: latestRv !== null ? fmtPct(latestRv, 1) : '—' },
    { label: 'GARCH(α+β)', value: ctx ? fmtNum(ctx.garchParams.persistence, 3) : '—' },
    { label: `β (${state.benchmark})`, value: ctx?.latestBeta !== null && ctx?.latestBeta !== undefined ? fmtNum(ctx.latestBeta, 2) : '—' },
    { label: 'VRP (30d-21d)', value: ctx?.optionsTelemetry?.vrpVolPts !== null && ctx?.optionsTelemetry?.vrpVolPts !== undefined ? `${fmtNum(ctx.optionsTelemetry.vrpVolPts, 1)}v` : '—' },
  ]);

  if (charts.length > 0) {
    y = drawSectionHeading(doc, p, y, `Captured Workspace Charts (${charts.length})`);
    for (const c of charts.slice(0, 6)) {
      const aspect = c.height > 0 && c.width > 0 ? c.height / c.width : 0.42;
      const drawW = w - 24;
      const drawH = Math.min(72, Math.max(38, drawW * aspect));
      if (y + drawH + 10 > h - 18) {
        doc.addPage();
        paintBackground(doc, p);
        y = 14;
      }
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
      doc.text(c.title.slice(0, 90), 12, y + 3);
      doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
      doc.rect(12, y + 4.5, drawW, drawH, 'S');
      doc.addImage(c.dataUrl, 'PNG', 12.2, y + 4.7, drawW - 0.4, drawH - 0.4);
      y += drawH + 9;
    }
  }

  // Equations & Fitted Parameters Table
  if (ctx) {
    if (y + 38 > h - 18) {
      doc.addPage();
      paintBackground(doc, p);
      y = 14;
    }
    y = drawSectionHeading(doc, p, y, 'Fitted Model Parameters & Telemetry');
    const cond = getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter);
    const paramRows: (string | number)[][] = [
      ['GARCH(1,1) omega (ω)', fmtNum(ctx.garchParams.omega, 6), 'QMLE daily variance intercept'],
      ['GARCH(1,1) alpha (α) / beta (β)', `${fmtNum(ctx.garchParams.alpha, 4)} / ${fmtNum(ctx.garchParams.beta, 4)}`, `Persistence = ${fmtNum(ctx.garchParams.persistence, 4)}`],
      ['GARCH Long-Run Vol (ann.)', fmtPct(ctx.garchParams.longRunVol, 2), 'Unconditional sqrt(252*ω/(1-α-β))'],
      ['HAR-RV Next-Day Forecast', ctx.harRvForecast !== null ? fmtPct(ctx.harRvForecast, 2) : '—', 'Corsi (2009) D/W/M realized vol regression'],
      ['Conditioned Sample Size (N)', cond.values.length, buildConditioningText(state)],
      ['Rolling 63d β / R²', `${ctx.latestBeta !== null ? fmtNum(ctx.latestBeta, 3) : '—'} / ${ctx.latestR2 !== null ? fmtNum(ctx.latestR2, 3) : '—'}`, `vs ${ctx.benchmarkSymbol}`],
      ['Options ATM IV / γ-Flip', `${ctx.optionsTelemetry ? fmtPct(ctx.optionsTelemetry.atmIV, 1) : '—'} / ${ctx.optionsTelemetry?.zeroGammaFlip ? fmtPrice(ctx.optionsTelemetry.zeroGammaFlip, currency) : '—'}`, `Call Wall: ${ctx.optionsTelemetry?.callWall ?? '—'} · Put Wall: ${ctx.optionsTelemetry?.putWall ?? '—'}`],
    ];
    autoTable(doc, {
      startY: y,
      head: [['Parameter', 'Value', 'Specification / Notes']],
      body: paramRows,
      ...tableStyles(p),
    });
  }

  stampFooters(
    doc,
    p,
    'Methodology: Pure TypeScript quant engines · Yahoo Finance data · PIT fundamentals carry 35–60d lag when filing timestamps are unavailable · Non-institutional research output.',
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  const symSafe = state.symbol.replace(/[^A-Z0-9._-]/gi, '_');
  const filename = `meridian_${symSafe}_${state.workspace.toLowerCase()}_tearsheet_${dateStamp}.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Mode 2: 4-Page Executive Multi-Workspace Risk Dossier PDF.
 * Computes all sections directly from QuantStore without needing to visit each workspace tab.
 */
export function exportExecutiveDossierPdf(
  state: QuantStoreState,
  printTheme: ThemeMode = 'light',
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const p = getPalette(printTheme);
  const w = doc.internal.pageSize.getWidth();
  const ctx = state.quantContext;
  const currency = state.history?.meta.currency || 'USD';
  const lastPrice = state.liveTicks[state.symbol]?.price ?? state.history?.meta.regularMarketPrice ?? state.history?.bars.at(-1)?.splitAdjClose ?? null;
  const cond = ctx ? getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter) : null;
  const activeReturns = cond?.values ?? [];

  // ───────────────────── PAGE 1: Cover & Market Risk Overview ─────────────────────
  paintBackground(doc, p);
  let y = drawHeaderBanner(
    doc,
    p,
    `${state.symbol} — Executive Risk Dossier`,
    `${state.history?.meta.longName || state.symbol} · ${state.range.toUpperCase()} / ${state.interval} · BM ${state.benchmark} · ${buildTimestampText()}`,
    `PROVENANCE: ${state.history?.provenance || 'LIVE'}`,
  );

  const latestRv = ctx?.rv21.filter((v): v is number => v !== null).at(-1) ?? null;
  const regimeName = ctx?.latestRegime === 0 ? 'LOW VOL' : ctx?.latestRegime === 1 ? 'NORMAL' : ctx?.latestRegime === 2 ? 'STRESS' : '—';
  y = drawKpiStrip(doc, p, y, [
    { label: 'Spot Price', value: lastPrice !== null ? fmtPrice(lastPrice, currency) : '—' },
    { label: 'Active Regime', value: regimeName },
    { label: '21d RV (YZ)', value: latestRv !== null ? fmtPct(latestRv, 1) : '—' },
    { label: 'Rolling 63d β', value: ctx?.latestBeta !== null && ctx?.latestBeta !== undefined ? fmtNum(ctx.latestBeta, 2) : '—' },
    { label: 'Observations', value: ctx ? String(ctx.closes.length) : '0' },
  ]);

  y = drawSectionHeading(doc, p, y, 'Conditioning Context & Data Provenance');
  autoTable(doc, {
    startY: y,
    head: [['Attribute', 'Active Value']],
    body: [
      ['Security / Currency / Exchange', `${state.symbol} (${currency}) · ${state.history?.meta.exchangeName || '—'}`],
      ['Window / Bar Interval', `${state.range.toUpperCase()} · ${state.interval}`],
      ['Conditioning State', buildConditioningText(state)],
      ['Options Chain Provenance', state.options ? `${state.options.provenance} (${state.options.selectedExpiration || 'No exp'})` : 'Not loaded'],
      ['Fundamentals PIT Lag', state.fundamentals ? `Applied (35–60d conservative lag) · ${state.fundamentals.provenance}` : 'Not loaded'],
      ['STRESS Portfolio Book', `${state.portfolioPositions.length} active positions`],
    ],
    ...tableStyles(p),
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40) + 6;

  // Render hero Price + GARCH Volatility chart offscreen directly from QuantStore
  if (ctx && ctx.dates.length >= 10) {
    const heroOpt = {
      animation: false,
      grid: { left: 48, right: 48, top: 30, bottom: 26 },
      legend: { top: 4, textStyle: { fontSize: 10 } },
      xAxis: { type: 'category', data: ctx.dates.slice(-180), axisLabel: { fontSize: 9 } },
      yAxis: [
        { type: 'value', name: 'Price', scale: true, axisLabel: { fontSize: 9 } },
        { type: 'value', name: 'Vol %', scale: true, axisLabel: { fontSize: 9 } },
      ],
      series: [
        { name: `${state.symbol} Close`, type: 'line', showSymbol: false, data: ctx.closes.slice(-180), lineStyle: { width: 1.8 } },
        {
          name: 'GARCH(1,1) %',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          data: [null, ...ctx.garchVol].slice(-180).map((v) => (v !== null ? Number((v * 100).toFixed(2)) : null)),
          lineStyle: { width: 1.4, type: 'dashed' },
        },
      ],
    };
    const heroPng = renderOptionToDataUrl(heroOpt, 760, 290, printTheme);
    if (heroPng) {
      y = drawSectionHeading(doc, p, y, 'Price Trajectory & Conditional GARCH(1,1) Volatility (Trailing 180 Bars)');
      doc.setDrawColor(p.border[0], p.border[1], p.border[2]);
      doc.rect(12, y, w - 24, 72, 'S');
      doc.addImage(heroPng, 'PNG', 12.2, y + 0.2, w - 24.4, 71.6);
    }
  }

  // ───────────────────── PAGE 2: Volatility Regimes & EVT Tail Risk ─────────────────────
  doc.addPage();
  paintBackground(doc, p);
  y = drawHeaderBanner(
    doc,
    p,
    'Volatility Regimes & Extreme Value Tail Risk',
    `${state.symbol} · ${buildConditioningText(state)} · N = ${activeReturns.length}`,
    'PAGE 2 · VOL & EVT',
  );

  if (ctx) {
    y = drawSectionHeading(doc, p, y, 'GARCH(1,1) QMLE & HAR-RV Summary');
    autoTable(doc, {
      startY: y,
      head: [['Parameter', 'Estimate', 'Interpretation']],
      body: [
        ['ω (Omega)', fmtNum(ctx.garchParams.omega, 7), 'Baseline daily variance constant'],
        ['α (Shock reaction)', fmtNum(ctx.garchParams.alpha, 4), 'Immediate squared return impact'],
        ['β (Persistence)', fmtNum(ctx.garchParams.beta, 4), 'Variance autocorrelation decay'],
        ['α + β', fmtNum(ctx.garchParams.persistence, 4), ctx.garchParams.persistence < 0.99 ? 'Covariance-stationary' : 'Near-integrated (IGARCH)'],
        ['Unconditional Vol', fmtPct(ctx.garchParams.longRunVol, 2), 'Annualized long-run equilibrium'],
        ['HAR-RV Next-Day', ctx.harRvForecast !== null ? fmtPct(ctx.harRvForecast, 2) : '—', 'Daily / Weekly / Monthly cascade forecast'],
      ],
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40) + 6;

    y = drawSectionHeading(doc, p, y, '3×3 Empirical Volatility Regime Markov Transition Matrix');
    const mp = ctx.markovMatrix.probs;
    autoTable(doc, {
      startY: y,
      head: [['From \\ To', 'Low Vol (S=0)', 'Normal (S=1)', 'Stress (S=2)', 'Occupancy']],
      body: [
        ['Low Vol (S=0)', fmtPct(mp[0][0], 1), fmtPct(mp[0][1], 1), fmtPct(mp[0][2], 1), `${ctx.regimeCounts[0]} bars`],
        ['Normal (S=1)', fmtPct(mp[1][0], 1), fmtPct(mp[1][1], 1), fmtPct(mp[1][2], 1), `${ctx.regimeCounts[1]} bars`],
        ['Stress (S=2)', fmtPct(mp[2][0], 1), fmtPct(mp[2][1], 1), fmtPct(mp[2][2], 1), `${ctx.regimeCounts[2]} bars`],
      ],
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 35) + 6;
  }

  y = drawSectionHeading(doc, p, y, 'POT-GPD Tail Fit & Multi-Confidence VaR / Expected Shortfall');
  if (activeReturns.length >= 20) {
    const gpd = fitGPD(activeReturns.map((r) => -r), 0.95);
    const v95 = computeVaRComparison(activeReturns, 0.95, 0.95);
    const v99 = computeVaRComparison(activeReturns, 0.99, 0.95);
    const v995 = computeVaRComparison(activeReturns, 0.995, 0.95);
    autoTable(doc, {
      startY: y,
      head: [['Confidence', 'Historical VaR / ES', 'Parametric VaR', 'Cornish-Fisher VaR', 'EVT-GPD VaR / ES']],
      body: [
        ['95.0%', `${fmtPct(v95.historicalVaR, 2)} / ${fmtPct(v95.historicalES, 2)}`, fmtPct(v95.parametricVaR, 2), fmtPct(v95.cornishFisherVaR, 2), `${fmtPct(v95.evtVaR, 2)} / ${fmtPct(v95.evtES, 2)}`],
        ['99.0%', `${fmtPct(v99.historicalVaR, 2)} / ${fmtPct(v99.historicalES, 2)}`, fmtPct(v99.parametricVaR, 2), fmtPct(v99.cornishFisherVaR, 2), `${fmtPct(v99.evtVaR, 2)} / ${fmtPct(v99.evtES, 2)}`],
        ['99.5%', `${fmtPct(v995.historicalVaR, 2)} / ${fmtPct(v995.historicalES, 2)}`, fmtPct(v995.parametricVaR, 2), fmtPct(v995.cornishFisherVaR, 2), `${fmtPct(v995.evtVaR, 2)} / ${fmtPct(v995.evtES, 2)}`],
      ],
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 5;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text(
      `GPD Fit (PWM-MLE, 95% threshold u=${fmtPct(gpd.threshold, 2)}): shape ξ = ${fmtNum(gpd.xi, 4)}, scale β = ${fmtNum(gpd.beta, 5)}, exceedances = ${gpd.nExceed}/${gpd.nTotal}`,
      12,
      y,
    );
  } else {
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text('Insufficient conditioned returns (N < 20) to fit GPD tail model.', 12, y + 4);
  }

  // ───────────────────── PAGE 3: Model Validation & Derivatives Telemetry ─────────────────────
  doc.addPage();
  paintBackground(doc, p);
  y = drawHeaderBanner(
    doc,
    p,
    'Model Validation, Backtests & Derivatives Telemetry',
    `${state.symbol} · 99% VaR Kupiec/Christoffersen/Basel · Options Surface Summary`,
    'PAGE 3 · VAL & OPT',
  );

  y = drawSectionHeading(doc, p, y, 'Out-of-Sample 99% VaR Backtest (Kupiec POF · Christoffersen IND/CC · Basel)');
  if (activeReturns.length >= 90) {
    const bt = runVaRBacktest(activeReturns, 0.99, 250);
    autoTable(doc, {
      startY: y,
      head: [['Model', 'N', 'Breaches (Exp)', 'LR_POF (p)', 'LR_IND (p)', 'LR_CC (p)', 'Basel']],
      body: bt.map((r) => [
        r.model,
        String(r.nObs),
        `${r.breaches} (${fmtNum(r.expectedBreaches, 1)})`,
        `${fmtNum(r.lrPOF, 2)} (${fmtNum(r.pPOF, 3)})`,
        `${fmtNum(r.lrIND, 2)} (${fmtNum(r.pIND, 3)})`,
        `${fmtNum(r.lrCC, 2)} (${fmtNum(r.pCC, 3)})`,
        r.baselZone,
      ]),
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 36) + 6;
  } else {
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text('Need at least 90 conditioned returns for rolling VaR backtest.', 12, y + 4);
    y += 12;
  }

  y = drawSectionHeading(doc, p, y, '1-Day-Ahead Volatility Forecast Horserace (QLIKE / MSE / Mincer-Zarnowitz)');
  if (state.history && ctx && ctx.rawReturns.length >= 90) {
    const hr = runVolatilityHorserace(state.history.bars, ctx.rawReturns);
    autoTable(doc, {
      startY: y,
      head: [['Model', 'QLIKE (Patton)', 'MSE', 'MZ Intercept', 'MZ Slope', 'MZ R²']],
      body: hr.rows.map((r) => [
        r.model,
        fmtNum(r.qlike, 4),
        fmtNum(r.mse, 6),
        fmtNum(r.mzIntercept, 5),
        fmtNum(r.mzSlope, 3),
        fmtNum(r.mzRSquared, 3),
      ]),
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 32) + 6;
  }

  y = drawSectionHeading(doc, p, y, 'Options Surface & Dealer Gamma Telemetry');
  const optT = ctx?.optionsTelemetry;
  if (optT) {
    autoTable(doc, {
      startY: y,
      head: [['Metric', 'Live Value', 'Metric', 'Live Value']],
      body: [
        ['Selected Expiry', state.options?.selectedExpiration || '—', 'Spot / Ref Price', fmtPrice(optT.spot, currency)],
        ['ATM Implied Vol', fmtPct(optT.atmIV, 2), 'VRP (IV − 21d RV)', optT.vrpVolPts !== null ? `${fmtNum(optT.vrpVolPts, 1)} vol pts` : '—'],
        ['Zero-Gamma Flip', optT.zeroGammaFlip !== null ? fmtPrice(optT.zeroGammaFlip, currency) : '—', 'Distance to Flip', optT.distToFlipPct !== null ? fmtPct(optT.distToFlipPct, 2, true) : '—'],
        ['Call Wall', optT.callWall !== null ? fmtPrice(optT.callWall, currency) : '—', 'Put Wall', optT.putWall !== null ? fmtPrice(optT.putWall, currency) : '—'],
        ['25Δ Put-Call Skew', optT.skew25Delta !== null ? `${fmtNum(optT.skew25Delta * 100, 2)}v` : '—', 'Contracts (C/P)', `${state.options?.calls.length ?? 0} / ${state.options?.puts.length ?? 0}`],
      ],
      ...tableStyles(p),
    });
  } else {
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text('Options chain not available or not yet loaded for this symbol.', 12, y + 4);
  }

  // ───────────────────── PAGE 4: Portfolio Stress & Attribution ─────────────────────
  doc.addPage();
  paintBackground(doc, p);
  y = drawHeaderBanner(
    doc,
    p,
    'Portfolio Stress Book & Benchmark Attribution',
    `${state.portfolioPositions.length} Book Positions · Full Revaluation vs Taylor Residual`,
    'PAGE 4 · STRESS & FACTOR',
  );

  y = drawSectionHeading(doc, p, y, 'Active Equity & Options Book Positions');
  if (state.portfolioPositions.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['Kind', 'Symbol', 'Side', 'Spec', 'Qty/Cts', 'Entry', 'Mark']],
      body: state.portfolioPositions.slice(0, 16).map((pos) => [
        pos.kind,
        pos.symbol,
        pos.side,
        pos.kind === 'EQUITY' ? 'Spot' : `${pos.optionType} ${pos.strike} ${pos.expiryDate}`,
        pos.kind === 'EQUITY' ? String(pos.quantity) : String(pos.contracts),
        fmtPrice(pos.entryPrice, 'USD'),
        fmtPrice(pos.currentPrice, 'USD'),
      ]),
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40) + 6;

    const spotsMap: Record<string, number> = { ...(state.stressData?.spots ?? {}) };
    for (const pos of state.portfolioPositions) {
      if (!spotsMap[pos.symbol] || spotsMap[pos.symbol] <= 0) {
        spotsMap[pos.symbol] = pos.currentPrice > 0 ? pos.currentPrice : pos.entryPrice;
      }
    }
    const rf = state.stressData?.riskFreeRate ?? state.options?.riskFreeRate ?? 0.043;
    const scenarioRows = [
      { label: 'Mild Pullback (−5%, +2v)', globalSpotShockPct: -5, parallelIvShiftVolPts: 2, skewTiltVolPts: 1, rateShiftBps: 0, horizonDays: 1, spotVolCoupling: true, spotVolKappa: 0.8 },
      { label: 'Equity Correction (−10%, +5v)', globalSpotShockPct: -10, parallelIvShiftVolPts: 5, skewTiltVolPts: 2, rateShiftBps: 50, horizonDays: 1, spotVolCoupling: true, spotVolKappa: 0.8 },
      { label: 'Tail Crash (−20%, +15v)', globalSpotShockPct: -20, parallelIvShiftVolPts: 15, skewTiltVolPts: 5, rateShiftBps: -75, horizonDays: 5, spotVolCoupling: true, spotVolKappa: 0.8 },
      { label: 'Melt-Up Rally (+10%, −4v)', globalSpotShockPct: 10, parallelIvShiftVolPts: -4, skewTiltVolPts: 0, rateShiftBps: 25, horizonDays: 5, spotVolCoupling: false, spotVolKappa: 0.8 },
    ].map((sc) => {
      const r = evaluatePortfolioShock(state.portfolioPositions, spotsMap, rf, sc);
      return [
        sc.label,
        fmtCompact(r.baseValue),
        fmtCompact(r.fullPnL),
        fmtPct(r.fullPnLPct / 100, 2, true),
        fmtCompact(r.taylorPnL),
        fmtCompact(r.convexityResidual),
      ];
    });

    y = drawSectionHeading(doc, p, y, 'Nonlinear Full Revaluation vs Δ-Γ-ν-θ Taylor Expansion');
    autoTable(doc, {
      startY: y,
      head: [['Scenario', 'Base NAV', 'Full P&L', 'P&L %', 'Taylor P&L', 'Residual']],
      body: scenarioRows,
      ...tableStyles(p),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 36) + 6;
  } else {
    doc.setFont('courier', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(p.muted[0], p.muted[1], p.muted[2]);
    doc.text('No positions in STRESS portfolio ledger. Add positions in STRESS or STRAT to populate.', 12, y + 4);
    y += 12;
  }

  y = drawSectionHeading(doc, p, y, 'Benchmark & Market-Neutral Residual Summary');
  if (ctx) {
    autoTable(doc, {
      startY: y,
      head: [['Metric', 'Value', 'Notes']],
      body: [
        ['Benchmark Symbol', ctx.benchmarkSymbol, 'Rolling 63-day OLS regression'],
        ['Latest Beta (β)', ctx.latestBeta !== null ? fmtNum(ctx.latestBeta, 3) : '—', ctx.hasBenchmark ? 'Active benchmark aligned' : 'Benchmark history unavailable'],
        ['Latest R²', ctx.latestR2 !== null ? fmtNum(ctx.latestR2, 3) : '—', 'Explained variance share'],
        ['Last Earnings Move Ratio', ctx.earningsCalibration.impliedOverRealizedRatio !== null ? fmtNum(ctx.earningsCalibration.impliedOverRealizedRatio, 2) + 'x' : '—', 'Implied 1σ / avg realized |1d| move'],
      ],
      ...tableStyles(p),
    });
  }

  // ───────────────────── OPTIONAL PAGE 5: Analyst Commentary & Trade Blotter Summary ─────────────────────
  if (state.pinnedCopilotMemo || state.blotterTrades.length > 0) {
    doc.addPage();
    paintBackground(doc, p);
    y = drawHeaderBanner(
      doc,
      p,
      'Analyst Commentary & Trade Blotter Summary',
      `${state.blotterTrades.length} Journal Trades${state.pinnedCopilotMemo ? ` · Pinned ${state.pinnedCopilotMemo.symbol} Memo` : ''}`,
      'PAGE 5 · MEMO & BLOTTER',
    );

    if (state.pinnedCopilotMemo) {
      y = drawSectionHeading(
        doc,
        p,
        y,
        `Pinned Co-Pilot Analyst Memo (${state.pinnedCopilotMemo.symbol} · ${state.pinnedCopilotMemo.workspace})`,
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(p.text[0], p.text[1], p.text[2]);
      const wrapped = doc.splitTextToSize(state.pinnedCopilotMemo.content.slice(0, 2600), w - 24);
      doc.text(wrapped, 12, y + 2);
      y += Math.min(120, wrapped.length * 3.8 + 8);
    }

    if (state.blotterTrades.length > 0) {
      const enriched = state.blotterTrades.map((t) => computeTradeExcursion(t));
      const bStats = computeBlotterStats(enriched);
      y = drawSectionHeading(doc, p, y, 'Trade Blotter Performance Summary');
      autoTable(doc, {
        startY: y,
        head: [['Total Trades', 'Open / Closed', 'Net P&L', 'Win Rate', 'Profit Factor', 'Expectancy (R)', 'Emp. Kelly']],
        body: [[
          String(bStats.totalTrades),
          `${bStats.openCount} / ${bStats.closedCount}`,
          `$${bStats.netPnl.toFixed(0)}`,
          bStats.winRate !== null ? fmtPct(bStats.winRate, 1) : '—',
          bStats.profitFactor !== null ? fmtNum(bStats.profitFactor, 2) : '—',
          bStats.expectancyR !== null ? `${bStats.expectancyR >= 0 ? '+' : ''}${fmtNum(bStats.expectancyR, 2)}R` : '—',
          bStats.empiricalKelly !== null ? fmtPct(bStats.empiricalKelly, 1) : '—',
        ]],
        ...tableStyles(p),
      });
      y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 24) + 5;

      autoTable(doc, {
        startY: y,
        head: [['Symbol', 'Side', 'Status', 'Entry', 'Net P&L', 'R', 'MAE%', 'MFE%', 'Entry Regime']],
        body: enriched.slice(0, 12).map((e) => [
          e.trade.symbol,
          e.trade.direction,
          e.trade.status,
          `${e.trade.entryDate} @ ${fmtNum(e.trade.entryPrice, 2)}`,
          `$${e.netPnl.toFixed(0)}`,
          e.realizedR !== null ? `${e.realizedR >= 0 ? '+' : ''}${fmtNum(e.realizedR, 2)}` : '—',
          fmtPct(e.maePct, 1),
          fmtPct(e.mfePct, 1),
          e.trade.entrySnapshot.regimeLabel,
        ]),
        ...tableStyles(p),
      });
    }
  }

  stampFooters(
    doc,
    p,
    'Footnotes: All statistics computed in pure TypeScript from Yahoo Finance series · Historical crises with pre-IPO symbols apply OLS-β proxy backfilling · PIT fundamentals carry 35–60d reporting lag · Stress book marks use Black-Scholes-Merton full revaluation.',
  );

  const dateStamp = new Date().toISOString().slice(0, 10);
  const symSafe = state.symbol.replace(/[^A-Z0-9._-]/gi, '_');
  const filename = `meridian_${symSafe}_executive_risk_dossier_${dateStamp}.pdf`;
  doc.save(filename);
  return filename;
}
