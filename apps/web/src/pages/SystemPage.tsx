import { useEffect, useState } from "react";
import type { MissionStore } from "../state/store.js";
import { api, type SystemStatus } from "../lib/api.js";
import { Badge, Card } from "../components/ui.js";

type Kind = "REAL" | "SIMULATED" | "PX4 SITL" | "NOT CONNECTED";

const TONE: Record<Kind, "ok" | "warn" | "info" | "muted"> = {
  REAL: "ok",
  SIMULATED: "warn",
  "PX4 SITL": "info",
  "NOT CONNECTED": "muted",
};

interface Stage {
  name: string;
  kind: Kind;
  checks: string[];
  stops: string[];
  note: string;
}

function stages(px4: boolean, ai: boolean): Stage[] {
  return [
    {
      name: "Sensors and flight",
      kind: px4 ? "PX4 SITL" : "SIMULATED",
      checks: [
        "GNSS, visual odometry, IMU and satellite signal strengths from a seeded noise model",
        px4
          ? "One drone's position comes from PX4's simulator; the rest use the built-in model"
          : "Every drone uses the built-in flight model",
      ],
      stops: [],
      note: "No real sensors, radios or airframes are involved. Every run replays from scenario + seed.",
    },
    {
      name: "Signed telemetry",
      kind: "REAL",
      checks: [
        "Ed25519 signature with the drone's enrolled key",
        "Sequence numbers and freshness window",
      ],
      stops: [
        "Fake senders",
        "Injected or replayed telemetry",
        "A rogue drone with a forged identity",
      ],
      note: "Real signatures over simulated messages.",
    },
    {
      name: "Plausibility detectors",
      kind: "REAL",
      checks: [
        "GNSS jump against the airframe's speed limit",
        "GNSS against visual odometry and IMU",
        "Satellite signal uniformity",
      ],
      stops: ["GNSS spoofing (jumps and slow drift)", "A signed drone reporting false positions"],
      note: "The checks run for real; their thresholds come from the noise model, not real receivers.",
    },
    {
      name: "Swarm trust",
      kind: "SIMULATED",
      checks: [
        "Signed peer heartbeats",
        "Range, direction and elevation against each claimed position",
        "Quarantine only when at least 2 trusted peers object and outnumber those vouching",
      ],
      stops: ["A drone lying about its position", "A single false accuser", "Rogue heartbeats"],
      note: "Heartbeat signatures are real; peer ranging and direction finding are simulated. Two colluding drones can still get an honest drone quarantined.",
    },
    {
      name: "Trust engine and policy",
      kind: "REAL",
      checks: [
        "Episode-based penalties and recovery",
        "Gates: dispatch ≥ 80, actuation ≥ 70, quarantine < 25",
        "GNSS isolation and fallback navigation",
        "Autopilot faults (link lost, disarm, failsafe) quarantine the drone",
      ],
      stops: ["Dispatching or actuating on untrusted data", "A faulty drone keeping its task"],
      note: "Deterministic code in the core; the AI and the UI cannot change these decisions.",
    },
    {
      name: "Gateway and commands",
      kind: "REAL",
      checks: [
        "Holds every signing key; signs commands for logged-in operators",
        "Drones verify key, signature, freshness, nonce, role and policy",
        "Single-use event-stream tickets; localhost-only by default",
      ],
      stops: ["Forged or replayed commands", "Viewers actuating", "Keys reaching the browser"],
      note: "Runs locally; not deployed or tested on a network.",
    },
    {
      name: "Autopilot link",
      kind: px4 ? "PX4 SITL" : "NOT CONNECTED",
      checks: [
        "Core decisions become take off, go to, hold and return over MAVLink",
        "Link timeout 3 s; disarm and failsafe modes reported to the core",
      ],
      stops: ["A drone continuing a task after its autopilot stops responding"],
      note: "PX4 v1.15.4 headless simulator on localhost. MAVLink is unsigned. No hardware.",
    },
    {
      name: "AI advisor",
      kind: ai ? "REAL" : "NOT CONNECTED",
      checks: [
        "Hard deadline, then deterministic rules",
        "Schema-checked output, labelled AI or rules",
        "Suggestions checked against policy and never executed",
      ],
      stops: ["Model errors turning into actions", "A slow or down provider stalling operators"],
      note: ai
        ? "A model is configured on the gateway; its advice has not been evaluated."
        : "No model configured; every answer comes from the rules.",
    },
    {
      name: "Command centre",
      kind: "REAL",
      checks: [
        "Session token only, no keys",
        "All state rebuilt from the event stream",
        "Human approval for actuation",
      ],
      stops: ["The UI inventing state", "Unapproved actuation"],
      note: "Checked by eye in Chromium only.",
    },
    {
      name: "Audit",
      kind: "REAL",
      checks: [
        "SHA-256 hash chain over every event",
        "JSON and CSV export",
        "Re-verified in the browser",
      ],
      stops: ["Undetected edits to the incident record"],
      note: "Tamper-evident, not tamper-proof: the gateway that writes the chain is trusted.",
    },
  ];
}

