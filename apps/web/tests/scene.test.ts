import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MissionSnapshot } from "@edr/protocol";
import {
  buildSite,
  disposeTree,
  FLIGHT_CEILING_M,
  FLIGHT_CORRIDOR_M,
  siteRoads,
} from "../src/twin/scene.js";

/** Canvas 2D context stand-in: every property and call returns itself, so drawing is a no-op. */
const noop: unknown = new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : noop),
  apply: () => noop,
  set: () => true,
});
const fakeElement = () => ({
  width: 0,
  height: 0,
  style: {},
  setAttribute() {},
  remove() {},
  getContext: () => noop,
});

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { createElement: fakeElement };
});
afterAll(() => {
  delete (globalThis as { document?: unknown }).document;
});

const label = () => new CSS2DObject(fakeElement() as unknown as HTMLElement);
const home = (x: number, y: number) => ({ x, y, z: 0 });
const fire = {
  incident: {
    id: "INC-0001",
    category: "FIRE",
    hazardRadiusM: 30,
    position: { x: 400, y: 300, z: 0 },
  },
  drones: [{ home: home(0, 0) }, { home: home(12, 0) }, { home: home(0, 12) }],
} as unknown as MissionSnapshot;

const meshes = (g: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) out.push(o);
  });
  return out;
};

describe("digital twin site", () => {
  it("builds the same site for the same incident", () => {
    const a = meshes(buildSite(fire, label));
    const b = meshes(buildSite(fire, label));
    expect(a.length).toBeGreaterThan(50);
    expect(b.map((m) => m.position.toArray())).toEqual(a.map((m) => m.position.toArray()));
  });

  it("builds a bare ground plane before a mission starts", () => {
    expect(meshes(buildSite(null, label))).toHaveLength(1);
  });

  it("frees every geometry, material and texture of a site once", () => {
    const site = buildSite(fire, label);
    const freed = new Map<object, number>();
    const watch = (x: THREE.EventDispatcher<{ dispose: object }>) =>
      x.addEventListener("dispose", () => freed.set(x, (freed.get(x) ?? 0) + 1));
    const all = new Set<THREE.EventDispatcher<{ dispose: object }>>();
    for (const m of meshes(site)) {
      all.add(m.geometry);
      for (const mat of [m.material].flat()) {
        all.add(mat);
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) all.add(v);
      }
    }
    all.forEach(watch);
    disposeTree(site);
    expect(freed.size).toBe(all.size);
    expect([...freed.values()].every((n) => n === 1)).toBe(true);
  });

  // Incident and pad positions from the checked-in scenarios.
  const scenario = (category: string, x: number, y: number, pads: number) =>
    ({
      incident: { id: `INC-${category}`, category, hazardRadiusM: 30, position: { x, y, z: 0 } },
      drones: Array.from({ length: pads }, (_, i) => ({ home: home(i * 10, 0) })),
    }) as unknown as MissionSnapshot;
  const scenarios = [
    scenario("FIRE", 260, 180, 5),
    scenario("TRAFFIC", -340, 120, 2),
    scenario("MEDICAL", 150, -220, 2),
  ];

  /** Every building box in the site, instanced or not, in world space. */
  const buildings = (site: THREE.Object3D) => {
    site.updateMatrixWorld(true);
    const out: THREE.Box3[] = [];
    const m = new THREE.Matrix4();
    site.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.userData.building) return;
      o.geometry.computeBoundingBox();
      const local = o.geometry.boundingBox!;
      if (o instanceof THREE.InstancedMesh) {
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          out.push(local.clone().applyMatrix4(m.premultiply(o.matrixWorld)));
        }
      } else out.push(local.clone().applyMatrix4(o.matrixWorld));
    });
    return out;
  };
  const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number) => {
    const [vx, vz] = [bx - ax, bz - az];
    const k = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz)));
    return Math.hypot(px - ax - k * vx, pz - az - k * vz);
  };
  /** Shortest distance from a segment to a box footprint, sampled every metre. */
  const gap = (b: THREE.Box3, ax: number, az: number, bx: number, bz: number) => {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az));
    let best = Infinity;
    for (let i = 0; i <= n; i++) {
      const [x, z] = [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n];
      const dx = Math.max(b.min.x - x, 0, x - b.max.x);
      const dz = Math.max(b.min.z - z, 0, z - b.max.z);
      best = Math.min(best, Math.hypot(dx, dz));
    }
    return best;
  };

  it.each(scenarios)("keeps buildings off every road ($incident.category)", (snap) => {
    const boxes = buildings(buildSite(snap, label));
    expect(boxes.length).toBeGreaterThan(100);
    for (const r of siteRoads(snap)) {
      for (const b of boxes) {
        if (
          segDist(
            b.getCenter(new THREE.Vector3()).x,
            b.getCenter(new THREE.Vector3()).z,
            r.ax,
            r.az,
            r.bx,
            r.bz,
          ) > 200
        )
          continue;
        expect(gap(b, r.ax, r.az, r.bx, r.bz)).toBeGreaterThan(r.half);
      }
    }
  });

  it.each(scenarios)("keeps every pad off the roads ($incident.category)", (snap) => {
    for (const r of siteRoads(snap))
      for (const d of snap.drones)
        expect(segDist(d.home.x, -d.home.y, r.ax, r.az, r.bx, r.bz)).toBeGreaterThan(r.half + 12);
  });

  it.each(scenarios)("keeps buildings near a flight line low ($incident.category)", (snap) => {
    const [ix, iz] = [snap.incident.position.x, -snap.incident.position.y];
    for (const b of buildings(buildSite(snap, label))) {
      for (const d of snap.drones) {
        if (gap(b, d.home.x, -d.home.y, ix, iz) < FLIGHT_CORRIDOR_M) {
          expect(b.max.y).toBeLessThanOrEqual(FLIGHT_CEILING_M + 1e-6);
        }
      }
    }
  });
});
