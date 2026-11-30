import * as THREE from "three";
import type { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { MissionSnapshot } from "@edr/protocol";

export interface DroneMesh {
  group: THREE.Group;
  setColor(color: string): void;
  spin(angle: number): void;
}

export function ring(radius: number, color: string, opacity: number, filled = false): THREE.Mesh {
  const geo = filled
    ? new THREE.CircleGeometry(radius, 64)
    : new THREE.RingGeometry(radius * 0.94, radius, 64);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** Brightness above 1 so the bloom pass picks a colour up (lights, LEDs, glowing rings). */
export function glow(color: string, boost = 3): THREE.Color {
  return new THREE.Color(color).multiplyScalar(boost);
}

/** Quadcopter built in code: shell, canopy, arms, motors, two-blade props, skids, nav lights. */
export function makeDrone(color: string, ghost = false): DroneMesh {
  const group = new THREE.Group();
  const see = <T extends THREE.Material>(m: T): T => {
    if (ghost) {
      m.transparent = true;
      m.opacity = 0.45;
      m.depthWrite = false;
    }
    return m;
  };
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = !ghost;
    group.add(mesh);
    return mesh;
  };
  const shell = see(
    new THREE.MeshStandardMaterial({ color: "#94a3b8", metalness: 0.55, roughness: 0.35 }),
  );
  const accent = see(
    new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.9,
      metalness: 0.3,
      roughness: 0.4,
    }),
  );
  const carbon = see(
    new THREE.MeshStandardMaterial({ color: "#111827", metalness: 0.4, roughness: 0.6 }),
  );
  const glass = see(
    new THREE.MeshPhysicalMaterial({
      color: "#0f172a",
      metalness: 0.2,
      roughness: 0.05,
      clearcoat: 1,
    }),
  );
  add(new THREE.SphereGeometry(0.9, 24, 14), shell).scale.set(1.25, 0.42, 1);
  add(new THREE.BoxGeometry(1.5, 0.08, 0.32), accent, 0, 0.36, 0);
  add(new THREE.SphereGeometry(0.42, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0.35, 0.28, 0);
  add(new THREE.SphereGeometry(0.2, 12, 8), carbon, 0.95, -0.38, 0);

  const blade = new THREE.BoxGeometry(1.8, 0.025, 0.16);
  const bladeMat = see(new THREE.MeshStandardMaterial({ color: "#cbd5e1", roughness: 0.5 }));
  const discMat = new THREE.MeshBasicMaterial({
    color: "#e2e8f0",
    transparent: true,
    opacity: ghost ? 0.06 : 0.12,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const rotors: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const cx = Math.cos(a) * 2.05;
    const cz = -Math.sin(a) * 2.05;
    const arm = add(new THREE.CylinderGeometry(0.07, 0.09, 2.1, 8), carbon, cx / 2, 0.05, cz / 2);
    arm.rotation.z = Math.PI / 2;
    arm.rotation.y = a;
    add(new THREE.CylinderGeometry(0.2, 0.24, 0.32, 14), shell, cx, 0.16, cz);
    const rotor = new THREE.Group();
    rotor.position.set(cx, 0.36, cz);
    const b = new THREE.Mesh(blade, bladeMat);
    b.castShadow = !ghost;
    rotor.add(b);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.92, 24), discMat);
    disc.rotation.x = -Math.PI / 2;
    rotor.add(disc);
    rotors.push(rotor);
    group.add(rotor);
  }
  for (const z of [-0.55, 0.55]) {
    const skid = add(new THREE.CylinderGeometry(0.04, 0.04, 1.9, 6), carbon, 0, -0.72, z);
    skid.rotation.z = Math.PI / 2;
    for (const x of [-0.45, 0.45])
      add(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 6), carbon, x, -0.5, z);
  }
  const led = (c: string, x: number, z: number) =>
    add(
      new THREE.SphereGeometry(0.09, 8, 6),
      new THREE.MeshBasicMaterial({ color: glow(c, 4) }),
      x,
      0.1,
      z,
    );
  led("#ef4444", 1.2, 1.2);
  led("#22c55e", 1.2, -1.2);
  const strobe = led("#ffffff", -1.15, 0);
  return {
    group,
    setColor: (c) => {
      accent.color.set(c);
      accent.emissive.set(c);
    },
    spin: (angle) => {
      rotors.forEach((r, i) => (r.rotation.y = i % 2 ? angle : -angle));
      strobe.visible = angle === 0 || Math.floor(angle / 9) % 4 === 0;
    },
  };
}

/** Small deterministic PRNG so the generated site looks the same on every load. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Neutral facade (tinted per building) and a matching emissive map of lit windows.
 * One tile is 4 windows wide and 8 floors high: about 12 m by 24 m.
 */
