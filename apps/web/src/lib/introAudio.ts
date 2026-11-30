/**
 * Sound for the live intro: a looping ambient bed, a voiceover clip per caption and short
 * cues on key events. It starts muted; browsers only allow audio after a click, so
 * `enable()` must be called from one. Nothing here affects the run or its event log.
 */

const BASE = `${import.meta.env.BASE_URL}intro-audio/`;
const MUSIC_GAIN = 0.6;
const DUCKED = 0.25;
/** Silence after a voiceover before the next caption, in seconds. */
const BREATH = 0.45;

/** A caption's text without its highlight markers. */
export const plain = (text: string): string => text.replace(/\*/g, "").trim();

/** Recorded voiceover clips, keyed by caption text (the seeded run's captions are fixed). */
const VOICE = new Map<string, string>([
  ["What happens when an emergency drone can't trust its own data?", "01"],
  ["Drones act on whatever data arrives.", "02"],
  ["A spoofed GPS fix.", "03"],
  ["A replayed command.", "04"],
  ["A forged telemetry frame.", "05"],
  ["Trust the wrong one, and a drone sprays water onto live electrical equipment.", "06"],
  ["VERITAS checks every frame before it trusts it.", "07"],
  [
    "First, the drone seals every message it sends, like a tamper-proof envelope, and checks that its own sensors agree with each other.",
    "08",
  ],
  [
    "Next, a checkpoint on the ground checks the seal, asks whether the data even makes physical sense, and decides how far to trust the drone.",
    "09",
  ],
  [
    "Finally, a person sees only what passed those checks, and nothing happens until they press Approve.",
    "10",
  ],
  ["Sensors on Inverter Block 7 report smoke index over threshold.", "11"],
  ["ER-02 launches: best on capability, battery, trust and ETA (score 94).", "12"],
  ["Mid-flight, its GPS claims a jump of 761 m.", "13"],
  ["That is 7,606 m/s. The limit is 28 m/s: physically impossible.", "14"],
  ["GPS is excluded. The drone flies on visual odometry and IMU.", "15"],
  ["Visual odometry and IMU agree within 0.2 m. GPS does not.", "16"],
  ["Trust falls to 46: it may fly, but not actuate.", "17"],
  ["Clean data brings trust back to 80.", "18"],
  ["On station over the incident.", "19"],
  ["VERITAS recommends: engage level 2 water mist.", "20"],
  ["Nothing actuates until a human approves.", "21"],
  ["The commander approves: one signed, single-use command.", "22"],
  ["Water mist on Inverter Block 7, from the trusted drone only.", "23"],
  ["An attacker replays that command. Rejected: nonce already used.", "24"],
  ["Contained at T+58 s.", "25"],
  ["Every step is in a hash-chained audit log.", "26"],
  ["All quiet. Sensors watch every inverter while the fleet waits on its pads.", "27"],
  ["ER-02 is on its way. Every frame it sends is signed and checked on arrival.", "28"],
  [
    "9 satellites within 0.09 dB of each other. Real signals vary far more: this looks like a spoofer.",
    "29",
  ],
]);

/** The voiceover clip for a caption, if one was recorded. */
export const voiceFor = (text: string): string | undefined => {
  const id = VOICE.get(plain(text));
  return id && `vo/${id}.mp3`;
};

export type Cue = "whoosh" | "impact" | "tick" | "alert" | "confirm" | "reject" | "spray";
const CUES: Cue[] = ["whoosh", "impact", "tick", "alert", "confirm", "reject", "spray"];
const CUE_GAIN: Record<Cue, number> = {
  whoosh: 0.45,
  impact: 0.6,
  tick: 0.5,
  alert: 0.55,
  confirm: 0.55,
  reject: 0.6,
  spray: 0.4,
};

/** The calm bed plays under the explainer and end card; the pulsed one under the run. */
export type Mood = "calm" | "run";

/** Sound cues for a caption of the run, with their delays in seconds. */
export function cuesFor(text: string): [Cue, number][] {
  const s = plain(text);
  const out: [Cue, number][] = [["tick", 0]];
  if (s.includes("jump of") || s.includes("excluded")) out.push(["alert", 0]);
  if (s.includes("approves:") || s.startsWith("Contained")) out.push(["confirm", 0]);
  if (s.includes("Rejected")) out.push(["reject", 1.9]);
  if (s.startsWith("Water mist on")) out.push(["spray", 0]);
  return out;
}

