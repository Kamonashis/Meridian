import type { QuantStoreState } from '../../stores/quant-store';
import { getConditionedReturns } from '../../stores/quant-store';
import type {
  Interval,
  PortfolioPosition,
  PriceMode,
  Range,
  RegimeFilter,
  SeriesBasis,
  ThemeMode,
  WorkspaceId,
} from '../quant/types';
import { computeVaRComparison, fitGPD } from '../quant/evt';
import { runVaRBacktest, runVolatilityHorserace } from '../quant/validation';
import { evaluatePortfolioShock } from '../quant/stress';
import { buildHedgePresetLegs, runHistoricalHedgeReplay } from '../quant/hedge';
import { analyzePairs } from '../quant/pairs';
import { alignMultiReturnMatrix, runAllocationAnalysis, type HrpLinkage, type ShrinkageTarget } from '../quant/allocation';
import { analyzeCreditWorkspace } from '../quant/credit';
import type { AlertRule, AlertRuleScope, AlertSeverity, SignalRuleType } from '../quant/signals';
import type { SavedScript } from '../quant/script-engine';
import type { UniverseId } from '../data/universes';
import { computeTradeExcursion, type BlotterTrade } from '../quant/blotter';
import type { PinnedCopilotMemo } from '../../stores/quant-store';

export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * RFC-4180 cell encoder with:
 * - Blank cells for null / undefined / NaN / ±Infinity
 * - Formula-injection neutralization for untrusted string values
 * - Strict quoting when commas, quotes, or newlines appear
 */
export function escapeCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let str = String(value);
  if (FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface BuildCsvOptions {
  headers: string[];
  rows: CsvCell[][];
  metadata?: {
    symbol: string;
    workspace: WorkspaceId;
    range: Range;
    interval: Interval;
    benchmark: string;
    conditioning: string;
    generatedAt?: string;
  };
  includeMetadataHeader?: boolean;
  includeBom?: boolean;
}

export function buildCsv(options: BuildCsvOptions): string {
  const {
    headers,
    rows,
    metadata,
    includeMetadataHeader = false,
    includeBom = true,
  } = options;

  const lines: string[] = [];
  if (includeMetadataHeader && metadata) {
    const ts = metadata.generatedAt || new Date().toISOString();
    lines.push(`# Meridian Quant Terminal Export — ${escapeCsvCell(metadata.symbol)} [${metadata.workspace}]`);
    lines.push(`# Range: ${metadata.range} | Interval: ${metadata.interval} | Benchmark: ${metadata.benchmark}`);
    lines.push(`# Conditioning: ${metadata.conditioning}`);
    lines.push(`# Generated UTC: ${ts} | Methodology: RFC-4180 UTF-8 | Non-finite values emitted blank`);
  }

  lines.push(headers.map((h) => escapeCsvCell(h)).join(','));
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }

  const body = lines.join('\r\n');
  return includeBom ? `\uFEFF${body}` : body;
}

function isoDateOnly(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.length >= 10 ? raw.slice(0, 10) : raw;
}

function buildConditioningLabel(state: QuantStoreState): string {
  const regLabel = state.regimeFilter === 'ALL' ? 'ALL' : state.regimeFilter === 0 ? 'LOW_VOL' : state.regimeFilter === 1 ? 'NORMAL' : 'STRESS';
  return `Regime=${regLabel} | Basis=${state.seriesBasis} | PriceMode=${state.priceMode}`;
}

