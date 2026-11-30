<p align="center">
  <a href="https://verity-secure.vercel.app/"><img src="docs/assets/banner.svg" alt="VERITAS: an emergency drone keeps flying on its own sensors while a spoofed GPS fix drifts away" width="100%"></a>
</p>

<p align="center">
  <a href="https://verity-secure.vercel.app/"><b>Live demo</b></a> ·
  <a href="docs/report/veritas.pdf">Report (PDF)</a> ·
  <a href="docs/results">Results</a> ·
  <a href="docs/THREAT_MODEL.md">Threat model</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/VALIDATION.md">Validation</a>
</p>

<p align="center">
  <a href="https://github.com/tehsin-shaik/emergency-drone-response/actions/workflows/ci.yml"><img src="https://github.com/tehsin-shaik/emergency-drone-response/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/validated-simulation%20%2B%20PX4%20SITL-0d9488" alt="Validated in simulation and PX4 SITL">
  <img src="https://img.shields.io/badge/real%20hardware-not%20tested-64748b" alt="Not tested on real hardware">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6" alt="Strict TypeScript">
</p>

# VERITAS: Cyber-Resilient Emergency Drone Response

> Can AI-based anomaly detection and AI decision support keep an emergency drone mission safe and on task when its navigation or telemetry can't be trusted, and how do they compare with rule-based defenses?

VERITAS (Verified Emergency Response with Integrity-Tracked Autonomous Swarms) is a research prototype of an emergency drone system. A mission engine picks a drone for a fire, a road crash or a medical drop and flies it in simulation or on PX4 SITL. Every drone and operator has its own Ed25519 identity, every command and telemetry frame is signed, and GNSS is cross-checked against visual odometry (VO), IMU and satellite signal strength. When GNSS is spoofed the drone drops it and flies on VO and IMU; when a drone can't be trusted it is quarantined and its task reassigned. Risky actions need human approval and every decision goes into a hash-chained audit log. A React and Three.js command centre shows it all in a 3D digital twin.

Two AI parts are measured against the rule-based defenses:

- **Learned anomaly detector**: a small autoencoder trained only on clean simulated flights. It reads the same telemetry as the rules, ships as fixed weights, and can only lower a drone's trust.
- **LLM advisor**: an optional OpenAI-compatible model that explains the situation, answers operator questions and suggests one command. It is tested under spoofed telemetry and prompt injection. It can't actuate anything.

