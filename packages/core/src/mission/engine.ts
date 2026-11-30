import type {
  AttackSpec,
  DroneSpec,
  EventKind,
  JsonValue,
  MissionEvent,
  MissionState,
  Role,
  Scenario,
  Severity,
  SwarmConfig,
  TelemetryFrame,
  Vec3,
} from "@edr/protocol";
import type { CommandEnvelope, CommandParams, CommandType, Verification } from "@edr/protocol";
import { gnssDisturbance, gnssWindow, isGnssAttack } from "../attacks/gnss.js";
import { AuditLog } from "../audit/audit.js";
import { KeyRing, keyPairFromSeed, type KeyPair } from "../commands/keys.js";
import { signCommand } from "../commands/sign.js";
import { signTelemetry, TelemetryVerifier } from "../commands/telemetry-auth.js";
import { CommandVerifier } from "../commands/verifier.js";
import { evaluatePolicy, type PolicyContext, type PolicyResult } from "../policy/policy.js";
import { canIssue } from "../policy/roles.js";
import { GnssMonitor, type Finding, type FindingKind } from "../detectors/gnss.js";
import { LearnedMonitor, StatMonitor, type LearnedModel } from "../detectors/learned.js";
import { LEARNED_MODEL } from "../detectors/learned-model.js";
import { TRUST_THRESHOLDS, TrustScore } from "../trust/trust.js";
import { SimClock } from "./clock.js";
import { rankDrones, type DispatchRank } from "./dispatch.js";
import { batteryDrainPct, flyToward, type Body } from "./kinematics.js";
import { Rng } from "./rng.js";
import { HeartbeatVerifier, signHeartbeat } from "../swarm/heartbeat.js";
import { QuorumLedger, claimError, type QuorumDecision } from "../swarm/quorum.js";
import { decayedValue, rampValue } from "./sensors.js";
import { MissionMachine } from "./state-machine.js";
import { TelemetrySynth } from "./telemetry.js";
import { add, dist, horizontalDist, len, normalize, scale, sub, vec } from "./vec.js";

export type DroneStatus = "READY" | "ASSIGNED" | "MAINTENANCE" | "QUARANTINED";

export interface DroneState {
  spec: DroneSpec;
  body: Body;
  batteryPct: number;
  waterL: number;
  trust: number;
  status: DroneStatus;
  airborne: boolean;
  lastFrame?: TelemetryFrame;
  synth: TelemetrySynth;
  /** Flight controller's position estimate; the controller never sees the true position. */
  nav: Vec3;
  gnssIsolated: boolean;
  monitor: GnssMonitor;
  learned: LearnedMonitor | StatMonitor | null;
  trustScore: TrustScore;
}

export interface Operator {
  id: string;
  role: Role;
}

/**
 * An external flight controller (PX4 SITL) flying some drones. The engine still decides where
 * each drone should go; the link only reports where the autopilot says the drone is.
 */
export interface FlightLink {
  /** Latest autopilot pose for the drone in site coordinates, or null to use the built-in model. */
  pose(droneId: string): { pos: Vec3; vel: Vec3 } | null;
  /** Why the autopilot can no longer be trusted to fly the task (link lost, failsafe), or null. */
  fault?(droneId: string): string | null;
}

export interface EngineOptions {
  /** Approve automatically after the scenario's approval delay (headless runs). Default true. */
  autoApprove?: boolean;
  /** Drones flown by an external autopilot instead of the built-in flight model. */
  flight?: FlightLink;
  /** Run detectors, trust scoring and navigation recovery. Off only for baseline comparisons. */
  defenses?: boolean;
  /** Which GNSS detector feeds trust. Default rules. */
  detector?: DetectorMode;
  /** Trained detector to use instead of the built-in one (held-out evaluation). */
  model?: LearnedModel;
  /** Finding kinds to ignore, for ablation runs. */
  disabledChecks?: readonly string[];
  /** Sees every accepted telemetry frame (used to collect training data). */
  onFrame?: (frame: TelemetryFrame) => void;
}

/**
 * rules: hand-set checks. tuned-rules: the same checks with the divergence limit calibrated on
 * clean runs. stat: a Gaussian score on the learned detector's input. learned: the autoencoder.
 * hybrid: rules plus the autoencoder.
 */
export type DetectorMode = "rules" | "tuned-rules" | "stat" | "learned" | "hybrid";

export interface SecuritySummary {
  attackStartS: number | null;
  firstDetectionS: number | null;
  detections: FindingKind[];
  minTrust: number;
  /** Largest gap between where the responder believed it was and where it really was. */
  maxNavErrorM: number;
  commandsRejected: number;
  telemetryRejected: number;
  heartbeatsRejected: number;
  accusationsRejected: number;
  swarmQuarantines: number;
}

export interface MissionResult {
  scenarioId: string;
  seed: number;
  outcome: MissionState;
  assignedDroneId: string | null;
  detectedAtS: number | null;
  closedAtS: number;
  responseTimeS: number | null;
  waterUsedL: number;
  security: SecuritySummary;
  /** Hash of the last audit record; equal heads mean identical runs. */
  auditHead: string;
  events: MissionEvent[];
}

/** Simulated crew enrolled at the ground station. Their private keys stand in for the gateway signer. */
export const CREW: readonly Operator[] = [
  { id: "ic-1", role: "INCIDENT_COMMANDER" },
  { id: "op-1", role: "OPERATOR" },
  { id: "obs-1", role: "VIEWER" },
];

export const COMMAND_TTL_MS = 10_000;
const FORGERY_BURST_FRAMES = 10;

