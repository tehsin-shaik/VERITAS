import type {
  AiAdvice,
  AiAnswer,
  IncidentReport,
  IncidentSummary,
  MissionEvent,
  MissionSnapshot,
  OperatorView,
  PresetView,
} from "@edr/protocol";
import { DEMO, DEMO_OPERATOR, demo } from "./demo.js";

export interface SystemStatus {
  ai: {
    configured: boolean;
    model: string | null;
    endpoint: string | null;
    keyConfigured: boolean;
    timeoutMs: number;
    lastCall: {
      at: string;
      source: "LIVE" | "RULES";
      reason: string | null;
      model: string | null;
      latencyMs: number;
    } | null;
  };
  px4: {
    droneId: string;
    link: string;
    mode: string;
    armed: boolean;
    heartbeatAgeS: number | null;
  } | null;
  eventClients: number;
}

/** Empty means same origin (the dev proxy); set VITE_GATEWAY_URL when the gateway is hosted elsewhere. */
const GATEWAY = (import.meta.env.VITE_GATEWAY_URL ?? "").trim().replace(/\/+$/, "");

/** WebSocket URL for the event stream, on the gateway's host. */
export function eventsUrl(ticket: string): string {
  const base = GATEWAY ? new URL(GATEWAY) : new URL(location.href);
  const proto = base.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${base.host}/api/events?ticket=${encodeURIComponent(ticket)}`;
}

/** The browser holds only a session token. All signing happens in the gateway. */
let token: string | null =
  typeof sessionStorage === "undefined" ? null : sessionStorage.getItem("edr.token");

let relogin: Promise<OperatorView> | null = null;

function authHeaders(): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Tokens expire and are lost when the gateway restarts; sign the saved dev account in again once. */
async function send(
  method: string,
  path: string,
  body?: unknown,
  retried = false,
): Promise<Response> {
  const headers = authHeaders();
  if (body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(`${GATEWAY}/api${path}`, init);
  const saved = api.savedOperator();
  if (res.status === 401 && !retried && saved && !path.startsWith("/auth/")) {
    relogin ??= api.login(saved.id).finally(() => (relogin = null));
    await relogin;
    return send(method, path, body, true);
  }
  return res;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${res.status}`);
  return data;
}

export interface CheckView {
  name: string;
  status: "PASS" | "FAIL" | "SKIPPED";
  detail?: string;
}