function facadeTextures(rand: () => number): [THREE.CanvasTexture, THREE.CanvasTexture] {
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 128;
    return c;
  };
  const [cm, ce] = [mk(), mk()];
  const gm = cm.getContext("2d")!;
  const ge = ce.getContext("2d")!;
  gm.fillStyle = "#dcd6cb";
  gm.fillRect(0, 0, 64, 128);
  ge.fillStyle = "#000000";
  ge.fillRect(0, 0, 64, 128);
  for (let f = 0; f < 8; f++) {
    gm.fillStyle = "#c9c2b5";
    gm.fillRect(0, f * 16 + 13, 64, 3);
    for (let k = 0; k < 4; k++) {
      const [x, y] = [k * 16 + 3, f * 16 + 3];
      gm.fillStyle = "#3a4450";
      gm.fillRect(x, y, 10, 9);
      const lit = rand();
      if (lit < 0.3) {
        ge.fillStyle = lit < 0.24 ? "#ffcf80" : "#fff1d6";
        ge.fillRect(x, y, 10, 9);
      }
    }
  }
  return [cm, ce].map((c) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  }) as [THREE.CanvasTexture, THREE.CanvasTexture];
}

/** Facade colours: sandstone, brick, concrete, render, terracotta, glass, charcoal, ochre. */
const FACADES = [
  "#c9a77c",
  "#a0583f",
  "#a8a39a",
  "#e4e0d6",
  "#b8714e",
  "#7d98a0",
  "#6b6e74",
  "#c49a52",
];

function facadeMaterial(
  pair: [THREE.CanvasTexture, THREE.CanvasTexture],
  w: number,
  h: number,
  color = "#ffffff",
): THREE.MeshStandardMaterial {
  const copy = (t: THREE.Texture) => {
    const c = t.clone();
    c.needsUpdate = true;
    c.repeat.set(Math.max(1, w / 12), Math.max(0.5, h / 24));
    return c;
  };
  const [map, em] = [copy(pair[0]), copy(pair[1])];
  const m = new THREE.MeshStandardMaterial({
    color,
    map,
    emissive: "#ffffff",
    emissiveMap: em,
    emissiveIntensity: 1,
    roughness: 0.75,
    metalness: 0.05,
  });
  m.userData.keepColor = true;
  return m;
}

/** Asphalt with a dashed centre line only; kerbs mark the edges. */
const streetTexture = (rand: () => number) =>
  canvasTexture(128, 64, (g) => {
    g.fillStyle = "#1b1d21";
    g.fillRect(0, 0, 128, 64);
    speckle(g, rand, 500, ["#202328", "#16181b", "#25282d"]);
    g.fillStyle = "#d6d3c8";
    g.fillRect(8, 31, 40, 2);
  });

function canvasTexture(
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D) => void,
  repeat = true,
): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

const speckle = (g: CanvasRenderingContext2D, rand: () => number, n: number, tones: string[]) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = tones[Math.floor(rand() * tones.length)]!;
    g.fillRect(rand() * g.canvas.width, rand() * g.canvas.height, 1 + rand() * 2, 1 + rand() * 2);
  }
};

/** Packed, dusty desert sand. */
const sandTexture = (rand: () => number) =>
  canvasTexture(256, 256, (g) => {
    g.fillStyle = "#8a7f6f";
    g.fillRect(0, 0, 256, 256);
    speckle(g, rand, 2600, ["#7e7464", "#978b79", "#74695b", "#8f8472"]);
  });

/** Asphalt with solid edge lines and a dashed centre line; repeats along the road. */
const asphaltTexture = (rand: () => number) =>
  canvasTexture(128, 64, (g) => {
    g.fillStyle = "#16181c";
    g.fillRect(0, 0, 128, 64);
    speckle(g, rand, 500, ["#1c1f24", "#111316", "#202328"]);
    g.fillStyle = "#cbd5e1";
    g.fillRect(0, 4, 128, 2);
    g.fillRect(0, 58, 128, 2);
    g.fillStyle = "#e2e8f0";
    g.fillRect(8, 31, 48, 2);
  });

/** Poured concrete slabs with seams. */
const concreteTexture = (rand: () => number) =>
  canvasTexture(256, 256, (g) => {
    g.fillStyle = "#a9a59c";
    g.fillRect(0, 0, 256, 256);
    speckle(g, rand, 3000, ["#b3afa6", "#9d998f", "#a39f95", "#bab6ad"]);
    g.fillStyle = "#7e7a72";
    for (let k = 0; k < 256; k += 128) {
      g.fillRect(k, 0, 2, 256);
      g.fillRect(0, k, 256, 2);
    }
  });

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(mats.length, 1));
  mats.forEach((x, i) => m.setMatrixAt(i, x));
  m.count = mats.length;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const at = (x: number, y: number, z: number, yaw = 0, pitch = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ")),
    new THREE.Vector3(sx, sy, sz),
  );

/** Photovoltaic cells: dark blue with a fine silver grid. */
const panelTexture = () =>
  canvasTexture(
    128,
    48,
    (g) => {
      g.fillStyle = "#0b1e4a";
      g.fillRect(0, 0, 128, 48);
      g.strokeStyle = "#5b6b8c";
      g.lineWidth = 1;
      for (let x = 0; x <= 128; x += 12.8) g.strokeRect(x, 0, 0, 48);
      for (let y = 0; y <= 48; y += 12) g.strokeRect(0, y, 128, 0);
    },
    false,
  );

