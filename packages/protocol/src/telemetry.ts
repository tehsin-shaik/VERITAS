import { z } from "zod";
import { Vec3 } from "./geo.js";

/** One navigation/health sample reported by a drone. */
export const TelemetryFrame = z.object({
  droneId: z.string(),
  seq: z.number().int().nonnegative(),
  t: z.number().nonnegative(),
  /** GNSS fix. */
  gnss: Vec3,
  /** IMU dead-reckoning estimate. */
  imu: Vec3,
  /** Visual-odometry estimate. */
  vo: Vec3,
  baroAltM: z.number(),
  velocity: Vec3,
  batteryPct: z.number(),
  /** Carrier-to-noise density per tracked satellite, dB-Hz. */
  cn0DbHz: z.array(z.number()),
  rssiDbm: z.number(),
});
export type TelemetryFrame = z.infer<typeof TelemetryFrame>;

/** Telemetry frame plus the sending drone's Ed25519 signature over its canonical form. */
export const SignedTelemetry = z.object({
  frame: TelemetryFrame,
  keyId: z.string().min(1),
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});
export type SignedTelemetry = z.infer<typeof SignedTelemetry>;
