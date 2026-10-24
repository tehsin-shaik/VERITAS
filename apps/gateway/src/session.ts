import { randomBytes } from "node:crypto";
import type {
  AiAdvice,
  AutopilotView,
  IncidentSummary,
  MissionEvent,
  MissionSnapshot,
  ServerMessage,
} from "@edr/protocol";
import { MissionEngine } from "@edr/core";
import { SitlFlight, type Autopilot } from "@edr/px4-bridge";
import { adviceEventData, adviseOnScene, type AiAdvisor } from "./ai/index.js";
import { presetScenario, type Preset } from "./presets.js";

const r1 = (n: number) => Math.round(n * 10) / 10;
const v1 = (p: { x: number; y: number; z: number }) => ({ x: r1(p.x), y: r1(p.y), z: r1(p.z) });

export interface SessionOptions {
  speed?: number | undefined;
  handsFree?: boolean | undefined;
  defenses?: boolean | undefined;
  /** Asked for on-scene advice when the engine posts its recommendation. Never awaited by the engine. */
  advisor?: AiAdvisor | undefined;
  /** Fly one drone on this autopilot (PX4 SITL) instead of the built-in model. Forces speed 1. */
  autopilot?: { droneId: string; link: Autopilot } | undefined;
  /** Fixed run id, for recordings that must come out the same every time. */
  runId?: string | undefined;
}

/** One live mission: steps the engine on a wall-clock timer and fans out events. */
export class MissionSession {
  readonly runId: string;
  readonly engine: MissionEngine;
  readonly speed: number;
  readonly handsFree: boolean;
  advice: AiAdvice | null = null;
  private readonly advisor: AiAdvisor | null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private watch: NodeJS.Timeout | null = null;
  private sent = 0;
  private advising = false;
  private disposed = false;
  private readonly sitl: SitlFlight | null;

  constructor(
    readonly preset: Preset,
    private readonly broadcast: (msg: ServerMessage) => void,
    private readonly onClose: (session: MissionSession) => void,
    options: SessionOptions = {},
  ) {
    this.runId = options.runId ?? `RUN-${randomBytes(3).toString("hex").toUpperCase()}`;
    // PX4 SITL runs in real time, so the mission clock cannot be sped up.
    this.speed = options.autopilot ? 1 : (options.speed ?? 1);
    this.handsFree = options.handsFree ?? false;
    this.advisor = options.advisor ?? null;
    this.sitl = options.autopilot
      ? new SitlFlight(options.autopilot.droneId, options.autopilot.link)
      : null;
    this.engine = new MissionEngine(presetScenario(preset), {
      autoApprove: this.handsFree,
      defenses: options.defenses ?? true,
      ...(this.sitl ? { flight: this.sitl } : {}),
    });
  }

  /** Step on a wall-clock timer, or (manual) leave stepping to the caller via tick(). */
  start(opts: { manual?: boolean } = {}): void {
    this.running = true;
    if (opts.manual) return;
    const ms = 1000 / (this.engine.scenario.tickHz * this.speed);
    this.timer = setInterval(() => this.tick(), ms);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
  }

  /** Stop and drop late advice; used when another mission replaces this one. */
  dispose(): void {
    this.disposed = true;
    this.stop();
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
  }

  /**
   * Runs the advisor in the background. The engine keeps stepping meanwhile; the result is
   * logged to the audit chain (while the mission is open) and broadcast to clients.
   */
  async requestAdvice(): Promise<AiAdvice | null> {
    if (!this.advisor || this.advising) return null;
    this.advising = true;
    try {
      const advice = await adviseOnScene(this.advisor, this.engine, this.runId);
      if (this.disposed) return null;
      this.advice = advice;
      if (this.running) {
        const who = advice.source === "LIVE" ? "AI" : "Rule-based";
        this.engine.recordAdvice(`${who} advice: ${advice.summary}`, adviceEventData(advice));
      }
      this.broadcast({ type: "advice", advice });
      return advice;
    } finally {
      this.advising = false;
    }
  }

  tick(): void {
    this.engine.step();
    if (!this.engine.machine.terminal && this.engine.t >= this.engine.scenario.maxDurationS) {
      this.engine.abort("mission time limit reached");
    }
    this.sitl?.afterStep(this.engine);
    this.flush();
  }

  /** Push events produced since the last flush, then a fresh frame. */
  flush(): void {
    const events = this.engine.events;
    for (; this.sent < events.length; this.sent++) {
      const event = events[this.sent]!;
      this.broadcast({ type: "event", event });
      if (event.type === "RECOMMENDATION") void this.requestAdvice();
    }
    this.broadcast({ type: "frame", snapshot: this.snapshot() });
    if (this.engine.machine.terminal && this.running) {
      this.stop();
      this.onClose(this);
      // The autopilot keeps flying (returning home) after the mission closes; keep its card live.
      if (this.sitl && !this.disposed) {
        this.watch = setInterval(
          () => this.broadcast({ type: "frame", snapshot: this.snapshot() }),
          1000,
        );
      }
    }
  }