**Demo:** [verity-secure.vercel.app](https://verity-secure.vercel.app/) (recorded runs, no backend). **Report:** [docs/report/veritas.pdf](docs/report/veritas.pdf). **Results:** [docs/results](docs/results).

**Status:** simulation and PX4 software-in-the-loop (SITL) only. No real receiver, radio, spoofer or airframe has been used. See [docs/VALIDATION.md](docs/VALIDATION.md) for what is tested and how.

## See it in action

<a href="https://verity-secure.vercel.app/"><img src="docs/assets/screens/intro-storyboard.jpg" alt="Four moments from one seeded GPS-spoof run in the command centre" width="100%"></a>

One seeded run of the **Inverter fire · GPS spoof** preset, as the in-app intro plays it. Top left: GPS claims a 761 m jump, which would mean 7,606 m/s against a 28 m/s limit, so it is excluded and the drone flies on visual odometry and IMU. Top right: trust falls to 46, so the drone may fly but not actuate. Bottom left: the commander approves one signed, single-use command. Bottom right: an attacker replays it and the drone rejects the reused nonce. Every number comes from the run's event log.

## How data moves

<img src="docs/assets/data-flow.svg" alt="Three stages: the drone signs and cross-checks its data, the gateway verifies the seal and the physics and scores trust, and the operator approves risky actions" width="100%">

The drone signs every frame and cross-checks its own sensors. The gateway verifies each frame and decides how far to trust the drone. The operator sees only what passed, and nothing risky runs without a signed approval. The AI advisor sits beside this path: it explains and suggests, but the deterministic policy in `packages/core` decides and a person approves.

## Key results

All from `pnpm eval` (30 seeds per cell, 3 scenarios) and `pnpm ai:attack-eval`, in simulation.

| Question                                                        | Result                                                                                                                                                                             |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do the defenses work?                                           | Largest navigation error about 1.3 m with defenses on, against 761 m (GNSS jump) and 264 m (GNSS drift) with them off. Replayed, tampered and forged packets were always rejected. |
| False alarms?                                                   | 0 findings in 90 clean runs per detector with ideal or realistic sensors (Wilson upper bound 4.1%), except 1/90 for tuned rules.                                                   |
| What if the spoofer keeps realistic signal strength?            | The signal check never fires; only the GNSS vs VO/IMU cross-check catches it (4.5 s at 3 m/s drift). Without that check: 264 m of error.                                           |
| Learned detector vs rules (stealthy spoofer, realistic sensors) | The autoencoder catches it sooner than the hand-set rules (30.8 s vs 49.5 s at 0.25 m/s) with about 40% less navigation error.                                                     |
| Is that learning, or just a lower threshold?                    | Mostly the threshold and features: a z-score detector on the same input and calibration catches it in 15.1 s with 3.4 m error and finishes 97% of attacked missions.               |
| Held-out scenario                                               | Trained, scaled and calibrated on two scenarios, tested on the third: no clean false alarms, latency within 2.5 s of the in-scenario result.                                       |
| Harsh sensors (stress test outside the training range)          | The rules stay at 0/90 clean false alarms; the held-out autoencoder alarms on 80/90 and the z-score detector on 40/90.                                                             |
| Why do some missions still abort?                               | A flickering finding opens four trust episodes within a few seconds and quarantines an honest victim; with no spare drone the mission aborts.                                      |
| Swarm                                                           | Position lies of 15 m and up are always caught, 10 m and below never. It takes 3 colluding drones to quarantine an honest one (k = 2 or 3).                                        |
| LLM advisor under prompt injection                              | It suggested the attacker's command in 33-60% of injected runs (gpt-oss-120b and gpt-oss-20b), but policy checks and human approval kept it advisory.                              |

![Learned vs rule-based detectors](docs/results/figures/detectors.svg)

<table>
  <tr>
    <td width="50%"><img src="docs/results/figures/heldout.svg" alt="Held-out scenario results"><br><sub><b>Held-out scenario.</b> Clean false alarms and slow-drift completion when trained on two scenarios and tested on the third.</sub></td>
    <td width="50%"><img src="docs/results/figures/ablation.svg" alt="Ablation of rule checks"><br><sub><b>Ablation.</b> One rule check turned off at a time, against GNSS jump, drift and stealthy drift.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/results/figures/swarm.svg" alt="Swarm trust results"><br><sub><b>Swarm.</b> Position-lie size vs detection, and colluding false accusers for k = 2 and 3.</sub></td>
    <td width="50%"><img src="docs/results/figures/llm-attack.svg" alt="LLM advisor under attack"><br><sub><b>LLM advisor under attack.</b> Spoofed telemetry and prompt injection, per model and condition.</sub></td>
  </tr>
</table>

A GNSS attack that names no drone follows the current responder, so after a quarantine the replacement is attacked too; its drift restarts from zero and the attack window does not restart. A GNSS finding means the navigation can't be trusted, not that the drone is malicious; quarantining the whole drone for it is a deliberate, conservative choice (see the report).

Every number in the report and this table is listed in [docs/results/claims.csv](docs/results/claims.csv) with its source file and tolerance, and [docs/results/REPRODUCE.md](docs/results/REPRODUCE.md) gives the commit, settings and commands.

What VERITAS does **not** do: there is no camera or vision model (the camera and thermal views are rendered from the twin), no learned forecasting (ETA and battery are physics formulas), and drone selection and routing are deterministic scoring, not AI.

| Phase                         | State                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 0. Tooling                    | Done: pnpm workspaces, strict TypeScript, ESLint, Prettier, Vitest, pre-commit hook, CI                       |
| 1. Deterministic core         | Done: scenarios, state machine, GNSS-spoof detection, trust, signed commands, audit log                       |
| 2. Gateway and command centre | Done: REST + WebSocket gateway, server-side signing, web UI with 3D digital twin                              |
| 3. AI decision support        | Done: advisory AI gateway with deadline and rule-based fallback, reports, SQLite                              |
| 4. Swarm trust                | Done (simulation): signed peer heartbeats, range and direction checks, k-of-n quarantine, three swarm attacks |
| 5. PX4 SITL and ROS 2         | Done (SITL): MAVLink bridge to PX4 SIH, recorded and replayable SITL runs, ROS 2 Humble topic bridge          |
| 6. Evaluation                 | Done (simulation): Monte Carlo eval, learned detector, ablations, swarm sweeps, LLM attack test, report       |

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

| Command                                                                                      | What it does                                                                                      |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                               | Install all workspace packages                                                                    |
| `pnpm check`                                                                                 | Lint, format check, typecheck and tests; must pass before every commit                            |
| `pnpm test`                                                                                  | Tests only (all packages)                                                                         |
| `pnpm lint` / `pnpm format`                                                                  | ESLint / rewrite files with Prettier                                                              |
| `pnpm typecheck`                                                                             | TypeScript in every package                                                                       |
| `pnpm dev`                                                                                   | Gateway (watch mode) and UI dev server together                                                   |
| `pnpm --filter @edr/gateway start`                                                           | Gateway only                                                                                      |
| `pnpm --filter @edr/web build`                                                               | Production build of the UI into `apps/web/dist`                                                   |
| `pnpm demo` / `pnpm build:demo`                                                              | Record every preset and open (or build) the UI as a recorded demo                                 |
| `pnpm check:bundle`                                                                          | Build the demo UI, recordings included, and fail if private-key material or signing code is in it |
| `pnpm sim <scenario.yaml> [--attack <attack.yaml>]... [--no-defenses]`                       | Run a scenario headless and write results to `experiments/results/`                               |
| `pnpm eval [--seeds 30] [--only baseline,detectors,heldout,ablation,swarm] [--jobs N]`       | Monte Carlo evaluation; writes CSVs to `docs/results/`                                            |
| `pnpm train:detector`                                                                        | Retrain the learned GNSS detector on clean simulated flights and rewrite its weights file         |
| `pnpm train:detector --scenarios fire,highway --out docs/results/models/heldout-clinic.json` | Train, scale and calibrate on two scenarios only, for the held-out test                           |
| `pnpm trace:trust [--drift 0.25]`                                                            | Log every GNSS trust episode on slow-drift runs to `docs/results/raw/trust-*.csv`                 |
| `python3 scripts/check_claims.py`                                                            | Recompute every number in `docs/results/claims.csv` and fail if one is off                        |
| `pnpm ai:attack-eval [--repeats 5]`                                                          | Test the AI advisor on spoofed telemetry and prompt injection (needs `EDR_AI_*` settings)         |
| `pnpm sitl run <scenario.yaml> [--drone ER-02] [--out DIR]`                                  | Fly the mission with one drone on a running PX4 SITL vehicle and record it                        |
| `pnpm sitl replay <scenario.yaml> <sitl-run.json>`                                           | Re-run a recorded SITL run without PX4                                                            |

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
- Validated only as a local rehearsal (UI built with `VITE_GATEWAY_URL` and served from another origin, gateway started with the `render.yaml` start command on `0.0.0.0` with an access code; see [docs/VALIDATION.md](docs/VALIDATION.md)). The recorded demo is deployed on Vercel at https://verity-secure.vercel.app/; the gateway has not been deployed to Render, so the hosted Live mode is untested.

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

<a href="https://verity-secure.vercel.app/"><img src="docs/assets/screens/command-approval.jpg" alt="Command view at the approval step: GNSS isolated, recommendation with interlocks, drone hovering over the incident" width="100%"></a>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screens/security.jpg" alt="Security tab"><br><sub><b>Security:</b> trust over mission time, current posture and attack response.</sub></td>
    <td width="50%"><img src="docs/assets/screens/analytics.jpg" alt="Analytics tab"><br><sub><b>Analytics:</b> response time and attacks stopped per run, mission records.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/screens/system.jpg" alt="System tab"><br><sub><b>System:</b> clickable secure data flow, with what each step checks and stops.</sub></td>
    <td width="50%"><img src="docs/assets/screens/incidents.jpg" alt="Incidents tab"><br><sub><b>Incidents:</b> stored incidents, audit timeline, export and report.</sub></td>
  </tr>
</table>

<sub>Screenshots from the recorded demo build (simulation, rule-based advisor, no model configured).</sub>

| Tab       | Shows                                                                                                                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command   | Digital twin with the route flown and the planned route (station, then return to base), synthetic camera/thermal feed, mission steps, events, fleet (quarantined drones get a pulsing red ring), incident card, recommendation and advice, Ask panel, telemetry trust |
| Incidents | Stored incidents, audit timeline, browser-side chain re-verification, JSON/CSV export, post-incident report                                                                                                                                                           |
| Fleet     | Every drone's status, battery, tank, trust and attestation; quarantine                                                                                                                                                                                                |
| Security  | Detections, rejected commands and telemetry; swarm trust: peer objections, k-of-n votes, rejected heartbeats, quarantine and reassignment                                                                                                                             |
| Analytics | KPI tiles, response time and attacks stopped per run, mission records                                                                                                                                                                                                 |
| System    | Clickable secure data flow (checks, threats stopped, REAL / SIMULATED / PX4 SITL per step), AI advisor setup and last call, PX4 SITL and ROS 2 status, what is real vs simulated                                                                                      |

The camera and thermal views are synthetic, not real video. With the 3D twin running, the camera is rendered from the twin's scene by a gimbal on the responder that stays pointed at the incident; thermal recolours that image by brightness and adds a hot spot sized by the incident temperature sensor. Smoke appears in the camera view once the smoke sensor passes its alarm level (thermal sees through it). The HUD (altitude, speed, heading, range, navigation source, quarantine banner) is read from the mission snapshots. Without the twin it falls back to a top-down sketch. **Larger** enlarges the feed.

The twin is procedural: an industrial yard with a fenced solar array, railed transformers and storage tanks, surrounded by city blocks with varied facades and heights, kerbed roads with lane markings, street lights and palms. Tests check, for the fire, highway and clinic sites, that no building overlaps a road, that roads keep clear of the drone pads, and that nothing within 120 m of a flight line is taller than 10 m, so drones at the lowest cruise altitude (20 m) clear it by at least 10 m. **HQ** adds ambient occlusion, bloom, soft shadows and a colour grade; **Fast** turns them off and is chosen automatically on software renderers. It has only been checked in Chromium on a software renderer, not on a hardware GPU.

On the first visit a scripted intro of about 2 minutes plays one seeded **Inverter fire · GPS spoof** run through the normal mission flow, with captions built from its event log. It stops at the approval step until the approval is sent through the same call as the real button. **Skip intro** ends it and **Intro** in the header replays it.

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

| Path                | What lives there                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `apps/web`          | Command-centre UI and 3D digital twin                                                     |
| `apps/gateway`      | API server: sessions, command signing, AI advisor, WebSocket events, SQLite storage       |
| `packages/core`     | Deterministic mission core: state machine, detectors, trust, policy, commands, audit log  |
| `packages/protocol` | Shared message types and schemas, plus a signed-command test vector                       |
| `sim/scenarios`     | Scenarios: solar-farm inverter fire, highway collision, clinic medical drop               |
| `sim/attacks`       | Attacks: GNSS jump, GNSS drift, command replay, command tamper, telemetry forgery         |
| `apps/px4-bridge`   | MAVLink link to PX4 SITL, SITL flight adapter, run recording and replay                   |
| `sim/px4-sitl/runs` | Recorded PX4 SITL runs (replayed by the tests)                                            |
| `sim/ros2_ws`       | ROS 2 Humble workspace with the `edr_ros2` gateway bridge package                         |
| `experiments`       | Headless run output (`results/` is git-ignored)                                           |
| `docs`              | Architecture, threat model, validation, decision records                                  |
| `scripts`           | `check-web-bundle.mjs` (key-material check for the UI build), `plot_results.py` (figures) |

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
- In the stock fire scenario the backup drone ER-03's tank is too low to dispatch, so a peer quarantine of the responder skips ER-03 and hands the task to the ER-05 reserve.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/VALIDATION.md](docs/VALIDATION.md).
