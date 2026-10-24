import { describe, expect, it } from "vitest";
import { SwarmConfig, type Scenario, type Vec3 } from "@edr/protocol";
import { MissionEngine, rankDrones, type DroneState } from "../src/index.js";
import { attacked, loadScenario } from "./helpers.js";

const withSwarm = (s: Scenario): Scenario => ({ ...s, swarm: SwarmConfig.parse({}) });
const fire = () => withSwarm(loadScenario("solar-farm-inverter-fire"));
/** Without the reserve, the only other mist drone (ER-03) is below the tank gate. */
const withoutReserve = (s: Scenario): Scenario => ({
  ...s,
  drones: s.drones.filter((d) => d.id !== "ER-05"),
});
const types = (e: MissionEngine) => e.events.map((x) => x.type);

class LyingPosition extends MissionEngine {
  liar = "ER-02";
  fromS = 20;
  protected override heartbeatClaim(d: DroneState): Vec3 {
    const p = super.heartbeatClaim(d);
    return d.spec.id === this.liar && this.t >= this.fromS ? { ...p, x: p.x + 300 } : p;
  }
}

class FalseAccuser extends MissionEngine {
  accuser = "ER-01";
  fromS = 0;
  protected override peerReport(o: DroneState, s: DroneState, errorM: number): number {
    return o.spec.id === this.accuser && this.t >= this.fromS ? 99 : super.peerReport(o, s, errorM);
  }
}

/** An 18 m height lie, which range and horizontal bearing alone would miss. */
class HeightLie extends MissionEngine {
  protected override heartbeatClaim(d: DroneState): Vec3 {
    const p = super.heartbeatClaim(d);
    return d.spec.id === "ER-02" && this.t >= 20 ? { ...p, z: p.z + 18 } : p;
  }
}

/** An 18 m lie: inside the range tolerance for some peers, so range alone would miss it. */
class SmallLie extends MissionEngine {
  protected override heartbeatClaim(d: DroneState): Vec3 {
    const p = super.heartbeatClaim(d);
    return d.spec.id === "ER-02" && this.t >= 20 ? { ...p, x: p.x + 18 } : p;
  }
}

