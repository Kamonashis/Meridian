import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { QuantStoreProvider } from './providers/QuantStoreProvider.tsx';
import { ChartRegistryProvider } from './providers/ChartRegistryProvider.tsx';
import { CrosshairSyncProvider } from './providers/CrosshairSyncProvider.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <QuantStoreProvider>
    <ChartRegistryProvider>
      <CrosshairSyncProvider>
        <App />
      </CrosshairSyncProvider>
    </ChartRegistryProvider>
  </QuantStoreProvider>,
);
