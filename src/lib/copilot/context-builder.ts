import type { QuantStoreState } from '../../stores/quant-store';
import { getConditionedReturns } from '../../stores/quant-store';
import { computeVaRComparison, fitGPD } from '../quant/evt';
import { computeBlotterStats, computeTradeExcursion } from '../quant/blotter';
import type { WorkspaceId } from '../quant/types';

export const MAX_COPILOT_CONTEXT_CHARS = 12_000;

export interface CopilotContextOptions {
  maxChars?: number;
  includeWorkspaceSlice?: boolean;
}

export interface CopilotContextResult {
  jsonString: string;
  estimatedTokens: number;
  includedSections: string[];
  truncated: boolean;
}

function roundNum(v: unknown, decimals = 4): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const f = 10 ** decimals;
  const out = Math.round(v * f) / f;
  return Object.is(out, -0) ? 0 : out;
}

/**
 * Recursively rounds numbers to max 4 decimals, converts NaN/Infinity to null,
 * and omits null/undefined/empty values to maximize LLM signal density.
 */
function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number') {
    const r = roundNum(value, 4);
    return r === null ? undefined : r;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return undefined;
    return s.length > 260 ? s.slice(0, 260) + '…' : s;
  }
  if (Array.isArray(value)) {
    const cleaned = value
      .slice(0, 24)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // Never leak massive raw price/bar arrays
      if (k === 'bars' || k === 'rawReturns' || k === 'closes' || k === 'dates' || k === 'prices') {
        continue;
      }
      const cleaned = sanitizeValue(v, depth + 1);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return undefined;
}

function lastFinite(arr: (number | null | undefined)[]): number | null {
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

function buildCoreTelemetry(state: QuantStoreState): Record<string, unknown> {
  const ctx = state.quantContext;
  const lastBar = state.history?.bars?.at(-1);
  const prevBar = state.history && state.history.bars.length > 1 ? state.history.bars[state.history.bars.length - 2] : undefined;
  const liveTick = state.liveTicks?.[state.symbol];
  const spot = liveTick?.price ?? state.history?.meta?.regularMarketPrice ?? lastBar?.splitAdjClose ?? null;
  const ret1d = liveTick?.changePct ?? (lastBar && prevBar && prevBar.splitAdjClose > 0 ? lastBar.splitAdjClose / prevBar.splitAdjClose - 1 : null);

  let rv63: number | null = null;
  let evtSummary: Record<string, unknown> | undefined;
  if (ctx) {
    const cond = getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter);
    const tail63 = cond.values.slice(-63);
    if (tail63.length >= 20) {
      const m = tail63.reduce((a, b) => a + b, 0) / tail63.length;
      const v = tail63.reduce((a, b) => a + (b - m) * (b - m), 0) / (tail63.length - 1);
      rv63 = Math.sqrt(Math.max(0, v) * 252);
    }
    if (cond.values.length >= 30) {
      try {
        const gpd = fitGPD(cond.values.map((r) => -r), 0.95);
        const cmp99 = computeVaRComparison(cond.values, 0.99, 0.95);
        evtSummary = {
          sampleN: cond.values.length,
          histVar99: cmp99.historicalVaR,
          evtVar99: cmp99.evtVaR,
          evtEs99: cmp99.evtES,
          gpdShapeXi: gpd.xi,
          gpdExceedances: gpd.nExceed,
        };
      } catch {
        evtSummary = undefined;
      }
    }
  }

  const optT = ctx?.optionsTelemetry ?? null;
  const activeAlerts = state.alertFeed?.filter((a) => !a.acknowledged).length ?? 0;

  return {
    meta: {
      symbol: state.symbol,
      workspace: state.workspace,
      spot,
      return1d: ret1d,
      currency: state.history?.meta?.currency ?? 'USD',
      interval: state.interval,
      range: state.range,
      benchmark: state.benchmark,
      regimeFilter: state.regimeFilter,
      seriesBasis: state.seriesBasis,
      priceMode: state.priceMode,
      provenance: state.history?.provenance ?? 'UNKNOWN',
      barCount: state.history?.bars?.length ?? 0,
      asOf: lastBar?.time?.slice(0, 10) ?? null,
    },
    volatilityAndTail: ctx
      ? {
          rv21: lastFinite(ctx.rv21),
          rv63,
          garchVol: lastFinite(ctx.garchVol),
          garchAlpha: ctx.garchParams.alpha,
          garchBeta: ctx.garchParams.beta,
          garchPersistence: ctx.garchParams.persistence,
          harRvForecast: ctx.harRvForecast,
          latestRegime: ctx.latestRegime,
          regimeCount: ctx.regimeCount,
          regimeCounts: Object.fromEntries(ctx.regimeCounts.map((c, idx) => [String(idx), c])),
          ...evtSummary,
        }
      : undefined,
    derivatives: optT
      ? {
          expiry: state.options?.selectedExpiration ?? null,
          atmIv: optT.atmIV,
          vrpVolPts: optT.vrpVolPts,
          zeroGammaFlip: optT.zeroGammaFlip,
          distToFlipPct: optT.distToFlipPct,
          callWall: optT.callWall,
          putWall: optT.putWall,
          skew25Delta: optT.skew25Delta,
        }
      : undefined,
    macroAndEvents: ctx
      ? {
          hasBenchmark: ctx.hasBenchmark,
          beta63: ctx.latestBeta,
          rSquared63: ctx.latestR2,
          avgAbsEarningsMove1d: ctx.earningsCalibration.avgAbsMove1d,
          impliedOverRealizedRatio: ctx.earningsCalibration.impliedOverRealizedRatio,
          unackedAlerts: activeAlerts,
        }
      : { unackedAlerts: activeAlerts },
  };
}

