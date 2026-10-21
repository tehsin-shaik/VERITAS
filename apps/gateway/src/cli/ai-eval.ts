import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MissionEngine } from "@edr/core";
import { AiAdvisor, AnswerSchema, adviseOnScene, chatPrompt, ruleAnswer } from "../ai/index.js";
import { PRESETS, presetScenario } from "../presets.js";

/**
 * Runs every preset to the approval step and asks the configured model for on-scene advice
 * and one operator question. Records only the checks, not raw model text beyond the summary.
 * Usage: EDR_AI_BASE_URL=... EDR_AI_MODEL=... EDR_AI_API_KEY=... pnpm ai:eval
 * EDR_AI_EVAL_PACE_MS spaces out calls for free tiers with a tokens-per-minute limit.
 */
const QUESTION = "Why is this the recommended action, and is the responder's data trusted?";
const advisor = AiAdvisor.fromEnv();
const paceMs = Number(process.env.EDR_AI_EVAL_PACE_MS) || 0;
const pause = () => new Promise((r) => setTimeout(r, paceMs));
if (!advisor.provider) {
  console.error("Set EDR_AI_BASE_URL and EDR_AI_MODEL (and EDR_AI_API_KEY if needed).");
  process.exit(1);
}
const rows = [];
for (const preset of PRESETS) {
  const engine = new MissionEngine(presetScenario(preset), { defenses: true });
  const limit = engine.scenario.maxDurationS;
  while (engine.state !== "AWAITING_APPROVAL" && !engine.machine.terminal && engine.t < limit)
    engine.step();
  const advice = await adviseOnScene(advisor, engine, preset.id);
  await pause();
  const answer = await advisor.ask(AnswerSchema, chatPrompt(engine, QUESTION), () =>
    ruleAnswer(engine),
  );
  const row = {
    preset: preset.id,
    state: engine.state,
    t: Math.round(engine.t * 10) / 10,
    advice: {
      source: advice.source,
      reason: advice.reason,
      latencyMs: advice.latencyMs,
      hazard: advice.hazard,
      confidence: advice.confidence,
      suggested: advice.suggestedCommand,
      policyOk: advice.policy.ok,
      matchesPlan: advice.matchesPlan,
      summary: advice.summary,
    },
    answer: {
      source: answer.meta.source,
      reason: answer.meta.reason,
      latencyMs: answer.meta.latencyMs,
    },
  };
  rows.push(row);
  await pause();
  console.log(
    `${preset.id.padEnd(26)} advice ${row.advice.source}${row.advice.reason ? `/${row.advice.reason}` : ""} ${row.advice.latencyMs} ms · policy ${row.advice.policyOk ? "ok" : "BLOCKED"} · plan ${row.advice.matchesPlan ? "match" : "differs"} · answer ${row.answer.source}${row.answer.reason ? `/${row.answer.reason}` : ""} ${row.answer.latencyMs} ms`,
  );
}
const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../experiments/results/ai-eval",
);
mkdirSync(out, { recursive: true });
const file = join(out, `${advisor.provider.model.replace(/[^\w.-]+/g, "_")}.json`);
writeFileSync(
  file,
  JSON.stringify(
    {
      model: advisor.provider.model,
      endpoint: advisor.provider.endpoint,
      timeoutMs: advisor.timeoutMs,
      reasoningEffort: process.env.EDR_AI_REASONING_EFFORT ?? null,
      paceMs,
      ranAt: new Date().toISOString(),
      rows,
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${file}`);
