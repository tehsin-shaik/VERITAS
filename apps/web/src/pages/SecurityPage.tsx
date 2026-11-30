import type { MissionStore } from "../state/store.js";
import { Card, Stat, Empty } from "../components/ui.js";
import { Timeline } from "../components/Timeline.js";
import { Checks } from "../components/Checks.js";
import { assignedDrone, checksOf, fmtT, navSource, trustTone } from "../lib/mission.js";
import { TrackPlot, TrustChart, sevColor } from "../components/SecurityViz.js";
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

const STEP_TITLE: Record<string, string> = {
  GNSS_POSITION_JUMP: "Impossible jump detected",
  GNSS_SENSOR_DIVERGENCE: "Sensors disagree with GNSS",
  GNSS_SIGNAL_ANOMALY: "Spoofer signal pattern",
  GNSS_ISOLATED: "GNSS isolated",
  GNSS_RESTORED: "GNSS restored",
  TRUST_BAND: "Trust band changed",
  COMMAND_INJECTED: "Attacker sent a command",
  COMMAND_REJECTED: "Command rejected",
  COMMAND_ACCEPTED: "Command accepted",
};
const stepTitle = (type: string) =>
  STEP_TITLE[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replaceAll("_", " ");

/** A plain-English account of the run's security events, for readers with no background. */
function plainStory(events: { type: string; data?: unknown }[]): string[] {
  const has = (t: string) => events.find((e) => e.type === t);
  const out: string[] = [];
  const jump = has("GNSS_POSITION_JUMP");
  if (jump) {
    const m = Math.round((jump.data as { stepM?: number } | undefined)?.stepM ?? 0);
    out.push(
      `An attacker faked the satellite (GPS) signal, so the drone suddenly "jumped" ${m ? `${m} m` : "hundreds of metres"} in a fraction of a second. No drone can fly that fast, so VERITAS knew the GPS was lying.`,
    );
  } else if (has("GNSS_SENSOR_DIVERGENCE") || has("GNSS_SIGNAL_ANOMALY")) {
    out.push(
      "An attacker faked the satellite (GPS) signal and slowly pulled the drone's reported position away from where it really was. The drone's camera-based tracking and motion sensors disagreed with GPS, which gave the attack away.",
    );
  }
  if (has("GNSS_ISOLATED")) {
    out.push(
      "VERITAS stopped using GPS and kept flying on the camera and motion sensors, which a GPS spoofer cannot fake.",
    );
  }
  if (events.some((e) => e.type === "TRUST_BAND")) {
    out.push(
      "While its data was in doubt, the drone could not be sent on new tasks or release anything, so nothing risky happened on bad information.",
    );
  }
  if (has("COMMAND_REJECTED")) {
    out.push(
      "Someone also tried to send the drone a copied or altered command. Every real command carries a one-time code and a digital signature, so the drone refused it.",
    );
  }
  if (has("TELEMETRY_REJECTED")) {
    out.push("Forged status messages without a valid signature were thrown away.");
  }
  return out;
}

export function SecurityPage(props: { store: MissionStore }) {
  const { snapshot: s, events, track } = props.store;
  const d = assignedDrone(s);
  const secEvents = events.filter((e) => e.kind === "SECURITY");
  const gnssFinding = secEvents.find((e) => e.type.startsWith("GNSS_"));
  const focusId =
    (gnssFinding?.data as { droneId?: string } | undefined)?.droneId ?? s?.assignedId ?? "";
  const accepted = events.filter((e) => e.type === "COMMAND_ACCEPTED").length;
  const rejected = events.filter((e) => e.type === "COMMAND_REJECTED").length;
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
      <div className="sec-top wide">
        <Card title="Telemetry trust over mission time" hint="Dots mark security events">
          {s ? (
            <TrustChart
              tMax={s.t}
              series={Object.entries(track).map(([id, points]) => ({
                id,
                main: id === s.assignedId,
                points,
              }))}
              markers={secEvents
                .filter((e) => e.type !== "TRUST_BAND")
                .map((e) => ({ t: e.t, severity: e.severity, text: e.text }))}
            />
          ) : (
            <Empty>Start a scenario to see trust change over time.</Empty>
          )}
        </Card>
        <Card title="Current posture" hint="Responding drone, right now">
          {s && d ? (
            <div className="posture">
              <div className="posture-head">
                <div>
                  <div className={`posture-num ${trustTone(d.trust)}`}>{Math.round(d.trust)}</div>
                  <div className="muted small">
                    {d.id} trust /100 · dispatch ≥ 80 · actuation ≥ 70
                  </div>
                </div>
                <span
                  className={`posture-tag ${d.gnssIsolated ? "warn" : rejected ? "crit" : "ok"}`}
                >
                  {d.gnssIsolated
                    ? "GNSS spoofing · contained"
                    : rejected
                      ? "Commands blocked"
                      : "Nominal"}
                </span>
              </div>
              <div className="tiles">
                {[
                  ["GNSS", d.gnssIsolated ? "Isolated" : "Trusted", d.gnssIsolated ? "warn" : "ok"],
                  ["Navigation", navSource(d), ""],
                  [
                    "Commands",
                    `${accepted} accepted · ${rejected} rejected`,
                    rejected ? "crit" : "",
                  ],
                  ["Defences", s.defenses ? "On" : "Off (baseline)", s.defenses ? "ok" : "crit"],
                ].map(([k, v, tone]) => (
                  <div key={k} className="tile">
                    <span className="tile-k">{k}</span>
                    <strong className={`tile-v ${tone}`}>{v}</strong>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <Empty>Posture appears once a drone is dispatched.</Empty>
          )}
        </Card>
      </div>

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
        title="How the attack was caught"
        hint="Every step is a recorded security event"
        className="wide"
      >
        {secEvents.length > 0 && plainStory(secEvents).length > 0 && (
          <div className="plain">
            <strong>In plain words</strong>
            {plainStory(secEvents).map((x) => (
              <p key={x}>{x}</p>
            ))}
          </div>
        )}
        {secEvents.length ? (
          <div className="caught">
            <ol className="caught-steps">
              {secEvents.map((e, i) => (
                <li key={e.seq}>
                  <span
                    className="caught-num"
                    style={{ borderColor: sevColor(e.severity), color: sevColor(e.severity) }}
                  >
                    {i + 1}
                  </span>
                  <div>
                    <div className="caught-title">
                      <strong>{stepTitle(e.type)}</strong>
                      <span className="mono muted">T+{fmtT(e.t)}</span>
                    </div>
                    <p className="muted">{e.text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="caught-side">
              <div className="caught-box">
                <h4>True track vs claimed GNSS fix{focusId ? ` · ${focusId}` : ""}</h4>
                <TrackPlot points={track[focusId] ?? []} />
                <div className="track-legend">
                  <span>
                    <i className="lg route" /> true track (simulator ground truth)
                  </span>
                  <span>
                    <i className="lg hazard" /> GNSS fix the drone received
                  </span>
                </div>
              </div>
              {gnssFinding && (
                <div className="crypto-note">
                  <strong>Why signatures alone could not catch this</strong>
                  <p>
                    The spoofed fix arrived in correctly signed telemetry: the drone&apos;s own
                    receiver was fooled at the radio layer. A signature proves who sent the data,
                    not that it is true, so VERITAS adds physics, cross-sensor and signal checks on
                    top.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <Empty>No security events yet. Start a scenario with an attack.</Empty>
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
