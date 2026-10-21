import { describe, expect, it } from "vitest";
import type { MissionEvent } from "@edr/protocol";
import { isSwarmEvent, swarmVotes } from "../src/lib/swarm.js";

let seq = 0;
const ev = (type: string, data: MissionEvent["data"], text = "", t = 20) =>
  ({ seq: seq++, t, kind: "SECURITY", severity: "WARN", type, text, data }) as MissionEvent;

describe("swarm view", () => {
  it("rebuilds objections, votes and rejected heartbeats from events", () => {
    const events = [
      ev("PEER_OBJECTION", { observerId: "ER-03", droneId: "ER-02" }),
      ev("PEER_OBJECTION", { observerId: "ER-01", droneId: "ER-02" }),
      ev("PEER_OBJECTION", { observerId: "ER-01", droneId: "ER-02" }),
      ev("SWARM_QUORUM", { droneId: "ER-02", accusers: ["ER-01", "ER-03"], vouchers: [] }),
      ev("ACCUSATION_REJECTED", {
        droneId: "ER-04",
        suspectId: "ER-03",
        vouchers: ["ER-01", "ER-02"],
        quarantined: true,
      }),
      ev("HEARTBEAT_REJECTED", { droneId: "ER-09" }, "ER-01 rejected a heartbeat claiming ER-09"),
      ev("HEARTBEAT_REJECTED", { droneId: "ER-09" }, "ER-02 rejected a heartbeat claiming ER-09"),
    ];
    const v = swarmVotes(events);
    expect(v.objections).toEqual([{ suspectId: "ER-02", observers: ["ER-01", "ER-03"] }]);
    expect(v.decisions.map((d) => [d.suspectId, d.against, d.for, d.verdict])).toEqual([
      ["ER-02", ["ER-01", "ER-03"], [], "Quarantined"],
      ["ER-03", ["ER-04"], ["ER-01", "ER-02"], "ER-04 discredited and quarantined"],
    ]);
    expect(v.rejected).toEqual([
      { droneId: "ER-09", text: "ER-01 rejected a heartbeat claiming ER-09" },
    ]);
  });

  it("keeps reassignment steps and ignores unrelated events", () => {
    expect(isSwarmEvent(ev("STATE", { from: "QUARANTINED", to: "REASSIGNING" }))).toBe(true);
    expect(isSwarmEvent(ev("STATE", { from: "EN_ROUTE", to: "ON_SCENE" }))).toBe(false);
    expect(isSwarmEvent(ev("GNSS_JUMP", {}))).toBe(false);
  });
});