const ARRIVAL_TOLERANCE_M = 2;
const STABLE_SPEED_MPS = 0.5;
/** Weight of each new position fix in the controller's estimate. */
const NAV_CORRECTION_GAIN = 0.05;
const SWARM_ATTACK_KINDS = new Set<string>(["ROGUE_PEER", "PEER_POSITION_LIE", "FALSE_ACCUSER"]);
const FLYING_STATES: MissionState[] = [
  "EN_ROUTE",
  "CYBER_ALERT",
  "NAV_RECOVERY",
  "ON_SCENE",
  "ASSESSING",
  "AWAITING_APPROVAL",
  "MITIGATING",
];
const ALERTABLE_STATES: MissionState[] = FLYING_STATES.filter((s) => s !== "CYBER_ALERT");

export class MissionEngine {
  readonly clock: SimClock;
  readonly machine = new MissionMachine();
  readonly events: MissionEvent[] = [];
  readonly drones = new Map<string, DroneState>();
  readonly sensorValues: Record<string, number> = {};
  assignedId: string | null = null;
  dispatchRanking: DispatchRank[] = [];
  waterUsedL = 0;

  protected readonly rng: Rng;
  protected phaseStartT = 0;
  protected detectedAtS: number | null = null;
  private mitigationStart: { t: number; values: Record<string, number> } | null = null;
  protected dispatchedAtS: number | null = null;
  private readonly autoApprove: boolean;
  readonly defenses: boolean;
  readonly detector: DetectorMode;
  private readonly disabledChecks: ReadonlySet<string>;
  /** When each GNSS attack first reached each drone, keyed `attackIndex:droneId`. */
  private readonly gnssCapturedAt = new Map<string, number>();
  private readonly onFrame: ((frame: TelemetryFrame) => void) | undefined;
  private readonly security: SecuritySummary = {
    attackStartS: null,
    firstDetectionS: null,
    detections: [],
    minTrust: 100,
    maxNavErrorM: 0,
    commandsRejected: 0,
    telemetryRejected: 0,
    heartbeatsRejected: 0,
    accusationsRejected: 0,
    swarmQuarantines: 0,
  };
  readonly audit = new AuditLog();
  readonly keyring = new KeyRing();
  private readonly operatorKeys = new Map<string, KeyPair>();
  private readonly droneKeys = new Map<string, KeyPair>();
  private readonly commandRng: Rng;
  private readonly attackerRng: Rng;
  private readonly verifier: CommandVerifier;
  private readonly telemetryVerifier: TelemetryVerifier;
  private lastAccepted: CommandEnvelope | null = null;
  private approvedAtS: number | null = null;
  private readonly firedAttacks = new Set<number>();
  private actuationBlockedLogged = false;
  private readonly swarm: SwarmConfig | null;
  readonly quorum: QuorumLedger | null;
  private readonly peerVerifiers = new Map<string, HeartbeatVerifier>();
  private readonly rangingRng: Rng;
  private readonly heartbeatSeq = new Map<string, number>();
  private readonly objections = new Set<string>();
  private readonly rejectedSenders = new Set<string>();
  private nextHeartbeatT = 0;
  private rogueKeys: KeyPair | undefined;
  private readonly flight: FlightLink | null;

  constructor(
    readonly scenario: Scenario,
    options: EngineOptions = {},
  ) {
    this.autoApprove = options.autoApprove ?? true;
    this.defenses = options.defenses ?? true;
    this.detector = options.detector ?? "rules";
    const model = options.model ?? LEARNED_MODEL;
    this.disabledChecks = new Set(options.disabledChecks ?? []);
    this.onFrame = options.onFrame;
    this.flight = options.flight ?? null;
    this.clock = new SimClock(scenario.tickHz);
    this.rng = new Rng(scenario.seed);
    this.commandRng = this.rng.fork("commands");
    this.attackerRng = this.rng.fork("attacker");
    for (const op of CREW) {
      const keys = keyPairFromSeed(this.rng.fork(`key:${op.id}`).hex(32));
      this.operatorKeys.set(op.id, keys);
      this.keyring.add({
        keyId: `key-${op.id}`,
        ownerId: op.id,
        role: op.role,
        publicKey: keys.publicKey,
      });
    }
    for (const spec of scenario.drones) {
      const keys = keyPairFromSeed(this.rng.fork(`key:${spec.id}`).hex(32));
      this.droneKeys.set(spec.id, keys);
      this.keyring.add({
        keyId: `key-${spec.id}`,
        ownerId: spec.id,
        role: "SYSTEM",
        publicKey: keys.publicKey,
      });
    }
    this.verifier = new CommandVerifier(this.keyring);
    this.telemetryVerifier = new TelemetryVerifier(this.keyring);
    for (const spec of scenario.drones) {
      this.drones.set(spec.id, {
        spec,
        body: { pos: spec.home, vel: vec(0, 0, 0) },
        batteryPct: spec.batteryPct,
        waterL: spec.waterL,
        trust: 100,
        status: spec.attestation === "VALID" ? "READY" : "MAINTENANCE",
        airborne: false,
        synth: new TelemetrySynth(
          spec.id,
          this.rng.fork(`telemetry:${spec.id}`),
          scenario.sensorModel,
        ),
        nav: spec.home,
        gnssIsolated: false,
        monitor: new GnssMonitor(
          spec.maxSpeedMps,
          this.detector === "tuned-rules" && model.divergenceM !== undefined
            ? { divergenceM: model.divergenceM }
            : {},
        ),
        learned:
          this.detector === "learned" || this.detector === "hybrid"
            ? new LearnedMonitor(model)
            : this.detector === "stat"
              ? new StatMonitor(model)
              : null,
        trustScore: new TrustScore(),
      });
    }
    for (const s of scenario.sensors) this.sensorValues[s.id] = s.baseline;
    this.swarm = scenario.swarm ?? null;
    this.rangingRng = this.rng.fork("ranging");
    this.quorum = this.swarm
      ? new QuorumLedger({ k: this.swarm.quorumK, windowS: this.swarm.voteWindowS })
      : null;
    for (const spec of scenario.drones) {
      if (this.swarm)
        this.peerVerifiers.set(spec.id, new HeartbeatVerifier(this.keyring, this.swarm.maxAgeS));
    }
    this.emit("SYSTEM", "INFO", "SCENARIO_START", scenario.title, {
      scenarioId: scenario.id,
      seed: scenario.seed,
    });
  }

