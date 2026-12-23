import React from 'react';

interface KpiItem {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'positive' | 'negative' | 'amber' | 'cyan';
}

export const KpiStrip: React.FC<{ items: KpiItem[] }> = ({ items }) => {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-px border-b border-[var(--bg-seam)] bg-[var(--bg-seam)]">
      {items.map((item) => {
        const toneClass =
          item.tone === 'positive'
            ? 'text-[var(--pos)]'
            : item.tone === 'negative'
              ? 'text-[var(--neg)]'
              : item.tone === 'amber'
                ? 'text-[var(--accent-primary)]'
                : item.tone === 'cyan'
                  ? 'text-[var(--series-4)]'
                  : 'text-[var(--text-primary)]';
        return (
          <div key={item.label} className="bg-[var(--bg-panel)] px-3 py-2 min-w-0 flex flex-col justify-between gap-0.5">
            <div className="truncate text-[10px] font-medium uppercase tracking-[0.07em] text-[var(--text-muted)] leading-tight">
              {item.label}
            </div>
            <div className={`font-mono tabular-nums text-[15px] font-medium leading-tight truncate ${toneClass}`}>
              {item.value}
            </div>
            {item.sub && (
              <div className="font-mono tabular-nums truncate text-[10px] text-[var(--text-secondary)] leading-tight">
                {item.sub}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

interface PanelProps {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  noPad?: boolean;
}

export const Panel: React.FC<PanelProps> = ({ title, subtitle, actions, children, className = '', noPad = true }) => {
  return (
    <section className={`bg-[var(--bg-panel)] flex flex-col min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 min-h-[32px] py-1">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)] whitespace-nowrap">
            {title}
          </h2>
          {subtitle && (
            <span className="truncate text-[10px] font-mono text-[var(--text-muted)] hidden sm:inline">
              {subtitle}
            </span>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">{actions}</div>}
      </div>
      <div className={`flex-1 min-w-0 ${noPad ? '' : 'p-2.5'}`}>{children}</div>
    </section>
  );
};

export const ToggleChip: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  colorDot?: string;
}> = ({ active, onClick, children, colorDot }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`inline-flex items-center gap-1.5 h-[22px] rounded-[2px] border px-2 text-[10px] font-mono font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
      active
        ? 'border-[var(--accent-primary)]/60 bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
        : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
    }`}
  >
    {colorDot && (
      <span className="h-[5px] w-[5px] rounded-[1px] shrink-0" style={{ backgroundColor: colorDot }} aria-hidden="true" />
    )}
    {children}
  </button>
);
