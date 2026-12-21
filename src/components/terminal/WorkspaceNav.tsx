import React from 'react';
import { WorkspaceId } from '../../lib/quant/types';

export const WORKSPACES: { id: WorkspaceId; label: string; desc: string }[] = [
  { id: 'TAPE', label: 'Tape', desc: 'Price & Liquidity' },
  { id: 'STAT', label: 'Stat', desc: 'Diagnostics & STL' },
  { id: 'VOL', label: 'Vol', desc: 'Models & Regimes' },
  { id: 'EVT', label: 'EVT', desc: 'Tail Risk & GPD' },
  { id: 'OPT', label: 'Opt', desc: 'Skew, GEX & RND' },
  { id: 'FUND', label: 'Fund', desc: 'PIT Fundamentals' },
  { id: 'XASSET', label: 'X-Asset', desc: 'Peers & Macro' },
  { id: 'FACTOR', label: 'Factor', desc: 'OLS & Scorecard' },
  { id: 'VAL', label: 'Val', desc: 'Backtest & DM' },
  { id: 'STRAT', label: 'Strat', desc: 'Options Lab' },
  { id: 'SYNTH', label: 'Synth', desc: 'Multi-Pane Canvas' },
  { id: 'STRESS', label: 'Stress', desc: 'Portfolio & Replay' },
];

interface WorkspaceNavProps {
  active: WorkspaceId;
  onChange: (id: WorkspaceId) => void;
}

export const WorkspaceNav: React.FC<WorkspaceNavProps> = ({ active, onChange }) => {
  return (
    <nav
      aria-label="Analytical workspaces"
      className="flex items-center gap-0 overflow-x-auto no-scrollbar border-b t-border t-surface-alt px-1"
    >
      {WORKSPACES.map((ws) => {
        const isActive = ws.id === active;
        return (
          <button
            key={ws.id}
            type="button"
            onClick={() => onChange(ws.id)}
            aria-current={isActive ? 'page' : undefined}
            className={`group flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isActive
                ? 'border-[var(--accent-amber)] t-text font-semibold t-surface'
                : 'border-transparent t-text-muted hover:t-text hover:bg-[var(--bg-hover)]'
            }`}
          >
            <span className={`num text-[11px] font-bold ${isActive ? 'text-[var(--accent-amber)]' : ''}`}>
              {ws.id}
            </span>
            <span className="hidden 2xl:inline text-[11px] font-normal t-text-muted">
              {ws.desc}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
