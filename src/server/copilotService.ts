import { GoogleGenAI } from '@google/genai';

export type CopilotProvider = 'gemini' | 'openai-compatible';

export interface CopilotChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CopilotChatRequest {
  provider?: CopilotProvider;
  model?: string;
  baseUrl?: string;
  temperature?: number;
  messages: CopilotChatMessage[];
  contextJson?: string;
  signal?: AbortSignal;
}

export interface UrlValidationResult {
  ok: boolean;
  url?: string;
  reason?: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const DEPRECATED_GEMINI_RE = /^(gemini-1\.5|gemini-2\.0|gemini-pro$|gemini-1\.0)/i;
const SAFE_MODEL_RE = /^[a-zA-Z0-9._\-:/]{1,96}$/;

const SYSTEM_PROMPT = [
  'You are an institutional quantitative analyst embedded inside Meridian Quant Terminal.',
  'Always ground numeric claims strictly in the provided LIVE_TELEMETRY JSON block when present.',
  'If a metric is missing, null, or low-sample, explicitly state that it is unavailable rather than fabricating a number.',
  'Use concise Markdown structure: brief headings, crisp bullet points, compact hairline tables when comparing figures, and standard LaTeX math ($...$ inline, $$...$$ block) for quantitative formulas.',
  'Focus on risk-adjusted framing: volatility regime, tail risk (EVT/GPD VaR & ES), dealer gamma positioning (γ-flip, walls, VRP), factor beta/R², and asymmetric payoff structure.',
  'Keep responses tight, scannable, and free of filler.',
].join('\n');

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'metadata.google.internal' || h === 'metadata' || h === '0.0.0.0' || h === '::' || h === '::1') {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 169 && b === 254) return true; // Cloud metadata / link-local
  if (a === 10) return true; // RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 0) return true;
  return false;
}

/**
 * Strict outbound URL validator to prevent SSRF while supporting HTTPS public inference endpoints
 * and explicit local dev Ollama / Tailscale hosts (localhost, 127.0.0.1, *.ts.net).
 */
export function validateOpenAIBaseUrl(raw: string): UrlValidationResult {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, reason: 'OpenAI-compatible Base URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid Base URL format.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL credentials are not allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalDev = host === 'localhost' || host === '127.0.0.1';
  const isTailscale = host.endsWith('.ts.net');

  if (parsed.protocol === 'http:') {
    if (!isLocalDev && !isTailscale) {
      return {
        ok: false,
        reason: 'Plain HTTP is only permitted for localhost, 127.0.0.1, or *.ts.net endpoints. Use HTTPS for remote hosts.',
      };
    }
  } else if (parsed.protocol === 'https:') {
    if (isPrivateOrMetadataHost(host)) {
      return {
        ok: false,
        reason: 'Private network and cloud metadata endpoints are blocked.',
      };
    }
  } else {
    return { ok: false, reason: 'Only https:// or local http:// endpoints are allowed.' };
  }

  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

function buildConversationPrompt(messages: CopilotChatMessage[], contextJson?: string): string {
  const cleaned = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0)
    .slice(-16);

  const lines: string[] = [];
  if (contextJson && contextJson.trim().length > 0) {
    const capped = contextJson.slice(0, 12_500);
    lines.push('LIVE_TELEMETRY_JSON:');
    lines.push('```json');
    lines.push(capped);
    lines.push('```');
    lines.push('');
  }
  for (const m of cleaned) {
    lines.push(`${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.content.trim().slice(0, 6000)}`);
  }
  return lines.join('\n');
}

function resolveGeminiModel(requested?: string): string {
  const raw = (requested ?? '').trim();
  if (!raw) return DEFAULT_GEMINI_MODEL;
  if (!SAFE_MODEL_RE.test(raw) || DEPRECATED_GEMINI_RE.test(raw)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return raw;
}

export function getCopilotServerStatus() {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 0);
  const defaultOpenAiBaseUrl = (process.env.OPENAI_BASE_URL ?? '').trim();
  const defaultOpenAiModel = (process.env.OPENAI_MODEL ?? '').trim();
  return {
    geminiConfigured: hasGeminiKey,
    openaiConfigured: hasOpenAiKey || Boolean(defaultOpenAiBaseUrl),
    defaultGeminiModel: DEFAULT_GEMINI_MODEL,
    defaultOpenAiBaseUrl,
    defaultOpenAiModel,
  };
}

