import type { SensorModel, TelemetryFrame, Vec3 } from "@edr/protocol";
import type { Body } from "./kinematics.js";
import type { Rng } from "./rng.js";
import { add, dist, scale, vec } from "./vec.js";

export interface GnssDisturbance {
  /** Offset added to the true position by a spoofer. */
  offset: Vec3;
  /** A simple spoofer's signals arrive with unnaturally uniform strength; a stealthy one's do not. */
  spoofed: boolean;
}

const SATELLITES = 9;

/** Produces noisy GNSS, IMU dead-reckoning and visual-odometry readings from the true state. */
export class TelemetrySynth {
  private seq = 0;
  private imuError: Vec3 = vec(0, 0, 0);
  /** GNSS error is time-correlated (AR(1), ~0.8 m standard deviation per axis), like a real receiver. */
  private gnssError: Vec3 = vec(0, 0, 0);
  private voError: Vec3 = vec(0, 0, 0);
  private lastPos?: Vec3;
  private readonly cn0Base: number[];

  constructor(
    readonly droneId: string,
    private readonly rng: Rng,
    private readonly model: SensorModel = {},
  ) {
    this.cn0Base = Array.from({ length: SATELLITES }, () => rng.range(32, 47));
  }

  frame(t: number, truth: Body, batteryPct: number, gnss?: GnssDisturbance): TelemetryFrame {
    const r = this.rng;
    const walk = this.model.imuWalkSdM ?? 0.01;
    this.imuError = add(
      this.imuError,
      vec(r.normal(0, walk), r.normal(0, walk), r.normal(0, walk / 2)),
    );
    const noise = (sd: number) => vec(r.normal(0, sd), r.normal(0, sd), r.normal(0, sd));
    this.gnssError = add(scale(this.gnssError, 0.95), noise(0.25));
    const gnssPos = add(add(truth.pos, this.gnssError), gnss?.offset ?? vec(0, 0, 0));
    const cn0DbHz = this.cn0Base.map((base) =>
      gnss?.spoofed ? r.normal(44, 0.15) : base + r.normal(0, 1.2),
    );
    const voDrift = this.model.voDriftPerM ?? 0;
    if (voDrift > 0 && this.lastPos) {
      const sd = voDrift * dist(truth.pos, this.lastPos);
      this.voError = add(this.voError, vec(r.normal(0, sd), r.normal(0, sd), 0));
    }
    this.lastPos = truth.pos;
    return {
      droneId: this.droneId,
      seq: this.seq++,
      t,
      gnss: gnssPos,
      imu: add(truth.pos, this.imuError),
      vo: add(add(truth.pos, this.voError), noise(this.model.voNoiseSdM ?? 0.3)),
      baroAltM: truth.pos.z + r.normal(0, 0.2),
      velocity: truth.vel,
      batteryPct,
      cn0DbHz,
      rssiDbm: -60 + r.normal(0, 1.5),
    };
  }
}
