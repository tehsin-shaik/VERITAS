import type {
  IncidentSummary,
  MissionEvent,
  MissionSnapshot,
  OperatorView,
  PresetView,
} from "@edr/protocol";

/** The browser holds only a session token. All signing happens in the gateway. */
let token: string | null =
  typeof sessionStorage === "undefined" ? null : sessionStorage.getItem("edr.token");

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(`/api${path}`, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${res.status}`);
  return data;
}

export interface CheckView {
  name: string;
  status: "PASS" | "FAIL" | "SKIPPED";
  detail?: string;
}

export const api = {
  accounts: () => call<OperatorView[]>("GET", "/accounts"),
  presets: () => call<PresetView[]>("GET", "/presets"),
  incidents: () => call<IncidentSummary[]>("GET", "/incidents"),
  current: () =>
    call<{ snapshot: MissionSnapshot | null; events: MissionEvent[] }>("GET", "/missions/current"),
  async login(operatorId: string): Promise<OperatorView> {
    const r = await call<{ token: string; operator: OperatorView }>("POST", "/auth/login", {
      operatorId,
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
  exportUrl: (runId: string, fmt: "json" | "csv") => `/api/incidents/${runId}/export?fmt=${fmt}`,
};
