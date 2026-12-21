import React, { useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { EquationItem, ThemeMode } from '../../lib/quant/types';
import { computePortfolioTelemetry } from '../../lib/quant/stress';
import { useQuantStore } from '../../providers/QuantStoreProvider';
import { BookManager } from '../stress/BookManager';
import { ShockLab } from '../stress/ShockLab';
import { CrisisReplay } from '../stress/CrisisReplay';
import { BootstrapLab } from '../stress/BootstrapLab';
import { EquationDrawer } from '../terminal/EquationDrawer';

interface StressWorkspaceProps {
  theme: ThemeMode;
  activeSymbolPrice: number | null;
  onRefreshStress: () => void;
}

type StressTab = 'shock' | 'crisis' | 'bootstrap';

export const StressWorkspace: React.FC<StressWorkspaceProps> = ({
  theme,
  activeSymbolPrice,
  onRefreshStress,
}) => {
  const [subTab, setSubTab] = useState<StressTab>('shock');

  const symbol = useQuantStore((s) => s.symbol);
  const positions = useQuantStore((s) => s.portfolioPositions);
  const activePresetId = useQuantStore((s) => s.activePresetId);
  const stressData = useQuantStore((s) => s.stressData);
  const stressLoading = useQuantStore((s) => s.stressLoading);
  const stressError = useQuantStore((s) => s.stressError);
  const activeCrisisId = useQuantStore((s) => s.activeCrisisId);
  const customCrisisWindow = useQuantStore((s) => s.customCrisisWindow);

  const addPortfolioPosition = useQuantStore((s) => s.addPortfolioPosition);
  const updatePortfolioPosition = useQuantStore((s) => s.updatePortfolioPosition);
  const removePortfolioPosition = useQuantStore((s) => s.removePortfolioPosition);
  const clearPortfolio = useQuantStore((s) => s.clearPortfolio);
  const loadPortfolioPreset = useQuantStore((s) => s.loadPortfolioPreset);
  const addActiveTickerToBook = useQuantStore((s) => s.addActiveTickerToBook);
  const setCrisisSelection = useQuantStore((s) => s.setCrisisSelection);

  const telemetry = useMemo(
    () =>
      computePortfolioTelemetry(
        positions,
        stressData?.spots ?? {},
        stressData?.riskFreeRate ?? 0.043,
      ),
    [positions, stressData],
  );

  const equations: EquationItem[] = [
    {
      label: 'Correlation Shrinkage & Spectral PSD Repair',
      latex: 'R_{\\mathrm{stress}} = (1-\\lambda)R + \\lambda\\mathbf{1}\\mathbf{1}^{\\top},\\quad \\tilde{R} = D^{-1/2} Q\\,\\max(\\Lambda,\\epsilon I)\\,Q^{\\top} D^{-1/2}',
      value: '\\epsilon = 10^{-8}',
    },
    {
      label: 'Full Revaluation vs. 2nd-Order Taylor Convexity Residual',
      latex: '\\Delta V_{\\mathrm{resid}} = \\Delta V_{\\mathrm{BS}} - \\Big(\\Delta\\,\\delta S + \\tfrac{1}{2}\\Gamma(\\delta S)^2 + \\mathcal{V}\\,\\delta\\sigma + \\mathrm{Vanna}\\,\\delta S\\,\\delta\\sigma + \\tfrac{1}{2}\\mathrm{Vomma}(\\delta\\sigma)^2 + \\Theta\\,\\delta t\\Big)',
      value: 'Black-Scholes-Merton exact',
    },
    {
      label: 'Euler Component Expected Shortfall Identity',
      latex: '\\mathrm{CES}_i = w_i \\frac{(\\Sigma w)_i}{\\sqrt{w^{\\top}\\Sigma w}} \\cdot \\frac{\\phi(\\Phi^{-1}(\\alpha))}{1-\\alpha},\\quad \\sum_i \\mathrm{CES}_i = \\mathrm{ES}_{\\alpha}',
      value: '\\alpha = 99\\%',
    },
    {
      label: 'Politis & Romano (1994) Stationary Block Bootstrap',
      latex: '\\mathbb{P}(\\text{jump to new start}) = p = 1/L,\\quad \\varepsilon^*_t = \\sigma_{\\mathrm{EWMA},t}\\,z^*_t',
      value: 'Geometric block length + FHS',
    },
  ];

  return (
    <div className="flex flex-col min-w-0 pb-4">
      <BookManager
        positions={positions}
        telemetry={telemetry}
        activePresetId={activePresetId}
        activeSymbol={symbol}
        activeSymbolPrice={activeSymbolPrice}
        stressData={stressData}
        stressLoading={stressLoading}
        onAddPosition={addPortfolioPosition}
        onUpdatePosition={updatePortfolioPosition}
        onRemovePosition={removePortfolioPosition}
        onClearPortfolio={clearPortfolio}
        onLoadPreset={loadPortfolioPreset}
        onAddActiveTicker={() => {
          if (activeSymbolPrice && activeSymbolPrice > 0) {
            addActiveTickerToBook(symbol, activeSymbolPrice, 100);
          }
        }}
        onRefreshData={onRefreshStress}
      />

      {stressError && (
        <div className="mx-2 mt-2 flex items-center gap-2 border border-[var(--accent-rose)]/50 bg-[var(--accent-rose)]/10 px-3 py-1.5 text-[11px] font-mono text-[var(--accent-rose)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{stressError}</span>
        </div>
      )}

      {/* Sub-View Switcher */}
      <div className="px-2 pt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 border t-border t-surface-alt p-0.5">
          {([
            ['shock', 'A. Shock & Corr Lab'],
            ['crisis', 'B. Crisis Replay'],
            ['bootstrap', 'C. Block Bootstrap'],
          ] as [StressTab, string][]).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`num px-3 py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
                subTab === id
                  ? 'bg-[var(--accent-amber)] text-slate-950 font-semibold'
                  : 't-text-muted hover:t-text'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {stressLoading && (
          <div className="flex items-center gap-1.5 text-[10px] font-mono t-text-muted">
            <RefreshCw className="h-3 w-3 animate-spin text-[var(--accent-amber)]" />
            <span>Syncing portfolio lookback & crisis series...</span>
          </div>
        )}
      </div>

      <div className="p-2 flex flex-col gap-2">
        {subTab === 'shock' && (
          <ShockLab positions={positions} stressData={stressData} theme={theme} />
        )}
        {subTab === 'crisis' && (
          <CrisisReplay
            positions={positions}
            stressData={stressData}
            stressLoading={stressLoading}
            activeCrisisId={activeCrisisId}
            customWindow={customCrisisWindow}
            onSelectCrisis={setCrisisSelection}
            theme={theme}
          />
        )}
        {subTab === 'bootstrap' && (
          <BootstrapLab positions={positions} stressData={stressData} theme={theme} />
        )}

        <div className="border t-border t-surface">
          <EquationDrawer equations={equations} />
        </div>
      </div>
    </div>
  );
};
