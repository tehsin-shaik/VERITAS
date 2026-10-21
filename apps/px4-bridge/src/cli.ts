import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { MissionEngine, loadScenarioFile, verifyAuditChain } from "@edr/core";
import { MavlinkAutopilot } from "./mavlink.js";
import { loadRecording, replay, type SitlRecording } from "./recording.js";
import { SitlFlight } from "./sitl.js";

const USAGE = `Usage:
  pnpm sitl run <scenario.yaml> [--drone ER-02] [--out DIR]   fly the mission on PX4 SITL and record it
  pnpm sitl replay <scenario.yaml> <run.json>                  re-run a recorded SITL run`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    drone: { type: "string" },
    out: { type: "string" },
    "px4-version": { type: "string", default: "unknown" },
    help: { type: "boolean", short: "h", default: false },
  },
});
const [mode, scenarioFile, recordingFile] = positionals;
// pnpm runs workspace scripts from the package folder; resolve paths from where it was called.
const cwd = process.env.INIT_CWD ?? process.cwd();
if (values.help || !scenarioFile || (mode !== "run" && mode !== "replay")) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}
const scenario = loadScenarioFile(resolve(cwd, scenarioFile));

const summarise = (engine: MissionEngine) => {
  const r = engine.result();
  return {
    outcome: r.outcome,
    closedAtS: r.closedAtS,
    responseTimeS: r.responseTimeS,
    assigned: r.assignedDroneId,
    events: engine.events.length,
    auditValid: verifyAuditChain(engine.audit.records).ok,
    auditHead: r.auditHead,
  };
};

if (mode === "replay") {
  if (!recordingFile) throw new Error(USAGE);
  const { engine } = replay(scenario, loadRecording(resolve(cwd, recordingFile)));
  console.log(JSON.stringify(summarise(engine), null, 2));
  process.exit(0);
}

// Live: the core picks the responder as usual; the chosen drone is then flown by PX4.
const droneId = values.drone ?? "ER-02";
const home = scenario.drones.find((d) => d.id === droneId)?.home;
if (!home) throw new Error(`no drone ${droneId} in ${scenario.id}`);
const px4 = new MavlinkAutopilot({ home });
await px4.start();
const waitUntil = Date.now() + 30_000;
while (!px4.ready) {
  if (Date.now() > waitUntil) throw new Error("no PX4 heartbeat and position within 30 s");
  await new Promise((r) => setTimeout(r, 200));
}
console.log(`PX4 SITL link up: ${px4.status().mode}, flying ${droneId}`);
const flight = new SitlFlight(droneId, px4);
const engine = new MissionEngine(scenario, { flight });
const stepMs = 1000 / scenario.tickHz;
let lastState = "";
await new Promise<void>((done) => {
  const timer = setInterval(() => {
    engine.step();
    flight.afterStep(engine);
    if (engine.state !== lastState) {
      lastState = engine.state;
      const p = px4.pose()?.pos;
      const at = p ? ` at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})` : "";
      console.log(`T+${engine.t.toFixed(1)} ${engine.state} · PX4 ${px4.status().mode}${at}`);
    }
    if (!engine.machine.terminal && engine.t >= scenario.maxDurationS)
      engine.abort("mission time limit reached");
    if (engine.machine.terminal) {
      clearInterval(timer);
      done();
    }
  }, stepMs);
});
await new Promise((r) => setTimeout(r, 500));
await px4.close();

const rec: SitlRecording = {
  format: "edr-sitl-run/1",
  source: "PX4 SITL",
  px4Version: values["px4-version"],
  scenarioId: scenario.id,
  seed: scenario.seed,
  droneId,
  samples: flight.samples,
};
const outDir = resolve(
  cwd,
  values.out ?? join("experiments", "results", `${scenario.id}-px4-sitl`),
);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "sitl-run.json"), `${JSON.stringify(rec)}\n`);
writeFileSync(join(outDir, "events.json"), `${JSON.stringify(engine.events, null, 2)}\n`);
const summary = summarise(engine);
writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
const replayed = summarise(replay(scenario, rec).engine);
console.log(
  JSON.stringify(
    { live: summary, replayMatches: replayed.auditHead === summary.auditHead },
    null,
    2,
  ),
);
