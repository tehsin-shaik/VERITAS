import { describe, expect, it } from "vitest";
import {
  HeartbeatVerifier,
  KeyRing,
  DISCREDIT_AFTER,
  QuorumLedger,
  claimError,
  keyPairFromSeed,
  signHeartbeat,
} from "../src/index.js";

const keys = keyPairFromSeed("11".repeat(32));
const other = keyPairFromSeed("22".repeat(32));
const ring = new KeyRing();
ring.add({ keyId: "key-ER-01", ownerId: "ER-01", role: "SYSTEM", publicKey: keys.publicKey });
ring.add({ keyId: "key-ER-02", ownerId: "ER-02", role: "SYSTEM", publicKey: other.publicKey });
const hb = (seq: number, t = seq) => ({ droneId: "ER-01", seq, t, pos: { x: 1, y: 2, z: 30 } });

describe("signed heartbeats", () => {
  it("accepts a fresh heartbeat signed by the sender's enrolled key", () => {
    const v = new HeartbeatVerifier(ring, 3);
    expect(v.verify(signHeartbeat(hb(1), "key-ER-01", keys.privateKey), 1.5).ok).toBe(true);
  });

  it("rejects tampering, borrowed keys, unknown keys, stale and replayed heartbeats", () => {
    const v = new HeartbeatVerifier(ring, 3);
    const good = signHeartbeat(hb(5), "key-ER-01", keys.privateKey);
    const reason = (x: unknown, now = 5) => {
      const r = v.verify(x, now);
      return r.ok ? "ok" : r.reason;
    };
    expect(reason({ ...good, hb: { ...good.hb, pos: { x: 900, y: 2, z: 30 } } })).toBe(
      "bad signature",
    );
    expect(reason(signHeartbeat(hb(5), "key-ER-02", other.privateKey))).toMatch(/does not belong/);
    expect(reason(signHeartbeat(hb(5), "key-ROGUE", other.privateKey))).toMatch(/unknown/);
    expect(reason(good, 9)).toMatch(/stale/);
    expect(reason(good)).toBe("ok");
    expect(reason(good)).toMatch(/replayed/);
  });
});

describe("peer quorum", () => {
  const all = new Set(["ER-01", "ER-02", "ER-03", "ER-04"]);

  it("quarantines only when k trusted peers object and outnumber the vouchers", () => {
    const q = new QuorumLedger({ k: 2, windowS: 10 });
    q.observe("ER-01", "ER-04", false, 1);
    expect(q.settle(1, all)).toEqual([]);
    q.observe("ER-02", "ER-04", false, 2);
    q.observe("ER-03", "ER-04", true, 2);
    expect(q.settle(2, all)).toEqual([
      { kind: "QUARANTINE", suspectId: "ER-04", accusers: ["ER-01", "ER-02"], vouchers: ["ER-03"] },
    ]);
    q.observe("ER-03", "ER-04", false, 3);
    expect(q.settle(3, all)).toEqual([]);
  });

  it("does not act on a lone accusation contradicted by k vouchers", () => {
    const q = new QuorumLedger({ k: 2, windowS: 10 });
    q.observe("ER-04", "ER-02", false, 1);
    q.observe("ER-01", "ER-02", true, 1);
    q.observe("ER-03", "ER-02", true, 1);
    const rejected = {
      kind: "ACCUSATION_REJECTED",
      accuserId: "ER-04",
      suspectId: "ER-02",
      vouchers: ["ER-01", "ER-03"],
      discredited: false,
    };
    expect(q.settle(1, all)).toEqual([rejected]);
    expect(q.isDiscredited("ER-04")).toBe(false);
    expect(q.settle(2, all)).toEqual([]);
  });

  it("discredits a drone outvoted against DISCREDIT_AFTER different peers and ignores its votes", () => {
    const q = new QuorumLedger({ k: 2, windowS: 10 });
    q.observe("ER-04", "ER-02", false, 1);
    q.observe("ER-01", "ER-02", true, 1);
    q.observe("ER-03", "ER-02", true, 1);
    q.settle(1, all);
    q.observe("ER-04", "ER-03", false, 3);
    q.observe("ER-01", "ER-03", true, 3);
    q.observe("ER-02", "ER-03", true, 3);
    expect(q.settle(3, all)).toEqual([
      {
        kind: "ACCUSATION_REJECTED",
        accuserId: "ER-04",
        suspectId: "ER-03",
        vouchers: ["ER-01", "ER-02"],
        discredited: true,
      },
    ]);
    expect(DISCREDIT_AFTER).toBe(2);
    expect(q.isDiscredited("ER-04")).toBe(true);
    q.observe("ER-04", "ER-01", false, 4);
    q.observe("ER-02", "ER-01", false, 4);
    expect(q.settle(4, all)).toEqual([]);
  });

  it("ignores expired observations and votes from untrusted drones", () => {
    const q = new QuorumLedger({ k: 2, windowS: 5 });
    q.observe("ER-01", "ER-04", false, 1);
    q.observe("ER-02", "ER-04", false, 10);
    expect(q.settle(10, all)).toEqual([]);
    q.observe("ER-01", "ER-03", false, 11);
    q.observe("ER-02", "ER-03", false, 11);
    expect(q.settle(11, new Set(["ER-02", "ER-03"]))).toEqual([]);
  });

  it("measures how far a claimed position is from the measured range and bearing", () => {
    const o = { x: 0, y: 0, z: 0 };
    const at = (x: number, y: number) => ({
      rangeM: Math.hypot(x, y),
      azimuthRad: Math.atan2(y, x),
      elevationRad: 0,
    });
    expect(claimError(o, { x: 30, y: 40, z: 0 }, at(30, 40))).toBeCloseTo(0);
    expect(claimError(o, { x: 300, y: 400, z: 0 }, at(30, 40))).toBeCloseTo(450);
    // Same range, wrong direction: invisible to a range-only check.
    expect(claimError(o, { x: 50, y: 0, z: 0 }, at(0, 50))).toBeCloseTo(
      100 * Math.sin(Math.PI / 4),
    );
    // Same range and bearing, 18 m higher: only the elevation angle shows it.
    expect(
      claimError(o, { x: Math.sqrt(100 ** 2 - 18 ** 2), y: 0, z: 18 }, at(100, 0)),
    ).toBeGreaterThan(15);
  });
});
