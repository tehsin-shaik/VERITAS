import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { DroneView, MissionSnapshot } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import { buildSite, disposeTree, glow, makeDrone, ring, type DroneMesh } from "./scene.js";
import { FEED_H, FEED_W, publishFeed } from "../lib/feed.js";
import { fmtT } from "../lib/mission.js";

/** Sim frame is x east, y north, z up; three.js is y up. */
const toThree = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.z, -p.y);
const DRONE_SCALE = 4;
/** Below this the nav estimate is as good as the true position, so the error is not tagged. */
const NAV_TAG_MIN_M = 5;
export type CameraMode = "AUTO" | "ORBIT" | "FOLLOW" | "TOP";

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

function label(cls: string): CSS2DObject {
  const el = document.createElement("div");
  el.className = `lbl ${cls}`;
  return new CSS2DObject(el);
}
/** CSS2D labels live in the DOM; removing their parent from the scene does not remove them. */
/** Wide lines (WebGL draws plain lines 1 px wide). Old geometry is disposed on every update. */
function setLine(line: Line2, pts: THREE.Vector3[]) {
  const g = new LineGeometry();
  g.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
  line.geometry.dispose();
  line.geometry = g;
  line.computeLineDistances();
}

function dropLabels(o: THREE.Object3D) {
  o.traverse((c) => {
    if (c instanceof CSS2DObject) c.element.remove();
  });
}
const setText = (o: CSS2DObject, text: string) => {
  if (o.element.textContent !== text) o.element.textContent = text;
};

function droneActivity(d: DroneView, s: MissionSnapshot): string {
  if (d.status === "QUARANTINED") return "QUARANTINED";
  if (!d.airborne) return d.status === "MAINTENANCE" ? "MAINTENANCE" : "ON PAD";
  if (d.id !== s.assignedId) return "AIRBORNE";
  if (["ON_SCENE", "ASSESSING", "AWAITING_APPROVAL"].includes(s.state)) return "HOVER";
  if (s.state === "MITIGATING") return "SPRAYING";
  if (s.state === "NAV_RECOVERY" || s.state === "CYBER_ALERT") return "VO NAV";
  return s.terminal ? "RETURNING" : "EN ROUTE";
}

