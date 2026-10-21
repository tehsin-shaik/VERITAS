# Validation

Everything below is **simulation only**: a built-in kinematic model with synthetic GNSS, IMU and visual-odometry noise. Nothing has been run on PX4 SITL or real hardware yet, and the numbers say nothing about real receivers, real spoofers or real airframes.

## How to reproduce

```bash
pnpm test                                   # unit, property, scenario, gateway and web tests
pnpm sim <scenario.yaml> --attack <attack.yaml> [--no-defenses]
```

Every run is deterministic from the scenario file and its seed.

## Automated tests

| Area          | What is checked                                                                                                                                                                                                                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Determinism   | Same scenario and seed give an identical event log and audit head; a different seed changes the head                                                                                                                                                                                                                                                                 |
| Mission flow  | All three scenarios go from detection to resolution through the expected states; mitigation waits for human approval                                                                                                                                                                                                                                                 |
| Dispatch      | Drones failing a hard gate (capability, stale attestation, trust, battery reserve, tank level) are excluded with a reason                                                                                                                                                                                                                                            |
| Kinematics    | Speed and acceleration limits are never exceeded                                                                                                                                                                                                                                                                                                                     |
| GNSS spoofing | Position jump detected within 1 s; slow drift within 2 s; GNSS isolated and navigation recovers on VO + IMU                                                                                                                                                                                                                                                          |
| Trust         | Episode penalties, recovery only once contained, actuation blocked below threshold                                                                                                                                                                                                                                                                                   |
| Commands      | Six ordered checks (key, signature, freshness, nonce, role, policy); replay, tamper, expiry, unknown/revoked/mis-bound keys and role escalation rejected                                                                                                                                                                                                             |
| Property test | 300 random post-signing mutations of a command are never accepted (fast-check)                                                                                                                                                                                                                                                                                       |
| Safety policy | Jet on energized equipment, wrong mission state, low trust, empty tank, too close, missing payload                                                                                                                                                                                                                                                                   |
| Telemetry     | Forged, mis-owned and stale-sequence frames rejected; forged frames never reach the ground picture                                                                                                                                                                                                                                                                   |
| Audit log     | Edited, removed or reordered records break the chain; CSV escaping                                                                                                                                                                                                                                                                                                   |
| Gateway       | Login and roles, full mission with human approval over REST + WebSocket, export matches the live stream, quarantine permissions, abort/recall rights                                                                                                                                                                                                                 |
| Web           | Event ordering and de-duplication, trail and sensor-trend reset per run, browser-side audit-chain verification catches an edited record                                                                                                                                                                                                                              |
| AI advisor    | Contract tests with hand-written OpenAI-format responses (`apps/gateway/tests/fixtures/ai`): valid and fenced JSON accepted; invalid JSON, schema violations, HTTP errors, network errors and missing config fall back to rules; the deadline holds when a provider ignores cancellation; an unsafe suggestion is flagged by policy and approval still runs the plan |
| A-01 / A-02   | Invalid model output, and a model server that is offline, both leave a hands-free mission to resolve on rule-based advice; a stuck model never delays resolution                                                                                                                                                                                                     |
| Storage       | Incidents, audit chains and reports survive a gateway restart (SQLite file); export after restart equals export before                                                                                                                                                                                                                                               |
| Access        | Every read except health/accounts/presets needs a session; tokens expire and end on logout; stream tickets are single use; foreign origins refused                                                                                                                                                                                                                   |
| Web bundle    | `pnpm check:bundle` fails if private-key material or signing code is present in the built UI                                                                                                                                                                                                                                                                         |
| Test vector   | `packages/protocol/test-vectors/command-ed25519.json` reproduces payload, public key and signature                                                                                                                                                                                                                                                                   |

## Scenario results (simulation)

Defenses "off" disables detectors, trust scoring and GNSS isolation; signatures are always checked. The GNSS attacks stop after their configured duration, which is why undefended runs still finish, late. "Max nav error" is the largest gap between the responder's own position estimate and its true simulated position.

