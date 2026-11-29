import { z } from "zod";
import { SwarmConfig } from "./swarm.js";
import { CommandParams, CommandType } from "./command.js";
import { Capability, DroneSpec } from "./drone.js";
import { Vec3 } from "./geo.js";

export const IncidentCategory = z.enum(["FIRE", "TRAFFIC", "MEDICAL"]);
export type IncidentCategory = z.infer<typeof IncidentCategory>;

export const IncidentSeverity = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export type IncidentSeverity = z.infer<typeof IncidentSeverity>;

export const Incident = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: IncidentCategory,
  severity: IncidentSeverity.default("MEDIUM"),
  /** Human-readable place description shown to operators. */
  location: z.string().default(""),
  assetName: z.string().min(1),
  energized: z.boolean().default(false),
  hazardRadiusM: z.number().positive(),
  position: Vec3,
  requiredCapabilities: z.array(Capability).min(1),
  /** Horizontal distance the responding drone holds from the incident. */
  standoffM: z.number().nonnegative().default(15),
});
export type Incident = z.infer<typeof Incident>;

/** A fixed site sensor whose reading ramps from baseline to peak. */
export const SensorCurve = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    unit: z.string(),
    baseline: z.number(),
    peak: z.number(),
    rampStartS: z.number().nonnegative(),
    rampEndS: z.number().nonnegative(),
    /** Reading at or above which the incident is declared. */
    alarmAt: z.number(),
    /** Reading at or below which the hazard counts as contained. */
    clearAt: z.number(),
  })
  .refine((s) => s.rampEndS > s.rampStartS, "rampEndS must be after rampStartS")
  .refine((s) => s.clearAt < s.alarmAt, "clearAt must be below alarmAt");
export type SensorCurve = z.infer<typeof SensorCurve>;

export const Mitigation = z
  .object({
    label: z.string().min(1),
    command: CommandType,
    params: CommandParams,
    /** Sensor readings decay toward baseline with this time constant once mitigation starts. */
    decayTauS: z.number().positive().optional(),
    /** Or the action completes after a fixed time. */
    durationS: z.number().positive().optional(),
    waterLps: z.number().nonnegative().default(0),
  })
  .refine(
    (m) => m.decayTauS !== undefined || m.durationS !== undefined,
    "set decayTauS or durationS",
  );
export type Mitigation = z.infer<typeof Mitigation>;

const target = { droneId: z.string().optional() };
/** A careful spoofer copies the natural spread of satellite signal strengths. */
const stealth = { stealth: z.boolean().optional() };

/** Noise of the backup navigation sensors. Unset fields keep the original model. */
export const SensorModel = z.object({
  /** Random-walk step of the IMU dead-reckoning error per frame (m). */
  imuWalkSdM: z.number().nonnegative().optional(),
  /** White noise on each visual-odometry fix (m). */
  voNoiseSdM: z.number().nonnegative().optional(),
  /** Visual-odometry drift as a fraction of distance flown (0.01 = 1 m per 100 m). */
  voDriftPerM: z.number().nonnegative().optional(),
});
export type SensorModel = z.infer<typeof SensorModel>;

export const AttackSpec = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("GNSS_JUMP"),
    ...target,
    afterDispatchS: z.number().nonnegative(),
    offset: Vec3,
    durationS: z.number().positive().default(60),
    ...stealth,
  }),
  z.object({
    kind: z.literal("GNSS_DRIFT"),
    ...target,
    afterDispatchS: z.number().nonnegative(),
    rateMps: z.number().positive(),
    /** Unit-free direction of the drag-off; normalised internally. */
    direction: Vec3,
    durationS: z.number().positive().default(60),
    ...stealth,
  }),
  z.object({
    kind: z.literal("TELEMETRY_FORGERY"),
    ...target,
    afterDispatchS: z.number().nonnegative(),
    batteryPct: z.number().min(0).max(100),
  }),
  z.object({
    kind: z.literal("ROGUE_PEER"),
    /** Identity the rogue claims in its heartbeats; it does not hold that drone's key. */
    claimsId: z.string(),
    afterDispatchS: z.number().nonnegative(),
    pos: Vec3,
  }),
  z.object({
    kind: z.literal("PEER_POSITION_LIE"),
    /** Enrolled drone that signs heartbeats claiming a false position. */
    droneId: z.string(),
    afterDispatchS: z.number().nonnegative(),
    offset: Vec3,
  }),
  z.object({
    kind: z.literal("FALSE_ACCUSER"),
    /** Enrolled drone that objects to every peer whatever it measures. */
    droneId: z.string(),
    afterDispatchS: z.number().nonnegative(),
  }),
  z.object({
    kind: z.literal("COMMAND_REPLAY"),
    afterApprovalS: z.number().nonnegative(),
  }),
  z.object({
    kind: z.literal("COMMAND_TAMPER"),
    afterApprovalS: z.number().nonnegative(),
    params: CommandParams,
  }),
]);
export type AttackSpec = z.infer<typeof AttackSpec>;

export const Scenario = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(1),
    seed: z.number().int().nonnegative(),
    tickHz: z.number().int().positive().default(10),
    maxDurationS: z.number().positive().default(240),
    timing: z
      .object({
        analysisS: z.number().nonnegative().default(2),
        assessS: z.number().nonnegative().default(3),
        approvalDelayS: z.number().nonnegative().default(4),
      })
      .prefault({}),
    incident: Incident,
    sensors: z.array(SensorCurve).min(1),
    drones: z.array(DroneSpec).min(1),
    mitigation: Mitigation,
    attacks: z.array(AttackSpec).default([]),
    /** Peer heartbeats and k-of-n quarantine; off unless set. */
    swarm: SwarmConfig.optional(),
    sensorModel: SensorModel.optional(),
  })
  .superRefine((s, ctx) => {
    const ids = new Set<string>();
    for (const d of s.drones) {
      if (ids.has(d.id)) ctx.addIssue({ code: "custom", message: `duplicate drone id ${d.id}` });
      ids.add(d.id);
    }
    for (const a of s.attacks) {
      if ("droneId" in a && a.droneId !== undefined && !ids.has(a.droneId)) {
        ctx.addIssue({ code: "custom", message: `attack targets unknown drone ${a.droneId}` });
      }
      if (a.kind === "ROGUE_PEER" && !ids.has(a.claimsId)) {
        ctx.addIssue({ code: "custom", message: `rogue peer claims unknown drone ${a.claimsId}` });
      }
    }
    if (s.swarm && s.drones.length < s.swarm.quorumK + 1) {
      ctx.addIssue({
        code: "custom",
        message: `swarm checks need at least ${s.swarm.quorumK + 1} drones for a ${s.swarm.quorumK}-of-n vote; this scenario has ${s.drones.length}`,
      });
    }
  });
export type Scenario = z.infer<typeof Scenario>;
export type ScenarioInput = z.input<typeof Scenario>;
