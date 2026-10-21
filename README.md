# Emergency Drone Response

> What happens when an emergency-response drone is ready to help, but the data guiding it can no longer be trusted?

A simulation-first, cyber-resilient emergency-response platform for drone swarms. Every drone has its own cryptographic identity. Peers check each other's claims against physics and their own sensors. When a drone lies or is spoofed, the swarm quarantines it, reassigns its area and keeps the mission going. Safety-critical actions need human approval, and every decision goes into a hash-chained audit log.

**Status:** project scaffold only. Nothing is implemented yet.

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

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
