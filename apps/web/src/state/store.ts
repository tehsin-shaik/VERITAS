import { useEffect, useReducer } from "react";
import type {
  AiAdvice,
  IncidentSummary,
  MissionEvent,
  MissionSnapshot,
  ServerMessage,
} from "@edr/protocol";
import { api, eventsUrl } from "../lib/api.js";
import { DEMO, demo } from "../lib/demo.js";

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
  /** Per-drone trust and true vs GNSS position over time, for the Security charts. */
  track: Record<string, TrackPoint[]>;
  /** Latest on-scene advice for the current run (AI or rule-based, labelled by source). */
  advice: AiAdvice | null;
}

export interface TrackPoint {
  t: number;
  trust: number;
  pos: [number, number];
  gnss: [number, number] | null;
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
  track: {},
  advice: null,
};

function appendTrack(track: MissionStore["track"], snap: MissionSnapshot): MissionStore["track"] {
  const next = { ...track };
  for (const d of snap.drones) {
    if (!d.airborne) continue;
    const t = next[d.id] ?? [];
    if (t.length && snap.t - t.at(-1)!.t < 0.25) continue;
    next[d.id] = [
      ...t,
      {
        t: snap.t,
        trust: d.trust,
        pos: [d.pos.x, d.pos.y],
        gnss: d.gnss ? [d.gnss.x, d.gnss.y] : null,
      },
    ];
  }
  return next;
}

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
        track: sameRun ? s.track : {},
        advice: a.advice ?? (sameRun ? s.advice : null),
      };
    }
    case "advice":
      if (s.snapshot && a.advice.runId !== s.snapshot.runId) return s;
      return { ...s, advice: a.advice };
    case "event":
      if (s.events.at(-1)?.seq !== undefined && a.event.seq <= s.events.at(-1)!.seq) return s;
      return { ...s, events: [...s.events, a.event] };
    case "frame":
      return {
        ...s,
        snapshot: a.snapshot,
        trails: appendTrails(s.trails, a.snapshot),
        sensorHistory: appendSensors(s.sensorHistory, a.snapshot),
        track: appendTrack(s.track, a.snapshot),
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
    if (DEMO) {
      demo.listener = dispatch;
      return () => {
        demo.listener = null;
        demo.stop();
      };
    }
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const again = () => {
      if (!stopped) retry = setTimeout(() => void connect(), 1000);
    };
    /** The stream needs a single-use ticket, fetched with the session token. */
    const connect = async () => {
      let ticket: string;
      try {
        ticket = (await api.eventsTicket()).ticket;
      } catch {
        return again();
      }
      if (stopped) return;
      ws = new WebSocket(eventsUrl(ticket));
      ws.onopen = () => {
        dispatch({ type: "connected", value: true });
        api.incidents().then(
          (list) => dispatch({ type: "incidents", list }),
          () => undefined,
        );
      };
      ws.onmessage = (m) => dispatch(JSON.parse(m.data as string) as ServerMessage);
      ws.onclose = () => {
        dispatch({ type: "connected", value: false });
        again();
      };
    };
    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);
  return store;
}
