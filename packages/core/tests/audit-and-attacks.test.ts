import type { MissionEvent } from "@edr/protocol";
import { describe, expect, it } from "vitest";
import {
  AuditLog,
  auditToCsv,
  CREW,
  GENESIS_HASH,
  MissionEngine,
  verifyAuditChain,
} from "../src/index.js";
import { attacked, loadScenario, SCENARIO_IDS } from "./helpers.js";

const event = (seq: number, text: string): MissionEvent => ({
  seq,
  t: seq / 10,
  kind: "MISSION",
  severity: "INFO",
  type: "NOTE",
  text,
});

function logOf(n: number): AuditLog {
  const log = new AuditLog();
  for (let i = 0; i < n; i++) log.append(event(i, `event ${i}`));
  return log;
}

describe("audit log", () => {
  it("chains from the genesis hash and verifies", () => {
    const log = logOf(5);
    expect(log.records[0]?.prevHash).toBe(GENESIS_HASH);
    expect(verifyAuditChain(log.records)).toEqual({ ok: true, head: log.head });
  });

  it("detects an edited record", () => {
    const records = structuredClone(logOf(5).records);
    records[2]!.event.text = "nothing happened";
    expect(verifyAuditChain(records)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it("detects a removed or reordered record", () => {
    const records = logOf(5).records;
    expect(verifyAuditChain([...records.slice(0, 2), ...records.slice(3)])).toMatchObject({
      ok: false,
      brokenAt: 2,
    });
    expect(verifyAuditChain([records[1]!, records[0]!])).toMatchObject({ ok: false, brokenAt: 0 });
  });

  it("detects a rewritten tail even when hashes are recomputed from the edit onwards", () => {
    const original = logOf(5);
    const forged = new AuditLog();
    original.records.forEach((r, i) => forged.append(i === 3 ? event(3, "edited") : r.event));
    expect(verifyAuditChain(forged.records).ok).toBe(true);
    expect(forged.head).not.toBe(original.head);
  });

  it("escapes CSV fields", () => {
    const log = new AuditLog();
    log.append(event(0, 'smoke, "heavy"'));
    expect(auditToCsv(log.records).split("\n")[1]).toContain('"smoke, ""heavy"""');
  });
});

describe("mission audit trail", () => {
  it.each(SCENARIO_IDS)("%s: the run's audit chain verifies and covers every event", (id) => {
    const engine = new MissionEngine(loadScenario(id));
    const r = engine.run();
    expect(verifyAuditChain(engine.audit.records).ok).toBe(true);
    expect(engine.audit.records.map((x) => x.event)).toEqual(r.events);
    expect(r.events.some((e) => e.type === "COMMAND_ACCEPTED")).toBe(true);
  });

  it("same seed gives the same audit head; another seed does not", () => {
    const s = attacked("solar-farm-inverter-fire", "gnss-jump");
    const a = new MissionEngine(s).run();
    expect(new MissionEngine(s).run().auditHead).toBe(a.auditHead);
    expect(new MissionEngine({ ...s, seed: s.seed + 1 }).run().auditHead).not.toBe(a.auditHead);
  });
});

describe("link attacks in a mission", () => {
  it.each([
    ["command-replay", "NONCE"],
    ["command-tamper", "SIGNATURE"],
  ])("%s is rejected at the %s check and the mission resolves", (atk, check) => {
    const r = new MissionEngine(attacked("solar-farm-inverter-fire", atk)).run();
    const rejected = r.events.find((e) => e.type === "COMMAND_REJECTED");
    expect(rejected?.text).toContain(`${check}:`);
    expect(r.events.some((e) => e.type === "ATTACK_SUCCEEDED")).toBe(false);
    expect(r.security.commandsRejected).toBe(1);
    expect(r.outcome).toBe("RESOLVED");
  });

  it("forged telemetry is rejected and never reaches the ground picture", () => {
    const engine = new MissionEngine(attacked("clinic-medical-drop", "telemetry-forgery"));
    let lowestSeen = 100;
    while (!engine.machine.terminal && engine.t < 240) {
      engine.step();
      lowestSeen = Math.min(lowestSeen, engine.assigned?.lastFrame?.batteryPct ?? 100);
    }
    const r = engine.result();
    expect(r.security.telemetryRejected).toBe(10);
    expect(r.security.firstDetectionS).toBe(r.security.attackStartS);
    expect(lowestSeen).toBeGreaterThan(50);
    expect(r.outcome).toBe("RESOLVED");
  });

  it("rejects mitigation approved by a viewer, and by someone not enrolled", () => {
    const engine = new MissionEngine(loadScenario("solar-farm-inverter-fire"), {
      autoApprove: false,
    });
    while (engine.state !== "AWAITING_APPROVAL") engine.step();
    expect(engine.approve(CREW.find((c) => c.role === "VIEWER")!)).toBe(false);
    expect(engine.approve({ id: "intruder", role: "INCIDENT_COMMANDER" })).toBe(false);
    const reasons = engine.events.filter((e) => e.type === "COMMAND_REJECTED").map((e) => e.text);
    expect(reasons[0]).toMatch(/ROLE: VIEWER may not issue PUMP_SET/);
    expect(reasons[1]).toMatch(/KEY: unknown key key-intruder/);
    expect(engine.approve(CREW[0]!)).toBe(true);
  });
});
