import { useEffect, useRef, useState } from "react";
import type { MissionEvent } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import type { CameraMode } from "../twin/Twin.js";
import {
  HOOK,
  LAST,
  OPENING,
  TITLE,
  holdOf,
  introLines,
  words,
  type IntroLine,
} from "../lib/intro.js";
import { IntroSound, cuesFor } from "../lib/introAudio.js";
import { SoundIcon } from "./icons.js";
import { Logo } from "./ui.js";

export type IntroPhase = "hook" | "threat" | "title" | "flow" | "run" | "end";

const THREATS = [
  ["GNSS spoofing", "A forged satellite fix drags the drone's position"],
  ["Command replay", "A captured, signed order is sent a second time"],
  ["Forged telemetry", "Fake frames claim to come from the drone"],
] as const;

function Caption(props: { line: IntroLine; id: number; big?: boolean }) {
  // Remounted per caption (keyed by id) so the word reveal replays.
  return (
    <p className={`intro-cap ${props.line.tone} ${props.big ? "big" : ""}`}>
      {words(props.line.text).map((x, i) => (
        <span key={i} className={x.hi ? "hi" : ""} style={{ animationDelay: `${i * 70}ms` }}>
          {x.w}{" "}
        </span>
      ))}
    </p>
  );
}

/** A small bean character, drawn at the origin; `flip` turns it to face left. */
function Bean(props: { x: number; y: number; flip?: boolean }) {
  return (
    <g transform={`translate(${props.x} ${props.y}) scale(${props.flip ? -1 : 1} 1)`}>
      <path d="M-6 26 L-8 38 L-3 38 M6 26 L8 38 L13 38" className="ink-line" />
      <path
        d="M1 -28 C15 -28 20 -12 18 6 C16 22 9 29 -1 29 C-13 29 -19 19 -18 1 C-17 -17 -11 -28 1 -28 Z"
        className="ink"
      />
      <g className="eyes">
        <ellipse cx="2" cy="-12" rx="4" ry="5" className="eye" />
        <ellipse cx="11" cy="-13" rx="3.6" ry="4.6" className="eye" />
        <circle cx="4" cy="-11" r="1.8" className="ink" />
        <circle cx="12.5" cy="-12" r="1.6" className="ink" />
      </g>
    </g>
  );
}

/** Desk with two legs. */
const Desk = (p: { x: number; w: number }) => (
  <g>
    <rect x={p.x} y="86" width={p.w} height="6" rx="1.5" className="wood" />
    <path d={`M${p.x + 8} 92 V110 M${p.x + p.w - 8} 92 V110`} className="ink-line" />
  </g>
);

/** An envelope sealed with a teal wax dot. */
const Envelope = (p: { x: number; y: number; seal?: string }) => (
  <g transform={`translate(${p.x} ${p.y})`}>
    <rect width="34" height="20" rx="2" className="paper" />
    <path d="M0 1 L17 12 L34 1" className="ink-line" />
    <circle cx="17" cy="15" r="4" className={`seal ${p.seal ?? ""}`} />
  </g>
);