  get events(): MissionEvent[] {
    return this.engine.events;
  }

  snapshot(): MissionSnapshot {
    const e = this.engine;
    const s = e.scenario;
    const r = e.result();
    return {
      runId: this.runId,
      presetId: this.preset.id,
      title: this.preset.title,
      t: r1(e.t),
      speed: this.speed,
      handsFree: this.handsFree,
      defenses: e.defenses,
      state: e.state,
      terminal: e.machine.terminal,
      incident: {
        id: s.incident.id,
        title: s.incident.title,
        category: s.incident.category,
        severity: s.incident.severity,
        location: s.incident.location,
        assetName: s.incident.assetName,
        energized: s.incident.energized,
        hazardRadiusM: s.incident.hazardRadiusM,
        position: s.incident.position,
        mitigation: s.mitigation.label,
      },
      assignedId: e.assignedId,
      sensors: s.sensors.map((x) => ({
        id: x.id,
        label: x.label,
        unit: x.unit,
        value: Math.round((e.sensorValues[x.id] ?? x.baseline) * 100) / 100,
        alarmAt: x.alarmAt,
      })),
      drones: [...e.drones.values()].map((d) => ({
        id: d.spec.id,
        name: d.spec.name,
        capabilities: d.spec.capabilities,
        status: d.status,
        attestation: d.spec.attestation,
        trust: r1(d.trust),
        batteryPct: r1(d.batteryPct),
        waterL: r1(d.waterL),
        tankL: d.spec.tankL,
        airborne: d.airborne,
        pos: v1(d.body.pos),
        nav: v1(d.nav),
        gnss: d.lastFrame ? v1(d.lastFrame.gnss) : null,
        gnssIsolated: d.gnssIsolated,
        home: d.spec.home,
        route: e.plannedRoute(d.spec.id).map(v1),
      })),
      ranking: e.dispatchRanking.map((x) => ({ ...x, score: r1(x.score), etaS: r1(x.etaS) })),
      security: {
        attackStartS: r.security.attackStartS,
        firstDetectionS: r.security.firstDetectionS,
        minTrust: r.security.minTrust,
        maxNavErrorM: r.security.maxNavErrorM,
        commandsRejected: r.security.commandsRejected,
        telemetryRejected: r.security.telemetryRejected,
        heartbeatsRejected: r.security.heartbeatsRejected,
        accusationsRejected: r.security.accusationsRejected,
        swarmQuarantines: r.security.swarmQuarantines,
      },
      swarm: e.scenario.swarm !== undefined,
      waterUsedL: r.waterUsedL,
      auditHead: r.auditHead,
      source: this.sitl ? "PX4_SITL" : "SIMULATION",
      autopilot: this.sitl ? this.autopilotView(this.sitl) : null,
    };
  }

  private autopilotView(sitl: SitlFlight): AutopilotView {
    const st = sitl.status();
    return {
      droneId: sitl.droneId,
      link: st.link,
      mode: st.mode,
      armed: st.armed,
      heartbeatAgeS: st.heartbeatAgeS === null ? null : r1(st.heartbeatAgeS),
    };
  }
}

/** What is stored and shown for a closed mission. */
export function incidentSummary(s: MissionSession): IncidentSummary {
  const r = s.engine.result();
  const unit = s.snapshot().drones.find((d) => d.id === r.assignedDroneId);
  const sec = r.security;
  return {
    runId: s.runId,
    presetId: s.preset.id,
    title: s.preset.title,
    incidentId: s.engine.scenario.incident.id,
    outcome: r.outcome,
    closedAtS: r.closedAtS,
    responseTimeS: r.responseTimeS,
    events: r.events.length,
    auditHead: r.auditHead,
    unitId: r.assignedDroneId,
    finalTrust: unit ? Math.round(unit.trust) : null,
    batteryPct: unit ? Math.round(unit.batteryPct) : null,
    attacksStopped:
      (sec.detections.length ? 1 : 0) +
      sec.commandsRejected +
      (sec.telemetryRejected ? 1 : 0) +
      (sec.heartbeatsRejected ? 1 : 0) +
      sec.swarmQuarantines +
      (sec.accusationsRejected ? 1 : 0),
    waterUsedL: r.waterUsedL,
    adviceSource: s.advice?.source ?? null,
  };
}
