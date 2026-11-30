import type { MissionEvent } from "@edr/protocol";

/** One caption of the intro. Words wrapped in *stars* are highlighted. */
export interface IntroLine {
  text: string;
  tone: "info" | "ok" | "warn" | "crit";
  /** Minimum time on screen, in seconds. */
  hold: number;
}

/** The preset the intro plays: the seeded fire run with a GNSS spoof and a command replay. */
export const INTRO_PRESET = "fire-gnss-spoof";

/** Shown before the run starts: the hook, the threat and the title. */
export const OPENING: IntroLine[] = [
  {
    text: "What happens when an emergency drone *can't trust its own data?*",
    tone: "info",
    hold: 5,
  },
  { text: "Drones act on whatever data arrives.", tone: "info", hold: 3 },
  { text: "A *spoofed* GPS fix.", tone: "warn", hold: 2.2 },
  { text: "A *replayed* command.", tone: "warn", hold: 2.2 },
  { text: "A *forged* telemetry frame.", tone: "warn", hold: 2.2 },
  {
    text: "Trust the wrong one, and a drone sprays water onto *live electrical equipment.*",
    tone: "crit",
    hold: 4,
  },
  { text: "VERITAS checks every frame before it trusts it.", tone: "info", hold: 3.6 },
  {
    text: "First, the drone *seals* every message it sends, like a tamper-proof envelope, and checks that its own sensors agree with each other.",
    tone: "info",
    hold: 4,
  },
  {
    text: "Next, a *checkpoint* on the ground checks the seal, asks whether the data even makes physical sense, and decides how far to trust the drone.",
    tone: "info",
    hold: 4,
  },
  {
    text: "Finally, a *person* sees only what passed those checks, and nothing happens until they press Approve.",
    tone: "ok",
    hold: 4,
  },
];
/** How long a caption stays up: its minimum hold, or long enough to read (or narrate) it aloud. */
export function holdOf(l: IntroLine): number {
  const spoken = l.text
    .replace(/\*/g, "")
    .replace(/m\/s/g, "metres per second")
    .replace(/(\d) m\b/g, "$1 metres");
  return Math.max(l.hold, 0.8 + spoken.length / 13);
}

/** OPENING indices: the hook, the threat lines, the title, then one line per data-flow stage. */
export const HOOK = 0;
export const TITLE = OPENING.findIndex((l) => l.text.startsWith("VERITAS checks"));
export const LAST = OPENING.length - 1;

