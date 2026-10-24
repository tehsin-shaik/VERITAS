import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadScenarioFile, verifyAuditChain } from "@edr/core";
import { loadRecording, replay } from "../src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const run = `${root}sim/px4-sitl/runs/solar-farm-inverter-fire/`;

describe("recorded PX4 SITL run", () => {
  it("replays to exactly the mission the live run produced", () => {
    // The fire scenario as it was when the run was recorded; later edits to it change the audit head.
    const scenario = loadScenarioFile(`${run}scenario.yaml`);
    const rec = loadRecording(`${run}sitl-run.json`);
    const live = JSON.parse(readFileSync(`${run}summary.json`, "utf8")) as {
      outcome: string;
      auditHead: string;
    };
    expect(rec.source).toBe("PX4 SITL");
    const { engine, result } = replay(scenario, rec);
    expect(result.outcome).toBe(live.outcome);
    expect(result.auditHead).toBe(live.auditHead);
    expect(verifyAuditChain(engine.audit.records).ok).toBe(true);
    // The drone really flew: the recorded poses reach the standoff point at altitude.
    const top = Math.max(...rec.samples.map((s) => s.pose?.pos.z ?? 0));
    expect(top).toBeGreaterThan(20);
  });

  it("refuses a recording made for another scenario", () => {
    const scenario = loadScenarioFile(`${root}sim/scenarios/highway-collision.yaml`);
    expect(() => replay(scenario, loadRecording(`${run}sitl-run.json`))).toThrow(
      /recording is for/,
    );
  });
});
