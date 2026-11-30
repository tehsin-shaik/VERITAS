import { useEffect, useState } from "react";
import type { MissionStore } from "../state/store.js";
import { api, type SystemStatus } from "../lib/api.js";
import { Card } from "../components/ui.js";
import { DEMO } from "../lib/demo.js";
import { SystemMap } from "../components/SystemMap.js";
import { DronePreview } from "../components/DronePreview.js";
import detectorsFig from "../../../../docs/results/figures/detectors.svg?url";
import heldoutFig from "../../../../docs/results/figures/heldout.svg?url";
import llmFig from "../../../../docs/results/figures/llm-attack.svg?url";
import ablationFig from "../../../../docs/results/figures/ablation.svg?url";
import swarmFig from "../../../../docs/results/figures/swarm.svg?url";
import reportPdf from "../../../../docs/report/veritas.pdf?url";

const FIGURES: [string, string, string][] = [
  [
    detectorsFig,
    "Detector comparison",
    "Stealthy GNSS drift, realistic sensors, 90 runs per point",
  ],
  [heldoutFig, "Held-out scenario", "Trained on two scenarios, tested on the unseen third"],
  [llmFig, "LLM advisor under attack", "Spoofing and prompt injection, 15 calls per bar"],
  [ablationFig, "Defence ablation", "Three GNSS attacks, 90 runs per bar"],
  [swarmFig, "Swarm trust", "Lying responder and false accusers, 30 runs per point"],
];

type Kind = "REAL" | "SIMULATED" | "PX4 SITL" | "NOT CONNECTED";

const TONE: Record<Kind, "ok" | "warn" | "info" | "muted"> = {
  REAL: "ok",
  SIMULATED: "warn",
  "PX4 SITL": "info",
  "NOT CONNECTED": "muted",
};

const KIND_LABEL: Record<Kind, string> = {
  REAL: "Real code",
  SIMULATED: "Simulated",
  "PX4 SITL": "PX4 SITL",
  "NOT CONNECTED": "Not connected",
};

/** Outlined status tag, right-aligned in rows and card headers. */
function Tag(props: { kind: Kind }) {
  return <span className={`tag ${TONE[props.kind]}`}>{props.kind}</span>;
}

/** A coloured dot and a plain label; calmer than a badge for long lists. */
function KindTag(props: { kind: Kind }) {
  return <span className={`kind ${TONE[props.kind]}`}>{KIND_LABEL[props.kind]}</span>;
}

