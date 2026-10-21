import { describe, expect, it } from "vitest";
import type { Vec3 } from "@edr/protocol";
import { MissionEngine, type FlightLink } from "../src/index.js";
import { loadScenario } from "./helpers.js";

/** Stands in for an autopilot: reports a fixed pose for one drone. */
class FixedPose implements FlightLink {
  constructor(
    readonly droneId: string,
    public pos: Vec3,
  ) {}
  pose(id: string) {
    return id === this.droneId ? { pos: this.pos, vel: { x: 0, y: 0, z: 0 } } : null;
  }
}

describe("external flight link", () => {
  it("takes the drone's position from the autopilot and leaves the others alone", () => {
    const link = new FixedPose("ER-02", { x: 40, y: 50, z: 25 });
    const e = new MissionEngine(loadScenario("solar-farm-inverter-fire"), { flight: link });
    for (let i = 0; i < 20; i++) e.step();
    const d = e.drones.get("ER-02")!;
    expect(d.body.pos).toEqual(link.pos);
    // The core still fuses the (synthesised) GNSS fix into its own estimate, so it lands close.
    expect(Math.hypot(d.nav.x - 40, d.nav.y - 50, d.nav.z - 25)).toBeLessThan(2);
    expect(d.airborne).toBe(true);
    expect(e.drones.get("ER-01")!.body.pos).toEqual(e.drones.get("ER-01")!.spec.home);
  });

  it("exposes the core's flight target only while the drone has a task", () => {
    const e = new MissionEngine(loadScenario("solar-farm-inverter-fire"));
    expect(e.targetFor("ER-02")).toBeNull();
    while (e.state !== "EN_ROUTE" && !e.machine.terminal) e.step();
    const id = e.assignedId!;
    expect(e.targetFor(id)).toEqual(e.standoffPoint(e.drones.get(id)!));
    expect(e.targetFor("NOPE")).toBeNull();
  });

  it("feeds autopilot telemetry through the same checks: a teleport is flagged", () => {
    const link = new FixedPose("ER-02", { x: 0, y: 0, z: 0 });
    const e = new MissionEngine(loadScenario("solar-farm-inverter-fire"), { flight: link });
    while (e.state !== "EN_ROUTE" && !e.machine.terminal) e.step();
    link.pos = { x: 10, y: 0, z: 25 };
    for (let i = 0; i < 5; i++) e.step();
    link.pos = { x: 900, y: 0, z: 25 };
    for (let i = 0; i < 5; i++) e.step();
    expect(e.events.some((x) => x.kind === "SECURITY")).toBe(true);
  });
});

describe("external flight link faults", () => {
  it("quarantines the drone the autopilot stops flying, and the task moves on", () => {
    const link = new FixedPose("ER-02", { x: 0, y: 0, z: 0 }) as FixedPose & {
      fault(id: string): string | null;
      broken: boolean;
    };
    link.broken = false;
    link.fault = (id) => (id === "ER-02" && link.broken ? "PX4 disarmed in flight" : null);
    const e = new MissionEngine(loadScenario("solar-farm-inverter-fire"), { flight: link });
    while (e.state !== "EN_ROUTE" && !e.machine.terminal) e.step();
    expect(e.assignedId).toBe("ER-02");
    link.broken = true;
    e.step();
    expect(e.drones.get("ER-02")!.status).toBe("QUARANTINED");
    expect(e.events.find((x) => x.type === "DRONE_QUARANTINED")?.text).toContain(
      "autopilot fault: PX4 disarmed in flight",
    );
    expect(e.assignedId).not.toBe("ER-02");
  });
});
