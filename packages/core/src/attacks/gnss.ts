import type { AttackSpec, Vec3 } from "@edr/protocol";
import type { GnssDisturbance } from "../mission/telemetry.js";
import { normalize, scale, vec } from "../mission/vec.js";

export type GnssAttack = Extract<AttackSpec, { kind: "GNSS_JUMP" | "GNSS_DRIFT" }>;

export const isGnssAttack = (a: AttackSpec): a is GnssAttack =>
  a.kind === "GNSS_JUMP" || a.kind === "GNSS_DRIFT";

/** Spoofer model: offset added to the victim's GNSS fix while the attack window is open. */
export function gnssDisturbance(
  attack: GnssAttack,
  dispatchedAtS: number,
  t: number,
): GnssDisturbance | undefined {
  const start = dispatchedAtS + attack.afterDispatchS;
  if (t < start || t >= start + attack.durationS) return undefined;
  let offset: Vec3;
  if (attack.kind === "GNSS_JUMP") {
    offset = attack.offset;
  } else {
    offset = scale(normalize(attack.direction), attack.rateMps * (t - start));
  }
  return { offset: vec(offset.x, offset.y, offset.z), spoofed: !attack.stealth };
}
