import React, { useEffect } from 'react';
import { RefreshCw, AlertTriangle, X, Copy } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  FactorsResponse,
  FundamentalsResponse,
  HistoryResponse,
  MultiResponse,
  OptionsResponse,
  StressApiResponse,
} from './lib/quant/types';
import { recordApiCacheHeader } from './lib/diagnostics';
import { useQuantStore } from './providers/QuantStoreProvider';
import { useLiveTicks } from './hooks/useLiveTicks';
import { CommandBar } from './components/terminal/CommandBar';
import { WorkspaceNav } from './components/terminal/WorkspaceNav';
import { ConditioningRibbon } from './components/terminal/ConditioningRibbon';
import { TapeWorkspace } from './components/workspaces/TapeWorkspace';
import { StatWorkspace } from './components/workspaces/StatWorkspace';
import { VolWorkspace } from './components/workspaces/VolWorkspace';
import { EvtWorkspace } from './components/workspaces/EvtWorkspace';
import { OptWorkspace } from './components/workspaces/OptWorkspace';
import { FundWorkspace } from './components/workspaces/FundWorkspace';
import { CrossAssetWorkspace } from './components/workspaces/CrossAssetWorkspace';
import { FactorWorkspace } from './components/workspaces/FactorWorkspace';
import { ValWorkspace } from './components/workspaces/ValWorkspace';
import { StratWorkspace } from './components/workspaces/StratWorkspace';
import { SynthWorkspace } from './components/workspaces/SynthWorkspace';
import { StressWorkspace } from './components/workspaces/StressWorkspace';

