import { describe, expect, it } from "vitest";
import type { DroneView, MissionSnapshot } from "@edr/protocol";
import { incidentHeat, readout, smokeAlarm, thermalLut } from "../src/lib/feed.js";

const drone = (o: Partial<DroneView> = {}) =>
  ({ id: "ER-02", pos: { x: 0, y: 0, z: 30 }, gnssIsolated: false, ...o }) as DroneView;
const snap = (o: Partial<MissionSnapshot> = {}) =>
  ({
    t: 10,
    incident: { position: { x: 30, y: 40, z: 0 } },
    sensors: [
      { id: "temp", label: "Temperature", unit: " C", value: 65, alarmAt: 75 },
      { id: "smoke", label: "Smoke index", unit: "", value: 0.6, alarmAt: 0.5 },
    ],
    ...o,
  }) as MissionSnapshot;

describe("synthetic camera feed", () => {
  it("builds a 256-step thermal ramp from cold to white-hot", () => {
    const lut = thermalLut();
    expect(lut.length).toBe(768);
    expect([...lut.slice(0, 3)]).toEqual([8, 6, 30]);
    expect([...lut.slice(765)]).toEqual([255, 255, 240]);
  });

  it("derives heat and smoke only from the incident sensors", () => {
    expect(incidentHeat(snap())).toBeCloseTo(0.5);
    expect(smokeAlarm(snap())).toBe(true);
    expect(incidentHeat(snap({ sensors: [] }))).toBe(0);
    expect(smokeAlarm(snap({ sensors: [] }))).toBe(false);
  });

  it("reads altitude, speed, heading, range and nav source from snapshots", () => {
    const r = readout(drone({ gnssIsolated: true }), snap(), { t: 9, x: 0, y: -12 }, -90);
    expect(r).toEqual({
      alt: "ALT 30 m",
      speed: "SPD 12.0 m/s",
      heading: "HDG 270°",
      range: "RNG 50 m",
      nav: "NAV VO+IMU · GNSS ISOLATED",
    });
    expect(readout(drone(), snap(), null, null).speed).toBe("SPD —");
  });
});
