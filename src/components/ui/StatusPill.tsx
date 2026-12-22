import React from 'react';

export type StatusPillVariant = 'live' | 'cached' | 'proxy' | 'pass' | 'fail' | 'warn' | 'neutral';

export interface StatusPillProps {
  variant?: StatusPillVariant;
  tone?: StatusPillVariant;
  children: React.ReactNode;
  className?: string;
}

const VARIANT_CLASSES: Record<StatusPillVariant, string> = {
  live: 'text-[var(--pos)] bg-[var(--pos-soft)] border-[var(--pos)]/30',
  cached: 'text-[var(--series-4)] bg-[var(--accent-cyan-soft)] border-[var(--series-4)]/30',
  proxy: 'text-[var(--warn)] bg-[var(--warn-soft)] border-[var(--warn)]/30',
  pass: 'text-[var(--pos)] bg-[var(--pos-soft)] border-[var(--pos)]/30',
  fail: 'text-[var(--neg)] bg-[var(--neg-soft)] border-[var(--neg)]/30',
  warn: 'text-[var(--warn)] bg-[var(--warn-soft)] border-[var(--warn)]/30',
  neutral: 'text-[var(--text-secondary)] bg-[var(--bg-control)] border-[var(--border-subtle)]',
};

/**
 * Razor-sharp 18px monospace semantic status indicator.
 */
export const StatusPill: React.FC<StatusPillProps> = ({
  variant,
  tone,
  children,
  className = '',
}) => {
  const resolved = tone ?? variant ?? 'neutral';
  return (
    <span
      className={`inline-flex items-center justify-center h-[18px] px-1.5 rounded-[2px] border text-[10px] font-mono font-medium uppercase tracking-[0.05em] leading-none whitespace-nowrap shrink-0 ${VARIANT_CLASSES[resolved]} ${className}`}
    >
      {children}
    </span>
  );
};
