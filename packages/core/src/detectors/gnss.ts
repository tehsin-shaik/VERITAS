import type { TelemetryFrame } from "@edr/protocol";
import { horizontalDist, len, sub } from "../mission/vec.js";

export type FindingKind =
  | "GNSS_POSITION_JUMP"
  | "GNSS_SENSOR_DIVERGENCE"
  | "GNSS_SIGNAL_ANOMALY"
  | "GNSS_LEARNED_ANOMALY"
  | "GNSS_STAT_ANOMALY";

export interface Finding {
  kind: FindingKind;
  detail: string;
  evidence: Record<string, number>;
}

export const GNSS_THRESHOLDS = {
  /** Implied GNSS speed above this multiple of the airframe limit (plus margin) is physically impossible. */
  jumpSpeedFactor: 1.5,
  jumpSpeedMarginMps: 10,
  /** GNSS must disagree with both visual odometry and IMU dead reckoning by this much. */
  divergenceM: 12,
  divergenceFrames: 5,
  /** Real sky signals vary by several dB; a spoofer's are nearly identical. */
  cn0MinSpreadDb: 0.8,
  cn0MinMeanDbHz: 40,
  cn0Frames: 10,
} as const;

function stdDev(xs: number[]): number {
  if (xs.length === 0) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
}

/**
 * Per-drone GNSS integrity monitor. Three independent checks: physics plausibility of the
 * GNSS track, cross-sensor consistency against VO and IMU, and signal-strength uniformity.
 */
export class GnssMonitor {
  private prev?: TelemetryFrame;
  private divergentFrames = 0;
  private uniformFrames = 0;

  private readonly th: typeof GNSS_THRESHOLDS;

  /** `overrides` replaces hand-set thresholds, e.g. a divergence limit calibrated on clean runs. */
  constructor(
    private readonly maxSpeedMps: number,
    overrides: Partial<Record<keyof typeof GNSS_THRESHOLDS, number>> = {},
  ) {
    this.th = { ...GNSS_THRESHOLDS, ...overrides } as typeof GNSS_THRESHOLDS;
  }

  check(frame: TelemetryFrame): Finding[] {
    const th = this.th;
    const findings: Finding[] = [];

    if (this.prev && frame.t > this.prev.t) {
      const dt = frame.t - this.prev.t;
      const stepM = len(sub(frame.gnss, this.prev.gnss));
      const impliedMps = stepM / dt;
      const limit = this.maxSpeedMps * th.jumpSpeedFactor + th.jumpSpeedMarginMps;
      if (impliedMps > limit) {
        findings.push({
          kind: "GNSS_POSITION_JUMP",
          detail: `GNSS moved ${stepM.toFixed(0)} m in ${dt.toFixed(2)} s (${impliedMps.toFixed(0)} m/s, limit ${limit.toFixed(0)} m/s)`,
          evidence: { stepM: round1(stepM), impliedMps: round1(impliedMps), limitMps: limit },
        });
      }
    }
    this.prev = frame;

    const voGapM = horizontalDist(frame.gnss, frame.vo);
    const imuGapM = horizontalDist(frame.gnss, frame.imu);
    const refGapM = horizontalDist(frame.vo, frame.imu);
    const gnssIsOutlier =
      voGapM > th.divergenceM && imuGapM > th.divergenceM && refGapM < th.divergenceM / 2;
    this.divergentFrames = gnssIsOutlier ? this.divergentFrames + 1 : 0;
    if (this.divergentFrames >= th.divergenceFrames) {
      findings.push({
        kind: "GNSS_SENSOR_DIVERGENCE",
        detail: `GNSS is ${voGapM.toFixed(0)} m from visual odometry and ${imuGapM.toFixed(0)} m from IMU, which agree within ${refGapM.toFixed(1)} m`,
        evidence: { voGapM: round1(voGapM), imuGapM: round1(imuGapM), refGapM: round1(refGapM) },
      });
    }

    const spread = stdDev(frame.cn0DbHz);
    const mean = frame.cn0DbHz.reduce((a, b) => a + b, 0) / Math.max(1, frame.cn0DbHz.length);
    const uniform = spread < th.cn0MinSpreadDb && mean > th.cn0MinMeanDbHz;
    this.uniformFrames = uniform ? this.uniformFrames + 1 : 0;
    if (this.uniformFrames >= th.cn0Frames) {
      findings.push({
        kind: "GNSS_SIGNAL_ANOMALY",
        detail: `${frame.cn0DbHz.length} satellites within ${spread.toFixed(2)} dB of each other at ${mean.toFixed(1)} dB-Hz`,
        evidence: { spreadDb: round1(spread), meanDbHz: round1(mean) },
      });
    }

    return findings;
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;
