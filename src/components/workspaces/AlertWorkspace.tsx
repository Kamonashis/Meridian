import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  ArrowUpRight,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { EChartsCoreOption } from 'echarts';
import type { EquationItem, ThemeMode } from '../../lib/quant/types';
import type {
  AlertRule,
  AlertRuleScope,
  AlertSeverity,
  CustomScriptOperator,
  CustomScriptParams,
  RegimeFlipDirection,
  RegimeFlipParams,
  SignalRuleType,
  TickerSignalSnapshot,
  TriggeredAlert,
  VarBreachParams,
  VarConfidence,
  VarEstimator,
  VrpDirection,
  VrpExtremeParams,
  ZeroGammaCrossParams,
  ZeroGammaDirection,
} from '../../lib/quant/signals';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { fmtNum, fmtPct } from '../../lib/format';
import { TerminalGrid, TerminalPanel } from '../ui/TerminalPanel';
import { KpiCell, KpiStrip } from '../ui/KpiStrip';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { SegmentedControl } from '../ui/SegmentedControl';
import { StatusPill, type StatusPillVariant } from '../ui/StatusPill';
import { SyncedChart } from '../charts/SyncedChart';
import { EquationDrawer } from '../terminal/EquationDrawer';
import {
  TERMINAL_TOKENS,
  buildTerminalTooltip,
  getRightYAxisDefaults,
  getTerminalChartBase,
  getTerminalXAxisDefaults,
} from '../../lib/charts/terminal-theme';

interface AlertWorkspaceProps {
  theme: ThemeMode;
}

const REGIME_SHORT: Record<0 | 1 | 2, string> = {
  0: 'LOW',
  1: 'NORM',
  2: 'STRESS',
};

const RULE_TYPE_OPTIONS: { value: SignalRuleType; label: string }[] = [
  { value: 'REGIME_FLIP', label: 'REGIME' },
  { value: 'VAR_BREACH', label: 'VAR' },
  { value: 'VRP_EXTREME', label: 'VRP' },
  { value: 'ZERO_GAMMA_CROSS', label: '0-GEX' },
  { value: 'CUSTOM_SCRIPT', label: 'SCRIPT' },
];

const SEVERITY_OPTIONS: { value: AlertSeverity; label: string }[] = [
  { value: 'CRITICAL', label: 'CRIT' },
  { value: 'WARNING', label: 'WARN' },
  { value: 'INFO', label: 'INFO' },
];

const SCOPE_OPTIONS: { value: AlertRuleScope; label: string }[] = [
  { value: 'ACTIVE_WATCHLIST', label: 'ACTIVE WL' },
  { value: 'ALL_WATCHLISTS', label: 'ALL WL' },
  { value: 'SYMBOL', label: 'SYMBOL' },
];

const CADENCE_OPTIONS: { value: 0 | 5 | 15 | 30; label: string }[] = [
  { value: 0, label: 'OFF' },
  { value: 5, label: '5M' },
  { value: 15, label: '15M' },
  { value: 30, label: '30M' },
];

const SEV_FILTER_OPTIONS: { value: 'ALL' | AlertSeverity; label: string }[] = [
  { value: 'ALL', label: 'ALL' },
  { value: 'CRITICAL', label: 'CRIT' },
  { value: 'WARNING', label: 'WARN' },
  { value: 'INFO', label: 'INFO' },
];

const TYPE_FILTER_OPTIONS: { value: 'ALL' | SignalRuleType; label: string }[] = [
  { value: 'ALL', label: 'ALL' },
  { value: 'REGIME_FLIP', label: 'REGIME' },
  { value: 'VAR_BREACH', label: 'VAR' },
  { value: 'VRP_EXTREME', label: 'VRP' },
  { value: 'ZERO_GAMMA_CROSS', label: '0-GEX' },
  { value: 'CUSTOM_SCRIPT', label: 'SCRIPT' },
];

function severityPillVariant(sev: AlertSeverity): StatusPillVariant {
  if (sev === 'CRITICAL') return 'fail';
  if (sev === 'WARNING') return 'warn';
  return 'cached';
}

function summarizeRule(rule: AlertRule): string {
  const scopeLabel =
    rule.scope === 'SYMBOL'
      ? rule.symbol || 'SYM'
      : rule.scope === 'ALL_WATCHLISTS'
        ? 'ALL WL'
        : 'ACTIVE WL';

  let detail = '';
  switch (rule.type) {
    case 'REGIME_FLIP': {
      const p = rule.params as RegimeFlipParams;
      detail = `dir=${p.direction}`;
      break;
    }
    case 'VAR_BREACH': {
      const p = rule.params as VarBreachParams;
      detail = `${(p.confidence * 100).toFixed(p.confidence === 0.995 ? 1 : 0)}% ${p.estimator === 'EVT_GPD' ? 'EVT' : 'HIST'}${p.escalateOnEsBreach ? ' +ES' : ''}`;
      break;
    }
    case 'VRP_EXTREME': {
      const p = rule.params as VrpExtremeParams;
      if (p.direction === 'ABOVE') detail = `VRP ≥ +${p.upperVolPts}v`;
      else if (p.direction === 'BELOW') detail = `VRP ≤ ${p.lowerVolPts}v`;
      else detail = `VRP ≥+${p.upperVolPts}v | ≤${p.lowerVolPts}v`;
      break;
    }
    case 'ZERO_GAMMA_CROSS': {
      const p = rule.params as ZeroGammaCrossParams;
      const prox = p.includeWallProximityPct && p.includeWallProximityPct > 0 ? ` ±${p.includeWallProximityPct}%` : '';
      detail = `${p.direction}${prox}`;
      break;
    }
    case 'CUSTOM_SCRIPT': {
      const p = rule.params as CustomScriptParams;
      detail = `${p.operator} ${p.threshold} · ${p.formula.slice(0, 26)}`;
      break;
    }
  }
  return `${scopeLabel} · ${detail} · cd=${rule.cooldownHours}h`;
}

