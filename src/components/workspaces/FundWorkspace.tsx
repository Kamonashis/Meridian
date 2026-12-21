import React, { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { EquationItem, FundamentalsResponse, HistoryResponse, ThemeMode } from '../../lib/quant/types';
import { SyncedChart } from '../charts/SyncedChart';
import { KpiStrip, Panel, ToggleChip } from '../terminal/Panel';
import { EquationDrawer } from '../terminal/EquationDrawer';
import { DataBadge } from '../terminal/DataBadge';
import { EarningsCalibrationStrip } from '../terminal/EarningsCalibrationStrip';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { baseAxisStyle, baseTooltipStyle, fmtCompact, fmtNum, fmtPct, getChartPalette } from '../../lib/format';

interface FundWorkspaceProps {
  fundamentals: FundamentalsResponse | null;
  fundamentalsLoading: boolean;
  history: HistoryResponse;
  theme: ThemeMode;
}

type MultipleKey = 'pe' | 'evEbitda' | 'ps' | 'fcfYield' | 'roe' | 'debtEq';

export const FundWorkspace: React.FC<FundWorkspaceProps> = ({
  fundamentals,
  fundamentalsLoading,
  history,
  theme,
}) => {
  const [metric, setMetric] = useState<MultipleKey>('pe');
  const quantContext = useQuantStore((s) => s.quantContext);
  const p = getChartPalette(theme);
  const axis = baseAxisStyle(theme);
  const tooltip = baseTooltipStyle(theme);

  const pitData = useMemo(() => {
    const bars = history.bars;
    const dates = bars.map((b) => b.time.slice(0, 10));
    const closes = bars.map((b) => b.splitAdjClose);
    const quarters = fundamentals?.quarterly ?? [];

    // Align stepped PIT metric onto daily price axis strictly by announcementDate
    const stepped: (number | null)[] = new Array(bars.length).fill(null);
    let qIdx = -1;
    for (let i = 0; i < bars.length; i++) {
      const dt = dates[i];
      while (qIdx + 1 < quarters.length && quarters[qIdx + 1].announcementDate <= dt) {
        qIdx++;
      }
      if (qIdx >= 0) {
        const q = quarters[qIdx];
        const shares = q.sharesOutstanding ?? 0;
        const mktCap = shares > 0 ? closes[i] * shares : (fundamentals?.summary.marketCap ?? null);
        const debt = q.totalDebt ?? 0;
        const cash = q.cashAndEquivalents ?? 0;
        const ev = mktCap !== null ? mktCap + debt - cash : null;
        // Annualize single-quarter flow metrics (×4) for consistent multiple overlay
        const ttmEps = q.dilutedEPS !== null ? q.dilutedEPS * 4 : null;
        const ttmRev = q.revenue !== null ? q.revenue * 4 : null;
        const ttmEbitda = q.ebitda !== null ? q.ebitda * 4 : null;
        const ttmFcf = q.freeCashFlow !== null ? q.freeCashFlow * 4 : null;
        const ttmNi = q.netIncome !== null ? q.netIncome * 4 : null;

        let val: number | null = null;
        switch (metric) {
          case 'pe':
            val = ttmEps && ttmEps > 0 ? closes[i] / ttmEps : null;
            break;
          case 'evEbitda':
            val = ev !== null && ttmEbitda && ttmEbitda > 0 ? ev / ttmEbitda : null;
            break;
          case 'ps':
            val = mktCap !== null && ttmRev && ttmRev > 0 ? mktCap / ttmRev : null;
            break;
          case 'fcfYield':
            val = mktCap !== null && mktCap > 0 && ttmFcf !== null ? (ttmFcf / mktCap) * 100 : null;
            break;
          case 'roe':
            val = q.stockholdersEquity && q.stockholdersEquity > 0 && ttmNi !== null ? (ttmNi / q.stockholdersEquity) * 100 : null;
            break;
          case 'debtEq':
            val = q.stockholdersEquity && q.stockholdersEquity > 0 && q.totalDebt !== null ? q.totalDebt / q.stockholdersEquity : null;
            break;
        }
        stepped[i] = val !== null && Number.isFinite(val) && Math.abs(val) < 500 ? Number(val.toFixed(2)) : null;
      }
    }

    // Post-earnings 1d and 5d drift
    const driftRows = (fundamentals?.earningsHistory ?? []).map((eh) => {
      const idx = dates.findIndex((d) => d >= eh.announcementDate);
      let d1: number | null = null;
      let d5: number | null = null;
      if (idx > 0 && idx < closes.length) {
        d1 = closes[idx] / closes[idx - 1] - 1;
      }
      if (idx > 0 && idx + 5 < closes.length) {
        d5 = closes[idx + 5] / closes[idx - 1] - 1;
      }
      return { ...eh, drift1d: d1, drift5d: d5 };
    });

    return { dates, closes, stepped, driftRows };
  }, [history.bars, fundamentals, metric]);

  const metricMeta: Record<MultipleKey, { label: string; suffix: string }> = {
    pe: { label: 'Stepped P/E (Ann.)', suffix: '×' },
    evEbitda: { label: 'EV / EBITDA (Ann.)', suffix: '×' },
    ps: { label: 'Price / Sales (Ann.)', suffix: '×' },
    fcfYield: { label: 'FCF Yield (%)', suffix: '%' },
    roe: { label: 'ROE (Ann. %)', suffix: '%' },
    debtEq: { label: 'Debt / Equity', suffix: '×' },
  };

  const overlayOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 56, right: 54, top: 38, bottom: 48 },
    xAxis: { type: 'category', data: pitData.dates, ...axis },
    yAxis: [
      { type: 'value', scale: true, name: 'Price', nameTextStyle: { color: p.amber, fontSize: 9 }, ...axis },
      {
        type: 'value',
        scale: true,
        name: metricMeta[metric].suffix,
        nameTextStyle: { color: p.cyan, fontSize: 9 },
        ...axis,
        splitLine: { show: false },
      },
    ],
    dataZoom: [
      { type: 'inside', start: 0, end: 100 },
      { type: 'slider', height: 15, bottom: 4, borderColor: p.border },
    ],
    series: [
      { name: history.meta.symbol, type: 'line', yAxisIndex: 0, data: pitData.closes, showSymbol: false, lineStyle: { color: p.amber, width: 1.5 } },
      {
        name: metricMeta[metric].label,
        type: 'line',
        step: 'end',
        yAxisIndex: 1,
        data: pitData.stepped,
        showSymbol: false,
        lineStyle: { color: p.cyan, width: 1.7 },
      },
    ],
  }), [pitData, metric, history.meta.symbol, p, axis, tooltip]);

  const earnOption = useMemo<EChartsCoreOption>(() => ({
    animation: false,
    legend: { top: 2, left: 8, textStyle: { color: p.text, fontSize: 10, fontFamily: 'JetBrains Mono, monospace' } },
    tooltip: { ...tooltip, trigger: 'axis' },
    grid: { left: 48, right: 16, top: 28, bottom: 24 },
    xAxis: { type: 'category', data: pitData.driftRows.map((r) => r.quarter), ...axis },
    yAxis: { type: 'value', ...axis, splitNumber: 3 },
    series: [
      { name: 'Estimate EPS', type: 'bar', data: pitData.driftRows.map((r) => r.epsEstimate), itemStyle: { color: p.slate } },
      {
        name: 'Actual EPS',
        type: 'bar',
        data: pitData.driftRows.map((r) => ({
          value: r.epsActual,
          itemStyle: { color: (r.epsActual ?? 0) >= (r.epsEstimate ?? 0) ? p.emerald : p.rose },
        })),
      },
    ],
  }), [pitData.driftRows, p, axis, tooltip]);

  if (fundamentalsLoading && !fundamentals) {
    return <div className="p-6 text-center font-mono text-xs t-text-muted">Loading point-in-time fundamentals...</div>;
  }

  const s = fundamentals?.summary;
  const equations: EquationItem[] = [
    {
      label: 'Point-in-Time Alignment Rule',
      latex: 'X^{\\mathrm{PIT}}_t = X_{q^*(t)},\\quad q^*(t) = \\max\\{q : t_{\\mathrm{ann}}(q) \\le t\\}',
      value: 'Lag +45d',
      note: 'Eliminates look-ahead bias by shifting quarterly statements to announcement or +45d filing date.',
    },
    {
      label: 'Enterprise Value / EBITDA',
      latex: '\\mathrm{EV}/\\mathrm{EBITDA} = \\frac{\\mathrm{MktCap} + \\mathrm{Debt} - \\mathrm{Cash}}{4 \\times \\mathrm{EBITDA}_q}',
      value: s?.evToEbitda ? `${fmtNum(s.evToEbitda, 1)}×` : '—',
    },
    {
      label: 'Free Cash Flow Yield',
      latex: 'Y_{\\mathrm{FCF}} = \\frac{\\mathrm{OCF} - \\mathrm{CapEx}}{\\mathrm{MktCap}}',
      value: s?.freeCashFlowYield !== null && s?.freeCashFlowYield !== undefined ? fmtPct(s.freeCashFlowYield, 2) : '—',
    },
  ];

  return (
    <div className="flex flex-col min-w-0">
      <KpiStrip
        items={[
          { label: 'Market Cap', value: fmtCompact(s?.marketCap, '$'), sub: fundamentals?.sector ?? '—' },
          { label: 'Trailing / Fwd P/E', value: `${fmtNum(s?.trailingPE, 1)} / ${fmtNum(s?.forwardPE, 1)}` },
          { label: 'EV / EBITDA', value: s?.evToEbitda ? `${fmtNum(s.evToEbitda, 1)}×` : '—', tone: 'cyan' },
          { label: 'P/S · P/B', value: `${fmtNum(s?.priceToSales, 1)} · ${fmtNum(s?.priceToBook, 1)}` },
          { label: 'FCF Yield', value: fmtPct(s?.freeCashFlowYield, 2), tone: (s?.freeCashFlowYield ?? 0) > 0 ? 'positive' : 'negative' },
          { label: 'ROE / Op Margin', value: `${fmtPct(s?.returnOnEquity, 1)} / ${fmtPct(s?.operatingMargin, 1)}` },
          { label: 'Inst. / Insider', value: `${fmtPct(s?.institutionsPercentHeld, 1)} / ${fmtPct(s?.insidersPercentHeld, 1)}` },
          { label: 'Short % Float', value: fmtPct(s?.shortPercentOfFloat, 2), sub: s?.shortRatio ? `DTC ${fmtNum(s.shortRatio, 1)}d` : undefined },
        ]}
      />

      <div className="p-2 flex flex-col gap-2">
        <Panel
          title="Point-in-Time Valuation Multiple Overlay"
          subtitle="Stepped on announcement date (PIT lag +45d where filing date omitted)"
          actions={
            <>
              <DataBadge status={fundamentals?.provenance ?? 'LIVE'} detail={fundamentals?.pitLagApplied ? 'PIT +45d' : undefined} />
              {(Object.keys(metricMeta) as MultipleKey[]).map((k) => (
                <ToggleChip key={k} active={metric === k} onClick={() => setMetric(k)}>
                  {k === 'pe' ? 'P/E' : k === 'evEbitda' ? 'EV/EBITDA' : k === 'ps' ? 'P/S' : k === 'fcfYield' ? 'FCF%' : k === 'roe' ? 'ROE%' : 'D/E'}
                </ToggleChip>
              ))}
            </>
          }
        >
          <SyncedChart option={overlayOption} height={260} syncGroup="master-sync" testId="fund-overlay-chart" />
          <EquationDrawer equations={equations} />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel title="Earnings Surprise Tracker" subtitle="Consensus estimate vs. actual reported EPS">
            <SyncedChart option={earnOption} height={210} testId="fund-earnings-chart" />
          </Panel>
          <Panel title="Post-Earnings Reaction Table" subtitle="1-day & 5-day price drift after announcement date">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2.5 py-1.5 font-medium">Quarter</th>
                    <th className="px-2.5 py-1.5 font-medium">Ann. Date</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Est / Act</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Surprise</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">1d Drift</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">5d Drift</th>
                  </tr>
                </thead>
                <tbody>
                  {pitData.driftRows.map((r) => (
                    <tr key={r.quarter} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="num px-2.5 py-1.5 t-text-secondary whitespace-nowrap">{r.quarter}</td>
                      <td className="num px-2.5 py-1.5 t-text-muted whitespace-nowrap">
                        {r.announcementDate}
                        {r.pitEstimated ? '*' : ''}
                      </td>
                      <td className="num px-2.5 py-1.5 text-right t-text whitespace-nowrap">{fmtNum(r.epsEstimate)} / {fmtNum(r.epsActual)}</td>
                      <td className={`num px-2.5 py-1.5 text-right font-semibold whitespace-nowrap ${(r.surprisePercent ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtPct(r.surprisePercent, 1, true)}
                      </td>
                      <td className={`num px-2.5 py-1.5 text-right whitespace-nowrap ${(r.drift1d ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtPct(r.drift1d, 2, true)}
                      </td>
                      <td className={`num px-2.5 py-1.5 text-right whitespace-nowrap ${(r.drift5d ?? 0) >= 0 ? 'text-[var(--accent-emerald)]' : 'text-[var(--accent-rose)]'}`}>
                        {fmtPct(r.drift5d, 2, true)}
                      </td>
                    </tr>
                  ))}
                  {pitData.driftRows.length === 0 && (
                    <tr><td colSpan={6} className="px-3 py-4 text-center t-text-muted">No quarterly earnings history available for this instrument.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel title="Quarterly Financial Statements (PIT)" subtitle="Most recent periods returned by Yahoo Finance">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b t-border t-surface-alt t-text-muted">
                    <th className="px-2.5 py-1.5 font-medium">Fiscal End</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Revenue</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">EBITDA</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Net Inc.</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">FCF</th>
                  </tr>
                </thead>
                <tbody>
                  {(fundamentals?.quarterly ?? []).slice(-6).reverse().map((q) => (
                    <tr key={q.fiscalDate} className="border-b t-border last:border-b-0 hover:bg-[var(--bg-hover)]">
                      <td className="num px-2.5 py-1.5 t-text-secondary whitespace-nowrap">{q.fiscalDate}</td>
                      <td className="num px-2.5 py-1.5 text-right t-text whitespace-nowrap">{fmtCompact(q.revenue, '$')}</td>
                      <td className="num px-2.5 py-1.5 text-right t-text whitespace-nowrap">{fmtCompact(q.ebitda, '$')}</td>
                      <td className="num px-2.5 py-1.5 text-right t-text whitespace-nowrap">{fmtCompact(q.netIncome, '$')}</td>
                      <td className="num px-2.5 py-1.5 text-right text-[var(--accent-cyan)] whitespace-nowrap">{fmtCompact(q.freeCashFlow, '$')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Corporate Actions & Ownership" subtitle={`Div Yield: ${fmtPct(s?.dividendYield, 2)} · Payout: ${fmtPct(s?.payoutRatio, 1)} · Next Earn: ${s?.nextEarningsDate ?? '—'}`}>
            <div className="grid grid-cols-2 gap-px bg-[var(--border-hairline)]">
              <div className="t-surface p-2.5">
                <div className="text-[10px] font-medium t-text-muted mb-1.5">Recent Dividends ({history.dividends.length})</div>
                <div className="flex flex-col gap-1 max-h-[140px] overflow-y-auto">
                  {history.dividends.slice(-6).reverse().map((d) => (
                    <div key={d.date} className="flex justify-between num text-[11px]">
                      <span className="t-text-muted">{d.date}</span>
                      <span className="text-[var(--accent-cyan)]">{fmtNum(d.amount, 4)}</span>
                    </div>
                  ))}
                  {history.dividends.length === 0 && <span className="text-[11px] t-text-muted">None in period</span>}
                </div>
              </div>
              <div className="t-surface p-2.5">
                <div className="text-[10px] font-medium t-text-muted mb-1.5">Stock Splits ({history.splits.length})</div>
                <div className="flex flex-col gap-1 max-h-[140px] overflow-y-auto">
                  {history.splits.slice(-6).reverse().map((sp) => (
                    <div key={sp.date} className="flex justify-between num text-[11px]">
                      <span className="t-text-muted">{sp.date}</span>
                      <span className="text-[var(--accent-amber)]">{sp.label}</span>
                    </div>
                  ))}
                  {history.splits.length === 0 && <span className="text-[11px] t-text-muted">None in period</span>}
                </div>
              </div>
            </div>
          </Panel>
        </div>

        {quantContext && (
          <EarningsCalibrationStrip
            calibration={quantContext.earningsCalibration}
            symbol={history.meta.symbol}
          />
        )}
      </div>
    </div>
  );
};
