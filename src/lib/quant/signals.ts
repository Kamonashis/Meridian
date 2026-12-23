import type { ProvenanceStatus, WorkspaceId } from './types';
import { closeToCloseVol, classifyVolatilityRegimes } from './volatility';
import { computeVaRComparison } from './evt';
import { computeGEXAndSkew, timeToExpiryYears } from './options';
import type { OptionContract } from './types';

export type SignalRuleType = 'REGIME_FLIP' | 'VAR_BREACH' | 'VRP_EXTREME' | 'ZERO_GAMMA_CROSS' | 'CUSTOM_SCRIPT';
export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'INFO';
export type AlertRuleScope = 'ACTIVE_WATCHLIST' | 'ALL_WATCHLISTS' | 'SYMBOL';

export type RegimeFlipDirection = 'ANY' | 'TO_STRESS' | 'EXIT_STRESS' | 'TO_LOW_VOL';
export type VarEstimator = 'HISTORICAL' | 'EVT_GPD';
export type VarConfidence = 0.95 | 0.99 | 0.995;
export type VrpDirection = 'ABOVE' | 'BELOW' | 'EITHER';
export type ZeroGammaDirection = 'CROSSED_BELOW' | 'CROSSED_ABOVE' | 'EITHER';

export interface RegimeFlipParams {
  direction: RegimeFlipDirection;
}

export interface VarBreachParams {
  confidence: VarConfidence;
  estimator: VarEstimator;
  escalateOnEsBreach: boolean;
}

export interface VrpExtremeParams {
  direction: VrpDirection;
  upperVolPts: number;
  lowerVolPts: number;
}

export interface ZeroGammaCrossParams {
  direction: ZeroGammaDirection;
  includeWallProximityPct?: number;
}

export type CustomScriptOperator = 'ABOVE' | 'BELOW' | 'CROSS_ABOVE' | 'CROSS_BELOW';

export interface CustomScriptParams {
  scriptId: string;
  formula: string;
  operator: CustomScriptOperator;
  threshold: number;
}

export type AlertRuleParams =
  | RegimeFlipParams
  | VarBreachParams
  | VrpExtremeParams
  | ZeroGammaCrossParams
  | CustomScriptParams;

export interface AlertRule {
  id: string;
  name: string;
  enabled: boolean;
  scope: AlertRuleScope;
  symbol?: string;
  type: SignalRuleType;
  params: AlertRuleParams;
  severity: AlertSeverity;
  cooldownHours: number;
  createdAt: string;
}

export interface TickerSignalSnapshot {
  symbol: string;
  shortName?: string;
  signalDate: string; // ISO date YYYY-MM-DD of latest bar
  spot: number;
  prevClose: number;
  dailyReturn: number; // log return of latest bar ln(spot / prevClose)
  provenance: ProvenanceStatus;

  // Volatility & Regime telemetry
  rv21: number | null;
  rv63: number | null;
  prevRegime: 0 | 1 | 2 | null;
  currentRegime: 0 | 1 | 2 | null;
  regimeFlipped: boolean;

  // Out-of-sample trailing 250d Tail Risk & VaR Breach telemetry (strictly excluding bar t)
  histVar95: number | null;
  histVar99: number | null;
  histVar995: number | null;
  histEs99: number | null;
  var95: number | null; // EVT-GPD 95%
  var99: number | null; // EVT-GPD 99%
  var995: number | null; // EVT-GPD 99.5%
  es99: number | null; // EVT-GPD ES 99%
  breachedVar95: boolean;
  breachedVar99: boolean;
  breachedEs99: boolean;
  lossToVar99Ratio: number | null; // -r_t / var99 (positive when daily return is negative)

  // Derivatives & GEX telemetry (null when options unavailable)
  optionsAvailable: boolean;
  atmIv: number | null; // annualized decimal e.g. 0.30
  vrp: number | null; // (atmIv - rv21) * 100 in volatility percentage points
  zeroGammaFlip: number | null;
  callWall: number | null;
  putWall: number | null;
  zeroGammaCross: 'CROSSED_BELOW' | 'CROSSED_ABOVE' | 'NONE';
  zeroGammaDistPct: number | null;
  callWallDistPct: number | null;
  putWallDistPct: number | null;

