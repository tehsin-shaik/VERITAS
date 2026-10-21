import { readFileSync } from "node:fs";
import type { CommandEnvelope, UnsignedCommand } from "@edr/protocol";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  CommandVerifier,
  commandSigningPayload,
  evaluatePolicy,
  KeyRing,
  keyPairFromSeed,
  publicKeyHex,
  signCommand,
  signTelemetry,
  TelemetryVerifier,
  vec,
  type PolicyContext,
} from "../src/index.js";

const ic = keyPairFromSeed("11".repeat(32));
const op = keyPairFromSeed("22".repeat(32));
const intruder = keyPairFromSeed("33".repeat(32));
const drone = keyPairFromSeed("44".repeat(32));

function ring(): KeyRing {
  const r = new KeyRing();
  r.add({
    keyId: "key-ic-1",
    ownerId: "ic-1",
    role: "INCIDENT_COMMANDER",
    publicKey: ic.publicKey,
  });
  r.add({ keyId: "key-op-1", ownerId: "op-1", role: "OPERATOR", publicKey: op.publicKey });
  r.add({ keyId: "key-ER-02", ownerId: "ER-02", role: "SYSTEM", publicKey: drone.publicKey });
  return r;
}

const base: UnsignedCommand = {
  id: "cmd-1",
  droneId: "ER-02",
  type: "PUMP_SET",
  params: { level: 2 },
  issuer: { id: "ic-1", role: "INCIDENT_COMMANDER" },
  nonce: "0123456789abcdef01234567",
  issuedAtMs: 10_000,
  ttlMs: 10_000,
  keyId: "key-ic-1",
};
const signed = (over: Partial<UnsignedCommand> = {}, key = ic.privateKey) =>
  signCommand({ ...base, ...over }, key);

const failed = (v: { checks: { name: string; status: string }[] }) =>
  v.checks.find((c) => c.status === "FAIL")?.name;

const now = { nowMs: 11_000 };

describe("canonical JSON", () => {
  it("is independent of key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[1,2]},"b":1}',
    );
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
});

describe("command verifier", () => {
  it("accepts a valid command with all six checks passing", () => {
    const v = new CommandVerifier(ring()).verify(signed(), now);
    expect(v.accepted).toBe(true);
    expect(v.checks.map((c) => `${c.name}:${c.status}`)).toEqual([
      "KEY:PASS",
      "SIGNATURE:PASS",
      "FRESHNESS:PASS",
      "NONCE:PASS",
      "ROLE:PASS",
      "POLICY:PASS",
    ]);
  });

  it("rejects a replayed nonce", () => {
    const verifier = new CommandVerifier(ring());
    const cmd = signed();
    expect(verifier.verify(cmd, now).accepted).toBe(true);
    const replay = verifier.verify(cmd, { nowMs: 12_000 });
    expect(replay.accepted).toBe(false);
    expect(failed(replay)).toBe("NONCE");
  });

  it("rejects tampered parameters and skips later checks", () => {
    const tampered: CommandEnvelope = { ...signed(), params: { level: 3 } };
    const v = new CommandVerifier(ring()).verify(tampered, now);
    expect(failed(v)).toBe("SIGNATURE");
    expect(v.checks.slice(2).every((c) => c.status === "SKIPPED")).toBe(true);
  });

  it("rejects expired and future-dated commands", () => {
    expect(failed(new CommandVerifier(ring()).verify(signed(), { nowMs: 20_001 }))).toBe(
      "FRESHNESS",
    );
    expect(failed(new CommandVerifier(ring()).verify(signed(), { nowMs: 5_000 }))).toBe(
      "FRESHNESS",
    );
    expect(failed(new CommandVerifier(ring()).verify(signed({ ttlMs: 60_000 }), now))).toBe(
      "FRESHNESS",
    );
  });

  it("rejects unknown, revoked and mis-bound keys", () => {
    const r = ring();
    expect(
      failed(new CommandVerifier(r).verify(signed({ keyId: "key-x" }, intruder.privateKey), now)),
    ).toBe("KEY");
    // operator key claiming commander role
    const escalated = signed(
      { keyId: "key-op-1", issuer: { id: "op-1", role: "INCIDENT_COMMANDER" } },
      op.privateKey,
    );
    expect(failed(new CommandVerifier(r).verify(escalated, now))).toBe("KEY");
    // valid key id, attacker's private key
    expect(failed(new CommandVerifier(r).verify(signed({}, intruder.privateKey), now))).toBe(
      "SIGNATURE",
    );
    r.revoke("key-ic-1");
    expect(failed(new CommandVerifier(r).verify(signed(), now))).toBe("KEY");
  });

  it("rejects an operator issuing an actuation command", () => {
    const cmd = signed(
      { keyId: "key-op-1", issuer: { id: "op-1", role: "OPERATOR" } },
      op.privateKey,
    );
    expect(failed(new CommandVerifier(ring()).verify(cmd, now))).toBe("ROLE");
  });

  it("rejects malformed envelopes", () => {
    const v = new CommandVerifier(ring()).verify({ ...signed(), sig: "zz" }, now);
    expect(v.accepted).toBe(false);
    expect(failed(v)).toBe("KEY");
  });

  it("never accepts a command with any field changed after signing", () => {
    const cmd = signed();
    const mutations = fc.oneof(
      fc.record({ droneId: fc.constantFrom("ER-01", "ER-03", "XX-99") }),
      fc.record({ type: fc.constantFrom("PAYLOAD_RELEASE", "RTB", "HOLD", "STROBE") }),
      fc.record({ params: fc.dictionary(fc.string({ minLength: 1 }), fc.integer()) }),
      fc.record({ nonce: fc.stringMatching(/^[0-9a-f]{24}$/) }),
      fc.record({ issuedAtMs: fc.integer({ min: 0, max: 20_000 }) }),
      fc.record({ ttlMs: fc.integer({ min: 1, max: 30_000 }) }),
      fc.record({ id: fc.string({ minLength: 1 }) }),
      fc.record({ sig: fc.stringMatching(/^[0-9a-f]{128}$/) }),
    );
    fc.assert(
      fc.property(mutations, (m) => {
        const mutated = { ...cmd, ...m };
        fc.pre(canonicalJson(mutated) !== canonicalJson(cmd));
        return !new CommandVerifier(ring()).verify(mutated, now).accepted;
      }),
      { numRuns: 300 },
    );
  });
});

