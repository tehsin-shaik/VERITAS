import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { loadAttackFile, withAttacks } from "../attacks/loader.js";
import { auditToCsv, auditToJson, verifyAuditChain } from "../audit/audit.js";
import { MissionEngine } from "../mission/engine.js";
import { ScenarioError, loadScenarioFile, parseScenario } from "../mission/scenario-loader.js";
import type { Scenario } from "@edr/protocol";

const USAGE = `Usage: pnpm sim <scenario.yaml> [--attack <file.yaml>]... [--seed N] [--no-defenses] [--out DIR] [--quiet]`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    attack: { type: "string", multiple: true, default: [] },
    seed: { type: "string" },
    "no-defenses": { type: "boolean", default: false },
    out: { type: "string" },
    quiet: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const scenarioFile = positionals[0];
if (values.help || !scenarioFile) {
  console.log(USAGE);
  process.exit(scenarioFile ? 0 : 1);
}

let scenario: Scenario;
try {
  scenario = loadScenarioFile(scenarioFile);
  for (const file of values.attack) scenario = withAttacks(scenario, loadAttackFile(file));
} catch (err) {
  if (!(err instanceof ScenarioError)) throw err;
  console.error(err.message);
  process.exit(1);
}
if (values.seed !== undefined) scenario = parseScenario({ ...scenario, seed: Number(values.seed) });

const engine = new MissionEngine(scenario, { defenses: !values["no-defenses"] });
const result = engine.run();
const chain = verifyAuditChain(engine.audit.records);

const attackTag = values.attack.map((f) => basename(f).replace(/\.ya?ml$|\.json$/, "")).join("+");
const runName = [
  scenario.id,
  `seed${scenario.seed}`,
  attackTag,
  values["no-defenses"] ? "nodef" : "",
]
  .filter(Boolean)
  .join("-");
const outDir = values.out ?? join("experiments", "results", runName);
mkdirSync(outDir, { recursive: true });
const { events, ...summary } = result;
writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(outDir, "events.json"), `${JSON.stringify(events, null, 2)}\n`);
writeFileSync(join(outDir, "audit.json"), auditToJson(engine.audit.records));
writeFileSync(join(outDir, "audit.csv"), auditToCsv(engine.audit.records));

if (!values.quiet) {
  for (const e of events) {
    if (e.kind === "SECURITY" || e.type === "STATE" || e.kind === "OPERATOR") {
      console.log(`${e.t.toFixed(1).padStart(6)} s  ${e.severity.padEnd(4)}  ${e.text}`);
    }
  }
  console.log("");
}
console.log(`outcome         ${result.outcome}`);
console.log(`responder       ${result.assignedDroneId ?? "-"}`);
console.log(`response time   ${result.responseTimeS ?? "-"} s`);
const s = result.security;
if (s.attackStartS !== null) {
  const latency =
    s.firstDetectionS === null
      ? "not detected"
      : `${(s.firstDetectionS - s.attackStartS).toFixed(1)} s`;
  console.log(`detection       ${latency}`);
  console.log(`min trust       ${s.minTrust}`);
  console.log(`max nav error   ${s.maxNavErrorM} m`);
  console.log(
    `rejected        ${s.commandsRejected} commands, ${s.telemetryRejected} telemetry frames`,
  );
}
console.log(
  `audit chain     ${chain.ok ? `ok, head ${chain.head.slice(0, 16)}…` : `BROKEN at ${chain.brokenAt}`}`,
);
console.log(`output          ${outDir}`);
process.exit(chain.ok ? 0 : 2);
