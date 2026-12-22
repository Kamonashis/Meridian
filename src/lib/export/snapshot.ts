import lzString from 'lz-string';
const { compressToEncodedURIComponent, decompressFromEncodedURIComponent } = lzString;
import type { QuantStoreState } from '../../stores/quant-store';
import type {
  Interval,
  PortfolioPosition,
  PriceMode,
  Range,
  RegimeFilter,
  SeriesBasis,
  WorkspaceId,
} from '../quant/types';
import {
  SYMBOL_SAFE_RE,
  VALID_INTERVALS,
  VALID_PRICE_MODES,
  VALID_RANGES,
  VALID_WORKSPACES,
  isValidPortfolioPosition,
} from './csv-export';
import type { UniverseId } from '../data/universes';

export const MAX_SNAPSHOT_URL_LENGTH = 2000;

export interface CompressedSnapshotPayload {
  v: 1;
  pm?: PriceMode;
  peers?: string[];
  fp?: string[];
  gex?: boolean;
  cid?: string;
  cw?: [string, string];
  book?: PortfolioPosition[];
  p2?: string;
  pb?: 'log' | 'level';
  kd?: number;
  pe?: 'kalman' | 'rolling_ols';
  ab?: string[];
  al?: 'single' | 'average' | 'ward';
  at?: 'constant_corr' | 'scaled_identity';
  ac?: number;
  ch?: 1 | 2 | 5;
  sid?: string;
  su?: UniverseId;
}

export interface DecodedSnapshot {
  symbol?: string;
  workspace?: WorkspaceId;
  range?: Range;
  interval?: Interval;
  benchmark?: string;
  regimeFilter?: RegimeFilter;
  seriesBasis?: SeriesBasis;
  priceMode?: PriceMode;
  peers?: string[];
  factorPeers?: string[];
  showOptionsLevelsOnTape?: boolean;
  activeCrisisId?: string;
  customCrisisWindow?: { start: string; end: string };
  portfolioPositions?: PortfolioPosition[];
  pairsLeg2?: string;
  pairsBasis?: 'log' | 'level';
  pairsKalmanDelta?: number;
  pairsEngine?: 'kalman' | 'rolling_ols';
  allocBasket?: string[];
  allocConfig?: {
    linkage?: 'single' | 'average' | 'ward';
    shrinkageTarget?: 'constant_corr' | 'scaled_identity';
    maxWeightCap?: number;
  };
  creditConfig?: {
    horizonYears?: 1 | 2 | 5;
  };
  activeScriptId?: string;
  scanUniverse?: UniverseId;
  hasParams: boolean;
  warning: string | null;
}

export interface EncodedSnapshotResult {
  url: string;
  queryString: string;
  length: number;
  overBudget: boolean;
  droppedFields: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Encodes current workspace state into a hybrid URL:
 * readable query params (`sym, ws, range, int, bm, reg, basis`) + compressed `&snap=`
 * strictly bounded to 2,000 characters with graceful secondary-field shedding.
 */
export function encodeSnapshotUrl(
  state: QuantStoreState,
  baseHref?: string,
): EncodedSnapshotResult {
  const base =
    baseHref ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'http://localhost:3000/');

  const params = new URLSearchParams();
  params.set('sym', state.symbol);
  params.set('ws', state.workspace);
  params.set('range', state.range);
  params.set('int', state.interval);
  if (state.benchmark) params.set('bm', state.benchmark);
  if (state.regimeFilter !== 'ALL') params.set('reg', String(state.regimeFilter));
  if (state.seriesBasis !== 'RAW') params.set('basis', state.seriesBasis);

  const payload: CompressedSnapshotPayload = { v: 1 };
  if (state.priceMode !== 'splitAdj') payload.pm = state.priceMode;
  if (state.peers.length > 0) payload.peers = state.peers.slice(0, 8);
  if (state.factorPeers.length > 0) payload.fp = state.factorPeers.slice(0, 6);
  if (!state.showOptionsLevelsOnTape) payload.gex = false;
  if (state.workspace === 'STRESS') {
    payload.cid = state.activeCrisisId;
    payload.cw = [state.customCrisisWindow.start, state.customCrisisWindow.end];
    if (state.portfolioPositions.length > 0) {
      payload.book = state.portfolioPositions.slice(0, 25);
    }
  }
  if (state.workspace === 'PAIRS') {
    payload.p2 = state.pairsLeg2;
    if (state.pairsBasis !== 'log') payload.pb = state.pairsBasis;
    if (state.pairsKalmanDelta !== 1e-4) payload.kd = state.pairsKalmanDelta;
    if (state.pairsEngine !== 'kalman') payload.pe = state.pairsEngine;
  }
  if (state.workspace === 'ALLOC') {
    if (state.allocBasket.length >= 3) payload.ab = state.allocBasket.slice(0, 15);
    if (state.allocConfig.linkage !== 'single') payload.al = state.allocConfig.linkage;
    if (state.allocConfig.shrinkageTarget !== 'constant_corr') payload.at = state.allocConfig.shrinkageTarget;
    if (state.allocConfig.maxWeightCap !== 0.4) payload.ac = Number(state.allocConfig.maxWeightCap.toFixed(2));
  }
  if (state.workspace === 'CREDIT') {
    if (state.creditConfig.horizonYears !== 1) payload.ch = state.creditConfig.horizonYears;
  }
  if (state.workspace === 'SCRIPT' && state.activeScriptId) {
    payload.sid = state.activeScriptId.slice(0, 64);
  }
  if (state.workspace === 'SCAN' && state.scanUniverse) {
    payload.su = state.scanUniverse;
  }

