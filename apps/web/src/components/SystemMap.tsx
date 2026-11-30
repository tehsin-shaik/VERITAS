import type { ReactNode } from "react";

interface Zone {
  title: string;
  lines: string[];
  steps: string;
  icon: ReactNode;
}

const ZONES: Zone[] = [
  {
    title: "On the drone",
    lines: ["Sensors and flight", "Signed telemetry, swarm checks"],
    steps: "Steps 1–4",
    icon: (
      <g>
        <ellipse cx="5" cy="6" rx="3.6" ry="1.3" />
        <ellipse cx="19" cy="6" rx="3.6" ry="1.3" />
        <path d="M5 7.3 9 11M19 7.3 15 11" />
        <rect x="8.5" y="10" width="7" height="4.2" rx="1.6" />
        <path d="M10 14.2 8.5 17h7L14 14.2" />
        <circle cx="12" cy="19.2" r="1.5" />
      </g>
    ),
  },
  {
    title: "In the gateway",
    lines: ["Trust engine and policy", "Autopilot link, AI advisor"],
    steps: "Steps 5–8",
    icon: (
      <g>
        <path d="M12 9.5v11M8.5 20.5h7M9.2 14l2.8-4.5 2.8 4.5" />
        <circle cx="12" cy="7.5" r="1.6" />
        <path d="M8.2 4.2a5.2 5.2 0 0 0 0 6.6M15.8 4.2a5.2 5.2 0 0 1 0 6.6" />
        <path d="M5.4 2a8.6 8.6 0 0 0 0 11M18.6 2a8.6 8.6 0 0 1 0 11" />
      </g>
    ),
  },
  {
    title: "For the operator",
    lines: ["Command centre", "Approvals, hash-chained audit"],
    steps: "Steps 9–10",
    icon: (
      <g>
        <rect x="2.5" y="3.5" width="19" height="13" rx="1.8" />
        <path d="M8 20.5h8M12 16.5v4M6 12.5l3-3 3 2 4-4.5" />
      </g>
    ),
  },
];

function Link(props: { top: string; bottom: string }) {
  return (
    <div className="sysmap-link" aria-hidden="true">
      <span>{props.top}</span>
      <svg viewBox="0 0 100 24" preserveAspectRatio="none">
        <path d="M2 7h94M90 3l6 4-6 4" />
        <path d="M98 17H4M10 13l-6 4 6 4" />
      </svg>
      <span>{props.bottom}</span>
    </div>
  );
}

/** Three-zone picture of the data flow; clicking a zone selects its first step. */
export function SystemMap(props: { active: number; onPick: (zone: number) => void }) {
  const zone = (i: number) => {
    const z = ZONES[i]!;
    return (
      <button
        key={z.title}
        className={`sysmap-zone ${props.active === i ? "active" : ""}`}
        onClick={() => props.onPick(i)}
      >
        <div className="sysmap-top">
          <span className="sysmap-icon">
            <svg viewBox="0 0 24 24">{z.icon}</svg>
          </span>
          <span className="sysmap-steps">{z.steps}</span>
        </div>
        <div className="sysmap-title">{z.title}</div>
        {z.lines.map((l) => (
          <div key={l} className="sysmap-line">
            {l}
          </div>
        ))}
      </button>
    );
  };
  return (
    <div className="sysmap" role="group" aria-label="Data flow from drone to operator">
      {zone(0)}
      <Link top="signed telemetry" bottom="verified commands" />
      {zone(1)}
      <Link top="event stream" bottom="approvals" />
      {zone(2)}
    </div>
  );
}