  get t(): number {
    return this.clock.t;
  }

  get state(): MissionState {
    return this.machine.state;
  }

  get assigned(): DroneState | null {
    return this.assignedId ? (this.drones.get(this.assignedId) ?? null) : null;
  }

  emit(
    kind: EventKind,
    severity: Severity,
    type: string,
    text: string,
    data?: { [key: string]: JsonValue },
  ): MissionEvent {
    const event: MissionEvent = {
      seq: this.events.length,
      t: round(this.t, 3),
      kind,
      severity,
      type,
      text,
    };
    if (data !== undefined) event.data = data;
    this.events.push(event);
    this.audit.append(event);
    return event;
  }

  protected enter(to: MissionState, reason: string): void {
    const from = this.machine.state;
    this.machine.go(to, this.t, reason);
    this.phaseStartT = this.t;
    const severity: Severity = to === "RESOLVED" ? "OK" : to === "ABORTED" ? "CRIT" : "INFO";
    this.emit("MISSION", severity, "STATE", `${from} -> ${to}: ${reason}`, { from, to });
  }

  protected inPhaseFor(seconds: number): boolean {
    return this.t - this.phaseStartT >= seconds - 1e-9;
  }

  run(): MissionResult {
    while (!this.machine.terminal && this.t < this.scenario.maxDurationS) this.step();
    if (!this.machine.terminal) this.abort("mission time limit reached");
    return this.result();
  }

  step(): void {
    if (this.machine.terminal) return;
    this.clock.advance();
    this.updateSensors();
    this.updateDrones();
    this.exchangeHeartbeats();
    this.injectCommandAttacks();
    this.advanceMission();
  }

  approve(operator: Operator): boolean {
    if (this.state !== "AWAITING_APPROVAL") return false;
    const drone = this.assigned;
    if (this.defenses && drone && drone.trust < TRUST_THRESHOLDS.actuation) {
      if (!this.actuationBlockedLogged) {
        this.actuationBlockedLogged = true;
        this.emit(
          "SECURITY",
          "WARN",
          "ACTUATION_BLOCKED",
          `${drone.spec.id} trust ${Math.round(drone.trust)} below actuation threshold ${TRUST_THRESHOLDS.actuation}`,
          { droneId: drone.spec.id, trust: Math.round(drone.trust), operator: operator.id },
        );
      }
      return false;
    }
    this.actuationBlockedLogged = false;
    const m = this.scenario.mitigation;
    this.emit("OPERATOR", "INFO", "ACTUATION_AUTHORIZED", m.label, {
      operator: operator.id,
      role: operator.role,
    });
    const envelope = this.issueCommand(operator, m.command, m.params);
    if (!this.submitCommand(envelope).accepted) return false;
    this.lastAccepted = envelope;
    this.approvedAtS = round(this.t, 3);
    this.startMitigation();
    return true;
  }

  /** Ground-station signer: builds and signs a command with the operator's enrolled key. */
  issueCommand(
    operator: Operator,
    type: CommandType,
    params: CommandParams,
    droneId: string = this.assignedId ?? "none",
  ): CommandEnvelope {
    const keys = this.operatorKeys.get(operator.id) ?? keyPairFromSeed(this.commandRng.hex(32));
    return signCommand(
      {
        id: `cmd-${this.commandRng.hex(4)}`,
        droneId,
        type,
        params,
        issuer: { id: operator.id, role: operator.role },
        nonce: this.commandRng.hex(12),
        issuedAtMs: this.nowMs,
        ttlMs: COMMAND_TTL_MS,
        keyId: `key-${operator.id}`,
      },
      keys.privateKey,
    );
  }

  /** Drone-side verification of a received command, with the safety policy for its current state. */
  submitCommand(envelope: unknown): Verification {
    const droneId = (envelope as { droneId?: unknown } | null)?.droneId;
    const drone = typeof droneId === "string" ? this.drones.get(droneId) : undefined;
    const verification = this.verifier.verify(envelope, {
      nowMs: this.nowMs,
      policy: (cmd) =>
        drone
          ? evaluatePolicy(cmd, this.policyContext(drone))
          : { ok: false, reason: `unknown drone ${String(droneId)}` },
    });
    const checks = verification.checks.map((c) => ({
      name: c.name,
      status: c.status,
      detail: c.detail,
    }));
    const cmd = envelope as Partial<CommandEnvelope>;
    const data = { commandId: String(cmd.id), type: String(cmd.type), checks };
    if (verification.accepted) {
      this.emit(
        "SECURITY",
        "OK",
        "COMMAND_ACCEPTED",
        `${String(cmd.type)} accepted by ${String(droneId)}`,
        data,
      );
    } else {
      this.security.commandsRejected += 1;
      this.emit(
        "SECURITY",
        "CRIT",
        "COMMAND_REJECTED",
        `${String(cmd.type)} rejected: ${verification.reason}`,
        data,
      );
    }
    return verification;
  }

  private policyContext(drone: DroneState): PolicyContext {
    const inc = this.scenario.incident;
    return {
      missionState: this.state,
      capabilities: drone.spec.capabilities,
      trust: drone.trust,
      waterL: drone.waterL,
      altitudeM: drone.body.pos.z,
      distanceToIncidentM: dist(drone.body.pos, inc.position),
      incidentEnergized: inc.energized,
    };
  }

