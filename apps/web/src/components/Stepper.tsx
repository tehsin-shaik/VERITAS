import type { MissionEvent } from "@edr/protocol";
import { STEPS, visitedStates } from "../lib/mission.js";

export function Stepper(props: { state: string | undefined; events: MissionEvent[] }) {
  const visited = visitedStates(props.events);
  const currentIdx = STEPS.findIndex(
    (s) => props.state !== undefined && s.states.includes(props.state),
  );
  return (
    <ol className="stepper">
      {STEPS.map((s, i) => {
        const seen = s.states.some((x) => visited.has(x));
        const cls =
          i === currentIdx
            ? s.label === "Integrity"
              ? "alert"
              : "active"
            : seen
              ? "done"
              : i < currentIdx
                ? "skipped"
                : "";
        return (
          <li key={s.label} className={cls}>
            <span className="step-dot" />
            <span className="step-label">{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