const num = (e: MissionEvent, k: string): number => Number(e.data?.[k] ?? NaN);
const fmt = (n: number, digits = 0): string =>
  n.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const after = (text: string, sep: string): string => {
  const i = text.lastIndexOf(sep);
  return (i < 0 ? text : text.slice(i + sep.length)).trim();
};
const sentence = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** Narration for one event of the run, with its numbers taken from the event itself. */
export function introLines(e: MissionEvent, assetName: string): IntroLine[] {
  const tone =
    e.severity === "CRIT"
      ? "crit"
      : e.severity === "WARN"
        ? "warn"
        : e.severity === "OK"
          ? "ok"
          : "info";
  const line = (text: string, hold = 3): IntroLine => ({ text, tone, hold });
  const to = String(e.data?.to ?? "");
  if (e.type === "SCENARIO_START")
    return [line("All quiet. Sensors watch every inverter while the fleet waits on its pads.", 3)];
  if (e.type === "STATE" && to === "EN_ROUTE") {
    const id = after(e.text, ":").split(" ")[0] ?? "";
    return [
      line(`*${id}* is on its way. Every frame it sends is signed and checked on arrival.`, 3),
    ];
  }
  if (e.type === "GNSS_SIGNAL_ANOMALY") {
    const m = /(\d+) satellites within ([\d.]+) dB/.exec(e.text);
    return m
      ? [
          line(
            `*${m[1]} satellites* within ${m[2]} dB of each other. Real signals vary far more: this looks like a *spoofer.*`,
            3,
          ),
        ]
      : [];
  }
  if (e.type === "STATE" && to === "DETECTED")
    return [line(`Sensors on *${assetName}* report ${sentence(after(e.text, ":"))}.`)];
  if (e.type === "STATE" && to === "ON_SCENE") return [line("On station over the incident.", 2.4)];
  if (e.type === "STATE" && to === "MITIGATING")
    return [line(`Water mist on *${assetName}*, from the trusted drone only.`, 3)];
  if (e.type === "STATE" && to === "RESOLVED")
    return [
      line(`Contained at *T+${Math.round(e.t)} s.*`, 2.6),
      line("Every step is in a *hash-chained* audit log.", 3.4),
    ];
  if (e.type === "STATE" && to === "ABORTED")
    return [line("No trusted drone could finish, so the mission *failed safe.*", 3.4)];
  if (e.type === "DISPATCH") {
    const score = /score (\d+)/.exec(e.text)?.[1];
    const id = String(e.data?.droneId ?? "");
    return [
      line(
        `*${id}* launches: best on capability, battery, trust and ETA${score ? ` (score ${score})` : ""}.`,
        3.4,
      ),
    ];
  }
  if (e.type === "GNSS_POSITION_JUMP") {
    const step = num(e, "stepM");
    const mps = num(e, "impliedMps");
    const limit = num(e, "limitMps");
    return [
      line(`Mid-flight, its GPS claims a jump of *${fmt(step)} m.*`, 3),
      line(
        `That is *${fmt(mps)} m/s.* The limit is ${fmt(limit)} m/s: physically impossible.`,
        3.4,
      ),
    ];
  }
  if (e.type === "GNSS_ISOLATED")
    return [line("GPS is *excluded.* The drone flies on visual odometry and IMU.", 3.4)];
  if (e.type === "GNSS_SENSOR_DIVERGENCE") {
    const ref = num(e, "refGapM");
    return Number.isFinite(ref)
      ? [line(`Visual odometry and IMU *agree within ${fmt(ref, 1)} m.* GPS does not.`, 3)]
      : [];
  }
  if (e.type === "TRUST_BAND") {
    const trust = num(e, "trust");
    const band = String(e.data?.band ?? "");
    if (band === "NO_ACTUATION")
      return [line(`Trust falls to *${fmt(trust)}*: it may fly, but not actuate.`, 3)];
    if (band === "QUARANTINE") return [line(`Trust falls to *${fmt(trust)}*: quarantined.`, 3)];
    if (band === "NOMINAL") return [line(`Clean data brings trust back to *${fmt(trust)}.*`, 2.8)];
    return [];
  }
  if (e.type === "RECOMMENDATION")
    return [
      line(`VERITAS recommends: *${sentence(e.text)}.*`, 3),
      { text: "Nothing actuates until a *human* approves.", tone: "info", hold: 3 },
    ];
  if (e.type === "ACTUATION_AUTHORIZED")
    return [line("The commander approves: *one signed, single-use* command.", 3.4)];
  if (e.type === "COMMAND_REJECTED") {
    const why = after(e.text, ": ").replace(/\s*\(replay\)$/, "");
    return [line(`An attacker *replays* that command. Rejected: ${why}.`, 3.8)];
  }
  if (e.type === "TELEMETRY_REJECTED")
    return [line(`*Forged telemetry* rejected: bad signature.`, 3)];
  return [];
}

/** Splits a caption into words, flagging the highlighted ones. */
export function words(text: string): { w: string; hi: boolean }[] {
  const out: { w: string; hi: boolean }[] = [];
  let hi = false;
  for (const raw of text.split(" ")) {
    let w = raw;
    const open = w.startsWith("*");
    if (open) w = w.slice(1);
    const close = w.endsWith("*") || /\*[.,:?!]$/.test(w);
    w = w.replace("*", "");
    out.push({ w, hi: hi || open });
    if (open) hi = true;
    if (close) hi = false;
  }
  return out;
}
