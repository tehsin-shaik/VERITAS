# Emergency Drone Response

> What happens when an emergency-response drone is ready to help, but the data guiding it can no longer be trusted?

A simulation-first, cyber-resilient emergency-response platform for drones. Every drone and operator has its own cryptographic identity, every command is signed and checked on the drone, and telemetry is tested against physics and the drone's other sensors. When GNSS is spoofed the responder drops it and flies on visual odometry and IMU; when a drone cannot be trusted it is quarantined and its task reassigned. Safety-critical actions need human approval, an optional AI advisor only explains and recommends, and every decision goes into a hash-chained audit log.

**Status:** simulation only. No PX4 SITL, no real hardware, and no live AI model has been evaluated yet. See [docs/VALIDATION.md](docs/VALIDATION.md) for exactly what is tested and how.

| Phase                         | State                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 0. Tooling                    | Done: pnpm workspaces, strict TypeScript, ESLint, Prettier, Vitest, pre-commit hook, CI                       |
| 1. Deterministic core         | Done: scenarios, state machine, GNSS-spoof detection, trust, signed commands, audit log                       |
| 2. Gateway and command centre | Done: REST + WebSocket gateway, server-side signing, web UI with 3D digital twin                              |
| 3. AI decision support        | Done: advisory AI gateway with deadline and rule-based fallback, reports, SQLite                              |
| 4. Swarm trust                | Done (simulation): signed peer heartbeats, range and direction checks, k-of-n quarantine, three swarm attacks |
| 5. PX4 SITL and ROS 2         | Planned                                                                                                       |
| 6. Evaluation                 | Planned                                                                                                       |

## Requirements

- Node.js 22.13 or newer (the gateway uses the built-in `node:sqlite` module; CI uses Node 24)
- pnpm (`npm install -g pnpm`; the repo pins the version in `package.json`)

No native modules are compiled, so the same steps work on Windows, macOS and Linux.

## Quick start

```bash
pnpm install
pnpm check            # lint, format check, typecheck and all tests
pnpm dev              # gateway on http://127.0.0.1:8787, UI on http://localhost:5173
```

Open http://localhost:5173. The UI signs in as the Incident Commander by default; switch roles with the selector at the top right. Pick a scenario (for example **Inverter fire · GPS spoof**), choose a speed and press **Start scenario**. When the mission reaches the approval step, review the recommendation and its interlocks, then approve. Tick **Hands-free** to let the commander approve automatically.

## Commands

| Command                                                                | What it does                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm install`                                                         | Install all workspace packages                                                 |
| `pnpm check`                                                           | Lint, format check, typecheck and tests; must pass before every commit         |
| `pnpm test`                                                            | Tests only (all packages)                                                      |
| `pnpm lint` / `pnpm format`                                            | ESLint / rewrite files with Prettier                                           |
| `pnpm typecheck`                                                       | TypeScript in every package                                                    |
| `pnpm dev`                                                             | Gateway (watch mode) and UI dev server together                                |
| `pnpm --filter @edr/gateway start`                                     | Gateway only                                                                   |
| `pnpm --filter @edr/web build`                                         | Production build of the UI into `apps/web/dist`                                |
| `pnpm check:bundle`                                                    | Build the UI and fail if private-key material or signing code is in the bundle |
| `pnpm sim <scenario.yaml> [--attack <attack.yaml>]... [--no-defenses]` | Run a scenario headless and write results to `experiments/results/`            |

Headless examples:

```bash
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml --attack sim/attacks/gnss-jump.yaml --attack sim/attacks/command-replay.yaml
pnpm sim sim/scenarios/highway-collision.yaml --attack sim/attacks/gnss-drift.yaml --no-defenses   # baseline
```

Each run prints the timeline and writes `summary.json`, `events.json`, `audit.json` and `audit.csv` to `experiments/results/<run>/`. The same scenario and seed always give the same audit-chain head.

## Configuration

All settings are environment variables read by the gateway. Copy `.env.example` for reference; `.env` files are git-ignored. Nothing is required: with no variables set the gateway listens on localhost, keeps incidents in `apps/gateway/data/edr.sqlite` and uses rule-based advice only.

| Variable              | Default           | Meaning                                                                                             |
| --------------------- | ----------------- | --------------------------------------------------------------------------------------------------- |
| `PORT`                | `8787`            | Gateway port                                                                                        |
| `HOST`                | `127.0.0.1`       | Bind address. Accounts have no passwords, so the gateway refuses non-loopback addresses             |
| `EDR_ALLOW_REMOTE`    | unset             | Set to `1` to allow a non-loopback `HOST` anyway (anyone who can reach it gets every role)          |
| `EDR_DB_PATH`         | `data/edr.sqlite` | SQLite file for closed incidents, audit chains and reports (relative to the gateway's folder)       |
| `EDR_ALLOWED_ORIGINS` | none              | Comma-separated extra browser origins allowed on the event stream                                   |
| `EDR_AI_BASE_URL`     | none              | OpenAI-compatible endpoint, e.g. `https://api.openai.com/v1` or a local `http://127.0.0.1:11434/v1` |
| `EDR_AI_MODEL`        | none              | Model name sent to that endpoint                                                                    |
| `EDR_AI_API_KEY`      | none              | API key, if the endpoint needs one. Read only by the gateway; never sent to the browser             |
| `EDR_AI_TIMEOUT_MS`   | `4000`            | Hard deadline per model call                                                                        |

