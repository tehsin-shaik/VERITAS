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
  };
  waterUsedL: number;
  auditHead: string;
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
}

export type ServerMessage =
  | { type: "hello"; snapshot: MissionSnapshot | null; events: MissionEvent[] }
  | { type: "event"; event: MissionEvent }
  | { type: "frame"; snapshot: MissionSnapshot }
  | { type: "closed"; incident: IncidentSummary };
