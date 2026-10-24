import { useEffect, useRef, useState } from "react";
import type { MissionSnapshot } from "@edr/protocol";
import {
  FEED_H,
  FEED_W,
  feedFrame,
  incidentHeat,
  readout,
  smokeAlarm,
  thermalLut,
} from "../lib/feed.js";
import { fmtT } from "../lib/mission.js";

type Mode = "THERMAL" | "CAMERA" | "OFF";
/** Horizontal half-width of the fallback top-down footprint, metres. */
const FOOTPRINT_M = 60;
const LUT = thermalLut();

function lutColor(v: number, alpha = 1): string {
  const i = Math.round(Math.max(0, Math.min(1, v)) * 255) * 3;
  return `rgba(${LUT[i]},${LUT[i + 1]},${LUT[i + 2]},${alpha})`;
}

/** Recolours an RGB frame into the thermal ramp: brightness stands in for surface temperature. */
function toThermal(ctx: CanvasRenderingContext2D): void {
  const img = ctx.getImageData(0, 0, FEED_W, FEED_H);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const lum = (0.3 * px[i]! + 0.59 * px[i + 1]! + 0.11 * px[i + 2]!) / 255;
    const j = Math.round((0.08 + lum * 0.34) * 255) * 3;
    px[i] = LUT[j]!;
    px[i + 1] = LUT[j + 1]!;
    px[i + 2] = LUT[j + 2]!;
  }
  ctx.putImageData(img, 0, 0);
}

function brackets(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const k = Math.min(w, h) * 0.25;
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ] as const) {
    ctx.moveTo(cx + dx * k, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * k);
  }
  ctx.stroke();
}

function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  color = "rgba(235,245,255,0.95)",
) {
  ctx.save();
  ctx.textAlign = align;
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(0,0,0,0.75)";
  ctx.strokeText(s, x, y);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  ctx.restore();
}

/**
 * Synthetic onboard camera. With the 3D twin running it is rendered from the twin's scene by
 * a gimbal on the responder; otherwise it falls back to a top-down sketch. Heat, smoke and
 * every HUD value come from the mission snapshot. Not a real video feed.
 */
