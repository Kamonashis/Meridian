import React from 'react';

interface KpiItem {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'positive' | 'negative' | 'amber' | 'cyan';
}

export const KpiStrip: React.FC<{ items: KpiItem[] }> = ({ items }) => {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-px border-b t-border bg-[var(--border-hairline)]">
      {items.map((item) => {
        const toneClass =
          item.tone === 'positive'
            ? 'text-[var(--accent-emerald)]'
            : item.tone === 'negative'
              ? 'text-[var(--accent-rose)]'
              : item.tone === 'amber'
                ? 'text-[var(--accent-amber)]'
                : item.tone === 'cyan'
                  ? 'text-[var(--accent-cyan)]'
                  : 't-text';
        return (
          <div key={item.label} className="t-surface px-3 py-2 min-w-0">
            <div className="truncate text-[10px] font-medium t-text-muted">{item.label}</div>
            <div className={`num text-xs sm:text-[13px] font-semibold leading-tight mt-0.5 truncate ${toneClass}`}>
              {item.value}
            </div>
            {item.sub && (
              <div className="num truncate text-[10px] t-text-muted mt-0.5">{item.sub}</div>
            )}
          </div>
        );
      })}
    </div>
  );
};

interface PanelProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const Panel: React.FC<PanelProps> = ({ title, subtitle, actions, children, className = '' }) => {
  return (
    <section className={`t-surface border t-border flex flex-col min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b t-border px-3 py-1.5 min-h-[34px]">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-[11px] font-semibold t-text whitespace-nowrap">{title}</h2>
          {subtitle && <span className="truncate text-[10px] t-text-muted">{subtitle}</span>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">{actions}</div>}
      </div>
      <div className="flex-1 min-w-0">{children}</div>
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
    className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
      active
        ? 'border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] t-text'
        : 't-border t-surface-alt t-text-muted hover:t-text'
    }`}
  >
    {colorDot && (
      <span className="h-1.5 w-1.5 rounded-sm shrink-0" style={{ backgroundColor: colorDot }} aria-hidden="true" />
    )}
    {children}
  </button>
);