PowerShell example for one session:

```powershell
$env:EDR_AI_BASE_URL = "http://127.0.0.1:11434/v1"
$env:EDR_AI_MODEL = "your-model-name"
pnpm dev
```

## How it works

```text
Scenario + seed -> simulated drones -> signed telemetry -> core: identity, plausibility, cross-sensor checks
  -> trust score, GNSS isolation, quarantine -> mission state + events -> hash-chained audit log
  -> gateway (REST + WebSocket) -> command centre

Operator approval -> gateway signs the command -> drone-side verifier (key, signature, freshness,
  nonce, role, policy) -> action -> audit log
```

- **Mission core** (`packages/core`): deterministic and tested. All safety decisions (trust, quarantine, policy, command verification) live here.
- **Gateway** (`apps/gateway`): holds every signing key, signs commands for logged-in operators, streams events, stores closed incidents in SQLite and runs the AI advisor.
- **Command centre** (`apps/web`): React + Three.js. It holds only a session token and rebuilds everything on screen from the gateway's event stream.
- **Swarm trust** (`packages/core/src/swarm`): when a scenario has a `swarm` block, or a swarm attack is added, every drone sends a signed heartbeat each second. Peers reject heartbeats with an unknown, revoked or borrowed key, a bad signature, a stale timestamp or a replayed sequence number. They compare each claimed position with the simulated radio range and 3D direction (azimuth and elevation) they measure to that drone, so a lie cannot slide unseen along a sphere around the observer or hide in height. Once per round the votes are settled: a drone is quarantined only if at least `quorumK` (default 2) trusted peers object and they outnumber the peers vouching for it. A lone accusation contradicted by `quorumK` vouchers is not acted on. A drone outvoted that way against two different peers is discredited: its votes stop counting and it is quarantined, so a responder caught lying to the swarm loses its task. This needs the same `quorumK` contradicting peers as a quarantine vote. Objections in the log carry the error the observer reports, so a false accuser shows the gap it claims, not the true one. Swarm checks need at least `quorumK + 1` drones, so the scenario loader rejects them on the two-drone highway and clinic scenarios. Quarantine goes through the same path as a trust-based one, so the task is reassigned or the mission aborts safely if no backup is eligible. Try it with `pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml --attack sim/attacks/peer-position-lie.yaml` (also `rogue-peer.yaml` and `false-accuser.yaml`), or the matching presets in the command centre.
- **AI advisor**: when the mission posts its recommendation, the gateway asks the configured model for an on-scene analysis. Output must match a schema, arrive before the deadline and is labelled **AI** or **Rules**. Invalid output, timeouts, errors or no configuration all fall back to deterministic rule-based output. The engine never waits for it; a suggested command is only checked against the safety policy and shown, and approval always executes the scenario's planned mitigation. Advice is recorded in the audit chain. The Ask panel and post-incident reports work the same way.

### Command-centre views

| Tab       | Shows                                                                                                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command   | Digital twin with the route flown and the planned route (station, then return to base), synthetic camera/thermal feed, mission steps, events, fleet (quarantined drones get a pulsing red ring), incident card, recommendation and advice, Ask panel, telemetry trust |
| Incidents | Stored incidents, audit timeline, browser-side chain re-verification, JSON/CSV export, post-incident report                                                                                                                                                           |
| Fleet     | Every drone's status, battery, tank, trust and attestation; quarantine                                                                                                                                                                                                |
| Security  | Detections, rejected commands and telemetry; swarm trust: peer objections, k-of-n votes, rejected heartbeats, quarantine and reassignment                                                                                                                             |
| Analytics | KPI tiles, response time and attacks stopped per run, mission records                                                                                                                                                                                                 |
| System    | Secure data flow and validation status                                                                                                                                                                                                                                |

