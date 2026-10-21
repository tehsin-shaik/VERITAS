import type { AiFallbackReason, AiMeta } from "@edr/protocol";
import type { z } from "zod";
import {
  InvalidGenerationError,
  providerFromEnv,
  RateLimitError,
  type AiProvider,
  type Prompt,
} from "./provider.js";

export const DEFAULT_AI_TIMEOUT_MS = 4000;

class DeadlineError extends Error {}
class OutputError extends Error {}

/** Models often wrap JSON in a markdown fence; accept that, nothing else. */
function parseJson(text: string): unknown {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return JSON.parse(fenced ? fenced[1]! : text);
}

/**
 * Calls the model with a hard deadline and validates its output against a schema.
 * Missing config, timeouts, provider errors and invalid output all fall back to the
 * deterministic rule-based result, so callers always get an answer within the deadline.
 */
export interface AiCallRecord extends AiMeta {
  at: string;
}

export class AiAdvisor {
  /** The most recent call, for the System tab; holds no prompt or output text. */
  lastCall: AiCallRecord | null = null;

  constructor(
    readonly provider: AiProvider | null,
    readonly timeoutMs: number = DEFAULT_AI_TIMEOUT_MS,
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): AiAdvisor {
    const ms = Number(env.EDR_AI_TIMEOUT_MS);
    return new AiAdvisor(
      providerFromEnv(env),
      Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_AI_TIMEOUT_MS,
    );
  }

  get configured(): boolean {
    return this.provider !== null;
  }

  async ask<T, F>(
    schema: z.ZodType<T>,
    prompt: Prompt,
    fallback: () => F,
  ): Promise<{ meta: AiMeta; value: T | F }> {
    const started = performance.now();
    const meta = (reason: AiFallbackReason | null): AiMeta => {
      const m: AiMeta = {
        source: reason ? "RULES" : "LIVE",
        reason,
        model: this.provider?.model ?? null,
        latencyMs: Math.round(performance.now() - started),
      };
      this.lastCall = { ...m, at: new Date().toISOString() };
      return m;
    };
    if (!this.provider) return { meta: meta("NOT_CONFIGURED"), value: fallback() };

    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DeadlineError());
      }, this.timeoutMs);
    });
    const provider = this.provider;
    const attempt = async (): Promise<T> => {
      let text: string;
      try {
        text = await provider.complete(prompt, controller.signal);
      } catch (err) {
        throw err instanceof InvalidGenerationError ? new OutputError() : err;
      }
      let raw: unknown;
      try {
        raw = parseJson(text);
      } catch {
        throw new OutputError();
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new OutputError();
      return parsed.data;
    };
    try {
      // Malformed output is usually a one-off sampling glitch, so retry once within the deadline.
      const value = await Promise.race([
        attempt().catch((err: unknown) => {
          if (err instanceof OutputError) return attempt();
          throw err;
        }),
        deadline,
      ]);
      return { meta: meta(null), value };
    } catch (err) {
      const reason: AiFallbackReason =
        err instanceof DeadlineError
          ? "TIMEOUT"
          : err instanceof OutputError
            ? "INVALID_OUTPUT"
            : err instanceof RateLimitError
              ? "RATE_LIMITED"
              : "PROVIDER_ERROR";
      return { meta: meta(reason), value: fallback() };
    } finally {
      clearTimeout(timer);
    }
  }
}
