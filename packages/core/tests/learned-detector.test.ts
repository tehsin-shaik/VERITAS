import type { AttackSpec } from "@edr/protocol";
import { describe, expect, it } from "vitest";
import {
  LEARNED_MODEL,
  LearnedMonitor,
  MissionEngine,
  Rng,
  TelemetrySynth,
  initAutoencoder,
  reconstructionError,
  trainAutoencoder,
  vec,
} from "../src/index.js";
import { loadScenario } from "./helpers.js";

const stealthDrift: AttackSpec = {
  kind: "GNSS_DRIFT",
  afterDispatchS: 5,
  rateMps: 3,
  direction: { x: 0, y: 1, z: 0 },
  durationS: 90,
  stealth: true,
};

describe("stealthy spoofer and sensor model", () => {
  const spread = (xs: number[]) => {
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
  };
  const body = { pos: vec(0, 0, 25), vel: vec(0, 0, 0) };

  it("keeps a natural signal-strength spread when stealthy", () => {
    const simple = new TelemetrySynth("ER-01", new Rng(1)).frame(1, body, 90, {
      offset: vec(0, 50, 0),
      spoofed: true,
    });
    const stealthy = new TelemetrySynth("ER-01", new Rng(1)).frame(1, body, 90, {
      offset: vec(0, 50, 0),
      spoofed: false,
    });
    expect(spread(simple.cn0DbHz)).toBeLessThan(0.8);
    expect(spread(stealthy.cn0DbHz)).toBeGreaterThan(0.8);
  });

  it("adds visual-odometry drift only when asked", () => {
    const run = (voDriftPerM: number) => {
      const synth = new TelemetrySynth("ER-01", new Rng(3), { voDriftPerM, voNoiseSdM: 0 });
      let f = synth.frame(0, body, 90);
      for (let i = 1; i <= 600; i++) f = synth.frame(i / 10, { ...body, pos: vec(i, 0, 25) }, 90);
      return Math.hypot(f.vo.x - 600, f.vo.y);
    };
    expect(run(0)).toBe(0);
    expect(run(0.02)).toBeGreaterThan(0);
  });

  it("is caught only by the sensor cross-check under the rule detector", () => {
    const sc = { ...loadScenario("solar-farm-inverter-fire"), attacks: [stealthDrift] };
    const s = new MissionEngine(sc).run().security;
    expect(s.detections).toContain("GNSS_SENSOR_DIVERGENCE");
    expect(s.detections).not.toContain("GNSS_SIGNAL_ANOMALY");
  });
});

describe("learned detector", () => {
  it("ships a trained model", () => {
    expect(LEARNED_MODEL.net.layers.length).toBe(4);
    expect(LEARNED_MODEL.threshold).toBeGreaterThan(0);
  });

  it("raises no alarm on a clean run and catches a stealthy drift", () => {
    const base = loadScenario("solar-farm-inverter-fire");
    const clean = new MissionEngine({ ...base, attacks: [] }, { detector: "learned" }).run();
    expect(clean.security.firstDetectionS).toBeNull();
    const attacked = new MissionEngine(
      { ...base, attacks: [stealthDrift] },
      { detector: "learned" },
    ).run();
    expect(attacked.security.detections).toEqual(["GNSS_LEARNED_ANOMALY"]);
    expect(attacked.outcome).toBe("RESOLVED");
  });

  it("is ignored by the rule detector and by ablation", () => {
    const sc = { ...loadScenario("solar-farm-inverter-fire"), attacks: [stealthDrift] };
    const s = new MissionEngine(sc, {
      detector: "hybrid",
      disabledChecks: ["GNSS_LEARNED_ANOMALY", "GNSS_SENSOR_DIVERGENCE"],
    }).run().security;
    expect(s.detections).not.toContain("GNSS_LEARNED_ANOMALY");
    expect(s.detections).not.toContain("GNSS_SENSOR_DIVERGENCE");
    expect(new LearnedMonitor().ready).toBe(true);
  });

  it("trains deterministically", () => {
    const data = Array.from({ length: 64 }, (_, i) => [Math.sin(i), Math.cos(i), 0.5]);
    const fit = () => {
      const net = initAutoencoder([3, 2, 3], new Rng(5));
      trainAutoencoder(net, data, { epochs: 30, batchSize: 8, learningRate: 0.01 }, new Rng(6));
      return reconstructionError(net, data[0]!);
    };
    const first = fit();
    expect(fit()).toBe(first);
    const untrained = reconstructionError(initAutoencoder([3, 2, 3], new Rng(5)), data[0]!);
    expect(first).toBeLessThan(untrained);
  });
});
