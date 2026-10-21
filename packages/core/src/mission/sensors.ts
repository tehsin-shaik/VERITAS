import type { SensorCurve } from "@edr/protocol";

/** Reading of a site sensor before any mitigation: baseline, linear ramp, then peak. */
export function rampValue(curve: SensorCurve, t: number): number {
  if (t <= curve.rampStartS) return curve.baseline;
  if (t >= curve.rampEndS) return curve.peak;
  const f = (t - curve.rampStartS) / (curve.rampEndS - curve.rampStartS);
  return curve.baseline + f * (curve.peak - curve.baseline);
}

/** Exponential decay toward baseline after mitigation starts at `t0` from reading `v0`. */
export function decayedValue(curve: SensorCurve, v0: number, t0: number, t: number, tauS: number) {
  return curve.baseline + (v0 - curve.baseline) * Math.exp(-(t - t0) / tauS);
}
