import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Sigma } from 'lucide-react';
import { EquationItem } from '../../lib/quant/types';
import { MathDisplay } from '../MathDisplay';

interface EquationDrawerProps {
  title?: string;
  equations: EquationItem[];
  defaultOpen?: boolean;
}

export const EquationDrawer: React.FC<EquationDrawerProps> = ({
  title = 'Equations & Fitted Parameters',
  equations,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="border-t t-border t-surface-alt">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs font-medium t-text-secondary transition-colors hover:t-text cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Sigma className="h-3.5 w-3.5 shrink-0 text-[var(--accent-amber)]" />
          <span className="truncate">{title}</span>
          <span className="font-mono text-[10px] t-text-muted shrink-0">({equations.length})</span>
        </span>
        {open ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
      </button>

      {open && (
        <div className="grid grid-cols-1 gap-px border-t t-border bg-[var(--border-hairline)] md:grid-cols-2 xl:grid-cols-3">
          {equations.map((eq) => (
            <div key={eq.label} className="t-surface px-3 py-2.5 flex flex-col gap-1.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium t-text-secondary truncate">{eq.label}</span>
                {eq.value && (
                  <span className="num text-[11px] font-semibold text-[var(--accent-cyan)] whitespace-nowrap shrink-0">
                    {eq.value}
                  </span>
                )}
              </div>
              <div className="text-xs t-text max-w-full min-w-0 overflow-x-auto py-0.5">
                <MathDisplay latex={eq.latex} displayMode />
              </div>
              {eq.note && (
                <p className="text-[10px] leading-snug t-text-muted">{eq.note}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
