import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Maximize2,
  Minimize2,
  Send,
  Settings,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useQuantStore, useQuantStoreApi } from '../../providers/QuantStoreProvider';
import { buildCopilotContext } from '../../lib/copilot/context-builder';
import { MathDisplay } from '../MathDisplay';
import { StatusPill } from '../ui/StatusPill';
import type { WorkspaceId } from '../../lib/quant/types';

type Provider = 'gemini' | 'openai-compatible';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  provider?: Provider;
  error?: string;
  createdAt: string;
}

interface CopilotSettings {
  provider: Provider;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  temperature: number;
}

const SETTINGS_KEY = 'mq_copilot_settings_v1';

const DEFAULT_SETTINGS: CopilotSettings = {
  provider: 'gemini',
  geminiModel: 'gemini-helium',
  openaiBaseUrl: '',
  openaiModel: 'gpt-4o-mini',
  temperature: 0.2,
};

function loadSettings(): CopilotSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<CopilotSettings>;
      return {
        provider: p.provider === 'openai-compatible' ? 'openai-compatible' : 'gemini',
        geminiModel: typeof p.geminiModel === 'string' && p.geminiModel.trim() ? p.geminiModel.trim() : 'gemini-helium',
        openaiBaseUrl: typeof p.openaiBaseUrl === 'string' ? p.openaiBaseUrl : '',
        openaiModel: typeof p.openaiModel === 'string' && p.openaiModel.trim() ? p.openaiModel.trim() : 'gpt-4o-mini',
        temperature: typeof p.temperature === 'number' && Number.isFinite(p.temperature) ? Math.max(0, Math.min(2, p.temperature)) : 0.2,
      };
    }
  } catch {
    // Ignore storage error
  }
  return DEFAULT_SETTINGS;
}

function getQuickPrompts(ws: WorkspaceId, symbol: string): { label: string; prompt: string }[] {
  const base = [
    {
      label: 'Draft Risk Memo',
      prompt: `Draft a concise institutional risk memo for ${symbol} using the live telemetry. Include volatility regime, tail risk (EVT VaR/ES), dealer gamma context, and key invalidation levels.`,
    },
  ];
  if (ws === 'OPT' || ws === 'STRAT' || ws === 'HEDGE') {
    return [
      ...base,
      { label: 'Analyze Skew & VRP', prompt: `Evaluate ${symbol}'s ATM IV, VRP, 25D skew, and zero-gamma flip positioning. What structure fits best?` },
      { label: 'Gamma Flip Levels', prompt: `Explain the dealer hedging implications relative to ${symbol}'s zero-gamma flip, call wall, and put wall.` },
    ];
  }
  if (ws === 'EVT' || ws === 'VOL' || ws === 'VAL') {
    return [
      ...base,
      { label: 'Tail Risk Audit', prompt: `Compare ${symbol}'s 99% Historical vs EVT-GPD VaR and Expected Shortfall, plus GARCH(1,1) persistence.` },
      { label: 'Regime Transitions', prompt: `Assess ${symbol}'s current volatility regime occupancy and persistence risk.` },
    ];
  }
  if (ws === 'BLOTTER') {
    return [
      { label: 'Journal Post-Mortem', prompt: 'Review my trade blotter stats (win rate, profit factor, expectancy R, Kelly f*, edge ratio) and identify the highest-leverage improvement.' },
      { label: 'Regime Attribution', prompt: 'Break down my recent blotter performance by entry volatility regime and suggest sizing adjustments.' },
      ...base,
    ];
  }
  if (ws === 'SCAN') {
    return [
      { label: 'Top Ranked Ideas', prompt: 'Summarize the top-ranked screener candidates and bottom laggards from the live SCAN slice.' },
      ...base,
    ];
  }
  return [
    ...base,
    { label: 'Key Risks & Levels', prompt: `List the top 3 downside risks and key technical/gamma levels to monitor on ${symbol}.` },
    { label: 'Trade Framing', prompt: `Frame a risk-defined trade thesis on ${symbol} with entry condition, stop rationale, and invalidation trigger.` },
  ];
}

