# Emergency Drone Response

> What happens when an emergency-response drone is ready to help, but the data guiding it can no longer be trusted?

A simulation-first, cyber-resilient emergency-response platform for drones. Every drone and operator has its own cryptographic identity, every command is signed and checked on the drone, and telemetry is tested against physics and the drone's other sensors. When GNSS is spoofed the responder drops it and flies on visual odometry and IMU; when a drone cannot be trusted it is quarantined and its task reassigned. Safety-critical actions need human approval, an optional AI advisor only explains and recommends, and every decision goes into a hash-chained audit log.

**Status:** simulation and PX4 software-in-the-loop (SITL) only. One drone can be flown by a simulated PX4 autopilot over MAVLink, and a ROS 2 package mirrors the mission onto ROS topics. No real hardware has been flown. The optional AI advisor has been evaluated live on one hosted model (GPT-OSS 120B on Groq) and stays advisory only. See [docs/VALIDATION.md](docs/VALIDATION.md) for exactly what is tested and how.

| Phase                         | State                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 0. Tooling                    | Done: pnpm workspaces, strict TypeScript, ESLint, Prettier, Vitest, pre-commit hook, CI                       |
| 1. Deterministic core         | Done: scenarios, state machine, GNSS-spoof detection, trust, signed commands, audit log                       |
| 2. Gateway and command centre | Done: REST + WebSocket gateway, server-side signing, web UI with 3D digital twin                              |
| 3. AI decision support        | Done: advisory AI gateway with deadline and rule-based fallback, live GPT-OSS 120B eval, reports, SQLite      |
| 4. Swarm trust                | Done (simulation): signed peer heartbeats, range and direction checks, k-of-n quarantine, three swarm attacks |
| 5. PX4 SITL and ROS 2         | Done (SITL): MAVLink bridge to PX4 SIH, recorded and replayable SITL runs, ROS 2 Humble topic bridge          |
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

| Command                                                                | What it does                                                                                      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                         | Install all workspace packages                                                                    |
| `pnpm check`                                                           | Lint, format check, typecheck and tests; must pass before every commit                            |
| `pnpm test`                                                            | Tests only (all packages)                                                                         |
| `pnpm lint` / `pnpm format`                                            | ESLint / rewrite files with Prettier                                                              |
| `pnpm typecheck`                                                       | TypeScript in every package                                                                       |
| `pnpm dev`                                                             | Gateway (watch mode) and UI dev server together                                                   |
| `pnpm --filter @edr/gateway start`                                     | Gateway only                                                                                      |
| `pnpm --filter @edr/web build`                                         | Production build of the UI into `apps/web/dist`                                                   |
| `pnpm demo` / `pnpm build:demo`                                        | Record every preset and open (or build) the UI as a recorded demo                                 |
| `pnpm check:bundle`                                                    | Build the demo UI, recordings included, and fail if private-key material or signing code is in it |
| `pnpm sim <scenario.yaml> [--attack <attack.yaml>]... [--no-defenses]` | Run a scenario headless and write results to `experiments/results/`                               |
| `pnpm sitl run <scenario.yaml> [--drone ER-02] [--out DIR]`            | Fly the mission with one drone on a running PX4 SITL vehicle and record it                        |
| `pnpm sitl replay <scenario.yaml> <sitl-run.json>`                     | Re-run a recorded SITL run without PX4                                                            |

Headless examples:

```bash
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml
pnpm sim sim/scenarios/solar-farm-inverter-fire.yaml --attack sim/attacks/gnss-jump.yaml --attack sim/attacks/command-replay.yaml
pnpm sim sim/scenarios/highway-collision.yaml --attack sim/attacks/gnss-drift.yaml --no-defenses   # baseline
```

Each run prints the timeline and writes `summary.json`, `events.json`, `audit.json` and `audit.csv` to `experiments/results/<run>/`. The same scenario and seed always give the same audit-chain head.

