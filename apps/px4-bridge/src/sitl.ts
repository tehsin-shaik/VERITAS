import type { Vec3 } from "@edr/protocol";
import type { FlightLink, MissionEngine } from "@edr/core";
import type { Autopilot, AutopilotAction, AutopilotStatus, Pose } from "./autopilot.js";

/** PX4 modes it only enters on its own (failsafe) while we are flying a task. */
const FAILSAFE_MODES = new Set(["TERMINATION", "LAND", "RTL", "MANUAL", "ALTCTL", "POSCTL"]);

const close = (a: Vec3, b: Vec3, m: number) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= m;

/** One tick of a SITL run: enough to replay the engine exactly. */
export interface SitlSample {
  tick: number;
  pose: Pose | null;
  status: AutopilotStatus;
  action?: AutopilotAction;
}

/**
 * Lets one drone be flown by an autopilot. The core still decides where the drone should be
 * (`engine.targetFor`); this only turns that target into autopilot actions and hands the
 * autopilot's pose back to the core, where the usual telemetry checks run on it.
 */
export class SitlFlight implements FlightLink {
  readonly samples: SitlSample[] = [];
  private flying = false;
  private held = false;
  private returned = false;
  private lastGoto: Vec3 | null = null;
  private tick = 0;
  private armedSeen = false;
  private faultReason: string | null = null;

  constructor(
    readonly droneId: string,
    private readonly autopilot: Autopilot,
  ) {}

  status(): AutopilotStatus {
    return this.autopilot.status();
  }

  pose(droneId: string): Pose | null {
    return droneId === this.droneId ? this.autopilot.pose() : null;
  }

  /** Set once the autopilot stops flying the task on our behalf; the core quarantines on it. */
  fault(droneId: string): string | null {
    return droneId === this.droneId ? this.faultReason : null;
  }

  /** Call after every `engine.step()`. */
  afterStep(engine: MissionEngine): void {
    const action = this.decide(engine);
    if (action) this.autopilot.act(action);
    const status = this.autopilot.status();
    this.faultReason ??= this.checkFault(status);
    this.samples.push({
      tick: this.tick++,
      pose: this.autopilot.pose(),
      status,
      ...(action ? { action } : {}),
    });
  }

  /** Judged on the recorded status, so a replay reaches the same verdict on the same tick. */
  private checkFault(s: AutopilotStatus): string | null {
    if (s.armed) this.armedSeen = true;
    if (this.held || this.returned) return null;
    if (s.link === "LOST") return "autopilot link lost";
    if (!this.flying) return null;
    if (FAILSAFE_MODES.has(s.mode)) return `PX4 switched to ${s.mode} on its own`;
    if (this.armedSeen && !s.armed) return "PX4 disarmed in flight";
    return null;
  }

  private decide(engine: MissionEngine): AutopilotAction | null {
    const drone = engine.drones.get(this.droneId);
    if (!drone) return null;
    if (drone.status === "QUARANTINED") {
      if (!this.flying || this.held) return null;
      this.held = true;
      return { kind: "HOLD" };
    }
    const target = engine.targetFor(this.droneId);
    if (target) {
      if (!this.flying) {
        this.flying = true;
        return { kind: "TAKEOFF", altM: target.z };
      }
      const pose = this.autopilot.pose();
      // Climb first, then fly over; PX4 ignores repositions until takeoff is done.
      if (!this.lastGoto && pose && pose.pos.z < target.z * 0.6) return null;
      if (this.lastGoto && close(this.lastGoto, target, 1)) return null;
      this.lastGoto = target;
      return { kind: "GOTO", target, speedMps: drone.spec.maxSpeedMps };
    }
    if (this.flying && !this.returned && (engine.machine.terminal || this.lastGoto)) {
      this.returned = true;
      return { kind: "RETURN" };
    }
    return null;
  }
}

/** Plays a recorded SITL run back, tick by tick, so the same mission re-runs bit for bit. */
export class ReplayAutopilot implements Autopilot {
  private i = 0;
  constructor(private readonly samples: readonly SitlSample[]) {}
  private get current(): SitlSample | undefined {
    return this.samples[Math.min(this.i, this.samples.length - 1)];
  }
  pose(): Pose | null {
    return this.current?.pose ?? null;
  }
  status(): AutopilotStatus {
    return (
      this.current?.status ?? {
        link: "WAITING",
        mode: "UNKNOWN",
        armed: false,
        heartbeatAgeS: null,
      }
    );
  }
  act(): void {}
  /** Move to the next recorded tick. */
  advance(): void {
    this.i++;
  }
}