function buildWorkspaceSlice(ws: WorkspaceId, state: QuantStoreState): Record<string, unknown> | undefined {
  const ctx = state.quantContext;
  switch (ws) {
    case 'TAPE': {
      const bars = state.history?.bars ?? [];
      if (bars.length < 2) return undefined;
      const slice21 = bars.slice(-21);
      const ret21 = slice21[0].splitAdjClose > 0 ? slice21[slice21.length - 1].splitAdjClose / slice21[0].splitAdjClose - 1 : null;
      const hi = Math.max(...bars.map((b) => b.high));
      const lo = Math.min(...bars.map((b) => b.low));
      const last = bars[bars.length - 1].splitAdjClose;
      const avgVol = bars.slice(-20).reduce((a, b) => a + b.dollarVolume, 0) / Math.min(20, bars.length);
      return {
        ret21d: ret21,
        rangeHigh: hi,
        rangeLow: lo,
        distFromHighPct: hi > 0 ? (last - hi) / hi : null,
        avgDollarVol20d: avgVol,
      };
    }
    case 'STAT':
    case 'VOL':
    case 'EVT':
    case 'VAL': {
      if (!ctx) return undefined;
      const cond = getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter);
      const n = cond.values.length;
      const m = n > 0 ? cond.values.reduce((a, b) => a + b, 0) / n : 0;
      const sd = n > 1 ? Math.sqrt(cond.values.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1)) : 0;
      const skew = n > 2 && sd > 1e-12 ? cond.values.reduce((a, b) => a + ((b - m) / sd) ** 3, 0) / n : 0;
      const kurt = n > 3 && sd > 1e-12 ? cond.values.reduce((a, b) => a + ((b - m) / sd) ** 4, 0) / n - 3 : 0;
      return {
        conditionedObs: n,
        meanDailyRet: m,
        dailyStd: sd,
        excessSkew: skew,
        excessKurtosis: kurt,
        markovProbs: ctx.markovMatrix.probs,
      };
    }
    case 'OPT':
    case 'STRAT':
      return ctx?.optionsTelemetry
        ? {
            callsCount: state.options?.calls?.length ?? 0,
            putsCount: state.options?.puts?.length ?? 0,
            riskFreeRate: state.options?.riskFreeRate ?? null,
            dividendYield: state.options?.dividendYield ?? null,
            rndMean: ctx.optionsTelemetry.rnd?.impliedMean ?? null,
            rndStd: ctx.optionsTelemetry.rnd?.impliedStd ?? null,
            rndBand1Sigma: ctx.optionsTelemetry.rnd?.band1Sigma ?? null,
          }
        : undefined;
    case 'FUND': {
      const f = state.fundamentals;
      if (!f) return undefined;
      const latestQ = f.quarterly?.at(-1);
      return {
        quarterlyCount: f.quarterly?.length ?? 0,
        peTrailing: f.summary?.trailingPE ?? null,
        peForward: f.summary?.forwardPE ?? null,
        evEbitda: f.summary?.evToEbitda ?? null,
        marketCap: f.summary?.marketCap ?? null,
        latestRevenue: latestQ?.revenue ?? null,
        latestNetIncome: latestQ?.netIncome ?? null,
        latestFcf: latestQ?.freeCashFlow ?? null,
      };
    }
    case 'XASSET':
      return state.multi
        ? {
            symbols: state.multi.symbols,
            alignedObs: state.multi.alignedDates.length,
          }
        : undefined;
    case 'FACTOR':
      return {
        primary: state.symbol,
        peers: state.factorPeers,
        loaded: Boolean(state.factors),
      };
    case 'SYNTH':
      return { note: 'Composable multi-pane canvas active.' };
    case 'STRESS':
      return {
        positionsCount: state.portfolioPositions.length,
        activeCrisisId: state.activeCrisisId,
        positions: state.portfolioPositions.slice(0, 10).map((p) => ({
          symbol: p.symbol,
          kind: p.kind,
          side: p.side,
          qty: p.kind === 'EQUITY' ? p.quantity : p.contracts,
          mark: p.currentPrice,
        })),
      };
    case 'ALERT':
      return {
        rulesCount: state.alertRules.length,
        enabledRules: state.alertRules.filter((r) => r.enabled).length,
        recentAlerts: state.alertFeed.slice(0, 8).map((a) => ({
          symbol: a.symbol,
          ruleName: a.ruleName,
          severity: a.severity,
          headline: a.headline,
          acknowledged: a.acknowledged,
        })),
      };
    case 'HEDGE':
      return {
        config: state.hedgeConfig,
        hasDraftFromStrat: Boolean(state.hedgeDraftStructure),
      };
    case 'PAIRS':
      return {
        leg1: state.symbol,
        leg2: state.pairsLeg2,
        basis: state.pairsBasis,
        engine: state.pairsEngine,
        entryZ: state.pairsEntryZ,
        exitZ: state.pairsExitZ,
        stopZ: state.pairsStopZ,
      };
    case 'ALLOC':
      return {
        basket: state.allocBasket,
        optimizer: state.allocConfig.selectedOptimizer,
        shrinkage: state.allocConfig.shrinkageTarget,
        linkage: state.allocConfig.linkage,
        maxWeightCap: state.allocConfig.maxWeightCap,
        alignedObs: state.allocData?.alignedDates?.length ?? 0,
      };
    case 'CREDIT':
      return {
        horizonYears: state.creditConfig.horizonYears,
        volBasis: state.creditConfig.volBasis,
        alignedObs: state.creditData?.alignedDates?.length ?? 0,
        sandboxEnabled: state.creditConfig.sandboxEnabled,
      };
    case 'SCRIPT': {
      const active = state.savedScripts.find((s) => s.id === state.activeScriptId);
      return active
        ? {
            scriptName: active.name,
            formula: active.formula,
            config: state.scriptConfig,
          }
        : undefined;
    }
    case 'SCAN':
      return {
        universe: state.scanUniverse,
        rowCount: state.scanRows.length,
        top5: state.scanRows.slice(0, 5).map((r) => ({
          symbol: r.symbol,
          rank: r.compositeRank,
          score: r.compositeScore,
          regime: r.regime,
          vrp: r.vrp,
        })),
        bottom3: state.scanRows.slice(-3).map((r) => ({
          symbol: r.symbol,
          rank: r.compositeRank,
          score: r.compositeScore,
          regime: r.regime,
        })),
      };
    case 'BLOTTER': {
      const trades = state.blotterTrades ?? [];
      const enriched = trades.map((t) => computeTradeExcursion(t));
      const stats = computeBlotterStats(enriched);
      return {
        totalTrades: stats.totalTrades,
        openCount: stats.openCount,
        closedCount: stats.closedCount,
        netPnl: stats.netPnl,
        winRate: stats.winRate,
        profitFactor: stats.profitFactor,
        expectancyR: stats.expectancyR,
        empiricalKelly: stats.empiricalKelly,
        avgEdgeRatio: stats.avgEdgeRatio,
        recentTrades: enriched.slice(0, 6).map((e) => ({
          symbol: e.trade.symbol,
          dir: e.trade.direction,
          status: e.trade.status,
          netPnl: e.netPnl,
          realizedR: e.realizedR,
          regime: e.trade.entrySnapshot.regimeLabel,
        })),
      };
    }
    default:
      return undefined;
  }
}

