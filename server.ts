import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  fetchBlotterMtm,
  fetchCreditData,
  fetchFactors,
  fetchFundamentals,
  fetchHistory,
  fetchMulti,
  fetchOptions,
  fetchSignalsBatch,
  fetchStressData,
  fetchUniverseScanChunk,
  fetchWatchlistBatch,
  getMarketCacheStats,
  sanitizeInterval,
  sanitizeRange,
  sanitizeSymbol,
  searchTickers,
} from './src/server/yahooService';
import { getCopilotServerStatus, streamCopilotChat, type CopilotChatMessage, type CopilotProvider } from './src/server/copilotService';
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
        .slice(0, 14);
      const range = sanitizeRange(req.query.range ?? '2y');
      const data = await fetchMulti(primary, peers, range);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch multi-asset series.';
      return res.status(502).json({ error: msg });
    }
  });

  // Treasury yield curve, credit ETFs & balance-sheet snapshot for Merton structural credit
  app.get('/api/market/credit', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol ?? 'AAPL');
      if (!symbol) {
        return res.status(400).json({ error: 'Invalid ticker symbol.' });
      }
      const range = sanitizeRange(req.query.range ?? '2y');
      const data = await fetchCreditData(symbol, range);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch credit and yield curve data.';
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

  // Batch watchlist pricing, 20D sparklines & 21D RV regime indicators
  app.get('/api/market/watchlist', async (req, res) => {
    try {
      const raw = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const symbols = raw
        .split(',')
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 30);
      if (symbols.length === 0) {
        return res.json({ items: [], provenance: 'LIVE', fetchedAt: new Date().toISOString() });
      }
      const data = await fetchWatchlistBatch(symbols);
      res.setHeader('X-Cache', data.provenance === 'CACHED' ? 'HIT' : 'MISS');
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch watchlist batch.';
      return res.status(502).json({ error: msg });
    }
  });

  // Rate-limit-safe batch signal scanner (max 25 symbols, concurrency 4)
  app.post('/api/market/signals', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 25);
      const includeOptions = body.includeOptions !== false;
      if (symbols.length === 0) {
        return res.json({
          snapshots: [],
          scannedAt: new Date().toISOString(),
          stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] },
        });
      }
      const data = await fetchSignalsBatch(symbols, includeOptions);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan signals.';
      return res.status(502).json({ error: msg });
    }
  });

  app.get('/api/market/signals', async (req, res) => {
    try {
      const raw = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const symbols = raw
        .split(',')
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 25);
      const includeOptions = req.query.includeOptions !== 'false';
      if (symbols.length === 0) {
        return res.json({
          snapshots: [],
          scannedAt: new Date().toISOString(),
          stats: { total: 0, succeeded: 0, optionsCovered: 0, failedSymbols: [] },
        });
      }
      const data = await fetchSignalsBatch(symbols, includeOptions);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan signals.';
      return res.status(502).json({ error: msg });
    }
  });

  // Progressive chunked full-universe quantitative screener (max 20 symbols/chunk)
  app.post('/api/market/scan', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawSymbols = Array.isArray(body.symbols) ? body.symbols : [];
      const symbols = rawSymbols
        .map((s) => sanitizeSymbol(s))
        .filter((s): s is string => s !== null)
        .slice(0, 20);
      if (symbols.length === 0) {
        return res.json({
          rows: [],
          failedSymbols: [],
          benchmark: '^GSPC',
          scannedAt: new Date().toISOString(),
        });
      }
      const benchmark = sanitizeSymbol(body.benchmark ?? '^GSPC') ?? '^GSPC';
      const rawUniv = typeof body.universeId === 'string' ? body.universeId : undefined;
      const validUniv =
        rawUniv === 'NIFTY50' || rawUniv === 'NASDAQ100' || rawUniv === 'SP500_SECTORS' || rawUniv === 'CUSTOM'
          ? rawUniv
          : undefined;
      const includeOptions = body.includeOptions === true;
      const data = await fetchUniverseScanChunk({
        symbols,
        benchmark,
        universeId: validUniv,
        includeOptions,
      });
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan universe chunk.';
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

  // Batch trade blotter MTM & OHLC pathwise bar fetch (max 30 symbols, concurrency 4, TTL 5m)
  app.post('/api/market/blotter-mtm', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const requests = rawItems
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const rec = item as Record<string, unknown>;
          const sym = sanitizeSymbol(rec.symbol ?? '');
          const fromDate = typeof rec.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.fromDate)
            ? rec.fromDate
            : '2024-01-01';
          return sym ? { symbol: sym, fromDate } : null;
        })
        .filter((x): x is { symbol: string; fromDate: string } => x !== null)
        .slice(0, 60);

      if (requests.length === 0) {
        return res.json({ items: {}, failedSymbols: [], fetchedAt: new Date().toISOString() });
      }
      const data = await fetchBlotterMtm(requests);
      return res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch blotter MTM bars.';
      return res.status(502).json({ error: msg });
    }
  });

  // Read-only Co-Pilot server configuration status (never leaks secret values)
  app.get('/api/copilot/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getCopilotServerStatus());
  });

  // Context-aware Quant Co-Pilot SSE streaming proxy (Gemini + validated OpenAI-compatible)
  app.post('/api/copilot/chat', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const provider: CopilotProvider = body.provider === 'openai-compatible' ? 'openai-compatible' : 'gemini';
    const model = typeof body.model === 'string' ? body.model : undefined;
    const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl : undefined;
    const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
    const contextJson = typeof body.contextJson === 'string' ? body.contextJson.slice(0, 14_000) : undefined;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages: CopilotChatMessage[] = rawMessages
      .filter((m): m is CopilotChatMessage => {
        if (!m || typeof m !== 'object') return false;
        const rec = m as Record<string, unknown>;
        return (rec.role === 'user' || rec.role === 'assistant') && typeof rec.content === 'string';
      })
      .slice(-16)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    let closed = false;
    req.on('close', () => {
      closed = true;
      controller.abort();
    });

    const writeEvent = (ev: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    try {
      await streamCopilotChat(
        {
          provider,
          model,
          baseUrl,
          temperature,
          messages,
          contextJson,
          signal: controller.signal,
        },
        writeEvent,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Co-Pilot inference request failed.';
        writeEvent({ error: msg });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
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
