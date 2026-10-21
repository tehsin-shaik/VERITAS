import {
  CHECK_NAMES,
  CommandEnvelope,
  type CheckName,
  type CheckResult,
  type Verification,
} from "@edr/protocol";
import { canIssue } from "../policy/roles.js";
import type { PolicyResult } from "../policy/policy.js";
import { verifyBytes, type KeyRing } from "./keys.js";
import { NonceStore } from "./nonces.js";
import { commandSigningPayload } from "./sign.js";

export interface VerifierOptions {
  maxTtlMs?: number;
  clockSkewMs?: number;
}

export interface VerifyContext {
  nowMs: number;
  /** Safety policy for the current mission and drone state. Omitted means no policy constraint. */
  policy?: (cmd: CommandEnvelope) => PolicyResult;
}

type Check = (cmd: CommandEnvelope, ctx: VerifyContext) => string | null;

/**
 * Drone-side command verifier. Six checks run in a fixed order; the first failure rejects the
 * command and the remaining checks are reported as SKIPPED.
 */
export class CommandVerifier {
  private readonly maxTtlMs: number;
  private readonly clockSkewMs: number;

  constructor(
    private readonly keyring: KeyRing,
    private readonly nonces = new NonceStore(),
    options: VerifierOptions = {},
  ) {
    this.maxTtlMs = options.maxTtlMs ?? 30_000;
    this.clockSkewMs = options.clockSkewMs ?? 2_000;
  }

  private readonly checks: Record<CheckName, Check> = {
    KEY: (cmd) => {
      const k = this.keyring.get(cmd.keyId);
      if (!k) return `unknown key ${cmd.keyId}`;
      if (k.revoked) return `key ${cmd.keyId} revoked`;
      if (k.ownerId !== cmd.issuer.id || k.role !== cmd.issuer.role) {
        return `key ${cmd.keyId} is enrolled to ${k.ownerId} (${k.role}), not ${cmd.issuer.id} (${cmd.issuer.role})`;
      }
      return null;
    },
    SIGNATURE: (cmd) => {
      const k = this.keyring.get(cmd.keyId);
      return k && verifyBytes(commandSigningPayload(cmd), cmd.sig, k.publicKey)
        ? null
        : "signature does not match payload";
    },
    FRESHNESS: (cmd, { nowMs }) => {
      if (cmd.ttlMs > this.maxTtlMs) return `ttl ${cmd.ttlMs} ms exceeds ${this.maxTtlMs} ms`;
      if (cmd.issuedAtMs > nowMs + this.clockSkewMs) return "issued in the future";
      if (nowMs > cmd.issuedAtMs + cmd.ttlMs) {
        return `expired ${nowMs - cmd.issuedAtMs - cmd.ttlMs} ms ago`;
      }
      return null;
    },
    NONCE: (cmd) => (this.nonces.has(cmd.keyId, cmd.nonce) ? "nonce already used (replay)" : null),
    ROLE: (cmd) =>
      canIssue(cmd.issuer.role, cmd.type) ? null : `${cmd.issuer.role} may not issue ${cmd.type}`,
    POLICY: (cmd, ctx) => {
      if (!ctx.policy) return null;
      const r = ctx.policy(cmd);
      return r.ok ? null : r.reason;
    },
  };

  verify(input: unknown, ctx: VerifyContext): Verification {
    this.nonces.prune(ctx.nowMs);
    const parsed = CommandEnvelope.safeParse(input);
    if (!parsed.success) {
      const detail = `malformed envelope: ${parsed.error.issues[0]?.message ?? "invalid"}`;
      return {
        accepted: false,
        reason: detail,
        checks: CHECK_NAMES.map((name, i) => ({
          name,
          status: i === 0 ? "FAIL" : "SKIPPED",
          detail: i === 0 ? detail : "",
        })),
      };
    }
    const cmd = parsed.data;
    const checks: CheckResult[] = [];
    let reason: string | undefined;
    for (const name of CHECK_NAMES) {
      if (reason !== undefined) {
        checks.push({ name, status: "SKIPPED", detail: "" });
        continue;
      }
      const failure = this.checks[name](cmd, ctx);
      if (failure === null) {
        checks.push({ name, status: "PASS", detail: "" });
      } else {
        reason = `${name}: ${failure}`;
        checks.push({ name, status: "FAIL", detail: failure });
      }
    }
    if (reason !== undefined) return { accepted: false, checks, reason };
    this.nonces.commit(cmd.keyId, cmd.nonce, cmd.issuedAtMs + cmd.ttlMs + this.clockSkewMs);
    return { accepted: true, checks };
  }
}
