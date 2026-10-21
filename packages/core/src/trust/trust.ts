export const TRUST_THRESHOLDS = {
  /** Below this, no new dispatch. */
  dispatch: 80,
  /** Below this, payload actuation is blocked even with human approval. */
  actuation: 70,
  /** Below this, the drone is quarantined. */
  quarantine: 25,
} as const;

export const TRUST_WEIGHTS: Record<string, number> = {
  GNSS_POSITION_JUMP: 30,
  GNSS_SENSOR_DIVERGENCE: 25,
  GNSS_SIGNAL_ANOMALY: 10,
};

/** Points recovered per second for a penalty whose cause is gone or contained. */
export const TRUST_RECOVERY_PER_S = 2;

const DEFAULT_WEIGHT = 20;

interface Penalty {
  points: number;
  active: boolean;
}

/**
 * Trust in a drone's data, 0-100. Each new episode of a finding costs its weight once.
 * A penalty only recovers while its finding is inactive or contained (e.g. GNSS isolated).
 */
export class TrustScore {
  private readonly penalties = new Map<string, Penalty>();

  constructor(private readonly weights: Record<string, number> = TRUST_WEIGHTS) {}

  get value(): number {
    let lost = 0;
    for (const p of this.penalties.values()) lost += p.points;
    return Math.max(0, Math.min(100, 100 - lost));
  }

  /** Returns the finding kinds that started a new episode this update. */
  update(
    activeKinds: Iterable<string>,
    dt: number,
    contained: (kind: string) => boolean,
  ): string[] {
    const active = new Set(activeKinds);
    const started: string[] = [];
    for (const kind of active) {
      const p = this.penalties.get(kind);
      if (!p || !p.active) {
        const points = (p?.points ?? 0) + (this.weights[kind] ?? DEFAULT_WEIGHT);
        this.penalties.set(kind, { points, active: true });
        started.push(kind);
      }
    }
    for (const [kind, p] of this.penalties) {
      p.active = active.has(kind);
      if (!p.active || contained(kind))
        p.points = Math.max(0, p.points - TRUST_RECOVERY_PER_S * dt);
    }
    return started;
  }

  /** Immediate, non-recovering penalty (e.g. a forged message). */
  penalize(kind: string, points = this.weights[kind] ?? DEFAULT_WEIGHT): void {
    const p = this.penalties.get(kind);
    this.penalties.set(kind, { points: (p?.points ?? 0) + points, active: true });
  }
}
