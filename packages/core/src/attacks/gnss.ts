import type { AttackSpec, Vec3 } from "@edr/protocol";
import type { GnssDisturbance } from "../mission/telemetry.js";
import { normalize, scale, vec } from "../mission/vec.js";

export type GnssAttack = Extract<AttackSpec, { kind: "GNSS_JUMP" | "GNSS_DRIFT" }>;

export const isGnssAttack = (a: AttackSpec): a is GnssAttack =>
  a.kind === "GNSS_JUMP" || a.kind === "GNSS_DRIFT";

/** Start and end of the attack window, fixed by the first dispatch. */
export function gnssWindow(attack: GnssAttack, dispatchedAtS: number): [number, number] {
  const start = dispatchedAtS + attack.afterDispatchS;
  return [start, start + attack.durationS];
}

/**
 * Spoofer model: offset added to the victim's GNSS fix while the attack window is open.
 * `capturedAtS` is when the spoofer took over this drone; a drift starts from zero there, so a
 * spoofer that moves on to a replacement responder captures it gradually instead of jumping.
 */
export function gnssDisturbance(
  attack: GnssAttack,
  dispatchedAtS: number,
  t: number,
  capturedAtS?: number,
): GnssDisturbance | undefined {
  const [start, end] = gnssWindow(attack, dispatchedAtS);
  if (t < start || t >= end) return undefined;
  let offset: Vec3;
  if (attack.kind === "GNSS_JUMP") {
    offset = attack.offset;
  } else {
    offset = scale(
      normalize(attack.direction),
      attack.rateMps * (t - Math.max(start, capturedAtS ?? start)),
    );
  }
  return { offset: vec(offset.x, offset.y, offset.z), spoofed: !attack.stealth };
}
