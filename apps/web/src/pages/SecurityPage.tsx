import type { MissionStore } from "../state/store.js";
import { Card, Stat, Empty } from "../components/ui.js";
import { Timeline } from "../components/Timeline.js";
import { Checks } from "../components/Checks.js";
import { checksOf } from "../lib/mission.js";
import { isSwarmEvent, swarmVotes } from "../lib/swarm.js";

const LAYERS = [
  {
    name: "Physics plausibility",
    stops: "Position jumps no airframe can fly",
    how: "Speed between consecutive GNSS fixes vs the drone's limit",
  },
  {
    name: "Cross-sensor consensus",
    stops: "Slow GNSS drift",
    how: "GNSS compared with visual odometry and IMU dead reckoning",
  },
  {
    name: "Signal check",
    stops: "Single-transmitter spoofers",
    how: "Satellite C/N0 values that are suspiciously uniform",
  },
  {
    name: "Signed telemetry",
    stops: "Injected or forged frames",
    how: "Per-drone Ed25519 key and increasing sequence numbers",
  },
  {
    name: "Signed commands",
    stops: "Replay, tampering, role abuse",
    how: "Key, signature, freshness, nonce, role and policy checks on the drone",
  },
  {
    name: "Swarm quorum",
    stops: "Rogue drones and enrolled drones that lie about where they are",
    how: "Signed peer heartbeats checked against measured range; quarantine needs k of n trusted peers",
  },
  {
    name: "Audit chain",
    stops: "Rewriting history afterwards",
    how: "SHA-256 hash chain over every event",
  },
];

export function SecurityPage(props: { store: MissionStore }) {
  const { snapshot: s, events } = props.store;
  const sec = s?.security;
  const lag =
    sec && sec.attackStartS !== null && sec.firstDetectionS !== null
      ? sec.firstDetectionS - sec.attackStartS
      : null;
  // Frames are 0.1 s apart, so a lag under that means the first spoofed frame was caught.
  const latency =
    lag === null
      ? "—"
      : lag < 0
        ? "before attack"
        : lag < 0.05
          ? "first frame"
          : `${lag.toFixed(1)} s`;
  const swarm = swarmVotes(events);
  const commandEvents = events.filter(
    (e) => e.type === "COMMAND_ACCEPTED" || e.type === "COMMAND_REJECTED",
  );

  return (
    <div className="page-grid">
      <Card title="Attack response" hint="Simulation measurements for this run" className="wide">
        {sec ? (
          <div className="stats">
            <Stat
              label="Attack started"
              value={sec.attackStartS === null ? "none" : `${sec.attackStartS} s`}
            />
            <Stat label="Detection latency" value={latency} tone={latency === "—" ? "" : "ok"} />
            <Stat
              label="Lowest trust"
              value={sec.minTrust}
              tone={sec.minTrust < 70 ? "crit" : "ok"}
            />
            <Stat label="Max navigation error" value={`${sec.maxNavErrorM} m`} />
            <Stat label="Commands rejected" value={sec.commandsRejected} />
            <Stat label="Frames rejected" value={sec.telemetryRejected} />
            <Stat label="Defences" value={s.defenses ? "on" : "off (baseline)"} />
          </div>
        ) : (
          <Empty>Start a scenario with an attack to see how it is caught.</Empty>
        )}
      </Card>

      <Card
        title="Swarm trust"
        hint={
          s?.swarm
            ? "Peer heartbeats, range and direction checks and k-of-n quarantine votes"
            : "Peer checks are off in this scenario"
        }
        className="wide"
      >
        {s && sec && s.swarm ? (
          <div className="swarm">
            <div className="stats">
              <Stat
                label="Heartbeats rejected"
                value={sec.heartbeatsRejected}
                tone={sec.heartbeatsRejected ? "crit" : ""}
              />
              <Stat label="Accusations rejected" value={sec.accusationsRejected} />
              <Stat
                label="Peer quarantines"
                value={sec.swarmQuarantines}
                tone={sec.swarmQuarantines ? "crit" : "ok"}
              />
            </div>
            {swarm.objections.map((o) => (
              <p key={o.suspectId} className="small">
                <strong>{o.suspectId}</strong> objected to by {o.observers.join(", ")}
              </p>
            ))}
            {swarm.rejected.map((r) => (
              <p key={r.droneId} className="crit small">
                {r.text}
              </p>
            ))}
            {swarm.decisions.length ? (
              <table className="votes">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Drone</th>
                    <th>Against</th>
                    <th>Vouching</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {swarm.decisions.map((d) => (
                    <tr key={d.seq}>
                      <td>{d.t.toFixed(1)} s</td>
                      <td>{d.suspectId}</td>
                      <td>{d.against.join(", ") || "—"}</td>
                      <td>{d.for.join(", ") || "—"}</td>
                      <td className={d.verdict === "Quarantined" ? "crit" : "warn"}>{d.verdict}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>No votes yet: every peer's claims match what the others measure.</Empty>
            )}
            <Timeline events={events} filter={isSwarmEvent} />
          </div>
        ) : (
          <Empty>
            Run a swarm preset (rogue drone, lying drone or false accuser) to see peer votes.
          </Empty>
        )}
      </Card>

      <Card title="Security events" hint="Newest first">
        <Timeline events={events} filter={(e) => e.kind === "SECURITY"} />
      </Card>

      <Card title="Command verification" hint="Every command the drone received">
        {commandEvents.length ? (
          commandEvents
            .slice()
            .reverse()
            .map((e) => (
              <div key={e.seq} className="verdict">
                <p className={e.type === "COMMAND_ACCEPTED" ? "ok" : "crit"}>{e.text}</p>
                <Checks checks={checksOf(e)} />
              </div>
            ))
        ) : (
          <Empty>No commands yet.</Empty>
        )}
      </Card>

      <Card
        title="Defence layers"
        hint="A valid signature proves who sent data, not that it is true"
        className="wide"
      >
        <div className="layers">
          {LAYERS.map((l) => (
            <div key={l.name} className="layer">
              <strong>{l.name}</strong>
              <span>{l.how}</span>
              <span className="crit small">Stops: {l.stops}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
