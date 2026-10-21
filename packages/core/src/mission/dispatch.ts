import type { DroneSpec, Incident, Vec3 } from "@edr/protocol";
import { dist } from "./vec.js";

export const DISPATCH_GATES = {
  minTrust: 80,
  minBatteryPct: 45,
  minTankFraction: 0.5,
} as const;

export interface DispatchCandidate {
  spec: DroneSpec;
  pos: Vec3;
  batteryPct: number;
  waterL: number;
  trust: number;
  available: boolean;
  /** Lost peer votes as a lone accuser against several drones; kept off new tasks. */
  discredited?: boolean;
}

export interface DispatchRank {
  droneId: string;
  score: number;
  eligible: boolean;
  etaS: number;
  reasons: string[];
}

/** Hard eligibility gates first, then a weighted score. Ties break by drone id so ranking is stable. */
export function rankDrones(candidates: DispatchCandidate[], incident: Incident): DispatchRank[] {
  const ranks = candidates.map((c): DispatchRank => {
    const reasons: string[] = [];
    let eligible = true;
    const fail = (why: string) => {
      eligible = false;
      reasons.push(why);
    };

    const missing = incident.requiredCapabilities.filter(
      (cap) => !c.spec.capabilities.includes(cap),
    );
    if (missing.length > 0) fail(`missing ${missing.join(", ")}`);
    if (!c.available) fail("not available");
    if (c.discredited) fail("discredited by peer vote");
    if (c.spec.attestation !== "VALID") fail("firmware attestation stale");
    if (c.trust < DISPATCH_GATES.minTrust)
      fail(`trust ${Math.round(c.trust)} below ${DISPATCH_GATES.minTrust}`);
    if (c.batteryPct < DISPATCH_GATES.minBatteryPct)
      fail(`battery ${Math.round(c.batteryPct)}% below ${DISPATCH_GATES.minBatteryPct}% reserve`);
    if (incident.requiredCapabilities.includes("WATER_MIST")) {
      const fraction = c.spec.tankL > 0 ? c.waterL / c.spec.tankL : 0;
      if (fraction < DISPATCH_GATES.minTankFraction)
        fail(`tank ${Math.round(fraction * 100)}% below ${DISPATCH_GATES.minTankFraction * 100}%`);
    }

    const etaS = dist(c.pos, incident.position) / c.spec.maxSpeedMps;
    const capabilityFit =
      (incident.requiredCapabilities.length - missing.length) /
      incident.requiredCapabilities.length;
    const score =
      100 *
      (0.4 * capabilityFit +
        0.25 * (c.batteryPct / 100) +
        0.2 * (c.trust / 100) +
        0.15 * (1 / (1 + etaS / 60)));

    if (eligible) {
      reasons.push(`battery ${Math.round(c.batteryPct)}%`, `ETA ${Math.round(etaS)} s`);
    }
    return { droneId: c.spec.id, score: Math.round(score), eligible, etaS, reasons };
  });

  return ranks.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      b.score - a.score ||
      a.droneId.localeCompare(b.droneId),
  );
}
