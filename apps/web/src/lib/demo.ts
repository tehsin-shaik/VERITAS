import type {
  IncidentReport,
  IncidentSummary,
  MissionSnapshot,
  OperatorView,
  PresetView,
  ServerMessage,
} from "@edr/protocol";

/** The static build (`vite build --mode demo`) plays back recorded runs instead of a gateway. */
export const DEMO_BUILD = import.meta.env.MODE === "demo";
/** On a demo build, `#live` switches to the live gateway. */
export const DEMO = DEMO_BUILD && (typeof location === "undefined" || location.hash !== "#live");

/** A preset recorded by `pnpm --filter @edr/gateway demo:record`. */
export interface Recording {
  presetId: string;
  /** Index of the first message after the commander's approval; playback holds here. */
  approvalStep: number | null;
  /** Messages exactly as the gateway sent them, keyed by mission time in seconds. */
  steps: [number, ServerMessage][];
  incident: IncidentSummary;
  report: IncidentReport;
  auditJson: string;
  auditCsv: string;
}

export const DEMO_OPERATOR: OperatorView = {
  id: "ic-1",
  name: "Incident Commander",
  role: "INCIDENT_COMMANDER",
};

const fetchJson = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${import.meta.env.BASE_URL}demo/${path}`);
  if (!res.ok) throw new Error(`demo recording not found (${res.status})`);
  return (await res.json()) as T;
};

/** Replays a recording on the mission clock, holding at the approval until the viewer approves. */
export class DemoPlayer {
  listener: ((msg: ServerMessage) => void) | null = null;
  private rec: Recording | null = null;
  private next = 0;
  private clock = 0;
  private speed = 1;
  private handsFree = false;
  private approved = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly played = new Map<string, Recording>();

  constructor(
    private readonly load: (presetId: string) => Promise<Recording> = (id) =>
      fetchJson<Recording>(`${id}.json`),
  ) {}

  presets = (): Promise<PresetView[]> => fetchJson<PresetView[]>("index.json");
  /** Summaries of every recorded run, so Analytics has data before anything is played. */
  recorded = (): Promise<IncidentSummary[]> => fetchJson<IncidentSummary[]>("incidents.json");

  /** The recording's opening snapshot: the site and parked fleet before the run starts. */
  async preview(presetId: string): Promise<MissionSnapshot | null> {
    const hello = (await this.load(presetId)).steps[0]?.[1];
    return hello?.type === "hello" ? (hello.snapshot ?? null) : null;
  }

  async start(presetId: string, speed: number, handsFree: boolean): Promise<MissionSnapshot> {
    this.stop();
    const rec = await this.load(presetId);
    Object.assign(this, { rec, next: 0, clock: 0, speed, handsFree, approved: false });
    this.play();
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      this.advance((now - last) / 1000);
      last = now;
    }, 50);
    const hello = rec.steps[0]?.[1];
    return (hello?.type === "hello" ? hello.snapshot : null) as MissionSnapshot;
  }

  /** Move the mission clock forward by this much wall time. */
  advance(wallS: number): void {
    if (!this.rec) return;
    this.clock += wallS * this.speed;
    this.play();
  }

  /** Change the playback speed mid-run; the recording itself is unchanged. */
  setSpeed(speed: number): void {
    this.speed = speed;
  }

  get waiting(): boolean {
    return !this.approved && !this.handsFree && this.next === this.rec?.approvalStep;
  }

  approve(): { approved: boolean; verdict: null } {
    if (!this.waiting) return { approved: false, verdict: null };
    this.approved = true;
    this.play();
    return { approved: true, verdict: null };
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  incidents(): IncidentSummary[] {
    return [...this.played.values()].map((r) => r.incident).reverse();
  }

  recording(runId: string): Recording {
    const r = this.played.get(runId);
    if (!r) throw new Error("unknown incident");
    return r;
  }

  private play(): void {
    const rec = this.rec;
    if (!rec) return;
    while (this.next < rec.steps.length) {
      const [t, msg] = rec.steps[this.next]!;
      if (this.waiting) {
        this.clock = t;
        return;
      }
      if (t > this.clock) return;
      this.next++;
      if (msg.type === "closed") {
        this.played.delete(msg.incident.runId);
        this.played.set(msg.incident.runId, rec);
      }
      // Snapshots carry the recording's own speed and mode; show the ones chosen for playback.
      const { speed, handsFree } = this;
      if (msg.type === "frame" || (msg.type === "hello" && msg.snapshot)) {
        this.listener?.({
          ...msg,
          snapshot: { ...msg.snapshot!, speed, handsFree },
        } as ServerMessage);
      } else this.listener?.(msg);
    }
    this.stop();
  }
}

export const demo = new DemoPlayer();
