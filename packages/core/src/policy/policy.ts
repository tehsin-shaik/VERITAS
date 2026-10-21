import type { Capability, CommandEnvelope, MissionState } from "@edr/protocol";
import { TRUST_THRESHOLDS } from "../trust/trust.js";

export type PolicyResult = { ok: true } | { ok: false; reason: string };

export interface PolicyContext {
  missionState: MissionState;
  capabilities: readonly Capability[];
  trust: number;
  waterL: number;
  altitudeM: number;
  distanceToIncidentM: number;
  incidentEnergized: boolean;
}

export const POLICY_LIMITS = {
  maxPumpLevel: 3,
  /** Only fine mist (level <= 2) on energized equipment; a jet can conduct. */
  maxPumpLevelEnergized: 2,
  minSprayDistanceM: 8,
  maxReleaseAltitudeM: 30,
  maxLoudspeakerDb: 100,
} as const;

const ACTUATION_STATES: MissionState[] = ["AWAITING_APPROVAL", "MITIGATING"];

const ok: PolicyResult = { ok: true };
const deny = (reason: string): PolicyResult => ({ ok: false, reason });

/** Safety rules applied on the drone, after identity and role checks pass. */
export function evaluatePolicy(
  cmd: Pick<CommandEnvelope, "type" | "params">,
  ctx: PolicyContext,
): PolicyResult {
  const has = (cap: Capability) => ctx.capabilities.includes(cap);
  const actuationGate = (): PolicyResult => {
    if (!ACTUATION_STATES.includes(ctx.missionState)) {
      return deny(`actuation not allowed in mission state ${ctx.missionState}`);
    }
    if (ctx.trust < TRUST_THRESHOLDS.actuation) {
      return deny(`drone trust ${Math.round(ctx.trust)} below ${TRUST_THRESHOLDS.actuation}`);
    }
    return ok;
  };

  switch (cmd.type) {
    case "PUMP_SET": {
      const level = cmd.params["level"];
      if (!has("WATER_MIST")) return deny("drone has no water-mist payload");
      if (typeof level !== "number" || !Number.isInteger(level)) {
        return deny("pump level must be an integer");
      }
      if (level < 0 || level > POLICY_LIMITS.maxPumpLevel)
        return deny(`pump level ${level} out of range`);
      if (level === 0) return ok;
      if (ctx.incidentEnergized && level > POLICY_LIMITS.maxPumpLevelEnergized) {
        return deny(`level ${level} not allowed on energized equipment`);
      }
      if (ctx.waterL <= 0) return deny("tank empty");
      if (ctx.distanceToIncidentM < POLICY_LIMITS.minSprayDistanceM) {
        return deny(`${ctx.distanceToIncidentM.toFixed(1)} m is inside minimum spray distance`);
      }
      return actuationGate();
    }
    case "PAYLOAD_RELEASE":
      if (!has("MEDICAL_PAYLOAD")) return deny("drone has no release payload");
      if (ctx.altitudeM > POLICY_LIMITS.maxReleaseAltitudeM) {
        return deny(`release altitude ${ctx.altitudeM.toFixed(0)} m above limit`);
      }
      return actuationGate();
    case "LOUDSPEAKER": {
      if (!has("LOUDSPEAKER")) return deny("drone has no loudspeaker");
      const db = cmd.params["db"];
      if (typeof db !== "number" || db > POLICY_LIMITS.maxLoudspeakerDb) {
        return deny(`loudspeaker level must be <= ${POLICY_LIMITS.maxLoudspeakerDb} dB`);
      }
      return ok;
    }
    case "STROBE":
      return has("STROBE") ? ok : deny("drone has no strobe");
    case "RTB":
    case "HOLD":
      return ok;
  }
}
