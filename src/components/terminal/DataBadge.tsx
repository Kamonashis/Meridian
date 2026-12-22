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
      ? 'text-[var(--pos)]'
      : status === 'CACHED'
        ? 'text-[var(--series-4)]'
        : 'text-[var(--warn)]';

  return (
    <span
      className={`font-mono text-[10px] font-medium uppercase tracking-[0.06em] whitespace-nowrap shrink-0 ${color}`}
      title={detail || `Data provenance: ${status}`}
    >
      {status}
      {detail ? <span className="ml-1 font-normal t-text-muted">· {detail}</span> : null}
    </span>
  );
};
