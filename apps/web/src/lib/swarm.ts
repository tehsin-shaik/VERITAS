import type { JsonValue, MissionEvent } from "@edr/protocol";

export interface SwarmDecision {
  seq: number;
  t: number;
  suspectId: string;
  against: string[];
  for: string[];
  verdict: string;
}

export interface SwarmView {
  /** Which peers have objected to each drone's claimed position. */
  objections: { suspectId: string; observers: string[] }[];
  decisions: SwarmDecision[];
  /** Identities whose heartbeats peers refused (bad key, signature, age or replay). */
  rejected: { droneId: string; text: string }[];
}

const SWARM_TYPES = new Set([
  "PEER_OBJECTION",
  "SWARM_QUORUM",
  "ACCUSATION_REJECTED",
  "HEARTBEAT_REJECTED",
  "DRONE_QUARANTINED",
]);

const str = (v: JsonValue | undefined) => (typeof v === "string" ? v : "");
const strs = (v: JsonValue | undefined) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Swarm events plus the mission steps they cause (quarantine, reassignment, abort). */
export function isSwarmEvent(e: MissionEvent): boolean {
  if (SWARM_TYPES.has(e.type)) return true;
  const to = str(e.data?.to);
  return (
    e.type === "STATE" &&
    (to === "QUARANTINED" || to === "REASSIGNING" || /no eligible/.test(e.text))
  );
}

/** Rebuilds the swarm vote picture from the event log alone. */
export function swarmVotes(events: readonly MissionEvent[]): SwarmView {
  const objections = new Map<string, Set<string>>();
  const decisions: SwarmDecision[] = [];
  const rejected = new Map<string, string>();
  for (const e of events) {
    const d = e.data ?? {};
    if (e.type === "PEER_OBJECTION") {
      const id = str(d.droneId);
      if (!objections.has(id)) objections.set(id, new Set());
      objections.get(id)!.add(str(d.observerId));
    } else if (e.type === "SWARM_QUORUM") {
      const against = strs(d.accusers);
      decisions.push({
        seq: e.seq,
        t: e.t,
        suspectId: str(d.droneId),
        against,
        for: strs(d.vouchers),
        verdict: "Quarantined",
      });
    } else if (e.type === "ACCUSATION_REJECTED") {
      const accuser = str(d.droneId);
      decisions.push({
        seq: e.seq,
        t: e.t,
        suspectId: str(d.suspectId),
        against: [accuser],
        for: strs(d.vouchers),
        verdict:
          d.discredited === false
            ? "Outvoted, not acted on"
            : `${accuser} discredited${d.quarantined === true ? " and quarantined" : ""}`,
      });
    } else if (e.type === "HEARTBEAT_REJECTED") {
      const id = str(d.droneId);
      if (!rejected.has(id)) rejected.set(id, e.text);
    }
  }
  return {
    objections: [...objections]
      .map(([suspectId, o]) => ({ suspectId, observers: [...o].sort() }))
      .sort((a, b) => a.suspectId.localeCompare(b.suspectId)),
    decisions,
    rejected: [...rejected].map(([droneId, text]) => ({ droneId, text })),
  };
}
