import type { TelemetryFrame } from "@edr/protocol";
import { describe, expect, it } from "vitest";
import {
  GnssMonitor,
  MissionEngine,
  rankDrones,
  TRUST_THRESHOLDS,
  TrustScore,
  vec,
} from "../src/index.js";
import { attacked, loadScenario, SCENARIO_IDS } from "./helpers.js";

const cn0 = [33, 36, 38, 40, 41, 43, 44, 46, 47];

function frame(t: number, over: Partial<TelemetryFrame> = {}): TelemetryFrame {
  const p = vec(10 * t, 0, 25);
  return {
    droneId: "ER-01",
    seq: Math.round(t * 10),
    t,
    gnss: p,
    imu: p,
    vo: p,
    baroAltM: 25,
    velocity: vec(10, 0, 0),
    batteryPct: 90,
    cn0DbHz: cn0,
    rssiDbm: -60,
    ...over,
  };
}

describe("GnssMonitor", () => {
  it("passes a clean track", () => {
    const m = new GnssMonitor(12);
    for (let i = 0; i < 50; i++) expect(m.check(frame(i / 10))).toEqual([]);
  });

  it("flags a physically impossible GNSS step on the first frame", () => {
    const m = new GnssMonitor(12);
    m.check(frame(0));
    const jumped = frame(0.1, { gnss: vec(400, 300, 25) });
    expect(m.check(jumped).map((f) => f.kind)).toContain("GNSS_POSITION_JUMP");
  });

  it("needs GNSS to disagree with both VO and IMU before blaming GNSS", () => {
    const voOnly = new GnssMonitor(12);
    const both = new GnssMonitor(12);
    let voOnlyKinds: string[] = [];
    let bothKinds: string[] = [];
    for (let i = 0; i < 10; i++) {
      const t = i / 10;
      const off = vec(10 * t, 20, 25);
      voOnlyKinds = voOnly.check(frame(t, { vo: off })).map((f) => f.kind);
      bothKinds = both.check(frame(t, { gnss: off })).map((f) => f.kind);
    }
    expect(voOnlyKinds).not.toContain("GNSS_SENSOR_DIVERGENCE");
    expect(bothKinds).toContain("GNSS_SENSOR_DIVERGENCE");
  });

  it("flags unnaturally uniform satellite signal strength after one second", () => {
    const m = new GnssMonitor(12);
    const kinds = Array.from({ length: 10 }, (_, i) =>
      m.check(frame(i / 10, { cn0DbHz: cn0.map(() => 44) })).map((f) => f.kind),
    );
    expect(kinds[8]).not.toContain("GNSS_SIGNAL_ANOMALY");
    expect(kinds[9]).toContain("GNSS_SIGNAL_ANOMALY");
  });
});

describe("TrustScore", () => {
  it("charges each episode once and recovers only when contained or inactive", () => {
    const t = new TrustScore({ A: 30 });
    t.update(["A"], 0.1, () => false);
    expect(t.value).toBe(70);
    for (let i = 0; i < 50; i++) t.update(["A"], 0.1, () => false);
    expect(t.value).toBe(70);
    for (let i = 0; i < 50; i++) t.update(["A"], 0.1, () => true);
    expect(t.value).toBeCloseTo(80);
    for (let i = 0; i < 100; i++) t.update([], 0.1, () => false);
    expect(t.value).toBeCloseTo(100);
  });

  it("charges findings in one group once, at the largest weight", () => {
    const t = new TrustScore({ GNSS_A: 25, GNSS_B: 25, GNSS_C: 30, OTHER: 20 });
    t.update(["GNSS_A"], 0.1, () => false);
    t.update(["GNSS_A", "GNSS_B"], 0.1, () => false);
    expect(t.value).toBe(75);
    t.update(["GNSS_B", "GNSS_C"], 0.1, () => false);
    expect(t.value).toBe(70);
    t.update(["GNSS_C", "OTHER"], 0.1, () => false);
    expect(t.value).toBe(50);
  });

  it("starts a new episode once the whole group has cleared", () => {
    const t = new TrustScore({ GNSS_A: 25, GNSS_B: 25 });
    expect(t.update(["GNSS_A"], 0, () => false)).toEqual(["GNSS_A"]);
    expect(t.update(["GNSS_A"], 0, () => false)).toEqual([]);
    t.update([], 0, () => false);
    expect(t.update(["GNSS_B"], 0, () => false)).toEqual(["GNSS_B"]);
    expect(t.value).toBe(50);
  });
});

