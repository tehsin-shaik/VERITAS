import type { ServerMessage } from "@edr/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

let app: ReturnType<typeof buildApp>;
afterEach(async () => app?.close());

async function login(operatorId: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { operatorId } });
  return { authorization: `Bearer ${res.json().token as string}` };
}

const readers = new WeakMap<object, Record<string, string>>();
async function reader() {
  let h = readers.get(app);
  if (!h) {
    h = await login("obs-1");
    readers.set(app, h);
  }
  return h;
}

async function eventsUrl() {
  const res = await app.inject({
    method: "POST",
    url: "/api/events/ticket",
    headers: await reader(),
  });
  return `/api/events?ticket=${res.json().ticket as string}`;
}

async function waitFor(pred: () => Promise<boolean>, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
}

const state = async () =>
  (await app.inject({ url: "/api/missions/current", headers: await reader() })).json().snapshot
    ?.state as string;

describe("gateway", { timeout: 40_000 }, () => {
  it("rejects unknown accounts and anonymous mission control", async () => {
    app = buildApp();
    expect(
      (await app.inject({ method: "POST", url: "/api/auth/login", payload: { operatorId: "x" } }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/missions",
          payload: { presetId: "fire-clean" },
        })
      ).statusCode,
    ).toBe(401);
    const viewer = await login("obs-1");
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/missions",
          headers: viewer,
          payload: { presetId: "fire-clean" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("previews a preset's site and parked fleet without starting a mission", async () => {
    app = buildApp();
    const res = await app.inject({ url: "/api/presets/fire-gnss-spoof/preview" });
    expect(res.statusCode).toBe(200);
    const snap = res.json();
    expect(snap.state).toBe("IDLE");
    expect(snap.assignedId).toBeNull();
    expect(snap.drones.length).toBeGreaterThan(0);
    expect((await app.inject({ url: "/api/health" })).json().mission).toBeNull();
    expect((await app.inject({ url: "/api/presets/nope/preview" })).statusCode).toBe(404);
  });

  it("runs a mission end to end with human approval and exports the audit chain", async () => {
    app = buildApp();
    const ic = await login("ic-1");
    const op = await login("op-1");
    const ws = await app.injectWS(await eventsUrl());
    const messages: ServerMessage[] = [];
    ws.on("message", (d: Buffer) => messages.push(JSON.parse(d.toString())));

    const start = await app.inject({
      method: "POST",
      url: "/api/missions",
      headers: ic,
      payload: { presetId: "fire-gnss-spoof", speed: 8 },
    });
    expect(start.statusCode).toBe(200);
    await waitFor(async () => (await state()) === "AWAITING_APPROVAL");

    const denied = await app.inject({
      method: "POST",
      url: "/api/missions/current/approve",
      headers: op,
    });
    expect(denied.json()).toMatchObject({ approved: false, verdict: { type: "COMMAND_REJECTED" } });
    const ok = await app.inject({
      method: "POST",
      url: "/api/missions/current/approve",
      headers: ic,
    });
    expect(ok.json()).toMatchObject({ approved: true, verdict: { type: "COMMAND_ACCEPTED" } });

    await waitFor(async () => (await state()) === "RESOLVED");
    await waitFor(async () => messages.some((m) => m.type === "closed"));
    ws.terminate();

    const incidents = (await app.inject({ url: "/api/incidents", headers: await reader() })).json();
    expect(incidents[0]).toMatchObject({
      unitId: expect.any(String),
      attacksStopped: expect.any(Number),
      finalTrust: expect.any(Number),
    });
    expect(incidents).toHaveLength(1);
    const runId = incidents[0].runId as string;
    const records = (
      await app.inject({ url: `/api/incidents/${runId}/export?fmt=json`, headers: await reader() })
    ).json();
    const streamed = messages.filter((m) => m.type === "event").map((m) => m.event);
    expect(records.map((r: { event: unknown }) => r.event)).toEqual(streamed);
    expect(records.at(-1).hash).toBe(incidents[0].auditHead);
    const csv = (
      await app.inject({ url: `/api/incidents/${runId}/export?fmt=csv`, headers: await reader() })
    ).body;
    expect(csv.split("\n")[0]).toBe("seq,t,kind,severity,type,text,prevHash,hash");
    expect(streamed.some((e) => e.type === "GNSS_ISOLATED" || e.kind === "SECURITY")).toBe(true);
  });

  it("verifies operator commands and enforces quarantine permissions", async () => {
    app = buildApp();
    const ic = await login("ic-1");
    const op = await login("op-1");
    await app.inject({
      method: "POST",
      url: "/api/missions",
      headers: ic,
      payload: { presetId: "fire-clean", speed: 8 },
    });
    await waitFor(async () => (await state()) === "EN_ROUTE");
    const pump = await app.inject({
      method: "POST",
      url: "/api/commands",
      headers: op,
      payload: { type: "PUMP_SET", params: { level: 2 } },
    });
    expect(pump.json()).toMatchObject({ accepted: false });
    expect(pump.json().reason).toMatch(/^ROLE/);
    expect(
      (await app.inject({ method: "POST", url: "/api/drones/ER-03/quarantine", headers: op }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({ method: "POST", url: "/api/drones/ER-03/quarantine", headers: ic })
      ).json(),
    ).toEqual({ ok: true });
    const snap = (
      await app.inject({ url: "/api/missions/current", headers: await reader() })
    ).json().snapshot;
    expect(snap.drones.find((d: { id: string }) => d.id === "ER-03").status).toBe("QUARANTINED");
    const rtb = await app.inject({
      method: "POST",
      url: "/api/commands",
      headers: op,
      payload: { type: "RTB" },
    });
    expect(rtb.json().accepted).toBe(true);
    expect(await state()).toBe("ABORTED");
  });

  it("lets operators but not viewers abort and recall", async () => {
    app = buildApp();
    const ic = await login("ic-1");
    const viewer = await login("obs-1");
    await app.inject({
      method: "POST",
      url: "/api/missions",
      headers: ic,
      payload: { presetId: "fire-clean", speed: 8 },
    });
    const abort = (headers: Record<string, string>) =>
      app.inject({ method: "POST", url: "/api/missions/current/abort", headers });
    expect((await abort(viewer)).statusCode).toBe(403);
    expect((await abort(ic)).json()).toEqual({ ok: true });
    expect(await state()).toBe("ABORTED");
    expect((await abort(ic)).statusCode).toBe(409);
  });
});
