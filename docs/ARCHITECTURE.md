# Architecture

> Draft. Update as components are built.

## Components

- **Web client** (`apps/web`): command, fleet, security, incidents and analytics views, plus the 3D digital twin.
- **Gateway** (`apps/gateway`): operator approval, server-side command signing, AI gateway, WebSocket events.
- **Mission core** (`packages/core`): state machine, trust engine, spoof detectors, peer trust and quorum quarantine, task reassignment, safety policy, hash-chained event log.
- **Simulation** (`sim`): scenarios, attack injectors, and later PX4 SITL with ROS 2.

## Data flow

Scenario → simulated drones → telemetry → core (verify identity, check plausibility, cross-check peers) → state and events → gateway → UI.
Operator approval → gateway signs the command → drone-side verifier → action → event log.
