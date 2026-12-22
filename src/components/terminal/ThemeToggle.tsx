import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { ThemeMode } from '../../lib/quant/types';

interface ThemeToggleProps {
  theme: ThemeMode;
  onToggle: () => void;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ theme, onToggle }) => {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className="flex h-[26px] w-[26px] items-center justify-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--accent-primary)] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)] shrink-0 cursor-pointer"
    >
      {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
    </button>
  );
};