  /**
   * Safety policy for a command that is only being proposed (e.g. by an AI advisor).
   * Nothing is signed or sent; the result is for display next to the suggestion.
   */
  previewPolicy(
    type: CommandType,
    params: CommandParams,
    droneId: string | null = this.assignedId,
  ): PolicyResult {
    const drone = droneId ? this.drones.get(droneId) : undefined;
    if (!drone) return { ok: false, reason: "no responder assigned" };
    if (!canIssue("INCIDENT_COMMANDER", type)) {
      return { ok: false, reason: `${type} cannot be issued by the incident commander` };
    }
    return evaluatePolicy({ type, params }, this.policyContext(drone));
  }

  /**
   * Log advisory output (AI or rule-based) so the audit chain shows what the operator saw.
   * Advisory events never change mission state; nothing is logged once the mission is closed.
   */
  recordAdvice(text: string, data: { [key: string]: JsonValue }): MissionEvent | null {
    if (this.machine.terminal) return null;
    return this.emit("ANALYSIS", "INFO", "AI_ADVICE", text, data);
  }

  private get nowMs(): number {
    return Math.round(this.t * 1000);
  }

  private injectCommandAttacks(): void {
    if (this.approvedAtS === null || !this.lastAccepted) return;
    this.scenario.attacks.forEach((attack, i) => {
      if (attack.kind !== "COMMAND_REPLAY" && attack.kind !== "COMMAND_TAMPER") return;
      if (this.firedAttacks.has(i) || this.t < this.approvedAtS! + attack.afterApprovalS - 1e-9)
        return;
      this.firedAttacks.add(i);
      const captured = this.lastAccepted!;
      const injected =
        attack.kind === "COMMAND_REPLAY" ? captured : { ...captured, params: attack.params };
      this.emit(
        "SECURITY",
        "WARN",
        "COMMAND_INJECTED",
        `link attacker sent ${attack.kind.toLowerCase()} of ${captured.id}`,
        {
          attack: attack.kind,
        },
      );
      this.security.attackStartS ??= round(this.t, 3);
      if (this.submitCommand(injected).accepted) {
        this.emit("SECURITY", "CRIT", "ATTACK_SUCCEEDED", `${attack.kind} was accepted`);
      } else {
        this.security.firstDetectionS ??= round(this.t, 3);
      }
    });
  }

  /** Operator-ordered quarantine; same path as a trust-driven one (task reassigned if needed). */
  quarantineDrone(droneId: string, operator: Operator): boolean {
    const drone = this.drones.get(droneId);
    if (!drone || drone.status === "QUARANTINED") return false;
    this.emit("OPERATOR", "WARN", "QUARANTINE_ORDERED", `${operator.id} quarantined ${droneId}`, {
      operator: operator.id,
      droneId,
    });
    this.quarantine(drone);
    return true;
  }

  abort(reason: string): void {
    if (this.machine.terminal) return;
    this.enter("ABORTED", reason);
  }

  result(): MissionResult {
    const closedAtS = round(this.t, 3);
    return {
      scenarioId: this.scenario.id,
      seed: this.scenario.seed,
      outcome: this.state,
      assignedDroneId: this.assignedId,
      detectedAtS: this.detectedAtS,
      closedAtS,
      responseTimeS:
        this.state === "RESOLVED" && this.detectedAtS !== null
          ? round(closedAtS - this.detectedAtS, 3)
          : null,
      waterUsedL: round(this.waterUsedL, 2),
      security: {
        ...this.security,
        minTrust: round(this.security.minTrust, 1),
        maxNavErrorM: round(this.security.maxNavErrorM, 1),
      },
      auditHead: this.audit.head,
      events: this.events,
    };
  }

  /** Where the responder holds: standoff distance from the incident, on the side it approaches from. */
  standoffPoint(drone: DroneState): Vec3 {
    const inc = this.scenario.incident;
    const fromIncident = normalize(
      vec(drone.spec.home.x - inc.position.x, drone.spec.home.y - inc.position.y, 0),
    );
    const p = add(inc.position, scale(fromIncident, inc.standoffM));
    return vec(p.x, p.y, drone.spec.cruiseAltM);
  }

  /** Position the flight controller believes the drone is at. */
  protected navEstimate(drone: DroneState): Vec3 {
    return drone.nav;
  }

  /**
   * Waypoints still ahead of a drone: its station at the incident, then the return to its pad.
   * Empty when the drone has no task.
   */
  plannedRoute(droneId: string): Vec3[] {
    const drone = this.drones.get(droneId);
    if (!drone || !this.flightTarget(drone)) return [];
    const station = this.standoffPoint(drone);
    const home = drone.spec.home;
    return [station, vec(home.x, home.y, drone.spec.cruiseAltM), home];
  }

  /** Where the core wants a drone to fly now; null when it has no task in flight. */
  targetFor(droneId: string): Vec3 | null {
    const drone = this.drones.get(droneId);
    return drone ? this.flightTarget(drone) : null;
  }

  protected flightTarget(drone: DroneState): Vec3 | null {
    if (drone.spec.id !== this.assignedId) return null;
    return FLYING_STATES.includes(this.state) ? this.standoffPoint(drone) : null;
  }

