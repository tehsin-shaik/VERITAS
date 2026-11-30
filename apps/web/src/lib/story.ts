import type { MissionEvent } from "@edr/protocol";
import { humanText } from "./wording.js";

/** One narrated moment of a run, taken from a single event in the log. */
export interface Beat {
  seq: number;
  t: number;
  tone: "ok" | "warn" | "crit" | "info";
  title: string;
  detail: string;
  /** Higher wins the headline when several beats land together. */
  rank: number;
}

/** Beats close together in mission time, shown as one caption. */
export interface Caption {
  headline: Beat;
  also: Beat[];
}

const BAND: Record<string, [string, string]> = {
  NOMINAL: ["Trust recovered", "back above 80, so it can take tasks again"],
  NO_DISPATCH: ["Trust below 80", "it can no longer be sent on new tasks"],
  NO_ACTUATION: ["Trust below 70", "pump and payload commands are blocked until it recovers"],
  QUARANTINE: ["Trust below 25", "the drone is quarantined"],
};

const SECURITY: Record<string, [string, string, number]> = {
  GNSS_POSITION_JUMP: ["GNSS spoofing: impossible jump", "", 9],
  GNSS_SENSOR_DIVERGENCE: ["GNSS disagrees with VO and IMU", "", 7],
  GNSS_SIGNAL_ANOMALY: ["GNSS signal looks fake", "", 6],
  GNSS_LEARNED_ANOMALY: ["Anomaly detector flagged the telemetry", "", 6],
  GNSS_STAT_ANOMALY: ["Anomaly detector flagged the telemetry", "", 6],
  GNSS_ISOLATED: [
    "GNSS excluded from navigation",
    "The drone keeps flying on visual odometry and IMU. The yellow marker shows where the spoofed fix claims it is.",
    8,
  ],
  TELEMETRY_REJECTED: ["Forged telemetry rejected", "", 8],
  HEARTBEAT_REJECTED: ["Rogue transmitter rejected", "", 8],
  PEER_OBJECTION: ["Peers check each other's positions", "", 5],
  SWARM_QUORUM: ["Swarm vote", "", 8],
  DRONE_QUARANTINED: ["Drone quarantined", "", 9],
  ACCUSATION_REJECTED: ["False accusation rejected", "", 7],
  COMMAND_INJECTED: ["Link attacker injects a command", "", 6],
  COMMAND_REJECTED: ["Injected command rejected on the drone", "", 9],
  COMMAND_ACCEPTED: ["Signed command executed", "", 4],
};

const STATE: Record<string, [string, string, number]> = {
  DETECTED: ["Incident detected", "", 5],
  AWAITING_APPROVAL: [
    "Your call: approve the recommendation",
    "Nothing is actuated without a human. Press Approve in the Recommendation card.",
    8,
  ],
  REASSIGNING: ["Task reassigned", "The next best drone takes over the mission.", 7],
  RESOLVED: [
    "Hazard contained",
    "Mission resolved. Every step above is in the hash-chained audit log.",
    9,
  ],
  ABORTED: [
    "Mission aborted",
    "No trusted drone could finish the task, so the mission failed safe.",
    9,
  ],
};

const reason = (text: string): string => humanText(text.slice(text.indexOf(":") + 1).trim());

/** Turns one event into a beat, or nothing if it is routine. */
export function beatOf(e: MissionEvent): Beat | null {
  const tone =
    e.severity === "CRIT"
      ? "crit"
      : e.severity === "WARN"
        ? "warn"
        : e.severity === "OK"
          ? "ok"
          : "info";
  const make = (title: string, detail: string, rank: number): Beat => ({
    seq: e.seq,
    t: e.t,
    tone,
    title,
    detail,
    rank,
  });
  if (e.type === "STATE") {
    const s = STATE[String(e.data?.to)];
    return s ? make(s[0], s[1] || reason(e.text), s[2]) : null;
  }
  if (e.type === "DISPATCH")
    return make(
      "Responder dispatched",
      `${humanText(e.text)}: the best eligible drone on capability, battery, trust and ETA.`,
      5,
    );
  if (e.type === "TRUST_BAND") {
    const band = /: ([A-Z_]+)$/.exec(e.text)?.[1] ?? "";
    const b = BAND[band];
    const who = e.text.split(" ")[0] ?? "";
    return b ? make(b[0], `${who}: ${b[1]}.`, band === "NOMINAL" ? 4 : 6) : null;
  }
  const sec = SECURITY[e.type];
  return sec ? make(sec[0], sec[1] || humanText(e.text), sec[2]) : null;
}

/** Narrated beats in log order. */
export const storyBeats = (events: MissionEvent[]): Beat[] =>
  events.map(beatOf).filter((b): b is Beat => b !== null);

/** The latest caption: beats within `windowS` of each other merge, the highest rank leads. */
export function latestCaption(events: MissionEvent[], windowS = 1): Caption | null {
  const beats = storyBeats(events);
  const last = beats.at(-1);
  if (!last) return null;
  let i = beats.length - 1;
  while (i > 0 && beats[i]!.t - beats[i - 1]!.t <= windowS) i--;
  const group = beats.slice(i);
  const headline = group.reduce((a, b) => (b.rank >= a.rank ? b : a));
  return { headline, also: group.filter((b) => b !== headline) };
}