describe("safety policy", () => {
  const ctx: PolicyContext = {
    missionState: "AWAITING_APPROVAL",
    capabilities: ["WATER_MIST", "THERMAL_CAMERA"],
    trust: 95,
    waterL: 10,
    altitudeM: 25,
    distanceToIncidentM: 29,
    incidentEnergized: true,
  };
  const pump = (level: number) => signed({ params: { level } });

  it("allows level 2 mist on energized equipment", () => {
    expect(evaluatePolicy(pump(2), ctx)).toEqual({ ok: true });
  });

  it.each<[string, CommandEnvelope, Partial<PolicyContext>, RegExp]>([
    ["jet on energized equipment", pump(3), {}, /energized/],
    ["outside approval or mitigation", pump(2), { missionState: "EN_ROUTE" }, /mission state/],
    ["low trust", pump(2), { trust: 50 }, /trust 50/],
    ["empty tank", pump(2), { waterL: 0 }, /tank empty/],
    ["too close", pump(2), { distanceToIncidentM: 3 }, /minimum spray distance/],
    ["missing payload", signed({ type: "PAYLOAD_RELEASE", params: {} }), {}, /no release payload/],
  ])("rejects %s", (_name, cmd, over, reason) => {
    const r = evaluatePolicy(cmd, { ...ctx, ...over });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(reason);
  });

  it("is enforced as the last verifier check", () => {
    const v = new CommandVerifier(ring()).verify(pump(3), {
      ...now,
      policy: (c) => evaluatePolicy(c, ctx),
    });
    expect(failed(v)).toBe("POLICY");
  });
});

describe("telemetry authentication", () => {
  const p = vec(0, 0, 0);
  const frame = {
    droneId: "ER-02",
    seq: 5,
    t: 1,
    gnss: p,
    imu: p,
    vo: p,
    baroAltM: 0,
    velocity: p,
    batteryPct: 80,
    cn0DbHz: [40],
    rssiDbm: -60,
  };

  it("accepts genuine frames and rejects forged, mis-owned and stale ones", () => {
    const v = new TelemetryVerifier(ring());
    expect(v.verify(signTelemetry(frame, "key-ER-02", drone.privateKey)).ok).toBe(true);
    expect(
      v.verify(
        signTelemetry({ ...frame, seq: 6, batteryPct: 3 }, "key-ER-02", intruder.privateKey),
      ),
    ).toMatchObject({ ok: false, reason: "bad signature" });
    expect(
      v.verify(signTelemetry({ ...frame, seq: 7, droneId: "ER-01" }, "key-ER-02", drone.privateKey))
        .ok,
    ).toBe(false);
    expect(v.verify(signTelemetry(frame, "key-ER-02", drone.privateKey))).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/stale sequence/),
    });
  });
});

describe("published test vector", () => {
  const vector = JSON.parse(
    readFileSync(
      new URL("../../protocol/test-vectors/command-ed25519.json", import.meta.url),
      "utf8",
    ),
  );

  it("reproduces the payload, public key and signature", () => {
    const kp = keyPairFromSeed(vector.privateKeySeedHex);
    expect(publicKeyHex(kp.publicKey)).toBe(vector.publicKeyHex);
    expect(commandSigningPayload(vector.envelope)).toBe(vector.canonicalPayload);
    const { sig, ...unsigned } = vector.envelope;
    expect(signCommand(unsigned, kp.privateKey).sig).toBe(sig);
  });
});
