import { describe, expect, it } from "vitest";
import type { MissionEvent } from "@edr/protocol";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { OPENING, introLines, words } from "../src/lib/intro.js";
import { cuesFor, voiceFor } from "../src/lib/introAudio.js";

const ev = (type: string, text: string, data: MissionEvent["data"], severity = "WARN") =>
  ({ seq: 1, t: 23.5, kind: "SECURITY", type, severity, text, data }) as MissionEvent;

describe("intro narration", () => {
  it("takes its numbers from the event", () => {
    const [a, b] = introLines(
      ev("GNSS_POSITION_JUMP", "ER-02: GNSS moved 761 m", {
        stepM: 760.6,
        impliedMps: 7606.3,
        limitMps: 28,
      }),
      "Inverter Block 7",
    );
    expect(a!.text).toContain("761 m");
    expect(b!.text).toContain("7,606 m/s");
    expect(b!.text).toContain("28 m/s");
  });

  it("names the replay rejection reason from the log", () => {
    const [l] = introLines(
      ev("COMMAND_REJECTED", "PUMP_SET rejected: NONCE: nonce already used (replay)", {}, "CRIT"),
      "x",
    );
    expect(l!.text).toBe("An attacker *replays* that command. Rejected: nonce already used.");
    expect(l!.tone).toBe("crit");
  });

  it("skips routine events", () => {
    expect(introLines(ev("SENSOR", "smoke 0.4", {}), "x")).toEqual([]);
  });

  it("splits highlighted words", () => {
    expect(words("A *spoofed* GPS fix.")).toEqual([
      { w: "A", hi: false },
      { w: "spoofed", hi: true },
      { w: "GPS", hi: false },
      { w: "fix.", hi: false },
    ]);
    expect(words("onto *live electrical equipment.*").map((x) => x.hi)).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });
});

describe("intro sound", () => {
  const dir = fileURLToPath(new URL("../public/intro-audio/", import.meta.url));

  it("has a voiceover clip for every opening caption, on disk", () => {
    for (const l of OPENING) {
      const clip = voiceFor(l.text);
      expect(clip, l.text).toBeDefined();
      expect(existsSync(dir + clip!), clip).toBe(true);
    }
  });

  it("keys clips by text without highlight markers", () => {
    expect(voiceFor("Trust falls to *46*: it may fly, but not actuate.")).toBeDefined();
    expect(voiceFor("A caption nobody recorded.")).toBeUndefined();
  });

  it("cues the replay rejection and the water mist", () => {
    expect(
      cuesFor("An attacker *replays* that command. Rejected: nonce already used."),
    ).toContainEqual(["reject", 1.9]);
    expect(
      cuesFor("Water mist on *Inverter Block 7*, from the trusted drone only."),
    ).toContainEqual(["spray", 0]);
  });
});
