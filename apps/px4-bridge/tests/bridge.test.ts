import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MissionEngine } from "@edr/core";
import { loadScenarioFile } from "@edr/core";
import {
  isArmed,
  nedToSite,
  px4ModeName,
  siteToGeo,
  SitlFlight,
  type Autopilot,
  type AutopilotAction,
  type Pose,
} from "../src/index.js";

const fire = () =>
  loadScenarioFile(
    fileURLToPath(new URL("../../../sim/scenarios/solar-farm-inverter-fire.yaml", import.meta.url)),
  );

describe("PX4 decoding", () => {
  it("names PX4 modes from custom_mode", () => {
    expect(px4ModeName((4 << 16) | (2 << 24))).toBe("TAKEOFF");
    expect(px4ModeName((4 << 16) | (3 << 24))).toBe("HOLD");
    expect(px4ModeName((4 << 16) | (5 << 24))).toBe("RTL");
    expect(px4ModeName(6 << 16)).toBe("OFFBOARD");
    expect(isArmed(128 | 29)).toBe(true);
    expect(isArmed(29)).toBe(false);
  });

  it("maps between PX4 local NED and the site's east-north-up frame", () => {
    const home = { x: 10, y: 0, z: 0 };
    expect(nedToSite(home, 180, 250, -25)).toEqual({ x: 260, y: 180, z: 25 });
    const o = { latDeg: 47.397742, lonDeg: 8.545594, amslM: 488 };
    const g = siteToGeo(o, home, { x: 10, y: 111.32, z: 30 });
    expect(g.latDeg - o.latDeg).toBeCloseTo(0.001, 5);
    expect(g.lonDeg).toBeCloseTo(o.lonDeg, 9);
    expect(g.amslM).toBe(518);
  });
});

/** A pretend autopilot that teleports wherever it is told to go, after a climb. */
class FakeAutopilot implements Autopilot {
  readonly actions: AutopilotAction[] = [];
  current: Pose;
  constructor(home: Pose["pos"]) {
    this.current = { pos: home, vel: { x: 0, y: 0, z: 0 } };
  }
  pose() {
    return this.current;
  }
  status() {
    return { link: "CONNECTED" as const, mode: "HOLD", armed: true, heartbeatAgeS: 0.2 };
  }
  act(a: AutopilotAction) {
    this.actions.push(a);
    if (a.kind === "TAKEOFF")
      this.current = { ...this.current, pos: { ...this.current.pos, z: a.altM } };
    if (a.kind === "GOTO") this.current = { ...this.current, pos: a.target };
  }
}

describe("SITL flight", () => {
  it("turns only the core's flight target into autopilot actions, then returns home", () => {
    const s = fire();
    const id = "ER-02";
    const ap = new FakeAutopilot(s.drones.find((d) => d.id === id)!.home);
    const flight = new SitlFlight(id, ap);
    const engine = new MissionEngine(s, { flight });
    while (!engine.machine.terminal && engine.t < s.maxDurationS) {
      engine.step();
      flight.afterStep(engine);
    }
    expect(engine.assignedId).toBe(id);
    expect(engine.machine.state).toBe("RESOLVED");
    const kinds = ap.actions.map((a) => a.kind);
    expect(kinds[0]).toBe("TAKEOFF");
    expect(kinds).toContain("GOTO");
    expect(kinds.at(-1)).toBe("RETURN");
    const goto = ap.actions.find((a) => a.kind === "GOTO");
    expect(goto).toMatchObject({ target: engine.standoffPoint(engine.drones.get(id)!) });
    // Nothing is sent before the core dispatches the drone.
    const firstAction = flight.samples.find((x) => x.action)!;
    expect(engine.events.find((e) => e.text.includes("DISPATCHED"))!.t).toBeLessThanOrEqual(
      (firstAction.tick + 1) / s.tickHz,
    );
  });

  it("holds a quarantined drone in place instead of flying on", () => {
    const s = fire();
    const ap = new FakeAutopilot(s.drones[1]!.home);
    const flight = new SitlFlight("ER-02", ap);
    const engine = new MissionEngine(s, { flight });
    while (engine.state !== "EN_ROUTE") {
      engine.step();
      flight.afterStep(engine);
    }
    for (let i = 0; i < 20; i++) {
      engine.step();
      flight.afterStep(engine);
    }
    engine.quarantineDrone("ER-02", { id: "ic-1", role: "INCIDENT_COMMANDER" });
    engine.step();
    flight.afterStep(engine);
    expect(ap.actions.at(-1)).toEqual({ kind: "HOLD" });
  });
});
