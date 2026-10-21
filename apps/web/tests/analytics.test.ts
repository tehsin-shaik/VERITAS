import { describe, expect, it } from "vitest";
import type { IncidentSummary } from "@edr/protocol";
import { summarize } from "../src/lib/analytics.js";

const run = (o: Partial<IncidentSummary>) =>
  ({ runId: "RUN-1", outcome: "RESOLVED", responseTimeS: 40, ...o }) as IncidentSummary;

describe("analytics summary", () => {
  it("averages resolved runs and sums attacks and water", () => {
    const a = summarize([
      run({ responseTimeS: 40, attacksStopped: 2, finalTrust: 90, batteryPct: 80, waterUsedL: 3 }),
      run({ responseTimeS: 60, attacksStopped: 1, finalTrust: 100, batteryPct: 70, waterUsedL: 1 }),
      run({ outcome: "ABORTED", responseTimeS: null, attacksStopped: 1 }),
    ]);
    expect(a).toEqual({
      total: 3,
      resolved: 2,
      meanResponseS: 50,
      attacksStopped: 4,
      meanFinalTrust: 95,
      meanBatteryPct: 75,
      waterUsedL: 4,
    });
  });

  it("skips fields missing on older records instead of counting them as zero", () => {
    const a = summarize([run({ finalTrust: 80 }), run({})]);
    expect(a.meanFinalTrust).toBe(80);
    expect(a.meanBatteryPct).toBeNull();
    expect(summarize([]).meanResponseS).toBeNull();
  });
});
