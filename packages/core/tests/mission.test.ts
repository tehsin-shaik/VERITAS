import { describe, expect, it } from "vitest";
import {
  flyToward,
  IllegalTransitionError,
  len,
  MissionEngine,
  MissionMachine,
  parseScenario,
  rankDrones,
  Rng,
  ScenarioError,
  vec,
} from "../src/index.js";
import { loadScenario, SCENARIO_IDS } from "./helpers.js";

describe("rng", () => {
  it("is reproducible from a seed and forks independent streams", () => {
    const a = new Rng(7);
    const b = new Rng(7);
    expect([a.next(), a.next(), a.hex(4)]).toEqual([b.next(), b.next(), b.hex(4)]);
    expect(new Rng(7).fork("x").next()).not.toEqual(new Rng(7).fork("y").next());
  });
});

describe("state machine", () => {
  it("rejects transitions that are not in the table", () => {
    const m = new MissionMachine();
    m.go("DETECTED", 0, "test");
    expect(() => m.go("MITIGATING", 1, "skip ahead")).toThrow(IllegalTransitionError);
    m.go("ABORTED", 1, "stop");
    expect(m.terminal).toBe(true);
  });
});

describe("kinematics", () => {
  it("reaches the target without exceeding speed or acceleration limits", () => {
    const limits = { maxSpeedMps: 12, maxAccelMps2: 3 };
    const dt = 0.1;
    let body = { pos: vec(0, 0, 0), vel: vec(0, 0, 0) };
    const target = vec(200, 50, 25);
    for (let i = 0; i < 600; i++) {
      const next = flyToward(body, target, limits, dt);
      expect(len(next.vel)).toBeLessThanOrEqual(limits.maxSpeedMps + 1e-9);
      const dv = vec(next.vel.x - body.vel.x, next.vel.y - body.vel.y, next.vel.z - body.vel.z);
      expect(len(dv)).toBeLessThanOrEqual(limits.maxAccelMps2 * dt + 1e-9);
      body = next;
    }
    expect(len(vec(body.pos.x - 200, body.pos.y - 50, body.pos.z - 25))).toBeLessThan(0.5);
  });
});

describe("scenario loader", () => {
  it("loads every bundled scenario", () => {
    for (const id of SCENARIO_IDS) expect(loadScenario(id).id).toBe(id);
  });

  it("reports invalid fields with their path", () => {
    const bad = { ...loadScenario("highway-collision"), drones: [] };
    expect(() => parseScenario(bad)).toThrow(ScenarioError);
    expect(() => parseScenario(bad)).toThrow(/drones/);
  });
});

describe("dispatch", () => {
  it("excludes drones that fail a hard gate and says why", () => {
    const s = loadScenario("solar-farm-inverter-fire");
    const ranking = rankDrones(
      s.drones.map((spec) => ({
        spec,
        pos: spec.home,
        batteryPct: spec.batteryPct,
        waterL: spec.waterL,
        trust: 100,
        available: true,
      })),
      s.incident,
    );
    expect(ranking[0]?.droneId).toBe("ER-02");
    const byId = Object.fromEntries(ranking.map((r) => [r.droneId, r]));
    expect(byId["ER-01"]?.reasons.join()).toMatch(/missing WATER_MIST/);
    expect(byId["ER-03"]?.reasons.join()).toMatch(/tank 33% below 50%/);
    expect(byId["ER-04"]?.reasons.join()).toMatch(/attestation stale/);
    expect(byId["ER-04"]?.reasons.join()).toMatch(/battery 33% below 45%/);
  });
});

describe("mission engine", () => {
  it.each(SCENARIO_IDS)("%s runs from detection to resolution", (id) => {
    const result = new MissionEngine(loadScenario(id)).run();
    expect(result.outcome).toBe("RESOLVED");
    const states = result.events.filter((e) => e.type === "STATE").map((e) => e.data?.["to"]);
    expect(states).toEqual([
      "DETECTED",
      "ANALYZING",
      "DISPATCH_READY",
      "DISPATCHED",
      "EN_ROUTE",
      "ON_SCENE",
      "ASSESSING",
      "AWAITING_APPROVAL",
      "MITIGATING",
      "RESOLVED",
    ]);
  });

  it("waits for a human when auto-approve is off", () => {
    const engine = new MissionEngine(loadScenario("clinic-medical-drop"), { autoApprove: false });
    while (engine.state !== "AWAITING_APPROVAL" && engine.t < 120) engine.step();
    for (let i = 0; i < 100; i++) engine.step();
    expect(engine.state).toBe("AWAITING_APPROVAL");
    expect(engine.approve({ id: "ic-1", role: "INCIDENT_COMMANDER" })).toBe(true);
    expect(engine.state).toBe("MITIGATING");
  });

  it("uses water during fire suppression", () => {
    const result = new MissionEngine(loadScenario("solar-farm-inverter-fire")).run();
    expect(result.assignedDroneId).toBe("ER-02");
    expect(result.waterUsedL).toBeGreaterThan(0);
  });

  it("produces an identical timeline for the same seed", () => {
    const a = new MissionEngine(loadScenario("solar-farm-inverter-fire")).run();
    const b = new MissionEngine(loadScenario("solar-farm-inverter-fire")).run();
    expect(a.events).toEqual(b.events);
  });
});