/** Illustrations for the three data-flow stages, in a hand-drawn style with looping motion. */
const STAGE_ART = [
  // The drone hovers while the bean stamps a seal on the message it sends.
  <svg key="drone" className="art" viewBox="0 0 200 120" aria-hidden="true">
    <path d="M6 110 H194" className="ground" />
    <Desk x={70} w={92} />
    <Envelope x={100} y={66} seal="pop" />
    <path d="M150 38 Q146 54 128 62" className="signal" />
    <g className="hover">
      <path
        d="M138 26 L126 22 M162 26 L174 22 M144 32 L140 38 M156 32 L160 38"
        className="ink-line"
      />
      <rect x="138" y="22" width="24" height="10" rx="5" className="ink" />
      <circle cx="150" cy="27" r="2" className="lens" />
      <ellipse cx="126" cy="20" rx="11" ry="2.4" className="rotor" />
      <ellipse cx="174" cy="20" rx="11" ry="2.4" className="rotor" />
    </g>
    <Bean x={44} y={72} />
    <g className="stamp">
      <path d="M60 62 C78 50 98 44 113 47" className="ink-line" />
      <rect x="111" y="38" width="10" height="12" rx="4" className="ink" />
      <rect x="107" y="50" width="18" height="5" rx="1.5" className="ink" />
    </g>
  </svg>,
  // At the ground checkpoint the bean inspects the message; the shield and trust gauge respond.
  <svg key="gateway" className="art" viewBox="0 0 200 120" aria-hidden="true">
    <path d="M6 110 H194" className="ground" />
    <path d="M22 110 V48 M14 110 L22 92 L30 110" className="ink-line" />
    <path d="M14 42 A10 10 0 0 1 30 42" className="wave w1" />
    <path d="M8 36 A18 18 0 0 1 36 36" className="wave w2" />
    <path d="M2 30 A26 26 0 0 1 42 30" className="wave w3" />
    <Desk x={48} w={96} />
    <Envelope x={84} y={66} />
    <g className="pop">
      <path d="M70 8 L86 14 V28 C86 38 79 44 70 48 C61 44 54 38 54 28 V14 Z" className="shield" />
      <path d="M63 28 L69 34 L79 22" className="tick" />
    </g>
    <path d="M128 40 A18 18 0 0 1 164 40" className="ink-line" />
    <path d="M128 40 A18 18 0 0 1 133 27.5" className="band crit" />
    <path d="M155.5 25.5 A18 18 0 0 1 164 40" className="band ok" />
    <line x1="146" y1="40" x2="146" y2="26" className="needle" />
    <Bean x={172} y={72} flip />
    <g className="scan">
      <path d="M160 62 C146 58 130 60 116 64" className="ink-line" />
      <path d="M116 64 L108 58" className="ink-line" />
      <circle cx="101" cy="52" r="10" className="glass" />
    </g>
  </svg>,
  // The bean on a stool presses Approve; the button turns green.
  <svg key="operator" className="art" viewBox="0 0 200 120" aria-hidden="true">
    <path d="M6 110 H194" className="ground" />
    <path d="M30 92 H62 M36 92 L32 110 M56 92 L60 110" className="ink-line" />
    <Desk x={84} w={100} />
    <rect x="100" y="30" width="72" height="50" rx="4" className="screen" />
    <path d="M136 80 V86 M124 86 H148" className="ink-line" />
    <path d="M108 40 H150 M108 47 H138" className="screen-line" />
    <rect x="112" y="58" width="48" height="13" rx="3" className="approve" />
    <text x="136" y="67.5" className="approve-t">
      APPROVE
    </text>
    <Bean x={46} y={60} />
    <g className="press">
      <path d="M62 52 C82 46 100 54 114 64" className="ink-line" />
      <circle cx="114.5" cy="64.5" r="2.4" className="ink" />
    </g>
    <g className="okpop">
      <circle cx="62" cy="18" r="9" className="bubble" />
      <path d="M57.5 18 L61 21.5 L67 14.5" className="tick" />
    </g>
  </svg>,
];

/** The three stages of the System page's data flow, as the intro summarises them. */
const STAGES: [string, string][] = [
  ["On the drone", "Signs every telemetry frame; GNSS, visual odometry and IMU are cross-checked"],
  ["In the gateway", "Verifies signatures and nonces, scores trust, applies the safety policy"],
  [
    "For the operator",
    "Sees only verified events, approves every action, keeps a hash-chained audit",
  ],
];

/** True track vs the spoofed GNSS fix, drawn for the threat card. */
const BASE = [28, 122] as const;
const TARGET = [207, 33] as const;
const SPLIT = [110, 81] as const;
const CLAIMED = [60, 26] as const;
/** One loop of the sketch, in seconds: fly, hold at the end, fade out. */
const LOOP = { fly: 5, hold: 3.5, fade: 1 };