  const droppedFields: string[] = [];
  const buildUrl = (pl: CompressedSnapshotPayload): { url: string; qs: string } => {
    const p = new URLSearchParams(params.toString());
    const keys = Object.keys(pl).filter((k) => k !== 'v');
    if (keys.length > 0) {
      const compressed = compressToEncodedURIComponent(JSON.stringify(pl));
      p.set('snap', compressed);
    }
    const qs = `?${p.toString()}`;
    return { url: `${base}${qs}`, qs };
  };

  let curPayload: CompressedSnapshotPayload = { ...payload };
  let built = buildUrl(curPayload);

  // Shed secondary state gracefully if exceeding 2,000-character URL budget
  const shedOrder: { key: keyof CompressedSnapshotPayload; label: string }[] = [
    { key: 'peers', label: 'XASSET peers' },
    { key: 'fp', label: 'FACTOR peers' },
    { key: 'kd', label: 'Kalman delta' },
    { key: 'ab', label: 'ALLOC basket' },
    { key: 'book', label: 'STRESS portfolio book' },
    { key: 'cw', label: 'custom crisis dates' },
    { key: 'cid', label: 'crisis preset' },
  ];

  for (const step of shedOrder) {
    if (built.url.length <= MAX_SNAPSHOT_URL_LENGTH) break;
    if (curPayload[step.key] !== undefined) {
      delete curPayload[step.key];
      droppedFields.push(step.label);
      built = buildUrl(curPayload);
    }
  }

  return {
    url: built.url,
    queryString: built.qs,
    length: built.url.length,
    overBudget: built.url.length > MAX_SNAPSHOT_URL_LENGTH || droppedFields.includes('STRESS portfolio book'),
    droppedFields,
  };
}

/**
 * Decodes and strictly validates URL snapshot parameters.
 * Never throws on malformed, truncated, or tampered links; emits a non-blocking warning string.
 */
