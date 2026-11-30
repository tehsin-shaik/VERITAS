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

/** Drone mark: four rotors, arms meeting each rotor rim, a solid body. Colour from CSS. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 32 32" fill="none" stroke="currentColor" aria-hidden="true">
      <g strokeWidth="2">
        <circle cx="8.5" cy="8.5" r="4.5" />
        <circle cx="23.5" cy="8.5" r="4.5" />
        <circle cx="8.5" cy="23.5" r="4.5" />
        <circle cx="23.5" cy="23.5" r="4.5" />
        <path d="M11.7 11.7 20.3 20.3M20.3 11.7 11.7 20.3" strokeLinecap="round" />
      </g>
      <rect x="12.5" y="12.5" width="7" height="7" rx="2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** One item of the header status strip: a coloured dot, a label and a value. */
export function Status(props: {
  tone: "ok" | "warn" | "crit" | "info" | "muted";
  k: string;
  v: ReactNode;
  title?: string;
}) {
  return (
    <span className={`sx ${props.tone}`} title={props.title}>
      {props.k && <span className="sx-k">{props.k}</span>}
      <span className="sx-v">{props.v}</span>
    </span>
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
