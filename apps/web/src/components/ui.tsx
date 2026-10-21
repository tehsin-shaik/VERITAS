import type { ReactNode } from "react";

export function Card(props: {
  title: string;
  hint?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${props.className ?? ""}`}>
      <header className="card-head">
        <div>
          <h2>{props.title}</h2>
          {props.hint && <p className="hint">{props.hint}</p>}
        </div>
        {props.right}
      </header>
      <div className="card-body">{props.children}</div>
    </section>
  );
}

export function Badge(props: {
  tone?: "ok" | "warn" | "crit" | "info" | "muted";
  children: ReactNode;
}) {
  return <span className={`badge ${props.tone ?? "muted"}`}>{props.children}</span>;
}

export function Meter(props: {
  value: number;
  max?: number;
  tone: "ok" | "warn" | "crit" | "info";
  marks?: number[];
}) {
  const max = props.max ?? 100;
  return (
    <div className="meter">
      <div
        className={`meter-fill ${props.tone}`}
        style={{ width: `${Math.max(0, Math.min(100, (props.value / max) * 100))}%` }}
      />
      {props.marks?.map((m) => (
        <div key={m} className="meter-mark" style={{ left: `${(m / max) * 100}%` }} />
      ))}
    </div>
  );
}

export function Stat(props: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{props.label}</div>
      <div className={`stat-value ${props.tone ?? ""}`}>{props.value}</div>
    </div>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <p className="empty">{props.children}</p>;
}
