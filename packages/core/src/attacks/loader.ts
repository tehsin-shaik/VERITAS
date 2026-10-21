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

const SWARM_ATTACKS = new Set(["ROGUE_PEER", "PEER_POSITION_LIE", "FALSE_ACCUSER"]);

/**
 * Same scenario with extra attacks, re-validated so unknown targets are still rejected.
 * Swarm attacks switch on peer checks with default settings if the scenario has none.
 */
export function withAttacks(scenario: Scenario, attacks: AttackSpec[]): Scenario {
  const swarm = scenario.swarm ?? (attacks.some((a) => SWARM_ATTACKS.has(a.kind)) ? {} : undefined);
  return parseScenario({ ...scenario, swarm, attacks: [...scenario.attacks, ...attacks] });
}