const lerp = (a: readonly [number, number], b: readonly [number, number], t: number) =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as const;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** The drone flies its true track while the spoofed GPS fix peels off from the split point. */
function SpoofSketch() {
  const drone = useRef<SVGCircleElement>(null);
  const ghost = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const split =
      Math.hypot(SPLIT[0] - BASE[0], SPLIT[1] - BASE[1]) /
      Math.hypot(TARGET[0] - BASE[0], TARGET[1] - BASE[1]);
    const period = LOOP.fly + LOOP.hold + LOOP.fade;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const t = ((performance.now() - t0) / 1000) % period;
      const p = ease(Math.min(1, t / LOOP.fly));
      const d = lerp(BASE, TARGET, p);
      const g = p < split ? d : lerp(SPLIT, CLAIMED, (p - split) / (1 - split));
      const fadeOut = Math.max(0, (t - LOOP.fly - LOOP.hold) / LOOP.fade);
      const alpha = String(Math.min(1, t / 0.4) * (1 - fadeOut));
      for (const [el, [x, y]] of [
        [drone.current, d],
        [ghost.current, g],
      ] as const) {
        el?.setAttribute("cx", x.toFixed(2));
        el?.setAttribute("cy", y.toFixed(2));
        el?.setAttribute("opacity", alpha);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <svg className="intro-sketch" viewBox="0 0 240 150" aria-hidden="true">
      <circle cx={BASE[0]} cy={BASE[1]} r="7" className="pad" />
      <text x="16" y="144">
        BASE
      </text>
      <rect x="196" y="22" width="22" height="22" rx="4" className="target" />
      <text x="178" y="16">
        INVERTER
      </text>
      <path d={`M${BASE.join(" ")} L${TARGET.join(" ")}`} className="true" />
      <path d={`M${SPLIT.join(" ")} L${CLAIMED.join(" ")}`} className="fake" />
      <circle ref={ghost} r="4" cx={BASE[0]} cy={BASE[1]} className="ghost" />
      <circle ref={drone} r="5" cx={BASE[0]} cy={BASE[1]} className="drone" />
      <text x="40" y="22" className="fake-t">
        CLAIMED GPS
      </text>
      <text x="128" y="96" className="true-t">
        TRUE TRACK
      </text>
    </svg>
  );
}

/**
 * A guided first look: a short hook and threat explainer, then the seeded fire run with
 * captions written from its own events, then an end card. It only drives the normal
 * controls (preset, start, playback speed, camera); nothing it shows bypasses the event log.
 */