  // Optional pre-evaluated custom script values keyed by scriptId or formula
  customScriptValues?: Record<string, { value: number; prevValue: number | null }>;
}

export interface TriggeredAlert {
  id: string;
  fingerprint: string;
  triggeredAt: string; // ISO UTC
  signalDate: string;
  symbol: string;
  ruleId: string;
  ruleName: string;
  ruleType: SignalRuleType;
  severity: AlertSeverity;
  headline: string;
  detailLine: string;
  targetWorkspace: WorkspaceId;
  metrics: Record<string, number | string | boolean | null>;
  read: boolean;
  acknowledged: boolean;
}

export interface BuildSnapshotInput {
  symbol: string;
  shortName?: string;
  dates: string[]; // chronological YYYY-MM-DD
  closes: number[]; // split-adjusted closes aligned to dates
  spotOverride?: number | null;
  prevCloseOverride?: number | null;
  provenance?: ProvenanceStatus;
  options?: {
    calls: OptionContract[];
    puts: OptionContract[];
    expiration: string;
    riskFreeRate: number;
    dividendYield: number;
    spot?: number;
  } | null;
}

function regimeLabel(r: 0 | 1 | 2 | null): string {
  if (r === 0) return 'LOW VOL';
  if (r === 1) return 'NORMAL';
  if (r === 2) return 'STRESS';
  return 'N/A';
}

function pctFmt(v: number | null, digits = 2, signed = false): string {
  if (v === null || !Number.isFinite(v)) return '—';
  const pct = v * 100;
  return `${signed && pct > 0 ? '+' : ''}${pct.toFixed(digits)}%`;
}

/**
 * Pure, deterministic, look-ahead-free signal snapshot builder.
 * Trailing VaR & ES thresholds are fitted strictly on returns [t-250 .. t-1] excluding bar t.
 */