| Scenario                 | Attack            | Defenses | Outcome  | Response time (s) | Detection latency (s) | Min trust | Max nav error (m) | Rejected cmd / telemetry |
| ------------------------ | ----------------- | -------- | -------- | ----------------- | --------------------- | --------- | ----------------- | ------------------------ |
| solar-farm-inverter-fire | none              | on       | RESOLVED | 49.8              | -                     | 100       | 1.8               | 0 / 0                    |
| solar-farm-inverter-fire | gnss-jump         | on       | RESOLVED | 48.9              | 0.0                   | 38.2      | 1.8               | 0 / 0                    |
| solar-farm-inverter-fire | gnss-jump         | off      | RESOLVED | 159.7             | not detected          | 100       | 761.5             | 0 / 0                    |
| solar-farm-inverter-fire | gnss-drift        | on       | RESOLVED | 48.9              | 0.9                   | 72.6      | 1.8               | 0 / 0                    |
| solar-farm-inverter-fire | gnss-drift        | off      | RESOLVED | 144.8             | not detected          | 100       | 263.6             | 0 / 0                    |
| solar-farm-inverter-fire | command-replay    | on       | RESOLVED | 49.8              | 0.0                   | 100       | 1.8               | 1 / 0                    |
| solar-farm-inverter-fire | command-tamper    | on       | RESOLVED | 49.8              | 0.0                   | 100       | 1.8               | 1 / 0                    |
| solar-farm-inverter-fire | telemetry-forgery | on       | RESOLVED | 49.8              | 0.0                   | 100       | 1.8               | 0 / 10                   |
| highway-collision        | none              | on       | RESOLVED | 47.7              | -                     | 100       | 1.9               | 0 / 0                    |
| highway-collision        | gnss-jump         | on       | RESOLVED | 47.6              | 0.0                   | 38.2      | 1.5               | 0 / 0                    |
| highway-collision        | gnss-jump         | off      | RESOLVED | 144.6             | not detected          | 100       | 760.8             | 0 / 0                    |
| highway-collision        | gnss-drift        | on       | RESOLVED | 47.6              | 0.9                   | 71.6      | 1.1               | 0 / 0                    |
| highway-collision        | gnss-drift        | off      | RESOLVED | 138.5             | not detected          | 100       | 264.2             | 0 / 0                    |
| highway-collision        | command-replay    | on       | RESOLVED | 47.7              | 0.0                   | 100       | 1.9               | 1 / 0                    |
| highway-collision        | command-tamper    | on       | RESOLVED | 47.7              | 0.0                   | 100       | 1.9               | 1 / 0                    |
| highway-collision        | telemetry-forgery | on       | RESOLVED | 47.7              | 0.0                   | 100       | 1.9               | 0 / 10                   |
| clinic-medical-drop      | none              | on       | RESOLVED | 37.4              | -                     | 100       | 1.9               | 0 / 0                    |
| clinic-medical-drop      | gnss-jump         | on       | RESOLVED | 37.3              | 0.0                   | 38.2      | 0.9               | 0 / 0                    |
| clinic-medical-drop      | gnss-jump         | off      | RESOLVED | 144               | not detected          | 100       | 760.7             | 0 / 0                    |
| clinic-medical-drop      | gnss-drift        | on       | RESOLVED | 37.3              | 0.9                   | 72.4      | 0.9               | 0 / 0                    |
| clinic-medical-drop      | gnss-drift        | off      | RESOLVED | 133.7             | not detected          | 100       | 264               | 0 / 0                    |
| clinic-medical-drop      | command-replay    | on       | RESOLVED | 37.4              | 0.0                   | 100       | 1.9               | 1 / 0                    |
| clinic-medical-drop      | command-tamper    | on       | RESOLVED | 37.4              | 0.0                   | 100       | 1.9               | 1 / 0                    |
| clinic-medical-drop      | telemetry-forgery | on       | RESOLVED | 37.4              | 0.0                   | 100       | 1.9               | 0 / 10                   |

Defended runs are slightly faster than the no-attack run in some scenarios because the fallback visual odometry is modelled with less noise than GNSS. That is a property of the noise model, not a finding.

## Not validated yet

- PX4 SITL, Gazebo, MAVLink signing, SROS2
- Real GNSS receivers or spoofing hardware; the C/N0 check uses a simplified signal model
- Swarm peer cross-checks and k-of-n quarantine (planned)
- The command-centre UI was checked by hand in Chromium only (login, GNSS-spoof run, approval, every tab); no other browsers, no mobile layouts
- Drone camera and thermal views are synthetic, generated from simulated sensor values
- No live AI model has been connected or evaluated. The advisor's LIVE path is tested only against hand-written responses in the OpenAI chat-completions format, so nothing here says how well any model analyses incidents
- The advice, Ask panel and report views were checked by hand in Chromium with rule-based output only
