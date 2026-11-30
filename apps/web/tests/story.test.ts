import { describe, expect, it } from "vitest";
import type { MissionEvent } from "@edr/protocol";
import { beatOf, latestCaption } from "../src/lib/story.js";

let seq = 0;
const ev = (
  t: number,
  type: string,
  text: string,
  extra: Partial<MissionEvent> = {},
): MissionEvent => ({
  seq: ++seq,
  t,
  kind: "SECURITY",
  severity: "WARN",
  type,
  text,
  ...extra,
});

describe("story", () => {
  it("skips routine events", () => {
    expect(beatOf(ev(1, "SENSOR_READING", "x", { kind: "SENSOR" }))).toBeNull();
    expect(
      beatOf(ev(1, "STATE", "A -> EN_ROUTE: launched", { data: { to: "EN_ROUTE" } })),
    ).toBeNull();
  });

  it("merges beats at the same moment under the strongest one", () => {
    const events = [
      ev(15.5, "DISPATCH", "ER-02 dispatched (score 94)", { kind: "MISSION", severity: "INFO" }),
      ev(23.5, "GNSS_POSITION_JUMP", "ER-02: GNSS moved 761 m in 0.10 s"),
      ev(23.5, "GNSS_ISOLATED", "ER-02: GNSS excluded", { severity: "CRIT" }),
      ev(23.5, "TRUST_BAND", "ER-02 trust 70: NO_DISPATCH"),
      ev(24.4, "GNSS_SIGNAL_ANOMALY", "ER-02: 9 satellites within 0.09 dB"),
    ];
    const c = latestCaption(events)!;
    expect(c.headline.title).toBe("GNSS spoofing: impossible jump");
    expect(c.headline.detail).toBe("ER-02: GNSS moved 761 m in 0.10 s");
    expect(c.also.map((b) => b.title)).toEqual([
      "GNSS excluded from navigation",
      "Trust below 80",
      "GNSS signal looks fake",
    ]);
  });

  it("explains trust bands and the approval wait", () => {
    expect(beatOf(ev(36, "TRUST_BAND", "ER-02 trust 46: NO_ACTUATION"))?.detail).toBe(
      "ER-02: pump and payload commands are blocked until it recovers.",
    );
    const wait = ev(46.6, "STATE", "ASSESSING -> AWAITING_APPROVAL: needs approval", {
      data: { to: "AWAITING_APPROVAL" },
    });
    expect(latestCaption([wait])?.headline.title).toBe("Your call: approve the recommendation");
  });
});
