import type { KeyObject } from "node:crypto";
import { SignedTelemetry, type TelemetryFrame } from "@edr/protocol";
import { canonicalJson } from "./canonical.js";
import { signBytes, verifyBytes, type KeyRing } from "./keys.js";

export function signTelemetry(
  frame: TelemetryFrame,
  keyId: string,
  privateKey: KeyObject,
): SignedTelemetry {
  return { frame, keyId, sig: signBytes(canonicalJson(frame), privateKey) };
}

export type TelemetryVerdict = { ok: true; frame: TelemetryFrame } | { ok: false; reason: string };

/** Ground-side check: enrolled key bound to the claimed drone, valid signature, increasing sequence. */
export class TelemetryVerifier {
  private readonly lastSeq = new Map<string, number>();

  constructor(private readonly keyring: KeyRing) {}

  verify(input: unknown): TelemetryVerdict {
    const parsed = SignedTelemetry.safeParse(input);
    if (!parsed.success) return { ok: false, reason: "malformed telemetry" };
    const { frame, keyId, sig } = parsed.data;
    const key = this.keyring.get(keyId);
    if (!key || key.revoked) return { ok: false, reason: `unknown or revoked key ${keyId}` };
    if (key.ownerId !== frame.droneId) {
      return { ok: false, reason: `key ${keyId} does not belong to ${frame.droneId}` };
    }
    if (!verifyBytes(canonicalJson(frame), sig, key.publicKey)) {
      return { ok: false, reason: "bad signature" };
    }
    const last = this.lastSeq.get(frame.droneId) ?? -1;
    if (frame.seq <= last) return { ok: false, reason: `stale sequence ${frame.seq} <= ${last}` };
    this.lastSeq.set(frame.droneId, frame.seq);
    return { ok: true, frame };
  }
}