describe("swarm trust in the mission engine", () => {
  it("votes out a small lie using bearing, without discrediting the peers that saw it", () => {
    const r = new SmallLie(fire()).run();
    expect(r.events.filter((e) => e.type === "ACCUSATION_REJECTED")).toEqual([]);
    expect(r.events.find((e) => e.type === "SWARM_QUORUM")?.data?.droneId).toBe("ER-02");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("rejects swarm checks on a fleet too small for a k-of-n vote", () => {
    expect(() => attacked("highway-collision", "false-accuser")).toThrow(/at least 3 drones/);
  });

  it("keeps a discredited drone off new tasks", () => {
    const s = loadScenario("solar-farm-inverter-fire");
    const ranking = rankDrones(
      s.drones.map((spec) => ({
        spec,
        pos: spec.home,
        batteryPct: spec.batteryPct,
        waterL: spec.tankL,
        trust: 100,
        available: true,
        discredited: spec.id === "ER-02",
      })),
      s.incident,
    );
    const er02 = ranking.find((r) => r.droneId === "ER-02");
    expect(er02?.eligible).toBe(false);
    expect(er02?.reasons).toContain("discredited by peer vote");
  });

  it("raises no objections among honest drones and stays reproducible", () => {
    const a = new MissionEngine(fire()).run();
    const b = new MissionEngine(fire()).run();
    expect(a.outcome).toBe("RESOLVED");
    expect(a.events.filter((e) => e.type === "PEER_OBJECTION")).toEqual([]);
    expect(a.auditHead).toBe(b.auditHead);
  });

  it("quarantines a responder whose peers measure it away from its claimed position, then reassigns", () => {
    const e = new LyingPosition(fire());
    const r = e.run();
    const vote = e.events.find((x) => x.type === "SWARM_QUORUM");
    expect(vote?.data?.droneId).toBe("ER-02");
    expect(types(e)).toContain("DRONE_QUARANTINED");
    expect(e.events.some((x) => x.type === "STATE" && x.data?.to === "REASSIGNING")).toBe(true);
    expect(r.assignedDroneId).toBe("ER-05");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("discredits and quarantines a drone that accuses everyone, with no vote against an honest drone", () => {
    const e = new FalseAccuser(fire());
    const r = e.run();
    expect(e.events.find((x) => x.type === "ACCUSATION_REJECTED")?.data?.droneId).toBe("ER-01");
    expect(types(e)).not.toContain("SWARM_QUORUM");
    expect(e.quorum?.isDiscredited("ER-01")).toBe(true);
    const quarantined = e.events.filter((x) => x.type === "DRONE_QUARANTINED");
    expect(quarantined.map((x) => x.data?.droneId)).toEqual(["ER-01"]);
    expect(r.assignedDroneId).toBe("ER-02");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("takes the task off a responder that is discredited for false accusations", () => {
    const e = new FalseAccuser(fire());
    e.accuser = "ER-02";
    e.fromS = 20;
    const r = e.run();
    expect(e.events.find((x) => x.type === "DRONE_QUARANTINED")?.data?.droneId).toBe("ER-02");
    expect(e.events.some((x) => x.type === "STATE" && x.data?.to === "REASSIGNING")).toBe(true);
    expect(r.assignedDroneId).toBe("ER-05");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("votes out a height lie using the elevation angle", () => {
    const r = new HeightLie(fire()).run();
    expect(r.events.find((x) => x.type === "SWARM_QUORUM")?.data?.droneId).toBe("ER-02");
    expect(r.events.filter((x) => x.type === "ACCUSATION_REJECTED")).toEqual([]);
  });

  it("does not turn a contained GNSS spoof into a peer quarantine", () => {
    const r = new MissionEngine(withSwarm(attacked("solar-farm-inverter-fire", "gnss-jump"))).run();
    expect(r.outcome).toBe("RESOLVED");
    expect(r.events.map((x) => x.type)).not.toContain("SWARM_QUORUM");
  });

  it("rejects a rogue transmitter's heartbeats and never lets them vote", () => {
    const s = attacked("solar-farm-inverter-fire", "rogue-peer");
    expect(s.swarm).toBeDefined();
    const r = new MissionEngine(s).run();
    const rejected = r.events.find((x) => x.type === "HEARTBEAT_REJECTED");
    expect(rejected?.text).toMatch(/claiming ER-02: bad signature/);
    expect(r.security.heartbeatsRejected).toBeGreaterThan(0);
    expect(r.security.attackStartS).not.toBeNull();
    expect(r.security.firstDetectionS).toBe(r.security.attackStartS);
    expect(r.events.map((x) => x.type)).not.toContain("SWARM_QUORUM");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("votes out an enrolled drone that signs a false position and hands its task to the reserve", () => {
    const r = new MissionEngine(attacked("solar-farm-inverter-fire", "peer-position-lie")).run();
    expect(r.events.find((x) => x.type === "SWARM_QUORUM")?.data?.droneId).toBe("ER-02");
    expect(r.security.swarmQuarantines).toBe(1);
    expect(r.assignedDroneId).toBe("ER-05");
    expect(r.outcome).toBe("RESOLVED");
  });

  it("aborts safely when the quarantined responder has no eligible backup", () => {
    const s = withoutReserve(attacked("solar-farm-inverter-fire", "peer-position-lie"));
    const r = new MissionEngine(s).run();
    expect(r.security.swarmQuarantines).toBe(1);
    expect(r.outcome).toBe("ABORTED");
    expect(r.events.at(-1)?.text).toMatch(/no eligible drone/);
  });

  it("discredits the false accuser from the attack file", () => {
    const r = new MissionEngine(attacked("solar-farm-inverter-fire", "false-accuser")).run();
    expect(r.events.find((x) => x.type === "ACCUSATION_REJECTED")?.data?.droneId).toBe("ER-01");
    expect(r.security.accusationsRejected).toBeGreaterThan(0);
    const objection = r.events.find((x) => x.type === "PEER_OBJECTION");
    expect(objection?.data?.observerId).toBe("ER-01");
    expect(objection?.data?.errorM).toBeGreaterThanOrEqual(60);
    expect(r.outcome).toBe("RESOLVED");
  });
});
