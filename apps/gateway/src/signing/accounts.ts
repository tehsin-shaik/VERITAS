import { randomBytes } from "node:crypto";
import type { OperatorView } from "@edr/protocol";
import { CREW } from "@edr/core";

/**
 * Dev-only crew accounts (no passwords). Each maps to a key enrolled in the mission engine; the
 * private keys stay in this process and the browser only ever holds a session token.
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

export const DEFAULT_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
/** Event-stream tickets are single use and short lived, so tokens never appear in URLs. */
export const TICKET_TTL_MS = 30_000;

interface Grant {
  operator: OperatorView;
  expiresAt: number;
}

export class Sessions {
  private readonly tokens = new Map<string, Grant>();
  private readonly tickets = new Map<string, Grant>();

  constructor(
    private readonly ttlMs = DEFAULT_TOKEN_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  login(operatorId: string): { token: string; operator: OperatorView; expiresAt: number } | null {
    const operator = ACCOUNTS.find((a) => a.id === operatorId);
    if (!operator) return null;
    this.prune();
    const token = randomBytes(24).toString("hex");
    const expiresAt = this.now() + this.ttlMs;
    this.tokens.set(token, { operator, expiresAt });
    return { token, operator, expiresAt };
  }

  resolve(authorization: string | undefined): OperatorView | null {
    const token = authorization?.match(/^Bearer ([0-9a-f]{48})$/)?.[1];
    return token ? this.take(this.tokens, token, false) : null;
  }

  logout(authorization: string | undefined): boolean {
    const token = authorization?.match(/^Bearer ([0-9a-f]{48})$/)?.[1];
    return token ? this.tokens.delete(token) : false;
  }

  ticket(operator: OperatorView): string {
    const ticket = randomBytes(16).toString("hex");
    this.tickets.set(ticket, { operator, expiresAt: this.now() + TICKET_TTL_MS });
    return ticket;
  }

  redeem(ticket: string | undefined): OperatorView | null {
    return ticket && /^[0-9a-f]{32}$/.test(ticket) ? this.take(this.tickets, ticket, true) : null;
  }

  private take(map: Map<string, Grant>, key: string, once: boolean): OperatorView | null {
    const g = map.get(key);
    if (!g) return null;
    if (once || g.expiresAt <= this.now()) map.delete(key);
    return g.expiresAt > this.now() ? g.operator : null;
  }

  private prune(): void {
    const t = this.now();
    for (const map of [this.tokens, this.tickets]) {
      for (const [k, g] of map) if (g.expiresAt <= t) map.delete(k);
    }
  }
}
