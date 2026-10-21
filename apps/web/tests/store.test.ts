import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { MissionEvent, MissionSnapshot } from "@edr/protocol";
import { initialStore, reduce } from "../src/state/store.js";
import { verifyChain, type AuditRecordView } from "../src/lib/verify.js";

const ev = (seq: number, text = `event ${seq}`) =>
  ({ seq, t: seq / 10, kind: "MISSION", severity: "INFO", type: "STATE", text }) as MissionEvent;

const snap = (runId: string, t: number, x: number, temp: number) =>
  ({
    runId,
    t,
    drones: [{ id: "ER-01", airborne: true, pos: { x, y: 0, z: 30 } }],
    sensors: [{ id: "temp", value: temp }],
  }) as unknown as MissionSnapshot;

describe("mission store", () => {
  it("appends events in order and ignores duplicates or stale ones", () => {
    let s = reduce(initialStore, { type: "event", event: ev(0) });
    s = reduce(s, { type: "event", event: ev(1) });
    s = reduce(s, { type: "event", event: ev(1) });
    s = reduce(s, { type: "event", event: ev(0) });
    expect(s.events.map((e) => e.seq)).toEqual([0, 1]);
  });

  it("builds trails and sensor trends from frames, and resets them on a new run", () => {
    let s = reduce(initialStore, { type: "hello", snapshot: snap("r1", 0, 0, 40), events: [] });
    s = reduce(s, { type: "frame", snapshot: snap("r1", 0.1, 1, 41) });
    s = reduce(s, { type: "frame", snapshot: snap("r1", 1, 10, 60) });
    expect(s.trails["ER-01"]).toHaveLength(2);
    expect(s.sensorHistory["temp"]).toEqual([
      [0.1, 41],
      [1, 60],
    ]);
    s = reduce(s, { type: "hello", snapshot: snap("r2", 0, 0, 40), events: [] });
    expect(s.trails).toEqual({});
    expect(s.sensorHistory).toEqual({});
  });
});

describe("browser audit verification", () => {
  const canonical = (v: unknown): string =>
    v === null || typeof v !== "object"
      ? JSON.stringify(v)
      : `{${Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
          .join(",")}}`;
  const chain = (events: MissionEvent[]): AuditRecordView[] => {
    let prev = "0".repeat(64);
    return events.map((event, seq) => {
      const hash = createHash("sha256")
        .update(`${prev}\n${canonical(event)}`)
        .digest("hex");
      const r = { seq, prevHash: prev, hash, event };
      prev = hash;
      return r;
    });
  };

  it("accepts an intact chain and pinpoints an edited record", async () => {
    const records = chain([ev(0), ev(1), ev(2)]);
    expect(await verifyChain(records)).toEqual({ ok: true, brokenAt: null });
    records[1] = { ...records[1]!, event: ev(1, "rewritten") };
    expect(await verifyChain(records)).toEqual({ ok: false, brokenAt: 1 });
  });
});