  protected frameFor(drone: DroneState): TelemetryFrame {
    let disturbance;
    if (this.dispatchedAtS !== null) {
      for (const attack of this.scenario.attacks.filter(isGnssAttack)) {
        if ((attack.droneId ?? this.assignedId) !== drone.spec.id) continue;
        const [start, end] = gnssWindow(attack, this.dispatchedAtS);
        const key = `${this.scenario.attacks.indexOf(attack)}:${drone.spec.id}`;
        if (this.t >= start - 1e-9 && this.t < end && !this.gnssCapturedAt.has(key))
          this.gnssCapturedAt.set(key, this.t);
        disturbance =
          gnssDisturbance(attack, this.dispatchedAtS, this.t, this.gnssCapturedAt.get(key)) ??
          disturbance;
        if (disturbance && this.security.attackStartS === null) {
          this.security.attackStartS = round(this.t, 3);
        }
      }
    }
    return drone.synth.frame(this.t, drone.body, drone.batteryPct, disturbance);
  }

  private signFrame(drone: DroneState, frame: TelemetryFrame) {
    const keys = this.droneKeys.get(drone.spec.id)!;
    return signTelemetry(frame, `key-${drone.spec.id}`, keys.privateKey);
  }

  /** Ground station only acts on frames that verify against the drone's enrolled key. */
  private receiveTelemetry(drone: DroneState, signed: unknown): boolean {
    const verdict = this.telemetryVerifier.verify(signed);
    if (!verdict.ok) {
      this.security.telemetryRejected += 1;
      if (
        this.security.telemetryRejected === 1 ||
        this.security.telemetryRejected % FORGERY_BURST_FRAMES === 0
      ) {
        this.emit(
          "SECURITY",
          "CRIT",
          "TELEMETRY_REJECTED",
          `frame claiming ${drone.spec.id} rejected: ${verdict.reason}`,
          {
            droneId: drone.spec.id,
            rejected: this.security.telemetryRejected,
          },
        );
      }
      return false;
    }
    drone.lastFrame = verdict.frame;
    this.onTelemetry(drone, verdict.frame);
    return true;
  }

  /** Attacker on the link sends frames for the drone with a key that is not enrolled. */
  private injectForgedTelemetry(drone: DroneState, genuine: TelemetryFrame): void {
    if (this.dispatchedAtS === null) return;
    for (const attack of this.scenario.attacks) {
      if (attack.kind !== "TELEMETRY_FORGERY") continue;
      if ((attack.droneId ?? this.assignedId) !== drone.spec.id) continue;
      const start = this.dispatchedAtS + attack.afterDispatchS;
      if (
        this.t < start - 1e-9 ||
        this.t >= start + FORGERY_BURST_FRAMES / this.scenario.tickHz - 1e-9
      )
        continue;
      this.security.attackStartS ??= round(this.t, 3);
      const forged = { ...genuine, seq: genuine.seq + 1000, batteryPct: attack.batteryPct };
      const attackerKey = keyPairFromSeed(this.attackerRng.hex(32)).privateKey;
      if (
        this.receiveTelemetry(drone, signTelemetry(forged, `key-${drone.spec.id}`, attackerKey))
      ) {
        this.emit("SECURITY", "CRIT", "ATTACK_SUCCEEDED", "forged telemetry was accepted");
      } else {
        this.security.firstDetectionS ??= round(this.t, 3);
      }
    }
  }

  protected onTelemetry(drone: DroneState, frame: TelemetryFrame): void {
    this.onFrame?.(frame);
    if (this.defenses) {
      const findings = [
        ...(this.detector === "learned" || this.detector === "stat"
          ? []
          : drone.monitor.check(frame)),
        ...(drone.learned?.check(frame) ?? []),
      ].filter((f) => !this.disabledChecks.has(f.kind));
      const started = drone.trustScore.update(
        findings.map((f) => f.kind),
        this.clock.dt,
        (group) => group === "GNSS" && drone.gnssIsolated,
      );
      for (const f of findings.filter((f) => started.includes(f.kind))) this.onFinding(drone, f);
      this.setTrust(drone, drone.trustScore.value);
    }
    const fix = drone.gnssIsolated ? frame.vo : frame.gnss;
    drone.nav = add(drone.nav, scale(sub(fix, drone.nav), NAV_CORRECTION_GAIN));
    if (drone.spec.id === this.assignedId) {
      this.security.maxNavErrorM = Math.max(
        this.security.maxNavErrorM,
        dist(drone.nav, drone.body.pos),
      );
    }
  }

  protected setTrust(drone: DroneState, value: number): void {
    const band = (v: number) =>
      v < TRUST_THRESHOLDS.quarantine
        ? "QUARANTINE"
        : v < TRUST_THRESHOLDS.actuation
          ? "NO_ACTUATION"
          : v < TRUST_THRESHOLDS.dispatch
            ? "NO_DISPATCH"
            : "NOMINAL";
    const before = band(drone.trust);
    drone.trust = value;
    if (drone.spec.id === this.assignedId) {
      this.security.minTrust = Math.min(this.security.minTrust, value);
    }
    const after = band(value);
    if (before !== after) {
      this.emit(
        "SECURITY",
        after === "NOMINAL" ? "OK" : "WARN",
        "TRUST_BAND",
        `${drone.spec.id} trust ${Math.round(value)}: ${after}`,
        { droneId: drone.spec.id, trust: Math.round(value), band: after },
      );
    }
    if (after === "QUARANTINE" && drone.status !== "QUARANTINED") this.quarantine(drone);
  }

  private onFinding(drone: DroneState, finding: Finding): void {
    if (this.security.firstDetectionS === null) this.security.firstDetectionS = round(this.t, 3);
    if (!this.security.detections.includes(finding.kind))
      this.security.detections.push(finding.kind);
    this.emit("SECURITY", "WARN", finding.kind, `${drone.spec.id}: ${finding.detail}`, {
      droneId: drone.spec.id,
      ...finding.evidence,
    });
    if (drone.gnssIsolated) return;
    drone.gnssIsolated = true;
    this.emit(
      "SECURITY",
      "CRIT",
      "GNSS_ISOLATED",
      `${drone.spec.id}: GNSS excluded from navigation; using visual odometry and IMU`,
      { droneId: drone.spec.id, cause: finding.kind },
    );
    if (drone.spec.id === this.assignedId && ALERTABLE_STATES.includes(this.state)) {
      this.enter("CYBER_ALERT", `suspected GNSS spoofing on ${drone.spec.id}`);
    }
  }

