import { z } from "zod";

export interface Prompt {
  system: string;
  user: string;
}

/** Any model backend. Implementations must honour the abort signal. */
export interface AiProvider {
  readonly model: string;
  complete(prompt: Prompt, signal: AbortSignal): Promise<string>;
}

export class ProviderError extends Error {}

const ChatCompletion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

export interface OpenAiCompatibleConfig {
  /** e.g. https://api.openai.com/v1 or http://127.0.0.1:11434/v1 for a local server. */
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
}

/** Chat-completions client for any OpenAI-compatible endpoint (hosted or local). */
export class OpenAiCompatibleProvider implements AiProvider {
  readonly model: string;

  constructor(
    private readonly config: OpenAiCompatibleConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.model = config.model;
  }

  async complete(prompt: Prompt, signal: AbortSignal): Promise<string> {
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
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
        }),
      },
    );
    if (!res.ok) throw new ProviderError(`provider returned HTTP ${res.status}`);
    const body = ChatCompletion.safeParse(await res.json().catch(() => null));
    if (!body.success) throw new ProviderError("provider response is not a chat completion");
    return body.data.choices[0]!.message.content;
  }
}

/** Reads EDR_AI_BASE_URL, EDR_AI_MODEL and EDR_AI_API_KEY. Returns null when not configured. */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): AiProvider | null {
  const baseUrl = env.EDR_AI_BASE_URL?.trim();
  const model = env.EDR_AI_MODEL?.trim();
  if (!baseUrl || !model) return null;
  return new OpenAiCompatibleProvider({ baseUrl, model, apiKey: env.EDR_AI_API_KEY?.trim() });
}
