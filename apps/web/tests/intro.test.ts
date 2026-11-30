import { describe, expect, it } from "vitest";
import type { MissionEvent } from "@edr/protocol";
import { introLines, words } from "../src/lib/intro.js";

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
