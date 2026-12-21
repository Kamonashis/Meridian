import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  fetchFactors,
  fetchFundamentals,
  fetchHistory,
  fetchMulti,
  fetchOptions,
  fetchStressData,
  getMarketCacheStats,
  sanitizeInterval,
  sanitizeRange,
  sanitizeSymbol,
  searchTickers,
} from './src/server/yahooService';
import { attachTickHub } from './src/server/tickHub';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Bounded server LRU cache telemetry for Diagnostics modal
  app.get('/api/system/cache-stats', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getMarketCacheStats());
  });

  // Historical OHLCV + dividends + splits
  app.get('/api/market/history', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? 'AAPL');
      if (!symbol) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const range = sanitizeRange(req.query.range ?? '2y');
      const interval = sanitizeInterval(req.query.interval ?? '1d');
      const data = await fetchHistory(symbol, range, interval);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch market history.';
      return res.status(502).json({ error: msg });
    }
  });

  // Options chain across multiple expirations
  app.get('/api/market/options', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? 'AAPL');
      if (!symbol) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const expiration = typeof req.query.expiration === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.expiration)
        ? req.query.expiration
        : undefined;
      const data = await fetchOptions(symbol, expiration);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch options chain.';
      return res.status(502).json({ error: msg });
    }
  });

  // Point-in-time fundamentals, earnings history & valuation multiples
  app.get('/api/market/fundamentals', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? 'AAPL');
      if (!symbol) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const data = await fetchFundamentals(symbol);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch fundamentals.';
      return res.status(502).json({ error: msg });
    }
  });

  // Multi-asset aligned daily closes/returns
  app.get('/api/market/multi', async (req, res) => {
    try {
      const primary = sanitizeSymbol(req.query.primary ?? 'AAPL');
      if (!primary) {
        return res.status(400).json({ error: 'Invalid primary ticker symbol.' });
      }
      const rawPeers = typeof req.query.peers === 'string' ? req.query.peers : '^GSPC,^VIX,^TNX,DX-Y.NYB,QQQ';
      const peers = rawPeers
        .split(',')
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 8);
      const range = sanitizeRange(req.query.range ?? '2y');
      const data = await fetchMulti(primary, peers, range);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch multi-asset series.';
      return res.status(502).json({ error: msg });
    }
  });

  // Multi-factor ETF proxies, ^IRX risk-free yield & cross-sectional peer snapshots
  app.get('/api/market/factors', async (req, res) => {
    try {
      const primary = sanitizeSymbol(req.query.primary ?? 'AAPL');
      if (!primary) {
        return res.status(400).json({ error: 'Invalid primary ticker symbol.' });
      }
      const rawPeers = typeof req.query.peers === 'string' ? req.query.peers : '';
      const peers = rawPeers
        .split(',')
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 6);
      const range = sanitizeRange(req.query.range ?? '2y');
      const data = await fetchFactors(primary, peers, range);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch factor data.';
      return res.status(502).json({ error: msg });
    }
  });

  // Batch portfolio lookback returns, spots, ATM IVs & historical crisis replay window
  app.post('/api/market/stress', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 12);

      if (symbols.length === 0) {
        return res.status(400).json({ error: 'Provide at least one valid ticker symbol.' });
      }

      let crisisWindow: { start: string; end: string } | null = null;
      if (body.crisisWindow && typeof body.crisisWindow === 'object') {
        const cw = body.crisisWindow as Record<string, unknown>;
        const start = typeof cw.start === 'string' ? cw.start.trim() : '';
        const end = typeof cw.end === 'string' ? cw.end.trim() : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start < end) {
          crisisWindow = { start, end };
        }
      }

      const lookbackYearsRaw = Number(body.lookbackYears ?? 5);
      const lookbackYears = Number.isFinite(lookbackYearsRaw)
        ? Math.max(1, Math.min(10, Math.round(lookbackYearsRaw)))
        : 5;

      const data = await fetchStressData(symbols, crisisWindow, lookbackYears);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch portfolio stress data.';
      return res.status(502).json({ error: msg });
    }
  });

  // Global ticker search
  app.get('/api/market/search', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 32) : '';
      const results = await searchTickers(q);
      return res.json({ results });
    } catch {
      return res.json({ results: [] });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const tickHub = attachTickHub(server);

  const shutdown = () => {
    tickHub.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server.listen(port, '0.0.0.0', () => {
    console.log(`Meridian Quant Terminal listening on http://localhost:${port} (WS /ws/ticks)`);
  });
}

startServer().catch((err) => {
  console.error('Server boot failed:', err);
  process.exit(1);
});
