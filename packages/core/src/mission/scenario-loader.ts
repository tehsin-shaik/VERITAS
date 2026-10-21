import { readFileSync } from "node:fs";
import { Scenario } from "@edr/protocol";
import { parse } from "yaml";

export class ScenarioError extends Error {}

export function parseScenario(input: unknown): Scenario {
  const result = Scenario.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ScenarioError(`invalid scenario:\n  ${issues.join("\n  ")}`);
  }
  return result.data;
}

/** Loads a .yaml/.yml/.json scenario file and validates it. */
export function loadScenarioFile(path: string): Scenario {
  const text = readFileSync(path, "utf8");
  return parseScenario(path.endsWith(".json") ? JSON.parse(text) : parse(text));
}
