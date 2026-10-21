# Emergency Drone Response

> What happens when an emergency-response drone is ready to help, but the data guiding it can no longer be trusted?

A simulation-first, cyber-resilient emergency-response platform for drone swarms. Every drone has its own cryptographic identity. Peers check each other's claims against physics and their own sensors. When a drone lies or is spoofed, the swarm quarantines it, reassigns its area and keeps the mission going. Safety-critical actions need human approval, and every decision goes into a hash-chained audit log.

**Status:** deterministic mission core implemented and tested in simulation only (no SITL, no hardware yet). See [docs/VALIDATION.md](docs/VALIDATION.md).

## Repository layout

| Path                          | What lives there                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                    | Command-centre UI and 3D digital twin                                                                                                       |
| `apps/gateway`                | API server: operator approval, command signing, AI gateway, WebSocket event stream                                                          |
| `packages/core`               | Deterministic mission core: state machine, trust scoring, spoof detectors, swarm quarantine and task reassignment, safety policy, audit log |
| `packages/protocol`           | Shared message types and schemas, plus signed-message test vectors                                                                          |
| `sim/scenarios`               | Scenario files (incident, drones, sensors, attacks, timing, seed)                                                                           |
| `sim/attacks`                 | Attack injectors: GPS spoofing, replay, forged telemetry, rogue peer                                                                        |
| `sim/px4-sitl`, `sim/ros2_ws` | PX4 SITL / Gazebo and ROS 2 integration (later phase)                                                                                       |
| `experiments`                 | Evaluation harness and results                                                                                                              |
| `docs`                        | Architecture, threat model, validation, decision records, research notes                                                                    |
| `scripts`                     | Developer and demo scripts                                                                                                                  |

## Getting started

Requires Node.js 22.12+ and pnpm (`npm install -g pnpm`).

```bash
pnpm install
pnpm check      # lint, format check, typecheck, tests
```

Run a scenario headless, optionally with attacks:

```bash
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml --attack sim/attacks/gnss-jump.yaml --attack sim/attacks/command-replay.yaml
pnpm sim sim/scenarios/highway-collision.yaml --attack sim/attacks/gnss-drift.yaml --no-defenses   # baseline
```

Each run prints the timeline and writes `summary.json`, `events.json`, `audit.json` and `audit.csv` to `experiments/results/<run>/`. The same scenario and seed always produce the same audit-chain head.

Run the command centre (gateway on port 8787, UI on port 5173):

```bash
pnpm dev
```

Open http://localhost:5173, pick an operator role, choose a scenario and press **Start scenario**. The gateway holds every signing key; the browser only gets a session token, and everything on screen is rebuilt from the gateway's event stream. Incident exports (JSON and CSV) are the same hash-chained audit records the timeline shows, and the Incidents view re-verifies the chain in the browser. The drone camera and thermal views are generated from the simulation, not real video.

`pnpm check:bundle` builds the UI and fails if any private-key material or signing code ends up in `apps/web/dist`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
