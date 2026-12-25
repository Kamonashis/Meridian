import type { GEXHeatmapMatrix, GEXWeightMode } from '../../lib/quant/gex-heatmap';
import type { GEXProfileResult } from '../../lib/quant/gex-profile';
import type { ThemeMode } from '../../lib/quant/types';
import { TERMINAL_TOKENS } from '../../lib/charts/terminal-theme';
import { fmtCompact, fmtPct } from '../../lib/format';

export interface HoverCardRowData {
  label: string;
  value: string;
  color?: string;
  dividerBefore?: boolean;
}

export interface HoverCardPayload {
  key: string;
  headerLeft: string;
  headerRight: string;
  headerRightColor?: string;
  headerRightBold?: boolean;
  rows: HoverCardRowData[];
  footer?: string;
}

export type GexHeatmapHoverTarget =
  | { kind: 'cell'; expIdx: number; sIdx: number }
  | { kind: 'strike'; sIdx: number }
  | { kind: 'exp'; expIdx: number };

export interface GexGreekMeta {
  code: string;
  unit: string;
}

export function fmtSignedM(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  const abs = Math.abs(val);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  if (abs >= 100) return `${sign}$${abs.toFixed(0)}M`;
  if (abs >= 10) return `${sign}$${abs.toFixed(1)}M`;
  return `${sign}$${abs.toFixed(2)}M`;
}

/**
 * Compute clamped CSS transform coordinates inside the chart wrapper so the
 * persistent hover-info card never clips outside any container edge.
 */
export function computeHoverCardPosition(params: {
  pointerX: number;
  pointerY: number;
  containerW: number;
  containerH: number;
  cardW: number;
  cardH: number;
  offset?: number;
  pad?: number;
}): { x: number; y: number } {
  const { pointerX, pointerY, containerW, containerH, cardW, cardH, offset = 14, pad = 8 } = params;
  let x = pointerX + offset;
  if (x + cardW + pad > containerW) {
    x = pointerX - cardW - offset;
  }
  x = Math.max(pad, Math.min(Math.max(pad, containerW - cardW - pad), x));

  let y = pointerY + offset;
  if (y + cardH + pad > containerH) {
    y = pointerY - cardH - offset;
  }
  y = Math.max(pad, Math.min(Math.max(pad, containerH - cardH - pad), y));

  return { x: Math.round(x), y: Math.round(y) };
}

/**
 * Pure structured data builder for the Gamma Exposure (GEX) Strike Heatmap
 * hover-info card. Used both on initial pointer hover and on in-place WebSocket updates.
 */
