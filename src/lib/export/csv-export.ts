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
}

export const VALID_WORKSPACES = new Set<WorkspaceId>([
  'TAPE', 'STAT', 'VOL', 'EVT', 'OPT', 'FUND', 'XASSET', 'FACTOR', 'VAL', 'STRAT', 'SYNTH', 'STRESS',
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
