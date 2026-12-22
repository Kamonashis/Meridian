import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { EquationItem } from '../../lib/quant/types';
import { MathDisplay } from '../MathDisplay';

interface EquationDrawerProps {
  title?: string;
  equations: EquationItem[];
  defaultOpen?: boolean;
}

export const EquationDrawer: React.FC<EquationDrawerProps> = ({
  title = 'Mathematical Specification & Live Parameters',
  equations,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex h-7 w-full items-center justify-between gap-3 px-3 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)] cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[12px] font-medium text-[var(--accent-primary)] shrink-0">Σ</span>
          <span className="truncate text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-secondary)]">
            {title}
          </span>
          <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)] shrink-0">
            [{equations.length}]
          </span>
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>

      {open && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-px border-t border-[var(--bg-seam)] bg-[var(--bg-seam)]">
          {equations.map((eq) => (
            <div key={eq.label} className="bg-[var(--bg-panel)] px-3 py-2.5 flex flex-col gap-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-secondary)] truncate">
                  {eq.label}
                </span>
                {eq.value && (
                  <span className="font-mono tabular-nums text-[11px] font-medium text-[var(--series-4)] whitespace-nowrap shrink-0">
                    {eq.value}
                  </span>
                )}
              </div>
              <div className="text-[12px] text-[var(--text-primary)] max-w-full min-w-0 overflow-x-auto py-0.5">
                <MathDisplay latex={eq.latex} displayMode />
              </div>
              {eq.note && (
                <p className="text-[10px] leading-snug text-[var(--text-muted)]">{eq.note}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