export function decodeSnapshotFromSearch(search: string): DecodedSnapshot {
  const out: DecodedSnapshot = { hasParams: false, warning: null };
  if (!search || search === '?') return out;

  const warnings: string[] = [];
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return { hasParams: false, warning: 'Malformed URL query string ignored.' };
  }

  const rawSym = params.get('sym');
  if (rawSym !== null) {
    out.hasParams = true;
    const clean = rawSym.trim().toUpperCase();
    if (SYMBOL_SAFE_RE.test(clean)) out.symbol = clean;
    else warnings.push('Invalid symbol parameter ignored.');
  }

  const rawWs = params.get('ws');
  if (rawWs !== null) {
    out.hasParams = true;
    const clean = rawWs.trim().toUpperCase() as WorkspaceId;
    if (VALID_WORKSPACES.has(clean)) out.workspace = clean;
    else warnings.push('Invalid workspace parameter ignored.');
  }

  const rawRange = params.get('range');
  if (rawRange !== null) {
    out.hasParams = true;
    const clean = rawRange.trim().toLowerCase() as Range;
    if (VALID_RANGES.has(clean)) out.range = clean;
    else warnings.push('Invalid range parameter ignored.');
  }

  const rawInt = params.get('int');
  if (rawInt !== null) {
    out.hasParams = true;
    const clean = rawInt.trim() as Interval;
    if (VALID_INTERVALS.has(clean)) out.interval = clean;
    else warnings.push('Invalid interval parameter ignored.');
  }

  const rawBm = params.get('bm');
  if (rawBm !== null) {
    out.hasParams = true;
    const clean = rawBm.trim().toUpperCase();
    if (SYMBOL_SAFE_RE.test(clean)) out.benchmark = clean;
    else warnings.push('Invalid benchmark parameter ignored.');
  }

  const rawReg = params.get('reg');
  if (rawReg !== null) {
    out.hasParams = true;
    if (rawReg === 'ALL') out.regimeFilter = 'ALL';
    else if (rawReg === '0') out.regimeFilter = 0;
    else if (rawReg === '1') out.regimeFilter = 1;
    else if (rawReg === '2') out.regimeFilter = 2;
    else warnings.push('Invalid regime filter ignored.');
  }

  const rawBasis = params.get('basis');
  if (rawBasis !== null) {
    out.hasParams = true;
    if (rawBasis === 'RAW' || rawBasis === 'RESIDUAL') out.seriesBasis = rawBasis;
    else warnings.push('Invalid return basis ignored.');
  }

  const rawSnap = params.get('snap');
  if (rawSnap !== null && rawSnap.length > 0) {
    out.hasParams = true;
    try {
      const jsonStr = decompressFromEncodedURIComponent(rawSnap);
      if (!jsonStr) throw new Error('decompress_failed');
      const parsed = JSON.parse(jsonStr) as unknown;
      if (!parsed || typeof parsed !== 'object') throw new Error('not_object');
      const obj = parsed as Record<string, unknown>;
      if (obj.v !== 1) throw new Error('version_mismatch');

      if (typeof obj.pm === 'string' && VALID_PRICE_MODES.has(obj.pm as PriceMode)) {
        out.priceMode = obj.pm as PriceMode;
      }
      if (Array.isArray(obj.peers)) {
        out.peers = obj.peers
          .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
          .map((s) => s.trim().toUpperCase())
          .slice(0, 8);
      }
      if (Array.isArray(obj.fp)) {
        out.factorPeers = obj.fp
          .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
          .map((s) => s.trim().toUpperCase())
          .slice(0, 6);
      }
      if (typeof obj.gex === 'boolean') {
        out.showOptionsLevelsOnTape = obj.gex;
      }
      if (typeof obj.cid === 'string' && obj.cid.length <= 40) {
        out.activeCrisisId = obj.cid;
      }
      if (
        Array.isArray(obj.cw) &&
        obj.cw.length === 2 &&
        typeof obj.cw[0] === 'string' &&
        typeof obj.cw[1] === 'string' &&
        ISO_DATE_RE.test(obj.cw[0]) &&
        ISO_DATE_RE.test(obj.cw[1]) &&
        obj.cw[0] < obj.cw[1]
      ) {
        out.customCrisisWindow = { start: obj.cw[0], end: obj.cw[1] };
      }
      if (Array.isArray(obj.book)) {
        const validBook = obj.book.filter(isValidPortfolioPosition).slice(0, 30);
        if (validBook.length > 0) out.portfolioPositions = validBook;
      }
      if (typeof obj.p2 === 'string' && SYMBOL_SAFE_RE.test(obj.p2.trim().toUpperCase())) {
        out.pairsLeg2 = obj.p2.trim().toUpperCase();
      }
      if (obj.pb === 'log' || obj.pb === 'level') {
        out.pairsBasis = obj.pb;
      }
      if (typeof obj.kd === 'number' && Number.isFinite(obj.kd) && obj.kd > 0 && obj.kd <= 0.05) {
        out.pairsKalmanDelta = obj.kd;
      }
      if (obj.pe === 'kalman' || obj.pe === 'rolling_ols') {
        out.pairsEngine = obj.pe;
      }
      if (Array.isArray(obj.ab)) {
        const cleaned = Array.from(
          new Set(
            obj.ab
              .filter((s): s is string => typeof s === 'string' && SYMBOL_SAFE_RE.test(s.trim().toUpperCase()))
              .map((s) => s.trim().toUpperCase()),
          ),
        ).slice(0, 15);
        if (cleaned.length >= 3) out.allocBasket = cleaned;
      }
      if (
        obj.al === 'single' || obj.al === 'average' || obj.al === 'ward' ||
        obj.at === 'constant_corr' || obj.at === 'scaled_identity' ||
        (typeof obj.ac === 'number' && Number.isFinite(obj.ac) && obj.ac >= 0.15 && obj.ac <= 1.0)
      ) {
        out.allocConfig = {};
        if (obj.al === 'single' || obj.al === 'average' || obj.al === 'ward') out.allocConfig.linkage = obj.al;
        if (obj.at === 'constant_corr' || obj.at === 'scaled_identity') out.allocConfig.shrinkageTarget = obj.at;
        if (typeof obj.ac === 'number' && Number.isFinite(obj.ac) && obj.ac >= 0.15 && obj.ac <= 1.0) {
          out.allocConfig.maxWeightCap = obj.ac;
        }
      }
      if (obj.ch === 1 || obj.ch === 2 || obj.ch === 5) {
        out.creditConfig = { horizonYears: obj.ch };
      }
      if (typeof obj.sid === 'string' && obj.sid.length > 0 && obj.sid.length <= 80) {
        out.activeScriptId = obj.sid;
      }
      if (
        obj.su === 'NIFTY50' ||
        obj.su === 'NASDAQ100' ||
        obj.su === 'SP500_SECTORS' ||
        obj.su === 'CUSTOM'
      ) {
        out.scanUniverse = obj.su;
      }
    } catch {
      warnings.push('Snapshot payload was invalid or truncated; loaded readable URL parameters only.');
    }
  }

  out.warning = warnings.length > 0 ? warnings.join(' ') : null;
  return out;
}