/** Film-style grade applied after tone mapping: muted colour, cool shadows, warm highlights, vignette. */
const GradeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 col = mix(vec3(l), c.rgb, 0.75);
  col *= mix(vec3(0.88, 0.98, 1.06), vec3(1.04, 1.0, 0.93), smoothstep(0.15, 0.75, l));
  col = (col - 0.5) * 1.18 + 0.5;
  float v = smoothstep(0.95, 0.35, length(vUv - 0.5) * 1.3);
  col *= mix(0.45, 1.0, v);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
}`,
};

const NIGHT = new THREE.Color("#161b22");
const EDGE = new THREE.LineBasicMaterial({ color: "#e2e8f0", transparent: true, opacity: 0.12 });

/** Night look: darken the daylight materials and trace building edges in cyan. */
function nightify(root: THREE.Object3D) {
  const seen = new Set<THREE.Material>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  const box = new THREE.Box3();
  for (const m of meshes) {
    for (const mat of [m.material].flat()) {
      if (seen.has(mat) || !(mat instanceof THREE.MeshStandardMaterial)) continue;
      seen.add(mat);
      if (!mat.userData.keepColor) mat.color.lerp(NIGHT, 0.35);
    }
    if (m instanceof THREE.InstancedMesh || m.geometry.attributes.position!.count > 200) continue;
    box.setFromObject(m);
    if (box.max.y - box.min.y > 6) {
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), EDGE));
    }
  }
}

/** The physical sky is far brighter than the lit site; scale it so it stays under the bloom threshold. */
function dimmed(sky: Sky): Sky {
  sky.material.fragmentShader = sky.material.fragmentShader.replace(
    "gl_FragColor = vec4( retColor, 1.0 );",
    "gl_FragColor = vec4( retColor * 0.55, 1.0 );",
  );
  return sky;
}

/** A soft round sprite so spray droplets read as mist rather than square points. */
function dropletTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (!g) return null;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.5, "rgba(255,255,255,0.8)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function Twin(props: {
  store: MissionStore;
  tracked: string | null;
  /** The selected preset's site and parked fleet, drawn until a mission starts. */
  preview?: MissionSnapshot | null;
  /** Overrides the chosen camera mode while set (the guided intro). */
  camera?: CameraMode | undefined;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<CameraMode>("AUTO");
  const [resetTick, setResetTick] = useState(0);
  const [quality, setQuality] = useState<"HIGH" | "FAST">(() =>
    typeof localStorage !== "undefined" && localStorage.getItem("edr.twin.quality") === "FAST"
      ? "FAST"
      : "HIGH",
  );
  const [showLegend, setShowLegend] = useState(false);
  const latest = useRef({ ...props, mode, resetTick, quality });
  latest.current = { ...props, mode: props.camera ?? mode, resetTick, quality };
  const modeRef = useRef(setMode);
  modeRef.current = setMode;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    // Software renderers (no GPU) cannot keep up with bloom and soft shadows.
    const gl = renderer.getContext();
    const gpuInfo = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = gpuInfo ? String(gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL)) : "";
    if (/swiftshader|llvmpipe|software/i.test(gpu) && !localStorage.getItem("edr.twin.quality")) {
      setQuality("FAST");
    }
    const labels = new CSS2DRenderer();
    labels.domElement.className = "twin-labels";
    el.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    // Mid-afternoon sun: crisp shadows, cool sky fill, neutral haze.
    const sunDir = new THREE.Vector3().setFromSphericalCoords(
      1,
      THREE.MathUtils.degToRad(90 - 48),
      THREE.MathUtils.degToRad(215),
    );
    const sky = dimmed(new Sky());
    sky.scale.setScalar(3000);
    sky.material.uniforms["turbidity"]!.value = 2;
    sky.material.uniforms["rayleigh"]!.value = 1.2;
    sky.material.uniforms["mieCoefficient"]!.value = 0.002;
    sky.material.uniforms["mieDirectionalG"]!.value = 0.8;
    sky.material.uniforms["sunPosition"]!.value.copy(sunDir);
    scene.add(sky);
    const haze = new THREE.Color("#121925");
    scene.fog = new THREE.FogExp2(haze, 0.0007);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = dimmed(new Sky());
    envSky.scale.setScalar(1000);
    for (const [n, v] of Object.entries(sky.material.uniforms))
      envSky.material.uniforms[n]!.value = v.value;
    envScene.add(envSky);
    const envMap = pmrem.fromScene(envScene).texture;
    disposeTree(envScene);
    scene.environment = envMap;
    scene.environmentIntensity = 0.45;
    const camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
    camera.position.set(40, 170, 120);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.1;
    // Past this the haze swallows the site and HQ glow turns the view white.
    controls.minDistance = 25;
    controls.maxDistance = 650;
    controls.addEventListener("start", () => {
      if (latest.current.mode === "AUTO") modeRef.current("ORBIT");
    });
    scene.add(new THREE.HemisphereLight("#c4d2ea", "#2b2620", 1.0));
    const sun = new THREE.DirectionalLight("#ffe4c4", 2.2);
    sun.position.copy(sunDir).multiplyScalar(600);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, {
      left: -420,
      right: 420,
      top: 420,
      bottom: -420,
      near: 10,
      far: 1400,
    });
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.4;
    scene.add(sun, sun.target);

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 6, distanceExponent: 1.5, thickness: 4, scale: 1.2 });
    ao.blendIntensity = 1.1;
    composer.addPass(ao);
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.3, 1.0);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(new ShaderPass(GradeShader));

    let siteKey = "";
    let lastReset = 0;
    const dynamic = new THREE.Group();
    scene.add(dynamic);
    let site: THREE.Group | null = null;
    const drones = new Map<string, { mesh: DroneMesh; tag: CSS2DObject; parked: boolean }>();
    const trails = new Map<string, Line2>();
    const plans = new Map<string, Line2>();
    const trailMat = new LineMaterial({ color: glow("#38bdf8", 1.6), linewidth: 5 });
    const planMat = new LineMaterial({
      color: glow("#7dd3fc", 1.3),
      linewidth: 2,
      dashed: true,
      dashSize: 6,
      gapSize: 5,
    });
    let linesAt = -1;
    const hazard = ring(1, "#f87171", 0.9);
    (hazard.material as THREE.MeshBasicMaterial).color = glow("#f87171", 2.5);
    const exclusion = ring(1, "#f87171", 0.22, true);
    const assetTag = label("lbl-asset");
    const exclusionTag = label("lbl-crit");
    const ghost = makeDrone("#fbbf24", true);
    ghost.group.scale.setScalar(DRONE_SCALE);
    const ghostRing = ring(1, "#fbbf24", 0.8);
    const ghostTag = label("lbl-warn");
    const ghostLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: "#fbbf24", dashSize: 6, gapSize: 4 }),
    );
    const fx = (color: string, opacity: number) =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    const beacon = new THREE.Group();
    beacon.add(
      new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 220, 12, 1, true), fx("#fb7185", 0.55)),
      new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 220, 16, 1, true), fx("#f43f5e", 0.07)),
    );
    const coneGeo = new THREE.ConeGeometry(1, 1, 40, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(-Math.PI / 2);
    const camCone = new THREE.Mesh(coneGeo, fx("#e2e8f0", 0.07));
    const navRing = ring(1, "#5eead4", 0.75);
    const plumb = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: "#94a3b8", transparent: true, opacity: 0.5 }),
    );
    const footRing = ring(3, "#94a3b8", 0.6);
    dynamic.add(beacon, camCone, navRing, plumb, footRing);
    dynamic.add(
      hazard,
      exclusion,
      assetTag,
      exclusionTag,
      ghost.group,
      ghostRing,
      ghostTag,
      ghostLine,
    );
    const SPRAY = 480;
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPRAY * 3), 3));
    const spray = new THREE.Points(
      sprayGeo,
      new THREE.PointsMaterial({
        color: "#7dd3fc",
        map: dropletTexture(),
        size: 2.6,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const mist = new THREE.Mesh(
      new THREE.CircleGeometry(1, 48),
      new THREE.MeshBasicMaterial({
        color: "#7dd3fc",
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );
    mist.rotation.x = -Math.PI / 2;
    scene.add(mist);
    // Spray is real water, so it stays visible to the onboard camera; overlays in `dynamic` do not.
    scene.add(spray);

    // Synthetic onboard camera: a gimbal on the responder, kept pointed at the incident.
    const droneCam = new THREE.PerspectiveCamera(60, FEED_W / FEED_H, 0.5, 3000);
    const feedCanvas = document.createElement("canvas");
    feedCanvas.width = FEED_W;
    feedCanvas.height = FEED_H;
    const feedCtx = feedCanvas.getContext("2d");
    const camDir = new THREE.Vector3();
    let feedAt = -1;

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      // Fast mode renders at 1x: software renderers are bound by pixel count.
      renderer.setPixelRatio(
        latest.current.quality === "HIGH" ? Math.min(window.devicePixelRatio, 2) : 1,
      );
      renderer.setSize(w, h);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      trailMat.resolution.set(w, h);
      planMat.resolution.set(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    let wasHigh = latest.current.quality === "HIGH";
    ro.observe(el);
    resize();

    const desired = new THREE.Vector3();
    const focus = new THREE.Vector3();
    const base = new THREE.Vector3();
    const siteMin = new THREE.Vector3(-800, 0, -800);
    const siteMax = new THREE.Vector3(800, 200, 800);
    const projected = new THREE.Vector3();
    const screenBox = (o: CSS2DObject): Box | null => {
      projected.setFromMatrixPosition(o.matrixWorld).project(camera);
      if (projected.z > 1) return null;
      const { width, height } = labels.getSize();
      return {
        x: ((projected.x + 1) * width) / 2,
        y: ((1 - projected.y) * height) / 2,
        w: o.element.offsetWidth + 6,
        h: o.element.offsetHeight + 4,
      };
    };
    // Parked drones sit 10 m apart: stack their labels upward on screen so they clear each
    // other and the site labels (e.g. the drone base) instead of piling on top of one another.
    const declutter = () => {
      const placed: Box[] = [];
      site?.traverse((c) => {
        const b = c instanceof CSS2DObject && c.element.style.display !== "none" && screenBox(c);
        if (b) placed.push(b);
      });
      const parked: { tag: CSS2DObject; b: Box }[] = [];
      for (const m of drones.values()) {
        const b = m.parked ? screenBox(m.tag) : null;
        if (b) parked.push({ tag: m.tag, b });
        else m.tag.element.style.marginTop = "";
      }
      parked.sort((p, q) => q.b.y - p.b.y);
      for (const { tag, b } of parked) {
        let off = 0;
        while (off < 400 && placed.some((p) => overlaps(p, { ...b, y: b.y - off }))) off += b.h;
        placed.push({ ...b, y: b.y - off });
        tag.element.style.marginTop = off ? `${-off}px` : "";
      }
    };
    let raf = 0;
    const clock = new THREE.Clock();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const time = clock.getElapsedTime();
      const { store, tracked, mode, resetTick, preview } = latest.current;
      const s = store.snapshot ?? preview ?? null;
      const key = s ? s.runId : "";
      if (key !== siteKey) {
        siteKey = key;
        if (site) {
          dropLabels(site);
          scene.remove(site);
          disposeTree(site);
        }
        for (const d of drones.values()) {
          dropLabels(d.mesh.group);
          dynamic.remove(d.mesh.group);
        }
        for (const l of [...trails.values(), ...plans.values()]) dynamic.remove(l);
        drones.clear();
        trails.clear();
        plans.clear();
        linesAt = -1;
        site = buildSite(s, label);
        nightify(site);
        scene.add(site);
        if (s) {
          const p = toThree(s.incident.position);
          sun.position.copy(sunDir).multiplyScalar(600).add(p);
          sun.target.position.copy(p);
        }
      }
      if (s) {
        const inc = toThree(s.incident.position);
        const active = !s.terminal && s.state !== "IDLE";
        const exclusionR = s.incident.hazardRadiusM * 2.2;
        hazard.position.set(inc.x, 0.6, inc.z);
        hazard.scale.setScalar(s.incident.hazardRadiusM * (1 + 0.06 * Math.sin(time * 3)));
        exclusion.position.copy(hazard.position);
        exclusion.scale.setScalar(exclusionR);
        hazard.visible = exclusion.visible = exclusionTag.visible = active;
        assetTag.position.set(inc.x, 1, inc.z);
        setText(assetTag, `${s.incident.assetName}${s.incident.energized ? " · energized" : ""}`);
        exclusionTag.position.set(inc.x + exclusionR * 0.7, 2, inc.z + exclusionR * 0.7);
        setText(exclusionTag, `EXCLUSION ${Math.round(exclusionR)} m`);

        for (const d of s.drones) {
          let m = drones.get(d.id);
          if (!m) {
            const mesh = makeDrone("#5eead4");
            mesh.group.scale.setScalar(DRONE_SCALE);
            const tag = label("lbl-drone");
            tag.position.set(0, 3, 0);
            mesh.group.add(tag);
            const ring = new THREE.Mesh(
              new THREE.RingGeometry(2.2, 2.8, 40),
              new THREE.MeshBasicMaterial({
                color: "#f87171",
                transparent: true,
                opacity: 0.85,
                side: THREE.DoubleSide,
                depthWrite: false,
              }),
            );
            ring.name = "quarantine-ring";
            ring.rotation.x = -Math.PI / 2;
            ring.visible = false;
            mesh.group.add(ring);
            m = { mesh, tag, parked: true };
            drones.set(d.id, m);
            dynamic.add(mesh.group);
          }
          m.mesh.group.position.lerp(toThree(d.pos), 0.35);
          const color =
            d.status === "QUARANTINED"
              ? "#f87171"
              : d.id === s.assignedId
                ? "#38bdf8"
                : d.status === "MAINTENANCE"
                  ? "#64748b"
                  : "#5eead4";
          m.mesh.setColor(color);
          const ring = m.mesh.group.getObjectByName("quarantine-ring");
          if (ring) {
            ring.visible = d.status === "QUARANTINED";
            ring.scale.setScalar(1 + 0.15 * Math.sin(time * 4));
          }
          m.mesh.spin(d.airborne ? time * 40 : 0);
          const navErr = Math.hypot(d.nav.x - d.pos.x, d.nav.y - d.pos.y);
          const navLine =
            d.id === s.assignedId && d.airborne && navErr >= NAV_TAG_MIN_M
              ? `\nNAV ±${navErr.toFixed(1)} m · ${d.gnssIsolated ? "VO + IMU" : "GNSS fused"}`
              : "";
          setText(m.tag, `${d.id} · ${droneActivity(d, s)}${navLine}`);
          m.parked = !d.airborne;
          m.tag.element.dataset.tone =
            d.status === "QUARANTINED" ? "crit" : d.id === s.assignedId ? "info" : "muted";
          if (s.t !== linesAt) {
            let trail = trails.get(d.id);
            if (!trail) {
              trail = new Line2(new LineGeometry(), trailMat);
              trails.set(d.id, trail);
              dynamic.add(trail);
            }
            const pts = store.trails[d.id] ?? [];
            trail.visible = pts.length > 0;
            if (trail.visible) {
              setLine(trail, [
                toThree(d.home),
                ...pts.map(([x, y, z]) => toThree({ x, y, z })),
                toThree(d.pos),
              ]);
            }
            let plan = plans.get(d.id);
            if (!plan) {
              plan = new Line2(new LineGeometry(), planMat);
              plans.set(d.id, plan);
              dynamic.add(plan);
            }
            plan.visible = d.route.length > 0;
            if (plan.visible) setLine(plan, [toThree(d.pos), ...d.route.map(toThree)]);
          }
        }

        linesAt = s.t;
        const a = s.drones.find((d) => d.id === s.assignedId);
        const offset = a?.gnss ? Math.hypot(a.gnss.x - a.pos.x, a.gnss.y - a.pos.y) : 0;
        const spoofed = offset > 15;
        ghost.group.visible = ghostRing.visible = ghostLine.visible = ghostTag.visible = spoofed;
        if (a?.gnss && spoofed) {
          const g = toThree(a.gnss);
          ghost.group.position.copy(g);
          ghostRing.position.set(g.x, 0.8, g.z);
          ghostRing.scale.setScalar(25 + 4 * Math.sin(time * 4));
          ghostTag.position.set(g.x, g.y + 10, g.z);
          setText(ghostTag, `SPOOFED GNSS FIX · ${Math.round(offset)} m off`);
          ghostLine.geometry.setFromPoints([toThree(a.pos), g]);
          ghostLine.computeLineDistances();
        }

        beacon.visible = active;
        beacon.position.set(inc.x, 110, inc.z);
        const flying = Boolean(a?.airborne);
        camCone.visible = navRing.visible = plumb.visible = footRing.visible = flying;
        if (a && flying) {
          const p = toThree(a.pos);
          const dist = p.distanceTo(inc);
          camCone.visible = dist < 220;
          camCone.position.copy(p);
          camCone.lookAt(inc);
          const r = Math.max(6, s.incident.hazardRadiusM * 0.5);
          camCone.scale.set(r, r, dist);
          const navErr = Math.hypot(a.nav.x - a.pos.x, a.nav.y - a.pos.y);
          navRing.position.copy(p);
          navRing.scale.setScalar(10 + navErr * 3);
          plumb.geometry.setFromPoints([p, new THREE.Vector3(p.x, 0.5, p.z)]);
          footRing.position.set(p.x, 0.5, p.z);
        }

        spray.visible = s.state === "MITIGATING" && Boolean(a);
        mist.visible = spray.visible;
        if (spray.visible && a) {
          const from = toThree(a.pos);
          const pos = sprayGeo.getAttribute("position") as THREE.BufferAttribute;
          for (let i = 0; i < SPRAY; i++) {
            const k = (time * 0.7 + i / SPRAY) % 1;
            // A cone of droplets that widens as it falls from the drone onto the asset.
            const spread = 1 + k * 11;
            const ang = i * 2.39996;
            const r = spread * Math.sqrt(((i * 0.618034) % 1) + 0.05);
            pos.setXYZ(
              i,
              from.x + (inc.x - from.x) * k + Math.cos(ang) * r,
              from.y - 1.5 + (2 - from.y) * k * k,
              from.z + (inc.z - from.z) * k + Math.sin(ang) * r,
            );
          }
          pos.needsUpdate = true;
          mist.position.set(inc.x, 0.6, inc.z);
          mist.scale.setScalar(10 + Math.sin(time * 2) * 1.5);
        }

        const follow = (tracked && drones.get(tracked)) || (a && drones.get(a.id));
        if (resetTick !== lastReset) {
          lastReset = resetTick;
          camera.position.set(inc.x - 150, 180, inc.z + 160);
          controls.target.copy(inc);
        }
        if (mode === "AUTO") {
          if (!store.snapshot && drones.size > 0) {
            // Idle preview: frame the parked fleet and the incident together.
            base.set(0, 0, 0);
            for (const d of drones.values()) base.add(d.mesh.group.position);
            base.divideScalar(drones.size);
            focus.copy(base).lerp(inc, 0.5);
            const span = Math.max(150, base.distanceTo(inc));
            // Look across the base-to-incident line so both sit side by side, with a gentle sway.
            const ang = Math.atan2(inc.z - base.z, inc.x - base.x) + Math.PI / 2;
            const sway = ang + Math.sin(time * 0.05) * 0.35;
            desired.set(
              focus.x + Math.cos(sway) * span * 0.95,
              span * 0.55,
              focus.z + Math.sin(sway) * span * 0.95,
            );
          } else {
            focus.copy(follow ? follow.mesh.group.position : inc).lerp(inc, 0.5);
            const ang = time * 0.05;
            desired.set(focus.x - Math.cos(ang) * 150, 110, focus.z + Math.sin(ang) * 150);
          }
          camera.position.lerp(desired, 0.02);
          controls.target.lerp(focus, 0.05);
        } else if (mode === "FOLLOW" && follow) {
          const p = follow.mesh.group.position;
          desired.set(p.x - 60, p.y + 45, p.z + 60);
          camera.position.lerp(desired, 0.06);
          controls.target.lerp(p, 0.1);
        } else if (mode === "TOP") {
          desired.set(inc.x, 520, inc.z + 1);
          camera.position.lerp(desired, 0.08);
          controls.target.lerp(inc, 0.1);
        }
      }
      controls.target.clamp(siteMin, siteMax);
      controls.update();
      const responder = s?.assignedId ? drones.get(s.assignedId) : undefined;
      if (
        s &&
        responder &&
        feedCtx &&
        time - feedAt > 0.1 &&
        el.clientWidth >= FEED_W &&
        el.clientHeight >= FEED_H
      ) {
        feedAt = time;
        const inc = toThree(s.incident.position);
        const p = responder.mesh.group.position;
        droneCam.position.set(p.x, Math.max(p.y - 1.2, 1.5), p.z);
        const aim = inc.clone();
        if (Math.hypot(aim.x - p.x, aim.z - p.z) < 3) aim.z -= 4;
        droneCam.lookAt(aim);
        droneCam.updateMatrixWorld();
        // Draw into the bottom-left corner, copy it out, then let the main view overwrite it.
        dynamic.visible = false;
        renderer.shadowMap.autoUpdate = false;
        renderer.setViewport(0, 0, FEED_W, FEED_H);
        renderer.setScissor(0, 0, FEED_W, FEED_H);
        renderer.setScissorTest(true);
        renderer.render(scene, droneCam);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, el.clientWidth, el.clientHeight);
        renderer.shadowMap.autoUpdate = true;
        dynamic.visible = true;
        const c = renderer.domElement;
        const pr = renderer.getPixelRatio();
        feedCtx.drawImage(
          c,
          0,
          c.height - FEED_H * pr,
          FEED_W * pr,
          FEED_H * pr,
          0,
          0,
          FEED_W,
          FEED_H,
        );
        const dist = droneCam.position.distanceTo(inc);
        const v = inc.project(droneCam);
        const inFrame = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
        const fy = 1 / Math.tan(THREE.MathUtils.degToRad(droneCam.fov / 2));
        droneCam.getWorldDirection(camDir);
        publishFeed({
          droneId: s.assignedId!,
          image: feedCanvas,
          target: inFrame
            ? {
                x: ((v.x + 1) / 2) * FEED_W,
                y: ((1 - v.y) / 2) * FEED_H,
                r: (s.incident.hazardRadiusM / Math.max(dist, 1)) * fy * (FEED_H / 2),
              }
            : null,
          headingDeg: THREE.MathUtils.radToDeg(Math.atan2(camDir.x, -camDir.z)),
          at: performance.now(),
        });
      }
      const high = latest.current.quality === "HIGH";
      if (high !== wasHigh) {
        wasHigh = high;
        resize();
      }
      if (sun.castShadow !== high) sun.castShadow = high;
      // The scattering sky is costly per pixel; Fast mode uses a flat haze colour.
      sky.visible = false;
      scene.background = haze;
      if (high) composer.render();
      else renderer.render(scene, camera);
      labels.render(scene, camera);
      declutter();
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      for (const p of composer.passes) p.dispose();
      composer.dispose();
      disposeTree(scene);
      envMap.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      el.replaceChildren();
    };
  }, []);

  const s = props.store.snapshot;
  return (
    <div className="twin-wrap">
      <div className="twin" ref={host} />
      <div className="twin-top">
        <div className="chips">
          {s && <span className="chip">{s.state.replaceAll("_", " ").toLowerCase()}</span>}
          {s && <span className="chip mono">T+{fmtT(s.t)}</span>}
          {s && (
            <span className="chip info">
              {s.source === "PX4_SITL" ? "PX4 SITL" : "SIM"} ×{s.speed}
            </span>
          )}
        </div>
        <div className="seg">
          {(["AUTO", "ORBIT", "FOLLOW", "TOP"] as const).map((m) => (
            <button key={m} className={m === mode ? "active" : ""} onClick={() => setMode(m)}>
              {m === "TOP" ? "Top-down" : m[0] + m.slice(1).toLowerCase()}
            </button>
          ))}
          <button title="Reset view" onClick={() => setResetTick((t) => t + 1)}>
            ⟲
          </button>
          <button
            title="Graphics: high quality (glow, soft shadows) or fast"
            onClick={() => {
              const next = quality === "HIGH" ? "FAST" : "HIGH";
              localStorage.setItem("edr.twin.quality", next);
              setQuality(next);
            }}
          >
            {quality === "HIGH" ? "HQ" : "Fast"}
          </button>
          <button
            title="Legend"
            className={showLegend ? "active" : ""}
            onClick={() => setShowLegend((v) => !v)}
          >
            ?
          </button>
        </div>
      </div>

      {showLegend && (
        <div className="twin-legend">
          <span>
            <i className="lg route" /> Route flown
          </span>
          <span>
            <i className="lg plan" /> Planned route (station, then return to base)
          </span>
          <span>
            <i className="lg hazard" /> Hazard / exclusion zone
          </span>
          <span>
            <i className="lg spoof" /> Spoofed GNSS fix
          </span>
          <span className="muted">Drones drawn at {DRONE_SCALE}× scale</span>
        </div>
      )}
    </div>
  );
}
