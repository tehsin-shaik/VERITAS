import type { MissionEvent } from "@edr/protocol";
import { fmtT } from "../lib/mission.js";
import { humanText } from "../lib/wording.js";
import { Empty } from "./ui.js";

const TONE: Record<string, string> = { OK: "ok", WARN: "warn", CRIT: "crit", INFO: "info" };

export function Timeline(props: {
  events: MissionEvent[];
  filter?: (e: MissionEvent) => boolean;
  limit?: number;
  /** Event to flash, e.g. after "Show in events". */
  highlight?: number | null;
}) {
  const list = props.events
    .filter(props.filter ?? (() => true))
    .slice(-(props.limit ?? 200))
    .reverse();
  if (list.length === 0)
    return (
      <Empty>
        No events yet. Start a scenario to stream mission, security and operator events.
      </Empty>
    );
  return (
    <ol className="timeline">
      {list.map((e) => (
        <li
          key={e.seq}
          id={`ev-${e.seq}`}
          className={`${TONE[e.severity]}${e.seq === props.highlight ? " flash" : ""}`}
        >
          <span className="tl-time">{fmtT(e.t)}</span>
          <span className={`tl-kind k-${e.kind.toLowerCase()}`}>{e.kind}</span>
          <span className="tl-text" title={e.text}>
            {humanText(e.text)}
          </span>
        </li>
      ))}
    </ol>
  );
}