export function Intro(props: {
  store: MissionStore;
  /** Starts the intro's run; rejects if no run could be started. */
  onRun: () => Promise<void>;
  /** Approves the pending action through the same call as the Approve button. */
  onApprove: () => Promise<unknown>;
  /** Live playback speed control, where the source supports it (the recorded demo). */
  setSpeed: ((x: number) => void) | null;
  onPhase: (p: IntroPhase, camera: CameraMode | undefined) => void;
  onClose: () => void;
}) {
  const { store } = props;
  const [phase, setPhase] = useState<IntroPhase>("hook");
  const cur = useRef({ l: OPENING[HOOK]!, id: 0, at: performance.now() });
  const [, redraw] = useState(0);
  const queue = useRef<IntroLine[]>([]);
  const opening = useRef(0);
  const seen = useRef(new WeakSet<MissionEvent>());
  const armed = useRef(false);
  const resolved = useRef(false);
  const onScene = useRef(false);
  const mitigating = useRef(false);
  const approval = useRef<{ stage: number; at: number; btn: HTMLElement | null }>({
    stage: 0,
    at: 0,
    btn: null,
  });
  const [cursor, setCursor] = useState<{ x: number; y: number; press: boolean } | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const sound = useRef<IntroSound | null>(null);
  sound.current ??= new IntroSound();
  const [soundOn, setSoundOn] = useState(false);
  useEffect(() => () => sound.current?.close(), []);
  const toggleSound = () => {
    const s = sound.current!;
    if (s.on) {
      s.disable();
      setSoundOn(false);
      return;
    }
    setSoundOn(true);
    void s.enable().then(() => {
      // Read the caption on screen, unless a newer one has already started speaking.
      if (s.on && !s.speaking()) s.say(cur.current.l.text);
    });
  };

  // Stale events from an earlier run never get narrated.
  useEffect(() => {
    for (const e of store.events) seen.current.add(e);
  }, []);

  useEffect(() => {
    if (!armed.current) return;
    const asset = store.snapshot?.incident.assetName ?? "the site";
    for (const e of store.events) {
      if (seen.current.has(e)) continue;
      seen.current.add(e);
      if (e.type === "STATE" && e.data?.to === "ON_SCENE") onScene.current = true;
      if (e.type === "STATE") mitigating.current = e.data?.to === "MITIGATING";
      if (e.type === "STATE" && (e.data?.to === "RESOLVED" || e.data?.to === "ABORTED"))
        resolved.current = true;
      queue.current.push(...introLines(e, asset));
    }
  }, [store.events]);

  useEffect(() => {
    const show = (l: IntroLine, now: number) => {
      cur.current = { l, id: cur.current.id + 1, at: now };
      sound.current?.say(l.text);
      redraw((x) => x + 1);
    };
    // The run pauses for approval; the commander's click is shown, then sent as the button sends it.
    const stepApproval = (now: number, held: boolean) => {
      const ap = approval.current;
      const since = now - ap.at;
      const next = (stage: number) => Object.assign(ap, { stage, at: now });
      if (ap.stage === 0) {
        if (!held || queue.current.length > 0) return;
        if (latest.current.store.snapshot?.state !== "AWAITING_APPROVAL") return;
        const btn = document.querySelector<HTMLElement>(".rec-section button.primary");
        if (!btn) return;
        btn.scrollIntoView({ block: "center" });
        ap.btn = btn;
        setCursor({ x: window.innerWidth * 0.62, y: window.innerHeight * 0.72, press: false });
        next(1);
      } else if (ap.stage === 1 && since > 150) {
        const r = ap.btn!.getBoundingClientRect();
        setCursor({ x: r.left + r.width * 0.55, y: r.top + r.height * 0.55, press: false });
        next(2);
      } else if (ap.stage === 2 && since > 1600) {
        setCursor((c) => c && { ...c, press: true });
        ap.btn?.classList.add("intro-press");
        next(3);
      } else if (ap.stage === 3 && since > 250) {
        ap.btn?.classList.remove("intro-press");
        setCursor((c) => c && { ...c, press: false });
        latest.current.onApprove().catch(() => undefined);
        next(4);
      } else if (ap.stage === 4 && since > 1200) {
        setCursor(null);
        next(5);
      }
    };
    let last = performance.now();
    cur.current.at = last;
    const id = setInterval(() => {
      const now = performance.now();
      // A stalled main thread (scene build, tab in background) must not eat a caption's hold time.
      if (now - last > 1500) cur.current.at += now - last - 100;
      last = now;
      // Slow the run while narration is behind, so captions match the scene; skip quickly through quiet stretches.
      latest.current.setSpeed?.(armed.current ? (queue.current.length > 0 ? 0.35 : 4) : 1);
      // With sound on, a voiced caption stays up exactly as long as its voiceover, so there are no
      // silent gaps; otherwise it stays long enough to read.
      const shown = (now - cur.current.at) / 1000;
      const snd = sound.current;
      const held = snd?.voiced(cur.current.l.text)
        ? shown >= 1.6 && snd.voiceDone()
        : shown >= holdOf(cur.current.l) && !snd?.speaking();
      if (armed.current) stepApproval(now, held);
      if (!held) return;
      if (!armed.current) {
        const o = ++opening.current;
        setPhase(o < TITLE ? "threat" : o === TITLE ? "title" : "flow");
        if (o === LAST) {
          // The run starts under the title card, so it is already moving when the card lifts.
          armed.current = true;
          latest.current.onRun().catch(() => {
            resolved.current = true;
          });
        }
        show(OPENING[o]!, now);
        if (o === HOOK + 1) sound.current?.cue("whoosh");
        if (o === TITLE) sound.current?.cue("impact");
        if (o === TITLE + 1) sound.current?.cue("whoosh");
        return;
      }
      const next = queue.current.shift();
      if (next) {
        setPhase("run");
        show(next, now);
        for (const [c, delay] of cuesFor(next.text)) sound.current?.cue(c, delay);
      } else setPhase(resolved.current ? "end" : "run");
    }, 100);
    return () => clearInterval(id);
  }, []);

  const camera: CameraMode | undefined =
    phase === "run" && (!onScene.current || mitigating.current) ? "FOLLOW" : undefined;
  useEffect(() => {
    latest.current.onPhase(phase, camera);
  }, [phase, camera]);
  useEffect(() => () => latest.current.setSpeed?.(1), []);
  useEffect(() => {
    sound.current?.mood(phase === "run" ? "run" : "calm");
    if (phase === "run") sound.current?.cue("whoosh");
    if (phase !== "end") return;
    sound.current?.cue("whoosh");
    sound.current?.cue("impact", 0.8);
  }, [phase]);

  const line = cur.current;
  const close = () => props.onClose();
  const t = store.snapshot?.t ?? 0;
  const progress =
    phase === "end"
      ? 1
      : phase === "run"
        ? 0.3 + 0.68 * Math.min(1, t / 58)
        : (0.3 * opening.current) / LAST;

  return (
    <div className={`intro is-${phase}`}>
      <div className="intro-progress" style={{ transform: `scaleX(${progress})` }} />
      {phase === "hook" && (
        <div className="intro-center">
          <Caption key={line.id} line={line.l} id={line.id} big />
        </div>
      )}
      {phase === "threat" && (
        <div className="intro-threat">
          <div>
            <p className="intro-kicker">The threat</p>
            <h2>Emergency drones act on whatever data arrives.</h2>
            <ul>
              {THREATS.map(([k, v], i) => (
                <li key={k} className={opening.current >= i + 2 ? "on" : ""}>
                  <strong>{k}</strong>
                  <span>{v}</span>
                </li>
              ))}
            </ul>
          </div>
          <SpoofSketch />
        </div>
      )}
      {phase === "title" && (
        <div className="intro-center intro-title">
          <Logo />
          <h1>VERITAS</h1>
          <Caption key={line.id} line={line.l} id={line.id} />
        </div>
      )}
      {phase === "flow" && (
        <div className="intro-threat intro-flow">
          <p className="intro-kicker">How data moves</p>
          <h2>From the drone to the operator, checked at every step.</h2>
          <ol>
            {STAGES.map(([k, v], i) => (
              <li key={k} className={opening.current > TITLE + i ? "on" : ""}>
                {STAGE_ART[i]}
                <strong>{k}</strong>
                <span>{v}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(phase === "threat" || phase === "flow" || phase === "run") && (
        <div className="intro-bottom">
          <Caption key={line.id} line={line.l} id={line.id} />
        </div>
      )}
      {phase === "end" && (
        <div className="intro-end">
          <Logo />
          <h1>VERITAS</h1>
          <p className="intro-tag">Cyber-resilient emergency drone response</p>
          <p className="intro-pillars">
            <span>Every frame checked</span>
            <span>Every command signed</span>
            <span>Every action approved by a human</span>
          </p>
          <div className="intro-actions">
            <button className="primary" onClick={close}>
              Explore the dashboard
            </button>
          </div>
          <p className="intro-note">
            Simulated exercise · seeded scenario · rule-based advisor · no real hardware
          </p>
        </div>
      )}
      {cursor && (
        <svg
          className={`intro-cursor ${cursor.press ? "press" : ""}`}
          style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
          viewBox="0 0 24 24"
          width="30"
          height="30"
          aria-hidden="true"
        >
          <path d="M4 2 L4 20 L9 15.5 L12.5 22 L15.5 20.6 L12.2 14.2 L19 14 Z" />
        </svg>
      )}
      <div className="intro-ctrl">
        <button
          className="intro-skip intro-sound"
          aria-pressed={soundOn}
          title={soundOn ? "Mute the intro" : "Play the voiceover, music and sound effects"}
          onClick={toggleSound}
        >
          <SoundIcon on={soundOn} />
          {soundOn ? "Mute" : "Sound on"}
        </button>
        {phase !== "end" && (
          <button className="intro-skip" onClick={close}>
            Skip intro
          </button>
        )}
      </div>
    </div>
  );
}