const VALIDATION: [string, Kind, string, string][] = [
  ["Mission simulation", "SIMULATED", "Validated", "Seeded runs, unit and property tests"],
  ["Signatures, policy and audit chain", "REAL", "Validated", "Unit and integration tests"],
  [
    "Gateway API and event stream",
    "REAL",
    "Validated",
    "Integration tests with injected HTTP and WebSocket clients",
  ],
  ["Web command centre", "REAL", "Validated in Chromium", "Browser tests of the mission paths"],
  [
    "Swarm ranging and direction",
    "SIMULATED",
    "Validated in simulation",
    "True geometry plus noise",
  ],
  [
    "PX4 SITL flight",
    "PX4 SITL",
    "Validated in simulation",
    "Fire, GPS-spoof and lying-drone runs on PX4 v1.15.4 SIH; link loss re-checked",
  ],
  [
    "ROS 2 bridge",
    "PX4 SITL",
    "Validated in simulation",
    "Humble package builds with colcon; topics checked against a live gateway",
  ],
  [
    "Live AI model",
    "NOT CONNECTED",
    "Evaluated live, advisory only",
    "openai/gpt-oss-120b on Groq: 14 of 14 live answers across the 7 presets (pnpm ai:eval)",
  ],
  ["Real hardware and RF", "NOT CONNECTED", "Not yet", "No drones, receivers or radios"],
];

const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
};

