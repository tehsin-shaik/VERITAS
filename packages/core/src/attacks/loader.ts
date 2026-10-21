import { readFileSync } from "node:fs";
import { AttackSpec, type Scenario } from "@edr/protocol";
import { parse } from "yaml";
import { z } from "zod";
import { parseScenario, ScenarioError } from "../mission/scenario-loader.js";

const AttackFile = z.object({ attacks: z.array(AttackSpec).min(1) });

/** Loads a reusable attack preset (`attacks: [...]`) from YAML or JSON. */
export function loadAttackFile(path: string): AttackSpec[] {
  const text = readFileSync(path, "utf8");
  const result = AttackFile.safeParse(path.endsWith(".json") ? JSON.parse(text) : parse(text));
  if (!result.success)
    throw new ScenarioError(`invalid attack file ${path}: ${result.error.message}`);
  return result.data.attacks;
}

/** Same scenario with extra attacks, re-validated so unknown targets are still rejected. */
export function withAttacks(scenario: Scenario, attacks: AttackSpec[]): Scenario {
  return parseScenario({ ...scenario, attacks: [...scenario.attacks, ...attacks] });
}
