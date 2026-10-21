import { randomBytes } from "node:crypto";
import type { OperatorView } from "@edr/protocol";
import { CREW } from "@edr/core";

/**
 * Dev-only crew accounts. Each maps to a key enrolled in the mission engine; the private keys
 * stay in this process and the browser only ever holds a session token.
 */
export const ACCOUNTS: readonly OperatorView[] = CREW.map((c) => ({
  ...c,
  name: {
    INCIDENT_COMMANDER: "Incident Commander",
    OPERATOR: "Drone Operator",
    VIEWER: "Observer",
    SYSTEM: "System",
  }[c.role],
}));

export class Sessions {
  private readonly tokens = new Map<string, OperatorView>();

  login(operatorId: string): { token: string; operator: OperatorView } | null {
    const operator = ACCOUNTS.find((a) => a.id === operatorId);
    if (!operator) return null;
    const token = randomBytes(24).toString("hex");
    this.tokens.set(token, operator);
    return { token, operator };
  }

  resolve(authorization: string | undefined): OperatorView | null {
    const token = authorization?.match(/^Bearer ([0-9a-f]{48})$/)?.[1];
    return token ? (this.tokens.get(token) ?? null) : null;
  }
}
