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
import { SegmentedControl } from '../ui/SegmentedControl';

interface StressWorkspaceProps {
  theme: ThemeMode;
  activeSymbolPrice: number | null;
  onRefreshStress: () => void;
}

type StressTab = 'shock' | 'crisis' | 'bootstrap';

const STRESS_TABS: { value: StressTab; label: string }[] = [
  { value: 'shock', label: 'A. Shock & Corr Lab' },
  { value: 'crisis', label: 'B. Crisis Replay' },
  { value: 'bootstrap', label: 'C. Block Bootstrap' },
];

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
    <div className="flex flex-col gap-px bg-[var(--bg-seam)] min-w-0">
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
        <div className="flex items-center gap-2 bg-[var(--neg-soft)] px-3 py-1.5 text-[11px] font-mono text-[var(--neg)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{stressError}</span>
        </div>
      )}

      {/* Sub-View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-panel)] px-3 py-1.5 min-h-[36px]">
        <div className="overflow-x-auto max-w-full">
          <SegmentedControl
            options={STRESS_TABS}
            value={subTab}
            onChange={setSubTab}
            size="sm"
            ariaLabel="Stress testing modules"
          />
        </div>

        {stressLoading && (
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-[var(--text-muted)]">
            <RefreshCw className="h-3 w-3 animate-spin text-[var(--accent-primary)]" />
            <span>Syncing portfolio lookback & crisis series...</span>
          </div>
        )}
      </div>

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

      <div className="bg-[var(--bg-panel)]">
        <EquationDrawer equations={equations} />
      </div>
    </div>
  );
};
