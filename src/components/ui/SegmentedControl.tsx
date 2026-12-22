import React from 'react';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string | number> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'xs' | 'sm';
  ariaLabel?: string;
  className?: string;
}

/**
 * Tactile 22px (`xs`) or 24px (`sm`) Swiss segmented control with subtle inset active pill.
 */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  size = 'sm',
  ariaLabel,
  className = '',
}: SegmentedControlProps<T>) {
  const heightCls = size === 'xs' ? 'h-[22px]' : 'h-6';
  const btnTextCls = size === 'xs' ? 'text-[10px] px-1.5' : 'text-[11px] px-2';

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center ${heightCls} p-[2px] rounded-[3px] bg-[var(--bg-control)] border border-[var(--border-subtle)] shrink-0 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={opt.disabled}
            title={opt.title}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`h-full inline-flex items-center justify-center rounded-[2px] font-mono font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${btnTextCls} ${
              active
                ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-[0_1px_1px_rgba(0,0,0,0.22)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
