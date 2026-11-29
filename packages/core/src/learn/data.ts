import type { Scenario, SensorModel, TelemetryFrame } from "@edr/protocol";
import { LEARNED_WINDOW, WindowBuilder } from "../detectors/learned.js";
import { MissionEngine } from "../mission/engine.js";
import type { Rng } from "../mission/rng.js";

/** Backup-sensor noise drawn from a plausible range, so the model does not learn one exact setup. */
export function randomSensorModel(rng: Rng): SensorModel {
  return {
    imuWalkSdM: rng.range(0.005, 0.03),
    voNoiseSdM: rng.range(0.2, 0.6),
    voDriftPerM: rng.range(0, 0.02),
  };
}

/** Runs a mission with defenses on and returns every drone's frames in order. */
export function collectFrames(scenario: Scenario): Map<string, TelemetryFrame[]> {
  const frames = new Map<string, TelemetryFrame[]>();
  const engine = new MissionEngine(scenario, {
    onFrame: (f) => {
      const list = frames.get(f.droneId) ?? [];
      list.push(f);
      frames.set(f.droneId, list);
    },
  });
  engine.run();
  return frames;
}

/** Unscaled model inputs for each frame once a full window is available, every `stride` frames. */
export function windowsOf(frames: TelemetryFrame[], stride = 1): number[][] {
  const builder = new WindowBuilder();
  const out: number[][] = [];
  frames.forEach((f, i) => {
    const x = builder.push(f);
    if (x && (i - LEARNED_WINDOW + 1) % stride === 0) out.push(x);
  });
  return out;
}
