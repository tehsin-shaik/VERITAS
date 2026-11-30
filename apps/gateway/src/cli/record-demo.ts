// Records every preset as a replayable demo for the static (Vercel) build of the web app.
// Rule-based advice only, and the incident commander approves as soon as approval is asked
// for; the player pauses there until the viewer clicks Approve.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerMessage } from "@edr/protocol";
import { auditToCsv, auditToJson } from "@edr/core";
import { AiAdvisor, buildReport } from "../ai/index.js";
import { PRESETS } from "../presets.js";
import { incidentSummary, MissionSession } from "../session.js";
import { ACCOUNTS } from "../signing/accounts.js";

const out = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("../../../web/public/demo/", import.meta.url));
const rules = new AiAdvisor(null);
const commander = ACCOUNTS.find((a) => a.role === "INCIDENT_COMMANDER")!;
/** Frames are kept at this rate, plus the frame after any event; every other message is kept. */
const FRAME_HZ = 5;

mkdirSync(out, { recursive: true });
const index = [];
const incidents = [];
for (const [i, preset] of PRESETS.entries()) {
  const steps: [number, ServerMessage][] = [];
  let lastFrameT = -Infinity;
  let changed = false;
  const session: MissionSession = new MissionSession(
    preset,
    (msg) => {
      const t = session.engine.t;
      if (msg.type !== "frame") changed = true;
      else if (!changed && !msg.snapshot.terminal && t - lastFrameT < 1 / FRAME_HZ - 1e-9) return;
      else [lastFrameT, changed] = [t, false];
      steps.push([Math.round(t * 100) / 100, msg]);
    },
    () => undefined,
    { advisor: rules, runId: `DEMO-${String(i + 1).padStart(2, "0")}` },
  );
  steps.push([0, { type: "hello", snapshot: session.snapshot(), events: [], advice: null }]);
  session.start({ manual: true });
  let approvalStep: number | null = null;
  while (!session.engine.machine.terminal) {
    session.tick();
    // Let the rule-based advice settle at the same simulated moment on every run.
    await new Promise((r) => setImmediate(r));
    if (approvalStep === null && session.engine.state === "AWAITING_APPROVAL") {
      approvalStep = steps.length;
      session.engine.approve(commander);
      session.flush();
    }
  }
  const incident = incidentSummary(session);
  steps.push([steps.at(-1)![0], { type: "closed", incident }]);
  const records = session.engine.audit.records;
  const report = await buildReport(rules, incident, session.events);
  const { id, title, summary, attacks } = preset;
  index.push({ id, title, summary, attacks });
  incidents.push(incident);
  writeFileSync(
    resolve(out, `${id}.json`),
    JSON.stringify({
      presetId: id,
      approvalStep,
      steps,
      incident,
      report,
      auditJson: auditToJson(records),
      auditCsv: auditToCsv(records),
    }),
  );
  console.log(`${id}: ${steps.length} messages, ${incident.outcome} at ${incident.closedAtS} s`);
}
writeFileSync(resolve(out, "index.json"), JSON.stringify(index));
writeFileSync(resolve(out, "incidents.json"), JSON.stringify(incidents));
console.log(`Wrote ${index.length} recordings to ${out}`);
