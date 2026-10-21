import { describe, expect, it } from "vitest";
import { MissionEngine } from "../src/index.js";
import { loadScenario } from "./helpers.js";

const FIRE = "solar-farm-inverter-fire";

describe("planned route", () => {
  it("lists station then return to base while a drone has a task, nothing once closed", () => {
    const e = new MissionEngine(loadScenario(FIRE));
    while (e.state !== "EN_ROUTE") e.step();
    const id = e.assignedId!;
    const route = e.plannedRoute(id);
    expect(route).toHaveLength(3);
    expect(route[0]).toEqual(e.standoffPoint(e.drones.get(id)!));
    expect(route.at(-1)).toEqual(e.drones.get(id)!.spec.home);
    const idle = [...e.drones.keys()].find((d) => d !== id)!;
    expect(e.plannedRoute(idle)).toEqual([]);
    e.run();
    expect(e.plannedRoute(id)).toEqual([]);
  });
});

describe("advisory hooks", () => {
  it("previews policy for a proposed command without signing or logging it", () => {
    const e = new MissionEngine(loadScenario(FIRE), { autoApprove: false });
    while (e.state !== "AWAITING_APPROVAL" && e.t < e.scenario.maxDurationS) e.step();
    const before = e.events.length;
    expect(e.previewPolicy("PUMP_SET", { level: 2 })).toEqual({ ok: true });
    expect(e.previewPolicy("PUMP_SET", { level: 3 })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/energized/),
    });
    expect(e.events.length).toBe(before);
  });

  it("logs advice without changing the mission outcome and stops once closed", () => {
    const plain = new MissionEngine(loadScenario(FIRE)).run();
    const e = new MissionEngine(loadScenario(FIRE));
    let logged = false;
    while (!e.machine.terminal && e.t < e.scenario.maxDurationS) {
      e.step();
      if (!logged && e.state === "AWAITING_APPROVAL") {
        logged = e.recordAdvice("advice", { source: "RULES" }) !== null;
      }
    }
    const r = e.result();
    expect(r.outcome).toBe(plain.outcome);
    expect(r.closedAtS).toBe(plain.closedAtS);
    expect(e.events.filter((x) => x.type === "AI_ADVICE")).toHaveLength(1);
    expect(e.recordAdvice("late", {})).toBeNull();
  });
});
