import { GoogleGenAI } from '@google/genai';

export interface CopilotChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CopilotChatRequest {
  model?: string;
  messages: CopilotChatMessage[];
  contextJson?: string;
  signal?: AbortSignal;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const GEMINI_MODELS = [
  { id: 'gemini-helium', label: 'Gemini Helium (Fast · Default)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
] as const;

const ALLOWED_GEMINI_MODEL_IDS = new Set<string>(GEMINI_MODELS.map((m) => m.id));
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

export function resolveGeminiModel(requested?: string): string {
  const raw = (requested ?? '').trim();
  if (!raw) return DEFAULT_GEMINI_MODEL;
  if (!SAFE_MODEL_RE.test(raw) || DEPRECATED_GEMINI_RE.test(raw)) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (ALLOWED_GEMINI_MODEL_IDS.has(raw)) {
    return raw;
  }
  return DEFAULT_GEMINI_MODEL;
}

export function getCopilotServerStatus() {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  return {
    geminiConfigured: hasGeminiKey,
    defaultGeminiModel: DEFAULT_GEMINI_MODEL,
    availableModels: GEMINI_MODELS,
  };
}

export type SseWriter = (event: { delta?: string; done?: boolean; error?: string; model?: string }) => void;

export function formatGeminiErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Gemini inference request failed.';
  if (/API_KEY_INVALID|403|permission denied|unauthenticated|401/i.test(raw)) {
    return 'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets and try again.';
  }
  if (/429|quota|rate limit|resource_exhausted/i.test(raw)) {
    return 'Gemini API rate limit or quota reached. Please wait a moment and try again.';
  }
  return raw;
}

export async function streamCopilotChat(req: CopilotChatRequest, write: SseWriter): Promise<void> {
  const messages = Array.isArray(req.messages) ? req.messages : [];
  if (messages.length === 0 || !messages.some((m) => m.role === 'user' && m.content?.trim())) {
    write({ error: 'Provide at least one non-empty user message.' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    write({
      error: 'GEMINI_API_KEY is not configured in the server environment. Add it via Settings > Secrets.',
    });
    return;
  }

  const model = resolveGeminiModel(req.model);
  const input = buildConversationPrompt(messages, req.contextJson);

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  try {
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
      write({ done: true, model });
    }
  } catch (err) {
    if (!req.signal?.aborted) {
      write({ error: formatGeminiErrorMessage(err) });
    }
  }
}
