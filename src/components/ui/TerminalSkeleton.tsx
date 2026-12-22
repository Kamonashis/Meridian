import React from 'react';

export interface TerminalSkeletonProps {
  label?: string;
  className?: string;
}

/**
 * Low-contrast hairline skeleton matching the exact KPI + split-chart terminal geometry.
 */
export const TerminalSkeleton: React.FC<TerminalSkeletonProps> = ({
  label = 'Loading market series',
  className = '',
}) => (
  <div
    role="status"
    aria-label={label}
    className={`flex flex-col bg-[var(--bg-seam)] gap-px border-b border-[var(--bg-seam)] ${className}`}
  >
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[var(--bg-seam)]">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="bg-[var(--bg-panel)] px-3 py-2 flex flex-col gap-1.5">
          <div className="h-2.5 w-14 terminal-skeleton" />
          <div className="h-4 w-20 terminal-skeleton" />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-px bg-[var(--bg-seam)]">
      <div className="xl:col-span-9 bg-[var(--bg-panel)] flex flex-col">
        <div className="h-8 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 flex items-center">
          <div className="h-2.5 w-40 terminal-skeleton" />
        </div>
        <div className="p-3 h-[340px] flex flex-col justify-between">
          <div className="h-px w-full bg-[var(--border-subtle)]" />
          <div className="h-px w-full bg-[var(--border-subtle)]" />
          <div className="h-px w-full bg-[var(--border-subtle)]" />
          <div className="h-px w-full bg-[var(--border-subtle)]" />
          <div className="h-px w-full bg-[var(--border-subtle)]" />
        </div>
      </div>
      <div className="xl:col-span-3 bg-[var(--bg-panel)] flex flex-col">
        <div className="h-8 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 flex items-center">
          <div className="h-2.5 w-24 terminal-skeleton" />
        </div>
        <div className="p-2.5 flex flex-col gap-2">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="h-5 w-full terminal-skeleton" />
          ))}
        </div>
      </div>
    </div>
  </div>
);
