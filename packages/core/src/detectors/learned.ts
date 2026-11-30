import type { TelemetryFrame } from "@edr/protocol";
import { reconstructionError, type Autoencoder } from "../learn/autoencoder.js";
import { horizontalDist, len, sub } from "../mission/vec.js";
import type { Finding } from "./gnss.js";
import { LEARNED_MODEL } from "./learned-model.js";

/** Frames per input window and features per frame. */
export const LEARNED_WINDOW = 8;
export const FRAME_FEATURES = 6;

/** A trained detector: input scaling, autoencoder weights and the calibrated alarm threshold. */
export interface LearnedModel {
  mean: number[];
  std: number[];
  net: Autoencoder;
  threshold: number;
  /** Consecutive windows above threshold before a finding is raised. */
  persistFrames: number;
  /** Alarm level for the statistical baseline (mean squared z-score of the same window). */
  statThreshold?: number;
  /** Divergence limit for the tuned rules, calibrated on the same clean runs (m). */
  divergenceM?: number;
  /** How the model was made, for the record. */
  meta: Record<string, string | number>;
}

/**
 * Features of one frame: how far GNSS sits from VO and IMU, how far VO sits from IMU,
 * how much the GNSS-implied speed differs from the reported velocity, and the spread and
 * mean of satellite signal strength. Distances are log-scaled so large attacks stay finite.
 */
export function frameFeatures(frame: TelemetryFrame, prev?: TelemetryFrame): number[] {
  const speedGap =
    prev && frame.t > prev.t
      ? Math.abs(len(sub(frame.gnss, prev.gnss)) / (frame.t - prev.t) - len(frame.velocity))
      : 0;
  const cn0 = frame.cn0DbHz;
  const mean = cn0.reduce((s, v) => s + v, 0) / Math.max(1, cn0.length);
  const spread = Math.sqrt(cn0.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, cn0.length));
  return [
    Math.log1p(horizontalDist(frame.gnss, frame.vo)),
    Math.log1p(horizontalDist(frame.gnss, frame.imu)),
    Math.log1p(horizontalDist(frame.vo, frame.imu)),
    Math.log1p(speedGap),
    spread,
    mean,
  ];
}

/** Turns a stream of frames into scaled model inputs, one per frame once the window is full. */
export class WindowBuilder {
  private prev?: TelemetryFrame;
  private readonly rows: number[][] = [];

  push(frame: TelemetryFrame): number[] | null {
    this.rows.push(frameFeatures(frame, this.prev));
    this.prev = frame;
    if (this.rows.length > LEARNED_WINDOW) this.rows.shift();
    return this.rows.length === LEARNED_WINDOW ? this.rows.flat() : null;
  }
}

export function scaleInput(model: Pick<LearnedModel, "mean" | "std">, x: number[]): number[] {
  return x.map((v, i) => (v - model.mean[i]!) / model.std[i]!);
}

/** Statistical baseline score: mean squared z-score of the window under the training scaling. */
export function statScore(model: Pick<LearnedModel, "mean" | "std">, x: number[]): number {
  const z = scaleInput(model, x);
  return z.reduce((s, v) => s + v * v, 0) / z.length;
}

/**
 * Baseline for the learned detector: the same window, scaling, persistence and calibration
 * rule, but a fixed Gaussian score instead of a trained network.
 */
export class StatMonitor {
  private readonly windows = new WindowBuilder();
  private over = 0;

  constructor(private readonly model: LearnedModel = LEARNED_MODEL) {}

  check(frame: TelemetryFrame): Finding[] {
    const x = this.windows.push(frame);
    const limit = this.model.statThreshold;
    if (!x || limit === undefined) return [];
    const s = statScore(this.model, x);
    this.over = s > limit ? this.over + 1 : 0;
    if (this.over < this.model.persistFrames) return [];
    return [
      {
        kind: "GNSS_STAT_ANOMALY",
        detail: `telemetry far from clean-flight statistics (score ${s.toFixed(2)}, limit ${limit.toFixed(2)})`,
        evidence: { score: Math.round(s * 100) / 100, threshold: limit },
      },
    ];
  }
}

/**
 * One-class anomaly detector trained only on clean simulated flights. It never saw an
 * attack; it flags telemetry whose recent pattern it cannot reconstruct.
 */
export class LearnedMonitor {
  private readonly windows = new WindowBuilder();
  private over = 0;

  constructor(private readonly model: LearnedModel = LEARNED_MODEL) {}

  get ready(): boolean {
    return this.model.net.layers.length > 0;
  }

  score(frame: TelemetryFrame): number | null {
    const x = this.windows.push(frame);
    if (!x || !this.ready) return null;
    return reconstructionError(this.model.net, scaleInput(this.model, x));
  }

  check(frame: TelemetryFrame): Finding[] {
    const s = this.score(frame);
    if (s === null) return [];
    this.over = s > this.model.threshold ? this.over + 1 : 0;
    if (this.over < this.model.persistFrames) return [];
    return [
      {
        kind: "GNSS_LEARNED_ANOMALY",
        detail: `telemetry pattern unlike clean flight (anomaly score ${s.toFixed(2)}, limit ${this.model.threshold.toFixed(2)})`,
        evidence: { score: Math.round(s * 100) / 100, threshold: this.model.threshold },
      },
    ];
  }
}
