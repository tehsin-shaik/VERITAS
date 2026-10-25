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
  road((hx + ix) / 2, (hz + iz) / 2 + 20, Math.hypot(dx, dz) + 120, 10, -Math.atan2(dz, dx));
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const poles: THREE.Matrix4[] = [];
  const heads: THREE.Matrix4[] = [];
  for (let t = 20; t < len; t += 45) {
    for (const side of [-1, 1]) {
      const px = hx + ux * t - uz * 8 * side;
      const pz = hz + uz * t + ux * 8 * side + 20;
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

  for (const b of LAYOUTS[s.incident.category] ?? []) {
    const side = new THREE.MeshStandardMaterial({
      map: windowTexture(rand),
      emissive: "#ffffff",
      emissiveMap: windowTexture(rand),
      emissiveIntensity: 1.4,
      roughness: 0.6,
      metalness: 0.2,
    });
    const roof = new THREE.MeshStandardMaterial({ color: "#252f3d", roughness: 0.9 });
    const m = block(b.w, b.h, b.d, ix + b.dx, iz - b.dy, side);
    (m.material as THREE.Material[] | THREE.Material) = [side, side, roof, roof, side, side];
    for (let k = 0; k < 2; k++) {
      const u = block(4 + rand() * 4, 2.5, 3 + rand() * 3, 0, 0, "#3b4552");
      u.position.set(
        ix + b.dx + (rand() - 0.5) * b.w * 0.6,
        b.h + 1.25,
        iz - b.dy + (rand() - 0.5) * b.d * 0.6,
      );
    }
    tag(b.name, ix + b.dx, b.h + 6, iz - b.dy);
    apron(ix + b.dx, iz - b.dy, b.w + 24, b.d + 24);
  }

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
        if (Math.abs((qx - hx) * uz - (qz - hz - 20) * ux) < 19) continue;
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