export function buildWorkspaceCsv(
  workspace: WorkspaceId,
  state: QuantStoreState,
  includeMetadataHeader = true,
): { filename: string; csv: string; rowCount: number } {
  const symSafe = state.symbol.replace(/[^A-Z0-9._-]/gi, '_');
  const dateStamp = new Date().toISOString().slice(0, 10);
  const metadata = {
    symbol: state.symbol,
    workspace,
    range: state.range,
    interval: state.interval,
    benchmark: state.benchmark,
    conditioning: buildConditioningLabel(state),
  };

  let headers: string[] = [];
  let rows: CsvCell[][] = [];
  const ctx = state.quantContext;

  switch (workspace) {
    case 'TAPE': {
      headers = ['date', 'open', 'high', 'low', 'close', 'split_adj_close', 'adj_close', 'total_return_index', 'volume', 'dollar_volume'];
      rows = (state.history?.bars ?? []).map((b) => [
        b.time,
        b.open,
        b.high,
        b.low,
        b.close,
        b.splitAdjClose,
        b.adjClose,
        b.totalReturnIndex,
        b.volume,
        b.dollarVolume,
      ]);
      break;
    }

    case 'STAT': {
      headers = ['date', 'close', 'raw_log_return', 'residual_return', 'rolling_beta_63d', 'rolling_r2_63d', 'regime_state'];
      if (ctx) {
        for (let i = 0; i < ctx.returnDates.length; i++) {
          rows.push([
            ctx.returnDates[i],
            ctx.closes[i + 1] ?? null,
            ctx.rawReturns[i] ?? null,
            ctx.residualReturns[i] ?? null,
            ctx.rollingBeta[i] ?? null,
            ctx.rollingR2[i] ?? null,
            ctx.returnRegimes[i] ?? null,
          ]);
        }
      }
      break;
    }

    case 'VOL': {
      headers = ['date', 'rv_21d_yz', 'rv_21d_c2c', 'ewma_vol', 'garch_11_vol', 'garch_cond_var', 'har_rv_fitted', 'regime_state'];
      if (ctx) {
        for (let i = 0; i < ctx.returnDates.length; i++) {
          rows.push([
            ctx.returnDates[i],
            ctx.rv21[i + 1] ?? null,
            ctx.c2c21[i + 1] ?? null,
            ctx.ewmaVol[i] ?? null,
            ctx.garchVol[i] ?? null,
            ctx.garchCondVar[i] ?? null,
            ctx.harRvFitted[i] ?? null,
            ctx.returnRegimes[i] ?? null,
          ]);
        }
      }
      break;
    }

    case 'EVT': {
      const cond = ctx ? getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter) : null;
      const rets = cond?.values ?? [];
      headers = ['metric', 'confidence', 'value', 'unit', 'sample_n'];
      if (rets.length >= 15) {
        const losses = rets.map((r) => -r);
        const gpd = fitGPD(losses, 0.95);
        rows.push(['POT Threshold u (95%)', 0.95, gpd.threshold, 'daily_log_loss', gpd.nTotal]);
        rows.push(['GPD Shape (xi)', 0.95, gpd.xi, 'param', gpd.nExceed]);
        rows.push(['GPD Scale (beta)', 0.95, gpd.beta, 'param', gpd.nExceed]);
        for (const c of [0.95, 0.99, 0.995]) {
          const cmp = computeVaRComparison(rets, c, 0.95);
          rows.push([`Historical VaR`, c, cmp.historicalVaR, 'daily_loss_frac', rets.length]);
          rows.push([`Historical ES`, c, cmp.historicalES, 'daily_loss_frac', rets.length]);
          rows.push([`Parametric VaR`, c, cmp.parametricVaR, 'daily_loss_frac', rets.length]);
          rows.push([`Cornish-Fisher VaR`, c, cmp.cornishFisherVaR, 'daily_loss_frac', rets.length]);
          rows.push([`EVT-GPD VaR`, c, cmp.evtVaR, 'daily_loss_frac', rets.length]);
          rows.push([`EVT-GPD ES`, c, cmp.evtES, 'daily_loss_frac', rets.length]);
        }
      }
      break;
    }

    case 'OPT': {
      headers = ['expiration', 'type', 'strike', 'bid', 'ask', 'mid', 'last', 'volume', 'open_interest', 'implied_vol', 'iv_estimated', 'in_the_money'];
      const opt = state.options;
      if (opt) {
        for (const c of opt.calls) {
          rows.push([isoDateOnly(c.expiration), 'CALL', c.strike, c.bid, c.ask, c.mid, c.lastPrice, c.volume, c.openInterest, c.impliedVolatility, c.ivEstimated, c.inTheMoney]);
        }
        for (const p of opt.puts) {
          rows.push([isoDateOnly(p.expiration), 'PUT', p.strike, p.bid, p.ask, p.mid, p.lastPrice, p.volume, p.openInterest, p.impliedVolatility, p.ivEstimated, p.inTheMoney]);
        }
      }
      break;
    }

    case 'FUND': {
      headers = ['period_type', 'fiscal_date', 'pit_announcement_date', 'pit_lag_days', 'revenue', 'gross_profit', 'operating_income', 'net_income', 'ebitda', 'free_cash_flow', 'total_debt', 'cash', 'equity', 'diluted_eps'];
      const f = state.fundamentals;
      if (f) {
        for (const p of [...f.quarterly, ...f.annual]) {
          rows.push([
            p.periodType,
            isoDateOnly(p.fiscalDate),
            isoDateOnly(p.announcementDate),
            p.pitLagDays,
            p.revenue,
            p.grossProfit,
            p.operatingIncome,
            p.netIncome,
            p.ebitda,
            p.freeCashFlow,
            p.totalDebt,
            p.cashAndEquivalents,
            p.stockholdersEquity,
            p.dilutedEPS,
          ]);
        }
      }
      break;
    }

    case 'XASSET': {
      const m = state.multi;
      const syms = m?.symbols ?? [];
      headers = ['date', ...syms.map((s) => `${s}_close`)];
      if (m) {
        for (let i = 0; i < m.alignedDates.length; i++) {
          rows.push([
            isoDateOnly(m.alignedDates[i]),
            ...syms.map((s) => m.series[s]?.closes[i] ?? null),
          ]);
        }
      }
      break;
    }

    case 'FACTOR': {
      const f = state.factors;
      const syms = f ? [...f.factorSymbols, f.primary, ...f.peers] : [];
      const uniqueSyms = Array.from(new Set(syms));
      headers = ['date', 'irx_pct', ...uniqueSyms.map((s) => `${s}_close`)];
      if (f) {
        for (let i = 0; i < f.alignedDates.length; i++) {
          rows.push([
            isoDateOnly(f.alignedDates[i]),
            f.irxPctSeries[i] ?? null,
            ...uniqueSyms.map((s) => f.closesMap[s]?.[i] ?? null),
          ]);
        }
      }
      break;
    }

    case 'VAL': {
      headers = ['model', 'n_obs', 'breaches', 'expected_breaches', 'breach_rate', 'lr_pof', 'p_pof', 'lr_ind', 'p_ind', 'lr_cc', 'p_cc', 'basel_zone', 'loss_to_es_ratio', 'acerbi_z2'];
      const cond = ctx ? getConditionedReturns(ctx, state.seriesBasis, state.regimeFilter) : null;
      if (cond && cond.values.length >= 60) {
        const bt = runVaRBacktest(cond.values, 0.99, 250);
        for (const r of bt) {
          rows.push([r.model, r.nObs, r.breaches, r.expectedBreaches, r.breachRate, r.lrPOF, r.pPOF, r.lrIND, r.pIND, r.lrCC, r.pCC, r.baselZone, r.lossToESRatio, r.acerbiZ2]);
        }
      }
      if (state.history && ctx && ctx.rawReturns.length >= 60) {
        const hr = runVolatilityHorserace(state.history.bars, ctx.rawReturns);
        rows.push([]);
        rows.push(['vol_model', 'qlike', 'mse', 'mz_intercept', 'mz_slope', 'mz_r2']);
        for (const r of hr.rows) {
          rows.push([r.model, r.qlike, r.mse, r.mzIntercept, r.mzSlope, r.mzRSquared]);
        }
      }
      break;
    }

    case 'STRAT': {
      headers = ['symbol', 'kind', 'side', 'option_type', 'strike', 'expiry_date', 'qty_or_contracts', 'entry_price', 'current_price', 'implied_vol'];
      for (const p of state.portfolioPositions.filter((pos) => pos.symbol === state.symbol)) {
        if (p.kind === 'EQUITY') {
          rows.push([p.symbol, p.kind, p.side, '', null, '', p.quantity, p.entryPrice, p.currentPrice, null]);
        } else {
          rows.push([p.symbol, p.kind, p.side, p.optionType, p.strike, isoDateOnly(p.expiryDate), p.contracts, p.entryPrice, p.currentPrice, p.impliedVol]);
        }
      }
      if (rows.length === 0 && state.options) {
        headers = ['expiration', 'type', 'strike', 'bid', 'ask', 'mid', 'implied_vol', 'open_interest'];
        for (const c of state.options.calls.slice(0, 25)) {
          rows.push([isoDateOnly(c.expiration), 'CALL', c.strike, c.bid, c.ask, c.mid, c.impliedVolatility, c.openInterest]);
        }
      }
      break;
    }

    case 'SYNTH': {
      headers = ['date', 'price', 'raw_return', 'residual_return', 'rv_21d', 'ewma_vol', 'garch_vol', 'rolling_beta', 'regime_state'];
      if (ctx) {
        for (let i = 0; i < ctx.returnDates.length; i++) {
          rows.push([
            ctx.returnDates[i],
            ctx.closes[i + 1] ?? null,
            ctx.rawReturns[i] ?? null,
            ctx.residualReturns[i] ?? null,
            ctx.rv21[i + 1] ?? null,
            ctx.ewmaVol[i] ?? null,
            ctx.garchVol[i] ?? null,
            ctx.rollingBeta[i] ?? null,
            ctx.returnRegimes[i] ?? null,
          ]);
        }
      }
      break;
    }

    case 'STRESS': {
      headers = ['id', 'kind', 'symbol', 'side', 'option_type', 'strike', 'expiry_date', 'qty_or_contracts', 'entry_price', 'current_price', 'implied_vol', 'dividend_yield'];
      for (const p of state.portfolioPositions) {
        if (p.kind === 'EQUITY') {
          rows.push([p.id, p.kind, p.symbol, p.side, '', null, '', p.quantity, p.entryPrice, p.currentPrice, null, null]);
        } else {
          rows.push([p.id, p.kind, p.symbol, p.side, p.optionType, p.strike, isoDateOnly(p.expiryDate), p.contracts, p.entryPrice, p.currentPrice, p.impliedVol, p.dividendYield]);
        }
      }
      if (state.stressData && state.portfolioPositions.length > 0) {
        const reval = evaluatePortfolioShock(state.portfolioPositions, state.stressData.spots, state.stressData.riskFreeRate, {
          globalSpotShockPct: -10,
          parallelIvShiftVolPts: 5,
          skewTiltVolPts: 2,
          rateShiftBps: 50,
          horizonDays: 1,
          spotVolCoupling: true,
          spotVolKappa: 0.8,
        });
        rows.push([]);
        rows.push(['stress_scenario', 'base_value', 'shocked_value', 'full_reval_pnl', 'full_reval_pct', 'taylor_pnl', 'convexity_residual']);
        rows.push(['Spot -10% / IV +5v / +50bps / 1d', reval.baseValue, reval.shockedValue, reval.fullPnL, reval.fullPnLPct, reval.taylorPnL, reval.convexityResidual]);
      }
      break;
    }

    case 'ALERT': {
      headers = [
        'symbol', 'signal_date', 'spot', 'daily_return', 'rv21', 'prev_regime', 'current_regime',
        'regime_flipped', 'evt_var99', 'hist_var99', 'evt_es99', 'loss_to_var99_ratio',
        'breached_var99', 'breached_es99', 'atm_iv', 'vrp_vol_pts', 'zero_gamma_flip',
        'zero_gamma_dist_pct', 'zero_gamma_cross', 'options_available', 'provenance',
      ];
      const snaps = Object.values(state.signalSnapshots).sort((a, b) => a.symbol.localeCompare(b.symbol));
      for (const s of snaps) {
        rows.push([
          s.symbol, s.signalDate, s.spot, s.dailyReturn, s.rv21, s.prevRegime, s.currentRegime,
          s.regimeFlipped, s.var99, s.histVar99, s.es99, s.lossToVar99Ratio,
          s.breachedVar99, s.breachedEs99, s.atmIv, s.vrp, s.zeroGammaFlip,
          s.zeroGammaDistPct, s.zeroGammaCross, s.optionsAvailable, s.provenance,
        ]);
      }
      rows.push([]);
      rows.push(['alert_id', 'triggered_at', 'signal_date', 'symbol', 'rule_id', 'rule_name', 'rule_type', 'severity', 'headline', 'detail', 'read', 'acknowledged']);
      for (const a of state.alertFeed) {
        rows.push([
          a.id, a.triggeredAt, a.signalDate, a.symbol, a.ruleId, a.ruleName, a.ruleType,
          a.severity, a.headline, a.detailLine, a.read, a.acknowledged,
        ]);
      }
      break;
    }

    case 'HEDGE': {
      headers = [
        'step', 'label', 'spot', 'implied_vol', 'option_value', 'option_delta_shares',
        'shares_held', 'trade_action', 'trade_shares', 'cum_net_pnl', 'cum_gamma',
        'cum_theta', 'cum_vega_vanna', 'cum_cost_drag', 'cum_residual',
      ];
      if (state.history && state.history.bars.length >= 4) {
        const bars = state.history.bars;
        const cfg = state.hedgeConfig;
        const sliceLen = Math.min(bars.length, Math.max(5, cfg.horizonDays + 1));
        const subBars = bars.slice(-sliceLen);
        const s0 = subBars[0]?.splitAdjClose ?? state.history.meta.regularMarketPrice ?? 100;
        const entryIv = Math.max(0.05, cfg.entryIvPct / 100);
        const rf = state.options?.riskFreeRate ?? 0.043;
        const div = state.options?.dividendYield ?? 0.005;
        const periodsPerYear = state.interval === '1h' ? 252 * 6.5 : state.interval === '15m' ? 252 * 26 : 252;
        const legs =
          state.hedgeDraftStructure && state.hedgeDraftStructure.symbol === state.symbol && state.hedgeDraftStructure.legs.length > 0
            ? state.hedgeDraftStructure.legs
            : buildHedgePresetLegs(cfg.preset, s0, Math.max(5, cfg.horizonDays), rf, entryIv, div, periodsPerYear);
        const replay = runHistoricalHedgeReplay(subBars, {
          horizonDays: Math.max(3, subBars.length - 1),
          periodsPerYear,
          r: rf,
          q: div,
          entryIv,
          realizedVol: Math.max(0.05, cfg.realizedVolPct / 100),
          legs,
          slippageBps: cfg.slippageBps,
          fixedStepBars: cfg.fixedStepBars,
          deltaBandThreshold: cfg.deltaBand,
          riskAversionGamma: cfg.riskAversionGamma,
          ivPathMode: cfg.ivPathMode,
          spotVolBeta: cfg.spotVolBeta,
        });
        const focus = replay.rules[cfg.focusRule] ?? replay.rules.whalley_wilmott;
        for (const pt of focus.steps) {
          rows.push([
            pt.step, pt.label, pt.spot, pt.impliedVol, pt.optionValue, pt.optionDelta,
            pt.sharesHeld, pt.tradeAction, pt.tradeShares, pt.cumNetPnL,
            pt.cumGammaCapture, pt.cumThetaCarry, pt.cumVegaVannaPnL,
            pt.cumTransactionCost, pt.cumResidualPnL,
          ]);
        }
      }
      break;
    }

    case 'PAIRS': {
      headers = [
        'date', 'leg1_close', 'leg2_close', 'kalman_alpha', 'kalman_beta',
        'kalman_beta_std', 'kalman_z', 'rolling_ols_beta', 'position', 'equity_curve',
      ];
      if (state.history && state.pairsLeg2History && state.history.bars.length >= 15 && state.pairsLeg2History.bars.length >= 15) {
        const res = analyzePairs({
          barsY: state.history.bars,
          barsX: state.pairsLeg2History.bars,
          basis: state.pairsBasis,
          kalmanDelta: state.pairsKalmanDelta,
          backtestConfig: {
            entryZ: state.pairsEntryZ,
            exitZ: state.pairsExitZ,
            stopZ: state.pairsStopZ,
            costBps: state.pairsCostBps,
          },
        });
        const bt = state.pairsEngine === 'kalman' ? res.backtestKalman : res.backtestRollingOls;
        for (let i = 0; i < res.aligned.nObs; i++) {
          rows.push([
            res.aligned.dates[i],
            res.aligned.rawY[i],
            res.aligned.rawX[i],
            res.kalman.alpha[i],
            res.kalman.beta[i],
            res.kalman.betaStd[i],
            res.kalman.zScore[i],
            res.rollingOlsBeta[i],
            bt.positions[i],
            bt.equityCurve[i],
          ]);
        }
      }
      break;
    }

    case 'ALLOC': {
      const syms = state.allocBasket;
      headers = [
        'optimizer', 'ann_return', 'ann_vol', 'sharpe', 'sortino', 'max_drawdown',
        'cvar_95_daily', 'effective_bets', 'diversification_ratio', 'ann_turnover',
        ...syms.map((s) => `w_${s}`),
      ];
      if (state.allocData && state.allocData.alignedDates.length >= 20) {
        const aligned = alignMultiReturnMatrix(state.allocData, state.allocBasket, state.regimeFilter);
        if (aligned.nAssets >= 2 && aligned.nObs >= 15) {
          const res = runAllocationAnalysis({
            aligned,
            shrinkageTarget: state.allocConfig.shrinkageTarget,
            linkage: state.allocConfig.linkage,
            maxWeightCap: state.allocConfig.maxWeightCap,
            blViews: state.allocConfig.blViews,
            blRiskAversion: state.allocConfig.blRiskAversion,
            blTau: state.allocConfig.blTau,
            wfWindowDays: state.allocConfig.wfWindowDays,
            wfCadence: state.allocConfig.wfCadence,
            wfCostBps: state.allocConfig.wfCostBps,
          });
          for (const key of ['hrp', 'erc', 'msr', 'gmv', 'min_cvar', 'bl', 'ew'] as const) {
            const p = res.portfolios[key];
            rows.push([
              p.label, p.annReturn, p.annVol, p.sharpe, p.sortino ?? null,
              p.maxDrawdown ?? null, p.historicalCvar95Daily, p.effectiveBets,
              p.diversificationRatio, p.turnoverAvg ?? null,
              ...aligned.symbols.map((_, idx) => p.weights[idx] ?? null),
            ]);
          }
        }
      }
      break;
    }

    case 'CREDIT': {
      headers = [
        'date', 'slope_10y_3m_bps', 'is_inverted', 'hyg_lqd_norm', 'hyg_ief_norm',
        'lqd_ief_norm', 'credit_stress_z', 'symbol_close', 'merton_dd', 'merton_spread_bps',
      ];
      if (state.creditData && state.creditData.alignedDates.length >= 10) {
        const summary = analyzeCreditWorkspace(state.creditData, {
          horizonYears: state.creditConfig.horizonYears,
          volBasis: state.creditConfig.volBasis,
          overrideEquity: state.creditConfig.sandboxEnabled ? state.creditConfig.overrideEquity : null,
          overrideDebt: state.creditConfig.sandboxEnabled ? state.creditConfig.overrideDebt : null,
          overrideVol: state.creditConfig.sandboxEnabled ? state.creditConfig.overrideVol : null,
          equityShockPct: state.creditConfig.equityShockPct,
          volShockPts: state.creditConfig.volShockPts,
          debtShockPct: state.creditConfig.debtShockPct,
        });
        for (const pt of summary.series) {
          rows.push([
            pt.date, pt.slope10y3mBps, pt.isInverted, pt.hygLqdNorm, pt.hygIefNorm,
            pt.lqdIefNorm, pt.creditStressZ, pt.symbolClose, pt.rollingDd, pt.rollingSpreadBps,
          ]);
        }
      }
      break;
    }

    case 'SCRIPT': {
      headers = ['id', 'name', 'formula', 'description', 'createdAt'];
      for (const sc of state.savedScripts) {
        rows.push([sc.id, sc.name, sc.formula, sc.description ?? '', sc.createdAt]);
      }
      break;
    }

    case 'SCAN': {
      headers = [
        'rank', 'symbol', 'sector', 'last', 'chg1d', 'ret21d', 'ret63d', 'mom12_1',
        'dist52wHigh', 'aboveSma50', 'rv21', 'rv63', 'garchVol', 'regime', 'regimeFlipped',
        'var99', 'var99Breach', 'maxDd1y', 'beta63', 'resMomRaw', 'resMomZ', 'lowVolZ',
        'babZ', 'atmIv', 'vrp', 'vrpZ', 'zeroGammaDistPct', 'compositeScore',
      ];
      for (const r of state.scanRows) {
        rows.push([
          r.compositeRank, r.symbol, r.sector, r.last, r.chg1d, r.ret21d, r.ret63d, r.mom12_1,
          r.dist52wHigh, r.aboveSma50, r.rv21, r.rv63, r.garchVol, r.regime, r.regimeFlipped,
          r.var99, r.var99Breach, r.maxDd1y, r.beta63, r.resMomRaw, r.resMomZ, r.lowVolZ,
          r.babZ, r.atmIv, r.vrp, r.vrpZ, r.zeroGammaDistPct, r.compositeScore,
        ]);
      }
      break;
    }

    case 'BLOTTER': {
      headers = [
        'id', 'symbol', 'direction', 'asset_class', 'status', 'quantity',
        'entry_date', 'entry_price', 'stop_loss_price', 'target_price', 'exit_date', 'exit_price', 'fees',
        'gross_pnl', 'net_pnl', 'return_pct', 'realized_r', 'mae_pct', 'mfe_pct', 'edge_ratio', 'data_basis',
        'source_workspace', 'tags', 'thesis', 'post_mortem',
        'entry_regime_label', 'entry_rv21', 'entry_garch_vol', 'entry_atm_iv', 'entry_vrp_vol_pts',
        'entry_zero_gamma_flip', 'entry_dist_to_flip_pct', 'entry_beta63', 'entry_r2_63', 'entry_evt_var99_daily',
      ];
      for (const t of state.blotterTrades) {
        const e = computeTradeExcursion(t);
        const sn = t.entrySnapshot;
        rows.push([
          t.id, t.symbol, t.direction, t.assetClass, t.status, t.quantity,
          t.entryDate, t.entryPrice, t.stopLossPrice, t.targetPrice, t.exitDate, t.exitPrice, t.fees,
          e.grossPnl, e.netPnl, e.returnPct, e.realizedR, e.maePct, e.mfePct, e.edgeRatio, e.dataBasis,
          t.sourceWorkspace, t.tags.join(';'), t.thesis, t.postMortem,
          sn.regimeLabel, sn.rv21, sn.garchVol, sn.atmIv, sn.vrpVolPts,
          sn.zeroGammaFlip, sn.distToFlipPct, sn.beta63, sn.rSquared63, sn.evtVar99Daily,
        ]);
      }
      break;
    }
  }

  const csv = buildCsv({
    headers,
    rows,
    metadata,
    includeMetadataHeader,
    includeBom: true,
  });

  return {
    filename: `meridian_${symSafe}_${workspace.toLowerCase()}_${dateStamp}.csv`,
    csv,
    rowCount: rows.length,
  };
}