/**
 * Pure, deterministic, token-budgeted QuantStore telemetry serializer for the Co-Pilot drawer.
 * Strictly strips raw arrays, sanitizes NaN/Infinity, rounds to 4 decimals, and enforces <= maxChars.
 */
export function buildCopilotContext(
  state: QuantStoreState,
  opts: CopilotContextOptions = {},
): CopilotContextResult {
  const maxChars = Math.max(500, opts.maxChars ?? MAX_COPILOT_CONTEXT_CHARS);
  const includeWorkspaceSlice = opts.includeWorkspaceSlice !== false;

  const core = buildCoreTelemetry(state);
  const includedSections: string[] = ['meta'];
  const payload: Record<string, unknown> = {
    meta: sanitizeValue(core.meta),
  };

  if (core.volatilityAndTail) {
    payload.volatilityAndTail = sanitizeValue(core.volatilityAndTail);
    includedSections.push('volatilityAndTail');
  }
  if (core.derivatives) {
    payload.derivatives = sanitizeValue(core.derivatives);
    includedSections.push('derivatives');
  }
  if (core.macroAndEvents) {
    payload.macroAndEvents = sanitizeValue(core.macroAndEvents);
    includedSections.push('macroAndEvents');
  }

  if (includeWorkspaceSlice) {
    const wsSlice = buildWorkspaceSlice(state.workspace, state);
    if (wsSlice) {
      const cleanedSlice = sanitizeValue(wsSlice);
      if (cleanedSlice !== undefined) {
        payload.workspaceSlice = cleanedSlice;
        includedSections.push(`workspace:${state.workspace}`);
      }
    }
  }

  let jsonString = JSON.stringify(payload, null, 2);
  let truncated = false;

  // Progressive trimming if serialized payload exceeds hard budget
  if (jsonString.length > maxChars && payload.workspaceSlice) {
    delete payload.workspaceSlice;
    truncated = true;
    jsonString = JSON.stringify(payload, null, 2);
  }
  if (jsonString.length > maxChars && payload.macroAndEvents) {
    delete payload.macroAndEvents;
    truncated = true;
    jsonString = JSON.stringify(payload, null, 2);
  }
  if (jsonString.length > maxChars && payload.derivatives) {
    delete payload.derivatives;
    truncated = true;
    jsonString = JSON.stringify(payload, null, 2);
  }
  if (jsonString.length > maxChars) {
    jsonString = JSON.stringify(payload);
    truncated = true;
  }
  if (jsonString.length > maxChars) {
    jsonString = jsonString.slice(0, maxChars);
    truncated = true;
  }

  return {
    jsonString,
    estimatedTokens: Math.ceil(jsonString.length / 4),
    includedSections,
    truncated,
  };
}
