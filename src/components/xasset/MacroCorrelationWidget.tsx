import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts';
import {
  type CorrelationMethod,
  type MacroWindow,
  computeMacroCorrelationBase,
  patchMacroCorrelationWithTicks,
} from '../../lib/quant/macro-correlation';
import type { LiveTick, MultiResponse, ThemeMode } from '../../lib/quant/types';
import { SyncedChart } from '../charts/SyncedChart';
import { Panel, ToggleChip } from '../terminal/Panel';
import { fmtNum, fmtPct } from '../../lib/format';
import {
  TERMINAL_MONO_STACK,
  TERMINAL_TOKENS,
  getDivergingHeatmapPalette,
  getTerminalXAxisDefaults,
  getRightYAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface MacroCorrelationWidgetProps {
  multi: MultiResponse | null;
  primarySymbol: string;
  liveTicks: Record<string, LiveTick>;
  theme: ThemeMode;
  loading?: boolean;
  onSelectSymbol?: (symbol: string) => void;
}

const WINDOW_OPTIONS: readonly MacroWindow[] = [30, 60, 90];

const ASSET_COLORS: Record<ThemeMode, Record<string, string>> = {
  dark: {
    TLT: '#3B82F6', // Treasuries — institutional blue
    GLD: '#E5A00D', // Gold — amber
    'DX-Y.NYB': '#A78BFA', // DXY — violet
    'CL=F': '#F04452', // Crude — crimson
    SPY: '#12B886', // Equities — emerald
  },
  light: {
    TLT: '#1D4ED8',
    GLD: '#B4690E',
    'DX-Y.NYB': '#6D28D9',
    'CL=F': '#C92A3E',
    SPY: '#0B7A4B',
  },
};

function pickCorrTextColor(val: number, theme: ThemeMode): string {
  const abs = Math.abs(val);
  if (theme === 'dark') {
    return abs >= 0.36 ? '#F8FAFC' : '#CBD5E1';
  }
  return abs >= 0.56 ? '#FFFFFF' : '#0F172A';
}

function fmtCorrSigned(val: number): string {
  if (Math.abs(val) < 0.005) return '0.00';
  const fixed = val.toFixed(2);
  return val > 0 ? `+${fixed}` : fixed;
}

const MiniSparkline: React.FC<{
  values: (number | null)[];
  color: string;
  zeroColor: string;
}> = ({ values, color, zeroColor }) => {
  const w = 68;
  const h = 22;
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length < 2) {
    return <div className="h-[22px] w-[68px] flex items-center justify-end font-mono text-[9px] text-[var(--text-muted)]">—</div>;
  }
  const n = values.length;
  const yOf = (v: number) => h - 2 - ((Math.max(-1, Math.min(1, v)) + 1) / 2) * (h - 4);
  const parts: string[] = [];
  let penDown = false;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) {
      penDown = false;
      continue;
    }
    const x = n === 1 ? w / 2 : (i / (n - 1)) * w;
    const y = yOf(v);
    parts.push(`${penDown ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`);
    penDown = true;
  }
  const zeroY = yOf(0);
  const lastVal = valid[valid.length - 1];
  const lastIdx = (() => {
    for (let i = n - 1; i >= 0; i--) if (values[i] !== null) return i;
    return n - 1;
  })();
  const dotX = n === 1 ? w / 2 : (lastIdx / (n - 1)) * w;
  const dotY = yOf(lastVal);

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" aria-hidden="true">
      <line x1={0} y1={zeroY} x2={w} y2={zeroY} stroke={zeroColor} strokeWidth={1} strokeDasharray="2 2" />
      <path d={parts.join(' ')} fill="none" stroke={color} strokeWidth={1.35} />
      <circle cx={dotX} cy={dotY} r={2} fill={color} />
    </svg>
  );
};

