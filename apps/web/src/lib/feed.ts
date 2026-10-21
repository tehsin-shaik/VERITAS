import type { DroneView, MissionSnapshot } from "@edr/protocol";

/** Size of the synthetic onboard camera frame, in pixels. */
export const FEED_W = 400;
export const FEED_H = 240;

/**
 * One synthetic camera frame rendered by the twin from the responder's gimbal. `target`
 * is where the incident projects into the frame (null when it is behind or outside it).
 */
export interface FeedFrame {
  droneId: string;
  image: HTMLCanvasElement;
  target: { x: number; y: number; r: number } | null;
  headingDeg: number;
  at: number;
}

let latest: FeedFrame | null = null;

export function publishFeed(frame: FeedFrame): void {
  latest = frame;
}

/** Latest frame for this drone, or null if the twin has not rendered one recently. */
export function feedFrame(droneId: string, now: number): FeedFrame | null {
  return latest && latest.droneId === droneId && now - latest.at < 1000 ? latest : null;
}

/** Thermal ramp: black → purple → red → orange → yellow → white, as a 256-entry RGB table. */
export function thermalLut(): Uint8ClampedArray {
  const stops = [
    [0, [8, 6, 30]],
    [0.3, [90, 20, 120]],
    [0.55, [200, 40, 60]],
    [0.75, [245, 130, 30]],
    [0.9, [255, 220, 80]],
    [1, [255, 255, 240]],
  ] as const;
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let j = 1;
    while (j < stops.length - 1 && x > stops[j]![0]) j++;
    const [t0, c0] = stops[j - 1]!;
    const [t1, c1] = stops[j]!;
    const k = (x - t0) / (t1 - t0);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = c0[c]! + (c1[c]! - c0[c]!) * k;
  }
  return lut;
}

/** 0..1 heat of the incident from the temperature sensor (30 °C cold, 100 °C saturated). */
export function incidentHeat(s: MissionSnapshot): number {
  const temp = s.sensors.find((x) => x.unit.trim() === "C");
  return temp ? Math.max(0, Math.min(1, (temp.value - 30) / 70)) : 0;
}

export function smokeAlarm(s: MissionSnapshot): boolean {
  const smoke = s.sensors.find((x) => /smoke/i.test(x.id) || /smoke/i.test(x.label));
  return Boolean(smoke && smoke.value >= smoke.alarmAt);
}

export interface Readout {
  alt: string;
  speed: string;
  heading: string;
  range: string;
  nav: string;
}

/** HUD values, all taken from the snapshot; speed comes from the previous snapshot. */
export function readout(
  d: DroneView,
  s: MissionSnapshot,
  prev: { t: number; x: number; y: number } | null,
  headingDeg: number | null,
): Readout {
  const dt = prev ? s.t - prev.t : 0;
  const speed = prev && dt > 0 ? Math.hypot(d.pos.x - prev.x, d.pos.y - prev.y) / dt : null;
  const range = Math.hypot(s.incident.position.x - d.pos.x, s.incident.position.y - d.pos.y);
  const hdg = headingDeg === null ? null : ((Math.round(headingDeg) % 360) + 360) % 360;
  return {
    alt: `ALT ${Math.max(0, d.pos.z).toFixed(0)} m`,
    speed: speed === null ? "SPD —" : `SPD ${speed.toFixed(1)} m/s`,
    heading: hdg === null ? "HDG —" : `HDG ${String(hdg).padStart(3, "0")}°`,
    range: `RNG ${range.toFixed(0)} m`,
    nav: d.gnssIsolated ? "NAV VO+IMU · GNSS ISOLATED" : "NAV GNSS FUSED",
  };
}
