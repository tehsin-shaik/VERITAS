import type { AutopilotView } from "@edr/protocol";
import { Badge, Card, Stat } from "./ui.js";

const LINK_TONE = { CONNECTED: "ok", WAITING: "warn", LOST: "crit" } as const;

/** Link to the PX4 SITL autopilot flying one drone. Shown only in PX4 SITL missions. */
export function AutopilotCard(props: { autopilot: AutopilotView }) {
  const a = props.autopilot;
  const age = a.heartbeatAgeS;
  return (
    <Card
      title="Autopilot link"
      hint={`${a.droneId} flown by PX4 SITL (simulated autopilot, not hardware)`}
      right={<Badge tone={LINK_TONE[a.link]}>{a.link.toLowerCase()}</Badge>}
    >
      <div className="stats">
        <Stat label="PX4 mode" value={a.mode} />
        <Stat
          label="Arming"
          value={a.armed ? "Armed" : "Disarmed"}
          tone={a.armed ? "warn" : "muted"}
        />
        <Stat
          label="Last heartbeat"
          value={age === null ? "—" : `${age.toFixed(1)} s ago`}
          tone={age === null || age > 3 ? "crit" : age > 1.5 ? "warn" : "ok"}
        />
      </div>
    </Card>
  );
}
