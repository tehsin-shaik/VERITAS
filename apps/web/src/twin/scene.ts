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

/** Quadcopter built from primitives: body, four arms, four rotor discs. */
export function makeDrone(color: string, ghost = false): DroneMesh {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.3,
    roughness: 0.5,
    emissive: color,
    emissiveIntensity: 0.25,
    transparent: ghost,
    opacity: ghost ? 0.45 : 1,
  });
  group.add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 1.6), mat));
  const rotors: THREE.Mesh[] = [];
  const armMat = new THREE.MeshStandardMaterial({
    color: "#cbd5e1",
    transparent: ghost,
    opacity: ghost ? 0.4 : 1,
  });
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 0.2), armMat);
    arm.rotation.y = a;
    arm.position.set(Math.cos(a) * 1.1, 0, -Math.sin(a) * 1.1);
    group.add(arm);
    const rotor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 0.9, 0.05, 20),
      new THREE.MeshBasicMaterial({ color: "#e2e8f0", transparent: true, opacity: 0.35 }),
    );
    rotor.position.set(Math.cos(a) * 2.1, 0.3, -Math.sin(a) * 2.1);
    rotors.push(rotor);
    group.add(rotor);
  }
  return {
    group,
    setColor: (c) => {
      mat.color.set(c);
      mat.emissive.set(c);
    },
    spin: (angle) => rotors.forEach((r) => (r.rotation.y = angle)),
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

function windowTexture(rand: () => number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#111c2e";
  g.fillRect(0, 0, 64, 128);
  for (let y = 6; y < 124; y += 10) {
    for (let x = 4; x < 60; x += 9) {
      g.fillStyle = rand() < 0.35 ? "#fcd34d" : "#1c2a40";
      g.fillRect(x, y, 5, 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

/** Procedural site: ground, roads, named buildings, trees, the incident asset and drone pads. */
export function buildSite(s: MissionSnapshot | null, label: Label): THREE.Group {
  const g = new THREE.Group();
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1800, 1800),
    new THREE.MeshStandardMaterial({ color: "#0b1626", roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  g.add(ground);
  const grid = new THREE.GridHelper(1800, 90, "#16304d", "#0f2136");
  grid.position.y = 0.1;
  g.add(grid);
  if (!s) return g;

  const rand = rng(s.incident.id.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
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
    g.add(m);
    return m;
  };
  const tag = (text: string, x: number, y: number, z: number, cls = "lbl-site") => {
    const l = label(cls);
    l.element.textContent = text;
    l.position.set(x, y, z);
    g.add(l);
  };
  const road = (x: number, z: number, len: number, width: number, rot: number) => {
    const r = new THREE.Mesh(
      new THREE.PlaneGeometry(len, width),
      new THREE.MeshStandardMaterial({ color: "#1a2433" }),
    );
    r.rotation.set(-Math.PI / 2, 0, rot);
    r.position.set(x, 0.25, z);
    g.add(r);
  };

  const home = s.drones[0]?.home ?? { x: 0, y: 0, z: 0 };
  const hx = home.x;
  const hz = -home.y;
  const dx = ix - hx;
  const dz = iz - hz;
  road((hx + ix) / 2, (hz + iz) / 2 + 20, Math.hypot(dx, dz) + 120, 10, -Math.atan2(dz, dx));

  for (const b of LAYOUTS[s.incident.category] ?? []) {
    const side = new THREE.MeshStandardMaterial({
      map: windowTexture(rand),
      emissive: "#ffffff",
      emissiveMap: windowTexture(rand),
      emissiveIntensity: 0.6,
    });
    const roof = new THREE.MeshStandardMaterial({ color: "#1e293b" });
    const m = block(b.w, b.h, b.d, ix + b.dx, iz - b.dy, side);
    (m.material as THREE.Material[] | THREE.Material) = [side, side, roof, roof, side, side];
    tag(b.name, ix + b.dx, b.h + 6, iz - b.dy);
  }

  if (s.incident.category === "FIRE") {
    const panelMat = new THREE.MeshStandardMaterial({
      color: "#1d4ed8",
      metalness: 0.6,
      roughness: 0.3,
    });
    for (let r = -4; r <= 4; r++) {
      for (let c = -3; c <= 3; c++) {
        const panel = block(26, 1, 8, ix + c * 34 - 20, iz + r * 18 + 70, panelMat);
        panel.position.y = 2;
        panel.rotation.x = -0.35;
      }
    }
    block(14, 8, 10, ix, iz, "#475569");
  } else if (s.incident.category === "TRAFFIC") {
    road(ix, iz, 1400, 30, 0);
    block(5, 2, 2.4, ix - 6, iz - 4, "#f59e0b");
    block(5, 2, 2.4, ix + 4, iz + 3, "#e5e7eb");
  } else {
    block(8, 0.4, 8, ix, iz, "#22c55e");
  }

  const treeMat = new THREE.MeshStandardMaterial({ color: "#14532d", roughness: 1 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: "#3f2d1d" });
  for (let i = 0; i < 140; i++) {
    const x = ix + (rand() - 0.5) * 900;
    const z = iz + (rand() - 0.5) * 900;
    if (Math.hypot(x - ix, z - iz) < s.incident.hazardRadiusM * 3) continue;
    const h = 4 + rand() * 4;
    const crown = new THREE.Mesh(new THREE.ConeGeometry(2.5, h, 6), treeMat);
    crown.position.set(x, h / 2 + 1.5, z);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.5), trunkMat);
    trunk.position.set(x, 0.75, z);
    g.add(crown, trunk);
  }

  for (const d of s.drones) {
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(6, 24),
      new THREE.MeshBasicMaterial({ color: "#334155" }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(d.home.x, 0.3, -d.home.y);
    g.add(pad);
  }
  tag("Drone base · ground control", hx + 15, 10, hz + 10);
  return g;
}