export interface MeridianJsonSnapshot {
  version: 1;
  exportedAt: string;
  symbol: string;
  workspace: WorkspaceId;
  range: Range;
  interval: Interval;
  priceMode: PriceMode;
  theme: ThemeMode;
  benchmark: string;
  peers: string[];
  factorPeers: string[];
  regimeFilter: RegimeFilter;
  seriesBasis: SeriesBasis;
  showOptionsLevelsOnTape: boolean;
  activeCrisisId: string;
  customCrisisWindow: { start: string; end: string };
  portfolioPositions: PortfolioPosition[];
  alertRules?: AlertRule[];
  pairsLeg2?: string;
  pairsBasis?: 'log' | 'level';
  pairsEngine?: 'kalman' | 'rolling_ols';
  pairsKalmanDelta?: number;
  allocBasket?: string[];
  allocLinkage?: HrpLinkage;
  allocShrinkage?: ShrinkageTarget;
  allocCap?: number;
  creditHorizon?: 1 | 2 | 5;
  savedScripts?: SavedScript[];
  activeScriptId?: string;
  activeScanUniverse?: UniverseId;
  blotterTrades?: BlotterTrade[];
  pinnedCopilotMemo?: PinnedCopilotMemo | null;
}

export const VALID_WORKSPACES = new Set<WorkspaceId>([
  'TAPE', 'STAT', 'VOL', 'EVT', 'OPT', 'FUND', 'XASSET', 'FACTOR', 'VAL', 'STRAT', 'SYNTH', 'STRESS', 'ALERT', 'HEDGE', 'PAIRS', 'ALLOC', 'CREDIT', 'SCRIPT', 'SCAN', 'BLOTTER',
]);
export const VALID_RANGES = new Set<Range>(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max']);
export const VALID_INTERVALS = new Set<Interval>(['1m', '5m', '15m', '1h', '1d', '1wk', '1mo']);
export const VALID_PRICE_MODES = new Set<PriceMode>(['nominal', 'splitAdj', 'totalReturn']);
export const SYMBOL_SAFE_RE = /^[A-Z0-9.\-^=]{1,16}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidPortfolioPosition(raw: unknown): raw is PortfolioPosition {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== 'string' || p.id.length > 80) return false;
  if (typeof p.symbol !== 'string' || !SYMBOL_SAFE_RE.test(p.symbol.toUpperCase())) return false;
  if (p.side !== 'LONG' && p.side !== 'SHORT') return false;
  if (p.kind === 'EQUITY') {
    return (
      typeof p.quantity === 'number' && Number.isFinite(p.quantity) && p.quantity > 0 &&
      typeof p.entryPrice === 'number' && Number.isFinite(p.entryPrice) && p.entryPrice >= 0 &&
      typeof p.currentPrice === 'number' && Number.isFinite(p.currentPrice) && p.currentPrice >= 0
    );
  }
  if (p.kind === 'OPTION') {
    return (
      (p.optionType === 'CALL' || p.optionType === 'PUT') &&
      typeof p.strike === 'number' && Number.isFinite(p.strike) && p.strike > 0 &&
      typeof p.expiryDate === 'string' && ISO_DATE_RE.test(p.expiryDate) &&
      typeof p.contracts === 'number' && Number.isFinite(p.contracts) && p.contracts > 0 &&
      typeof p.multiplier === 'number' && Number.isFinite(p.multiplier) && p.multiplier > 0 &&
      typeof p.entryPrice === 'number' && Number.isFinite(p.entryPrice) && p.entryPrice >= 0 &&
      typeof p.currentPrice === 'number' && Number.isFinite(p.currentPrice) && p.currentPrice >= 0 &&
      typeof p.impliedVol === 'number' && Number.isFinite(p.impliedVol) && p.impliedVol > 0 && p.impliedVol <= 5 &&
      typeof p.dividendYield === 'number' && Number.isFinite(p.dividendYield) && p.dividendYield >= 0 && p.dividendYield <= 0.5
    );
  }
  return false;
}

