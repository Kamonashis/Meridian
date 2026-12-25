import React, { useEffect } from 'react';
import { AlertTriangle, X, Copy } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  CreditApiResponse,
  FactorsResponse,
  FundamentalsResponse,
  HistoryResponse,
  MultiResponse,
  OptionsResponse,
  StressApiResponse,
} from './lib/quant/types';
import { recordApiCacheHeader } from './lib/diagnostics';
import { MACRO_ASSET_SYMBOLS } from './lib/quant/macro-correlation';
import { useQuantStore } from './providers/QuantStoreProvider';
import { useLiveTicks } from './hooks/useLiveTicks';
import { CommandBar } from './components/terminal/CommandBar';
import { WorkspaceNav } from './components/terminal/WorkspaceNav';
import { ConditioningRibbon } from './components/terminal/ConditioningRibbon';
import { FlowRibbon } from './components/terminal/FlowRibbon';
import { setActiveZoomScope } from './components/charts/zoomPersistence';
import { KeyboardShortcuts } from './components/terminal/KeyboardShortcuts';
import { CommandPalette } from './components/terminal/CommandPalette';
import { WatchlistRail } from './components/terminal/WatchlistRail';
import { AlertScheduler } from './components/terminal/AlertScheduler';
import { TerminalSkeleton } from './components/ui/TerminalSkeleton';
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
import { AlertWorkspace } from './components/workspaces/AlertWorkspace';
import { HedgeWorkspace } from './components/workspaces/HedgeWorkspace';
import { PairsWorkspace } from './components/workspaces/PairsWorkspace';
import { AllocWorkspace } from './components/workspaces/AllocWorkspace';
import { CreditWorkspace } from './components/workspaces/CreditWorkspace';
import { ScriptWorkspace } from './components/workspaces/ScriptWorkspace';
import { ScanWorkspace } from './components/workspaces/ScanWorkspace';
import { BlotterWorkspace } from './components/workspaces/BlotterWorkspace';
import { CopilotDrawer } from './components/terminal/CopilotDrawer';
import { LogTradeModal } from './components/terminal/LogTradeModal';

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
    pairsLeg2,
    allocBasket,
    allocData,
    allocLoading,
    allocError,
    creditData,
    creditLoading,
    creditError,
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
      pairsLeg2: s.pairsLeg2,
      allocBasket: s.allocBasket,
      allocData: s.allocData,
      allocLoading: s.allocLoading,
      allocError: s.allocError,
      creditData: s.creditData,
      creditLoading: s.creditLoading,
      creditError: s.creditError,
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
    setPairsLeg2HistoryState,
    setAllocDataState,
    setCreditDataState,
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
      setPairsLeg2HistoryState: s.setPairsLeg2HistoryState,
      setAllocDataState: s.setAllocDataState,
      setCreditDataState: s.setCreditDataState,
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

  // Preserve chart zoom windows across ticker switches; clear them only when timeframe/interval changes
  useEffect(() => {
    setActiveZoomScope(`${interval}|${range}`);
  }, [interval, range]);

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
  const peersKey = Array.from(new Set([benchmark, ...peers, ...MACRO_ASSET_SYMBOLS])).join(',');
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

  // Fetch Leg 2 historical OHLCV when PAIRS workspace is active
  useEffect(() => {
    if (workspace !== 'PAIRS' || !pairsLeg2) return;
    const controller = new AbortController();
    setPairsLeg2HistoryState(null, true, null);
    const t0 = performance.now();
    fetch(
      `/api/market/history?symbol=${encodeURIComponent(pairsLeg2)}&range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`,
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
        if (!controller.signal.aborted) {
          if (!data.bars || data.bars.length === 0) {
            throw new Error(`No historical bars returned for ${pairsLeg2}.`);
          }
          setPairsLeg2HistoryState(data, false, null);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setPairsLeg2HistoryState(
          null,
          false,
          err instanceof Error ? err.message : `Failed to load ${pairsLeg2}.`,
        );
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, pairsLeg2, range, interval, reloadNonce]);

  // Fetch synchronized multi-asset basket when ALLOC workspace is active
  const allocBasketKey = allocBasket.join(',');
  useEffect(() => {
    if (workspace !== 'ALLOC' || allocBasket.length < 2) return;
    const primary = allocBasket[0];
    const peersStr = allocBasket.slice(1).join(',');
    const allocRange = ['1d', '5d', '1mo', '3mo'].includes(range) ? '2y' : range;
    const controller = new AbortController();
    setAllocDataState(allocData, true, null);
    const t0 = performance.now();
    fetch(
      `/api/market/multi?primary=${encodeURIComponent(primary)}&peers=${encodeURIComponent(peersStr)}&range=${encodeURIComponent(allocRange)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        recordApiCacheHeader('/api/market/multi', res, performance.now() - t0);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as MultiResponse;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setAllocDataState(data, false, null);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setAllocDataState(
          null,
          false,
          err instanceof Error ? err.message : 'Failed to fetch allocation basket.',
        );
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, allocBasketKey, range, reloadNonce]);

  // Fetch Treasury yield curve, credit ETFs & balance-sheet snapshot when CREDIT workspace is active
  useEffect(() => {
    if (workspace !== 'CREDIT') return;
    const creditRange = range === '1y' || range === '2y' || range === '5y' || range === '10y' ? range : '2y';
    const controller = new AbortController();
    setCreditDataState(creditData, true, null);
    const t0 = performance.now();
    fetch(
      `/api/market/credit?symbol=${encodeURIComponent(symbol)}&range=${encodeURIComponent(creditRange)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        recordApiCacheHeader('/api/market/credit', res, performance.now() - t0);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as CreditApiResponse;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setCreditDataState(data, false, null);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setCreditDataState(
          null,
          false,
          err instanceof Error ? err.message : 'Failed to fetch credit and yield curve data.',
        );
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, symbol, range, reloadNonce]);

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
        benchmark={benchmark}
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

      <WorkspaceNav active={workspace} onChange={setWorkspace} orientation="horizontal" />

      <ConditioningRibbon />

      <FlowRibbon />

      <div className="flex-1 min-h-[calc(100vh-100px)] flex min-w-0">
        <WorkspaceNav active={workspace} onChange={setWorkspace} orientation="vertical" />

        <main className="flex-1 min-w-0 flex flex-col">
        {workspace === 'STRESS' ? (
          <StressWorkspace
            theme={theme}
            activeSymbolPrice={history?.meta.regularMarketPrice ?? history?.bars.at(-1)?.splitAdjClose ?? null}
            onRefreshStress={triggerReload}
          />
        ) : workspace === 'ALERT' ? (
          <AlertWorkspace theme={theme} />
        ) : workspace === 'ALLOC' ? (
          <AllocWorkspace
            multi={allocData}
            loading={allocLoading}
            error={allocError}
            theme={theme}
          />
        ) : workspace === 'CREDIT' ? (
          <CreditWorkspace
            creditData={creditData}
            loading={creditLoading}
            error={creditError}
            theme={theme}
          />
        ) : workspace === 'SCAN' ? (
          <ScanWorkspace theme={theme} />
        ) : workspace === 'BLOTTER' ? (
          <BlotterWorkspace theme={theme} />
        ) : (
          <>
        {historyLoading && !history && (
          <TerminalSkeleton label={`Loading ${symbol} market time series`} />
        )}

        {historyError && !historyLoading && (
          <div className="p-5 max-w-md mx-auto my-8 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] flex flex-col items-center gap-3 text-center">
            <AlertTriangle className="h-5 w-5 text-[var(--neg)]" />
            <div className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-primary)]">
              Unable to load {symbol}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">{historyError}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={triggerReload}
                className="h-[26px] rounded-[3px] border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--accent-primary)] cursor-pointer transition-colors hover:bg-[var(--accent-primary)] hover:text-[#08090B]"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setSymbol('AAPL')}
                className="h-[26px] rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-control)] px-3 font-mono text-[10px] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                Return to AAPL
              </button>
            </div>
          </div>
        )}

        {history && (
          <div className={historyLoading ? 'opacity-65 transition-opacity' : ''}>
            {history.warnings && history.warnings.length > 0 && (
              <div className="px-3 py-1 font-mono text-[10px] border-b border-[var(--border-subtle)] bg-[var(--warn-soft)] text-[var(--warn)]">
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
            {workspace === 'HEDGE' && (
              <HedgeWorkspace history={history} options={options} theme={theme} interval={interval} />
            )}
            {workspace === 'PAIRS' && (
              <PairsWorkspace history={history} theme={theme} />
            )}
            {workspace === 'SCRIPT' && (
              <ScriptWorkspace history={history} theme={theme} priceMode={priceMode} />
            )}
          </div>
        )}
          </>
        )}
        </main>

        <CopilotDrawer />

        <WatchlistRail />
      </div>

      <KeyboardShortcuts />
      <CommandPalette />
      <LogTradeModal />
      <AlertScheduler />

      {toast && (
        <div
          role="status"
          data-testid="terminal-toast"
          className={`fixed bottom-3 right-3 z-50 max-w-md rounded-[3px] border px-3 py-2 bg-[var(--bg-elevated)] font-mono text-[11px] flex items-center gap-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)] ${
            toast.tone === 'warn'
              ? 'border-[var(--warn)] text-[var(--warn)]'
              : toast.tone === 'success'
                ? 'border-[var(--pos)] text-[var(--pos)]'
                : 'border-[var(--series-4)] text-[var(--series-4)]'
          }`}
        >
          <span className="leading-snug flex-1 min-w-0 text-[var(--text-primary)]">{toast.message}</span>
          {toast.fallbackJson && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(toast.fallbackJson || '').catch(() => {});
                setToast({ message: 'Full JSON snapshot copied to clipboard.', tone: 'success' });
              }}
              className="flex items-center gap-1 rounded-[2px] border border-[var(--accent-primary)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] shrink-0 cursor-pointer"
            >
              <Copy className="h-3 w-3" />
              Copy JSON
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
