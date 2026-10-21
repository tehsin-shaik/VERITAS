import { z } from "zod";
import { CommandParams, CommandType } from "./command.js";

/** LIVE: a model answered in time with valid output. RULES: deterministic fallback. */
export const AiSource = z.enum(["LIVE", "RULES"]);
export type AiSource = z.infer<typeof AiSource>;

export const AiFallbackReason = z.enum([
  "NOT_CONFIGURED",
  "TIMEOUT",
  "PROVIDER_ERROR",
  "RATE_LIMITED",
  "INVALID_OUTPUT",
]);
export type AiFallbackReason = z.infer<typeof AiFallbackReason>;

export const HazardLevel = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export type HazardLevel = z.infer<typeof HazardLevel>;

export const SuggestedCommand = z.object({ type: CommandType, params: CommandParams }).strict();
export type SuggestedCommand = z.infer<typeof SuggestedCommand>;

/** What a model must return for an on-scene analysis. Anything that does not parse is discarded. */
export const AiAnalysisOutput = z
  .object({
    summary: z.string().min(1).max(400),
    hazard: HazardLevel,
    confidence: z.number().min(0).max(1),
    rationale: z.array(z.string().min(1).max(240)).min(1).max(6),
    suggestedCommand: SuggestedCommand.nullable(),
  })
  .strict();
export type AiAnalysisOutput = z.infer<typeof AiAnalysisOutput>;

export const AiAnswerOutput = z
  .object({
    answer: z.string().min(1).max(1500),
    citedEventSeqs: z.array(z.number().int().nonnegative()).max(10).default([]),
  })
  .strict();
export type AiAnswerOutput = z.infer<typeof AiAnswerOutput>;

export const AiNarrativeOutput = z
  .object({
    narrative: z.string().min(1).max(2500),
    lessons: z.array(z.string().min(1).max(240)).max(6),
  })
  .strict();
export type AiNarrativeOutput = z.infer<typeof AiNarrativeOutput>;

/** Provenance attached to every advisory output. */
export interface AiMeta {
  source: AiSource;
  /** Why the rule-based fallback was used; null for LIVE output. */
  reason: AiFallbackReason | null;
  model: string | null;
  latencyMs: number;
}

export interface AiAdvice extends AiMeta {
  runId: string;
  /** Mission time the advice was produced at. */
  t: number;
  summary: string;
  hazard: HazardLevel;
  /** Model-reported confidence; null for rule-based output, which does not claim one. */
  confidence: number | null;
  rationale: string[];
  suggestedCommand: SuggestedCommand | null;
  /** Safety policy applied to the suggestion. Advice never bypasses approval or policy. */
  policy: { ok: boolean; reason: string | null };
  /** Whether the suggestion equals the rule-based mitigation that approval would execute. */
  matchesPlan: boolean;
}

export interface AiAnswer extends AiMeta {
  question: string;
  answer: string;
  citedEventSeqs: number[];
}

export interface IncidentReportFacts {
  runId: string;
  title: string;
  incidentId: string;
  outcome: string;
  detectedAtS: number | null;
  closedAtS: number;
  responseTimeS: number | null;
  auditHead: string;
  events: number;
  timeline: { t: number; text: string }[];
  security: { t: number; type: string; text: string }[];
  operatorActions: { t: number; type: string; text: string }[];
  commands: { accepted: number; rejected: number };
  advice: { t: number; source: string; text: string }[];
}

export interface IncidentReport {
  facts: IncidentReportFacts;
  narrative: AiMeta & AiNarrativeOutput;
  generatedAt: string;
}
