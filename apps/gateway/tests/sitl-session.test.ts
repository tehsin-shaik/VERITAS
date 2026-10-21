import { describe, expect, it } from "vitest";
import type { Autopilot, AutopilotAction, Pose } from "@edr/px4-bridge";
import type { ServerMessage } from "@edr/protocol";
import { PRESETS } from "../src/presets.js";
import { MissionSession } from "../src/session.js";

class FakeAutopilot implements Autopilot {
  readonly actions: AutopilotAction[] = [];
  current: Pose = { pos: { x: 10, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } };
  mode = "HOLD";
  pose() {
    return this.current;
  }
  status() {
    return {
      link: "CONNECTED" as const,
      mode: this.mode,
      armed: this.actions.length > 0,
      heartbeatAgeS: 0.4,
    };
  }
  act(a: AutopilotAction) {
    this.actions.push(a);
    if (a.kind === "TAKEOFF")
      this.current = { ...this.current, pos: { ...this.current.pos, z: a.altM } };
    if (a.kind === "GOTO") this.current = { ...this.current, pos: a.target };
  }
}

describe("mission session on PX4 SITL", () => {
  it("labels the source, reports the link and runs in real time", () => {
    const preset = PRESETS.find((p) => p.id === "fire-clean")!;
    const link = new FakeAutopilot();
    const sent: ServerMessage[] = [];
    const session = new MissionSession(
      preset,
      (m) => sent.push(m),
      () => {},
      {
        speed: 8,
        handsFree: true,
        autopilot: { droneId: "ER-02", link },
      },
    );
    expect(session.speed).toBe(1);
    const first = session.snapshot();
    expect(first.source).toBe("PX4_SITL");
    expect(first.autopilot).toEqual({
      droneId: "ER-02",
      link: "CONNECTED",
      mode: "HOLD",
      armed: false,
      heartbeatAgeS: 0.4,
    });
    while (!session.engine.machine.terminal) session.tick();
    expect(session.engine.state).toBe("RESOLVED");
    expect(link.actions.map((a) => a.kind)).toContain("GOTO");
    expect(session.snapshot().autopilot?.armed).toBe(true);
  });

  it("stays on the built-in model without an autopilot", () => {
    const preset = PRESETS.find((p) => p.id === "fire-clean")!;
    const session = new MissionSession(
      preset,
      () => {},
      () => {},
      { speed: 4 },
    );
    expect(session.speed).toBe(4);
    expect(session.snapshot()).toMatchObject({ source: "SIMULATION", autopilot: null });
  });
});

describe("after a PX4 SITL mission closes", () => {
  it("keeps sending autopilot status until the next mission replaces it", async () => {
    const { vi } = await import("vitest");
    vi.useFakeTimers();
    try {
      const preset = PRESETS.find((p) => p.id === "fire-clean")!;
      const link = new FakeAutopilot();
      const frames: ServerMessage[] = [];
      let closed = 0;
      const session = new MissionSession(
        preset,
        (m) => m.type === "frame" && frames.push(m),
        () => closed++,
        { handsFree: true, autopilot: { droneId: "ER-02", link } },
      );
      session.start();
      vi.advanceTimersByTime(session.engine.scenario.maxDurationS * 1000);
      expect(session.engine.state).toBe("RESOLVED");
      expect(closed).toBe(1);
      expect(link.actions.at(-1)?.kind).toBe("RETURN");
      link.mode = "RTL";
      vi.advanceTimersByTime(2000);
      const last = frames.at(-1);
      expect(last?.type === "frame" && last.snapshot.autopilot?.mode).toBe("RTL");
      session.dispose();
      const n = frames.length;
      vi.advanceTimersByTime(5000);
      expect(frames.length).toBe(n);
    } finally {
      vi.useRealTimers();
    }
  });
});
