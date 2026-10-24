import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scenario } from "@edr/protocol";
import { loadAttackFile, loadScenarioFile, withAttacks } from "@edr/core";

const SIM_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../sim");

export interface Preset {
  id: string;
  title: string;
  summary: string;
  scenario: string;
  attacks: string[];
}

export const PRESETS: readonly Preset[] = [
  {
    id: "fire-gnss-spoof",
    title: "Inverter fire · GPS spoof",
    summary:
      "Thermal runaway at an energized inverter; GNSS jumps mid-flight and the approved command is replayed",
    scenario: "solar-farm-inverter-fire",
    attacks: ["gnss-jump", "command-replay"],
  },
  {
    id: "highway-gnss-drift",
    title: "Highway collision · GPS drift",
    summary:
      "Multi-vehicle collision; GNSS slowly drags the responder off course and a tampered command follows",
    scenario: "highway-collision",
    attacks: ["gnss-drift", "command-tamper"],
  },
  {
    id: "clinic-forged-telemetry",
    title: "Clinic drop · forged telemetry",
    summary:
      "Medical kit delivery; an attacker injects frames claiming the drone's battery is nearly empty",
    scenario: "clinic-medical-drop",
    attacks: ["telemetry-forgery"],
  },
  {
    id: "fire-rogue-peer",
    title: "Inverter fire · rogue drone",
    summary:
      "A transmitter without an enrolled key broadcasts heartbeats as the responder; every peer rejects them",
    scenario: "solar-farm-inverter-fire",
    attacks: ["rogue-peer"],
  },
  {
    id: "fire-peer-lie",
    title: "Inverter fire · lying drone",
    summary:
      "The responder signs heartbeats with a false position; its peers' range and direction checks outvote it, it is quarantined and the reserve takes over",
    scenario: "solar-farm-inverter-fire",
    attacks: ["peer-position-lie"],
  },
  {
    id: "fire-false-accuser",
    title: "Inverter fire · false accuser",
    summary:
      "A compromised overwatch drone objects to every peer; the others contradict it and its votes stop counting",
    scenario: "solar-farm-inverter-fire",
    attacks: ["false-accuser"],
  },
  {
    id: "fire-clean",
    title: "Inverter fire · no attack",
    summary: "Baseline run of the fire scenario",
    scenario: "solar-farm-inverter-fire",
    attacks: [],
  },
];

export function presetScenario(preset: Preset): Scenario {
  let s = loadScenarioFile(join(SIM_DIR, "scenarios", `${preset.scenario}.yaml`));
  for (const a of preset.attacks)
    s = withAttacks(s, loadAttackFile(join(SIM_DIR, "attacks", `${a}.yaml`)));
  return s;
}