export function DroneFeed(props: { snapshot: MissionSnapshot | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<Mode>("CAMERA");
  const [big, setBig] = useState(false);
  const snap = useRef(props.snapshot);
  snap.current = props.snapshot;
  const prev = useRef<{ t: number; x: number; y: number } | null>(null);
  const last = useRef<{ t: number; x: number; y: number } | null>(null);
  const s = props.snapshot;
  const d = s?.drones.find((x) => x.id === s.assignedId);
  const temp = s?.sensors.find((x) => x.unit.trim() === "C");

  useEffect(() => {
    if (mode === "OFF" || !d) return;
    let raf = 0;
    let drawnAt = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - drawnAt < 100) return;
      drawnAt = now;
      const ctx = canvas.current?.getContext("2d", { willReadFrequently: true });
      const s = snap.current;
      const d = s?.drones.find((x) => x.id === s.assignedId);
      if (!ctx || !s || !d) return;
      if (!last.current || last.current.t !== s.t) {
        prev.current = last.current;
        last.current = { t: s.t, x: d.pos.x, y: d.pos.y };
      }
      const temp = s.sensors.find((x) => x.unit.trim() === "C");
      const frame = feedFrame(d.id, now);
      const heat = incidentHeat(s);
      const hot = Boolean(temp) && heat > 0.05;
      let target: { x: number; y: number; r: number } | null;
      if (frame) {
        ctx.drawImage(frame.image, 0, 0);
        if (mode === "THERMAL") toThermal(ctx);
        target = frame.target;
      } else {
        const px = FEED_W / (2 * FOOTPRINT_M);
        const rx = s.incident.position.x - d.pos.x;
        const ry = s.incident.position.y - d.pos.y;
        ctx.fillStyle = mode === "THERMAL" ? lutColor(0.12) : "#3a3f37";
        ctx.fillRect(0, 0, FEED_W, FEED_H);
        ctx.strokeStyle = "rgba(255,255,255,0.05)";
        for (let x = ((FEED_W / 2 - rx * px) % 24) - 24; x < FEED_W; x += 24)
          ctx.strokeRect(x, -1, 24, FEED_H + 2);
        target =
          Math.abs(rx) < FOOTPRINT_M * 1.6 && Math.abs(ry) < FOOTPRINT_M
            ? { x: FEED_W / 2 + rx * px, y: FEED_H / 2 - ry * px, r: s.incident.hazardRadiusM * px }
            : null;
        if (target && mode === "CAMERA") {
          ctx.fillStyle = "#6b7280";
          ctx.fillRect(target.x - 12, target.y - 8, 24, 16);
        }
      }
      const r = target ? Math.max(4, Math.min(target.r, FEED_H * 0.22)) : 0;
      if (target && hot) {
        ctx.globalCompositeOperation = mode === "THERMAL" ? "source-over" : "lighter";
        const flicker = 0.85 + 0.15 * Math.sin(now / 90) * Math.sin(now / 37);
        const g = ctx.createRadialGradient(
          target.x,
          target.y,
          1,
          target.x,
          target.y,
          r * (0.5 + heat * 0.6),
        );
        if (mode === "THERMAL") {
          for (let i = 0; i <= 8; i++)
            g.addColorStop(i / 8, lutColor(0.4 + (1 - i / 8) * heat * 0.6, 1 - i / 8));
        } else {
          g.addColorStop(0, `rgba(255,190,90,${0.4 * heat * flicker})`);
          g.addColorStop(0.35, `rgba(255,110,40,${0.25 * heat * flicker})`);
          g.addColorStop(1, "rgba(255,80,20,0)");
        }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, FEED_W, FEED_H);
        ctx.globalCompositeOperation = "source-over";
      }
      // Long-wave infrared sees through smoke, so it is only drawn in the visible camera.
      if (target && mode === "CAMERA" && smokeAlarm(s)) {
        for (let i = 0; i < 14; i++) {
          const k = (((now / 4000 + i / 14) % 1) + 1) % 1;
          const x = target.x + k * r * 2.2 + Math.sin(i * 12.99 + now / 900) * r * 0.25;
          const y = target.y - k * r * 2.6;
          const g = ctx.createRadialGradient(x, y, 0, x, y, r * (0.4 + k * 0.9));
          g.addColorStop(0, `rgba(70,72,76,${0.5 * (1 - k)})`);
          g.addColorStop(1, "rgba(70,72,76,0)");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, FEED_W, FEED_H);
        }
      }

      ctx.font = "bold 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "rgba(235,245,255,0.75)";
      brackets(ctx, 8, 8, FEED_W - 16, FEED_H - 16);
      ctx.beginPath();
      ctx.arc(FEED_W / 2, FEED_H / 2, 9, 0, Math.PI * 2);
      for (const [x0, y0, x1, y1] of [
        [-22, 0, -12, 0],
        [12, 0, 22, 0],
        [0, -22, 0, -12],
        [0, 12, 0, 22],
      ] as const) {
        ctx.moveTo(FEED_W / 2 + x0, FEED_H / 2 + y0);
        ctx.lineTo(FEED_W / 2 + x1, FEED_H / 2 + y1);
      }
      ctx.stroke();
      if (target) {
        const b = Math.max(14, r * 1.2);
        ctx.strokeStyle = hot ? "rgba(248,113,113,0.95)" : "rgba(125,211,252,0.95)";
        brackets(ctx, target.x - b, target.y - b, b * 2, b * 2);
        text(
          ctx,
          temp && hot ? `TGT ${temp.value.toFixed(0)} °C` : "TGT",
          target.x - b,
          target.y - b - 5,
          "left",
          hot ? "#fca5a5" : "#bae6fd",
        );
      }
      const ro = readout(d, s, prev.current, frame ? frame.headingDeg : null);
      text(ctx, `${d.id} · ${mode === "THERMAL" ? "IR" : "EO"} · GIMBAL ON TARGET`, 16, 22, "left");
      text(ctx, `T${fmtT(s.t)}`, FEED_W - 16, 22, "right");
      text(ctx, `${ro.alt}  ${ro.speed}`, 16, FEED_H - 30, "left");
      text(ctx, ro.nav, 16, FEED_H - 14, "left");
      text(ctx, `${ro.heading}  ${ro.range}`, FEED_W - 16, FEED_H - 14, "right");
      if (!target) text(ctx, "TARGET OUT OF VIEW", FEED_W / 2, FEED_H / 2 + 40, "center");
      if (d.status === "QUARANTINED") {
        ctx.fillStyle = "rgba(127,29,29,0.85)";
        ctx.fillRect(0, FEED_H / 2 - 12, FEED_W, 24);
        text(ctx, "QUARANTINED · FEED NOT TRUSTED", FEED_W / 2, FEED_H / 2 + 4, "center");
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [mode, d?.id]);

  return (
    <div className={`feed ${big ? "big" : ""}`}>
      <div className="feed-head">
        <span>
          {d
            ? `${d.id} · ${mode === "THERMAL" ? "thermal" : mode === "CAMERA" ? "camera" : "feed off"}`
            : "No responder"}
        </span>
        <span className="feed-tags">
          <span className="warn">SYNTHETIC</span>
          <button className="link" onClick={() => setBig(!big)} title="Enlarge or shrink the feed">
            {big ? "Smaller" : "Larger"}
          </button>
        </span>
      </div>
      {mode !== "OFF" && d ? (
        <canvas ref={canvas} width={FEED_W} height={FEED_H} />
      ) : (
        <div className="feed-off">{d ? "Feed off" : "Waiting for dispatch"}</div>
      )}
      <div className="feed-foot">
        <div className="seg small">
          {(["CAMERA", "THERMAL", "OFF"] as const).map((m) => (
            <button key={m} className={m === mode ? "active" : ""} onClick={() => setMode(m)}>
              {m[0] + m.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        <span className="feed-note">
          {mode === "THERMAL" && temp
            ? `incident ${temp.value.toFixed(1)} °C`
            : "drawn from the sim"}
        </span>
      </div>
    </div>
  );
}
