import { useEffect, useReducer } from "react";
import type { IncidentSummary, MissionEvent, MissionSnapshot, ServerMessage } from "@edr/protocol";
import { api } from "../lib/api.js";

/** Everything the UI shows comes from the gateway's event stream; the browser keeps no other truth. */
export interface MissionStore {
  connected: boolean;
  snapshot: MissionSnapshot | null;
  events: MissionEvent[];
  incidents: IncidentSummary[];
  /** True positions per drone since the run started, for flight trails. */
  trails: Record<string, [number, number, number][]>;
  /** Sensor readings over time (t, value), sampled from frames, for trend lines. */
  sensorHistory: Record<string, [number, number][]>;
}

type Action =
  | ServerMessage
  | { type: "connected"; value: boolean }
  | { type: "incidents"; list: IncidentSummary[] };

export const initialStore: MissionStore = {
  connected: false,
  snapshot: null,
  events: [],
  incidents: [],
  trails: {},
  sensorHistory: {},
};

function appendTrails(
  trails: MissionStore["trails"],
  snap: MissionSnapshot,
): MissionStore["trails"] {
  const next = { ...trails };
  for (const d of snap.drones) {
    if (!d.airborne) continue;
    const t = next[d.id] ?? [];
    const last = t.at(-1);
    if (!last || Math.hypot(last[0] - d.pos.x, last[1] - d.pos.y) > 3) {
      next[d.id] = [...t, [d.pos.x, d.pos.y, d.pos.z]];
    }
  }
  return next;
}

function appendSensors(
  hist: MissionStore["sensorHistory"],
  snap: MissionSnapshot,
): MissionStore["sensorHistory"] {
  const next = { ...hist };
  for (const x of snap.sensors) {
    const h = next[x.id] ?? [];
    const last = h.at(-1);
    if (!last || snap.t - last[0] >= 0.5) next[x.id] = [...h, [snap.t, x.value]];
  }
  return next;
}

export function reduce(s: MissionStore, a: Action): MissionStore {
  switch (a.type) {
    case "connected":
      return { ...s, connected: a.value };
    case "incidents":
      return { ...s, incidents: a.list };
    case "hello": {
      const sameRun = a.snapshot && s.snapshot?.runId === a.snapshot.runId;
      return {
        ...s,
        snapshot: a.snapshot,
        events: a.events,
        trails: sameRun ? s.trails : {},
        sensorHistory: sameRun ? s.sensorHistory : {},
      };
    }
    case "event":
      if (s.events.at(-1)?.seq !== undefined && a.event.seq <= s.events.at(-1)!.seq) return s;
      return { ...s, events: [...s.events, a.event] };
    case "frame":
      return {
        ...s,
        snapshot: a.snapshot,
        trails: appendTrails(s.trails, a.snapshot),
        sensorHistory: appendSensors(s.sensorHistory, a.snapshot),
      };
    case "closed":
      return {
        ...s,
        incidents: [a.incident, ...s.incidents.filter((i) => i.runId !== a.incident.runId)],
      };
  }
}

export function useMissionStore(): MissionStore {
  const [store, dispatch] = useReducer(reduce, initialStore);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/events`);
      ws.onopen = () => dispatch({ type: "connected", value: true });
      ws.onmessage = (m) => dispatch(JSON.parse(m.data as string) as ServerMessage);
      ws.onclose = () => {
        dispatch({ type: "connected", value: false });
        if (!stopped) retry = setTimeout(connect, 1000);
      };
    };
    connect();
    api.incidents().then(
      (list) => dispatch({ type: "incidents", list }),
      () => undefined,
    );
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);
  return store;
}