export function buildTickerSignalSnapshot(input: BuildSnapshotInput): TickerSignalSnapshot | null {
  const { symbol, shortName, dates, closes, provenance = 'LIVE', options } = input;
  const n = Math.min(dates.length, closes.length);
  if (n < 25) return null;

  const cleanCloses = closes.slice(0, n);
  const cleanDates = dates.slice(0, n);

  const lastIdx = n - 1;
  const spot =
    input.spotOverride !== undefined && input.spotOverride !== null && Number.isFinite(input.spotOverride) && input.spotOverride > 0
      ? input.spotOverride
      : cleanCloses[lastIdx];
  const prevClose =
    input.prevCloseOverride !== undefined && input.prevCloseOverride !== null && Number.isFinite(input.prevCloseOverride) && input.prevCloseOverride > 0
      ? input.prevCloseOverride
      : cleanCloses[lastIdx - 1];

  const signalDate = cleanDates[lastIdx].slice(0, 10);
  const dailyReturn = prevClose > 0 && spot > 0 ? Math.log(spot / prevClose) : 0;

  // Compute returns series strictly for historical bars up to t-1 (no look-ahead into bar t)
  const histReturns: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const a = cleanCloses[i - 1];
    const b = cleanCloses[i];
    if (a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)) {
      histReturns.push(Math.log(b / a));
    }
  }
  const trailing250 = histReturns.slice(-250);

  // Use effective close array ending with spot override for RV / Regime state
  const effectiveCloses = [...cleanCloses];
  effectiveCloses[lastIdx] = spot;
  if (prevClose > 0 && lastIdx >= 1) {
    effectiveCloses[lastIdx - 1] = prevClose;
  }

  const rv21Series = closeToCloseVol(effectiveCloses, 21);
  const rv63Series = closeToCloseVol(effectiveCloses, 63);
  const rv21 = rv21Series[lastIdx] ?? null;
  const rv63 = rv63Series[lastIdx] ?? null;

  const regimeRes = classifyVolatilityRegimes(rv21Series, 3);
  const currentRegime = (regimeRes.regimes[lastIdx] ?? null) as 0 | 1 | 2 | null;
  const prevRegime = (lastIdx >= 1 ? (regimeRes.regimes[lastIdx - 1] ?? null) : null) as 0 | 1 | 2 | null;
  const regimeFlipped = currentRegime !== null && prevRegime !== null && currentRegime !== prevRegime;

  // Out-of-sample VaR & ES computed strictly excluding bar t
  let histVar95: number | null = null;
  let histVar99: number | null = null;
  let histVar995: number | null = null;
  let histEs99: number | null = null;
  let var95: number | null = null;
  let var99: number | null = null;
  let var995: number | null = null;
  let es99: number | null = null;

  if (trailing250.length >= 20) {
    const v95 = computeVaRComparison(trailing250, 0.95, 0.90);
    const v99 = computeVaRComparison(trailing250, 0.99, 0.90);
    const v995 = computeVaRComparison(trailing250, 0.995, 0.90);

    histVar95 = Number.isFinite(v95.historicalVaR) ? v95.historicalVaR : null;
    histVar99 = Number.isFinite(v99.historicalVaR) ? v99.historicalVaR : null;
    histVar995 = Number.isFinite(v995.historicalVaR) ? v995.historicalVaR : null;
    histEs99 = Number.isFinite(v99.historicalES) ? v99.historicalES : null;

    var95 = Number.isFinite(v95.evtVaR) && v95.evtVaR > 0 ? v95.evtVaR : histVar95;
    var99 = Number.isFinite(v99.evtVaR) && v99.evtVaR > 0 ? v99.evtVaR : histVar99;
    var995 = Number.isFinite(v995.evtVaR) && v995.evtVaR > 0 ? v995.evtVaR : histVar995;
    es99 = Number.isFinite(v99.evtES) && v99.evtES > 0 ? v99.evtES : histEs99;
  }

  const loss = -dailyReturn;
  const breachedVar95 = var95 !== null && var95 > 0 && loss > var95;
  const breachedVar99 = var99 !== null && var99 > 0 && loss > var99;
  const breachedEs99 = es99 !== null && es99 > 0 && loss > es99;
  const lossToVar99Ratio = var99 !== null && var99 > 1e-8 ? loss / var99 : null;

  // Derivatives & GEX telemetry (gracefully null when options chain missing)
  let optionsAvailable = false;
  let atmIv: number | null = null;
  let vrp: number | null = null;
  let zeroGammaFlip: number | null = null;
  let callWall: number | null = null;
  let putWall: number | null = null;
  let zeroGammaCross: 'CROSSED_BELOW' | 'CROSSED_ABOVE' | 'NONE' = 'NONE';
  let zeroGammaDistPct: number | null = null;
  let callWallDistPct: number | null = null;
  let putWallDistPct: number | null = null;

  if (options && (options.calls.length > 0 || options.puts.length > 0) && options.expiration) {
    const optSpot = options.spot && options.spot > 0 ? options.spot : spot;
    const T = timeToExpiryYears(options.expiration);
    const gex = computeGEXAndSkew(
      options.calls,
      options.puts,
      optSpot,
      T,
      options.riskFreeRate,
      options.dividendYield,
    );
    if (gex.atmIV > 0 || gex.zeroGammaFlip !== null || gex.callWall !== null || gex.putWall !== null) {
      optionsAvailable = true;
      atmIv = gex.atmIV > 0 && Number.isFinite(gex.atmIV) ? gex.atmIV : null;
      vrp = atmIv !== null && rv21 !== null ? (atmIv - rv21) * 100 : null;
      zeroGammaFlip = gex.zeroGammaFlip !== null && gex.zeroGammaFlip > 0 ? gex.zeroGammaFlip : null;
      callWall = gex.callWall !== null && gex.callWall > 0 ? gex.callWall : null;
      putWall = gex.putWall !== null && gex.putWall > 0 ? gex.putWall : null;

      if (zeroGammaFlip !== null) {
        if (prevClose >= zeroGammaFlip && spot < zeroGammaFlip) zeroGammaCross = 'CROSSED_BELOW';
        else if (prevClose <= zeroGammaFlip && spot > zeroGammaFlip) zeroGammaCross = 'CROSSED_ABOVE';
        zeroGammaDistPct = (spot - zeroGammaFlip) / zeroGammaFlip;
      }
      if (callWall !== null) callWallDistPct = (spot - callWall) / callWall;
      if (putWall !== null) putWallDistPct = (spot - putWall) / putWall;
    }
  }

  return {
    symbol: symbol.toUpperCase(),
    shortName,
    signalDate,
    spot,
    prevClose,
    dailyReturn,
    provenance,
    rv21,
    rv63,
    prevRegime,
    currentRegime,
    regimeFlipped,
    histVar95,
    histVar99,
    histVar995,
    histEs99,
    var95,
    var99,
    var995,
    es99,
    breachedVar95,
    breachedVar99,
    breachedEs99,
    lossToVar99Ratio,
    optionsAvailable,
    atmIv,
    vrp,
    zeroGammaFlip,
    callWall,
    putWall,
    zeroGammaCross,
    zeroGammaDistPct,
    callWallDistPct,
    putWallDistPct,
  };
}

