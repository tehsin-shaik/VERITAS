import type { DroneView, MissionEvent, MissionSnapshot } from "@edr/protocol";

export const STEPS: { label: string; states: string[] }[] = [
  { label: "Detect", states: ["DETECTED"] },
  { label: "Analyze", states: ["ANALYZING"] },
  { label: "Dispatch", states: ["DISPATCH_READY", "DISPATCHED"] },
  { label: "En route", states: ["EN_ROUTE"] },
  { label: "Integrity", states: ["CYBER_ALERT", "NAV_RECOVERY"] },
  { label: "On scene", states: ["ON_SCENE", "ASSESSING"] },
  { label: "Approval", states: ["AWAITING_APPROVAL"] },
  { label: "Mitigate", states: ["MITIGATING"] },
  { label: "Resolved", states: ["RESOLVED"] },
];

export const visitedStates = (events: MissionEvent[]): Set<string> =>
  new Set(events.filter((e) => e.type === "STATE").map((e) => String(e.data?.to)));

export const assignedDrone = (s: MissionSnapshot | null): DroneView | undefined =>
  s?.drones.find((d) => d.id === s.assignedId);

export function trustTone(trust: number): "ok" | "warn" | "crit" {
  return trust >= 80 ? "ok" : trust >= 70 ? "warn" : "crit";
}

export function navSource(d: DroneView): string {
  return d.gnssIsolated ? "Visual odometry + IMU" : "GNSS + IMU + VO";
}

export const gnssOffsetM = (d: DroneView): number =>
  d.gnss ? Math.hypot(d.gnss.x - d.pos.x, d.gnss.y - d.pos.y) : 0;

export const fmtT = (t: number): string => {
  const m = Math.floor(t / 60);
  const s = (t % 60).toFixed(1).padStart(4, "0");
  return `${String(m).padStart(2, "0")}:${s}`;
};

export interface CheckRow {
  name: string;
  status: string;
  detail?: string;
}

export const checksOf = (e: MissionEvent | undefined): CheckRow[] =>
  Array.isArray(e?.data?.checks) ? (e.data.checks as unknown as CheckRow[]) : [];