The camera and thermal views are generated from simulated sensor values, not real video.

The twin is a procedural industrial site under a high afternoon sun: crisp shadows, muted film-style colour with cool shadows and a vignette, concrete aprons, kerbed roads with street lights, a fenced solar array on aluminium frames, railed transformers, storage tanks with a pipe run, containers and palms. **HQ** adds ambient occlusion, bloom, soft shadows and the colour grade; **Fast** turns them off and is chosen automatically on software renderers. It has only been checked in Chromium on a software renderer, not on a hardware GPU.

### Accounts and sessions

Three development accounts exist: Incident Commander (`ic-1`, can approve actuation and quarantine), Drone Operator (`op-1`) and Observer (`obs-1`, read only). They have no passwords and are for local use only. Sessions expire after 8 hours and end on logout. The event stream needs a single-use ticket from `POST /api/events/ticket`, so tokens never appear in URLs, and browser connections from other origins are refused.

### API

All routes are under `/api`. Everything except the first three needs `Authorization: Bearer <token>`.

| Method and path                           | Purpose                                                           |
| ----------------------------------------- | ----------------------------------------------------------------- |
| `GET /health`, `/accounts`, `/presets`    | Status, dev accounts and scenario presets (public)                |
| `POST /auth/login`, `/auth/logout`        | Start or end a session                                            |
| `POST /events/ticket`                     | Single-use ticket for `GET /events?ticket=...` (WebSocket)        |
| `POST /missions`                          | Start a preset (`presetId`, `speed`, `handsFree`)                 |
| `GET /missions/current`                   | Snapshot and events of the current mission                        |
| `POST /missions/current/approve`          | Approve the recommendation (incident commander)                   |
| `POST /missions/current/abort`            | Abort and recall (not observers)                                  |
| `POST /commands`                          | Send a signed command to a drone                                  |
| `POST /drones/:id/quarantine`             | Quarantine a drone (incident commander)                           |
| `GET /incidents`                          | Stored incidents                                                  |
| `GET /incidents/:id/export?fmt=json\|csv` | Hash-chained audit records                                        |
| `GET /incidents/:id/report`               | Post-incident report (facts from the log + narrative)             |
| `GET /ai/status`                          | Whether a model is configured                                     |
| `POST /ai/analyze`                        | Re-run on-scene analysis (not observers)                          |
| `POST /ai/chat`                           | Ask a question about the mission (`question`, max 500 characters) |

## Repository layout

| Path                          | What lives there                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| `apps/web`                    | Command-centre UI and 3D digital twin                                                    |
| `apps/gateway`                | API server: sessions, command signing, AI advisor, WebSocket events, SQLite storage      |
| `packages/core`               | Deterministic mission core: state machine, detectors, trust, policy, commands, audit log |
| `packages/protocol`           | Shared message types and schemas, plus a signed-command test vector                      |
| `sim/scenarios`               | Scenarios: solar-farm inverter fire, highway collision, clinic medical drop              |
| `sim/attacks`                 | Attacks: GNSS jump, GNSS drift, command replay, command tamper, telemetry forgery        |
| `sim/px4-sitl`, `sim/ros2_ws` | PX4 SITL and ROS 2 integration (phase 5, empty for now)                                  |
| `experiments`                 | Headless run output (`results/` is git-ignored)                                          |
| `docs`                        | Architecture, threat model, validation, decision records                                 |
| `scripts`                     | `check-web-bundle.mjs` (key-material check for the UI build)                             |

## Limits

- Simulation only; detector thresholds come from a noise model, not real receivers or airframes.
- Signing keys are derived from the scenario seed so runs are reproducible. Real deployments need keys generated and stored on each device.
- Dev accounts have no passwords; the gateway refuses to listen beyond localhost unless `EDR_ALLOW_REMOTE=1` is set.
- Peer ranging and direction finding are simulated as the true range, azimuth and elevation plus Gaussian noise (0.5 m and 0.5° by default). There is no radio model (multipath, dropouts, jamming), and `quorumK` or more colluding drones can still quarantine an honest one.
- In the stock fire scenario the backup drone's tank is too low to dispatch, so a peer quarantine of the responder aborts the mission rather than reassigning it.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/VALIDATION.md](docs/VALIDATION.md).