export const MacroCorrelationWidget: React.FC<MacroCorrelationWidgetProps> = ({
  multi,
  primarySymbol,
  liveTicks,
  theme,
  loading = false,
  onSelectSymbol,
}) => {
  const [windowDays, setWindowDays] = useState<MacroWindow>(30);
  const [method, setMethod] = useState<CorrelationMethod>('pearson');
  const [focusedSymbol, setFocusedSymbol] = useState<string | null>(null);

  const t = TERMINAL_TOKENS[theme];
  const xDefaults = useMemo(() => getTerminalXAxisDefaults(theme), [theme]);
  const yDefaults = useMemo(() => getRightYAxisDefaults(theme, 'right'), [theme]);
  const colors = ASSET_COLORS[theme];

  const macroBase = useMemo(
    () =>
      computeMacroCorrelationBase(multi, primarySymbol, {
        window: windowDays,
        method,
        deltaLookback: 21,
        sparklinePoints: 42,
      }),
    [multi, primarySymbol, windowDays, method],
  );

  const snapshot = useMemo(
    () => patchMacroCorrelationWithTicks(macroBase, liveTicks),
    [macroBase, liveTicks],
  );

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const activeFocus = useMemo(() => {
    if (!focusedSymbol || !snapshot) return null;
    return snapshot.primaryCards.some((c) => c.symbol === focusedSymbol) ? focusedSymbol : null;
  }, [focusedSymbol, snapshot]);

  const handleHeatmapReady = useCallback((inst: ECharts) => {
    inst.off('click');
    inst.on('click', (params: unknown) => {
      const snap = snapshotRef.current;
      const p = params as { value?: unknown };
      if (!Array.isArray(p.value) || p.value.length < 2 || !snap) return;
      const xIdx = Number(p.value[0]);
      const yIdx = Number(p.value[1]);
      const candidate =
        snap.nodes[xIdx] && !snap.nodes[xIdx].isPrimary
          ? snap.nodes[xIdx]
          : snap.nodes[yIdx] && !snap.nodes[yIdx].isPrimary
            ? snap.nodes[yIdx]
            : null;
      if (!candidate) return;
      setFocusedSymbol((prev) => (prev === candidate.symbol ? null : candidate.symbol));
    });
  }, []);

  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    if (!snapshot || snapshot.nodes.length < 2) return {};
    const labels = snapshot.nodes.map((n) => n.shortLabel);
    const data = snapshot.matrix.flatMap((row, y) =>
      row.map((val, x) => ({
        value: [x, y, Number(val.toFixed(3))],
        label: {
          show: true,
          color: pickCorrTextColor(val, theme),
          fontFamily: TERMINAL_MONO_STACK,
          fontSize: 10.5,
          fontWeight: x === y ? 500 : 600,
          formatter: () => {
            if (x === y) return '1.00';
            const d = snapshot.deltaMatrix[y]?.[x];
            const rho = fmtCorrSigned(val);
            if (d === null || !Number.isFinite(d) || Math.abs(d) < 0.01) return rho;
            const arrow = d > 0 ? '▲' : '▼';
            return `${rho}\n${arrow}${Math.abs(d).toFixed(2)}`;
          },
          lineHeight: 12,
        },
        itemStyle:
          activeFocus &&
          (snapshot.nodes[x].symbol === activeFocus || snapshot.nodes[y].symbol === activeFocus)
            ? { borderColor: t.accentPrimary, borderWidth: 1.5 }
            : { borderColor: t.bgPanel, borderWidth: 1 },
      })),
    );

    const bg = theme === 'dark' ? '#12151A' : '#FFFFFF';
    const border = t.borderStrong;

    return {
      animation: false,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: bg,
        borderColor: border,
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: t.textPrimary, fontFamily: TERMINAL_MONO_STACK, fontSize: 11 },
        formatter: (params: unknown) => {
          const val = (params as { value?: [number, number, number] })?.value;
          if (!Array.isArray(val) || val.length < 3) return '';
          const [x, y, rho] = val;
          const rowNode = snapshot.nodes[y];
          const colNode = snapshot.nodes[x];
          if (!rowNode || !colNode) return '';
          const delta = snapshot.deltaMatrix[y]?.[x];
          const nObs = snapshot.sampleMatrix[y]?.[x] ?? 0;
          const prev = snapshot.prevMatrix[y]?.[x];
          const rhoColor = rho >= 0.15 ? t.pos : rho <= -0.15 ? t.neg : t.textSecondary;
          const deltaColor = delta === null ? t.textMuted : delta > 0 ? t.pos : delta < 0 ? t.neg : t.textMuted;
          const deltaLine =
            x === y
              ? `<div style="color:${t.textMuted};margin-top:3px">Identity diagonal · N=${nObs}</div>`
              : `<div style="display:flex;justify-content:space-between;gap:16px;margin-top:3px"><span style="color:${t.textMuted}">1M Prior (${snapshot.window}D)</span><span>${fmtCorrSigned(prev ?? 0)}</span></div>` +
                `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textMuted}">Δ vs 1M ago</span><span style="color:${deltaColor}">${delta !== null ? fmtCorrSigned(delta) : '—'}</span></div>` +
                `<div style="display:flex;justify-content:space-between;gap:16px"><span style="color:${t.textMuted}">Sample Bars</span><span>${nObs} / ${snapshot.window}</span></div>`;
          return (
            `<div style="min-width:190px;font-family:${TERMINAL_MONO_STACK}">` +
            `<div style="font-size:10px;color:${t.textMuted};letter-spacing:0.04em;margin-bottom:4px">${rowNode.label} (${rowNode.symbol}) × ${colNode.label} (${colNode.symbol})</div>` +
            `<div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;font-weight:600">` +
            `<span style="color:${t.textSecondary}">${snapshot.window}D ρ</span>` +
            `<span style="color:${rhoColor}">${fmtCorrSigned(rho)}</span></div>` +
            deltaLine +
            `<div style="font-size:9px;color:${t.textMuted};margin-top:5px;border-top:1px solid ${t.borderSubtle};padding-top:4px">Click cell to focus trajectory</div>` +
            `</div>`
          );
        },
      },
      grid: { left: 56, right: 14, top: 10, bottom: 56 },
      xAxis: {
        type: 'category',
        data: labels,
        ...xDefaults,
        axisLabel: {
          ...xDefaults.axisLabel,
          color: t.textSecondary,
          fontSize: 10,
          fontWeight: 600,
          interval: 0,
        },
        splitArea: { show: false },
      },
      yAxis: {
        type: 'category',
        data: labels,
        inverse: true,
        ...xDefaults,
        axisLabel: {
          ...xDefaults.axisLabel,
          color: t.textSecondary,
          fontSize: 10,
          fontWeight: 600,
          interval: 0,
        },
        splitArea: { show: false },
      },
      visualMap: {
        min: -1,
        max: 1,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 160,
        text: ['+1.0 Pos', '−1.0 Inv'],
        textStyle: { color: t.textMuted, fontSize: 9, fontFamily: TERMINAL_MONO_STACK },
        inRange: { color: getDivergingHeatmapPalette(theme) },
      },
      series: [
        {
          id: 'macro-corr-heatmap',
          name: `Macro ${snapshot.window}D Corr`,
          type: 'heatmap',
          data,
        },
      ],
    };
  }, [snapshot, theme, t, xDefaults, activeFocus]);

  const rollingOption = useMemo<EChartsCoreOption>(() => {
    if (!snapshot) return {};
    const nonSelf = snapshot.primaryCards.filter(
      (c) => c.symbol.toUpperCase() !== primarySymbol.toUpperCase(),
    );
    const sliceStart = Math.max(0, snapshot.window - 1);
    const chartDates = snapshot.dates.slice(sliceStart);

    const bg = theme === 'dark' ? '#12151A' : '#FFFFFF';
    const series = nonSelf.map((card) => {
      const fullArr = snapshot.primaryRollingSeries[card.symbol] ?? [];
      const data = fullArr.slice(sliceStart).map((v) => (v === null ? null : Number(v.toFixed(3))));
      const isFocused = activeFocus === card.symbol;
      const dimmed = activeFocus !== null && !isFocused;
      return {
        id: `macro-roll-${card.symbol}`,
        name: `${card.label} (${card.shortLabel})`,
        type: 'line',
        data,
        showSymbol: false,
        smooth: false,
        lineStyle: {
          color: colors[card.symbol] ?? t.accentPrimary,
          width: isFocused ? 2.4 : dimmed ? 1 : 1.5,
          opacity: dimmed ? 0.25 : 0.95,
        },
        itemStyle: { color: colors[card.symbol] ?? t.accentPrimary },
        emphasis: { focus: 'series' },
      };
    });

    if (series.length > 0) {
      (series[0] as Record<string, unknown>).markLine = {
        silent: true,
        symbol: 'none',
        animation: false,
        label: { show: false },
        data: [
          { yAxis: 0, lineStyle: { color: t.borderStrong, width: 1.1, type: 'solid' } },
          { yAxis: 0.5, lineStyle: { color: t.splitLine, width: 1, type: 'dashed' } },
          { yAxis: -0.5, lineStyle: { color: t.splitLine, width: 1, type: 'dashed' } },
        ],
      };
    }

    return {
      animation: false,
      legend: {
        top: 2,
        left: 8,
        right: 8,
        itemWidth: 10,
        itemHeight: 2,
        textStyle: { color: t.textSecondary, fontSize: 10, fontFamily: TERMINAL_MONO_STACK },
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: bg,
        borderColor: t.borderStrong,
        borderWidth: 1,
        padding: [6, 9],
        textStyle: { color: t.textPrimary, fontFamily: TERMINAL_MONO_STACK, fontSize: 10.5 },
        valueFormatter: (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? fmtCorrSigned(v) : '—'),
      },
      grid: { left: 10, right: 44, top: 34, bottom: 22 },
      xAxis: {
        type: 'category',
        data: chartDates,
        ...xDefaults,
        boundaryGap: false,
      },
      yAxis: {
        type: 'value',
        min: -1,
        max: 1,
        interval: 0.5,
        ...yDefaults,
        axisLabel: {
          ...yDefaults.axisLabel,
          formatter: (v: number) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)),
        },
      },
      series,
    };
  }, [snapshot, primarySymbol, activeFocus, theme, t, colors, xDefaults, yDefaults]);

  const title = `Real-Time Macro Correlation Matrix (${windowDays}D Rolling)`;
  const subtitle = snapshot
    ? `${primarySymbol} vs. 5 global asset classes · ${method === 'pearson' ? 'Pearson' : 'Spearman'} · Δ vs 21d`
    : 'TLT · GLD · DX-Y.NYB · CL=F · SPY';

  return (
    <Panel
      title={title}
      subtitle={subtitle}
      noPad
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Macro correlation rolling window">
            {WINDOW_OPTIONS.map((w) => (
              <ToggleChip key={w} active={windowDays === w} onClick={() => setWindowDays(w)}>
                {w}D
              </ToggleChip>
            ))}
          </div>
          <div className="flex items-center gap-1 pr-1.5 border-r border-[var(--border-subtle)]" role="group" aria-label="Macro correlation method">
            <ToggleChip active={method === 'pearson'} onClick={() => setMethod('pearson')}>
              Pearson
            </ToggleChip>
            <ToggleChip active={method === 'spearman'} onClick={() => setMethod('spearman')}>
              Spearman
            </ToggleChip>
          </div>
          {activeFocus && (
            <ToggleChip active onClick={() => setFocusedSymbol(null)}>
              {activeFocus} ×
            </ToggleChip>
          )}
          <span
            data-testid="macro-corr-live-badge"
            className={`inline-flex items-center gap-1.5 h-[22px] px-2 rounded-[2px] border font-mono text-[9.5px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap ${
              snapshot?.isLive
                ? 'border-[var(--pos)]/50 bg-[var(--pos-soft)] text-[var(--pos)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)]'
            }`}
            title={
              snapshot?.isLive
                ? `Live WebSocket ticks patching ${snapshot.liveTickCount} of ${snapshot.nodes.length} macro legs`
                : 'End-of-day aligned closes · Toggle WS stream in top bar for live intraday updates'
            }
          >
            <span
              className={`inline-block h-[5px] w-[5px] rounded-full ${
                snapshot?.isLive ? 'bg-[var(--pos)] animate-pulse' : 'bg-[var(--text-muted)]'
              }`}
              aria-hidden="true"
            />
            {snapshot?.isLive
              ? `Live · ${snapshot.liveTickCount}/${snapshot.nodes.length}`
              : snapshot?.asOfDate
                ? `EOD · ${snapshot.asOfDate}`
                : 'EOD'}
          </span>
        </div>
      }
    >
      {!snapshot ? (
        <div className="h-[280px] flex items-center justify-center font-mono text-[11px] text-[var(--text-muted)] px-6 text-center">
          {loading
            ? 'Loading aligned macro asset-class series (TLT, GLD, DX-Y.NYB, CL=F, SPY)...'
            : 'Insufficient aligned history to compute rolling 30-day macro correlations.'}
        </div>
      ) : (
        <div className="flex flex-col min-w-0" data-testid="macro-correlation-widget">
          {/* Compact 5-Asset Class Live Readout Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-[var(--bg-seam)] border-b border-[var(--border-subtle)]">
            {snapshot.primaryCards.map((card) => {
              const isSelf = card.symbol.toUpperCase() === primarySymbol.toUpperCase();
              const isFocused = activeFocus === card.symbol;
              const accent = colors[card.symbol] ?? t.accentPrimary;
              const corrTone =
                card.corr >= 0.15
                  ? 'text-[var(--pos)]'
                  : card.corr <= -0.15
                    ? 'text-[var(--neg)]'
                    : 'text-[var(--text-secondary)]';
              const deltaTone =
                card.delta === null
                  ? 'text-[var(--text-muted)]'
                  : card.delta > 0.01
                    ? 'text-[var(--pos)]'
                    : card.delta < -0.01
                      ? 'text-[var(--neg)]'
                      : 'text-[var(--text-muted)]';

              return (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`macro-asset-card-${card.id}`}
                  aria-pressed={isFocused}
                  onClick={() => {
                    if (isSelf) return;
                    setFocusedSymbol((prev) => (prev === card.symbol ? null : card.symbol));
                  }}
                  className={`flex flex-col gap-1 px-3 py-2 text-left transition-colors min-w-0 ${
                    isSelf ? 'cursor-default' : 'cursor-pointer hover:bg-[var(--bg-hover)]'
                  } ${
                    isFocused
                      ? 'bg-[var(--bg-active)] ring-1 ring-inset ring-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)]/45'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-block h-[7px] w-[7px] rounded-[1px] shrink-0"
                        style={{ backgroundColor: accent }}
                        aria-hidden="true"
                      />
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-primary)] truncate">
                        {card.label}
                      </span>
                      <span className="font-mono text-[9px] text-[var(--text-muted)] truncate">
                        {card.symbol}
                      </span>
                    </div>
                    {card.isLiveTick && (
                      <span className="inline-block h-[5px] w-[5px] rounded-full bg-[var(--pos)] shrink-0" title="Receiving live WebSocket ticks" />
                    )}
                  </div>

                  <div className="flex items-end justify-between gap-2 min-w-0">
                    <div className="flex flex-col min-w-0">
                      <span className={`font-mono tabular-nums text-[15px] font-semibold leading-tight ${corrTone}`}>
                        {fmtCorrSigned(card.corr)}
                      </span>
                      <span className={`font-mono tabular-nums text-[9.5px] leading-tight ${deltaTone}`}>
                        {isSelf
                          ? 'PRIMARY'
                          : card.delta !== null
                            ? `${card.delta >= 0 ? '▲' : '▼'} ${Math.abs(card.delta).toFixed(2)} vs 1M`
                            : `${card.strength}`}
                      </span>
                    </div>
                    <MiniSparkline
                      values={card.sparkline}
                      color={accent}
                      zeroColor={t.borderStrong}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-0.5 border-t border-[var(--border-subtle)]/70 font-mono tabular-nums text-[9.5px]">
                    <span className="text-[var(--text-secondary)]">
                      {card.livePrice !== null ? fmtNum(card.livePrice, 2) : '—'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={
                          (card.dayChangePct ?? 0) >= 0
                            ? 'text-[var(--pos)]'
                            : 'text-[var(--neg)]'
                        }
                      >
                        {card.dayChangePct !== null ? fmtPct(card.dayChangePct, 2, true) : '—'}
                      </span>
                      {onSelectSymbol && !isSelf && (
                        <span
                          role="link"
                          tabIndex={0}
                          title={`Load ${card.symbol} as primary ticker`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSymbol(card.symbol);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              onSelectSymbol(card.symbol);
                            }
                          }}
                          className="text-[9px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                        >
                          ↗
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 6x6 Matrix Heatmap + Rolling N-Day Trajectory */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-[var(--bg-seam)]">
            <div className="lg:col-span-6 bg-[var(--bg-panel)] min-w-0 flex flex-col">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)] font-mono text-[9.5px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                <span>Pairwise {windowDays}D Matrix ({snapshot.nodes.length}×{snapshot.nodes.length})</span>
                <span className="tabular-nums">
                  {snapshot.strongestPos ? `+ ${snapshot.strongestPos.label} ${fmtCorrSigned(snapshot.strongestPos.value)}` : ''}
                  {snapshot.strongestPos && snapshot.strongestNeg ? ' · ' : ''}
                  {snapshot.strongestNeg ? `− ${snapshot.strongestNeg.label} ${fmtCorrSigned(snapshot.strongestNeg.value)}` : ''}
                </span>
              </div>
              <SyncedChart
                option={heatmapOption}
                height={316}
                theme={theme}
                syncGroup={false}
                onChartReady={handleHeatmapReady}
                exportTitle={`Macro ${windowDays}D Correlation Matrix — ${primarySymbol}`}
                testId="xasset-macro-matrix-chart"
              />
            </div>

            <div className="lg:col-span-6 bg-[var(--bg-panel)] min-w-0 flex flex-col">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)] font-mono text-[9.5px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                <span>Rolling {windowDays}D Correlation vs {primarySymbol}</span>
                <span className="tabular-nums">
                  {activeFocus ? `Focused: ${activeFocus}` : 'All 5 asset classes · Click card to isolate'}
                </span>
              </div>
              <SyncedChart
                option={rollingOption}
                height={316}
                theme={theme}
                syncGroup="master-sync"
                exportTitle={`Rolling ${windowDays}D Macro Correlations — ${primarySymbol}`}
                testId="xasset-macro-rolling-chart"
              />
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
};