## Configuration

All settings are environment variables read by the gateway. Copy `.env.example` for reference; `.env` files are git-ignored. Nothing is required: with no variables set the gateway listens on localhost, keeps incidents in `apps/gateway/data/edr.sqlite` and uses rule-based advice only.

| Variable                  | Default           | Meaning                                                                                                                                                               |
| ------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                    | `8787`            | Gateway port                                                                                                                                                          |
| `HOST`                    | `127.0.0.1`       | Bind address. Accounts have no passwords, so a non-loopback address needs `EDR_ACCESS_CODE` (or `EDR_ALLOW_REMOTE=1`)                                                 |
| `EDR_ACCESS_CODE`         | unset             | Shared code (12+ characters) every login must send. Set it whenever the gateway is reachable from the internet; 20 wrong codes in a minute lock login for that minute |
| `EDR_ALLOW_REMOTE`        | unset             | Set to `1` to allow a non-loopback `HOST` without an access code (anyone who can reach it gets every role)                                                            |
| `EDR_DB_PATH`             | `data/edr.sqlite` | SQLite file for closed incidents, audit chains and reports (relative to the gateway's folder)                                                                         |
| `EDR_ALLOWED_ORIGINS`     | none              | Comma-separated browser origins of a separately hosted UI (e.g. `https://your-project.vercel.app`), allowed to call the API (CORS) and open the event stream          |
| `EDR_AI_BASE_URL`         | none              | OpenAI-compatible endpoint, e.g. `https://api.openai.com/v1` or a local `http://127.0.0.1:11434/v1`                                                                   |
| `EDR_AI_MODEL`            | none              | Model name sent to that endpoint                                                                                                                                      |
| `EDR_AI_API_KEY`          | none              | API key, if the endpoint needs one. Read only by the gateway; never sent to the browser                                                                               |
| `EDR_AI_TIMEOUT_MS`       | `4000`            | Hard deadline per model call                                                                                                                                          |
| `EDR_AI_REASONING_EFFORT` | unset             | `low`, `medium` or `high`, sent as `reasoning_effort` for reasoning models such as gpt-oss; unset sends nothing                                                       |

PowerShell example for one session, using GPT-OSS 120B on Groq (create a key at console.groq.com):

```powershell
$env:EDR_AI_BASE_URL = "https://api.groq.com/openai/v1"
$env:EDR_AI_MODEL = "openai/gpt-oss-120b"
$env:EDR_AI_API_KEY = "<your Groq key>"
$env:EDR_AI_REASONING_EFFORT = "medium"
pnpm dev
```

For a local model instead, set `EDR_AI_BASE_URL` to `http://127.0.0.1:11434/v1` and `EDR_AI_MODEL` to the model name, with no key.

Groq's free tier allows about 8,000 tokens per minute for this model; one advice or Ask call uses roughly 1,000–2,000. When the limit is hit the gateway gets HTTP 429, labels the answer **Rules · model rate-limited** and stops calling the model until the provider's `retry-after` passes. If the model returns malformed JSON, the gateway retries once within the deadline before falling back to rules. With `low`, gpt-oss-120b sometimes wrote invalid numbers (`"confidence": 0. nine`) that Groq's JSON mode rejected; `medium` did not in our runs, so it is the suggested setting.

`pnpm ai:eval` runs every preset to the approval step with the configured model, asks for on-scene advice and one operator question, and writes the result (source, fallback reason, latency, policy check, plan match, summary) to `experiments/results/ai-eval/`. Set `EDR_AI_EVAL_PACE_MS=9000` to stay under a free-tier limit.

## Deploy (UI on Vercel, gateway on Render)

The Vercel site opens as a **recorded demo**: `pnpm build:demo` runs every preset through the real mission engine (rule-based advice, `pnpm --filter @edr/gateway demo:record`) and the UI plays those recordings back in the browser, holding at the approval step until the viewer clicks Approve. It needs no gateway, access code or AI key; commands, Ask, abort and the AI model need the live gateway. A small **Live** link at the end of the tab bar (or `#live` on the URL) switches to the live app, which connects to the gateway below and asks for the access code. Locally, `pnpm demo` records and opens the demo on the dev server.

The live UI is a static build too. The gateway is a long-running server (the live mission is held in memory, events go out over a WebSocket, incidents go into SQLite), which Vercel's serverless functions cannot host, so it runs on Render. [`vercel.json`](vercel.json) and [`render.yaml`](render.yaml) hold the build and start settings.

1. **Gateway on Render.** In the Render dashboard choose **New → Blueprint**, connect this GitHub repo and let it read `render.yaml`. When asked, fill in `EDR_ACCESS_CODE` (a code of 12 or more characters that you give to whoever should use the app), `EDR_AI_API_KEY` (your Groq key, optional: without it advice is rule-based) and, for now, any placeholder for `EDR_ALLOWED_ORIGINS`. After the deploy, open `https://<your-service>.onrender.com/api/health`; it should answer `{"ok":true,...}`.
2. **UI on Vercel.** In Vercel choose **Add New → Project** and import the same repo. Keep the root directory as the repo root (`vercel.json` sets the commands). Under **Environment Variables** add `VITE_GATEWAY_URL` = the Render URL, e.g. `https://<your-service>.onrender.com` (no trailing slash), then deploy.
3. **Allow the UI's origin.** Back on Render, set `EDR_ALLOWED_ORIGINS` to the Vercel URL exactly as the browser shows it, e.g. `https://<your-project>.vercel.app` (no trailing slash; separate several with commas) and save, which redeploys the gateway.
4. Open the Vercel URL and enter the access code.

Things to know:

- `VITE_GATEWAY_URL` is baked into the UI at build time: after changing it, redeploy on Vercel. Without it the UI calls `/api` on its own origin, as in local development.
- Vercel preview deployments get their own URLs; they can only reach the gateway if those origins are added to `EDR_ALLOWED_ORIGINS`.
- One gateway runs one shared mission: everyone with the code sees and controls the same run.
- On Render's free plan the service sleeps when idle, so the first visit after a pause can take up to a minute, and a running mission is lost. The free plan has no persistent disk, so stored incidents reset on each restart or deploy; for lasting history attach a disk on a paid plan and point `EDR_DB_PATH` at it.
- Validated only as a local rehearsal (UI built with `VITE_GATEWAY_URL` and served from another origin, gateway started with the `render.yaml` start command on `0.0.0.0` with an access code; see [docs/VALIDATION.md](docs/VALIDATION.md)). It has not yet been deployed to Vercel or Render.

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
| System    | Clickable secure data flow (checks, threats stopped, REAL / SIMULATED / PX4 SITL per step), AI advisor setup and last call, PX4 SITL and ROS 2 status, what is real vs simulated                                                                                      |

The camera and thermal views are synthetic, not real video. With the 3D twin running, the camera is rendered from the twin's scene by a gimbal on the responder that stays pointed at the incident; thermal recolours that image by brightness and adds a hot spot sized by the incident temperature sensor. Smoke appears in the camera view once the smoke sensor passes its alarm level (thermal sees through it). The HUD (altitude, speed, heading, range, navigation source, quarantine banner) is read from the mission snapshots. Without the twin it falls back to a top-down sketch. **Larger** enlarges the feed.

The twin is a procedural industrial site under a high afternoon sun: crisp shadows, muted film-style colour with cool shadows and a vignette, concrete aprons, kerbed roads with street lights, a fenced solar array on aluminium frames, railed transformers, storage tanks with a pipe run, containers and palms. **HQ** adds ambient occlusion, bloom, soft shadows and the colour grade; **Fast** turns them off and is chosen automatically on software renderers. It has only been checked in Chromium on a software renderer, not on a hardware GPU.

### Accounts and sessions

Three development accounts exist: Incident Commander (`ic-1`, can approve actuation and quarantine), Drone Operator (`op-1`) and Observer (`obs-1`, read only). They have no passwords of their own. Locally that is fine; a hosted gateway puts them behind one shared access code (`EDR_ACCESS_CODE`), and anyone with the code can pick any role. Sessions expire after 8 hours and end on logout. The event stream needs a single-use ticket from `POST /api/events/ticket`, so tokens never appear in URLs, and browser connections from other origins are refused unless listed in `EDR_ALLOWED_ORIGINS`.

### API

All routes are under `/api`. Everything except the first four needs `Authorization: Bearer <token>`.

| Method and path                                        | Purpose                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `GET /health`, `/accounts`, `/presets`, `/auth/config` | Status, dev accounts, scenario presets, whether an access code is needed (public) |
| `POST /auth/login`, `/auth/logout`                     | Start (`operatorId`, plus `accessCode` when one is set) or end a session          |
| `POST /events/ticket`                                  | Single-use ticket for `GET /events?ticket=...` (WebSocket)                        |
| `POST /missions`                                       | Start a preset (`presetId`, `speed`, `handsFree`)                                 |
| `GET /missions/current`                                | Snapshot and events of the current mission                                        |
| `POST /missions/current/approve`                       | Approve the recommendation (incident commander)                                   |
| `POST /missions/current/abort`                         | Abort and recall (not observers)                                                  |
| `POST /commands`                                       | Send a signed command to a drone                                                  |
| `POST /drones/:id/quarantine`                          | Quarantine a drone (incident commander)                                           |
| `GET /incidents`                                       | Stored incidents                                                                  |
| `GET /incidents/:id/export?fmt=json\|csv`              | Hash-chained audit records                                                        |
| `GET /incidents/:id/report`                            | Post-incident report (facts from the log + narrative)                             |
| `GET /ai/status`                                       | Whether a model is configured                                                     |
| `GET /system/status`                                   | AI provider host, model, key set or not, last call; PX4 link                      |
| `POST /ai/analyze`                                     | Re-run on-scene analysis (not observers)                                          |
| `POST /ai/chat`                                        | Ask a question about the mission (`question`, max 500 characters)                 |

## Repository layout

| Path                | What lives there                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `apps/web`          | Command-centre UI and 3D digital twin                                                    |
| `apps/gateway`      | API server: sessions, command signing, AI advisor, WebSocket events, SQLite storage      |
| `packages/core`     | Deterministic mission core: state machine, detectors, trust, policy, commands, audit log |
| `packages/protocol` | Shared message types and schemas, plus a signed-command test vector                      |
| `sim/scenarios`     | Scenarios: solar-farm inverter fire, highway collision, clinic medical drop              |
| `sim/attacks`       | Attacks: GNSS jump, GNSS drift, command replay, command tamper, telemetry forgery        |
| `apps/px4-bridge`   | MAVLink link to PX4 SITL, SITL flight adapter, run recording and replay                  |
| `sim/px4-sitl/runs` | Recorded PX4 SITL runs (replayed by the tests)                                           |
| `sim/ros2_ws`       | ROS 2 Humble workspace with the `edr_ros2` gateway bridge package                        |
| `experiments`       | Headless run output (`results/` is git-ignored)                                          |
| `docs`              | Architecture, threat model, validation, decision records                                 |
| `scripts`           | `check-web-bundle.mjs` (key-material check for the UI build)                             |

## PX4 SITL and ROS 2

Both are optional and need Linux (tested on Ubuntu 22.04). Nothing here has run on a real vehicle.

**PX4 SITL.** Build PX4 v1.15 and start its headless simulator (SIH, no Gazebo or GPU needed):

```bash
git clone --branch v1.15.4 --recursive https://github.com/PX4/PX4-Autopilot.git
cd PX4-Autopilot && make px4_sitl_default
cd build/px4_sitl_default && PX4_SIM_MODEL=sihsim_quadx HEADLESS=1 ./bin/px4 -d
```

Then, from this repo:

```bash
pnpm sitl run sim/scenarios/solar-farm-inverter-fire.yaml     # flies ER-02 on PX4, records the run
pnpm sitl replay sim/px4-sitl/runs/solar-farm-inverter-fire/scenario.yaml sim/px4-sitl/runs/solar-farm-inverter-fire/sitl-run.json
EDR_PX4_DRONE=ER-02 pnpm dev                                  # the same in the command centre
```

The core still decides everything: it picks the responder, checks telemetry and approves actions. The bridge only turns the core's flight target into PX4 commands (arm and take off, reposition, hold when quarantined, return to launch) and feeds PX4's position back through the usual telemetry checks. It talks MAVLink on localhost UDP 14540/14580 (PX4's offboard link). With `EDR_PX4_DRONE` set, missions run at 1× because PX4 runs in real time, the header shows **Source: PX4 SITL**, and the command view adds an **Autopilot link** card (link state, PX4 mode, arming, heartbeat age).

**ROS 2.** With ROS 2 Humble installed and the gateway running:

```bash
cd sim/ros2_ws && source /opt/ros/humble/setup.bash
colcon build && source install/setup.bash
ros2 run edr_ros2 gateway_bridge     # parameters: gateway_url, account (default obs-1, read-only)
```

| Topic                      | Type                                | Content                                          |
| -------------------------- | ----------------------------------- | ------------------------------------------------ |
| `/edr/drones/<er_0N>/pose` | `geometry_msgs/PoseStamped`         | Drone position, frame `edr_site` (east-north-up) |
| `/edr/mission/state`       | `std_msgs/String` (transient local) | Mission state                                    |
| `/edr/events`              | `std_msgs/String`                   | Each mission event as JSON                       |
| `/edr/fleet`               | `diagnostic_msgs/DiagnosticArray`   | Per-drone trust, status, attestation, GNSS state |
| `/edr/security`            | `diagnostic_msgs/DiagnosticArray`   | Rejection counters and swarm quarantines         |

The node signs in as the viewer, so it can watch but never command. Run its tests with `colcon test` (if a user-installed pytest plugin breaks the old system pytest, set `PYTEST_DISABLE_PLUGIN_AUTOLOAD=1`).

## Limits

- Simulation and PX4 SITL only; detector thresholds come from a noise model, not real receivers or airframes.
- In PX4 SITL only one drone is flown by PX4; the others use the built-in model. GNSS, visual-odometry and IMU readings for that drone are still synthesised from PX4's position, so GNSS-spoof attacks are not injected into PX4's own estimator. MAVLink signing is not used.
- PX4's simulator needs spare CPU. On an overloaded VM (software-rendered browser 3D at high resolution plus screen recording) its simulated sensors dropped out and PX4 landed and disarmed itself. The core now treats a lost link, an unexpected disarm or a PX4 failsafe mode during a task as an autopilot fault and quarantines the drone, so the task is reassigned or the mission aborts safely.
- Signing keys are derived from the scenario seed so runs are reproducible. Real deployments need keys generated and stored on each device.
- Dev accounts have no passwords of their own; the gateway refuses to listen beyond localhost unless `EDR_ACCESS_CODE` (or `EDR_ALLOW_REMOTE=1`) is set. The access code is one shared secret, not per-user accounts.
- Peer ranging and direction finding are simulated as the true range, azimuth and elevation plus Gaussian noise (0.5 m and 0.5° by default). There is no radio model (multipath, dropouts, jamming), and `quorumK` or more colluding drones can still quarantine an honest one.
- In the stock fire scenario the backup drone's tank is too low to dispatch, so a peer quarantine of the responder aborts the mission rather than reassigning it.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/VALIDATION.md](docs/VALIDATION.md).