export function buildJsonSnapshot(state: QuantStoreState): MeridianJsonSnapshot {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    symbol: state.symbol,
    workspace: state.workspace,
    range: state.range,
    interval: state.interval,
    priceMode: state.priceMode,
    theme: state.theme,
    benchmark: state.benchmark,
    peers: [...state.peers],
    factorPeers: [...state.factorPeers],
    regimeFilter: state.regimeFilter,
    seriesBasis: state.seriesBasis,
    showOptionsLevelsOnTape: state.showOptionsLevelsOnTape,
    activeCrisisId: state.activeCrisisId,
    customCrisisWindow: { ...state.customCrisisWindow },
    portfolioPositions: state.portfolioPositions.map((p) => ({ ...p })),
    alertRules: state.alertRules.map((r) => ({ ...r, params: { ...r.params } })),
    pairsLeg2: state.pairsLeg2,
    pairsBasis: state.pairsBasis,
    pairsEngine: state.pairsEngine,
    pairsKalmanDelta: state.pairsKalmanDelta,
    allocBasket: [...state.allocBasket],
    allocLinkage: state.allocConfig.linkage,
    allocShrinkage: state.allocConfig.shrinkageTarget,
    allocCap: state.allocConfig.maxWeightCap,
    creditHorizon: state.creditConfig.horizonYears,
    savedScripts: state.savedScripts.map((s) => ({ ...s })),
    activeScriptId: state.activeScriptId,
    activeScanUniverse: state.scanUniverse,
    blotterTrades: state.blotterTrades.map((t) => ({
      ...t,
      tags: [...t.tags],
      entrySnapshot: { ...t.entrySnapshot },
    })),
    pinnedCopilotMemo: state.pinnedCopilotMemo ? { ...state.pinnedCopilotMemo } : null,
  };
}