export function buildHeatmapHoverPayload(
  matrix: GEXHeatmapMatrix,
  target: GexHeatmapHoverTarget,
  greekMeta: GexGreekMeta,
  weight: GEXWeightMode,
  theme: ThemeMode,
): HoverCardPayload | null {
  const t = TERMINAL_TOKENS[theme];

  if (target.kind === 'cell') {
    const cell = matrix.cellLookup.get(`${target.expIdx}:${target.sIdx}`);
    const expInfo = matrix.expirations[target.expIdx];
    const sInfo = matrix.strikes[target.sIdx];
    if (!cell || !expInfo || !sInfo) return null;
    const wLabel = weight === 'volume' ? 'Volume' : 'OI';
    const cWeight = weight === 'volume' ? cell.callVolume : cell.callOI;
    const pWeight = weight === 'volume' ? cell.putVolume : cell.putOI;
    return {
      key: `cell:${target.expIdx}:${target.sIdx}`,
      headerLeft: `${expInfo.label} · K=${sInfo.label}`,
      headerRight: cell.isKingNode
        ? '★ KING NODE'
        : `${sInfo.moneynessPct >= 0 ? '+' : ''}${sInfo.moneynessPct.toFixed(1)}% vs spot`,
      headerRightColor: cell.isKingNode ? t.accentPrimary : t.textMuted,
      headerRightBold: cell.isKingNode,
      rows: [
        {
          label: `Net Dealer ${greekMeta.code}`,
          value: fmtSignedM(cell.netGEX),
          color: cell.netGEX >= 0 ? t.pos : t.neg,
        },
        {
          label: `Call Dealer ${greekMeta.code}`,
          value: fmtSignedM(cell.callGEX),
          color: t.pos,
        },
        {
          label: `Put Dealer ${greekMeta.code}`,
          value: fmtSignedM(cell.putGEX),
          color: t.neg,
        },
        {
          label: `Gross |${greekMeta.code}| (${greekMeta.unit})`,
          value: fmtSignedM(cell.absGEX),
          color: t.accentPrimary,
        },
        {
          label: `Call / Put ${wLabel}`,
          value: `${fmtCompact(cWeight)} / ${fmtCompact(pWeight)}`,
          dividerBefore: true,
        },
        {
          label: 'Avg Implied Vol',
          value: cell.avgIV > 0 ? fmtPct(cell.avgIV, 1) : '—',
        },
      ],
      footer: 'Click cell to set Primary Expiry',
    };
  }

  if (target.kind === 'strike') {
    const s = matrix.strikes[target.sIdx];
    if (!s) return null;
    const tag = s.isCallWall
      ? 'CALL WALL'
      : s.isPutWall
        ? 'PUT WALL'
        : s.isSpotNearest
          ? 'SPOT'
          : `${s.moneynessPct >= 0 ? '+' : ''}${s.moneynessPct.toFixed(1)}%`;
    return {
      key: `strike:${target.sIdx}`,
      headerLeft: `Strike K=${s.label}`,
      headerRight: tag,
      headerRightColor: t.accentPrimary,
      headerRightBold: s.isCallWall || s.isPutWall || s.isSpotNearest,
      rows: [
        {
          label: `Σ Net ${greekMeta.code}`,
          value: fmtSignedM(s.netGEX),
          color: s.netGEX >= 0 ? t.pos : t.neg,
        },
        {
          label: `Σ Call ${greekMeta.code}`,
          value: fmtSignedM(s.callGEX),
          color: t.pos,
        },
        {
          label: `Σ Put ${greekMeta.code}`,
          value: fmtSignedM(s.putGEX),
          color: t.neg,
        },
        {
          label: `Σ Gross |${greekMeta.code}|`,
          value: fmtSignedM(s.absGEX),
          color: t.accentPrimary,
        },
        {
          label: 'Cumulative Net',
          value: fmtSignedM(s.cumNetGEX),
        },
      ],
    };
  }

  const e = matrix.expirations[target.expIdx];
  if (!e) return null;
  return {
    key: `exp:${target.expIdx}`,
    headerLeft: e.label,
    headerRight: e.isSelected ? 'PRIMARY' : 'CLICK TO SET',
    headerRightColor: e.isSelected ? t.accentPrimary : t.textMuted,
    headerRightBold: e.isSelected,
    rows: [
      {
        label: `Σ Net ${greekMeta.code}`,
        value: fmtSignedM(e.netGEX),
        color: e.netGEX >= 0 ? t.pos : t.neg,
      },
      {
        label: `Σ Call ${greekMeta.code}`,
        value: fmtSignedM(e.callGEX),
        color: t.pos,
      },
      {
        label: `Σ Put ${greekMeta.code}`,
        value: fmtSignedM(e.putGEX),
        color: t.neg,
      },
      {
        label: `Σ Gross |${greekMeta.code}|`,
        value: fmtSignedM(e.absGEX),
        color: t.accentPrimary,
      },
    ],
  };
}

/**
 * Pure structured data builder for the Net Gamma Exposure Profile by Strike
 * hover-info card.
 */
