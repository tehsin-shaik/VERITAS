import { Card } from "../components/ui.js";

const FLOW = [
  {
    name: "Drone",
    items: [
      "Per-drone Ed25519 identity",
      "Signed telemetry with sequence numbers",
      "Verifies every command: key, signature, freshness, nonce, role, policy",
    ],
  },
  {
    name: "Detectors",
    items: [
      "GNSS jump vs airframe speed limit",
      "GNSS vs visual odometry and IMU",
      "Satellite signal uniformity",
    ],
  },
  {
    name: "Trust engine",
    items: [
      "Episode-based penalties and recovery",
      "Gates: dispatch ≥ 80, actuation ≥ 70, quarantine < 25",
      "GNSS isolation and fallback navigation",
    ],
  },
  {
    name: "Gateway",
    items: [
      "Holds all signing keys",
      "Signs commands for logged-in operators",
      "Streams mission events over WebSocket (single-use tickets)",
      "Stores closed incidents in SQLite",
    ],
  },
  {
    name: "Advisor",
    items: [
      "Optional model behind a hard deadline",
      "Schema-checked output, labelled AI or rules",
      "Suggestions checked against policy; never executed",
    ],
  },
  {
    name: "Command centre",
    items: [
      "Session token only, no keys",
      "All state rebuilt from the event stream",
      "Human approval for actuation",
    ],
  },
  {
    name: "Audit",
    items: [
      "SHA-256 hash chain over every event",
      "JSON and CSV export",
      "Re-verifiable in the browser",
    ],
  },
];

const VALIDATION = [
  ["Deterministic simulation", "Validated", "Seeded runs, unit and property tests"],
  [
    "Gateway API and event stream",
    "Validated",
    "Integration tests with injected HTTP and WebSocket clients",
  ],
  ["Web command centre", "Validated in Chromium", "Browser test of the main mission path"],
  [
    "Advisor fallback and deadline",
    "Validated",
    "Contract tests with hand-written provider responses, offline and stuck providers",
  ],
  ["Live AI model", "Not yet", "No model has been connected or evaluated"],
  [
    "PX4 SITL",
    "Validated in simulation",
    "Fire scenario flown on PX4 v1.15.4 SIH over MAVLink; the recorded run replays in tests",
  ],
  [
    "ROS 2 bridge",
    "Validated in simulation",
    "Humble package builds with colcon; topics checked against a live gateway",
  ],
  [
    "Real hardware and RF",
    "Not yet",
    "Detector thresholds come from a noise model, not real receivers",
  ],
];

export function SystemPage() {
  return (
    <div className="page-grid">
      <Card
        title="Secure data flow"
        hint="Who holds which keys, and where each check runs"
        className="wide"
      >
        <div className="flow">
          {FLOW.map((f, i) => (
            <div key={f.name} className="flow-step">
              <strong>
                {i + 1}. {f.name}
              </strong>
              <ul>
                {f.items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Validation status" hint="What has been tested, and how" className="wide">
        <table className="table">
          <thead>
            <tr>
              <th>Layer</th>
              <th>Status</th>
              <th>Evidence</th>
            </tr>
          </thead>
          <tbody>
            {VALIDATION.map(([a, b, c]) => (
              <tr key={a}>
                <td>{a}</td>
                <td className={b === "Not yet" ? "warn" : "ok"}>{b}</td>
                <td className="muted">{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
