import { describe, expect, it } from "vitest";
import { commandLabel, fmtReading, humanText, stateLabel } from "../src/lib/wording.js";

describe("wording", () => {
  it("turns state transitions and trust bands into plain words", () => {
    expect(humanText("MITIGATING -> RESOLVED: hazard below threshold")).toBe(
      "Mitigating → Resolved: hazard below threshold",
    );
    expect(humanText("ER-02 trust 70: NO_DISPATCH")).toBe("ER-02 trust 70: dispatch blocked");
    expect(stateLabel("AWAITING_APPROVAL")).toBe("Awaiting approval");
  });

  it("names commands and drops internal ids and check codes", () => {
    expect(humanText("PUMP_SET rejected: NONCE: nonce already used (replay)")).toBe(
      "Pump command rejected: nonce already used (replay)",
    );
    expect(humanText("link attacker sent command_replay of cmd-3138c1d7")).toBe(
      "link attacker sent a replay of an earlier command",
    );
    expect(humanText("PUMP_SET accepted by ER-02")).toBe("Pump command accepted by ER-02");
    expect(commandLabel("PUMP_SET", { level: 2 })).toBe("Pump level 2");
    expect(commandLabel("RTB")).toBe("Return to base");
  });

  it("leaves ordinary text alone", () => {
    const t = "ER-02: GNSS moved 761 m in 0.10 s (7606 m/s, limit 28 m/s)";
    expect(humanText(t)).toBe(t);
  });

  it("formats readings the same way everywhere", () => {
    expect(fmtReading(42.114, " C")).toBe("42.1 °C");
    expect(fmtReading(96, " C")).toBe("96 °C");
    expect(fmtReading(0.15, "")).toBe("0.15");
  });
});
