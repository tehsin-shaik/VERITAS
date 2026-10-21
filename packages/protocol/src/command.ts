import { z } from "zod";

export const Role = z.enum(["INCIDENT_COMMANDER", "OPERATOR", "VIEWER", "SYSTEM"]);
export type Role = z.infer<typeof Role>;

export const CommandType = z.enum([
  "PUMP_SET",
  "PAYLOAD_RELEASE",
  "LOUDSPEAKER",
  "STROBE",
  "RTB",
  "HOLD",
]);
export type CommandType = z.infer<typeof CommandType>;

export const CommandParams = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]));
export type CommandParams = z.infer<typeof CommandParams>;

export const CommandEnvelope = z.object({
  id: z.string().min(1),
  droneId: z.string().min(1),
  type: CommandType,
  params: CommandParams,
  issuer: z.object({ id: z.string().min(1), role: Role }),
  /** 96-bit random value, hex. */
  nonce: z.string().regex(/^[0-9a-f]{24}$/),
  issuedAtMs: z.number().int().nonnegative(),
  ttlMs: z.number().int().positive(),
  keyId: z.string().min(1),
  /** Ed25519 signature over the canonical payload, hex. */
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});
export type CommandEnvelope = z.infer<typeof CommandEnvelope>;
export type UnsignedCommand = Omit<CommandEnvelope, "sig">;

export const CHECK_NAMES = ["KEY", "SIGNATURE", "FRESHNESS", "NONCE", "ROLE", "POLICY"] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

export interface CheckResult {
  name: CheckName;
  status: "PASS" | "FAIL" | "SKIPPED";
  detail: string;
}

export interface Verification {
  accepted: boolean;
  checks: CheckResult[];
  reason?: string;
}