const PHASES: [string, number][] = [
  ["On the drone", 0],
  ["In the gateway", 4],
  ["For the operator", 8],
];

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
        "Optional learned (autoencoder) or statistical detector; the default is the rules",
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
        ? "A model is configured on the gateway. It was evaluated under GNSS spoofing and prompt injection; see the report."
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
  [
    "Telemetry anomaly detectors",
    "SIMULATED",
    "Validated in simulation",
    "Rules, tuned rules, statistical and autoencoder compared over seeded runs (pnpm eval)",
  ],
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
    "Evaluated under attack, advisory only",
    "gpt-oss-120b and gpt-oss-20b on Groq: clean, spoofed and prompt-injected runs (pnpm ai:attack-eval)",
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
    <div className="analytics system">
      <div className="page-head">
        <div>
          <h1>System</h1>
          <p className="hint">
            How data moves from a drone to the operator and what is checked on the way. Nothing here
            has run on real hardware.
          </p>
        </div>
      </div>

      <Card title="Secure data flow" hint="Pick a step to see what it checks and what it stops">
        <SystemMap
          active={PHASES.reduce((z, [, at], i) => (picked >= at ? i : z), 0)}
          onPick={(z) => setPicked(PHASES[z]![1])}
        />
        <div className="flow2">
          <ol className="flow-list">
            {list.map((st, i) => {
              const phase = PHASES.find(([, at]) => at === i);
              return (
                <li key={st.name}>
                  {phase && <div className="flow-phase">{phase[0]}</div>}
                  <button
                    className={`flow-item ${i === picked ? "active" : ""}`}
                    onClick={() => setPicked(i)}
                  >
                    <span className="flow-num">{i + 1}</span>
                    <span className="flow-name">{st.name}</span>
                    <span className={`dot ${TONE[st.kind]}`} title={KIND_LABEL[st.kind]} />
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="flow-detail">
            <div className="flow-title">
              <h3>
                <span className="muted">{picked + 1}.</span> {stage.name}
              </h3>
              <KindTag kind={stage.kind} />
            </div>
            <p className="flow-note">{stage.note}</p>
            <div className="flow-cols">
              <div className="fx-panel ok">
                <div className="fx-head">
                  <span className="fx-badge">
                    <svg viewBox="0 0 24 24">
                      <path d="m6 12.5 4 4 8-9" />
                    </svg>
                  </span>
                  <h4>Checks</h4>
                </div>
                <ul className="fx-list">
                  {stage.checks.map((x) => (
                    <li key={x}>
                      <svg viewBox="0 0 24 24">
                        <circle cx="12" cy="12" r="9" />
                        <path d="m8 12.5 3 3 5-6" />
                      </svg>
                      <span>{x}</span>
                    </li>
                  ))}
                </ul>
                <DronePreview holo className="fx-holo" />
              </div>
              <div className="fx-panel warn">
                <div className="fx-head">
                  <span className="fx-badge">
                    <svg viewBox="0 0 24 24">
                      <circle cx="12" cy="12" r="7" />
                      <path d="m7 17 10-10" />
                    </svg>
                  </span>
                  <h4>Stops</h4>
                </div>
                {stage.stops.length ? (
                  <ul className="fx-list">
                    {stage.stops.map((x) => (
                      <li key={x}>
                        <svg viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="9" />
                          <path d="m9 9 6 6M15 9l-6 6" />
                        </svg>
                        <span>{x}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fx-empty">
                    Nothing; this is the data source the later steps check.
                  </p>
                )}
                <svg className="fx-warn" viewBox="0 0 100 90" aria-hidden="true">
                  <defs>
                    <linearGradient id="fxw-face" x1="0" y1="0" x2="0.4" y2="1">
                      <stop offset="0" stopColor="#fdba74" />
                      <stop offset="0.55" stopColor="#f97316" />
                      <stop offset="1" stopColor="#9a3412" />
                    </linearGradient>
                    <linearGradient id="fxw-edge" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#ffedd5" stopOpacity="0.9" />
                      <stop offset="1" stopColor="#ffedd5" stopOpacity="0" />
                    </linearGradient>
                    <filter id="fxw-glow" x="-40%" y="-40%" width="180%" height="180%">
                      <feGaussianBlur stdDeviation="6" />
                    </filter>
                  </defs>
                  <path
                    d="M50 10 90 80H10z"
                    fill="#f97316"
                    opacity="0.45"
                    filter="url(#fxw-glow)"
                  />
                  <path
                    d="M45.7 12.5a5 5 0 0 1 8.6 0l35 61A5 5 0 0 1 85 81H15a5 5 0 0 1-4.3-7.5z"
                    fill="url(#fxw-face)"
                  />
                  <path
                    d="M47 16a3.5 3.5 0 0 1 6 0l12 21H35z"
                    fill="url(#fxw-edge)"
                    opacity="0.55"
                  />
                  <rect x="46" y="32" width="8" height="28" rx="4" fill="#431407" />
                  <circle cx="50" cy="69" r="4.5" fill="#431407" />
                </svg>
              </div>
            </div>
            <div className="flow-legend">
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                <KindTag key={k} kind={k} />
              ))}
            </div>
          </div>
        </div>
      </Card>

      <div className="sys-row">
        <div className="sys-stack">
          <Card title="Simulated drone" right={<Tag kind="SIMULATED" />}>
            <DronePreview />
            <dl className="kv">
              <dt>Model</dt>
              <dd>Procedural quadcopter, as drawn in the twin</dd>
              <dt>Navigation</dt>
              <dd>GNSS, visual odometry, IMU (seeded noise)</dd>
              <dt>Message signing</dt>
              <dd>Ed25519 key per drone</dd>
              <dt>Flight model</dt>
              <dd>Built-in, or PX4 SITL for one drone</dd>
              <dt>Fleet</dt>
              <dd>5 in the fire, 2 in the crash and the drop</dd>
            </dl>
            <p className="sys-note">
              No airframe has been built or flown; this is the simulation model.
            </p>
          </Card>

          <Card title="AI advisor" right={<Tag kind={ai?.configured ? "REAL" : "NOT CONNECTED"} />}>
            <dl className="kv">
              <dt>Model</dt>
              <dd>{ai?.model ?? (DEMO ? "Rules (recorded demo)" : "Rules only")}</dd>
              <dt>Provider</dt>
              <dd>{ai?.endpoint ?? "Not configured"}</dd>
              <dt>API key</dt>
              <dd>{ai?.keyConfigured ? "Set, server-side only" : "Not set"}</dd>
              <dt>Deadline</dt>
              <dd>{ai ? `${(ai.timeoutMs / 1000).toFixed(1)} s, then rules` : "—"}</dd>
              <dt>Last call</dt>
              <dd>
                {last ? (
                  <>
                    {last.source === "LIVE" ? "AI" : "Rules"}
                    {last.reason ? ` · ${last.reason.toLowerCase().replace(/_/g, " ")}` : ""} ·{" "}
                    {last.latencyMs} ms · {ago(last.at)}
                  </>
                ) : DEMO ? (
                  "None in the recorded demo"
                ) : (
                  "None yet"
                )}
              </dd>
            </dl>
            <p className="sys-note">
              Fallback order: {ai?.configured ? "configured model within the deadline → " : ""}
              deterministic rules, always available. Advice is labelled AI or rules and never
              actuates; dispatch, quarantine and actuation stay in the deterministic core.
              {!ai?.configured &&
                " To use a model, set EDR_AI_BASE_URL and EDR_AI_MODEL on the gateway."}
            </p>
          </Card>
        </div>
        <div className="sys-stack">
          <Card title="What is real vs simulated">
            <ul className="rows">
              {VALIDATION.map(([layer, preset, result, how]) => {
                const kind = layer === "Live AI model" && ai?.configured ? "REAL" : preset;
                return (
                  <li key={layer}>
                    <div>
                      <div className="row-title">{layer}</div>
                      <div className="row-sub">
                        <span className={result === "Not yet" ? "warn" : "ok"}>{result}</span> ·{" "}
                        {how}
                      </div>
                    </div>
                    <Tag kind={kind} />
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Integrations" right={<Tag kind={link ? "PX4 SITL" : "SIMULATED"} />}>
            <dl className="kv">
              <dt>PX4 SITL</dt>
              <dd>
                {link
                  ? `${link.link.toLowerCase()} · ${link.droneId} · ${link.mode} · ${link.armed ? "armed" : "disarmed"}${
                      link.heartbeatAgeS !== null ? ` · ${link.heartbeatAgeS.toFixed(1)} s` : ""
                    }`
                  : "Off"}
              </dd>
              <dt>Rest of the fleet</dt>
              <dd>Built-in simulation</dd>
              <dt>ROS 2 bridge</dt>
              <dd>Read-only client, /edr/… topics</dd>
              <dt>Event-stream clients</dt>
              <dd>{status ? status.eventClients : "—"}</dd>
            </dl>
            {!link && (
              <p className="sys-note">
                Start the gateway with <span className="mono">EDR_PX4_DRONE=ER-02</span> to fly one
                drone on PX4 SITL. The ROS 2 bridge lives in{" "}
                <span className="mono">sim/ros2_ws</span>.
              </p>
            )}
          </Card>
        </div>
      </div>

      <Card
        title="Research results"
        hint="Figures from the technical report, rebuilt from the checked-in CSVs"
        right={
          <a className="btn-link" href={reportPdf} target="_blank" rel="noreferrer">
            Read the report (PDF)
          </a>
        }
      >
        <div className="figs">
          {FIGURES.map(([src, title, sub]) => (
            <a key={title} className="fig" href={src} target="_blank" rel="noreferrer">
              <div className="fig-img">
                <img src={src} alt={title} loading="lazy" />
              </div>
              <div className="fig-title">{title}</div>
              <div className="fig-sub">{sub}</div>
            </a>
          ))}
        </div>
      </Card>
    </div>
  );
}
