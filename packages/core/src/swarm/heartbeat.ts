import type { KeyObject } from "node:crypto";
import { SignedHeartbeat, type Heartbeat } from "@edr/protocol";
import { canonicalJson } from "../commands/canonical.js";
import { signBytes, verifyBytes, type KeyRing } from "../commands/keys.js";

export function signHeartbeat(
  hb: Heartbeat,
  keyId: string,
  privateKey: KeyObject,
): SignedHeartbeat {
  return { hb, keyId, sig: signBytes(canonicalJson(hb), privateKey) };
}

export type HeartbeatVerdict = { ok: true; hb: Heartbeat } | { ok: false; reason: string };

/** One peer's check: key enrolled to the claimed sender, valid signature, fresh, increasing sequence. */
export class HeartbeatVerifier {
  private readonly lastSeq = new Map<string, number>();

  constructor(
    private readonly keyring: KeyRing,
    private readonly maxAgeS: number,
  ) {}

  verify(input: unknown, nowS: number): HeartbeatVerdict {
    const parsed = SignedHeartbeat.safeParse(input);
    if (!parsed.success) return { ok: false, reason: "malformed heartbeat" };
    const { hb, keyId, sig } = parsed.data;
    const key = this.keyring.get(keyId);
    if (!key || key.revoked) return { ok: false, reason: `unknown or revoked key ${keyId}` };
    if (key.ownerId !== hb.droneId) {
      return { ok: false, reason: `key ${keyId} does not belong to ${hb.droneId}` };
    }
    if (!verifyBytes(canonicalJson(hb), sig, key.publicKey)) {
      return { ok: false, reason: "bad signature" };
    }
    if (nowS - hb.t > this.maxAgeS + 1e-9 || hb.t > nowS + 1e-9) {
      return { ok: false, reason: `stale heartbeat from t=${hb.t}` };
    }
    const last = this.lastSeq.get(hb.droneId) ?? -1;
    if (hb.seq <= last) return { ok: false, reason: `replayed sequence ${hb.seq} <= ${last}` };
    this.lastSeq.set(hb.droneId, hb.seq);
    return { ok: true, hb };
  }
}