// ────────────────── Pure React Safe Markdown + KaTeX Renderer (Zero dangerouslySetInnerHTML) ──────────────────

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  // Split inline math ($...$), bold (**...**), and inline code (`...`) safely
  const nodes: React.ReactNode[] = [];
  let remaining = text;
  let idx = 0;

  while (remaining.length > 0) {
    const mathMatch = /\$([^$\n]+)\$/.exec(remaining);
    const boldMatch = /\*\*([^*\n]+)\*\*/.exec(remaining);
    const codeMatch = /`([^`\n]+)`/.exec(remaining);

    const candidates = [
      mathMatch ? { type: 'math' as const, m: mathMatch } : null,
      boldMatch ? { type: 'bold' as const, m: boldMatch } : null,
      codeMatch ? { type: 'code' as const, m: codeMatch } : null,
    ].filter((c): c is NonNullable<typeof c> => c !== null);

    if (candidates.length === 0) {
      nodes.push(<React.Fragment key={`${keyPrefix}-t-${idx++}`}>{remaining}</React.Fragment>);
      break;
    }

    candidates.sort((a, b) => a.m.index - b.m.index);
    const best = candidates[0];
    if (best.m.index > 0) {
      nodes.push(<React.Fragment key={`${keyPrefix}-p-${idx++}`}>{remaining.slice(0, best.m.index)}</React.Fragment>);
    }

    if (best.type === 'math') {
      nodes.push(
        <span key={`${keyPrefix}-m-${idx++}`} className="inline-block align-middle mx-0.5">
          <MathDisplay latex={best.m[1]} displayMode={false} />
        </span>,
      );
    } else if (best.type === 'bold') {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[var(--text-primary)]">
          {best.m[1]}
        </strong>,
      );
    } else {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1 py-0.5 bg-[var(--bg-control)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--accent-primary)]"
        >
          {best.m[1]}
        </code>,
      );
    }

    remaining = remaining.slice(best.m.index + best.m[0].length);
  }

  return nodes;
}

const SafeMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => {
    const out: React.ReactNode[] = [];
    const lines = content.split('\n');
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Block math $$...$$
      if (line.trim().startsWith('$$')) {
        let mathLines: string[] = [];
        const rest = line.trim().slice(2);
        if (rest.endsWith('$$') && rest.length >= 2) {
          mathLines = [rest.slice(0, -2)];
          i += 1;
        } else {
          if (rest) mathLines.push(rest);
          i += 1;
          while (i < lines.length && !lines[i].trim().includes('$$')) {
            mathLines.push(lines[i]);
            i += 1;
          }
          if (i < lines.length) {
            const endChunk = lines[i].replace(/\$\$/g, '').trim();
            if (endChunk) mathLines.push(endChunk);
            i += 1;
          }
        }
        out.push(
          <div key={`bm-${key++}`} className="my-2 px-2 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-subtle)] overflow-x-auto">
            <MathDisplay latex={mathLines.join('\n').trim()} displayMode={true} />
          </div>,
        );
        continue;
      }

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          <pre
            key={`pre-${key++}`}
            className="my-1.5 p-2 bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[10px] leading-relaxed text-[var(--text-secondary)] overflow-x-auto"
          >
            {codeLines.join('\n')}
          </pre>,
        );
        continue;
      }

      // Markdown table
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\|?[\s:\-]+\|[\s:\-|]+\|?$/.test(lines[i + 1].trim())
      ) {
        const parseRow = (r: string) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim().length > 0) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        out.push(
          <div key={`tbl-${key++}`} className="my-2 overflow-x-auto border border-[var(--border-subtle)]">
            <table className="w-full border-collapse text-[10px] font-mono tabular-nums">
              <thead>
                <tr className="bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)]">
                  {headers.map((h, hi) => (
                    <th key={hi} className="px-2 py-1 text-left font-semibold text-[var(--text-muted)] uppercase tracking-[0.04em]">
                      {renderInline(h, `th-${key}-${hi}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri} className="border-b border-[var(--border-subtle)]/60 last:border-b-0">
                    {r.map((c, ci) => (
                      <td key={ci} className="px-2 py-1 text-[var(--text-primary)]">
                        {renderInline(c, `td-${key}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Headings
      const hMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (hMatch) {
        const lvl = hMatch[1].length;
        out.push(
          <div
            key={`h-${key++}`}
            className={`${lvl === 1 ? 'text-[12px]' : 'text-[11px]'} font-mono font-semibold uppercase tracking-[0.05em] text-[var(--accent-primary)] mt-2 mb-1`}
          >
            {renderInline(hMatch[2], `h-${key}`)}
          </div>,
        );
        i += 1;
        continue;
      }

      // Bullet list item
      const bMatch = /^\s*[-*]\s+(.+)$/.exec(line);
      if (bMatch) {
        const items: string[] = [];
        while (i < lines.length) {
          const m = /^\s*[-*]\s+(.+)$/.exec(lines[i]);
          if (!m) break;
          items.push(m[1]);
          i += 1;
        }
        out.push(
          <ul key={`ul-${key++}`} className="my-1 pl-3.5 space-y-0.5 list-disc marker:text-[var(--accent-primary)]">
            {items.map((it, ii) => (
              <li key={ii} className="text-[11px] leading-snug text-[var(--text-secondary)]">
                {renderInline(it, `li-${key}-${ii}`)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      if (!line.trim()) {
        i += 1;
        continue;
      }

      out.push(
        <p key={`p-${key++}`} className="my-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          {renderInline(line, `p-${key}`)}
        </p>,
      );
      i += 1;
    }

    return out;
  }, [content]);

  return <div className="space-y-0.5 break-words">{blocks}</div>;
};

interface ServerStatus {
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  defaultGeminiModel: string;
  defaultOpenAiBaseUrl: string;
  defaultOpenAiModel: string;
}

export const CopilotDrawer: React.FC = () => {
  const storeApi = useQuantStoreApi();
  const {
    isOpen,
    copilotWidth,
    symbol,
    workspace,
    copilotAutoMemoNonce,
    setCopilotOpen,
    setCopilotWidth,
    setPinnedCopilotMemo,
    attachCopilotNoteToTrade,
    setToast,
  } = useQuantStore(
    useShallow((s) => ({
      isOpen: s.isCopilotOpen,
      copilotWidth: s.copilotWidth,
      symbol: s.symbol,
      workspace: s.workspace,
      copilotAutoMemoNonce: s.copilotAutoMemoNonce,
      setCopilotOpen: s.setCopilotOpen,
      setCopilotWidth: s.setCopilotWidth,
      setPinnedCopilotMemo: s.setPinnedCopilotMemo,
      attachCopilotNoteToTrade: s.attachCopilotNoteToTrade,
      setToast: s.setToast,
    })),
  );

  // Full store snapshot reference for context builder (recompute only when open / changed)
  const storeState = useQuantStore((s) => s);
  const contextResult = useMemo(
    () => (isOpen ? buildCopilotContext(storeState) : null),
    [isOpen, storeState],
  );

  const [settings, setSettings] = useState<CopilotSettings>(() => loadSettings());
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [attachTelemetry, setAttachTelemetry] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastHandledMemoRef = useRef(copilotAutoMemoNonce);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/copilot/status')
      .then((r) => (r.ok ? (r.json() as Promise<ServerStatus>) : null))
      .then((d) => {
        if (d) setServerStatus(d);
      })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore
    }
  }, [settings]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, streaming]);

  const stopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const sendMessage = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || streaming) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: clean,
      createdAt: new Date().toISOString(),
    };
    const assistantId = `a_${Date.now() + 1}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      provider: settings.provider,
      model: settings.provider === 'gemini' ? settings.geminiModel : settings.openaiModel,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    setInput('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const ctx = attachTelemetry ? buildCopilotContext(storeApi.getState()).jsonString : undefined;
      const res = await fetch('/api/copilot/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          provider: settings.provider,
          model: settings.provider === 'gemini' ? settings.geminiModel : settings.openaiModel,
          baseUrl: settings.provider === 'openai-compatible' ? settings.openaiBaseUrl : undefined,
          temperature: settings.provider === 'openai-compatible' ? settings.temperature : undefined,
          contextJson: ctx,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => '');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, error: `HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}` }
              : m,
          ),
        );
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const ev = JSON.parse(payload) as {
              delta?: string;
              done?: boolean;
              error?: string;
              model?: string;
            };
            if (ev.error) {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, error: ev.error } : m)),
              );
            } else if (ev.delta) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + ev.delta } : m,
                ),
              );
            } else if (ev.done && ev.model) {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, model: ev.model } : m)),
              );
            }
          } catch {
            // Ignore malformed keepalive line
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, error: err instanceof Error ? err.message : 'Stream failed.' }
              : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  // Auto-run Draft Risk Memo when triggered by `MEMO` command
  useEffect(() => {
    if (isOpen && copilotAutoMemoNonce > lastHandledMemoRef.current) {
      lastHandledMemoRef.current = copilotAutoMemoNonce;
      void sendMessage(
        `Draft a concise institutional risk memo for ${symbol} based on live telemetry. Include volatility regime, tail risk (EVT VaR/ES), dealer gamma context, and invalidation triggers.`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, copilotAutoMemoNonce]);

  const quickPrompts = useMemo(() => getQuickPrompts(workspace, symbol), [workspace, symbol]);

  if (!isOpen) return null;

  const panelBody = (
    <aside
      data-testid="copilot-drawer"
      aria-label="Quant Co-Pilot drawer"
      style={{ width: undefined }}
      className={`h-full flex flex-col bg-[var(--bg-panel)] border-l border-[var(--bg-seam)] shrink-0 min-h-0 ${
        copilotWidth === 480 ? 'lg:w-[480px]' : 'lg:w-[360px]'
      } w-[340px] max-w-[92vw]`}
    >
      {/* Header (32px) */}
      <div className="h-8 px-2.5 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-block h-2 w-2 bg-[var(--accent-primary)] shrink-0" aria-hidden="true" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)] whitespace-nowrap">
            Copilot
          </span>
          <StatusPill tone="cached">{workspace}</StatusPill>
          <span className="font-mono text-[9px] text-[var(--text-muted)] truncate hidden sm:inline">
            {settings.provider === 'gemini' ? 'GEMINI' : 'OAI'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMessages([])}
            title="Clear conversation"
            aria-label="Clear conversation"
            className="h-5 w-5 inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            title="Co-Pilot settings"
            aria-label="Co-Pilot settings"
            data-testid="copilot-settings-toggle"
            className={`h-5 w-5 inline-flex items-center justify-center cursor-pointer ${
              showSettings ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setCopilotWidth(copilotWidth === 360 ? 480 : 360)}
            title={copilotWidth === 360 ? 'Expand drawer (480px)' : 'Compact drawer (360px)'}
            aria-label="Toggle drawer width"
            className="hidden lg:inline-flex h-5 w-5 items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {copilotWidth === 360 ? <Maximize2 className="h-3 w-3" /> : <Minimize2 className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => setCopilotOpen(false)}
            title="Close Co-Pilot (Ctrl+J)"
            aria-label="Close Co-Pilot"
            className="h-5 w-5 inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible Context Inspector Strip (24px) */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] shrink-0">
        <div className="h-6 px-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            data-testid="copilot-context-toggle"
            className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.06em] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {showContext ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            <span>Context · ~{contextResult?.estimatedTokens ?? 0} tok</span>
          </button>
          <label className="flex items-center gap-1 font-mono text-[9px] text-[var(--text-muted)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={attachTelemetry}
              onChange={(e) => setAttachTelemetry(e.target.checked)}
              className="accent-[var(--accent-primary)] h-3 w-3"
            />
            <span>Live Telemetry</span>
          </label>
        </div>
        {showContext && contextResult && (
          <div className="px-2.5 pb-2 max-h-40 overflow-y-auto border-t border-[var(--border-subtle)]/70">
            <pre
              data-testid="copilot-context-json"
              className="mt-1.5 font-mono text-[9px] leading-snug text-[var(--text-secondary)] whitespace-pre-wrap break-all"
            >
              {contextResult.jsonString}
            </pre>
          </div>
        )}
      </div>

      {/* Inline Settings Panel (NO API key input UI — keys remain strictly server-side) */}
      {showSettings && (
        <div
          data-testid="copilot-settings-panel"
          className="p-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2 shrink-0"
        >
          <div className="flex items-center gap-1">
            {(['gemini', 'openai-compatible'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSettings((s) => ({ ...s, provider: p }))}
                className={`flex-1 h-6 font-mono text-[9px] font-semibold uppercase tracking-[0.06em] border cursor-pointer ${
                  settings.provider === p
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {p === 'gemini' ? 'GEMINI' : 'OPENAI-COMPAT'}
              </button>
            ))}
          </div>

          {settings.provider === 'gemini' ? (
            <div className="space-y-1.5">
              <label className="block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Model ID
                <input
                  type="text"
                  value={settings.geminiModel}
                  onChange={(e) => setSettings((s) => ({ ...s, geminiModel: e.target.value }))}
                  className="mt-0.5 w-full h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </label>
              <div className="font-mono text-[9px] text-[var(--text-muted)] leading-snug">
                Server credential: {serverStatus?.geminiConfigured ? 'GEMINI_API_KEY configured' : 'Set GEMINI_API_KEY in server secrets'}.
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Base URL (HTTPS or localhost)
                <input
                  type="text"
                  value={settings.openaiBaseUrl}
                  placeholder={serverStatus?.defaultOpenAiBaseUrl || 'http://localhost:11434/v1'}
                  onChange={(e) => setSettings((s) => ({ ...s, openaiBaseUrl: e.target.value }))}
                  className="mt-0.5 w-full h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="col-span-2 block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Model
                  <input
                    type="text"
                    value={settings.openaiModel}
                    onChange={(e) => setSettings((s) => ({ ...s, openaiModel: e.target.value }))}
                    className="mt-0.5 w-full h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[10px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </label>
                <label className="block font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Temp
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={settings.temperature}
                    onChange={(e) => setSettings((s) => ({ ...s, temperature: Number(e.target.value) || 0.2 }))}
                    className="mt-0.5 w-full h-6 px-1.5 bg-[var(--bg-control)] border border-[var(--border-strong)] font-mono text-[10px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </label>
              </div>
              <div className="font-mono text-[9px] text-[var(--text-muted)] leading-snug">
                API keys stay server-side via OPENAI_API_KEY env var.
              </div>
            </div>
          )}
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2.5">
        {messages.length === 0 ? (
          <div className="space-y-2.5 pt-2">
            <div className="font-mono text-[10px] text-[var(--text-muted)] leading-relaxed">
              Context-aware quantitative analyst attached to <span className="text-[var(--text-primary)] font-semibold">{symbol}</span> ({workspace}). Grounded in live store telemetry.
            </div>
            <div className="flex flex-wrap gap-1">
              {quickPrompts.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => void sendMessage(qp.prompt)}
                  className="px-2 py-1 border border-[var(--border-strong)] bg-[var(--bg-control)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] font-mono text-[9px] uppercase tracking-[0.04em] text-[var(--text-secondary)] cursor-pointer transition-colors"
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`border ${
                m.role === 'user'
                  ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 ml-4'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 mr-1'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  {m.role === 'user' ? 'ANALYST' : `COPILOT${m.model ? ` · ${m.model}` : ''}`}
                </span>
              </div>
              {m.role === 'user' ? (
                <div className="text-[11px] leading-snug text-[var(--text-primary)] whitespace-pre-wrap">
                  {m.content}
                </div>
              ) : (
                <>
                  {m.content ? (
                    <SafeMarkdown content={m.content} />
                  ) : !m.error ? (
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">Synthesizing telemetry…</div>
                  ) : null}
                  {m.error && (
                    <div className="mt-1.5 px-2 py-1 border border-[var(--neg)]/50 bg-[var(--neg-soft)] font-mono text-[10px] text-[var(--neg)]">
                      {m.error}
                    </div>
                  )}
                  {m.content && (
                    <div className="mt-2 pt-1.5 border-t border-[var(--border-subtle)] flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(m.content).catch(() => {});
                          setToast({ message: 'Copied Co-Pilot analysis to clipboard.', tone: 'success' });
                        }}
                        className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Copy className="h-2.5 w-2.5" />
                        COPY
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPinnedCopilotMemo({
                            content: m.content,
                            symbol,
                            workspace,
                            pinnedAt: new Date().toISOString(),
                            model: m.model,
                          });
                          setToast({ message: 'Pinned analyst memo to Executive PDF Dossier.', tone: 'success' });
                        }}
                        className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
                      >
                        <BookmarkPlus className="h-2.5 w-2.5" />
                        PIN TO PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => attachCopilotNoteToTrade(m.content)}
                        className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.05em] text-[var(--text-muted)] hover:text-[var(--pos)] cursor-pointer ml-auto"
                      >
                        <ArrowRight className="h-2.5 w-2.5" />
                        BLOTTER
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Prompts when conversation active */}
      {messages.length > 0 && !streaming && (
        <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
          {quickPrompts.map((qp) => (
            <button
              key={qp.label}
              type="button"
              onClick={() => void sendMessage(qp.prompt)}
              className="px-1.5 py-0.5 border border-[var(--border-subtle)] bg-[var(--bg-control)] hover:border-[var(--accent-primary)] font-mono text-[9px] uppercase text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {qp.label}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <div className="p-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] shrink-0">
        <div className="flex items-end gap-1.5">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            rows={2}
            placeholder={`Ask about ${symbol} (${workspace})…`}
            className="flex-1 min-w-0 resize-none bg-[var(--bg-control)] border border-[var(--border-strong)] px-2 py-1.5 font-sans text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
          {streaming ? (
            <button
              type="button"
              onClick={stopStream}
              aria-label="Stop streaming"
              className="h-8 px-2.5 border border-[var(--neg)] bg-[var(--neg-soft)] text-[var(--neg)] font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Square className="h-3 w-3" />
              STOP
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void sendMessage(input)}
              disabled={!input.trim()}
              aria-label="Send message"
              className="h-8 px-2.5 border border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[#08090B] disabled:opacity-40 font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <Send className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop docked rail */}
      <div className="hidden lg:flex h-[calc(100vh-106px)] sticky top-0 shrink-0">
        {panelBody}
      </div>
      {/* Mobile slide-over overlay */}
      <div
        className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/55"
        onClick={() => setCopilotOpen(false)}
      >
        <div className="h-full flex" onClick={(e) => e.stopPropagation()}>
          {panelBody}
        </div>
      </div>
    </>
  );
};