export function buildProfileHoverPayload(
  profile: GEXProfileResult,
  barIdx: number,
  weight: GEXWeightMode,
  theme: ThemeMode,
): HoverCardPayload | null {
  const bar = profile.bars[barIdx];
  if (!bar) return null;
  const t = TERMINAL_TOKENS[theme];
  const tags: string[] = [];
  if (bar.isCallWall) tags.push('CW');
  if (bar.isPutWall) tags.push('PW');
  if (bar.isSpotNearest) tags.push('SPOT');

  const wLbl = weight === 'volume' ? 'Volume' : 'OI';
  const cCnt = weight === 'volume' ? bar.callVolume : bar.callOI;
  const pCnt = weight === 'volume' ? bar.putVolume : bar.putOI;

  return {
    key: `profile:${barIdx}`,
    headerLeft: `Strike $${bar.label} (${bar.moneynessPct >= 0 ? '+' : ''}${bar.moneynessPct.toFixed(1)}%)`,
    headerRight: tags.join(' '),
    headerRightColor: bar.isCallWall ? t.pos : bar.isPutWall ? t.neg : t.accentPrimary,
    headerRightBold: tags.length > 0,
    rows: [
      {
        label: 'Net Dealer GEX',
        value: fmtSignedM(bar.netGEX),
        color: bar.netGEX >= 0 ? t.pos : t.neg,
      },
      {
        label: 'Call Dealer GEX',
        value: fmtSignedM(bar.callGEX),
        color: t.pos,
      },
      {
        label: 'Put Dealer GEX',
        value: fmtSignedM(bar.putGEX),
        color: t.neg,
      },
      {
        label: 'Cumulative Net GEX',
        value: fmtSignedM(bar.cumNetGEX),
      },
      {
        label: `Call / Put ${wLbl}`,
        value: `${fmtCompact(cCnt)} / ${fmtCompact(pCnt)}`,
        dividerBefore: true,
      },
    ],
  };
}

/**
 * Cached DOM handle for a persistent hover-info card so WebSocket updates mutate
 * textContent & inline styles directly on the existing nodes without unmounting,
 * flickering, or triggering React re-renders.
 */
export interface HoverCardDomRefs {
  root: HTMLDivElement;
  headerLeft: HTMLSpanElement;
  headerRight: HTMLSpanElement;
  rows: {
    wrap: HTMLDivElement;
    divider: HTMLDivElement;
    label: HTMLSpanElement;
    value: HTMLSpanElement;
  }[];
  footer: HTMLDivElement;
}

export function patchHoverCardDom(
  refs: HoverCardDomRefs,
  payload: HoverCardPayload,
  theme: ThemeMode,
): void {
  const t = TERMINAL_TOKENS[theme];
  refs.root.dataset.hoverKey = payload.key;
  if (refs.headerLeft.textContent !== payload.headerLeft) {
    refs.headerLeft.textContent = payload.headerLeft;
  }
  if (refs.headerRight.textContent !== payload.headerRight) {
    refs.headerRight.textContent = payload.headerRight;
  }
  refs.headerRight.style.color = payload.headerRightColor ?? t.textMuted;
  refs.headerRight.style.fontWeight = payload.headerRightBold ? '700' : '500';

  for (let i = 0; i < refs.rows.length; i++) {
    const slot = refs.rows[i];
    const row = payload.rows[i];
    if (!row) {
      slot.wrap.style.display = 'none';
      slot.divider.style.display = 'none';
      continue;
    }
    slot.divider.style.display = row.dividerBefore ? 'block' : 'none';
    slot.wrap.style.display = 'flex';
    if (slot.label.textContent !== row.label) {
      slot.label.textContent = row.label;
    }
    if (slot.value.textContent !== row.value) {
      slot.value.textContent = row.value;
    }
    slot.value.style.color = row.color ?? t.textPrimary;
  }

  if (payload.footer) {
    refs.footer.style.display = 'block';
    if (refs.footer.textContent !== payload.footer) {
      refs.footer.textContent = payload.footer;
    }
  } else {
    refs.footer.style.display = 'none';
  }
}
