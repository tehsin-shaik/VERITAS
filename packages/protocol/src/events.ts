import { z } from "zod";

export const MissionState = z.enum([
  "IDLE",
  "DETECTED",
  "ANALYZING",
  "DISPATCH_READY",
  "DISPATCHED",
  "EN_ROUTE",
  "CYBER_ALERT",
  "NAV_RECOVERY",
  "ON_SCENE",
  "ASSESSING",
  "AWAITING_APPROVAL",
  "MITIGATING",
  "RESOLVED",
  "QUARANTINED",
  "REASSIGNING",
  "ABORTED",
]);
export type MissionState = z.infer<typeof MissionState>;

export const EventKind = z.enum([
  "SYSTEM",
  "SENSOR",
  "ANALYSIS",
  "MISSION",
  "SECURITY",
  "OPERATOR",
]);
export type EventKind = z.infer<typeof EventKind>;

export const Severity = z.enum(["INFO", "OK", "WARN", "CRIT"]);
export type Severity = z.infer<typeof Severity>;

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** One entry on the mission timeline. Mission time only, so runs are reproducible. */
export interface MissionEvent {
  seq: number;
  t: number;
  kind: EventKind;
  severity: Severity;
  type: string;
  text: string;
  data?: { [key: string]: JsonValue };
}
