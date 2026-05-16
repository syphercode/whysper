// AI client abstraction.
//
// Every feature in services/ai.ts builds the same shape of request — a
// system prompt + a list of chat turns + a max-token cap — and reads back
// the assistant text plus token usage. Hiding that behind one interface
// lets us swap the provider per deployment without touching feature code.
//
// Providers:
//   - anthropic:     Anthropic Cloud via @anthropic-ai/sdk.
//   - openai-compat: Self-hosted OpenAI-compatible /chat/completions endpoint
//                    (vLLM, Ollama, TGI, llama-server, LM Studio, etc.).
//                    Sovereign / on-prem path — classification ceiling can
//                    be lifted to SECRET because nothing leaves the network.
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  system?: string;
  messages: AiMessage[];
  max_tokens: number;
}

export interface AiCompletionResponse {
  text: string;
  input_tokens: number | null;
  output_tokens: number | null;
}

export interface AiClient {
  readonly provider: 'anthropic' | 'openai-compat';
  readonly model: string;
  complete(req: AiCompletionRequest): Promise<AiCompletionResponse>;
}

// ---------------------------------------------------------------------------
// Anthropic provider
// ---------------------------------------------------------------------------

class AnthropicAiClient implements AiClient {
  readonly provider = 'anthropic' as const;
  readonly model: string;
  private readonly client: Anthropic;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletionResponse> {
    const resp = await this.client.messages.create({
      model: this.model,
      max_tokens: req.max_tokens,
      system: req.system,
      messages: req.messages
    });
    const text = resp.content
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('\n');
    return {
      text,
      input_tokens: resp.usage?.input_tokens ?? null,
      output_tokens: resp.usage?.output_tokens ?? null
    };
  }
}

// ---------------------------------------------------------------------------
// OpenAI-compatible provider (vLLM / Ollama / TGI / llama-server / …)
// ---------------------------------------------------------------------------

class OpenAiCompatAiClient implements AiClient {
  readonly provider = 'openai-compat' as const;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, apiKey: string, model: string, timeoutMs: number) {
    // Strip trailing slash so we can append /chat/completions cleanly.
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletionResponse> {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
    if (req.system) messages.push({ role: 'system', content: req.system });
    for (const m of req.messages) messages.push({ role: m.role, content: m.content });

    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), this.timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Many self-hosted servers ignore the token; a placeholder ("EMPTY"
          // is the vLLM default) is fine. Sending one keeps the OpenAI SDK
          // contract intact for stricter back-ends.
          Authorization: `Bearer ${this.apiKey || 'EMPTY'}`
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: req.max_tokens,
          messages,
          stream: false
        }),
        signal: ac.signal
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(`AI request timed out after ${this.timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(to);
    }

    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      logger.warn({ status: resp.status, body: body.slice(0, 400) }, 'openai-compat AI error');
      throw new Error(`AI request failed (${resp.status})`);
    }

    const data: any = await resp.json();
    const text: string = data?.choices?.[0]?.message?.content ?? '';
    return {
      text,
      input_tokens: data?.usage?.prompt_tokens ?? null,
      output_tokens: data?.usage?.completion_tokens ?? null
    };
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

let cached: AiClient | null | undefined;

export function getAiClient(): AiClient | null {
  if (cached !== undefined) return cached;
  cached = buildAiClient();
  return cached;
}

function buildAiClient(): AiClient | null {
  if (config.AI_PROVIDER === 'openai-compat') {
    if (!config.AI_BASE_URL) {
      logger.warn('AI_PROVIDER=openai-compat but AI_BASE_URL is unset — AI features disabled');
      return null;
    }
    return new OpenAiCompatAiClient(
      config.AI_BASE_URL,
      config.AI_API_KEY ?? '',
      config.AI_MODEL,
      config.AI_REQUEST_TIMEOUT_MS
    );
  }
  // anthropic
  const key = config.AI_API_KEY || config.ANTHROPIC_API_KEY;
  if (!key) return null;
  return new AnthropicAiClient(key, config.AI_MODEL);
}

// Exported for tests / hot reload scenarios.
export function resetAiClient(): void { cached = undefined; }