export function SystemPage(props: { store: MissionStore }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [picked, setPicked] = useState(0);
  useEffect(() => {
    const poll = () => api.systemStatus().then(setStatus, () => undefined);
    void poll();
    const id = setInterval(poll, 3000);
    return () => clearInterval(id);
  }, []);

  const px4 = Boolean(status?.px4) || props.store.snapshot?.source === "PX4_SITL";
  const ai = status?.ai;
  const list = stages(px4, Boolean(ai?.configured));
  const stage = list[picked] ?? list[0]!;
  const last = ai?.lastCall;
  const link = status?.px4;
  return (
    <div className="analytics">
      <div className="page-head">
        <div>
          <h1>System</h1>
          <p className="hint">
            How data moves from a drone to an operator, what is checked at each step, and which
            parts are real code, simulated data or PX4 SITL. Nothing here has run on real hardware.
          </p>
        </div>
        <div className="head-tags">
          <Badge tone={px4 ? "info" : "warn"}>{px4 ? "PX4 SITL" : "Simulation"}</Badge>
          <Badge tone={ai?.configured ? "ok" : "muted"}>
            {ai?.configured ? "AI model" : "Rules only"}
          </Badge>
        </div>
      </div>

      <Card title="Secure data flow" hint="Select a step to see its checks and what it stops">
        <div className="pipeline">
          {list.map((s, i) => (
            <button
              key={s.name}
              className={`stage ${i === picked ? "active" : ""}`}
              onClick={() => setPicked(i)}
            >
              <span className="stage-num">{i + 1}</span>
              <strong>{s.name}</strong>
              <Badge tone={TONE[s.kind]}>{s.kind}</Badge>
            </button>
          ))}
        </div>
        <div className="stage-detail">
          <div>
            <div className="stat-label">Checks</div>
            <ul>
              {stage.checks.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="stat-label">Stops</div>
            {stage.stops.length ? (
              <ul>
                {stage.stops.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">Source of data; checked by the steps after it.</p>
            )}
          </div>
          <div>
            <div className="stat-label">Real or simulated</div>
            <p>
              <Badge tone={TONE[stage.kind]}>{stage.kind}</Badge>
            </p>
            <p className="muted">{stage.note}</p>
          </div>
        </div>
      </Card>

      <div className="chart-row">
        <Card title="AI advisor" hint="Decision support only; configured on the gateway">
          <table className="table props">
            <tbody>
              <tr>
                <td>Provider</td>
                <td>{ai?.endpoint ?? "None (EDR_AI_BASE_URL not set)"}</td>
              </tr>
              <tr>
                <td>Model</td>
                <td>{ai?.model ?? "None (EDR_AI_MODEL not set)"}</td>
              </tr>
              <tr>
                <td>API key</td>
                <td>
                  {ai?.keyConfigured ? "Set on the gateway" : "Not set"}
                  <span className="muted"> · never sent to the browser</span>
                </td>
              </tr>
              <tr>
                <td>Deadline</td>
                <td>{ai ? `${(ai.timeoutMs / 1000).toFixed(1)} s, then rules` : "—"}</td>
              </tr>
              <tr>
                <td>Last call</td>
                <td>
                  {last ? (
                    <>
                      <Badge tone={last.source === "LIVE" ? "ok" : "warn"}>{last.source}</Badge>{" "}
                      {last.reason ? `${last.reason.toLowerCase().replace(/_/g, " ")} · ` : ""}
                      {last.latencyMs} ms · {ago(last.at)}
                    </>
                  ) : (
                    "No calls since the gateway started"
                  )}
                </td>
              </tr>
              <tr>
                <td>Fallback order</td>
                <td>
                  <ol className="fallback">
                    {ai?.configured && <li>Configured model, within the deadline</li>}
                    <li>Deterministic rules (always available)</li>
                  </ol>
                </td>
              </tr>
            </tbody>
          </table>
          <p className="hint">
            No model is trained for this project. Any OpenAI-compatible hosted or local model can be
            plugged in; dispatch, quarantine and actuation stay in the deterministic core.
          </p>
        </Card>

        <Card title="Integrations" hint="Simulators and clients connected to this gateway">
          <table className="table props">
            <tbody>
              <tr>
                <td>PX4 SITL</td>
                <td>
                  {link ? (
                    <>
                      <Badge tone={link.link === "CONNECTED" ? "ok" : "crit"}>{link.link}</Badge>{" "}
                      {link.droneId} · {link.mode} · {link.armed ? "armed" : "disarmed"}
                      {link.heartbeatAgeS !== null &&
                        ` · heartbeat ${link.heartbeatAgeS.toFixed(1)} s ago`}
                    </>
                  ) : (
                    <span className="muted">Off · start the gateway with EDR_PX4_DRONE=ER-02</span>
                  )}
                </td>
              </tr>
              <tr>
                <td>Rest of the fleet</td>
                <td>Built-in simulation</td>
              </tr>
              <tr>
                <td>ROS 2 bridge</td>
                <td>
                  Separate read-only client in <span className="mono">sim/ros2_ws</span>; publishes{" "}
                  <span className="mono">/edr/…</span> topics
                </td>
              </tr>
              <tr>
                <td>Event-stream clients</td>
                <td>
                  {status ? status.eventClients : "—"}
                  <span className="muted"> · browsers and ROS 2 bridges</span>
                </td>
              </tr>
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="What is real and what is simulated" hint="What has been tested, and how">
        <table className="table">
          <thead>
            <tr>
              <th>Layer</th>
              <th>Kind</th>
              <th>Status</th>
              <th>Evidence</th>
            </tr>
          </thead>
          <tbody>
            {VALIDATION.map(([layer, preset, result, how]) => {
              const kind = layer === "Live AI model" && ai?.configured ? "REAL" : preset;
              return (
                <tr key={layer}>
                  <td>{layer}</td>
                  <td>
                    <Badge tone={TONE[kind]}>{kind}</Badge>
                  </td>
                  <td className={result === "Not yet" ? "warn" : "ok"}>{result}</td>
                  <td className="muted">{how}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
