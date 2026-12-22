import React from 'react';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  className?: string;
  headerClassName?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  onRowClick?: (row: T, index: number) => void;
  activeRowKey?: string;
  maxHeight?: string;
  emptyMessage?: string;
  className?: string;
}

/**
 * High-density institutional data table with sticky 28px header,
 * 28px row rhythm, and strict tabular-nums numeric alignment.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  activeRowKey,
  maxHeight,
  emptyMessage = 'No records available.',
  className = '',
}: DataTableProps<T>) {
  return (
    <div
      className={`w-full overflow-x-auto ${maxHeight ? 'overflow-y-auto' : ''} ${className}`}
      style={maxHeight ? { maxHeight } : undefined}
    >
      <table className="w-full border-collapse text-[12px] font-mono tabular-nums">
        <thead>
          <tr className="h-7 bg-[var(--bg-elevated)] border-b border-[var(--border-strong)] sticky top-0 z-10">
            {columns.map((col) => (
              <th
                key={col.key}
                className={`h-7 px-2.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)] whitespace-nowrap ${
                  col.align === 'right' ? 'text-right' : 'text-left'
                } ${col.headerClassName ?? ''}`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="px-3 py-6 text-center text-[11px] font-mono text-[var(--text-muted)]"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => {
              const key = rowKey(row, idx);
              const isActive = activeRowKey !== undefined && key === activeRowKey;
              return (
                <tr
                  key={key}
                  onClick={onRowClick ? () => onRowClick(row, idx) : undefined}
                  className={`h-7 border-b border-[var(--border-subtle)] transition-colors duration-100 ${
                    isActive
                      ? 'bg-[var(--bg-active)]'
                      : 'hover:bg-[var(--bg-hover)]'
                  } ${onRowClick ? 'cursor-pointer' : ''}`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      data-numeric={col.align === 'right' ? 'true' : undefined}
                      className={`h-7 px-2.5 whitespace-nowrap ${
                        col.align === 'right'
                          ? 'text-right text-[var(--text-primary)]'
                          : 'text-left text-[var(--text-secondary)]'
                      } ${col.className ?? ''}`}
                    >
                      {col.render(row, idx)}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
