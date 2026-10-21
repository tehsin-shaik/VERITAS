import { fileURLToPath } from "node:url";
import type { AttackSpec } from "@edr/protocol";
import { loadAttackFile, loadScenarioFile, withAttacks } from "../src/index.js";

export const SCENARIO_IDS = [
  "solar-farm-inverter-fire",
  "highway-collision",
  "clinic-medical-drop",
];

const simPath = (rel: string) => fileURLToPath(new URL(`../../../sim/${rel}`, import.meta.url));

export const scenarioPath = (id: string) => simPath(`scenarios/${id}.yaml`);
export const loadScenario = (id: string) => loadScenarioFile(scenarioPath(id));
export const loadAttacks = (name: string) => loadAttackFile(simPath(`attacks/${name}.yaml`));

export function attacked(id: string, attacks: string | AttackSpec[]) {
  return withAttacks(
    loadScenario(id),
    typeof attacks === "string" ? loadAttacks(attacks) : attacks,
  );
}
