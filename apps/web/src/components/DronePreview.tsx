import { useEffect, useRef } from "react";
import * as THREE from "three";
import { disposeTree, makeDrone, ring } from "../twin/scene.js";

/** Swap a drone's surfaces for a faint fill plus glowing edges. */
function hologram(root: THREE.Object3D, color: string) {
  const fill = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.07,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const line = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 });
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  for (const m of meshes) {
    m.material = fill;
    m.castShadow = false;
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 40), line));
  }
}

/** The same procedural quadcopter the twin draws, turning slowly on a pad. */
export function DronePreview(props: { holo?: boolean; className?: string }) {
  const holo = props.holo ?? false;
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    camera.position.set(7.4, 3.6, 7.4);
    camera.lookAt(0, -0.1, 0);
    scene.add(new THREE.HemisphereLight("#cbd5e1", "#0b1220", 1.6));
    const key = new THREE.DirectionalLight("#ffffff", 2.4);
    key.position.set(4, 6, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight("#5eead4", 1.4);
    rim.position.set(-5, 2, -4);
    scene.add(rim);

    const drone = makeDrone("#5eead4");
    if (holo) hologram(drone.group, "#34d399");
    scene.add(drone.group);
    const tint = holo ? "#34d399" : "#5eead4";
    const pad = ring(2.9, tint, 0.35);
    pad.position.y = -0.8;
    scene.add(pad);
    const disc = ring(2.9, tint, 0.05, true);
    disc.position.y = -0.81;
    scene.add(disc);
    const ripples = holo
      ? [0, 1, 2].map(() => {
          const r = ring(1, tint, 0.5);
          r.position.y = -0.8;
          scene.add(r);
          return r;
        })
      : [];
    if (holo) camera.position.set(6.4, 2.6, 6.4);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      drone.group.rotation.y = t * 0.35;
      drone.group.position.y = Math.sin(t * 1.4) * 0.08;
      drone.spin(t * 30);
      ripples.forEach((r, i) => {
        const k = (t * 0.45 + i / ripples.length) % 1;
        r.scale.setScalar(0.6 + k * 2.8);
        (r.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - k);
      });
      renderer.render(scene, camera);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      disposeTree(scene);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [holo]);
  return <div className={props.className ?? "drone-preview"} ref={host} />;
}
