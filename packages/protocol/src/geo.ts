import { z } from "zod";

/** Position or vector in the local site frame, metres: x east, y north, z up. */
export const Vec3 = z.object({ x: z.number(), y: z.number(), z: z.number() });
export type Vec3 = z.infer<typeof Vec3>;
