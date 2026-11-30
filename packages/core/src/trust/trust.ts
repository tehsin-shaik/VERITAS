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
  GNSS_LEARNED_ANOMALY: 25,
  GNSS_STAT_ANOMALY: 25,
};

/** Points recovered per second for a penalty whose cause is gone or contained. */
export const TRUST_RECOVERY_PER_S = 2;

const DEFAULT_WEIGHT = 20;

interface Penalty {
  points: number;
  /** Largest weight charged in the current episode. */
  charged: number;
  /** A finding in the group is active, so the episode is still going. */
  open: boolean;
}

/** GNSS findings describe one thing (the fix can't be trusted), so they share one penalty. */
export const trustGroup = (kind: string): string => (kind.startsWith("GNSS_") ? "GNSS" : kind);

/**
 * Trust in a drone's data, 0-100. Findings in the same group form one episode while any of them
 * stays active; the episode costs the largest weight among its findings, not their sum. A
 * penalty only recovers while no finding is active or the group is contained (GNSS isolated).
 */
export class TrustScore {
  private readonly penalties = new Map<string, Penalty>();
  private activeKinds = new Set<string>();

  constructor(
    private readonly weights: Record<string, number> = TRUST_WEIGHTS,
    private readonly groupOf: (kind: string) => string = trustGroup,
  ) {}

  get value(): number {
    let lost = 0;
    for (const p of this.penalties.values()) lost += p.points;
    return Math.max(0, Math.min(100, 100 - lost));
  }

  /** Returns the finding kinds that became active this update. `contained` is asked per group. */
  update(
    activeKinds: Iterable<string>,
    dt: number,
    contained: (group: string) => boolean,
  ): string[] {
    const active = new Set(activeKinds);
    const started = [...active].filter((k) => !this.activeKinds.has(k));
    this.activeKinds = active;
    const activeGroups = new Set([...active].map(this.groupOf));
    for (const kind of started) {
      const group = this.groupOf(kind);
      const weight = this.weights[kind] ?? DEFAULT_WEIGHT;
      const p = this.penalties.get(group);
      if (!p || !p.open) {
        this.penalties.set(group, {
          points: (p?.points ?? 0) + weight,
          charged: weight,
          open: true,
        });
      } else if (weight > p.charged) {
        p.points += weight - p.charged;
        p.charged = weight;
      }
    }
    for (const [group, p] of this.penalties) {
      const isActive = activeGroups.has(group);
      const isContained = contained(group);
      p.open = isActive;
      if (!isActive || isContained) p.points = Math.max(0, p.points - TRUST_RECOVERY_PER_S * dt);
    }
    return started;
  }

  /** Immediate, non-recovering penalty (e.g. a forged message). */
  penalize(kind: string, points = this.weights[kind] ?? DEFAULT_WEIGHT): void {
    const group = this.groupOf(kind);
    const p = this.penalties.get(group);
    this.penalties.set(group, {
      points: (p?.points ?? 0) + points,
      charged: Math.max(p?.charged ?? 0, points),
      open: true,
    });
  }
}
