import { useEffect, useRef, useState } from "react";
import type { MissionSnapshot } from "@edr/protocol";

type Mode = "THERMAL" | "CAMERA" | "OFF";
const W = 280;
const H = 170;
/** Horizontal half-width of the simulated camera footprint, metres. */
const FOOTPRINT_M = 60;

/** Thermal ramp: black → purple → red → orange → yellow → white. */
function thermal(v: number): string {
  const stops = [
    [0, [8, 6, 30]],
    [0.3, [90, 20, 120]],
    [0.55, [200, 40, 60]],
    [0.75, [245, 130, 30]],
    [0.9, [255, 220, 80]],
    [1, [255, 255, 240]],
  ] as const;
  const x = Math.max(0, Math.min(1, v));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i]!;
    const [t0, c0] = stops[i - 1]!;
    if (x <= t1) {
      const k = (x - t0) / (t1 - t0);
      return `rgb(${c0.map((c, j) => Math.round(c + (c1[j]! - c) * k)).join(",")})`;
    }
  }
  return "white";
}

/**
 * Synthetic downward camera rendered from simulation state: where the incident sits in
 * the drone's footprint and how hot the incident sensor says it is. Not a real video feed.
 */
export function DroneFeed(props: { snapshot: MissionSnapshot | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("THERMAL");
  const s = props.snapshot;
  const d = s?.drones.find((x) => x.id === s.assignedId);
  const temp = s?.sensors.find((x) => x.unit.trim() === "C");
  const rel =
    d && s ? { x: s.incident.position.x - d.pos.x, y: s.incident.position.y - d.pos.y } : null;
  const inView =
    rel !== null && Math.abs(rel.x) < FOOTPRINT_M * 1.2 && Math.abs(rel.y) < FOOTPRINT_M;
  const hottest = inView && temp ? temp.value : null;

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || mode === "OFF") return;
    const px = W / (2 * FOOTPRINT_M);
    const cx = W / 2 + (rel?.x ?? 1e4) * px;
    const cy = H / 2 - (rel?.y ?? 1e4) * px;
    if (mode === "THERMAL") {
      ctx.fillStyle = thermal(0.12);
      ctx.fillRect(0, 0, W, H);
      const heat = temp ? Math.max(0, Math.min(1, (temp.value - 30) / 70)) : 0;
      if (inView && heat > 0.05) {
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 70 * (0.5 + heat));
        for (let i = 0; i <= 10; i++)
          g.addColorStop(i / 10, thermal(0.12 + (1 - i / 10) * heat * 0.88));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
    } else {
      ctx.fillStyle = "#2b3a2f";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      for (let x = (cx % 20) - 20; x < W; x += 20) ctx.strokeRect(x, -1, 20, H + 2);
      if (inView) {
        ctx.fillStyle = "#6b7280";
        ctx.fillRect(cx - 10, cy - 7, 20, 14);
        if (temp && temp.value >= temp.alarmAt) {
          ctx.fillStyle = "rgba(200,200,200,0.35)";
          ctx.beginPath();
          ctx.arc(cx + 8, cy - 10, 16, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 10, 0, Math.PI * 2);
    ctx.moveTo(W / 2 - 16, H / 2);
    ctx.lineTo(W / 2 + 16, H / 2);
    ctx.moveTo(W / 2, H / 2 - 16);
    ctx.lineTo(W / 2, H / 2 + 16);
    ctx.stroke();
  });

  return (
    <div className="feed">
      <div className="feed-head">
        <span>
          {d
            ? `${d.id} · ${mode === "THERMAL" ? "thermal" : mode === "CAMERA" ? "camera" : "feed off"}`
            : "No responder"}
        </span>
        <span className="warn">SYNTHETIC</span>
      </div>
      {mode !== "OFF" && d ? (
        <canvas ref={canvas} width={W} height={H} />
      ) : (
        <div className="feed-off">{d ? "Feed off" : "Waiting for dispatch"}</div>
      )}
      <div className="feed-foot">
        <div className="seg small">
          {(["THERMAL", "CAMERA", "OFF"] as const).map((m) => (
            <button key={m} className={m === mode ? "active" : ""} onClick={() => setMode(m)}>
              {m[0] + m.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        {mode === "THERMAL" && (
          <span className="mono">
            {hottest === null ? "out of view" : `hottest ${hottest.toFixed(1)} °C`}
          </span>
        )}
      </div>
    </div>
  );
}
