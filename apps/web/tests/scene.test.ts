import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MissionSnapshot } from "@edr/protocol";
import { buildSite, disposeTree } from "../src/twin/scene.js";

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
});