export default function App() {
  const {
    symbol,
    workspace,
    range,
    interval,
    priceMode,
    theme,
    benchmark,
    peers,
    factorPeers,
    selectedExp,
    reloadNonce,
    history,
    historyLoading,
    historyError,
    fundamentals,
    fundamentalsLoading,
    options,
    optionsLoading,
    multi,
    multiLoading,
    factors,
    factorsLoading,
    portfolioPositions,
    customCrisisWindow,
    stressData,
    liveStreamEnabled,
    liveStreamStatus,
    liveTickFlash,
    lastTickAt,
    toast,
  } = useQuantStore(
    useShallow((s) => ({
      symbol: s.symbol,
      workspace: s.workspace,
      range: s.range,
      interval: s.interval,
      priceMode: s.priceMode,
      theme: s.theme,
      benchmark: s.benchmark,
      peers: s.peers,
      factorPeers: s.factorPeers,
      selectedExp: s.selectedExp,
      reloadNonce: s.reloadNonce,
      history: s.history,
      historyLoading: s.historyLoading,
      historyError: s.historyError,
      fundamentals: s.fundamentals,
      fundamentalsLoading: s.fundamentalsLoading,
      options: s.options,
      optionsLoading: s.optionsLoading,
      multi: s.multi,
      multiLoading: s.multiLoading,
      factors: s.factors,
      factorsLoading: s.factorsLoading,
      portfolioPositions: s.portfolioPositions,
      customCrisisWindow: s.customCrisisWindow,
      stressData: s.stressData,
      liveStreamEnabled: s.liveStreamEnabled,
      liveStreamStatus: s.liveStreamStatus,
      liveTickFlash: s.liveTickFlash,
      lastTickAt: s.lastTickAt,
      toast: s.toast,
    })),
  );
  const activeLiveTick = useQuantStore((s) => s.liveTicks[s.symbol]);

  const {
    toggleLiveStream,
    setSymbol,
    setWorkspace,
    setRange,
    setInterval,
    setPriceMode,
    toggleTheme,
    setBenchmark,
    setPeers,
    setFactorPeers,
    setSelectedExp,
    setHistoryState,
    setBenchmarkHistory,
    setOptionsState,
    setFundamentalsState,
    setMultiState,
    setFactorsState,
    setStressState,
    triggerReload,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      toggleLiveStream: s.toggleLiveStream,
      setSymbol: s.setSymbol,
      setWorkspace: s.setWorkspace,
      setRange: s.setRange,
      setInterval: s.setInterval,
      setPriceMode: s.setPriceMode,
      toggleTheme: s.toggleTheme,
      setBenchmark: s.setBenchmark,
      setPeers: s.setPeers,
      setFactorPeers: s.setFactorPeers,
      setSelectedExp: s.setSelectedExp,
      setHistoryState: s.setHistoryState,
      setBenchmarkHistory: s.setBenchmarkHistory,
      setOptionsState: s.setOptionsState,
      setFundamentalsState: s.setFundamentalsState,
      setMultiState: s.setMultiState,
      setFactorsState: s.setFactorsState,
      setStressState: s.setStressState,
      triggerReload: s.triggerReload,
      setToast: s.setToast,
    })),
  );

  // Activate real-time WebSocket tick connection when toggled ON
  useLiveTicks();

  // Auto-dismiss info/success toasts cleanly
  useEffect(() => {
    if (!toast || toast.fallbackJson) return;
    const t = setTimeout(() => setToast(null), toast.tone === 'warn' ? 6500 : 3500);
    return () => clearTimeout(t);
  }, [toast, setToast]);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('mq_theme', theme);
    } catch {
      // Ignore storage error
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('mq_symbol', symbol);
      localStorage.setItem('mq_workspace', workspace);
      localStorage.setItem('mq_range', range);
      localStorage.setItem('mq_interval', interval);
    } catch {
      // Ignore
    }
  }, [symbol, workspace, range, interval]);

  // Fetch historical OHLCV
  useEffect(() => {
    const controller = new AbortController();
    setHistoryState(history, true, null);
    const t0 = performance.now();
    fetch(
      `/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        recordApiCacheHeader('/api/market/history', res, performance.now() - t0);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as HistoryResponse;
      })
      .then((data) => {
        if (!data.bars || data.bars.length === 0) {
          throw new Error(`No historical bars returned for ${symbol}.`);
        }
        setHistoryState(data, false, null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setHistoryState(null, false, err instanceof Error ? err.message : 'Market data request failed.');
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, range, interval, reloadNonce]);

  // Fetch benchmark daily history for rolling 63d OLS residuals & factor-neutral conditioning
  useEffect(() => {
    if (!benchmark || benchmark === symbol) {
      setBenchmarkHistory(null);
      return;
    }
    const controller = new AbortController();
    fetch(
      `/api/market/history?symbol=${encodeURIComponent(benchmark)}&range=${encodeURIComponent(range)}&interval=1d`,
      { signal: controller.signal },
    )
      .then(async (res) => (res.ok ? ((await res.json()) as HistoryResponse) : null))
      .then((data) => {
        if (!controller.signal.aborted && data?.bars?.length) {
          setBenchmarkHistory(data);
        }
      })
      .catch(() => {
        // Non-fatal
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benchmark, range, symbol, reloadNonce]);

  // Fetch fundamentals (powers TAPE markers, FUND, and Earnings Move Calibration)
  useEffect(() => {
    const controller = new AbortController();
    setFundamentalsState(null, true);
    const t0 = performance.now();
    fetch(`/api/market/fundamentals?symbol=${encodeURIComponent(symbol)}`, { signal: controller.signal })
      .then(async (res) => {
        recordApiCacheHeader('/api/market/fundamentals', res, performance.now() - t0);
        return res.ok ? ((await res.json()) as FundamentalsResponse) : null;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setFundamentalsState(data, false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFundamentalsState(null, false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, reloadNonce]);

  // Fetch options chain (powers ribbon VRP/γ-flip telemetry, TAPE GEX overlays, OPT, and STRAT)
  useEffect(() => {
    const controller = new AbortController();
    setOptionsState(options, true);
    const expParam = selectedExp ? `&expiration=${encodeURIComponent(selectedExp)}` : '';
    const t0 = performance.now();
    fetch(`/api/market/options?symbol=${encodeURIComponent(symbol)}${expParam}`, { signal: controller.signal })
      .then(async (res) => {
        recordApiCacheHeader('/api/market/options', res, performance.now() - t0);
        return res.ok ? ((await res.json()) as OptionsResponse) : null;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setOptionsState(data, false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOptionsState(null, false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, selectedExp, reloadNonce]);

  // Fetch multi-asset basket when XASSET workspace is active
  const peersKey = Array.from(new Set([benchmark, ...peers])).join(',');
  useEffect(() => {
    if (workspace !== 'XASSET') return;
    const controller = new AbortController();
    setMultiState(multi, true);
    const t0 = performance.now();
    fetch(
      `/api/market/multi?primary=${encodeURIComponent(symbol)}&peers=${encodeURIComponent(peersKey)}&range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        recordApiCacheHeader('/api/market/multi', res, performance.now() - t0);
        return res.ok ? ((await res.json()) as MultiResponse) : null;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setMultiState(data, false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMultiState(multi, false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, workspace, peersKey, range, reloadNonce]);

  // Fetch multi-factor ETF proxies & peer scorecard snapshots when FACTOR workspace is active
  const factorPeersKey = factorPeers.join(',');
  useEffect(() => {
    if (workspace !== 'FACTOR') return;
    const controller = new AbortController();
    setFactorsState(factors, true);
    const factorRange = ['1d', '5d', '1mo', '3mo'].includes(range) ? '1y' : range;
    const t0 = performance.now();
    fetch(
      `/api/market/factors?primary=${encodeURIComponent(symbol)}&peers=${encodeURIComponent(factorPeersKey)}&range=${encodeURIComponent(factorRange)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        recordApiCacheHeader('/api/market/factors', res, performance.now() - t0);
        return res.ok ? ((await res.json()) as FactorsResponse) : null;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setFactorsState(data, false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFactorsState(null, false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, workspace, factorPeersKey, range, reloadNonce]);

  // Fetch batch portfolio lookback + crisis replay data when STRESS workspace is active
  const stressSymbolsKey = Array.from(new Set(portfolioPositions.map((p) => p.symbol))).sort().join(',');
  const crisisKey = `${customCrisisWindow.start}:${customCrisisWindow.end}`;
  useEffect(() => {
    if (workspace !== 'STRESS') return;
    const symbolsList = stressSymbolsKey ? stressSymbolsKey.split(',').filter(Boolean) : ['AAPL', 'QQQ'];
    const controller = new AbortController();
    setStressState(stressData, true, null);
    const t0 = performance.now();
    fetch('/api/market/stress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbols: symbolsList,
        crisisWindow: customCrisisWindow,
        lookbackYears: 5,
      }),
      signal: controller.signal,
    })
      .then(async (res) => {
        recordApiCacheHeader('/api/market/stress', res, performance.now() - t0);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as StressApiResponse;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setStressState(data, false, null);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setStressState(stressData, false, err instanceof Error ? err.message : 'Stress market data request failed.');
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, stressSymbolsKey, crisisKey, reloadNonce]);

  const lastBar = history?.bars.at(-1) ?? null;
  const prevBar = history && history.bars.length > 1 ? history.bars[history.bars.length - 2] : null;
  const dayChangePct = activeLiveTick
    ? activeLiveTick.changePct
    : lastBar && prevBar && prevBar.splitAdjClose > 0
      ? lastBar.splitAdjClose / prevBar.splitAdjClose - 1
      : null;

  return (
    <div className="min-h-screen flex flex-col t-canvas t-text overflow-x-hidden">
      <CommandBar
        symbol={symbol}
        shortName={history?.meta.shortName || symbol}
        price={activeLiveTick?.price ?? history?.meta.regularMarketPrice ?? lastBar?.splitAdjClose ?? null}
        changePct={dayChangePct}
        currency={history?.meta.currency || 'USD'}
        range={range}
        interval={interval}
        provenance={history?.provenance ?? 'LIVE'}
        theme={theme}
        liveStreamEnabled={liveStreamEnabled}
        liveStreamStatus={liveStreamStatus}
        liveTickFlash={liveTickFlash}
        lastTickAt={lastTickAt}
        liveBid={activeLiveTick?.bid ?? null}
        liveAsk={activeLiveTick?.ask ?? null}
        onSelectSymbol={setSymbol}
        onSelectWorkspace={setWorkspace}
        onRangeChange={setRange}
        onIntervalChange={setInterval}
        onToggleTheme={toggleTheme}
        onToggleLiveStream={toggleLiveStream}
      />

      <ConditioningRibbon />

      <WorkspaceNav active={workspace} onChange={setWorkspace} />

      <main className="flex-1 min-w-0 flex flex-col">
        {workspace === 'STRESS' ? (
          <StressWorkspace
            theme={theme}
            activeSymbolPrice={history?.meta.regularMarketPrice ?? history?.bars.at(-1)?.splitAdjClose ?? null}
            onRefreshStress={triggerReload}
          />
        ) : (
          <>
        {historyLoading && !history && (
          <div className="p-8 flex flex-col items-center justify-center gap-2 text-xs font-mono t-text-muted">
            <RefreshCw className="h-4 w-4 animate-spin text-[var(--accent-amber)]" />
            <span>Loading {symbol} market time series...</span>
          </div>
        )}

        {historyError && !historyLoading && (
          <div className="p-6 max-w-lg mx-auto my-8 border t-border t-surface flex flex-col items-center gap-3 text-center">
            <AlertTriangle className="h-5 w-5 text-[var(--accent-rose)]" />
            <div className="text-sm font-medium t-text">Unable to load {symbol}</div>
            <p className="text-xs t-text-muted">{historyError}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={triggerReload}
                className="rounded border border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-amber)] cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setSymbol('AAPL')}
                className="rounded border t-border t-surface-alt px-3 py-1.5 text-xs t-text cursor-pointer"
              >
                Return to AAPL
              </button>
            </div>
          </div>
        )}

        {history && (
          <div className={historyLoading ? 'opacity-65 transition-opacity' : ''}>
            {history.warnings && history.warnings.length > 0 && (
              <div className="px-3 py-1 text-[10px] font-mono border-b t-border t-surface-alt text-[var(--accent-amber)]">
                {history.warnings.join(' · ')}
              </div>
            )}

            {workspace === 'TAPE' && (
              <TapeWorkspace
                history={history}
                fundamentals={fundamentals}
                theme={theme}
                priceMode={priceMode}
                onPriceModeChange={setPriceMode}
              />
            )}
            {workspace === 'STAT' && (
              <StatWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
            {workspace === 'VOL' && (
              <VolWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
            {workspace === 'EVT' && (
              <EvtWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
            {workspace === 'OPT' && (
              <OptWorkspace
                options={options}
                optionsLoading={optionsLoading}
                history={history}
                theme={theme}
                onExpirationChange={setSelectedExp}
                onJumpSymbol={setSymbol}
              />
            )}
            {workspace === 'FUND' && (
              <FundWorkspace
                fundamentals={fundamentals}
                fundamentalsLoading={fundamentalsLoading}
                history={history}
                theme={theme}
              />
            )}
            {workspace === 'XASSET' && (
              <CrossAssetWorkspace
                multi={multi}
                multiLoading={multiLoading}
                primarySymbol={symbol}
                benchmark={benchmark}
                peers={peers}
                theme={theme}
                onBenchmarkChange={setBenchmark}
                onPeersChange={setPeers}
              />
            )}
            {workspace === 'FACTOR' && (
              <FactorWorkspace
                factors={factors}
                factorsLoading={factorsLoading}
                primarySymbol={symbol}
                peers={factorPeers}
                theme={theme}
                onPeersChange={setFactorPeers}
              />
            )}
            {workspace === 'VAL' && (
              <ValWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
            {workspace === 'STRAT' && (
              <StratWorkspace
                options={options}
                optionsLoading={optionsLoading}
                history={history}
                theme={theme}
                onExpirationChange={setSelectedExp}
                onJumpSymbol={setSymbol}
              />
            )}
            {workspace === 'SYNTH' && (
              <SynthWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
          </div>
        )}
          </>
        )}
      </main>

      {toast && (
        <div
          role="status"
          data-testid="terminal-toast"
          className={`fixed bottom-3 right-3 z-50 max-w-md rounded border px-3 py-2 shadow-2xl font-mono text-[11px] flex items-center gap-2.5 t-surface ${
            toast.tone === 'warn'
              ? 'border-[var(--accent-amber)] text-[var(--accent-amber)]'
              : toast.tone === 'success'
                ? 'border-[var(--accent-emerald)] text-[var(--accent-emerald)]'
                : 'border-[var(--accent-cyan)] text-[var(--accent-cyan)]'
          }`}
        >
          <span className="leading-snug flex-1 min-w-0 t-text">{toast.message}</span>
          {toast.fallbackJson && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(toast.fallbackJson || '').catch(() => {});
                setToast({ message: 'Full JSON snapshot copied to clipboard.', tone: 'success' });
              }}
              className="flex items-center gap-1 rounded border border-[var(--accent-amber)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-amber)] hover:bg-[var(--accent-amber-soft)] shrink-0 cursor-pointer"
            >
              <Copy className="h-3 w-3" />
              Copy JSON
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="t-text-muted hover:t-text shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