const liveApi = {
  accounts: () => call<OperatorView[]>("GET", "/accounts"),
  presets: () => call<PresetView[]>("GET", "/presets"),
  preview: (presetId: string) =>
    call<MissionSnapshot>("GET", `/presets/${encodeURIComponent(presetId)}/preview`),
  incidents: () => call<IncidentSummary[]>("GET", "/incidents"),
  current: () =>
    call<{ snapshot: MissionSnapshot | null; events: MissionEvent[] }>("GET", "/missions/current"),
  authConfig: () => call<{ accessCodeRequired: boolean }>("GET", "/auth/config"),
  /** The shared access code of a hosted gateway, kept for this tab so expired sessions can sign in again. */
  setAccessCode(code: string | null): void {
    if (code) sessionStorage.setItem("edr.access", code);
    else sessionStorage.removeItem("edr.access");
  },
  hasAccessCode: () => sessionStorage.getItem("edr.access") !== null,
  async login(operatorId: string): Promise<OperatorView> {
    const accessCode = sessionStorage.getItem("edr.access");
    const r = await call<{ token: string; operator: OperatorView }>("POST", "/auth/login", {
      operatorId,
      ...(accessCode ? { accessCode } : {}),
    });
    token = r.token;
    sessionStorage.setItem("edr.token", r.token);
    sessionStorage.setItem("edr.operator", JSON.stringify(r.operator));
    return r.operator;
  },
  savedOperator(): OperatorView | null {
    const raw = sessionStorage.getItem("edr.operator");
    return raw ? (JSON.parse(raw) as OperatorView) : null;
  },
  start: (presetId: string, speed: number, handsFree: boolean) =>
    call<MissionSnapshot>("POST", "/missions", { presetId, speed, handsFree }),
  approve: () =>
    call<{ approved: boolean; verdict: MissionEvent | null }>("POST", "/missions/current/approve"),
  abort: () => call<{ ok: boolean }>("POST", "/missions/current/abort"),
  command: (type: string, params: Record<string, number | string | boolean>, droneId?: string) =>
    call<{ accepted: boolean; reason: string | null; checks: CheckView[] }>("POST", "/commands", {
      type,
      params,
      ...(droneId ? { droneId } : {}),
    }),
  quarantine: (droneId: string) => call<{ ok: boolean }>("POST", `/drones/${droneId}/quarantine`),
  auditRecords: <T>(runId: string) => call<T>("GET", `/incidents/${runId}/export?fmt=json`),
  aiStatus: () =>
    call<{ configured: boolean; model: string | null; timeoutMs: number }>("GET", "/ai/status"),
  systemStatus: () => call<SystemStatus>("GET", "/system/status"),
  analyze: () => call<AiAdvice>("POST", "/ai/analyze"),
  ask: (question: string) => call<AiAnswer>("POST", "/ai/chat", { question }),
  report: (runId: string) => call<IncidentReport>("GET", `/incidents/${runId}/report`),
  eventsTicket: () => call<{ ticket: string }>("POST", "/events/ticket"),
  async logout(): Promise<void> {
    await call<{ ok: boolean }>("POST", "/auth/logout").catch(() => undefined);
    token = null;
    sessionStorage.removeItem("edr.token");
    sessionStorage.removeItem("edr.operator");
  },
  /** Exports need the session token, so they are fetched and saved rather than linked. */
  async download(runId: string, fmt: "json" | "csv"): Promise<void> {
    const res = await send("GET", `/incidents/${runId}/export?fmt=${fmt}`);
    if (!res.ok) throw new Error(`export failed (${res.status})`);
    saveFile(await res.blob(), `${runId}-audit.${fmt}`);
  },
};

function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const liveOnly = (what: string) => () =>
  Promise.reject(new Error(`${what} needs the live gateway; this demo plays back recorded runs.`));

/** The demo build answers from recordings; anything that would act on a drone needs the gateway. */
const demoApi: Partial<typeof liveApi> = {
  accounts: async () => [DEMO_OPERATOR],
  presets: () => demo.presets(),
  preview: (presetId) => demo.preview(presetId) as Promise<MissionSnapshot>,
  incidents: async () => demo.incidents(),
  authConfig: async () => ({ accessCodeRequired: false }),
  login: async () => DEMO_OPERATOR,
  savedOperator: () => DEMO_OPERATOR,
  start: (presetId, speed, handsFree) => demo.start(presetId, speed, handsFree),
  approve: async () => demo.approve(),
  abort: liveOnly("Abort / recall"),
  command: liveOnly("Sending commands"),
  quarantine: liveOnly("Quarantine"),
  auditRecords: (async (runId: string) =>
    JSON.parse(demo.recording(runId).auditJson)) as typeof liveApi.auditRecords,
  aiStatus: async () => ({ configured: false, model: null, timeoutMs: 0 }),
  systemStatus: liveOnly("System status"),
  analyze: liveOnly("Analysis"),
  ask: liveOnly("The advisor"),
  report: async (runId) => demo.recording(runId).report,
  eventsTicket: liveOnly("The event stream"),
  logout: async () => undefined,
  async download(runId, fmt) {
    const r = demo.recording(runId);
    const body = fmt === "csv" ? r.auditCsv : r.auditJson;
    saveFile(
      new Blob([body], { type: fmt === "csv" ? "text/csv" : "application/json" }),
      `${runId}-audit.${fmt}`,
    );
  },
};

export const api: typeof liveApi = DEMO ? { ...liveApi, ...demoApi } : liveApi;