describe("dispatch with degraded trust", () => {
  it("excludes a drone whose trust is below the dispatch threshold", () => {
    const s = loadScenario("solar-farm-inverter-fire");
    const ranking = rankDrones(
      s.drones.map((spec) => ({
        spec,
        pos: spec.home,
        batteryPct: spec.batteryPct,
        waterL: spec.waterL,
        trust: spec.id === "ER-02" ? TRUST_THRESHOLDS.dispatch - 1 : 100,
        available: true,
      })),
      s.incident,
    );
    expect(ranking.find((r) => r.eligible)?.droneId).toBe("ER-05");
    expect(ranking.find((r) => r.droneId === "ER-02")?.reasons.join()).toMatch(/trust 79/);
  });
});

describe("GNSS spoofing in a mission", () => {
  it.each(SCENARIO_IDS)("%s: jump detected within 1 s, mission still resolves", (id) => {
    const r = new MissionEngine(attacked(id, "gnss-jump")).run();
    expect(r.outcome).toBe("RESOLVED");
    const { attackStartS, firstDetectionS } = r.security;
    expect(attackStartS).not.toBeNull();
    expect(firstDetectionS! - attackStartS!).toBeLessThanOrEqual(1);
    const states = r.events.filter((e) => e.type === "STATE").map((e) => e.data?.["to"]);
    expect(states).toEqual(expect.arrayContaining(["CYBER_ALERT", "NAV_RECOVERY", "ON_SCENE"]));
    expect(r.events.some((e) => e.type === "GNSS_ISOLATED")).toBe(true);
  });

  it.each(SCENARIO_IDS)("%s: slow drift is caught within 2 s", (id) => {
    const r = new MissionEngine(attacked(id, "gnss-drift")).run();
    expect(r.outcome).toBe("RESOLVED");
    expect(r.security.firstDetectionS! - r.security.attackStartS!).toBeLessThanOrEqual(2);
  });

  it.each(["gnss-jump", "gnss-drift"])("%s: defenses beat the undefended baseline", (atk) => {
    const s = attacked("solar-farm-inverter-fire", atk);
    const defended = new MissionEngine(s).run();
    const baseline = new MissionEngine(s, { defenses: false }).run();
    expect(baseline.security.firstDetectionS).toBeNull();
    expect(defended.security.maxNavErrorM).toBeLessThan(15);
    expect(baseline.security.maxNavErrorM).toBeGreaterThan(100);
    expect(defended.closedAtS).toBeLessThan(baseline.closedAtS);
  });

  it("blocks actuation while trust is below the threshold, then allows it", () => {
    const s = attacked("solar-farm-inverter-fire", [
      { kind: "GNSS_JUMP", afterDispatchS: 30, offset: { x: 500, y: 0, z: 0 }, durationS: 60 },
    ]);
    const engine = new MissionEngine(s, { autoApprove: false });
    while (engine.state !== "AWAITING_APPROVAL" && engine.t < 120) engine.step();
    const commander = { id: "ic-1", role: "INCIDENT_COMMANDER" } as const;
    expect(engine.assigned!.trust).toBeLessThan(TRUST_THRESHOLDS.actuation);
    expect(engine.approve(commander)).toBe(false);
    expect(engine.events.some((e) => e.type === "ACTUATION_BLOCKED")).toBe(true);
    while (engine.assigned!.trust < TRUST_THRESHOLDS.actuation && engine.t < 120) engine.step();
    expect(engine.approve(commander)).toBe(true);
    expect(engine.run().outcome).toBe("RESOLVED");
  });

  it("restarts a drift from zero when the spoofer moves on to a replacement responder", () => {
    const drift = {
      kind: "GNSS_DRIFT" as const,
      afterDispatchS: 5,
      rateMps: 2,
      direction: vec(0, 1, 0),
      durationS: 60,
      stealth: true,
    };
    const engine = new MissionEngine(attacked("solar-farm-inverter-fire", [drift]));
    while (engine.state !== "DISPATCHED") engine.step();
    const first = engine.assigned!.spec.id;
    const startT = engine.t + 5;
    while (engine.t < startT + 20) engine.step();
    engine.quarantineDrone(first, { id: "op", role: "COMMANDER" } as never);
    while (!engine.assigned || engine.assigned.spec.id === first) engine.step();
    engine.step();
    const next = engine.assigned!;
    const gap = Math.hypot(
      next.lastFrame!.gnss.y - next.body.pos.y,
      next.lastFrame!.gnss.x - next.body.pos.x,
    );
    expect(gap).toBeLessThan(5);
    while (engine.t < startT + 60 + 1 && !engine.machine.terminal) engine.step();
    const after = engine.assigned;
    if (after?.lastFrame)
      expect(Math.abs(after.lastFrame.gnss.y - after.body.pos.y)).toBeLessThan(5);
  });

  it("is reproducible under attack", () => {
    const s = attacked("highway-collision", "gnss-drift");
    expect(new MissionEngine(s).run().events).toEqual(new MissionEngine(s).run().events);
  });
});
