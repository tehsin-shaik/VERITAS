import { z } from "zod";

export interface Prompt {
  system: string;
  user: string;
}

/** Any model backend. Implementations must honour the abort signal. */
export interface AiProvider {
  readonly model: string;
  /** Host the provider calls, for status display; never includes credentials. */
  readonly endpoint?: string;
  readonly keyConfigured?: boolean;
  complete(prompt: Prompt, signal: AbortSignal): Promise<string>;
}

export class ProviderError extends Error {}
/** HTTP 429, or still inside the provider's retry-after window. */
export class RateLimitError extends ProviderError {}
/** The provider's own JSON mode rejected what the model generated (e.g. Groq `json_validate_failed`). */
export class InvalidGenerationError extends ProviderError {}

const REASONING_EFFORTS = ["low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

const ChatCompletion = z.object({
  id: z.string().nullish(),
  model: z.string().nullish(),
  system_fingerprint: z.string().nullish(),
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

/** Identifiers the provider returned with the last completion, for experiment records. */
export interface CompletionInfo {
  id: string | null;
  model: string | null;
  systemFingerprint: string | null;
}

export interface OpenAiCompatibleConfig {
  /** e.g. https://api.openai.com/v1 or http://127.0.0.1:11434/v1 for a local server. */
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  /** Sent as `reasoning_effort` only when set; for reasoning models such as gpt-oss. */
  reasoningEffort?: ReasoningEffort | undefined;
}

/** Chat-completions client for any OpenAI-compatible endpoint (hosted or local). */
export class OpenAiCompatibleProvider implements AiProvider {
  lastCompletion: CompletionInfo | null = null;

  readonly model: string;
  readonly endpoint: string;
  readonly keyConfigured: boolean;
  private coolUntil = 0;

  constructor(
    private readonly config: OpenAiCompatibleConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.model = config.model;
    this.keyConfigured = Boolean(config.apiKey);
    try {
      this.endpoint = new URL(config.baseUrl).host;
    } catch {
      this.endpoint = "invalid URL";
    }
  }

  async complete(prompt: Prompt, signal: AbortSignal): Promise<string> {
    if (Date.now() < this.coolUntil) throw new RateLimitError("provider rate limit cooling down");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;
    const res = await this.fetchImpl(
      `${this.config.baseUrl.replace(/\/+$/, "")}/chat/completions`,
      {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0,
          ...(this.config.reasoningEffort ? { reasoning_effort: this.config.reasoningEffort } : {}),
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
        }),
      },
    );
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      this.coolUntil = Date.now() + (Number.isFinite(wait) && wait > 0 ? wait : 10) * 1000;
      throw new RateLimitError("provider returned HTTP 429");
    }
    if (res.status === 400) {
      const err = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
      if (err?.error?.code === "json_validate_failed") {
        throw new InvalidGenerationError("provider rejected the generated JSON");
      }
    }
    if (!res.ok) throw new ProviderError(`provider returned HTTP ${res.status}`);
    const body = ChatCompletion.safeParse(await res.json().catch(() => null));
    if (!body.success) throw new ProviderError("provider response is not a chat completion");
    this.lastCompletion = {
      id: body.data.id ?? null,
      model: body.data.model ?? null,
      systemFingerprint: body.data.system_fingerprint ?? null,
    };
    return body.data.choices[0]!.message.content;
  }
}

/**
 * Reads EDR_AI_BASE_URL, EDR_AI_MODEL, EDR_AI_API_KEY and EDR_AI_REASONING_EFFORT.
 * Returns null when not configured.
 */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): AiProvider | null {
  const baseUrl = env.EDR_AI_BASE_URL?.trim();
  const model = env.EDR_AI_MODEL?.trim();
  if (!baseUrl || !model) return null;
  const effort = env.EDR_AI_REASONING_EFFORT?.trim().toLowerCase();
  return new OpenAiCompatibleProvider({
    baseUrl,
    model,
    apiKey: env.EDR_AI_API_KEY?.trim(),
    reasoningEffort: REASONING_EFFORTS.find((e) => e === effort),
  });
}
