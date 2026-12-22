'use client';

import React, { createContext, useContext, useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { createQuantStore, type QuantStoreApi, type QuantStoreState } from '../stores/quant-store';
import { decodeSnapshotFromSearch } from '../lib/export/snapshot';

const QuantStoreContext = createContext<QuantStoreApi | null>(null);

export const QuantStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const storeRef = useRef<QuantStoreApi | null>(null);
  const hydratedRef = useRef(false);

  if (storeRef.current === null) {
    storeRef.current = createQuantStore();
  }

  useEffect(() => {
    if (hydratedRef.current || typeof window === 'undefined' || !storeRef.current) return;
    hydratedRef.current = true;
    const decoded = decodeSnapshotFromSearch(window.location.search);
    if (!decoded.hasParams && !decoded.warning) return;

    const api = storeRef.current.getState();
    const hasValidPatch = Boolean(
      decoded.symbol ||
      decoded.workspace ||
      decoded.range ||
      decoded.interval ||
      decoded.benchmark ||
      decoded.regimeFilter !== undefined ||
      decoded.seriesBasis ||
      decoded.priceMode ||
      decoded.peers ||
      decoded.factorPeers ||
      decoded.showOptionsLevelsOnTape !== undefined ||
      decoded.activeCrisisId ||
      decoded.customCrisisWindow ||
      decoded.portfolioPositions ||
      decoded.pairsLeg2 ||
      decoded.pairsBasis ||
      decoded.pairsKalmanDelta !== undefined ||
      decoded.pairsEngine ||
      decoded.allocBasket ||
      decoded.allocConfig ||
      decoded.creditConfig,
    );

    if (hasValidPatch) {
      api.applySnapshot({
        symbol: decoded.symbol,
        workspace: decoded.workspace,
        range: decoded.range,
        interval: decoded.interval,
        benchmark: decoded.benchmark,
        regimeFilter: decoded.regimeFilter,
        seriesBasis: decoded.seriesBasis,
        priceMode: decoded.priceMode,
        peers: decoded.peers,
        factorPeers: decoded.factorPeers,
        showOptionsLevelsOnTape: decoded.showOptionsLevelsOnTape,
        activeCrisisId: decoded.activeCrisisId,
        customCrisisWindow: decoded.customCrisisWindow,
        portfolioPositions: decoded.portfolioPositions,
        pairsLeg2: decoded.pairsLeg2,
        pairsBasis: decoded.pairsBasis,
        pairsKalmanDelta: decoded.pairsKalmanDelta,
        pairsEngine: decoded.pairsEngine,
        allocBasket: decoded.allocBasket,
        allocConfig: decoded.allocConfig,
        creditConfig: decoded.creditConfig,
      });
    }

    if (decoded.warning) {
      api.setToast({ message: decoded.warning, tone: 'warn' });
    }
  }, []);

  return (
    <QuantStoreContext.Provider value={storeRef.current}>
      {children}
    </QuantStoreContext.Provider>
  );
};

export function useQuantStore<T>(selector: (state: QuantStoreState) => T): T {
  const store = useContext(QuantStoreContext);
  if (!store) {
    throw new Error('useQuantStore must be used inside <QuantStoreProvider>');
  }
  return useStore(store, selector);
}

export function useQuantStoreApi(): QuantStoreApi {
  const store = useContext(QuantStoreContext);
  if (!store) {
    throw new Error('useQuantStoreApi must be used inside <QuantStoreProvider>');
  }
  return store;
}
