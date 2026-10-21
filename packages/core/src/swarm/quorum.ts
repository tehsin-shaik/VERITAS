import type { Vec3 } from "@edr/protocol";
import { dist } from "../mission/vec.js";

/** What an observer measures about a peer: radio range and 3D direction of arrival. */
export interface PeerMeasurement {
  rangeM: number;
  /** Bearing in the x-y plane, radians from +x. */
  azimuthRad: number;
  /** Angle above the x-y plane, radians. */
  elevationRad: number;
}

/** Where the measurement places the peer, relative to the observer's own position. */
export function measuredPosition(observerPos: Vec3, m: PeerMeasurement): Vec3 {
  const h = m.rangeM * Math.cos(m.elevationRad);
  return {
    x: observerPos.x + h * Math.cos(m.azimuthRad),
    y: observerPos.y + h * Math.sin(m.azimuthRad),
    z: observerPos.z + m.rangeM * Math.sin(m.elevationRad),
  };
}

/**
 * Gap between a peer's claimed position and where this drone measures it. Range alone only
 * constrains a sphere, so a lie can slide along it unseen; azimuth and elevation pin the
 * direction in all three axes.
 */
export function claimError(observerPos: Vec3, claimedPos: Vec3, m: PeerMeasurement): number {
  return dist(claimedPos, measuredPosition(observerPos, m));
}

/** Lone accusations a drone must lose, against different peers, before it is discredited. */
export const DISCREDIT_AFTER = 2;

export interface QuorumOptions {
  k: number;
  windowS: number;
}

export interface Tally {
  accusers: string[];
  vouchers: string[];
}

export type QuorumDecision =
  | ({ kind: "QUARANTINE"; suspectId: string } & Tally)
  | {
      kind: "ACCUSATION_REJECTED";
      accuserId: string;
      suspectId: string;
      vouchers: string[];
      /** True once the accuser has lost DISCREDIT_AFTER such votes and stops counting. */
      discredited: boolean;
    };

/**
 * k-of-n peer vote, settled once per heartbeat round so every peer's latest report is in.
 * A drone is quarantined only when at least k distinct trusted peers object to its claims and
 * they outnumber the peers vouching for it, so one liar cannot remove an honest drone. A lone
 * accusation contradicted by k vouchers is not acted on; a drone that loses such votes against
 * DISCREDIT_AFTER different peers is discredited and its votes stop counting (the engine also
 * quarantines it). One lost vote is
 * not enough, because an honest peer can be the only one placed to see a small lie.
 */
export class QuorumLedger {
  private readonly seen = new Map<string, Map<string, { t: number; consistent: boolean }>>();
  private readonly discredited = new Set<string>();
  private readonly decided = new Set<string>();
  private readonly outvoted = new Map<string, Set<string>>();

  constructor(private readonly opts: QuorumOptions) {}

  isDiscredited(droneId: string): boolean {
    return this.discredited.has(droneId);
  }

  /** Records one peer's latest report on another drone. */
  observe(observerId: string, suspectId: string, consistent: boolean, t: number): void {
    if (observerId === suspectId) return;
    let bySuspect = this.seen.get(suspectId);
    if (!bySuspect) this.seen.set(suspectId, (bySuspect = new Map()));
    bySuspect.set(observerId, { t, consistent });
  }

  /** Decides the round; `trusted` are the drones whose votes count right now. */
  settle(t: number, trusted: ReadonlySet<string>): QuorumDecision[] {
    const out: QuorumDecision[] = [];
    const open = [...this.seen.keys()].filter((id) => !this.decided.has(id)).sort();
    for (const suspectId of open) {
      const { accusers, vouchers } = this.tally(suspectId, t, trusted);
      const accuserId = accusers[0];
      if (accuserId === undefined || accusers.length !== 1 || vouchers.length < this.opts.k)
        continue;
      let lost = this.outvoted.get(accuserId);
      if (!lost) this.outvoted.set(accuserId, (lost = new Set()));
      const first = !lost.has(suspectId);
      lost.add(suspectId);
      const discredited = lost.size >= DISCREDIT_AFTER;
      if (discredited) this.discredited.add(accuserId);
      if (first || discredited)
        out.push({ kind: "ACCUSATION_REJECTED", accuserId, suspectId, vouchers, discredited });
    }
    for (const suspectId of open) {
      const tally = this.tally(suspectId, t, trusted);
      if (tally.accusers.length >= this.opts.k && tally.accusers.length > tally.vouchers.length) {
        this.decided.add(suspectId);
        out.push({ kind: "QUARANTINE", suspectId, ...tally });
      }
    }
    return out;
  }

  tally(suspectId: string, t: number, trusted: ReadonlySet<string>): Tally {
    const accusers: string[] = [];
    const vouchers: string[] = [];
    for (const [id, o] of this.seen.get(suspectId) ?? []) {
      if (t - o.t > this.opts.windowS || !trusted.has(id) || this.discredited.has(id)) continue;
      (o.consistent ? vouchers : accusers).push(id);
    }
    return { accusers: accusers.sort(), vouchers: vouchers.sort() };
  }
}
