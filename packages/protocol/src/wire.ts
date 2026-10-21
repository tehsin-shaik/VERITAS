import type { AiAdvice } from "./ai.js";
import type { MissionEvent } from "./events.js";
import type { Vec3 } from "./geo.js";
import type { Role } from "./command.js";

/** Messages and views shared by the gateway and the web app. Plain data, no keys. */

export interface DroneView {
  id: string;
  name: string;
  capabilities: string[];
  status: "READY" | "ASSIGNED" | "MAINTENANCE" | "QUARANTINED";
  attestation: "VALID" | "STALE";
  trust: number;
  batteryPct: number;
  waterL: number;
  tankL: number;
  airborne: boolean;
  /** True simulated position (the twin shows ground truth). */
  pos: Vec3;
  /** Flight controller's own estimate. */
  nav: Vec3;
  /** Last GNSS fix received, which may be spoofed. */
  gnss: Vec3 | null;
  gnssIsolated: boolean;
  home: Vec3;
  /** Planned waypoints still ahead (station, then return to base); empty without a task. */
  route: Vec3[];
}

export interface SensorView {
  id: string;
  label: string;
  unit: string;
  value: number;
  alarmAt: number;
}

export interface RankView {
  droneId: string;
  score: number;
  eligible: boolean;
  etaS: number;
  reasons: string[];
}

/** Live link to an external autopilot. Present only when a drone is flown by PX4 SITL. */
export interface AutopilotView {
  droneId: string;
  link: "WAITING" | "CONNECTED" | "LOST";
  /** PX4 flight mode from the last HEARTBEAT, e.g. HOLD, TAKEOFF, RTL. */
  mode: string;
  armed: boolean;
  heartbeatAgeS: number | null;
}

export interface MissionSnapshot {
  runId: string;
  presetId: string;
  title: string;
  t: number;
  speed: number;
  handsFree: boolean;
  defenses: boolean;
  state: string;
  terminal: boolean;
  incident: {
    id: string;
    title: string;
    category: string;
    severity: string;
    location: string;
    assetName: string;
    energized: boolean;
    hazardRadiusM: number;
    position: Vec3;
    mitigation: string;
  };
  assignedId: string | null;
  sensors: SensorView[];
  drones: DroneView[];
  ranking: RankView[];
  security: {
    attackStartS: number | null;
    firstDetectionS: number | null;
    minTrust: number;
    maxNavErrorM: number;
    commandsRejected: number;
    telemetryRejected: number;
    heartbeatsRejected: number;
    accusationsRejected: number;
    swarmQuarantines: number;
  };
  /** Peer heartbeats and k-of-n quarantine are on for this run. */
  swarm: boolean;
  waterUsedL: number;
  auditHead: string;
  /** Where flight comes from: the built-in model, or PX4 software-in-the-loop for one drone. */
  source: "SIMULATION" | "PX4_SITL";
  autopilot: AutopilotView | null;
}

export interface PresetView {
  id: string;
  title: string;
  summary: string;
  attacks: string[];
}

export interface OperatorView {
  id: string;
  name: string;
  role: Role;
}

export interface IncidentSummary {
  runId: string;
  presetId: string;
  title: string;
  incidentId: string;
  outcome: string;
  closedAtS: number;
  responseTimeS: number | null;
  events: number;
  auditHead: string;
  /** Responding drone and its state at closure (absent on records stored before these fields). */
  unitId?: string | null;
  finalTrust?: number | null;
  batteryPct?: number | null;
  /** GNSS spoofing contained, commands rejected and forged-telemetry bursts rejected. */
  attacksStopped?: number;
  waterUsedL?: number;
  adviceSource?: "LIVE" | "RULES" | null;
}

export type ServerMessage =
  | {
      type: "hello";
      snapshot: MissionSnapshot | null;
      events: MissionEvent[];
      advice?: AiAdvice | null;
    }
  | { type: "advice"; advice: AiAdvice }
  | { type: "event"; event: MissionEvent }
  | { type: "frame"; snapshot: MissionSnapshot }
  | { type: "closed"; incident: IncidentSummary };
