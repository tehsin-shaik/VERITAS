import type { TrackPoint } from "../state/store.js";
import { fmtT } from "../lib/mission.js";

const SEV_COLOR: Record<string, string> = {
  CRIT: "#f87171",
  WARN: "#fbbf24",
  OK: "#4ade80",
  INFO: "#38bdf8",
};
export const sevColor = (sev: string): string => SEV_COLOR[sev] ?? "#8193ab";

/** Trust of each drone that flew, with the dispatch and actuation thresholds and security events. */
export function TrustChart(props: {
  series: { id: string; main: boolean; points: TrackPoint[] }[];
  markers: { t: number; severity: string; text: string }[];
  tMax: number;
}) {
  const W = 760;
  const H = 230;
  const L = 34;
  const R = 12;
  const T = 12;
  const B = 24;
  const tMax = Math.max(10, props.tMax);
  const x = (t: number) => L + (t / tMax) * (W - L - R);
  const y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const step = Math.max(10, Math.ceil(tMax / 6 / 10) * 10);
  const ticks = Array.from({ length: Math.floor(tMax / step) + 1 }, (_, i) => i * step);
  const line = (pts: TrackPoint[]) =>
    pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.trust).toFixed(1)}`).join("");
  return (
    <svg className="trust-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Trust over time">
      <defs>
        <linearGradient id="tc-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" stopOpacity="0.22" />
          <stop offset="1" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
          <text className="tick" x={L - 6} y={y(v) + 4} textAnchor="end">
            {v}
          </text>
        </g>
      ))}
      {ticks.map((t) => (
        <text key={t} className="tick" x={x(t)} y={H - 6} textAnchor="middle">
          T+{fmtT(t)}
        </text>
      ))}
      {[
        [80, "#fbbf24", "dispatch 80"],
        [70, "#f87171", "actuation 70"],
      ].map(([v, c, label]) => (
        <g key={label}>
          <line
            x1={L}
            x2={W - R}
            y1={y(Number(v))}
            y2={y(Number(v))}
            stroke={String(c)}
            strokeDasharray="5 4"
            strokeOpacity="0.7"
          />
          <text x={W - R - 4} y={y(Number(v)) - 4} fill={String(c)} fontSize="10" textAnchor="end">
            {label}
          </text>
        </g>
      ))}
      {props.markers.map((m, i) => (
        <g key={i}>
          <line
            x1={x(m.t)}
            x2={x(m.t)}
            y1={T}
            y2={H - B}
            stroke={sevColor(m.severity)}
            strokeOpacity="0.45"
          />
          <circle cx={x(m.t)} cy={T} r="3.5" fill={sevColor(m.severity)}>
            <title>{`T+${fmtT(m.t)} ${m.text}`}</title>
          </circle>
        </g>
      ))}
      {props.series.map((s) =>
        s.points.length > 1 ? (
          <g key={s.id}>
            {s.main && (
              <path
                d={`${line(s.points)}L${x(s.points.at(-1)!.t)} ${y(0)}L${x(s.points[0]!.t)} ${y(0)}Z`}
                fill="url(#tc-fill)"
              />
            )}
            <path
              d={line(s.points)}
              fill="none"
              stroke={s.main ? "#38bdf8" : "#64748b"}
              strokeWidth={s.main ? 2 : 1.2}
            />
          </g>
        ) : null,
      )}
    </svg>
  );
}

/** Ground-truth track from the simulator against the GNSS fix the drone received. */
export function TrackPlot(props: { points: TrackPoint[] }) {
  const S = 320;
  const P = 24;
  const pts = props.points;
  if (pts.length < 2)
    return <div className="track-empty">The track appears once a drone flies.</div>;
  const xs = pts.map((p) => p.pos[0]);
  const ys = pts.map((p) => p.pos[1]);
  const span =
    Math.max(60, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 60;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const k = (S - 2 * P) / span;
  const px = (v: number) => S / 2 + (v - cx) * k;
  const py = (v: number) => S / 2 - (v - cy) * k;
  const clamp = (v: number) => Math.max(P / 2, Math.min(S - P / 2, v));
  const off = (p: TrackPoint) =>
    p.gnss ? Math.hypot(p.gnss[0] - p.pos[0], p.gnss[1] - p.pos[1]) : 0;
  const worst = pts.reduce((a, b) => (off(b) > off(a) ? b : a), pts[0]!);
  const inside = pts.filter(
    (p) => p.gnss && Math.abs(p.gnss[0] - cx) < span / 2 && Math.abs(p.gnss[1] - cy) < span / 2,
  );
  const path = (f: (p: TrackPoint) => [number, number], list: TrackPoint[]) =>
    list
      .map((p, i) => `${i ? "L" : "M"}${px(f(p)[0]).toFixed(1)} ${py(f(p)[1]).toFixed(1)}`)
      .join("");
  const wx = worst.gnss ? clamp(px(worst.gnss[0])) : 0;
  const wy = worst.gnss ? clamp(py(worst.gnss[1])) : 0;
  const offMap = worst.gnss ? wx !== px(worst.gnss[0]) || wy !== py(worst.gnss[1]) : false;
  return (
    <svg
      className="track-plot"
      viewBox={`0 0 ${S} ${S}`}
      role="img"
      aria-label="True track vs GNSS fix"
    >
      {inside.length > 1 && (
        <path
          d={path((p) => p.gnss!, inside)}
          fill="none"
          stroke="#f87171"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
      )}
      <path d={path((p) => p.pos, pts)} fill="none" stroke="#38bdf8" strokeWidth="2.5" />
      {off(worst) > 5 && worst.gnss && (
        <g>
          <line
            x1={px(worst.pos[0])}
            y1={py(worst.pos[1])}
            x2={wx}
            y2={wy}
            stroke="#f87171"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
          <circle cx={wx} cy={wy} r="6" fill="none" stroke="#f87171" strokeWidth="2" />
          <circle cx={px(worst.pos[0])} cy={py(worst.pos[1])} r="4" fill="#fbbf24" />
          <text
            x={wx > S / 2 ? wx - 10 : wx + 10}
            y={wy > S - 30 ? wy - 12 : wy + 4}
            fill="#f87171"
            fontSize="12"
            textAnchor={wx > S / 2 ? "end" : "start"}
          >
            claimed fix · {Math.round(off(worst))} m off{offMap ? " (off-map)" : ""}
          </text>
          <text x={8} y={16} fill="#8193ab" fontSize="11">
            largest gap at T+{fmtT(worst.t)}
          </text>
        </g>
      )}
    </svg>
  );
}
