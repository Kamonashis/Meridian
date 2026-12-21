import React from 'react';
import { ProvenanceStatus } from '../../lib/quant/types';

interface DataBadgeProps {
  status: ProvenanceStatus;
  detail?: string;
}

/**
 * Quiet unboxed data provenance indicator (LIVE / CACHED / ESTIMATED)
 * with explicit text label for color-blind accessibility.
 */
export const DataBadge: React.FC<DataBadgeProps> = ({ status, detail }) => {
  const color =
    status === 'LIVE'
      ? 'text-emerald-700 dark:text-emerald-400'
      : status === 'CACHED'
        ? 'text-cyan-700 dark:text-cyan-400'
        : 'text-amber-700 dark:text-amber-400';

  return (
    <span
      className={`font-mono text-[10px] font-semibold tracking-wider whitespace-nowrap shrink-0 ${color}`}
      title={detail || `Data provenance: ${status}`}
    >
      {status}
      {detail ? <span className="ml-1 font-normal t-text-muted">· {detail}</span> : null}
    </span>
  );
};