export function parseAndValidateJsonSnapshot(rawJson: string): {
  snapshot: Partial<MeridianJsonSnapshot> | null;
  error: string | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { snapshot: null, error: 'Invalid JSON file format.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { snapshot: null, error: 'Snapshot root must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) {
    return { snapshot: null, error: `Unsupported snapshot version (${String(obj.version)}).` };
  }

  const out: Partial<MeridianJsonSnapshot> = { version: 1 };

  if (typeof obj.symbol === 'string' && SYMBOL_SAFE_RE.test(obj.symbol.trim().toUpperCase())) {
    out.symbol = obj.symbol.trim().toUpperCase();
  }
  if (typeof obj.workspace === 'string' && VALID_WORKSPACES.has(obj.workspace as WorkspaceId)) {
    out.workspace = obj.workspace as WorkspaceId;
  }
  if (typeof obj.range === 'string' && VALID_RANGES.has(obj.range as Range)) {
    out.range = obj.range as Range;
  }
  if (typeof obj.interval === 'string' && VALID_INTERVALS.has(obj.interval as Interval)) {
    out.interval = obj.interval as Interval;
  }
  if (typeof obj.priceMode === 'string' && VALID_PRICE_MODES.has(obj.priceMode as PriceMode)) {
    out.priceMode = obj.priceMode as PriceMode;
  }
  if (obj.theme === 'dark' || obj.theme === 'light') {
    out.theme = obj.theme;
  }
  if (typeof obj.benchmark === 'string' && SYMBOL_SAFE_RE.test(obj.benchmark.trim().toUpperCase())) {
    out.benchmark = obj.benchmark.trim().toUpperCase();
  }
  if (Array.isArray(obj.peers)) {
    out.peers = obj.peers
      .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
      .map((s) => s.trim().toUpperCase())
      .slice(0, 8);
  }
  if (Array.isArray(obj.factorPeers)) {
    out.factorPeers = obj.factorPeers
      .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
      .map((s) => s.trim().toUpperCase())
      .slice(0, 6);
  }
  if (obj.regimeFilter === 'ALL' || obj.regimeFilter === 0 || obj.regimeFilter === 1 || obj.regimeFilter === 2) {
    out.regimeFilter = obj.regimeFilter;
  }
  if (obj.seriesBasis === 'RAW' || obj.seriesBasis === 'RESIDUAL') {
    out.seriesBasis = obj.seriesBasis;
  }
  if (typeof obj.showOptionsLevelsOnTape === 'boolean') {
    out.showOptionsLevelsOnTape = obj.showOptionsLevelsOnTape;
  }
  if (typeof obj.activeCrisisId === 'string' && obj.activeCrisisId.length <= 40) {
    out.activeCrisisId = obj.activeCrisisId;
  }
  if (obj.customCrisisWindow && typeof obj.customCrisisWindow === 'object') {
    const cw = obj.customCrisisWindow as Record<string, unknown>;
    if (
      typeof cw.start === 'string' && ISO_DATE_RE.test(cw.start) &&
      typeof cw.end === 'string' && ISO_DATE_RE.test(cw.end) &&
      cw.start < cw.end
    ) {
      out.customCrisisWindow = { start: cw.start, end: cw.end };
    }
  }
  if (Array.isArray(obj.portfolioPositions)) {
    out.portfolioPositions = obj.portfolioPositions.filter(isValidPortfolioPosition).slice(0, 50);
  }
  if (Array.isArray(obj.alertRules)) {
    const validTypes = new Set<SignalRuleType>(['REGIME_FLIP', 'VAR_BREACH', 'VRP_EXTREME', 'ZERO_GAMMA_CROSS', 'CUSTOM_SCRIPT']);
    const validScopes = new Set<AlertRuleScope>(['ACTIVE_WATCHLIST', 'ALL_WATCHLISTS', 'SYMBOL']);
    const validSevs = new Set<AlertSeverity>(['CRITICAL', 'WARNING', 'INFO']);
    const cleanedRules: AlertRule[] = [];
    for (const raw of obj.alertRules) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      if (
        typeof r.id !== 'string' || r.id.length > 80 ||
        typeof r.name !== 'string' || r.name.length > 100 ||
        typeof r.enabled !== 'boolean' ||
        typeof r.scope !== 'string' || !validScopes.has(r.scope as AlertRuleScope) ||
        typeof r.type !== 'string' || !validTypes.has(r.type as SignalRuleType) ||
        typeof r.severity !== 'string' || !validSevs.has(r.severity as AlertSeverity) ||
        typeof r.cooldownHours !== 'number' || !Number.isFinite(r.cooldownHours) || r.cooldownHours < 0 || r.cooldownHours > 720 ||
        !r.params || typeof r.params !== 'object'
      ) continue;
      cleanedRules.push({
        id: r.id,
        name: r.name,
        enabled: r.enabled,
        scope: r.scope as AlertRuleScope,
        symbol: typeof r.symbol === 'string' && SYMBOL_SAFE_RE.test(r.symbol.trim().toUpperCase())
          ? r.symbol.trim().toUpperCase()
          : undefined,
        type: r.type as SignalRuleType,
        params: r.params as AlertRule['params'],
        severity: r.severity as AlertSeverity,
        cooldownHours: r.cooldownHours,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
      });
      if (cleanedRules.length >= 40) break;
    }
    if (cleanedRules.length > 0) out.alertRules = cleanedRules;
  }
  if (Array.isArray(obj.savedScripts)) {
    const cleanedScripts: SavedScript[] = [];
    for (const raw of obj.savedScripts) {
      if (!raw || typeof raw !== 'object') continue;
      const s = raw as Record<string, unknown>;
      if (
        typeof s.id === 'string' && s.id.length <= 80 &&
        typeof s.name === 'string' && s.name.length <= 100 &&
        typeof s.formula === 'string' && s.formula.length <= 1000
      ) {
        cleanedScripts.push({
          id: s.id,
          name: s.name,
          formula: s.formula,
          description: typeof s.description === 'string' ? s.description.slice(0, 300) : undefined,
          createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
        });
      }
      if (cleanedScripts.length >= 50) break;
    }
    if (cleanedScripts.length > 0) out.savedScripts = cleanedScripts;
  }
  if (typeof obj.activeScriptId === 'string' && obj.activeScriptId.length <= 80) {
    out.activeScriptId = obj.activeScriptId;
  }
  if (
    obj.activeScanUniverse === 'NIFTY50' ||
    obj.activeScanUniverse === 'NASDAQ100' ||
    obj.activeScanUniverse === 'SP500_SECTORS' ||
    obj.activeScanUniverse === 'CUSTOM'
  ) {
    out.activeScanUniverse = obj.activeScanUniverse;
  }

  if (typeof obj.pairsLeg2 === 'string' && SYMBOL_SAFE_RE.test(obj.pairsLeg2.trim().toUpperCase())) {
    out.pairsLeg2 = obj.pairsLeg2.trim().toUpperCase();
  }
  if (obj.pairsBasis === 'log' || obj.pairsBasis === 'level') {
    out.pairsBasis = obj.pairsBasis;
  }
  if (obj.pairsEngine === 'kalman' || obj.pairsEngine === 'rolling_ols') {
    out.pairsEngine = obj.pairsEngine;
  }
  if (typeof obj.pairsKalmanDelta === 'number' && Number.isFinite(obj.pairsKalmanDelta) && obj.pairsKalmanDelta > 0 && obj.pairsKalmanDelta <= 0.05) {
    out.pairsKalmanDelta = obj.pairsKalmanDelta;
  }
  if (Array.isArray(obj.allocBasket)) {
    const cleaned = Array.from(
      new Set(
        obj.allocBasket
          .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
          .map((s) => s.trim().toUpperCase()),
      ),
    ).slice(0, 15);
    if (cleaned.length >= 3) out.allocBasket = cleaned;
  }
  if (obj.allocLinkage === 'single' || obj.allocLinkage === 'average' || obj.allocLinkage === 'ward') {
    out.allocLinkage = obj.allocLinkage;
  }
  if (obj.allocShrinkage === 'constant_corr' || obj.allocShrinkage === 'scaled_identity') {
    out.allocShrinkage = obj.allocShrinkage;
  }
  if (typeof obj.allocCap === 'number' && Number.isFinite(obj.allocCap) && obj.allocCap >= 0.15 && obj.allocCap <= 1.0) {
    out.allocCap = obj.allocCap;
  }
  if (obj.creditHorizon === 1 || obj.creditHorizon === 2 || obj.creditHorizon === 5) {
    out.creditHorizon = obj.creditHorizon;
  }
  if (Array.isArray(obj.blotterTrades)) {
    const validTrades: BlotterTrade[] = [];
    for (const raw of obj.blotterTrades) {
      if (!raw || typeof raw !== 'object') continue;
      const t = raw as Record<string, unknown>;
      if (
        typeof t.id === 'string' && t.id.length <= 80 &&
        typeof t.symbol === 'string' && SYMBOL_SAFE_RE.test(t.symbol.trim().toUpperCase()) &&
        (t.direction === 'LONG' || t.direction === 'SHORT') &&
        (t.status === 'OPEN' || t.status === 'CLOSED') &&
        typeof t.quantity === 'number' && Number.isFinite(t.quantity) && t.quantity > 0 &&
        typeof t.entryPrice === 'number' && Number.isFinite(t.entryPrice) && t.entryPrice > 0 &&
        typeof t.entryDate === 'string' && ISO_DATE_RE.test(t.entryDate) &&
        t.entrySnapshot && typeof t.entrySnapshot === 'object'
      ) {
        validTrades.push(raw as BlotterTrade);
      }
      if (validTrades.length >= 200) break;
    }
    out.blotterTrades = validTrades;
  }
  if (obj.pinnedCopilotMemo && typeof obj.pinnedCopilotMemo === 'object') {
    const m = obj.pinnedCopilotMemo as Record<string, unknown>;
    if (typeof m.content === 'string' && m.content.trim().length > 0) {
      out.pinnedCopilotMemo = {
        content: m.content.slice(0, 8000),
        symbol: typeof m.symbol === 'string' ? m.symbol.slice(0, 16) : 'AAPL',
        workspace: VALID_WORKSPACES.has(m.workspace as WorkspaceId) ? (m.workspace as WorkspaceId) : 'TAPE',
        pinnedAt: typeof m.pinnedAt === 'string' ? m.pinnedAt : new Date().toISOString(),
        model: typeof m.model === 'string' ? m.model.slice(0, 64) : undefined,
      };
    }
  }

  return { snapshot: out, error: null };
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