/** Landing pad: concrete disc, white ring and an H. */
const padTexture = () =>
  canvasTexture(
    128,
    128,
    (g) => {
      g.fillStyle = "#2b3038";
      g.beginPath();
      g.arc(64, 64, 63, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#e2e8f0";
      g.lineWidth = 5;
      g.beginPath();
      g.arc(64, 64, 52, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = "#e2e8f0";
      g.fillRect(42, 36, 10, 56);
      g.fillRect(76, 36, 10, 56);
      g.fillRect(42, 59, 44, 10);
    },
    false,
  );

/** Soft radial glow for heat at the incident asset (drawn additively). */
const glowTexture = () =>
  canvasTexture(
    128,
    128,
    (g) => {
      const r = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      r.addColorStop(0, "rgba(255,170,80,1)");
      r.addColorStop(0.4, "rgba(255,90,30,0.45)");
      r.addColorStop(1, "rgba(255,60,20,0)");
      g.fillStyle = r;
      g.fillRect(0, 0, 128, 128);
    },
    false,
  );

type Label = (cls: string) => CSS2DObject;

/** Building footprints (x, y in sim metres relative to the incident), per incident category. */
const LAYOUTS: Record<
  string,
  { name: string; dx: number; dy: number; w: number; d: number; h: number }[]
> = {
  FIRE: [
    { name: "Operations Centre", dx: -230, dy: -150, w: 40, d: 26, h: 18 },
    { name: "Maintenance Depot", dx: -150, dy: -210, w: 34, d: 22, h: 10 },
    { name: "Grid Substation", dx: 90, dy: -40, w: 30, d: 20, h: 8 },
    { name: "Control Room", dx: -260, dy: -60, w: 22, d: 18, h: 12 },
  ],
  TRAFFIC: [
    { name: "Service Station", dx: 120, dy: -70, w: 30, d: 20, h: 8 },
    { name: "Traffic Control", dx: -150, dy: -90, w: 26, d: 18, h: 16 },
    { name: "Warehouse Row", dx: 60, dy: 90, w: 60, d: 24, h: 12 },
  ],
  MEDICAL: [
    { name: "Community Clinic", dx: 0, dy: 40, w: 46, d: 26, h: 14 },
    { name: "Pharmacy", dx: -70, dy: 40, w: 20, d: 16, h: 9 },
    { name: "Housing Block A", dx: 80, dy: 70, w: 26, d: 26, h: 30 },
    { name: "Housing Block B", dx: 80, dy: -60, w: 26, d: 26, h: 24 },
  ],
};

/** A straight road: centre line from a to b and half its width (sim metres, three.js x/z). */
export interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  half: number;
}
/** Axis-aligned building footprint: centre and half extents. */
interface Lot {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

/** Buildings near a flight line stay at or below this height (lowest cruise altitude is 20 m). */
export const FLIGHT_CEILING_M = 10;
/** Horizontal distance from a home-to-incident flight line inside which that ceiling applies. */
export const FLIGHT_CORRIDOR_M = 120;
const CELL = 64;
const LIMIT = 860;
const STREET_HALF = 5;

const lotRoadGap = (l: Lot, r: RoadSeg) =>
  segDist(l.x, l.z, r.ax, r.az, r.bx, r.bz) - Math.hypot(l.hw, l.hd) - r.half;
const lotsOverlap = (a: Lot, b: Lot, pad: number) =>
  Math.abs(a.x - b.x) < a.hw + b.hw + pad && Math.abs(a.z - b.z) < a.hd + b.hd + pad;

/** Roads of a site, shared by the renderer and the placement checks. */
export function siteRoads(s: MissionSnapshot): RoadSeg[] {
  const ix = s.incident.position.x;
  const iz = -s.incident.position.y;
  const home = s.drones[0]?.home ?? { x: 0, y: 0, z: 0 };
  const len = Math.hypot(ix - home.x, iz + home.y) || 1;
  const [ux, uz] = [(ix - home.x) / len, (iz + home.y) / len];
  // The access road runs parallel to the home-to-incident line, at least 20 m clear of every pad.
  const side = s.drones.map((d) => (d.home.x - home.x) * -uz + (-d.home.y + home.y) * ux);
  const [hi, lo] = [Math.max(0, ...side) + 20, Math.min(0, ...side) - 20];
  const c = hi <= -lo ? hi : lo;
  const [ox, oz] = [home.x - uz * c, -home.y + ux * c];
  let t1 = len + 60;
  const traffic = s.incident.category === "TRAFFIC";
  if (traffic && Math.abs(uz) > 0.05) {
    // End at the near edge of the highway instead of crossing it.
    const t = ((oz < iz ? iz - 15 : iz + 15) - oz) / uz;
    if (t > 0) t1 = t;
  }
  const out: RoadSeg[] = [
    { ax: ox - ux * 60, az: oz - uz * 60, bx: ox + ux * t1, bz: oz + uz * t1, half: 5 },
  ];
  if (traffic) out.push({ ax: ix - 700, az: iz, bx: ix + 700, bz: iz, half: 15 });
  return out;
}

/**
 * Background city blocks on a street grid around the site. Purely visual: blocks keep clear
 * of the incident, the pads, every road and the named buildings, and any block within
 * FLIGHT_CORRIDOR_M of a home-to-incident flight line is at most FLIGHT_CEILING_M tall.
 * Returns the footprints it placed.
 */
function addDistrict(
  g: THREE.Group,
  s: MissionSnapshot,
  rand: () => number,
  roads: RoadSeg[],
  named: Lot[],
): Lot[] {
  const ix = s.incident.position.x;
  const iz = -s.incident.position.y;
  const homes = s.drones.map((d) => [d.home.x, -d.home.y] as const);
  const fire = s.incident.category === "FIRE";
  const pathDist = (x: number, z: number) =>
    Math.min(...homes.map(([ax, az]) => segDist(x, z, ax, az, ix, iz)));
  const site = (x: number, z: number, r: number) =>
    Math.hypot(x - ix, z - iz) < 110 + r ||
    (fire && x > ix - 175 - r && x < ix + 135 + r && z > iz - 115 - r && z < iz + 185 + r) ||
    homes.some(([ax, az]) => Math.hypot(x - ax, z - az) < 70 + r);
  const lotFree = (l: Lot) =>
    !site(l.x, l.z, Math.hypot(l.hw, l.hd)) &&
    roads.every((r) => lotRoadGap(l, r) > 6) &&
    named.every((n) => !lotsOverlap(l, n, 24));

  // Footprints: 4 small, 2 long (either way round) or 1 large per block.
  const feet: [number, number][] = [
    [18, 18],
    [18, 40],
    [40, 18],
    [34, 34],
    [40, 30],
  ];
  const heights = [8, 10, 14, 20, 28, 40, 55, 75, 100];
  const placed: Lot[] = [];
  const groups = new Map<string, { m: THREE.Matrix4; c: THREE.Color }[]>();
  const walks: THREE.Matrix4[] = [];
  const put = (fi: number, x: number, z: number) => {
    const [w, d] = feet[fi]!;
    const l = { x, z, hw: w / 2, hd: d / 2 };
    if (!lotFree(l)) return;
    const r = Math.hypot(l.hw, l.hd);
    const pd = pathDist(x, z) - r;
    if (pd < 25) return;
    const far = Math.min(1, Math.hypot(x - ix, z - iz) / 700);
    let hi = Math.min(heights.length - 1, Math.floor(rand() ** 1.6 * (3 + far * 6.5)));
    if (fi >= 3 && rand() < 0.3) hi = Math.min(heights.length - 1, hi + 2);
    if (pd < FLIGHT_CORRIDOR_M) hi = Math.min(hi, 1);
    const key = `${fi}:${hi}`;
    const list = groups.get(key) ?? [];
    list.push({
      m: at(x, heights[hi]! / 2, z),
      c: new THREE.Color(FACADES[Math.floor(rand() * FACADES.length)]!),
    });
    groups.set(key, list);
    placed.push(l);
  };
  for (let x = -LIMIT + CELL / 2; x < LIMIT; x += CELL) {
    for (let z = -LIMIT + CELL / 2; z < LIMIT; z += CELL) {
      const kind = rand();
      if (kind < 0.12) continue;
      const before = placed.length;
      if (kind < 0.5) {
        for (const [ox, oz] of [
          [-11, -11],
          [11, -11],
          [-11, 11],
          [11, 11],
        ] as const)
          if (rand() > 0.15) put(0, x + ox, z + oz);
      } else if (kind < 0.78) {
        const along = rand() < 0.5;
        for (const o of [-11, 11]) put(along ? 1 : 2, x + (along ? o : 0), z + (along ? 0 : o));
      } else {
        put(rand() < 0.5 ? 3 : 4, x, z);
      }
      if (placed.length > before)
        walks.push(at(x, 0.12, z, 0, -Math.PI / 2, CELL - 10, CELL - 10, 1));
    }
  }

  const pair = facadeTextures(rand);
  const roof = new THREE.MeshStandardMaterial({ color: "#8d887f", roughness: 0.9 });
  roof.userData.keepColor = true;
  for (const [key, list] of groups) {
    const [fi, hi] = key.split(":").map(Number) as [number, number];
    const [w, d] = feet[fi]!;
    const h = heights[hi]!;
    const side = facadeMaterial(pair, Math.max(w, d), h);
    const m = new THREE.InstancedMesh(
      new THREE.BoxGeometry(w, h, d),
      [side, side, roof, roof, side, side],
      list.length,
    );
    list.forEach((x, i) => {
      m.setMatrixAt(i, x.m);
      m.setColorAt(i, x.c);
    });
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.building = true;
    g.add(m);
  }
  pair.forEach((t) => t.dispose());

  const conc = concreteTexture(rand);
  conc.repeat.set((CELL - 10) / 16, (CELL - 10) / 16);
  const pave = instanced(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ map: conc, roughness: 0.95 }),
    walks,
  );
  pave.castShadow = false;
  g.add(pave);

  // Street grid: one asphalt strip per run of clear segments, kerbs only between junctions.
  const nearRoad = (x: number, z: number, pad: number) =>
    roads.some((r) => segDist(x, z, r.ax, r.az, r.bx, r.bz) < r.half + pad);
  const segOk = (ax: number, az: number, bx: number, bz: number) => {
    const pts = [0.15, 0.5, 0.85].map((k) => [ax + (bx - ax) * k, az + (bz - az) * k] as const);
    return (
      pts.every(([x, z]) => !site(x, z, -10)) &&
      pts.filter(([x, z]) => nearRoad(x, z, 4)).length < 2 &&
      named.every((n) =>
        pts.every(([x, z]) => !lotsOverlap({ x, z, hw: STREET_HALF, hd: STREET_HALF }, n, 6)),
      )
    );
  };
  const stex = streetTexture(rand);
  const kerbs: THREE.Matrix4[] = [];
  const strip = (x0: number, z0: number, x1: number, z1: number, y: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const t = stex.clone();
    t.needsUpdate = true;
    t.repeat.set(len / 20, 1);
    const yaw = -Math.atan2(z1 - z0, x1 - x0);
    const r = new THREE.Mesh(
      new THREE.PlaneGeometry(len + STREET_HALF * 2, STREET_HALF * 2),
      new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 }),
    );
    r.rotation.set(-Math.PI / 2, 0, yaw);
    r.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    r.receiveShadow = true;
    g.add(r);
  };
  for (const dir of [0, 1]) {
    for (let a = -LIMIT; a <= LIMIT; a += CELL) {
      let start: number | null = null;
      const flush = (end: number) => {
        if (start === null) return;
        if (dir === 0) strip(start, a, end, a, 0.22);
        else strip(a, start, a, end, 0.21);
        start = null;
      };
      for (let b = -LIMIT; b < LIMIT; b += CELL) {
        const [ax, az, bx, bz] = dir === 0 ? [b, a, b + CELL, a] : [a, b, a, b + CELL];
        if (!segOk(ax, az, bx, bz)) {
          flush(b);
          continue;
        }
        start ??= b;
        const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
        for (const side of [-1, 1]) {
          const kx = dir === 0 ? mx : mx + side * (STREET_HALF + 0.3);
          const kz = dir === 0 ? mz + side * (STREET_HALF + 0.3) : mz;
          const half = (CELL - STREET_HALF * 2 - 2) / 2;
          const ends =
            dir === 0
              ? [
                  [kx - half, kz],
                  [kx + half, kz],
                ]
              : [
                  [kx, kz - half],
                  [kx, kz + half],
                ];
          if ([[kx, kz], ...ends].some(([x, z]) => nearRoad(x!, z!, 1))) continue;
          kerbs.push(at(kx, 0.18, kz, dir === 0 ? 0 : Math.PI / 2, 0, half * 2, 0.35, 0.6));
        }
      }
      flush(LIMIT);
    }
  }
  stex.dispose();
  g.add(
    instanced(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: "#c9c4b8", roughness: 0.85 }),
      kerbs,
    ),
  );
  return placed;
}