  protected quarantine(drone: DroneState, reason = `trust ${Math.round(drone.trust)}`): void {
    drone.status = "QUARANTINED";
    this.emit("SECURITY", "CRIT", "DRONE_QUARANTINED", `${drone.spec.id} quarantined: ${reason}`, {
      droneId: drone.spec.id,
    });
    if (drone.spec.id === this.assignedId && this.machine.can("QUARANTINED")) {
      this.assignedId = null;
      this.enter("QUARANTINED", `${drone.spec.id} no longer trusted`);
    }
  }

  /** Position a drone puts in its heartbeat; an honest drone reports its navigation estimate. */
  protected heartbeatClaim(drone: DroneState): Vec3 {
    for (const a of this.activeAttacks()) {
      if (a.kind === "PEER_POSITION_LIE" && a.droneId === drone.spec.id)
        return add(drone.nav, a.offset);
    }
    return drone.nav;
  }

  private activeAttacks(): AttackSpec[] {
    const d = this.dispatchedAtS;
    if (d === null) return [];
    return this.scenario.attacks.filter(
      (a) => "afterDispatchS" in a && this.t >= d + a.afterDispatchS - 1e-9,
    );
  }

  /** A rogue transmitter without any enrolled key broadcasts heartbeats under a fleet identity. */
  private injectRoguePeers(peers: DroneState[]): void {
    for (const a of this.activeAttacks()) {
      if (a.kind !== "ROGUE_PEER") continue;
      this.rogueKeys ??= keyPairFromSeed(this.rng.fork("rogue-peer").hex(32));
      const hb = {
        droneId: a.claimsId,
        seq: (this.heartbeatSeq.get(a.claimsId) ?? 0) + 1,
        t: round(this.t, 3),
        pos: a.pos,
      };
      const forged = signHeartbeat(hb, `key-${a.claimsId}`, this.rogueKeys.privateKey);
      for (const observer of peers) {
        const verdict = this.peerVerifiers.get(observer.spec.id)!.verify(forged, this.t);
        if (verdict.ok) continue;
        this.security.heartbeatsRejected += 1;
        const key = `rogue:${a.claimsId}`;
        if (this.rejectedSenders.has(key)) continue;
        this.rejectedSenders.add(key);
        this.security.firstDetectionS ??= round(this.t, 3);
        this.emit(
          "SECURITY",
          "CRIT",
          "HEARTBEAT_REJECTED",
          `${observer.spec.id} rejected a heartbeat claiming ${a.claimsId}: ${verdict.reason}`,
          { observerId: observer.spec.id, droneId: a.claimsId },
        );
      }
    }
  }

  /**
   * Position error an observer tells the swarm about a peer; an honest drone reports what it
   * measured, a false accuser claims a gap well past the tolerance.
   */
  protected peerReport(observer: DroneState, _sender: DroneState, measuredErrorM: number): number {
    const lying = this.activeAttacks().some(
      (a) => a.kind === "FALSE_ACCUSER" && a.droneId === observer.spec.id,
    );
    return lying ? Math.max(measuredErrorM, 4 * (this.swarm?.toleranceM ?? 0)) : measuredErrorM;
  }

  /** Signed peer heartbeats, each checked against measured range and direction, feeding the k-of-n vote. */
  private exchangeHeartbeats(): void {
    const cfg = this.swarm;
    const quorum = this.quorum;
    if (!cfg || !quorum || !this.defenses || this.t < this.nextHeartbeatT - 1e-9) return;
    this.nextHeartbeatT += cfg.heartbeatS;
    if (this.activeAttacks().some((a) => SWARM_ATTACK_KINDS.has(a.kind)))
      this.security.attackStartS ??= round(this.t, 3);
    const peers = [...this.drones.values()].filter((d) => d.status !== "QUARANTINED");
    const trusted = new Set(peers.map((d) => d.spec.id).filter((id) => !quorum.isDiscredited(id)));
    for (const sender of peers) {
      const id = sender.spec.id;
      const seq = (this.heartbeatSeq.get(id) ?? -1) + 1;
      this.heartbeatSeq.set(id, seq);
      const hb = { droneId: id, seq, t: round(this.t, 3), pos: this.heartbeatClaim(sender) };
      const signed = signHeartbeat(hb, `key-${id}`, this.droneKeys.get(id)!.privateKey);
      for (const observer of peers) {
        if (observer === sender || observer.status === "QUARANTINED") continue;
        this.checkPeer(observer, sender, signed, cfg, quorum, trusted);
      }
    }
    this.injectRoguePeers(peers);
    for (const d of quorum.settle(this.t, trusted)) this.onQuorum(d, cfg, trusted);
  }

