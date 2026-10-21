import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MissionEngine, loadScenarioFile } from "@edr/core";
import {
  px4ModeName,
  SitlFlight,
  type Autopilot,
  type AutopilotAction,
  type AutopilotStatus,
  type Pose,
} from "../src/index.js";

const fire = () =>
  loadScenarioFile(
    fileURLToPath(new URL("../../../sim/scenarios/solar-farm-inverter-fire.yaml", import.meta.url)),
  );

/** Flies wherever it is told, until the test makes it fail. */
class FlakyAutopilot implements Autopilot {
  readonly actions: AutopilotAction[] = [];
  current: Pose;
  state: AutopilotStatus = { link: "CONNECTED", mode: "HOLD", armed: false, heartbeatAgeS: 0.3 };
  constructor(home: Pose["pos"]) {
    this.current = { pos: home, vel: { x: 0, y: 0, z: 0 } };
  }
  pose() {
    return this.current;
  }
  status() {
    return this.state;
  }
  act(a: AutopilotAction) {
    this.actions.push(a);
    if (a.kind === "TAKEOFF") {
      this.state = { ...this.state, armed: true, mode: "TAKEOFF" };
      this.current = { ...this.current, pos: { ...this.current.pos, z: a.altM } };
    }
    if (a.kind === "GOTO") this.current = { ...this.current, pos: a.target };
  }
}

function flyUntilEnRoute() {
  const scenario = fire();
  const home = scenario.drones.find((d) => d.id === "ER-02")!.home;
  const ap = new FlakyAutopilot(home);
  const flight = new SitlFlight("ER-02", ap);
  const engine = new MissionEngine(scenario, { flight });
  const step = () => {
    engine.step();
    flight.afterStep(engine);
  };
  while (engine.state !== "EN_ROUTE" && !engine.machine.terminal) step();
  for (let i = 0; i < 5; i++) step();
  return { ap, engine, step };
}

const failures: [string, (s: AutopilotStatus) => AutopilotStatus, string][] = [
  ["the link drops", (s) => ({ ...s, link: "LOST", heartbeatAgeS: 4 }), "link lost"],
  ["PX4 disarms", (s) => ({ ...s, armed: false }), "disarmed in flight"],
  ["PX4 terminates the flight", (s) => ({ ...s, mode: "TERMINATION" }), "TERMINATION"],
  ["PX4 lands on its own", (s) => ({ ...s, mode: "LAND" }), "LAND"],
];

describe("autopilot faults during a task", () => {
  it.each(failures)("quarantines the drone when %s", (_, fail, reason) => {
    const { ap, engine, step } = flyUntilEnRoute();
    expect(engine.drones.get("ER-02")!.status).not.toBe("QUARANTINED");
    ap.state = fail(ap.state);
    for (let i = 0; i < 3; i++) step();
    const q = engine.events.find((e) => e.type === "DRONE_QUARANTINED");
    expect(q?.text).toContain(reason);
    expect(engine.drones.get("ER-02")!.status).toBe("QUARANTINED");
    expect(engine.assignedId).not.toBe("ER-02");
  });

  it("never launches a drone whose autopilot link is already lost", () => {
    const scenario = fire();
    const ap = new FlakyAutopilot(scenario.drones.find((d) => d.id === "ER-02")!.home);
    const flight = new SitlFlight("ER-02", ap);
    const engine = new MissionEngine(scenario, { flight });
    ap.state = { ...ap.state, link: "LOST", heartbeatAgeS: 4 };
    while (!engine.machine.terminal) {
      engine.step();
      flight.afterStep(engine);
    }
    expect(engine.drones.get("ER-02")!.status).toBe("QUARANTINED");
    expect(ap.actions.some((a) => a.kind === "TAKEOFF")).toBe(false);
  });

  it("ignores PX4's own return and landing after the mission closes", () => {
    const { ap, engine, step } = flyUntilEnRoute();
    while (!engine.machine.terminal) step();
    expect(engine.state).toBe("RESOLVED");
    ap.state = { ...ap.state, mode: "RTL" };
    step();
    ap.state = { ...ap.state, mode: "LAND", armed: false };
    step();
    expect(engine.events.some((e) => e.type === "DRONE_QUARANTINED")).toBe(false);
  });

  it("names PX4's failsafe modes", () => {
    expect(px4ModeName(10 << 16)).toBe("TERMINATION");
    expect(px4ModeName((4 << 16) | (6 << 24))).toBe("LAND");
  });
});