export type SseWriter = (event: { delta?: string; done?: boolean; error?: string; provider?: string; model?: string }) => void;

export async function streamCopilotChat(req: CopilotChatRequest, write: SseWriter): Promise<void> {
  const provider: CopilotProvider = req.provider === 'openai-compatible' ? 'openai-compatible' : 'gemini';
  const messages = Array.isArray(req.messages) ? req.messages : [];
  if (messages.length === 0 || !messages.some((m) => m.role === 'user' && m.content?.trim())) {
    write({ error: 'Provide at least one non-empty user message.' });
    return;
  }

  if (provider === 'gemini') {
    const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
    if (!apiKey) {
      write({
        error: 'GEMINI_API_KEY is not configured in the server environment. Add it via Secrets / environment variables.',
      });
      return;
    }

    const model = resolveGeminiModel(req.model);
    const input = buildConversationPrompt(messages, req.contextJson);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const stream = await ai.interactions.create({
      model,
      input,
      system_instruction: SYSTEM_PROMPT,
      stream: true,
      store: false,
    });

    for await (const chunk of stream) {
      if (req.signal?.aborted) break;
      const ev = chunk as unknown as {
        event_type?: string;
        delta?: { type?: string; text?: string };
      };
      if (ev.event_type === 'content.delta' && ev.delta?.type === 'text' && typeof ev.delta.text === 'string') {
        write({ delta: ev.delta.text });
      }
    }
    if (!req.signal?.aborted) {
      write({ done: true, provider: 'gemini', model });
    }
    return;
  }

  // OpenAI-compatible streaming endpoint
  const rawBaseUrl = (req.baseUrl?.trim() || process.env.OPENAI_BASE_URL?.trim() || '');
  const validation = validateOpenAIBaseUrl(rawBaseUrl);
  if (!validation.ok || !validation.url) {
    write({ error: validation.reason || 'Invalid OpenAI-compatible Base URL.' });
    return;
  }

  const baseUrl = validation.url;
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : baseUrl.endsWith('/v1')
      ? `${baseUrl}/chat/completions`
      : `${baseUrl}/v1/chat/completions`;

  const model = (req.model?.trim() || process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini');
  if (!SAFE_MODEL_RE.test(model)) {
    write({ error: 'Invalid model identifier.' });
    return;
  }

  const apiKey = (process.env.OPENAI_API_KEY ?? '').trim();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const sysContent = req.contextJson?.trim()
    ? `${SYSTEM_PROMPT}\n\nLIVE_TELEMETRY_JSON:\n\`\`\`json\n${req.contextJson.slice(0, 12_500)}\n\`\`\``
    : SYSTEM_PROMPT;

  const temp = typeof req.temperature === 'number' && Number.isFinite(req.temperature)
    ? Math.max(0, Math.min(2, req.temperature))
    : 0.2;

  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal: req.signal,
    body: JSON.stringify({
      model,
      stream: true,
      temperature: temp,
      messages: [
        { role: 'system', content: sysContent },
        ...messages.slice(-16).map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content ?? '').slice(0, 6000),
        })),
      ],
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => '');
    write({
      error: `Upstream endpoint returned HTTP ${upstream.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
    });
    return;
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    if (req.signal?.aborted) {
      await reader.cancel().catch(() => {});
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr) continue;
      if (dataStr === '[DONE]') {
        write({ done: true, provider: 'openai-compatible', model });
        return;
      }
      try {
        const parsed = JSON.parse(dataStr) as {
          choices?: { delta?: { content?: string }; text?: string }[];
        };
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text;
        if (typeof delta === 'string' && delta.length > 0) {
          write({ delta });
        }
      } catch {
        // Ignore malformed SSE keepalive frames
      }
    }
  }

  if (!req.signal?.aborted) {
    write({ done: true, provider: 'openai-compatible', model });
  }
}
