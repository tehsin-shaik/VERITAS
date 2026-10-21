import type { Vec3 } from "@edr/protocol";

export type LinkState = "WAITING" | "CONNECTED" | "LOST";

/** What the command centre shows about the autopilot link. Plain data from the bridge. */
export interface AutopilotStatus {
  link: LinkState;
  mode: string;
  armed: boolean;
  /** Seconds since the last autopilot HEARTBEAT; null before the first one. */
  heartbeatAgeS: number | null;
}

export interface Pose {
  pos: Vec3;
  vel: Vec3;
}

/** The handful of autopilot actions the bridge can ask for. */
export type AutopilotAction =
  | { kind: "TAKEOFF"; altM: number }
  | { kind: "GOTO"; target: Vec3; speedMps: number }
  | { kind: "HOLD" }
  | { kind: "RETURN" };

/** An autopilot seen from the ground: live over MAVLink, or replayed from a recording. */
export interface Autopilot {
  /** Latest pose in site coordinates, or null before the first position message. */
  pose(): Pose | null;
  status(): AutopilotStatus;
  act(action: AutopilotAction): void;
}

/** A HEARTBEAT older than this means the link is lost. */
export const LINK_TIMEOUT_S = 3;
