import React from 'react';

export interface TerminalGridProps {
  cols?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Full-bleed 1px hairline seam grid container.
 * Exposes `--bg-seam` exclusively through `gap-px` between flush 0px-radius panels.
 */
export const TerminalGrid: React.FC<TerminalGridProps> = ({
  cols = 'grid-cols-1',
  className = '',
  children,
}) => (
  <div className={`grid ${cols} gap-px bg-[var(--bg-seam)] border-b border-[var(--bg-seam)] ${className}`}>
    {children}
  </div>
);

export interface TerminalPanelProps {
  title?: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  legend?: { label: string; color: string }[];
  className?: string;
  bodyClassName?: string;
  noPadding?: boolean;
  children: React.ReactNode;
}

/**
 * Flush edge-to-edge Swiss Instrument panel with an exact 32px header bar,
 * zero border-radius, and zero drop shadow.
 */
export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  title,
  subtitle,
  right,
  legend,
  className = '',
  bodyClassName = '',
  noPadding = false,
  children,
}) => (
  <section className={`flex flex-col min-w-0 bg-[var(--bg-panel)] ${className}`}>
    {(title || subtitle || right || (legend && legend.length > 0)) && (
      <header className="h-8 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {title && (
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)] whitespace-nowrap truncate">
              {title}
            </h3>
          )}
          {subtitle && (
            <span className="text-[10px] font-mono text-[var(--text-muted)] truncate hidden sm:inline">
              {subtitle}
            </span>
          )}
          {legend && legend.length > 0 && (
            <div className="hidden md:flex items-center gap-2.5 ml-1 pl-2 border-l border-[var(--border-subtle)]">
              {legend.map((item) => (
                <span
                  key={item.label}
                  className="flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)] whitespace-nowrap"
                >
                  <span
                    className="inline-block w-2.5 h-[2px] shrink-0"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.label}
                </span>
              ))}
            </div>
          )}
        </div>
        {right && (
          <div className="flex items-center gap-1.5 shrink-0">
            {right}
          </div>
        )}
      </header>
    )}
    <div className={`flex-1 min-w-0 ${noPadding ? '' : 'p-2.5'} ${bodyClassName}`}>
      {children}
    </div>
  </section>
);
