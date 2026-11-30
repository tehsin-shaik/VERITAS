import type { MissionEvent } from "@edr/protocol";
import { latestCaption } from "../lib/story.js";
import { fmtT } from "../lib/mission.js";

/** Narrates the latest key moment of the run, straight from the event log. */
export function StoryCaption(props: {
  events: MissionEvent[];
  onJump: (seq: number) => void;
  onClose: () => void;
}) {
  const c = latestCaption(props.events);
  if (!c) return null;
  const h = c.headline;
  return (
    <div className={`story ${h.tone}`} role="status" aria-live="polite">
      <div className="story-head">
        <span className="mono muted">T+{fmtT(h.t)}</span>
        <strong>{h.title}</strong>
        <button className="story-close" title="Turn story mode off" onClick={props.onClose}>
          ×
        </button>
      </div>
      <p>{h.detail}</p>
      {c.also.length > 0 && (
        <p className="story-also">Also: {c.also.map((b) => b.title).join(" · ")}</p>
      )}
      <button className="link" onClick={() => props.onJump(h.seq)}>
        Show in events
      </button>
    </div>
  );
}
