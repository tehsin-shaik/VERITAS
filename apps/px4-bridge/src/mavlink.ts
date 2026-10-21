import { MavEsp8266, common, minimal, type MavLinkData, type MavLinkPacket } from "node-mavlink";
import type { Vec3 } from "@edr/protocol";
import {
  LINK_TIMEOUT_S,
  type Autopilot,
  type AutopilotAction,
  type AutopilotStatus,
  type Pose,
} from "./autopilot.js";
import { isArmed, nedToSite, px4ModeName, siteToGeo, type GeoOrigin } from "./px4.js";

const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;

const REGISTRY: Record<number, new () => MavLinkData> = {
  ...minimal.REGISTRY,
  ...common.REGISTRY,
} as never;

export interface MavlinkOptions {
  /** Drone pad in site coordinates; PX4's local origin is its home, i.e. this pad. */
  home?: Vec3;
  /** UDP port we listen on (PX4 SITL's onboard link sends here). */
  listenPort?: number;
  /** UDP port PX4 listens on for the same link. */
  px4Port?: number;
  host?: string;
  now?: () => number;
}

/**
 * MAVLink connection to one PX4 SITL vehicle. It only reports telemetry and forwards the
 * actions the bridge hands it; it makes no decisions of its own.
 */
export class MavlinkAutopilot implements Autopilot {
  private readonly port = new MavEsp8266();
  private readonly now: () => number;
  private lastHeartbeatS: number | null = null;
  private mode = "UNKNOWN";
  private armed = false;
  private latest: Pose | null = null;
  private origin: GeoOrigin | null = null;
  private systemId = 1;
  private home: Vec3;

  constructor(private readonly opts: MavlinkOptions) {
    this.now = opts.now ?? (() => performance.now() / 1000);
    this.home = opts.home ?? { x: 0, y: 0, z: 0 };
  }

  /** Re-anchor to another pad, e.g. when a new scenario starts. Clears the old pose. */
  setHome(home: Vec3): void {
    this.home = home;
    this.latest = null;
  }

  async start(): Promise<void> {
    await this.port.start(
      this.opts.listenPort ?? 14540,
      this.opts.px4Port ?? 14580,
      this.opts.host ?? "127.0.0.1",
    );
    this.port.on("data", (packet: MavLinkPacket) => this.onPacket(packet));
  }

  async close(): Promise<void> {
    await this.port.close();
  }

  private onPacket(packet: MavLinkPacket): void {
    const Clazz = REGISTRY[packet.header.msgid];
    if (!Clazz) return;
    const msg = packet.protocol.data(packet.payload, Clazz as never);
    if (msg instanceof minimal.Heartbeat) {
      if (msg.autopilot !== minimal.MavAutopilot.PX4) return;
      this.systemId = packet.header.sysid;
      this.lastHeartbeatS = this.now();
      this.mode = px4ModeName(msg.customMode);
      this.armed = isArmed(msg.baseMode);
    } else if (msg instanceof common.LocalPositionNed) {
      // Millimetre precision keeps recordings small; the core sees exactly what is recorded.
      const mm = (v: Vec3): Vec3 => ({ x: round(v.x, 3), y: round(v.y, 3), z: round(v.z, 3) });
      this.latest = {
        pos: mm(nedToSite(this.home, msg.x, msg.y, msg.z)),
        vel: mm({ x: msg.vy, y: msg.vx, z: -msg.vz }),
      };
    } else if (msg instanceof common.GlobalPositionInt && !this.origin) {
      // The first fix after boot is at the pad: remember it to turn site points into lat/lon.
      this.origin = {
        latDeg: msg.lat / 1e7,
        lonDeg: msg.lon / 1e7,
        amslM: (msg.alt - msg.relativeAlt) / 1000,
      };
    }
  }

  get ready(): boolean {
    return this.origin !== null && this.latest !== null && this.status().link === "CONNECTED";
  }

  pose(): Pose | null {
    return this.latest;
  }

  status(): AutopilotStatus {
    const age = this.lastHeartbeatS === null ? null : this.now() - this.lastHeartbeatS;
    return {
      link: age === null ? "WAITING" : age > LINK_TIMEOUT_S ? "LOST" : "CONNECTED",
      mode: this.mode,
      armed: this.armed,
      heartbeatAgeS: age === null ? null : round(age, 2),
    };
  }

  act(action: AutopilotAction): void {
    void this.send(action);
  }

  private async send(action: AutopilotAction): Promise<void> {
    const origin = this.origin;
    if (!origin) return;
    const C = common.MavCmd;
    switch (action.kind) {
      case "TAKEOFF":
        await this.long(C.COMPONENT_ARM_DISARM, [1]);
        await this.long(C.NAV_TAKEOFF, [0, 0, 0, NaN, NaN, NaN, origin.amslM + action.altM]);
        return;
      case "GOTO": {
        const g = siteToGeo(origin, this.home, action.target);
        const cmd = new common.CommandInt();
        cmd.targetSystem = this.systemId;
        cmd.targetComponent = 1;
        cmd.frame = common.MavFrame.GLOBAL;
        cmd.command = C.DO_REPOSITION;
        // param1 ground speed, param2 bit 0 = switch to the reposition (hold) mode.
        Object.assign(cmd, {
          _param1: action.speedMps,
          _param2: 1,
          _param3: 0,
          _param4: NaN,
          _param5: Math.round(g.latDeg * 1e7),
          _param6: Math.round(g.lonDeg * 1e7),
          _param7: g.amslM,
        });
        await this.port.send(cmd);
        return;
      }
      case "HOLD":
        // Reposition with NaN coordinates: stop and hold where it is.
        await this.long(C.DO_REPOSITION, [-1, 1, 0, NaN, NaN, NaN, NaN]);
        return;
      case "RETURN":
        await this.long(C.NAV_RETURN_TO_LAUNCH, []);
        return;
    }
  }

  private async long(command: number, params: number[]): Promise<void> {
    const cmd = new common.CommandLong();
    cmd.targetSystem = this.systemId;
    cmd.targetComponent = 1;
    cmd.command = command;
    cmd.confirmation = 0;
    const p = [...params, 0, 0, 0, 0, 0, 0, 0];
    Object.assign(cmd, {
      _param1: p[0],
      _param2: p[1],
      _param3: p[2],
      _param4: p[3],
      _param5: p[4],
      _param6: p[5],
      _param7: p[6],
    });
    await this.port.send(cmd);
  }
}
