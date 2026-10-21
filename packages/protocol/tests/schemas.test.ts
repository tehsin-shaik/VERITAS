import { describe, expect, it } from "vitest";
import { CommandEnvelope, DroneSpec, Scenario, TelemetryFrame } from "../src/index.js";

const drone = {
  id: "ER-01",
  name: "Test",
  capabilities: ["THERMAL_CAMERA"],
  home: { x: 0, y: 0, z: 0 },
  batteryPct: 90,
  maxSpeedMps: 10,
  maxAccelMps2: 3,
  cruiseAltM: 20,
};

const scenario = {
  id: "s",
  title: "S",
  seed: 1,
  incident: {
    id: "INC-1",
    title: "Fire",
    category: "FIRE",
    assetName: "A",
    hazardRadiusM: 10,
    position: { x: 1, y: 2, z: 0 },
    requiredCapabilities: ["THERMAL_CAMERA"],
    standoffM: 10,
  },
  sensors: [
    {
      id: "t",
      label: "T",
      unit: "C",
      baseline: 30,
      peak: 90,
      rampStartS: 1,
      rampEndS: 5,
      alarmAt: 70,
      clearAt: 40,
    },
  ],
  drones: [drone],
  mitigation: { label: "Hold", command: "HOLD", params: {}, durationS: 1 },
};

describe("DroneSpec", () => {
  it("applies defaults", () => {
    const d = DroneSpec.parse(drone);
    expect(d.attestation).toBe("VALID");
    expect(d.tankL).toBe(0);
  });

  it("rejects malformed ids and out-of-range battery", () => {
    expect(DroneSpec.safeParse({ ...drone, id: "drone1" }).success).toBe(false);
    expect(DroneSpec.safeParse({ ...drone, batteryPct: 120 }).success).toBe(false);
  });
});

describe("Scenario", () => {
  it("accepts a minimal scenario and fills in defaults", () => {
    const s = Scenario.parse(scenario);
    expect(s.tickHz).toBeGreaterThan(0);
    expect(s.attacks).toEqual([]);
  });

  it("rejects duplicate drone ids", () => {
    expect(Scenario.safeParse({ ...scenario, drones: [drone, drone] }).success).toBe(false);
  });

  it("rejects attacks on unknown drones", () => {
    const attacks = [
      { type: "GNSS_JUMP", droneId: "ER-99", atS: 5, offset: { x: 100, y: 0, z: 0 } },
    ];
    const r = Scenario.safeParse({ ...scenario, attacks });
    expect(r.success).toBe(false);
  });
});

describe("CommandEnvelope", () => {
  const cmd = {
    id: "c1",
    droneId: "ER-01",
    type: "PUMP_SET",
    params: { level: 2 },
    issuer: { id: "op", role: "OPERATOR" },
    nonce: "0".repeat(24),
    issuedAtMs: 0,
    ttlMs: 5000,
    keyId: "k1",
    sig: "a".repeat(128),
  };

  it("accepts a well-formed envelope", () => {
    expect(CommandEnvelope.safeParse(cmd).success).toBe(true);
  });

  it("rejects bad nonce, signature encoding and unknown roles", () => {
    expect(CommandEnvelope.safeParse({ ...cmd, nonce: "xyz" }).success).toBe(false);
    expect(CommandEnvelope.safeParse({ ...cmd, sig: "A".repeat(128) }).success).toBe(false);
    expect(CommandEnvelope.safeParse({ ...cmd, issuer: { id: "op", role: "ROOT" } }).success).toBe(
      false,
    );
  });
});

describe("TelemetryFrame", () => {
  it("rejects negative sequence numbers", () => {
    const v = { x: 0, y: 0, z: 0 };
    const frame = {
      droneId: "ER-01",
      seq: -1,
      t: 0,
      gnss: v,
      imu: v,
      vo: v,
      baroAltM: 0,
      velocity: v,
      batteryPct: 50,
      cn0DbHz: [40],
      rssiDbm: -60,
    };
    expect(TelemetryFrame.safeParse(frame).success).toBe(false);
    expect(TelemetryFrame.safeParse({ ...frame, seq: 0 }).success).toBe(true);
  });
});
