import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { DroneView, MissionSnapshot } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import { buildSite, makeDrone, ring, type DroneMesh } from "./scene.js";
import { fmtT } from "../lib/mission.js";

/** Sim frame is x east, y north, z up; three.js is y up. */
const toThree = (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.z, -p.y);
const DRONE_SCALE = 4;
export type CameraMode = "AUTO" | "ORBIT" | "FOLLOW" | "TOP";

function label(cls: string): CSS2DObject {
  const el = document.createElement("div");
  el.className = `lbl ${cls}`;
  return new CSS2DObject(el);
}
/** CSS2D labels live in the DOM; removing their parent from the scene does not remove them. */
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

export function Twin(props: { store: MissionStore; tracked: string | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<CameraMode>("AUTO");
  const [resetTick, setResetTick] = useState(0);
  const latest = useRef({ ...props, mode, resetTick });
  latest.current = { ...props, mode, resetTick };
  const modeRef = useRef(setMode);
  modeRef.current = setMode;

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = "twin-labels";
    el.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#050b16");
    scene.fog = new THREE.Fog("#050b16", 500, 1300);
    const camera = new THREE.PerspectiveCamera(42, 1, 1, 4000);
    camera.position.set(40, 170, 120);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.1;
    controls.addEventListener("start", () => {
      if (latest.current.mode === "AUTO") modeRef.current("ORBIT");
    });
    scene.add(new THREE.HemisphereLight("#bcd7ff", "#0b1220", 0.9));
    const moon = new THREE.DirectionalLight("#dbe7ff", 1.1);
    moon.position.set(-200, 400, 150);
    scene.add(moon);

    let siteKey = "";
    let lastReset = 0;
    const dynamic = new THREE.Group();
    scene.add(dynamic);
    let site: THREE.Group | null = null;
    const drones = new Map<string, { mesh: DroneMesh; tag: CSS2DObject }>();
    const trails = new Map<string, THREE.Line>();
    const hazard = ring(1, "#f87171", 0.9);
    const exclusion = ring(1, "#f87171", 0.22, true);
    const assetTag = label("lbl-asset");
    const exclusionTag = label("lbl-crit");
    const navTag = label("lbl-nav");
    const ghost = makeDrone("#fbbf24", true);
    ghost.group.scale.setScalar(DRONE_SCALE);
    const ghostRing = ring(1, "#fbbf24", 0.8);
    const ghostTag = label("lbl-warn");
    const ghostLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: "#fbbf24", dashSize: 6, gapSize: 4 }),
    );
    dynamic.add(
      hazard,
      exclusion,
      assetTag,
      exclusionTag,
      navTag,
      ghost.group,
      ghostRing,
      ghostTag,
      ghostLine,
    );
    const SPRAY = 160;
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPRAY * 3), 3));
    const spray = new THREE.Points(
      sprayGeo,
      new THREE.PointsMaterial({ color: "#7dd3fc", size: 2.2, transparent: true, opacity: 0.85 }),
    );
    dynamic.add(spray);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const desired = new THREE.Vector3();
    const focus = new THREE.Vector3();
    let raf = 0;
    const clock = new THREE.Clock();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const time = clock.getElapsedTime();
      const { store, tracked, mode, resetTick } = latest.current;
      const s = store.snapshot;
      const key = s ? s.runId : "";
      if (key !== siteKey) {
        siteKey = key;
        if (site) {
          dropLabels(site);
          scene.remove(site);
        }
        for (const d of drones.values()) {
          dropLabels(d.mesh.group);
          dynamic.remove(d.mesh.group);
        }
        for (const l of trails.values()) dynamic.remove(l);
        drones.clear();
        trails.clear();
        site = buildSite(s, label);
        scene.add(site);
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
        assetTag.position.set(inc.x, 22, inc.z);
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
            m = { mesh, tag };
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
          m.mesh.spin(d.airborne ? time * 40 : 0);
          setText(m.tag, `${d.id} · ${droneActivity(d, s)}`);
          m.tag.element.dataset.tone =
            d.status === "QUARANTINED" ? "crit" : d.id === s.assignedId ? "info" : "muted";
          const pts = store.trails[d.id];
          if (pts && pts.length > 1) {
            let line = trails.get(d.id);
            if (!line) {
              line = new THREE.Line(
                new THREE.BufferGeometry(),
                new THREE.LineBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.7 }),
              );
              trails.set(d.id, line);
              dynamic.add(line);
            }
            line.geometry.setFromPoints(pts.map(([x, y, z]) => toThree({ x, y, z })));
          }
        }

        const a = s.drones.find((d) => d.id === s.assignedId);
        navTag.visible = Boolean(a?.airborne);
        if (a) {
          const err = Math.hypot(a.nav.x - a.pos.x, a.nav.y - a.pos.y);
          navTag.position.copy(toThree(a.pos)).add(new THREE.Vector3(0, -4, 0));
          setText(
            navTag,
            `NAV ERROR ±${err.toFixed(1)} m · ${a.gnssIsolated ? "VO + IMU" : "GNSS fused"}`,
          );
        }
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

        spray.visible = s.state === "MITIGATING" && Boolean(a);
        if (spray.visible && a) {
          const from = toThree(a.pos);
          const pos = sprayGeo.getAttribute("position") as THREE.BufferAttribute;
          for (let i = 0; i < SPRAY; i++) {
            const k = (time * 0.8 + i / SPRAY) % 1;
            pos.setXYZ(
              i,
              from.x + (inc.x - from.x) * k + Math.sin(i * 12.9898) * 6,
              from.y + (2 - from.y) * k * k,
              from.z + (inc.z - from.z) * k + Math.cos(i * 78.233) * 6,
            );
          }
          pos.needsUpdate = true;
        }

        const follow = (tracked && drones.get(tracked)) || (a && drones.get(a.id));
        if (resetTick !== lastReset) {
          lastReset = resetTick;
          camera.position.set(inc.x - 150, 180, inc.z + 160);
          controls.target.copy(inc);
        }
        if (mode === "AUTO") {
          focus.copy(follow ? follow.mesh.group.position : inc).lerp(inc, 0.5);
          const ang = time * 0.05;
          desired.set(focus.x - Math.cos(ang) * 220, 170, focus.z + Math.sin(ang) * 220);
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
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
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
          {s && <span className="chip info">SIM ×{s.speed}</span>}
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
        </div>
      </div>
      {mode === "ORBIT" && <div className="twin-note">Manual camera · press Auto to resume</div>}
      <div className="twin-legend">
        <span>
          <i className="lg route" /> Flight trail
        </span>
        <span>
          <i className="lg hazard" /> Hazard / exclusion zone
        </span>
        <span>
          <i className="lg spoof" /> Spoofed GNSS fix
        </span>
        <span className="muted">Drones drawn at {DRONE_SCALE}× scale</span>
      </div>
    </div>
  );
}