/** True when (x, z) is on a background street of the grid. */
const onGridStreet = (x: number, z: number) => {
  const m = (v: number) => (((v + LIMIT) % CELL) + CELL) % CELL;
  return (
    Math.abs(x) < LIMIT &&
    Math.abs(z) < LIMIT &&
    (Math.min(m(x), CELL - m(x)) < STREET_HALF + 2 || Math.min(m(z), CELL - m(z)) < STREET_HALF + 2)
  );
};

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const k = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(px - ax - k * vx, pz - az - k * vz);
}

/** Procedural site: ground, roads, named buildings, trees, the incident asset and drone pads. */
export function buildSite(s: MissionSnapshot | null, label: Label): THREE.Group {
  const g = new THREE.Group();
  const rand = rng(
    (s?.incident.id ?? "site").split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7),
  );
  const sand = sandTexture(rand);
  sand.repeat.set(90, 90);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1800, 1800),
    new THREE.MeshStandardMaterial({ map: sand, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  g.add(ground);
  if (!s) return g;

  const inc = s.incident.position;
  const ix = inc.x;
  const iz = -inc.y;
  const block = (
    w: number,
    h: number,
    d: number,
    x: number,
    z: number,
    mat: THREE.Material | string,
  ) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      typeof mat === "string"
        ? new THREE.MeshStandardMaterial({ color: mat, roughness: 0.8 })
        : mat,
    );
    m.position.set(x, h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const tag = (text: string, x: number, y: number, z: number, cls = "lbl-site") => {
    const l = label(cls);
    l.element.textContent = text;
    l.position.set(x, y, z);
    g.add(l);
  };
  const kerbMat = new THREE.MeshStandardMaterial({ color: "#c9c4b8", roughness: 0.85 });
  const road = (x: number, z: number, len: number, width: number, rot: number) => {
    const tex = asphaltTexture(rand);
    tex.repeat.set(len / (width * 2), 1);
    const r = new THREE.Mesh(
      new THREE.PlaneGeometry(len, width),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }),
    );
    r.receiveShadow = true;
    r.rotation.set(-Math.PI / 2, 0, rot);
    r.position.set(x, 0.25, z);
    g.add(r);
    for (const side of [-1, 1]) {
      const k = new THREE.Mesh(new THREE.BoxGeometry(len, 0.35, 0.6), kerbMat);
      k.rotation.y = rot;
      const off = (width / 2 + 0.3) * side;
      k.position.set(x + Math.sin(rot) * off, 0.18, z + Math.cos(rot) * off);
      k.castShadow = true;
      k.receiveShadow = true;
      g.add(k);
    }
  };

  const concrete = concreteTexture(rand);
  const apron = (x: number, z: number, w: number, d: number) => {
    const t = concrete.clone();
    t.needsUpdate = true;
    t.repeat.set(w / 16, d / 16);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.15, z);
    m.receiveShadow = true;
    g.add(m);
  };

  const home = s.drones[0]?.home ?? { x: 0, y: 0, z: 0 };
  const hx = home.x;
  const hz = -home.y;
  const dx = ix - hx;
  const dz = iz - hz;
  const roads = siteRoads(s);
  const access = roads[0]!;
  road(
    (access.ax + access.bx) / 2,
    (access.az + access.bz) / 2,
    Math.hypot(access.bx - access.ax, access.bz - access.az),
    10,
    -Math.atan2(dz, dx),
  );
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const ox = access.ax + ux * 60;
  const oz = access.az + uz * 60;
  const poles: THREE.Matrix4[] = [];
  const heads: THREE.Matrix4[] = [];
  for (let t = 20; t < len; t += 45) {
    for (const side of [-1, 1]) {
      const px = ox + ux * t - uz * 8 * side;
      const pz = oz + uz * t + ux * 8 * side;
      poles.push(at(px, 5, pz));
      heads.push(at(px, 10, pz, -Math.atan2(uz, ux)));
    }
  }
  g.add(
    instanced(
      new THREE.CylinderGeometry(0.15, 0.22, 10, 6),
      new THREE.MeshStandardMaterial({ color: "#9ca3af", metalness: 0.6, roughness: 0.4 }),
      poles,
    ),
    instanced(
      new THREE.BoxGeometry(0.6, 0.3, 1.8),
      new THREE.MeshBasicMaterial({ color: glow("#ffe2b0", 1.6) }),
      heads,
    ),
  );

  const named: Lot[] = [];
  const pair = facadeTextures(rand);
  const roofMat = new THREE.MeshStandardMaterial({ color: "#5d5a55", roughness: 0.9 });
  roofMat.userData.keepColor = true;
  (LAYOUTS[s.incident.category] ?? []).forEach((b, n) => {
    // Nudge a building off any road it would sit on: nearest clear spot on a 6 m spiral.
    let lot: Lot = { x: ix + b.dx, z: iz - b.dy, hw: b.w / 2, hd: b.d / 2 };
    const clear = (l: Lot) =>
      roads.every((r) => lotRoadGap(l, r) > 4) &&
      named.every((o) => !lotsOverlap(l, o, 8)) &&
      s.drones.every(
        (d) => Math.hypot(l.x - d.home.x, l.z + d.home.y) > Math.hypot(l.hw, l.hd) + 30,
      );
    for (let k = 1; !clear(lot) && k < 60; k++) {
      const ang = k * 2.39996;
      const rad = 6 * Math.sqrt(k) * 2;
      lot = { ...lot, x: ix + b.dx + Math.cos(ang) * rad, z: iz - b.dy + Math.sin(ang) * rad };
    }
    named.push(lot);
    // Near a flight line, stay well below the lowest cruise altitude.
    const onPath = s.drones.some(
      (d) =>
        segDist(lot.x, lot.z, d.home.x, -d.home.y, ix, iz) - Math.hypot(lot.hw, lot.hd) <
        FLIGHT_CORRIDOR_M,
    );
    const h = onPath ? Math.min(b.h, FLIGHT_CEILING_M) : b.h;
    const side = facadeMaterial(pair, Math.max(b.w, b.d), h, FACADES[(n * 3 + 1) % FACADES.length]);
    const m = block(b.w, h, b.d, lot.x, lot.z, side);
    (m.material as THREE.Material[] | THREE.Material) = [side, side, roofMat, roofMat, side, side];
    m.userData.building = true;
    if (!onPath) {
      for (let k = 0; k < 2; k++) {
        const u = block(4 + rand() * 4, 2.5, 3 + rand() * 3, 0, 0, "#6b6a66");
        u.position.set(
          lot.x + (rand() - 0.5) * b.w * 0.6,
          h + 1.25,
          lot.z + (rand() - 0.5) * b.d * 0.6,
        );
      }
    }
    tag(b.name, lot.x, h + 6, lot.z);
    apron(lot.x, lot.z, b.w + 24, b.d + 24);
  });
  pair.forEach((t) => t.dispose());

  const district = addDistrict(g, s, rand, roads, named);

  if (s.incident.category === "FIRE") {
    const panelMat = new THREE.MeshPhysicalMaterial({
      map: panelTexture(),
      metalness: 0.35,
      roughness: 0.18,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    const frames: THREE.Matrix4[] = [];
    const tubes: THREE.Matrix4[] = [];
    for (let r = -4; r <= 4; r++) {
      for (let c = -3; c <= 3; c++) {
        const [qx, qz] = [ix + c * 34 - 20, iz + r * 18 + 70];
        if (Math.abs((qx - ox) * uz - (qz - oz) * ux) < 19) continue;
        const panel = block(26, 1, 8, qx, qz, panelMat);
        panel.position.y = 2;
        panel.rotation.x = -0.35;
        for (const px of [-9, 9])
          block(0.5, 1.8, 0.5, panel.position.x + px, panel.position.z, "#64748b");
        frames.push(at(panel.position.x, 1.85, panel.position.z, 0, -0.35, 26.8, 0.7, 8.8));
        tubes.push(at(panel.position.x, 1.2, panel.position.z, 0, 0, 27, 0.35, 0.35));
      }
    }
    const alu = new THREE.MeshStandardMaterial({
      color: "#cbd5e1",
      metalness: 0.8,
      roughness: 0.35,
    });
    const unit = new THREE.BoxGeometry(1, 1, 1);
    g.add(instanced(unit, alu, frames), instanced(unit, alu, tubes));
    block(14, 8, 10, ix, iz, "#475569");
    apron(ix, iz, 26, 20);
    // Perimeter fence around the array.
    const [x0, x1, z0, z1] = [ix - 143, ix + 103, iz - 84, iz + 154];
    const posts: THREE.Matrix4[] = [];
    const rails: THREE.Matrix4[] = [];
    for (const [ax, az, bx, bz] of [
      [x0, z0, x1, z0],
      [x1, z0, x1, z1],
      [x1, z1, x0, z1],
      [x0, z1, x0, z0],
    ] as const) {
      const l = Math.hypot(bx - ax, bz - az);
      const yaw = -Math.atan2(bz - az, bx - ax);
      for (let t = 0; t < l; t += 6)
        posts.push(at(ax + ((bx - ax) * t) / l, 1.2, az + ((bz - az) * t) / l));
      for (const y of [0.8, 2.2]) rails.push(at((ax + bx) / 2, y, (az + bz) / 2, yaw, 0, l, 1, 1));
    }
    const steel = new THREE.MeshStandardMaterial({
      color: "#a1a1aa",
      metalness: 0.7,
      roughness: 0.4,
    });
    g.add(
      instanced(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 5), steel, posts),
      instanced(new THREE.BoxGeometry(1, 0.06, 0.06), steel, rails),
    );
    // Transformers beside the substation, and containers by the depot.
    for (let k = 0; k < 3; k++) {
      const tx = ix + 78 + k * 12;
      const tz = iz + 62;
      block(6, 5, 4, tx, tz, "#8b949e");
      for (let f = -2; f <= 2; f++)
        block(0.2, 4, 4.6, tx + f * 1.2, tz, "#6b7280").position.y = 2.2;
      for (let n = -1; n <= 1; n++)
        block(0.5, 2.4, 0.5, tx + n * 1.8, tz, "#e7e5e4").position.y = 6.2;
    }
    apron(ix + 90, iz + 62, 50, 16);
    ["#b45309", "#1e40af", "#9f1239", "#4b5563"].forEach((c, k) =>
      block(12, 2.6, 2.4, ix - 150 + (k % 2) * 13, iz + 236 + Math.floor(k / 2) * 3, c),
    );
    // Yellow safety railings, storage tanks and a pipe run to the transformer yard.
    const yellow = new THREE.MeshStandardMaterial({
      color: "#eab308",
      metalness: 0.5,
      roughness: 0.45,
    });
    const railPosts: THREE.Matrix4[] = [];
    const railBars: THREE.Matrix4[] = [];
    const railing = (cx: number, cz: number, w: number, d: number) => {
      const c = [
        [-w / 2, -d / 2],
        [w / 2, -d / 2],
        [w / 2, d / 2],
        [-w / 2, d / 2],
      ] as const;
      for (let k = 0; k < 4; k++) {
        const [ax, az] = c[k]!;
        const [bx, bz] = c[(k + 1) % 4]!;
        const len = Math.hypot(bx - ax, bz - az);
        const n = Math.ceil(len / 2.5);
        for (let i = 0; i < n; i++)
          railPosts.push(at(cx + ax + ((bx - ax) * i) / n, 0.6, cz + az + ((bz - az) * i) / n));
        const yaw = Math.atan2(-(bz - az), bx - ax);
        for (const y of [0.6, 1.15])
          railBars.push(at(cx + (ax + bx) / 2, y, cz + (az + bz) / 2, yaw, 0, len, 1, 1));
      }
    };
    railing(ix + 90, iz + 62, 46, 12);
    railing(ix, iz, 22, 22);
    const tankMat = new THREE.MeshStandardMaterial({
      color: "#e7e5e4",
      roughness: 0.5,
      metalness: 0.2,
    });
    apron(ix + 150, iz + 40, 22, 66);
    for (const tz of [iz + 18, iz + 40, iz + 62]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 10, 32), tankMat);
      t.position.set(ix + 150, 5, tz);
      t.castShadow = true;
      t.receiveShadow = true;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(6.1, 0.12, 6, 32), yellow);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(ix + 150, 10.6, tz);
      g.add(t, ring);
      railing(ix + 150, tz, 13, 13);
    }
    const pipeMat = new THREE.MeshStandardMaterial({
      color: "#64748b",
      metalness: 0.7,
      roughness: 0.35,
    });
    for (const pz of [iz + 61, iz + 63.2]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 32, 12), pipeMat);
      p.rotation.z = Math.PI / 2;
      p.position.set(ix + 128, 1.4, pz);
      p.castShadow = true;
      g.add(p);
    }
    for (let x = ix + 114; x <= ix + 142; x += 4) block(0.3, 1, 3.6, x, iz + 62.1, "#475569");
    g.add(
      instanced(new THREE.CylinderGeometry(0.05, 0.05, 1.2, 5), yellow, railPosts),
      instanced(new THREE.BoxGeometry(1, 0.08, 0.08), yellow, railBars),
    );
    const heat = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: glow("#ffffff", 1.6),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    heat.rotation.x = -Math.PI / 2;
    heat.position.set(ix, 0.5, iz);
    g.add(heat);
  } else if (s.incident.category === "TRAFFIC") {
    road(ix, iz, 1400, 30, 0);
    block(5, 2, 2.4, ix - 6, iz - 4, "#f59e0b");
    block(5, 2, 2.4, ix + 4, iz + 3, "#e5e7eb");
  } else {
    block(8, 0.4, 8, ix, iz, "#22c55e");
  }

  const spots: { x: number; z: number; h: number }[] = [];
  for (let i = 0; i < 160; i++) {
    const x = ix + (rand() - 0.5) * 900;
    const z = iz + (rand() - 0.5) * 900;
    if (Math.hypot(x - ix, z - iz) < s.incident.hazardRadiusM * 3) continue;
    if (s.drones.some((d) => Math.hypot(x - d.home.x, z + d.home.y) < 40)) continue;
    if (roads.some((r) => segDist(x, z, r.ax, r.az, r.bx, r.bz) < r.half + 3)) continue;
    if (onGridStreet(x, z)) continue;
    if ([...named, ...district].some((l) => lotsOverlap(l, { x, z, hw: 0, hd: 0 }, 4))) continue;
    spots.push({ x, z, h: 4 + rand() * 4 });
  }
  const frond = new THREE.BoxGeometry(0.9, 0.06, 5);
  frond.translate(0, 0, 2.5);
  const trunkMats: THREE.Matrix4[] = [];
  const frondMats: THREE.Matrix4[] = [];
  for (const t of spots) {
    const h = t.h * 1.6;
    trunkMats.push(at(t.x, h / 2, t.z, 0, 0, 1, h, 1));
    for (let k = 0; k < 8; k++) {
      frondMats.push(at(t.x, h, t.z, (k * Math.PI) / 4 + rand() * 0.4, 0.35 + rand() * 0.3));
    }
  }
  g.add(
    instanced(
      new THREE.CylinderGeometry(0.28, 0.42, 1, 7),
      new THREE.MeshStandardMaterial({ color: "#7a6247", roughness: 1 }),
      trunkMats,
    ),
    instanced(
      frond,
      new THREE.MeshStandardMaterial({ color: "#4d7a34", roughness: 0.9, flatShading: true }),
      frondMats,
    ),
  );

  const padTex = padTexture();
  const padLight = new THREE.MeshBasicMaterial({ color: glow("#38bdf8", 3) });
  for (const d of s.drones) {
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(6, 32),
      new THREE.MeshStandardMaterial({ map: padTex, roughness: 0.8 }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(d.home.x, 0.3, -d.home.y);
    pad.receiveShadow = true;
    g.add(pad);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), padLight);
      l.position.set(d.home.x + Math.cos(a) * 6.3, 0.4, -d.home.y + Math.sin(a) * 6.3);
      g.add(l);
    }
  }
  const xs = s.drones.map((d) => d.home.x);
  const zs = s.drones.map((d) => -d.home.y);
  apron(
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...zs) + Math.max(...zs)) / 2,
    Math.max(...xs) - Math.min(...xs) + 36,
    Math.max(...zs) - Math.min(...zs) + 36,
  );
  tag(
    "Drone base · ground control",
    (Math.min(...xs) + Math.max(...xs)) / 2,
    1,
    Math.max(...zs) + 24,
  );
  return g;
}

/** Frees the GPU buffers and textures held by a subtree; three.js does not do this on removal. */
export function disposeTree(root: THREE.Object3D): void {
  const freed = new Set<{ dispose(): void }>();
  const free = (x: { dispose(): void }) => {
    if (!freed.has(x)) {
      freed.add(x);
      x.dispose();
    }
  };
  root.traverse((o) => {
    if (o instanceof THREE.Light) o.dispose();
    const m = o as Partial<THREE.Mesh>;
    if (m.geometry) free(m.geometry);
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) free(v);
      free(mat);
    }
  });
}
