import React from 'react';

export interface KpiStripProps {
  cols?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Full-bleed horizontal KPI metric strip separated exclusively by 1px hairline seams.
 */
export const KpiStrip: React.FC<KpiStripProps> = ({
  cols = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6',
  className = '',
  children,
}) => (
  <div className={`grid ${cols} gap-px bg-[var(--bg-seam)] border-b border-[var(--bg-seam)] ${className}`}>
    {children}
  </div>
);

export interface KpiCellProps {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: 'default' | 'pos' | 'neg' | 'warn' | 'accent';
  className?: string;
}

const TONE_CLASS: Record<NonNullable<KpiCellProps['tone']>, string> = {
  default: 'text-[var(--text-primary)]',
  pos: 'text-[var(--pos)]',
  neg: 'text-[var(--neg)]',
  warn: 'text-[var(--warn)]',
  accent: 'text-[var(--accent-primary)]',
};

/**
 * Flush Swiss metric cell with strict 10px uppercase micro-label,
 * tabular monospace value, and optional secondary delta line.
 */
export const KpiCell: React.FC<KpiCellProps> = ({
  label,
  value,
  sub,
  tone = 'default',
  className = '',
}) => (
  <div className={`bg-[var(--bg-panel)] px-3 py-2 flex flex-col justify-between gap-0.5 min-w-0 ${className}`}>
    <span className="text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)] truncate leading-tight">
      {label}
    </span>
    <span className={`font-mono font-medium tabular-nums text-[15px] leading-tight truncate ${TONE_CLASS[tone]}`}>
      {value}
    </span>
    {sub !== undefined && sub !== null && (
      <span className="font-mono tabular-nums text-[10px] leading-tight text-[var(--text-secondary)] truncate">
        {sub}
      </span>
    )}
  </div>
);
