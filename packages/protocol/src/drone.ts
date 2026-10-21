import { z } from "zod";
import { Vec3 } from "./geo.js";

export const Capability = z.enum([
  "THERMAL_CAMERA",
  "EO_CAMERA",
  "WATER_MIST",
  "MEDICAL_PAYLOAD",
  "LOUDSPEAKER",
  "STROBE",
]);
export type Capability = z.infer<typeof Capability>;

export const Attestation = z.enum(["VALID", "STALE"]);
export type Attestation = z.infer<typeof Attestation>;

export const DroneSpec = z.object({
  id: z.string().regex(/^[A-Z]{2,4}-\d{2}$/),
  name: z.string().min(1),
  capabilities: z.array(Capability).min(1),
  home: Vec3,
  batteryPct: z.number().min(0).max(100),
  tankL: z.number().nonnegative().default(0),
  waterL: z.number().nonnegative().default(0),
  maxSpeedMps: z.number().positive(),
  maxAccelMps2: z.number().positive(),
  cruiseAltM: z.number().positive(),
  attestation: Attestation.default("VALID"),
});
export type DroneSpec = z.infer<typeof DroneSpec>;
