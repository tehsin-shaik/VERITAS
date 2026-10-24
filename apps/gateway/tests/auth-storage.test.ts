import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "@edr/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AiAdvisor, OpenAiCompatibleProvider } from "../src/ai/index.js";
import { buildApp } from "../src/app.js";

let app: ReturnType<typeof buildApp>;
let dir: string | null = null;
afterEach(async () => {
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

async function login(operatorId: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { operatorId } });
  return { authorization: `Bearer ${res.json().token as string}` };
}

async function ticket(headers: Record<string, string>) {
  const res = await app.inject({ method: "POST", url: "/api/events/ticket", headers });
  return res.json().ticket as string;
}

describe("access control", () => {
  it("requires a session for every read except the login screen data", async () => {
    app = buildApp({ ai: new AiAdvisor(null) });
    for (const url of ["/api/health", "/api/accounts", "/api/presets"]) {
      expect((await app.inject(url)).statusCode).toBe(200);
    }
    for (const url of [
      "/api/missions/current",
      "/api/incidents",
      "/api/incidents/current/export?fmt=json",
      "/api/incidents/RUN-X/report",
      "/api/ai/status",
      "/api/system/status",
    ]) {
      expect((await app.inject(url)).statusCode).toBe(401);
    }
    expect((await app.inject({ method: "POST", url: "/api/events/ticket" })).statusCode).toBe(401);
  });

  it("accepts the event stream only with a fresh single-use ticket from an allowed origin", async () => {
    app = buildApp({ ai: new AiAdvisor(null), allowedOrigins: ["http://ui.test"] });
    const viewer = await login("obs-1");
    await expect(app.injectWS("/api/events")).rejects.toThrow();
    await expect(app.injectWS("/api/events?ticket=00")).rejects.toThrow();

    const t = await ticket(viewer);
    const messages: ServerMessage[] = [];
    const ws = await app.injectWS(
      `/api/events?ticket=${t}`,
      {},
      { onInit: (s) => s.on("message", (d: Buffer) => messages.push(JSON.parse(d.toString()))) },
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(messages[0]?.type).toBe("hello");
    ws.terminate();
    await expect(app.injectWS(`/api/events?ticket=${t}`)).rejects.toThrow();

    await expect(
      app.injectWS(`/api/events?ticket=${await ticket(viewer)}`, {
        headers: { origin: "http://evil.test" },
      }),
    ).rejects.toThrow();
    const allowed = await app.injectWS(`/api/events?ticket=${await ticket(viewer)}`, {
      headers: { origin: "http://ui.test" },
    });
    allowed.terminate();
  });

  it("requires the shared access code at login when one is set, and throttles wrong guesses", async () => {
    app = buildApp({ ai: new AiAdvisor(null), accessCode: "correct-horse-battery" });
    expect((await app.inject("/api/auth/config")).json()).toEqual({ accessCodeRequired: true });
    const attempt = (accessCode?: string) =>
      app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { operatorId: "ic-1", ...(accessCode ? { accessCode } : {}) },
      });
    expect((await attempt()).json()).toEqual({ error: "access code required" });
    expect((await attempt("wrong")).statusCode).toBe(401);
    const ok = await attempt("correct-horse-battery");
    expect(ok.statusCode).toBe(200);
    expect(ok.json().operator.id).toBe("ic-1");

    for (let i = 0; i < 18; i++) await attempt("wrong");
    expect((await attempt("correct-horse-battery")).statusCode).toBe(429);
  });

  it("needs no access code when none is set", async () => {
    app = buildApp({ ai: new AiAdvisor(null) });
    expect((await app.inject("/api/auth/config")).json()).toEqual({ accessCodeRequired: false });
    expect((await login("obs-1")).authorization).toMatch(/^Bearer [0-9a-f]{48}$/);
  });

  it("answers CORS only for allowed origins", async () => {
    app = buildApp({ ai: new AiAdvisor(null), allowedOrigins: ["https://ui.test"] });
    const preflight = (origin: string) =>
      app.inject({
        method: "OPTIONS",
        url: "/api/auth/login",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization, content-type",
        },
      });
    const ok = await preflight("https://ui.test");
    expect(ok.statusCode).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe("https://ui.test");
    expect(ok.headers["access-control-allow-headers"]).toContain("authorization");
    const evil = await preflight("https://evil.test");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();

    const read = await app.inject({ url: "/api/presets", headers: { origin: "https://ui.test" } });
    expect(read.headers["access-control-allow-origin"]).toBe("https://ui.test");
    const other = await app.inject({
      url: "/api/presets",
      headers: { origin: "https://evil.test" },
    });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("ends sessions on logout and after the token lifetime", async () => {
    app = buildApp({ ai: new AiAdvisor(null), tokenTtlMs: 100 });
    const ic = await login("ic-1");
    const read = () => app.inject({ url: "/api/missions/current", headers: ic });
    expect((await read()).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect((await read()).statusCode).toBe(401);

    const op = await login("op-1");
    expect(
      (await app.inject({ method: "POST", url: "/api/auth/logout", headers: op })).json(),
    ).toEqual({ ok: true });
    expect((await app.inject({ url: "/api/incidents", headers: op })).statusCode).toBe(401);
  });
});

describe("incident storage", { timeout: 40_000 }, () => {
  it("keeps incidents, audit chains and reports across gateway restarts", async () => {
    dir = mkdtempSync(join(tmpdir(), "edr-db-"));
    const dbPath = join(dir, "edr.sqlite");
    app = buildApp({ ai: new AiAdvisor(null), dbPath });
    const ic = await login("ic-1");
    const ws = await app.injectWS(`/api/events?ticket=${await ticket(ic)}`);
    const messages: ServerMessage[] = [];
    ws.on("message", (d: Buffer) => messages.push(JSON.parse(d.toString())));
    await app.inject({
      method: "POST",
      url: "/api/missions",
      headers: ic,
      payload: { presetId: "fire-clean", speed: 8, handsFree: true },
    });
    const end = Date.now() + 30_000;
    while (!messages.some((m) => m.type === "closed") && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 20));
    }
    ws.terminate();
    const [incident] = (await app.inject({ url: "/api/incidents", headers: ic })).json();
    const exportOf = async (h: Record<string, string>) =>
      (
        await app.inject({ url: `/api/incidents/${incident.runId}/export?fmt=json`, headers: h })
      ).json();
    const before = await exportOf(ic);
    const report = (
      await app.inject({ url: `/api/incidents/${incident.runId}/report`, headers: ic })
    ).json();
    await app.close();

    app = buildApp({ ai: new AiAdvisor(null), dbPath });
    const viewer = await login("obs-1");
    const list = (await app.inject({ url: "/api/incidents", headers: viewer })).json();
    expect(list).toEqual([incident]);
    const after = await exportOf(viewer);
    expect(after).toEqual(before);
    expect(after.at(-1).hash).toBe(incident.auditHead);
    const again = (
      await app.inject({ url: `/api/incidents/${incident.runId}/report`, headers: viewer })
    ).json();
    expect(again).toEqual(report);
  });
});

describe("system status", () => {
  it("reports the AI setup and the last call without exposing the key", async () => {
    const provider = new OpenAiCompatibleProvider(
      { baseUrl: "https://llm.test/v1", model: "test-model", apiKey: "sk-test-secret" },
      async () => new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] })),
    );
    app = buildApp({ ai: new AiAdvisor(provider) });
    const h = await login("obs-1");
    const before = await app.inject({ url: "/api/system/status", headers: h });
    expect(before.json()).toMatchObject({
      ai: { configured: true, model: "test-model", endpoint: "llm.test", keyConfigured: true },
      px4: null,
      eventClients: 0,
    });
    expect(before.json().ai.lastCall).toBeNull();
    await app.inject({
      method: "POST",
      url: "/api/ai/chat",
      headers: h,
      payload: { question: "status?" },
    });
    const after = await app.inject({ url: "/api/system/status", headers: h });
    expect(after.json().ai.lastCall).toMatchObject({ source: "RULES", reason: "INVALID_OUTPUT" });
    expect(after.body).not.toContain("sk-test-secret");
  });
});
