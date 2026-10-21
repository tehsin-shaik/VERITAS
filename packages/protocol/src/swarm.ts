import { z } from "zod";
import { Vec3 } from "./geo.js";

/** Periodic status a drone broadcasts to its peers. */
export const Heartbeat = z.object({
  droneId: z.string(),
  seq: z.number().int().nonnegative(),
  t: z.number().nonnegative(),
  /** Position the sender claims to be at. */
  pos: Vec3,
});
export type Heartbeat = z.infer<typeof Heartbeat>;

/** Heartbeat plus the sender's Ed25519 signature over its canonical form. */
export const SignedHeartbeat = z.object({
  hb: Heartbeat,
  keyId: z.string().min(1),
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});
export type SignedHeartbeat = z.infer<typeof SignedHeartbeat>;

export const SwarmConfig = z.object({
  heartbeatS: z.number().positive().default(1),
  /** Accusations from distinct trusted peers needed to quarantine a drone. */
  quorumK: z.number().int().min(2).default(2),
  /** Peer radio-ranging noise, 1 sigma. */
  rangeNoiseM: z.number().nonnegative().default(0.5),
  /** Peer direction-finding noise on the horizontal bearing, 1 sigma. */
  bearingNoiseDeg: z.number().nonnegative().default(0.5),
  /** Largest gap between a claimed position and the measured range before a peer objects. */
  toleranceM: z.number().positive().default(15),
  /** Observations older than this no longer count in a vote. */
  voteWindowS: z.number().positive().default(10),
  /** Heartbeats older than this are rejected as stale. */
  maxAgeS: z.number().positive().default(3),
});
export type SwarmConfig = z.infer<typeof SwarmConfig>;
