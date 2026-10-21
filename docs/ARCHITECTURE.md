# Architecture

## Components

- **Web client** (`apps/web`): command, incidents, fleet, security, analytics and system views, plus the 3D digital twin and a synthetic camera/thermal inset rendered from the twin's scene.
- **Gateway** (`apps/gateway`): sessions and roles, server-side command signing, the WebSocket event stream, SQLite storage for closed incidents, and the AI advisor.
- **Mission core** (`packages/core`): state machine, trust engine, GNSS-spoof detectors, quarantine and task reassignment, safety policy, command and telemetry verification, hash-chained event log.
- **Protocol** (`packages/protocol`): zod schemas and shared types for scenarios, commands, events, wire messages and AI output.
- **PX4 bridge** (`apps/px4-bridge`): MAVLink link to a PX4 SITL vehicle, the `SitlFlight` adapter that lets PX4 fly one drone, and SITL run recording and replay.
- **Simulation** (`sim`): scenarios and attack files, recorded PX4 SITL runs, and the ROS 2 workspace (`edr_ros2`).

## Data flow

Scenario → simulated drones → telemetry → core (verify identity, check plausibility, cross-check sensors) → state and events → gateway → UI.
Operator approval → gateway signs the command → drone-side verifier → action → event log.

The browser never receives a private key. It holds a bearer token, sends intent (approve, command, quarantine, abort) to the gateway, and renders state only from the WebSocket stream (`hello` with the backlog, then `event`, `frame`, `advice` and `closed` messages). The stream is opened with a single-use ticket so the token never appears in a URL. The 3D twin and the camera/thermal inset read the same snapshots.

## AI advisor

```text
RECOMMENDATION event -> gateway builds mission facts -> model (deadline) -> zod schema
  -> valid: LIVE advice | missing/late/error/invalid: RULES advice from the scenario plan
  -> policy preview of any suggested command -> AI_ADVICE event in the audit chain -> UI
```

- Provider-agnostic: any OpenAI-compatible chat-completions endpoint, configured with `EDR_AI_*` variables. The key stays in the gateway.
- The engine never awaits the advisor. A stuck model cannot stall a mission.
- Fallback reasons: not configured, timeout, provider error, rate-limited (HTTP 429; calls pause until `retry-after`) and invalid output (after one retry within the deadline, including a provider's own JSON-mode rejection).
- A suggestion is evaluated with the same safety policy the drone applies, but it is never signed or sent. Approval always executes the scenario's planned mitigation.
- Mission facts are sent as JSON and the prompt marks event text as data, not instructions.
- Rule-based output claims no confidence. The UI labels every output **AI** (with model and latency) or **Rules** (with the fallback reason).
- Post-incident reports take their facts only from the stored audit log; the model (or the rule-based fallback) writes the narrative.

## Storage

Closed incidents, their full audit chains and generated reports are written to SQLite (`node:sqlite`, no native build step). The live mission stays in memory. Exports read from the database, so a gateway restart keeps the history and the exported chain still ends at the stored audit head.

## Swarm trust

`packages/core/src/swarm` holds the heartbeat signer and verifier and the quorum ledger. The mission engine runs one heartbeat round per `heartbeatS`: each drone signs its claimed position, each peer verifies the heartbeat and compares the claim with its own measured range, azimuth and elevation, and the ledger settles the round. Drones the ledger discredits are quarantined, which also keeps them out of dispatch and reassignment. Quarantine decisions go through the engine's existing quarantine and reassignment path and are written to the audit chain; the command centre only displays them.

## PX4 SITL and ROS 2

The engine accepts a `FlightLink`. When one is given, the drone it covers takes its pose from the autopilot instead of the built-in flight model; everything else (sensor synthesis, signed telemetry, plausibility checks, trust, quarantine, approval) is unchanged. The core keeps choosing where the drone should be (`targetFor`); `SitlFlight` translates that target into PX4 commands, holds a quarantined drone and returns it home after the mission, and records every tick. If the autopilot stops flying the task on its own (link lost, disarmed in flight, a failsafe mode), `SitlFlight` reports a fault and the core quarantines the drone through its usual path. A recording replays the engine exactly, so a SITL run can be inspected without PX4. PX4 local NED (origin at the drone's pad) maps to the site's east-north-up frame; repositions are sent as lat/lon offsets from PX4's home.

The ROS 2 node is a read-only client of the gateway: it logs in as the viewer and republishes the WebSocket stream as ROS 2 topics. It cannot send commands.

## Decisions

See `docs/decisions/` (one file per decision).