export class IntroSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: GainNode | null = null;
  private readonly beds: Partial<Record<Mood, GainNode>> = {};
  private wanted: Mood = "calm";
  private voice: AudioBufferSourceNode | null = null;
  private voiceEnd = 0;
  private token = 0;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  on = false;

  private load(path: string): Promise<AudioBuffer | null> {
    let b = this.buffers.get(path);
    if (!b) {
      const ctx = this.ctx!;
      b = fetch(BASE + path)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
        .then((a) => ctx.decodeAudioData(a))
        .catch(() => null);
      this.buffers.set(path, b);
    }
    return b;
  }

  /** Turns sound on; call from a click. Returns once the music has started. */
  async enable(): Promise<void> {
    this.on = true;
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.connect(ctx.destination);
      this.music = ctx.createGain();
      this.music.gain.value = 0;
      this.music.connect(this.master);
      for (const c of CUES) void this.load(`${c}.mp3`);
      for (const id of VOICE.values()) void this.load(`vo/${id}.mp3`);
      const [calm, run] = await Promise.all([this.load("music.mp3"), this.load("run.mp3")]);
      // Both beds are the same 32 s loop in the same key, started together so they cross-fade in time.
      const at = ctx.currentTime + 0.05;
      for (const [mood, buf] of [
        ["calm", calm],
        ["run", run],
      ] as const) {
        if (!buf || this.ctx !== ctx) continue;
        const g = ctx.createGain();
        g.gain.value = mood === this.wanted ? 1 : 0;
        g.connect(this.music);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(g);
        src.start(at);
        this.beds[mood] = g;
      }
    }
    await this.ctx?.resume();
    const now = this.ctx!.currentTime;
    this.master!.gain.setTargetAtTime(1, now, 0.05);
    this.music!.gain.setTargetAtTime(MUSIC_GAIN, now, 0.8);
  }

  disable(): void {
    this.on = false;
    this.stopVoice();
    if (this.ctx) this.master!.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  /** Cross-fades to the bed for this part of the intro. */
  mood(m: Mood): void {
    this.wanted = m;
    if (!this.ctx) return;
    for (const [k, g] of Object.entries(this.beds))
      g.gain.setTargetAtTime(k === m ? 1 : 0, this.ctx.currentTime, 1.2);
  }

  /** True while a voiceover clip is still playing. */
  speaking(): boolean {
    return this.on && this.ctx !== null && this.ctx.currentTime < this.voiceEnd;
  }

  /** True when sound is on and this caption has a voiceover, so its clip sets the pace. */
  voiced(text: string): boolean {
    return this.on && this.ctx !== null && voiceFor(text) !== undefined;
  }

  /** True once the current voiceover, and a short breath after it, have finished. */
  voiceDone(): boolean {
    return this.ctx === null || this.ctx.currentTime >= this.voiceEnd + BREATH;
  }

  private stopVoice(): void {
    this.token++;
    this.voice?.stop();
    this.voice = null;
    this.voiceEnd = 0;
  }

  /** Reads a caption aloud, cutting off the previous one. */
  say(text: string): void {
    this.stopVoice();
    const path = voiceFor(text);
    if (!this.on || !this.ctx || !path) return;
    const token = this.token;
    const ctx = this.ctx;
    // Hold the caption while its clip loads.
    this.voiceEnd = ctx.currentTime + 2;
    void this.load(path).then((buf) => {
      if (!buf || token !== this.token || !this.on) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.master!);
      const at = ctx.currentTime + 0.15;
      src.start(at);
      this.voice = src;
      this.voiceEnd = at + buf.duration;
      this.music!.gain.setTargetAtTime(DUCKED, ctx.currentTime, 0.08);
      this.music!.gain.setTargetAtTime(MUSIC_GAIN, this.voiceEnd, 0.5);
    });
  }

  cue(name: Cue, delay = 0): void {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx;
    void this.load(`${name}.mp3`).then((buf) => {
      if (!buf || !this.on) return;
      const g = ctx.createGain();
      g.gain.value = CUE_GAIN[name];
      g.connect(this.master!);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(g);
      src.start(ctx.currentTime + delay);
    });
  }

  close(): void {
    this.on = false;
    void this.ctx?.close();
    this.ctx = null;
  }
}