export interface EvaluateRulesOptions {
  rules: AlertRule[];
  snapshots: TickerSignalSnapshot[];
  existingAlerts: TriggeredAlert[];
  nowMs?: number;
  activeWatchlistSymbols?: Set<string>;
  allWatchlistSymbols?: Set<string>;
}

/**
 * Deterministic rule evaluator with fingerprint deduplication and per-(ruleId, symbol) cooldown guard.
 * Returns only newly triggered alerts.
 */
export function evaluateAlertRules(options: EvaluateRulesOptions): TriggeredAlert[] {
  const {
    rules,
    snapshots,
    existingAlerts,
    nowMs = Date.now(),
    activeWatchlistSymbols,
    allWatchlistSymbols,
  } = options;

  const existingFingerprints = new Set<string>(existingAlerts.map((a) => a.fingerprint));
  const lastTriggeredByRuleSymbol = new Map<string, number>();
  for (const a of existingAlerts) {
    const key = `${a.ruleId}:${a.symbol}`;
    const ts = Date.parse(a.triggeredAt);
    if (Number.isFinite(ts)) {
      const prev = lastTriggeredByRuleSymbol.get(key) ?? 0;
      if (ts > prev) lastTriggeredByRuleSymbol.set(key, ts);
    }
  }

  const emitted: TriggeredAlert[] = [];
  const isoNow = new Date(nowMs).toISOString();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const cooldownMs = Math.max(0, rule.cooldownHours) * 3_600_000;

    for (const snap of snapshots) {
      // Scope check
      if (rule.scope === 'SYMBOL') {
        if (!rule.symbol || rule.symbol.toUpperCase() !== snap.symbol.toUpperCase()) continue;
      } else if (rule.scope === 'ACTIVE_WATCHLIST' && activeWatchlistSymbols) {
        if (!activeWatchlistSymbols.has(snap.symbol.toUpperCase())) continue;
      } else if (rule.scope === 'ALL_WATCHLISTS' && allWatchlistSymbols) {
        if (!allWatchlistSymbols.has(snap.symbol.toUpperCase())) continue;
      }

      // Cooldown check per (ruleId, symbol)
      const cooldownKey = `${rule.id}:${snap.symbol}`;
      const lastTs = lastTriggeredByRuleSymbol.get(cooldownKey);
      if (lastTs !== undefined && cooldownMs > 0 && nowMs - lastTs < cooldownMs) {
        continue;
      }

      let triggerSubtype: string | null = null;
      let headline = '';
      let detailLine = '';
      let severity: AlertSeverity = rule.severity;
      let targetWorkspace: WorkspaceId = 'VOL';
      let metrics: Record<string, number | string | boolean | null> = {};

      if (rule.type === 'REGIME_FLIP') {
        const p = rule.params as RegimeFlipParams;
        targetWorkspace = 'VOL';
        if (snap.regimeFlipped && snap.prevRegime !== null && snap.currentRegime !== null) {
          const match =
            p.direction === 'ANY' ||
            (p.direction === 'TO_STRESS' && snap.currentRegime === 2) ||
            (p.direction === 'EXIT_STRESS' && snap.prevRegime === 2 && snap.currentRegime !== 2) ||
            (p.direction === 'TO_LOW_VOL' && snap.currentRegime === 0);

          if (match) {
            triggerSubtype = `${snap.prevRegime}TO${snap.currentRegime}`;
            headline = `${snap.symbol} regime flip: ${regimeLabel(snap.prevRegime)} → ${regimeLabel(snap.currentRegime)}`;
            detailLine = `21D RV ${pctFmt(snap.rv21, 1)} · 63D RV ${pctFmt(snap.rv63, 1)} · 1D ${pctFmt(snap.dailyReturn, 2, true)}`;
            metrics = {
              prevRegime: snap.prevRegime,
              currentRegime: snap.currentRegime,
              rv21: snap.rv21,
              rv63: snap.rv63,
            };
          }
        }
      } else if (rule.type === 'VAR_BREACH') {
        const p = rule.params as VarBreachParams;
        targetWorkspace = 'EVT';
        const loss = -snap.dailyReturn;
        const threshold =
          p.estimator === 'HISTORICAL'
            ? p.confidence === 0.95
              ? snap.histVar95
              : p.confidence === 0.995
                ? snap.histVar995
                : snap.histVar99
            : p.confidence === 0.95
              ? snap.var95
              : p.confidence === 0.995
                ? snap.var995
                : snap.var99;
        const esThreshold = p.estimator === 'HISTORICAL' ? snap.histEs99 : snap.es99;

        if (threshold !== null && threshold > 0 && loss > threshold) {
          const hitEs = p.escalateOnEsBreach && esThreshold !== null && esThreshold > 0 && loss > esThreshold;
          if (hitEs) severity = 'CRITICAL';
          const confLabel = `${(p.confidence * 100).toFixed(p.confidence === 0.995 ? 1 : 0)}%`;
          const estLabel = p.estimator === 'HISTORICAL' ? 'HIST' : 'EVT';
          triggerSubtype = `${estLabel}_${confLabel}${hitEs ? '_ES' : ''}`;
          headline = hitEs
            ? `${snap.symbol} ES tail breach (${confLabel} ${estLabel})`
            : `${snap.symbol} ${confLabel} ${estLabel} VaR breach`;
          detailLine = `Ret ${pctFmt(snap.dailyReturn, 2, true)} breached ${confLabel} ${estLabel} VaR (-${pctFmt(threshold, 2)})${hitEs && esThreshold !== null ? ` & ES (-${pctFmt(esThreshold, 2)})` : ''}`;
          metrics = {
            dailyReturn: snap.dailyReturn,
            varThreshold: threshold,
            esThreshold: esThreshold ?? null,
            ratio: loss / threshold,
            esBreach: hitEs,
          };
        }
      } else if (rule.type === 'VRP_EXTREME') {
        const p = rule.params as VrpExtremeParams;
        targetWorkspace = 'OPT';
        if (snap.optionsAvailable && snap.vrp !== null) {
          const isAbove = snap.vrp >= p.upperVolPts;
          const isBelow = snap.vrp <= p.lowerVolPts;
          if ((p.direction === 'ABOVE' || p.direction === 'EITHER') && isAbove) {
            triggerSubtype = 'ABOVE';
            headline = `${snap.symbol} rich VRP: +${snap.vrp.toFixed(1)}v`;
            detailLine = `ATM IV ${pctFmt(snap.atmIv, 1)} vs 21D RV ${pctFmt(snap.rv21, 1)} (≥ +${p.upperVolPts.toFixed(1)}v)`;
          } else if ((p.direction === 'BELOW' || p.direction === 'EITHER') && isBelow) {
            triggerSubtype = 'BELOW';
            headline = `${snap.symbol} inverted VRP: ${snap.vrp.toFixed(1)}v`;
            detailLine = `ATM IV ${pctFmt(snap.atmIv, 1)} vs 21D RV ${pctFmt(snap.rv21, 1)} (≤ ${p.lowerVolPts.toFixed(1)}v)`;
          }
          if (triggerSubtype) {
            metrics = { vrp: snap.vrp, atmIv: snap.atmIv, rv21: snap.rv21 };
          }
        }
      } else if (rule.type === 'ZERO_GAMMA_CROSS') {
        const p = rule.params as ZeroGammaCrossParams;
        targetWorkspace = 'OPT';
        if (snap.optionsAvailable && snap.zeroGammaFlip !== null) {
          const crossMatch =
            (p.direction === 'CROSSED_BELOW' && snap.zeroGammaCross === 'CROSSED_BELOW') ||
            (p.direction === 'CROSSED_ABOVE' && snap.zeroGammaCross === 'CROSSED_ABOVE') ||
            (p.direction === 'EITHER' && snap.zeroGammaCross !== 'NONE');

          if (crossMatch) {
            triggerSubtype = snap.zeroGammaCross;
            const dirText = snap.zeroGammaCross === 'CROSSED_BELOW' ? 'below' : 'above';
            headline = `${snap.symbol} crossed ${dirText} γ-Flip ${snap.zeroGammaFlip.toFixed(1)}`;
            detailLine = `Prev ${snap.prevClose.toFixed(2)} → Spot ${snap.spot.toFixed(2)} · Dist ${pctFmt(snap.zeroGammaDistPct, 2, true)}`;
            metrics = {
              zeroGammaFlip: snap.zeroGammaFlip,
              prevClose: snap.prevClose,
              spot: snap.spot,
              cross: snap.zeroGammaCross,
            };
          } else if (p.includeWallProximityPct && p.includeWallProximityPct > 0) {
            const prox = p.includeWallProximityPct;
            if (snap.callWallDistPct !== null && Math.abs(snap.callWallDistPct) <= prox && snap.callWall !== null) {
              triggerSubtype = 'NEAR_CW';
              severity = severity === 'CRITICAL' ? 'WARNING' : severity;
              headline = `${snap.symbol} near Call Wall ${snap.callWall.toFixed(1)}`;
              detailLine = `Spot ${snap.spot.toFixed(2)} (${pctFmt(snap.callWallDistPct, 2, true)} from CW)`;
              metrics = { callWall: snap.callWall, distPct: snap.callWallDistPct };
            } else if (snap.putWallDistPct !== null && Math.abs(snap.putWallDistPct) <= prox && snap.putWall !== null) {
              triggerSubtype = 'NEAR_PW';
              severity = severity === 'CRITICAL' ? 'WARNING' : severity;
              headline = `${snap.symbol} near Put Wall ${snap.putWall.toFixed(1)}`;
              detailLine = `Spot ${snap.spot.toFixed(2)} (${pctFmt(snap.putWallDistPct, 2, true)} from PW)`;
              metrics = { putWall: snap.putWall, distPct: snap.putWallDistPct };
            }
          }
        }
      } else if (rule.type === 'CUSTOM_SCRIPT') {
        const p = rule.params as CustomScriptParams;
        targetWorkspace = 'SCRIPT';
        const reading = snap.customScriptValues?.[p.scriptId] ?? snap.customScriptValues?.[p.formula];
        if (reading && Number.isFinite(reading.value)) {
          const curVal = reading.value;
          const prevVal = reading.prevValue;
          const th = p.threshold;
          let matched = false;
          if (p.operator === 'ABOVE') matched = curVal > th;
          else if (p.operator === 'BELOW') matched = curVal < th;
          else if (p.operator === 'CROSS_ABOVE') matched = prevVal !== null && Number.isFinite(prevVal) && prevVal <= th && curVal > th;
          else if (p.operator === 'CROSS_BELOW') matched = prevVal !== null && Number.isFinite(prevVal) && prevVal >= th && curVal < th;

          if (matched) {
            triggerSubtype = `SCRIPT_${p.operator}`;
            headline = `${snap.symbol} script ${p.operator.replace('_', ' ')} ${th}`;
            detailLine = `Val ${curVal.toFixed(3)}${prevVal !== null ? ` (prev ${prevVal.toFixed(3)})` : ''} · ${p.formula.slice(0, 48)}`;
            metrics = { scriptId: p.scriptId, value: curVal, prevValue: prevVal, threshold: th, operator: p.operator };
          }
        }
      }

      if (!triggerSubtype) continue;

      const fingerprint = `${rule.id}:${snap.symbol}:${snap.signalDate}:${triggerSubtype}`;
      if (existingFingerprints.has(fingerprint)) continue;

      existingFingerprints.add(fingerprint);
      lastTriggeredByRuleSymbol.set(cooldownKey, nowMs);

      emitted.push({
        id: `alrt_${nowMs.toString(36)}_${emitted.length}_${snap.symbol.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
        fingerprint,
        triggeredAt: isoNow,
        signalDate: snap.signalDate,
        symbol: snap.symbol,
        ruleId: rule.id,
        ruleName: rule.name,
        ruleType: rule.type,
        severity,
        headline,
        detailLine,
        targetWorkspace,
        metrics,
        read: false,
        acknowledged: false,
      });
    }
  }

  return emitted;
}
