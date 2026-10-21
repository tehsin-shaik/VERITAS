import { readFileSync } from "node:fs";
import { MissionEngine, type MissionResult } from "@edr/core";
import type { Scenario } from "@edr/protocol";
import { ReplayAutopilot, SitlFlight, type SitlSample } from "./sitl.js";

/** A recorded SITL run: the scenario and drone it flew, and every tick the autopilot reported. */
export interface SitlRecording {
  format: "edr-sitl-run/1";
  /** Always "PX4 SITL": recordings come from simulation, never from a real vehicle. */
  source: "PX4 SITL";
  px4Version: string;
  scenarioId: string;
  seed: number;
  droneId: string;
  samples: SitlSample[];
}

export function loadRecording(path: string): SitlRecording {
  const rec = JSON.parse(readFileSync(path, "utf8")) as SitlRecording;
  if (rec.format !== "edr-sitl-run/1") throw new Error(`${path}: not a SITL recording`);
  return rec;
}

/** Re-runs the mission against the recorded autopilot telemetry. Deterministic. */
export function replay(
  scenario: Scenario,
  rec: SitlRecording,
): { engine: MissionEngine; result: MissionResult } {
  if (scenario.id !== rec.scenarioId || scenario.seed !== rec.seed)
    throw new Error(`recording is for ${rec.scenarioId} seed ${rec.seed}`);
  const autopilot = new ReplayAutopilot(rec.samples);
  const flight = new SitlFlight(rec.droneId, autopilot);
  const engine = new MissionEngine(scenario, { flight });
  for (let i = 0; i < rec.samples.length && !engine.machine.terminal; i++) {
    engine.step();
    flight.afterStep(engine);
    autopilot.advance();
  }
  if (!engine.machine.terminal) engine.abort("recording ended before the mission closed");
  return { engine, result: engine.result() };
}