  private checkPeer(
    observer: DroneState,
    sender: DroneState,
    signed: unknown,
    cfg: SwarmConfig,
    quorum: QuorumLedger,
    trusted: ReadonlySet<string>,
  ): void {
    const oid = observer.spec.id;
    const sid = sender.spec.id;
    const verdict = this.peerVerifiers.get(oid)!.verify(signed, this.t);
    if (!verdict.ok) {
      this.security.heartbeatsRejected += 1;
      if (!this.rejectedSenders.has(sid)) {
        this.rejectedSenders.add(sid);
        this.security.firstDetectionS ??= round(this.t, 3);
        this.emit(
          "SECURITY",
          "CRIT",
          "HEARTBEAT_REJECTED",
          `${oid} rejected a heartbeat claiming ${sid}: ${verdict.reason}`,
          { observerId: oid, droneId: sid },
        );
      }
      return;
    }
    const rel = sub(sender.body.pos, observer.body.pos);
    const bearingSigma = (cfg.bearingNoiseDeg * Math.PI) / 180;
    const measured = {
      rangeM: dist(observer.body.pos, sender.body.pos) + this.rangingRng.normal(0, cfg.rangeNoiseM),
      azimuthRad: Math.atan2(rel.y, rel.x) + this.rangingRng.normal(0, bearingSigma),
      elevationRad:
        Math.atan2(rel.z, Math.hypot(rel.x, rel.y)) + this.rangingRng.normal(0, bearingSigma),
    };
    const errorM = this.peerReport(
      observer,
      sender,
      claimError(observer.nav, verdict.hb.pos, measured),
    );
    const consistent = errorM <= cfg.toleranceM;
    const pair = `${oid}>${sid}`;
    if (!consistent && trusted.has(oid) && !this.objections.has(pair)) {
      this.objections.add(pair);
      this.security.firstDetectionS ??= round(this.t, 3);
      this.emit(
        "SECURITY",
        "WARN",
        "PEER_OBJECTION",
        `${oid}: ${sid} claims a position ${Math.round(errorM)} m from where it is measured`,
        { observerId: oid, droneId: sid, errorM: round(errorM, 1) },
      );
    }
    quorum.observe(oid, sid, consistent, this.t);
  }

  private onQuorum(d: QuorumDecision, cfg: SwarmConfig, trusted: ReadonlySet<string>): void {
    if (d.kind === "ACCUSATION_REJECTED") {
      this.security.accusationsRejected += 1;
      this.security.firstDetectionS ??= round(this.t, 3);
      const accuser = this.drones.get(d.accuserId);
      const quarantine = d.discredited && accuser !== undefined && accuser.status !== "QUARANTINED";
      const outcome = d.discredited
        ? `${d.accuserId} is discredited: its votes no longer count${quarantine ? " and it is quarantined" : ""}`
        : "not acted on";
      this.emit(
        "SECURITY",
        "WARN",
        "ACCUSATION_REJECTED",
        `${d.accuserId}'s objection to ${d.suspectId} is contradicted by ${d.vouchers.join(", ")}; ${outcome}`,
        {
          droneId: d.accuserId,
          suspectId: d.suspectId,
          vouchers: d.vouchers,
          discredited: d.discredited,
          quarantined: quarantine,
        },
      );
      if (quarantine) this.quarantine(accuser, "discredited by peer vote");
      return;
    }
    const suspect = this.drones.get(d.suspectId);
    if (!suspect || suspect.status === "QUARANTINED") return;
    this.security.swarmQuarantines += 1;
    this.emit(
      "SECURITY",
      "CRIT",
      "SWARM_QUORUM",
      `${d.accusers.length} of ${[...trusted].filter((id) => id !== d.suspectId).length} peers (${d.accusers.join(", ")}) voted to quarantine ${d.suspectId}`,
      { droneId: d.suspectId, accusers: d.accusers, vouchers: d.vouchers, k: cfg.quorumK },
    );
    this.quarantine(suspect, `peer vote ${d.accusers.length} against, ${d.vouchers.length} for`);
  }

  private updateSensors(): void {
    const m = this.scenario.mitigation;
    for (const s of this.scenario.sensors) {
      if (this.mitigationStart && m.decayTauS !== undefined) {
        const v0 = this.mitigationStart.values[s.id] ?? s.peak;
        this.sensorValues[s.id] = decayedValue(s, v0, this.mitigationStart.t, this.t, m.decayTauS);
      } else if (!this.mitigationStart) {
        this.sensorValues[s.id] = rampValue(s, this.t);
      }
    }
  }

  private updateDrones(): void {
    const dt = this.clock.dt;
    for (const drone of this.drones.values()) {
      const target = this.flightTarget(drone);
      const external = this.flight?.pose(drone.spec.id) ?? null;
      if (external) {
        // The autopilot flies on its own sensors, so its estimate is the drone's position here.
        drone.airborne = drone.airborne || target !== null || external.pos.z > 1;
        drone.body = { pos: external.pos, vel: external.vel };
        drone.nav = external.pos;
        const fault = this.flight?.fault?.(drone.spec.id) ?? null;
        if (fault && drone.status !== "QUARANTINED" && !this.machine.terminal) {
          this.quarantine(drone, `autopilot fault: ${fault}`);
        }
      } else if (target) {
        drone.airborne = true;
        // The controller steers from its own position estimate; the error carries into the true body.
        const estimate = this.navEstimate(drone);
        const believed = flyToward({ pos: estimate, vel: drone.body.vel }, target, drone.spec, dt);
        drone.body = { pos: add(drone.body.pos, sub(believed.pos, estimate)), vel: believed.vel };
        drone.nav = believed.pos;
      } else if (drone.airborne) {
        const before = drone.body.pos;
        drone.body = flyToward(drone.body, drone.body.pos, drone.spec, dt);
        drone.nav = add(drone.nav, sub(drone.body.pos, before));
      }
      drone.batteryPct = Math.max(
        0,
        drone.batteryPct - batteryDrainPct(len(drone.body.vel), dt, drone.airborne),
      );
      const frame = this.frameFor(drone);
      this.receiveTelemetry(drone, this.signFrame(drone, frame));
      this.injectForgedTelemetry(drone, frame);
    }
  }

