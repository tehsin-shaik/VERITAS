/** Tiny trend line with the alarm threshold dashed. */
export function Spark(props: {
  points: [number, number][];
  alarmAt: number;
  width?: number;
  height?: number;
}) {
  const w = props.width ?? 150;
  const h = props.height ?? 28;
  if (props.points.length < 2) return <svg width={w} height={h} />;
  const ts = props.points.map((p) => p[0]);
  const vs = props.points.map((p) => p[1]);
  const t0 = Math.min(...ts);
  const t1 = Math.max(...ts);
  const lo = Math.min(...vs, props.alarmAt) * 0.95;
  const hi = Math.max(...vs, props.alarmAt) * 1.05;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * w;
  const y = (v: number) => h - ((v - lo) / (hi - lo || 1)) * h;
  const d = props.points
    .map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`)
    .join("");
  return (
    <svg width={w} height={h} className="spark">
      <line x1={0} x2={w} y1={y(props.alarmAt)} y2={y(props.alarmAt)} className="spark-alarm" />
      <path d={d} className="spark-line" />
    </svg>
  );
}
