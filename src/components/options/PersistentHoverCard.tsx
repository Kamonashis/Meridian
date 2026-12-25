import React, { useImperativeHandle, useRef } from 'react';
import type { ThemeMode } from '../../lib/quant/types';
import {
  computeHoverCardPosition,
  patchHoverCardDom,
  type HoverCardDomRefs,
  type HoverCardPayload,
} from './gexHoverCard';

const MAX_ROWS = 6;

export interface PersistentHoverCardHandle {
  show: (payload: HoverCardPayload, pointerX: number, pointerY: number, theme: ThemeMode) => void;
  update: (payload: HoverCardPayload, theme: ThemeMode) => void;
  move: (pointerX: number, pointerY: number) => void;
  hide: () => void;
  isVisible: () => boolean;
}

interface PersistentHoverCardProps {
  ref?: React.Ref<PersistentHoverCardHandle>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  testId?: string;
}

/**
 * Always-mounted hover-info card whose contents and position are patched
 * strictly in place through cached DOM refs (zero React re-renders, zero
 * unmounting, zero tooltip flicker during live WebSocket option/spot ticks).
 */
export const PersistentHoverCard: React.FC<PersistentHoverCardProps> = ({
  ref,
  containerRef,
  testId,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const headerLeftRef = useRef<HTMLSpanElement | null>(null);
  const headerRightRef = useRef<HTMLSpanElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const rowWrapRefs = useRef<(HTMLDivElement | null)[]>([]);
  const rowDividerRefs = useRef<(HTMLDivElement | null)[]>([]);
  const rowLabelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const rowValueRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const visibleRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const getDomRefs = (): HoverCardDomRefs | null => {
    if (!rootRef.current || !headerLeftRef.current || !headerRightRef.current || !footerRef.current) {
      return null;
    }
    const rows = Array.from({ length: MAX_ROWS }, (_, i) => {
      const wrap = rowWrapRefs.current[i];
      const divider = rowDividerRefs.current[i];
      const label = rowLabelRefs.current[i];
      const value = rowValueRefs.current[i];
      if (!wrap || !divider || !label || !value) return null;
      return { wrap, divider, label, value };
    });
    if (rows.some((r) => r === null)) return null;
    return {
      root: rootRef.current,
      headerLeft: headerLeftRef.current,
      headerRight: headerRightRef.current,
      rows: rows as HoverCardDomRefs['rows'],
      footer: footerRef.current,
    };
  };

  const applyPosition = (pointerX: number, pointerY: number) => {
    const root = rootRef.current;
    const container = containerRef.current;
    if (!root || !container) return;
    lastPointerRef.current = { x: pointerX, y: pointerY };
    const pos = computeHoverCardPosition({
      pointerX,
      pointerY,
      containerW: container.clientWidth || 640,
      containerH: container.clientHeight || 420,
      cardW: root.offsetWidth || 216,
      cardH: root.offsetHeight || 160,
    });
    root.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
  };

  useImperativeHandle(ref, () => ({
    show(payload, pointerX, pointerY, theme) {
      const dom = getDomRefs();
      if (!dom) return;
      patchHoverCardDom(dom, payload, theme);
      applyPosition(pointerX, pointerY);
      if (!visibleRef.current) {
        visibleRef.current = true;
        dom.root.dataset.visible = 'true';
        dom.root.style.opacity = '1';
        dom.root.style.visibility = 'visible';
      }
    },
    update(payload, theme) {
      if (!visibleRef.current) return;
      const dom = getDomRefs();
      if (!dom) return;
      patchHoverCardDom(dom, payload, theme);
      // Re-clamp in case text width shifted slightly on tick update
      applyPosition(lastPointerRef.current.x, lastPointerRef.current.y);
    },
    move(pointerX, pointerY) {
      if (!visibleRef.current) return;
      applyPosition(pointerX, pointerY);
    },
    hide() {
      if (!visibleRef.current) return;
      visibleRef.current = false;
      const root = rootRef.current;
      if (!root) return;
      root.dataset.visible = 'false';
      root.style.opacity = '0';
      root.style.visibility = 'hidden';
      root.dataset.hoverKey = '';
    },
    isVisible() {
      return visibleRef.current;
    },
  }), [containerRef]);

  return (
    <div
      ref={rootRef}
      data-testid={testId}
      data-visible="false"
      data-hover-key=""
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute left-0 top-0 z-30 min-w-[208px] max-w-[300px] rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 font-mono shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
      style={{
        opacity: 0,
        visibility: 'hidden',
        transform: 'translate3d(0px, 0px, 0)',
        willChange: 'transform',
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-1 text-[10px] uppercase tracking-[0.06em] whitespace-nowrap">
        <span ref={headerLeftRef} className="text-[var(--text-muted)]" />
        <span ref={headerRightRef} className="font-medium" />
      </div>
      <div>
        {Array.from({ length: MAX_ROWS }, (_, i) => (
          <React.Fragment key={i}>
            <div
              ref={(el) => {
                rowDividerRefs.current[i] = el;
              }}
              className="my-1 h-px bg-[var(--border-subtle)]"
              style={{ display: 'none' }}
            />
            <div
              ref={(el) => {
                rowWrapRefs.current[i] = el;
              }}
              className="flex items-center justify-between gap-4 leading-[1.55]"
              style={{ display: 'none' }}
            >
              <span
                ref={(el) => {
                  rowLabelRefs.current[i] = el;
                }}
                className="text-[10px] text-[var(--text-secondary)] whitespace-nowrap"
              />
              <span
                ref={(el) => {
                  rowValueRefs.current[i] = el;
                }}
                className="tabular-nums text-[11px] font-semibold whitespace-nowrap"
              />
            </div>
          </React.Fragment>
        ))}
      </div>
      <div
        ref={footerRef}
        className="mt-1.5 text-[9px] text-[var(--text-muted)] whitespace-nowrap"
        style={{ display: 'none' }}
      />
    </div>
  );
};