  protected advanceMission(): void {
    const timing = this.scenario.timing;
    switch (this.state) {
      case "IDLE":
        this.checkDetection();
        break;
      case "DETECTED":
        this.enter("ANALYZING", "assessing sensor evidence");
        break;
      case "ANALYZING":
        if (this.inPhaseFor(timing.analysisS)) this.rankAndPrepare();
        break;
      case "DISPATCH_READY":
        this.dispatchBest();
        break;
      case "DISPATCHED":
        this.enter("EN_ROUTE", `${this.assignedId} launched`);
        break;
      case "EN_ROUTE":
      case "NAV_RECOVERY":
        this.checkArrival();
        break;
      case "CYBER_ALERT":
        this.enter("NAV_RECOVERY", "flying on visual odometry and IMU");
        break;
      case "QUARANTINED":
        this.enter("REASSIGNING", "selecting replacement responder");
        break;
      case "REASSIGNING":
        this.rankAndDispatch();
        break;
      case "ON_SCENE":
        this.enter("ASSESSING", "on-scene assessment");
        break;
      case "ASSESSING":
        if (this.inPhaseFor(timing.assessS)) {
          this.emit("ANALYSIS", "WARN", "RECOMMENDATION", this.scenario.mitigation.label, {
            command: this.scenario.mitigation.command,
            requiresHumanApproval: true,
          });
          this.enter("AWAITING_APPROVAL", "recommendation needs human authorization");
        }
        break;
      case "AWAITING_APPROVAL":
        if (this.autoApprove && this.inPhaseFor(timing.approvalDelayS)) {
          const commander = CREW[0]!;
          if (!this.approve(commander) && this.security.commandsRejected > 0) {
            this.abort("mitigation command rejected by drone");
          }
        }
        break;
      case "MITIGATING":
        this.progressMitigation();
        break;
      default:
        break;
    }
  }

  private checkDetection(): void {
    const alarms = this.scenario.sensors.filter((s) => (this.sensorValues[s.id] ?? 0) >= s.alarmAt);
    if (alarms.length === 0) return;
    this.detectedAtS = round(this.t, 3);
    const summary = this.scenario.sensors
      .map((s) => `${s.label} ${fmt(this.sensorValues[s.id] ?? 0)}${s.unit}`)
      .join(" · ");
    this.emit("SENSOR", "CRIT", "INCIDENT_DECLARED", this.scenario.incident.title, {
      summary,
      triggeredBy: alarms.map((s) => s.id),
    });
    this.enter("DETECTED", `${alarms.map((s) => s.label).join(", ")} over threshold`);
  }

  protected candidates() {
    return [...this.drones.values()].map((d) => ({
      spec: d.spec,
      pos: d.body.pos,
      batteryPct: d.batteryPct,
      waterL: d.waterL,
      trust: d.trust,
      available: d.status === "READY",
      discredited: this.quorum?.isDiscredited(d.spec.id) ?? false,
    }));
  }

  private rankAndPrepare(): void {
    this.dispatchRanking = rankDrones(this.candidates(), this.scenario.incident);
    this.emit("ANALYSIS", "INFO", "DISPATCH_RANKING", "Responders ranked", {
      ranking: this.dispatchRanking.map((r) => ({
        droneId: r.droneId,
        score: r.score,
        eligible: r.eligible,
        reasons: r.reasons,
      })),
    });
    this.enter("DISPATCH_READY", "ranking computed");
  }

  private rankAndDispatch(): void {
    this.dispatchRanking = rankDrones(this.candidates(), this.scenario.incident);
    this.dispatchBest();
  }

  protected dispatchBest(): void {
    const best = this.dispatchRanking.find((r) => r.eligible);
    if (!best) {
      this.abort("no eligible drone");
      return;
    }
    this.assignedId = best.droneId;
    const drone = this.drones.get(best.droneId);
    if (drone) drone.status = "ASSIGNED";
    this.dispatchedAtS ??= round(this.t, 3);
    this.emit("MISSION", "INFO", "DISPATCH", `${best.droneId} dispatched (score ${best.score})`, {
      droneId: best.droneId,
    });
    this.enter("DISPATCHED", `best eligible drone ${best.droneId}`);
  }

  private checkArrival(): void {
    const drone = this.assigned;
    if (!drone) return;
    const target = this.standoffPoint(drone);
    const there =
      horizontalDist(drone.body.pos, target) < ARRIVAL_TOLERANCE_M &&
      Math.abs(drone.body.pos.z - target.z) < ARRIVAL_TOLERANCE_M &&
      len(drone.body.vel) < STABLE_SPEED_MPS;
    if (there) this.enter("ON_SCENE", `${drone.spec.id} on station`);
  }

  protected isStable(drone: DroneState): boolean {
    return len(drone.body.vel) < STABLE_SPEED_MPS;
  }

  protected startMitigation(): void {
    this.mitigationStart = { t: this.t, values: { ...this.sensorValues } };
    this.enter("MITIGATING", this.scenario.mitigation.label);
  }

  private progressMitigation(): void {
    const m = this.scenario.mitigation;
    const drone = this.assigned;
    if (drone && m.waterLps > 0 && drone.waterL > 0) {
      const used = Math.min(drone.waterL, m.waterLps * this.clock.dt);
      drone.waterL -= used;
      this.waterUsedL += used;
    }
    const contained =
      m.decayTauS !== undefined
        ? this.scenario.sensors.every((s) => (this.sensorValues[s.id] ?? 0) <= s.clearAt)
        : this.inPhaseFor(m.durationS ?? 0);
    if (contained) {
      this.emit("MISSION", "OK", "HAZARD_CONTAINED", `${this.scenario.incident.title}: contained`);
      this.enter("RESOLVED", "hazard below threshold");
    }
  }
}

export function round(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

function fmt(v: number): string {
  return Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2);
}
