import { describe, expect, it } from "vitest";
import type { ServerMessage } from "@edr/protocol";
import { DemoPlayer, type Recording } from "../src/lib/demo.js";

const ev = (seq: number, t: number): [number, ServerMessage] => [
  t,
  {
    type: "event",
    event: { seq, t, kind: "MISSION", severity: "INFO", type: "STATE", text: `e${seq}` },
  } as ServerMessage,
];

const recording = (): Recording =>
  ({
    presetId: "p",
    approvalStep: 2,
    steps: [
      ev(0, 0),
      ev(1, 5),
      ev(2, 5),
      ev(3, 8),
      [8, { type: "closed", incident: { runId: "DEMO-01" } }],
    ],
    incident: { runId: "DEMO-01" },
    report: {},
    auditJson: "[]",
    auditCsv: "",
  }) as unknown as Recording;

const player = (handsFree: boolean) => {
  const seen: number[] = [];
  const p = new DemoPlayer(async () => recording());
  p.listener = (m) => {
    if (m.type === "event") seen.push(m.event.seq);
  };
  return { p, seen, start: () => p.start("p", 1, handsFree).then(() => p.stop()) };
};

describe("demo player", () => {
  it("changes playback speed mid-run", async () => {
    const { p, seen, start } = player(false);
    await start();
    p.setSpeed(4);
    p.advance(1.25);
    expect(seen).toEqual([0, 1]);
  });

  it("plays on the mission clock and holds at the approval until approved", async () => {
    const { p, seen, start } = player(false);
    await start();
    expect(seen).toEqual([0]);
    p.advance(30);
    expect(seen).toEqual([0, 1]);
    expect(p.waiting).toBe(true);
    expect(p.approve().approved).toBe(true);
    expect(seen).toEqual([0, 1, 2]);
    p.advance(3);
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(p.incidents().map((i) => i.runId)).toEqual(["DEMO-01"]);
    expect(p.approve().approved).toBe(false);
  });

  it("previews a recording's opening snapshot without playing it", async () => {
    const rec = recording();
    rec.steps.unshift([0, { type: "hello", snapshot: { state: "IDLE" } } as ServerMessage]);
    const seen: ServerMessage[] = [];
    const p = new DemoPlayer(async () => rec);
    p.listener = (m) => seen.push(m);
    expect((await p.preview("p"))?.state).toBe("IDLE");
    expect(seen).toEqual([]);
    expect(await new DemoPlayer(async () => recording()).preview("p")).toBeNull();
  });

  it("does not hold in hands-free mode", async () => {
    const { p, seen, start } = player(true);
    await start();
    p.advance(10);
    expect(seen).toEqual([0, 1, 2, 3]);
  });
});
