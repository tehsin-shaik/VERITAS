import type { Vec3 } from "@edr/protocol";
import { add, clampLen, len, scale, sub, ZERO } from "./vec.js";

export interface Body {
  pos: Vec3;
  vel: Vec3;
}

export interface FlightLimits {
  maxSpeedMps: number;
  maxAccelMps2: number;
}

/** One step of a speed- and acceleration-limited approach that brakes to stop at the target. */
export function flyToward(body: Body, target: Vec3, limits: FlightLimits, dt: number): Body {
  const toTarget = sub(target, body.pos);
  const d = len(toTarget);
  const brakingSpeed = Math.sqrt(2 * limits.maxAccelMps2 * d);
  const desiredSpeed = Math.min(limits.maxSpeedMps, brakingSpeed);
  const desiredVel = d > 1e-6 ? scale(toTarget, desiredSpeed / d) : ZERO;
  const dv = clampLen(sub(desiredVel, body.vel), limits.maxAccelMps2 * dt);
  const vel = clampLen(add(body.vel, dv), limits.maxSpeedMps);
  return { pos: add(body.pos, scale(vel, dt)), vel };
}

/** Battery use per step: hover cost plus a speed-dependent term (percent). */
export function batteryDrainPct(speedMps: number, dt: number, airborne: boolean): number {
  if (!airborne) return 0;
  return (0.05 + 0.004 * speedMps) * dt;
}