function formatScanClock(iso: string | null): string {
  if (!iso) return 'NEVER';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toISOString().slice(11, 19)}Z`;
}

function formatAlertTime(iso: string): string {
  if (!iso) return '—';
  return iso.length >= 16 ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : iso;
}

function readNotificationPermission(): string {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'UNSUPPORTED';
  return window.Notification.permission.toUpperCase();
}

export const AlertWorkspace: React.FC<AlertWorkspaceProps> = ({ theme }) => {
  const storeApi = useQuantStoreApi();
  const {
    watchlistGroups,
    activeWatchlistGroupId,
    alertRules,
    alertFeed,
    signalSnapshots,
    alertConfig,
    scannerStatus,
    runSignalScan,
    addAlertRule,
    toggleAlertRule,
    deleteAlertRule,
    acknowledgeAlert,
    openLogTradeModal,
    acknowledgeAllAlerts,
    deleteAlert,
    clearAcknowledgedAlerts,
    setAlertConfig,
    applyCompoundNav,
    setToast,
    savedScripts,
    scriptAlertDraft,
    setScriptAlertDraft,
  } = useQuantStore(
    useShallow((s) => ({
      watchlistGroups: s.watchlistGroups,
      activeWatchlistGroupId: s.activeWatchlistGroupId,
      alertRules: s.alertRules,
      alertFeed: s.alertFeed,
      signalSnapshots: s.signalSnapshots,
      alertConfig: s.alertConfig,
      scannerStatus: s.alertScannerStatus,
      runSignalScan: s.runSignalScan,
      addAlertRule: s.addAlertRule,
      toggleAlertRule: s.toggleAlertRule,
      deleteAlertRule: s.deleteAlertRule,
      acknowledgeAlert: s.acknowledgeAlert,
      openLogTradeModal: s.openLogTradeModal,
      acknowledgeAllAlerts: s.acknowledgeAllAlerts,
      deleteAlert: s.deleteAlert,
      clearAcknowledgedAlerts: s.clearAcknowledgedAlerts,
      setAlertConfig: s.setAlertConfig,
      applyCompoundNav: s.applyCompoundNav,
      setToast: s.setToast,
      savedScripts: s.savedScripts,
      scriptAlertDraft: s.scriptAlertDraft,
      setScriptAlertDraft: s.setScriptAlertDraft,
    })),
  );

  // Alert tape filters
  const [sevFilter, setSevFilter] = useState<'ALL' | AlertSeverity>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | SignalRuleType>('ALL');
  const [symFilter, setSymFilter] = useState('');

  // Rule builder form state
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<SignalRuleType>('REGIME_FLIP');
  const [ruleScope, setRuleScope] = useState<AlertRuleScope>('ACTIVE_WATCHLIST');
  const [ruleSymbol, setRuleSymbol] = useState('AAPL');
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('WARNING');
  const [cooldownHours, setCooldownHours] = useState('24');

  // Type-specific params
  const [regimeDir, setRegimeDir] = useState<RegimeFlipDirection>('TO_STRESS');
  const [varConf, setVarConf] = useState<VarConfidence>(0.99);
  const [varEst, setVarEst] = useState<VarEstimator>('EVT_GPD');
  const [escalateEs, setEscalateEs] = useState(true);
  const [vrpDir, setVrpDir] = useState<VrpDirection>('EITHER');
  const [vrpUpper, setVrpUpper] = useState('12');
  const [vrpLower, setVrpLower] = useState('-5');
  const [gexDir, setGexDir] = useState<ZeroGammaDirection>('EITHER');
  const [wallProxPct, setWallProxPct] = useState('0');
  const [selectedScriptId, setSelectedScriptId] = useState<string>(savedScripts[0]?.id ?? '');
  const [scriptOp, setScriptOp] = useState<CustomScriptOperator>('CROSS_ABOVE');
  const [scriptThreshold, setScriptThreshold] = useState('0');

  useEffect(() => {
    if (scriptAlertDraft) {
      setRuleType('CUSTOM_SCRIPT');
      setSelectedScriptId(scriptAlertDraft.scriptId);
      setRuleName(`Script: ${scriptAlertDraft.name}`);
      setScriptAlertDraft(null);
    }
  }, [scriptAlertDraft, setScriptAlertDraft]);

  const [notifPerm, setNotifPerm] = useState<string>(() => readNotificationPermission());

  const activeGroup = useMemo(
    () => watchlistGroups.find((g) => g.id === activeWatchlistGroupId) ?? watchlistGroups[0] ?? null,
    [watchlistGroups, activeWatchlistGroupId],
  );

  const monitoredSymbols = useMemo(() => {
    const out = new Set<string>(activeGroup?.symbols ?? []);
    if (alertRules.some((r) => r.enabled && r.scope === 'ALL_WATCHLISTS')) {
      for (const g of watchlistGroups) {
        for (const s of g.symbols) out.add(s);
      }
    }
    for (const r of alertRules) {
      if (r.enabled && r.scope === 'SYMBOL' && r.symbol) {
        out.add(r.symbol.toUpperCase());
      }
    }
    return Array.from(out).slice(0, 25);
  }, [activeGroup, watchlistGroups, alertRules]);

  const snapshotRows = useMemo(() => {
    const list: TickerSignalSnapshot[] = [];
    for (const sym of monitoredSymbols) {
      const snap = signalSnapshots[sym.toUpperCase()];
      if (snap) list.push(snap);
    }
    // Also show any scanned symbol not currently in the active group
    for (const snap of Object.values(signalSnapshots)) {
      if (!list.some((x) => x.symbol === snap.symbol)) {
        list.push(snap);
      }
    }
    return list.sort((a, b) => {
      const score = (s: TickerSignalSnapshot) =>
        (s.breachedEs99 ? 8 : 0) +
        (s.breachedVar99 ? 4 : 0) +
        (s.regimeFlipped ? 2 : 0) +
        (s.zeroGammaCross !== 'NONE' ? 2 : 0) +
        (s.breachedVar95 ? 1 : 0);
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [monitoredSymbols, signalSnapshots]);

  const filteredAlerts = useMemo(() => {
    const q = symFilter.trim().toUpperCase();
    return alertFeed.filter((a) => {
      if (sevFilter !== 'ALL' && a.severity !== sevFilter) return false;
      if (typeFilter !== 'ALL' && a.ruleType !== typeFilter) return false;
      if (q && !a.symbol.toUpperCase().includes(q) && !a.headline.toUpperCase().includes(q)) return false;
      return true;
    });
  }, [alertFeed, sevFilter, typeFilter, symFilter]);

  const hitCountByRule = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of alertFeed) {
      counts.set(a.ruleId, (counts.get(a.ruleId) ?? 0) + 1);
    }
    return counts;
  }, [alertFeed]);

  // KPI aggregations
  const enabledRulesCount = alertRules.filter((r) => r.enabled).length;
  const unreadCriticalCount = alertFeed.filter((a) => !a.read && a.severity === 'CRITICAL').length;
  const regimeFlipCount = snapshotRows.filter((s) => s.regimeFlipped).length;
  const varBreachCount = snapshotRows.filter((s) => s.breachedVar99 || s.breachedVar95).length;
  const unackedCount = alertFeed.filter((a) => !a.acknowledged).length;

  // Stacked bar chart: Signal Activity Timeline
  const activityOption = useMemo<EChartsCoreOption>(() => {
    const t = TERMINAL_TOKENS[theme];
    const buckets = new Map<string, { crit: number; warn: number; info: number }>();
    for (const a of alertFeed) {
      const key = a.signalDate || a.triggeredAt.slice(0, 10);
      const cur = buckets.get(key) ?? { crit: 0, warn: 0, info: 0 };
      if (a.severity === 'CRITICAL') cur.crit += 1;
      else if (a.severity === 'WARNING') cur.warn += 1;
      else cur.info += 1;
      buckets.set(key, cur);
    }
    const sortedKeys = Array.from(buckets.keys()).sort();
    const critData = sortedKeys.map((k) => buckets.get(k)?.crit ?? 0);
    const warnData = sortedKeys.map((k) => buckets.get(k)?.warn ?? 0);
    const infoData = sortedKeys.map((k) => buckets.get(k)?.info ?? 0);

    return {
      ...getTerminalChartBase(theme),
      grid: { top: 12, left: 12, right: 38, bottom: 24, containLabel: false },
      tooltip: {
        ...getTerminalChartBase(theme).tooltip,
        confine: true,
        axisPointer: { type: 'shadow' as const },
        formatter: buildTerminalTooltip(theme, (val) => `${Number(val ?? 0)} signal${Number(val) === 1 ? '' : 's'}`),
      },
      xAxis: {
        type: 'category' as const,
        data: sortedKeys,
        ...getTerminalXAxisDefaults(theme),
      },
      yAxis: {
        type: 'value' as const,
        minInterval: 1,
        ...getRightYAxisDefaults(theme, 'right'),
      },
      series: [
        {
          name: 'CRITICAL',
          type: 'bar' as const,
          stack: 'alerts',
          barMaxWidth: 22,
          itemStyle: { color: t.neg },
          data: critData,
        },
        {
          name: 'WARNING',
          type: 'bar' as const,
          stack: 'alerts',
          barMaxWidth: 22,
          itemStyle: { color: t.warn },
          data: warnData,
        },
        {
          name: 'INFO',
          type: 'bar' as const,
          stack: 'alerts',
          barMaxWidth: 22,
          itemStyle: { color: t.series[3] },
          data: infoData,
        },
      ],
    };
  }, [alertFeed, theme]);

  // Signal Matrix columns
  const matrixColumns: DataTableColumn<TickerSignalSnapshot>[] = [
    {
      key: 'symbol',
      header: 'Symbol',
      render: (s) => (
        <button
          type="button"
          onClick={() => applyCompoundNav({ symbol: s.symbol, workspace: 'TAPE' })}
          className="font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
          title={`Inspect ${s.symbol} in TAPE`}
        >
          {s.symbol}
        </button>
      ),
    },
    {
      key: 'spot',
      header: 'Last',
      align: 'right',
      render: (s) => fmtNum(s.spot, s.spot >= 1000 ? 1 : 2),
    },
    {
      key: 'ret',
      header: '1D Ret',
      align: 'right',
      render: (s) => (
        <span className={s.dailyReturn >= 0 ? 'text-[var(--pos)]' : 'text-[var(--neg)]'}>
          {fmtPct(s.dailyReturn, 2, true)}
        </span>
      ),
    },
    {
      key: 'regime',
      header: 'Regime (Prev → Now)',
      render: (s) => {
        if (s.currentRegime === null) return <span className="text-[var(--text-muted)]">—</span>;
        const prev = s.prevRegime !== null ? REGIME_SHORT[s.prevRegime] : '—';
        const now = REGIME_SHORT[s.currentRegime];
        const tone =
          s.currentRegime === 2
            ? 'text-[var(--neg)]'
            : s.currentRegime === 0
              ? 'text-[var(--pos)]'
              : 'text-[var(--text-secondary)]';
        return (
          <button
            type="button"
            onClick={() => applyCompoundNav({ symbol: s.symbol, workspace: 'VOL' })}
            title={`Jump to ${s.symbol} VOL`}
            className="inline-flex items-center gap-1 hover:underline cursor-pointer"
          >
            <span className="text-[var(--text-muted)]">{prev}</span>
            <span className="text-[var(--text-muted)]">→</span>
            <span className={`font-semibold ${tone}`}>{now}</span>
            {s.regimeFlipped && (
              <span className="h-[5px] w-[5px] rounded-full bg-[var(--warn)]" title="Regime transition detected" />
            )}
          </button>
        );
      },
    },
    {
      key: 'var',
      header: '99% EVT VaR / Ratio',
      align: 'right',
      render: (s) => {
        if (s.var99 === null) return <span className="text-[var(--text-muted)]">—</span>;
        const ratio = s.lossToVar99Ratio;
        const breached = s.breachedVar99;
        return (
          <button
            type="button"
            onClick={() => applyCompoundNav({ symbol: s.symbol, workspace: 'EVT' })}
            title={`Jump to ${s.symbol} EVT · Hist VaR99=${s.histVar99 !== null ? fmtPct(s.histVar99, 2) : '—'}`}
            className="inline-flex items-baseline justify-end gap-1.5 hover:underline cursor-pointer"
          >
            <span className={breached ? 'text-[var(--neg)] font-semibold' : 'text-[var(--text-primary)]'}>
              -{fmtPct(s.var99, 2)}
            </span>
            <span className={`text-[10px] ${breached ? 'text-[var(--neg)]' : 'text-[var(--text-muted)]'}`}>
              {ratio !== null ? `${fmtNum(ratio, 2)}×` : '—'}
            </span>
          </button>
        );
      },
    },
    {
      key: 'vrp',
      header: 'VRP (IV−RV)',
      align: 'right',
      render: (s) => {
        if (!s.optionsAvailable || s.vrp === null) return <span className="text-[var(--text-muted)]">—</span>;
        const tone = s.vrp >= 10 ? 'text-[var(--warn)]' : s.vrp <= -5 ? 'text-[var(--series-4)]' : 'text-[var(--text-primary)]';
        return (
          <button
            type="button"
            onClick={() => applyCompoundNav({ symbol: s.symbol, workspace: 'OPT' })}
            title={`Jump to ${s.symbol} OPT · ATM IV ${s.atmIv !== null ? fmtPct(s.atmIv, 1) : '—'}`}
            className={`${tone} hover:underline cursor-pointer`}
          >
            {s.vrp >= 0 ? `+${fmtNum(s.vrp, 1)}v` : `${fmtNum(s.vrp, 1)}v`}
          </button>
        );
      },
    },
    {
      key: 'gex',
      header: '0-GEX Dist',
      align: 'right',
      render: (s) => {
        if (!s.optionsAvailable || s.zeroGammaDistPct === null) return <span className="text-[var(--text-muted)]">—</span>;
        const crossed = s.zeroGammaCross !== 'NONE';
        return (
          <button
            type="button"
            onClick={() => applyCompoundNav({ symbol: s.symbol, workspace: 'OPT' })}
            title={`0-GEX Flip: ${s.zeroGammaFlip !== null ? fmtNum(s.zeroGammaFlip, 2) : '—'} (${s.zeroGammaCross})`}
            className={`${crossed ? 'text-[var(--warn)] font-semibold' : 'text-[var(--text-secondary)]'} hover:underline cursor-pointer`}
          >
            {fmtPct(s.zeroGammaDistPct, 2, true)}
          </button>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (s) => {
        if (s.breachedEs99) return <StatusPill variant="fail">ES BREACH</StatusPill>;
        if (s.breachedVar99) return <StatusPill variant="fail">VaR99</StatusPill>;
        if (s.zeroGammaCross !== 'NONE') return <StatusPill variant="warn">0-GEX</StatusPill>;
        if (s.regimeFlipped) return <StatusPill variant="warn">FLIP</StatusPill>;
        if (s.breachedVar95) return <StatusPill variant="warn">VaR95</StatusPill>;
        if (s.currentRegime === 2) return <StatusPill variant="proxy">STRESS</StatusPill>;
        return <StatusPill variant="neutral">OK</StatusPill>;
      },
    },
  ];

  // Alert Tape columns
  const alertColumns: DataTableColumn<TriggeredAlert>[] = [
    {
      key: 'time',
      header: 'Time',
      className: '!px-2',
      headerClassName: '!px-2',
      render: (a) => <span className="text-[10px] text-[var(--text-muted)]">{formatAlertTime(a.triggeredAt)}</span>,
    },
    {
      key: 'sev',
      header: 'Sev',
      className: '!px-1.5',
      headerClassName: '!px-1.5',
      render: (a) => <StatusPill variant={severityPillVariant(a.severity)}>{a.severity === 'CRITICAL' ? 'CRIT' : a.severity === 'WARNING' ? 'WARN' : 'INFO'}</StatusPill>,
    },
    {
      key: 'sym',
      header: 'Sym',
      className: '!px-1.5',
      headerClassName: '!px-1.5',
      render: (a) => (
        <span className={`text-[11px] font-semibold ${a.acknowledged ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
          {a.symbol}
        </span>
      ),
    },
    {
      key: 'signal',
      header: 'Signal',
      className: '!px-2',
      headerClassName: '!px-2',
      render: (a) => (
        <div className="min-w-0 max-w-[180px]" title={a.headline}>
          <div className={`text-[11px] truncate ${a.acknowledged ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}`}>
            {a.headline}
          </div>
        </div>
      ),
    },
    {
      key: 'metrics',
      header: 'Metrics',
      className: '!px-2',
      headerClassName: '!px-2',
      render: (a) => (
        <div className="min-w-0 max-w-[165px]" title={a.detailLine}>
          <span className="block text-[10px] text-[var(--text-secondary)] truncate">{a.detailLine}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      className: '!px-2',
      headerClassName: '!px-2',
      render: (a) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              applyCompoundNav({ symbol: a.symbol, workspace: a.targetWorkspace });
            }}
            title={`Inspect ${a.symbol} in ${a.targetWorkspace}`}
            className="h-[18px] px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[9px] font-mono font-medium text-[var(--accent-primary)] hover:border-[var(--accent-primary)] inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>{a.targetWorkspace}</span>
            <ArrowUpRight className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openLogTradeModal({
                symbol: a.symbol,
                direction: 'LONG',
                assetClass: 'EQUITY',
                quantity: 100,
                sourceWorkspace: 'ALERT',
                headlineNote: `ALERT: ${a.ruleName} — ${a.headline}`,
                thesis: `Triggered signal: ${a.detailLine}`,
                tags: ['alert', a.ruleType.toLowerCase()],
              });
            }}
            title={`Log trade for ${a.symbol} from this alert`}
            className="h-[18px] px-1.5 rounded-[2px] border border-[var(--series-4)]/50 bg-[var(--bg-control)] text-[9px] font-mono font-medium text-[var(--series-4)] hover:border-[var(--series-4)] inline-flex items-center cursor-pointer"
          >
            LOG
          </button>
          {!a.acknowledged && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                acknowledgeAlert(a.id);
              }}
              title="Acknowledge alert"
              aria-label={`Acknowledge alert for ${a.symbol}`}
              className="h-[18px] px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[9px] font-mono text-[var(--text-secondary)] hover:text-[var(--pos)] hover:border-[var(--pos)] cursor-pointer"
            >
              ACK
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              deleteAlert(a.id);
            }}
            title="Delete alert"
            aria-label={`Delete alert for ${a.symbol}`}
            className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--neg)] hover:border-[var(--neg)] cursor-pointer"
          >
            <Trash2 className="h-2.5 w-2.5" />
          </button>
        </div>
      ),
    },
  ];

  const handleManualScan = () => {
    void runSignalScan().then((created) => {
      const err = storeApi.getState().alertScannerStatus.lastError;
      if (err) {
        setToast({ message: `Signal scan error: ${err}`, tone: 'warn' });
      } else {
        setToast({
          message:
            created.length > 0
              ? `Scan finished — ${created.length} new signal${created.length === 1 ? '' : 's'} logged.`
              : 'Scan finished — all watched tickers evaluated with no new triggers.',
          tone: created.length > 0 ? 'warn' : 'success',
        });
      }
    });
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cd = Math.max(0, Math.min(720, Number.parseFloat(cooldownHours) || 0));
    let params: AlertRule['params'];
    let fallbackName = '';

    if (ruleType === 'REGIME_FLIP') {
      params = { direction: regimeDir };
      fallbackName = `Regime Flip (${regimeDir})`;
    } else if (ruleType === 'VAR_BREACH') {
      params = { confidence: varConf, estimator: varEst, escalateOnEsBreach: escalateEs };
      fallbackName = `${(varConf * 100).toFixed(varConf === 0.995 ? 1 : 0)}% ${varEst === 'EVT_GPD' ? 'EVT' : 'Hist'} VaR Breach`;
    } else if (ruleType === 'VRP_EXTREME') {
      const hi = Number.parseFloat(vrpUpper);
      const lo = Number.parseFloat(vrpLower);
      params = {
        direction: vrpDir,
        upperVolPts: Number.isFinite(hi) ? hi : 12,
        lowerVolPts: Number.isFinite(lo) ? lo : -5,
      };
      fallbackName = `VRP Extreme (${vrpDir})`;
    } else if (ruleType === 'ZERO_GAMMA_CROSS') {
      const prox = Number.parseFloat(wallProxPct);
      params = {
        direction: gexDir,
        includeWallProximityPct: Number.isFinite(prox) && prox > 0 ? prox : undefined,
      };
      fallbackName = `Zero-Gamma Cross (${gexDir})`;
    } else {
      const chosen = savedScripts.find((s) => s.id === selectedScriptId) ?? savedScripts[0];
      const th = Number.parseFloat(scriptThreshold);
      params = {
        scriptId: chosen?.id ?? 'custom',
        formula: chosen?.formula ?? 'ret',
        operator: scriptOp,
        threshold: Number.isFinite(th) ? th : 0,
      };
      fallbackName = `Script ${chosen?.name ?? 'Custom'} (${scriptOp} ${Number.isFinite(th) ? th : 0})`;
    }

    const cleanedSym = ruleSymbol.trim().toUpperCase();
    addAlertRule({
      name: ruleName.trim() || fallbackName,
      enabled: true,
      scope: ruleScope,
      symbol: ruleScope === 'SYMBOL' ? cleanedSym || 'AAPL' : undefined,
      type: ruleType,
      params,
      severity: ruleSeverity,
      cooldownHours: cd,
    });
    setRuleName('');
    setToast({ message: `Added rule: ${ruleName.trim() || fallbackName}`, tone: 'success' });
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await window.Notification.requestPermission();
      setNotifPerm(result.toUpperCase());
      if (result === 'granted') {
        setAlertConfig({ browserNotifications: true });
        setToast({ message: 'Browser desktop notifications enabled for critical signals.', tone: 'success' });
      } else {
        setAlertConfig({ browserNotifications: false });
      }
    } catch {
      setNotifPerm('DENIED');
    }
  };

  const equations: EquationItem[] = [
    {
      label: 'Volatility Regime Flip',
      value: `${regimeFlipCount} active`,
      latex: '\\mathcal{I}_{\\text{flip},t} = \\mathbb{1}_{\\{S_t \\neq S_{t-1}\\}}, \\quad S_t \\in \\{\\text{LOW}(0),\\, \\text{NORM}(1),\\, \\text{STRESS}(2)\\}',
      note: 'Detected from 3-state EM Gaussian Mixture Model posteriors fitted on rolling 21-day close-to-close volatility.',
    },
    {
      label: 'Out-of-Sample VaR & ES Breach',
      value: `${varBreachCount} active`,
      latex: '-r_t > \\widehat{\\text{VaR}}_{\\alpha,\\, t\\mid t-1}, \\qquad -r_t > \\widehat{\\text{ES}}_{\\alpha,\\, t\\mid t-1}',
      note: 'Strict look-ahead-free evaluation: trailing 250-bar window excludes bar t before fitting Historical or GPD-EVT quantiles (u = 90th pct).',
    },
    {
      label: 'Variance Risk Premium Extreme',
      value: 'VRP (vol pts)',
      latex: '\\text{VRP}_t = 100 \\cdot \\left(\\sigma_{\\text{IV},\\, 30d} - \\sigma_{\\text{RV},\\, 21d}\\right)',
      note: 'Compares nearest-expiry ATM Black-Scholes implied volatility against realized 21-day volatility in annualized volatility points.',
    },
    {
      label: 'Zero-Gamma Flip Crossing',
      value: 'GEX Level',
      latex: '\\left(S_{t-1} - K_{\\Gamma=0}\\right)\\left(S_t - K_{\\Gamma=0}\\right) < 0',
      note: 'Triggers when spot price crosses the dealer net-gamma neutral strike between consecutive closes (optional call/put wall proximity band).',
    },
  ];

  return (
    <div className="flex flex-col min-w-0" data-testid="alert-workspace">
      {/* Top 6-Cell KPI Strip */}
      <KpiStrip cols="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCell
          label="Monitored Tickers"
          value={monitoredSymbols.length}
          sub={activeGroup ? activeGroup.name : 'Watchlist'}
        />
        <KpiCell
          label="Active Rules"
          value={`${enabledRulesCount}/${alertRules.length}`}
          sub="Persisted locally"
          tone={enabledRulesCount > 0 ? 'accent' : 'default'}
        />
        <KpiCell
          label="Unread Critical"
          value={unreadCriticalCount}
          sub={`${unackedCount} unacked total`}
          tone={unreadCriticalCount > 0 ? 'neg' : 'default'}
        />
        <KpiCell
          label="Regime Flips"
          value={regimeFlipCount}
          sub="Latest bar vs t−1"
          tone={regimeFlipCount > 0 ? 'warn' : 'default'}
        />
        <KpiCell
          label="VaR Breaches"
          value={varBreachCount}
          sub="Strict OOS 250d"
          tone={varBreachCount > 0 ? 'neg' : 'default'}
        />
        <KpiCell
          label="Last Scan"
          value={scannerStatus.isScanning ? 'SCANNING' : formatScanClock(scannerStatus.lastScanAt)}
          sub={
            <button
              type="button"
              onClick={handleManualScan}
              disabled={scannerStatus.isScanning}
              data-testid="alert-scan-now-btn"
              className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${scannerStatus.isScanning ? 'animate-spin' : ''}`} />
              <span>SCAN NOW</span>
            </button>
          }
          tone={scannerStatus.lastError ? 'warn' : 'default'}
        />
      </KpiStrip>

      {/* Main Asymmetric 8 / 4 Seam Grid */}
      <TerminalGrid cols="grid-cols-1 lg:grid-cols-12">
        {/* Left Column: Signal Matrix, Triggered Alert Tape, Activity Timeline */}
        <div className="lg:col-span-8 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
          <TerminalPanel
            title="Watchlist Signal Matrix"
            subtitle={`${snapshotRows.length} evaluated · ${scannerStatus.lastStats?.optionsCovered ?? snapshotRows.filter((s) => s.optionsAvailable).length} options covered`}
            noPadding
            right={
              <button
                type="button"
                onClick={handleManualScan}
                disabled={scannerStatus.isScanning}
                className="h-[22px] px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] hover:border-[var(--accent-primary)] font-mono text-[10px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-2.5 w-2.5 ${scannerStatus.isScanning ? 'animate-spin text-[var(--accent-primary)]' : ''}`} />
                <span>RESCAN</span>
              </button>
            }
          >
            {scannerStatus.lastError && (
              <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--warn-soft)] font-mono text-[10px] text-[var(--warn)]">
                Scanner warning: {scannerStatus.lastError}
              </div>
            )}
            <DataTable
              columns={matrixColumns}
              rows={snapshotRows}
              rowKey={(s) => s.symbol}
              maxHeight="290px"
              emptyMessage={
                scannerStatus.isScanning
                  ? 'Scanning monitored tickers across history and options endpoints…'
                  : 'No signal snapshots yet. Click SCAN NOW to evaluate your watchlist.'
              }
            />
          </TerminalPanel>

          <TerminalPanel
            title="Triggered Alert Tape"
            subtitle={`${filteredAlerts.length} of ${alertFeed.length}`}
            noPadding
            right={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={acknowledgeAllAlerts}
                  disabled={unackedCount === 0}
                  className="h-[22px] px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] font-medium text-[var(--text-secondary)] hover:text-[var(--pos)] hover:border-[var(--pos)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                >
                  <Check className="h-2.5 w-2.5" />
                  <span>ACK ALL</span>
                </button>
                <button
                  type="button"
                  onClick={clearAcknowledgedAlerts}
                  className="h-[22px] px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[9px] font-medium text-[var(--text-secondary)] hover:text-[var(--neg)] hover:border-[var(--neg)] cursor-pointer"
                >
                  CLEAR ACK
                </button>
              </div>
            }
          >
            {/* Compact Filter Bar */}
            <div className="px-2.5 py-1.5 flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40">
              <SegmentedControl
                size="xs"
                options={SEV_FILTER_OPTIONS}
                value={sevFilter}
                onChange={setSevFilter}
                ariaLabel="Filter alerts by severity"
              />
              <SegmentedControl
                size="xs"
                options={TYPE_FILTER_OPTIONS}
                value={typeFilter}
                onChange={setTypeFilter}
                ariaLabel="Filter alerts by rule type"
              />
              <div className="relative flex-1 min-w-[110px] max-w-[180px] ml-auto">
                <Search className="h-3 w-3 text-[var(--text-muted)] absolute left-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={symFilter}
                  onChange={(e) => setSymFilter(e.target.value)}
                  placeholder="Filter symbol…"
                  aria-label="Filter alert tape by symbol"
                  className="h-[22px] w-full pl-5 pr-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[10px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>

            <DataTable
              columns={alertColumns}
              rows={filteredAlerts}
              rowKey={(a) => a.id}
              maxHeight="260px"
              emptyMessage="No triggered alerts match current filters."
            />
          </TerminalPanel>

          <TerminalPanel
            title="Signal Activity Timeline"
            subtitle="Daily count by severity"
            legend={[
              { label: 'CRITICAL', color: TERMINAL_TOKENS[theme].neg },
              { label: 'WARNING', color: TERMINAL_TOKENS[theme].warn },
              { label: 'INFO', color: TERMINAL_TOKENS[theme].series[3] },
            ]}
          >
            <SyncedChart
              chartId="alert-activity-chart"
              exportTitle="Signal Activity Timeline"
              option={activityOption}
              height={220}
              theme={theme}
              emptyMessage={alertFeed.length === 0 ? 'No signal history recorded yet.' : undefined}
            />
          </TerminalPanel>
        </div>

        {/* Right Column: Rule Builder, Persisted Rulebook, Scanner & Delivery Controls */}
        <div className="lg:col-span-4 flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
          <TerminalPanel title="Rule Builder" subtitle="Deterministic trigger">
            <form onSubmit={handleAddRule} className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Rule Type
                </label>
                <SegmentedControl
                  size="xs"
                  options={RULE_TYPE_OPTIONS}
                  value={ruleType}
                  onChange={setRuleType}
                  ariaLabel="Signal rule type"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1 col-span-2">
                  <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Rule Name
                  </label>
                  <input
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="Auto-named if blank"
                    className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                <div className="flex flex-col gap-1 col-span-2">
                  <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Scope
                  </label>
                  <SegmentedControl
                    size="xs"
                    options={SCOPE_OPTIONS}
                    value={ruleScope}
                    onChange={setRuleScope}
                    ariaLabel="Rule scope"
                  />
                </div>

                {ruleScope === 'SYMBOL' && (
                  <div className="flex flex-col gap-1 col-span-2">
                    <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Target Ticker
                    </label>
                    <input
                      type="text"
                      value={ruleSymbol}
                      onChange={(e) => setRuleSymbol(e.target.value.toUpperCase())}
                      placeholder="NVDA"
                      className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] uppercase text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>
                )}

                {/* Conditional Type-Specific Parameters */}
                {ruleType === 'REGIME_FLIP' && (
                  <div className="flex flex-col gap-1 col-span-2">
                    <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Transition Direction
                    </label>
                    <select
                      value={regimeDir}
                      onChange={(e) => setRegimeDir(e.target.value as RegimeFlipDirection)}
                      className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                      <option value="TO_STRESS">TO_STRESS (enter Stress)</option>
                      <option value="EXIT_STRESS">EXIT_STRESS (leave Stress)</option>
                      <option value="TO_LOW_VOL">TO_LOW_VOL (enter Low Vol)</option>
                      <option value="ANY">ANY (any regime transition)</option>
                    </select>
                  </div>
                )}

                {ruleType === 'VAR_BREACH' && (
                  <>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Confidence
                      </label>
                      <select
                        value={varConf}
                        onChange={(e) => setVarConf(Number(e.target.value) as VarConfidence)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value={0.95}>95%</option>
                        <option value={0.99}>99%</option>
                        <option value={0.995}>99.5%</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Estimator
                      </label>
                      <select
                        value={varEst}
                        onChange={(e) => setVarEst(e.target.value as VarEstimator)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="EVT_GPD">EVT-GPD</option>
                        <option value="HISTORICAL">Historical</option>
                      </select>
                    </div>
                    <label className="col-span-2 flex items-center gap-2 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={escalateEs}
                        onChange={(e) => setEscalateEs(e.target.checked)}
                        className="accent-[var(--accent-primary)]"
                      />
                      Escalate severity to CRITICAL on ES99 breach
                    </label>
                  </>
                )}

                {ruleType === 'VRP_EXTREME' && (
                  <>
                    <div className="flex flex-col gap-1 col-span-2">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Direction
                      </label>
                      <select
                        value={vrpDir}
                        onChange={(e) => setVrpDir(e.target.value as VrpDirection)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="EITHER">EITHER (Rich or Cheap)</option>
                        <option value="ABOVE">ABOVE (Rich IV − RV)</option>
                        <option value="BELOW">BELOW (Inverted IV &lt; RV)</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Upper (vol pts)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        value={vrpUpper}
                        onChange={(e) => setVrpUpper(e.target.value)}
                        className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Lower (vol pts)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        value={vrpLower}
                        onChange={(e) => setVrpLower(e.target.value)}
                        className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                  </>
                )}

                {ruleType === 'ZERO_GAMMA_CROSS' && (
                  <>
                    <div className="flex flex-col gap-1 col-span-2">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Cross Direction
                      </label>
                      <select
                        value={gexDir}
                        onChange={(e) => setGexDir(e.target.value as ZeroGammaDirection)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="EITHER">EITHER</option>
                        <option value="CROSSED_BELOW">CROSSED_BELOW (into −Γ)</option>
                        <option value="CROSSED_ABOVE">CROSSED_ABOVE (into +Γ)</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1 col-span-2">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Call/Put Wall Proximity % (0 = off)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        step="0.5"
                        value={wallProxPct}
                        onChange={(e) => setWallProxPct(e.target.value)}
                        className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                  </>
                )}

                {ruleType === 'CUSTOM_SCRIPT' && (
                  <>
                    <div className="flex flex-col gap-1 col-span-2">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Saved Script Formula
                      </label>
                      <select
                        value={selectedScriptId}
                        onChange={(e) => setSelectedScriptId(e.target.value)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        {savedScripts.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Condition
                      </label>
                      <select
                        value={scriptOp}
                        onChange={(e) => setScriptOp(e.target.value as CustomScriptOperator)}
                        className="h-6 px-1.5 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      >
                        <option value="ABOVE">ABOVE (&gt;)</option>
                        <option value="BELOW">BELOW (&lt;)</option>
                        <option value="CROSS_ABOVE">CROSS ABOVE</option>
                        <option value="CROSS_BELOW">CROSS BELOW</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Threshold
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        value={scriptThreshold}
                        onChange={(e) => setScriptThreshold(e.target.value)}
                        className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </div>
                  </>
                )}

                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Severity
                  </label>
                  <SegmentedControl
                    size="xs"
                    options={SEVERITY_OPTIONS}
                    value={ruleSeverity}
                    onChange={setRuleSeverity}
                    ariaLabel="Rule severity"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Cooldown (hrs)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="720"
                    value={cooldownHours}
                    onChange={(e) => setCooldownHours(e.target.value)}
                    className="h-6 px-2 rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-testid="add-alert-rule-btn"
                className="h-6 w-full rounded-[2px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-on-accent)] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-primary)] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>Add Rule</span>
              </button>
            </form>
          </TerminalPanel>

          <TerminalPanel
            title="Persisted Rulebook"
            subtitle={`${alertRules.length} saved`}
            noPadding
          >
            <div className="divide-y divide-[var(--border-subtle)] max-h-[250px] overflow-y-auto">
              {alertRules.length === 0 ? (
                <div className="px-3 py-5 text-center font-mono text-[10px] text-[var(--text-muted)]">
                  No rules configured. Use Rule Builder above.
                </div>
              ) : (
                alertRules.map((rule) => {
                  const hits = hitCountByRule.get(rule.id) ?? 0;
                  return (
                    <div
                      key={rule.id}
                      className="px-2.5 py-2 flex items-start justify-between gap-2 hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={() => toggleAlertRule(rule.id)}
                            aria-label={`Toggle rule ${rule.name}`}
                            className="accent-[var(--accent-primary)] cursor-pointer shrink-0"
                          />
                          <span
                            className={`font-mono text-[11px] font-medium truncate ${
                              rule.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] line-through'
                            }`}
                          >
                            {rule.name}
                          </span>
                          <StatusPill variant={severityPillVariant(rule.severity)} className="!h-[16px] !text-[8px]">
                            {rule.severity === 'CRITICAL' ? 'CRIT' : rule.severity === 'WARNING' ? 'WARN' : 'INFO'}
                          </StatusPill>
                        </div>
                        <div className="mt-0.5 pl-5 font-mono text-[10px] text-[var(--text-muted)] truncate">
                          {summarizeRule(rule)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        <span
                          title={`${hits} historical trigger${hits === 1 ? '' : 's'}`}
                          className="h-[18px] min-w-[20px] px-1 inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] font-mono tabular-nums text-[9px] text-[var(--text-secondary)]"
                        >
                          {hits}
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteAlertRule(rule.id)}
                          aria-label={`Delete rule ${rule.name}`}
                          className="h-[18px] w-[18px] inline-flex items-center justify-center rounded-[2px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--neg)] hover:border-[var(--neg)] cursor-pointer"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </TerminalPanel>

          <TerminalPanel title="Scanner & Delivery Controls">
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                  Auto-Scan Cadence
                </span>
                <SegmentedControl
                  size="xs"
                  options={CADENCE_OPTIONS}
                  value={alertConfig.autoScanMinutes}
                  onChange={(v) => setAlertConfig({ autoScanMinutes: v })}
                  ariaLabel="Auto-scan interval"
                />
              </div>

              <label className="flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--text-secondary)] cursor-pointer">
                <span>Include Options (VRP / 0-GEX)</span>
                <input
                  type="checkbox"
                  checked={alertConfig.includeOptions}
                  onChange={(e) => setAlertConfig({ includeOptions: e.target.checked })}
                  className="accent-[var(--accent-primary)] cursor-pointer"
                />
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-[var(--text-secondary)]">Critical Toasts</span>
                <button
                  type="button"
                  onClick={() => setAlertConfig({ muted: !alertConfig.muted })}
                  className={`h-[22px] px-2 rounded-[2px] border font-mono text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                    alertConfig.muted
                      ? 'border-[var(--warn)]/60 bg-[var(--warn-soft)] text-[var(--warn)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {alertConfig.muted ? <BellOff className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
                  <span>{alertConfig.muted ? 'MUTED' : 'ACTIVE'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] text-[var(--text-secondary)]">Browser Notifications</div>
                  <div className="font-mono text-[9px] text-[var(--text-muted)]">Permission: {notifPerm}</div>
                </div>
                {notifPerm === 'GRANTED' ? (
                  <button
                    type="button"
                    onClick={() => setAlertConfig({ browserNotifications: !alertConfig.browserNotifications })}
                    className={`h-[22px] px-2 rounded-[2px] border font-mono text-[10px] font-medium cursor-pointer ${
                      alertConfig.browserNotifications
                        ? 'border-[var(--pos)]/50 bg-[var(--pos-soft)] text-[var(--pos)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {alertConfig.browserNotifications ? 'ON' : 'OFF'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={notifPerm === 'UNSUPPORTED' || notifPerm === 'DENIED'}
                    onClick={() => void handleRequestNotifications()}
                    className="h-[22px] px-2 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-control)] font-mono text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    ENABLE
                  </button>
                )}
              </div>
            </div>
          </TerminalPanel>
        </div>
      </TerminalGrid>

      <EquationDrawer
        title="Signal Evaluation Formulas & Live Thresholds"
        equations={equations}
      />
    </div>
  );
};
