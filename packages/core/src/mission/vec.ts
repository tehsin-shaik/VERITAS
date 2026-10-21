import type { Vec3 } from "@edr/protocol";

export const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
export const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, k: number): Vec3 => vec(a.x * k, a.y * k, a.z * k);
export const len = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export const horizontalDist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y);

export function clampLen(a: Vec3, max: number): Vec3 {
  const l = len(a);
  return l > max && l > 0 ? scale(a, max / l) : a;
}

export function normalize(a: Vec3): Vec3 {
  const l = len(a);
  return l > 0 ? scale(a, 1 / l) : ZERO;
}
