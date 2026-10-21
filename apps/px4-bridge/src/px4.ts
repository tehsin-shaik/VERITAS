import type { Vec3 } from "@edr/protocol";

/** PX4 main modes, from `custom_mode` byte 2 of a HEARTBEAT. */
const MAIN: Record<number, string> = {
  1: "MANUAL",
  2: "ALTCTL",
  3: "POSCTL",
  4: "AUTO",
  5: "ACRO",
  6: "OFFBOARD",
  7: "STABILIZED",
  8: "RATTITUDE",
  9: "SIMPLE",
  10: "TERMINATION",
};
/** PX4 AUTO sub-modes, from `custom_mode` byte 3. */
const AUTO: Record<number, string> = {
  1: "READY",
  2: "TAKEOFF",
  3: "HOLD",
  4: "MISSION",
  5: "RTL",
  6: "LAND",
  8: "FOLLOW",
  9: "PRECLAND",
  10: "VTOL_TAKEOFF",
};

/** Human-readable PX4 flight mode from a HEARTBEAT's `custom_mode`. */
export function px4ModeName(customMode: number): string {
  const main = (customMode >>> 16) & 0xff;
  const sub = (customMode >>> 24) & 0xff;
  if (main === 4) return AUTO[sub] ?? `AUTO_${sub}`;
  return MAIN[main] ?? `MODE_${main}`;
}

/** MAV_MODE_FLAG_SAFETY_ARMED. */
export const isArmed = (baseMode: number) => (baseMode & 128) !== 0;

const EARTH_R = 6378137;

export interface GeoOrigin {
  latDeg: number;
  lonDeg: number;
  /** Ground altitude above mean sea level at the origin, metres. */
  amslM: number;
}

/**
 * Site frame is east-north-up metres. The autopilot's home is the drone's pad, so a site
 * point maps to a lat/lon offset from home on a flat-earth approximation (fine over 1 km).
 */
export function siteToGeo(origin: GeoOrigin, home: Vec3, p: Vec3) {
  const east = p.x - home.x;
  const north = p.y - home.y;
  return {
    latDeg: origin.latDeg + (north / EARTH_R) * (180 / Math.PI),
    lonDeg:
      origin.lonDeg +
      (east / (EARTH_R * Math.cos((origin.latDeg * Math.PI) / 180))) * (180 / Math.PI),
    amslM: origin.amslM + p.z,
  };
}

/** PX4 local NED (origin at home) to site east-north-up. */
export const nedToSite = (home: Vec3, n: number, e: number, d: number): Vec3 => ({
  x: home.x + e,
  y: home.y + n,
  z: home.z - d,
});
