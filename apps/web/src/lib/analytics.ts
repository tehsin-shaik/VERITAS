import type { IncidentSummary } from "@edr/protocol";

export interface Analytics {
  total: number;
  resolved: number;
  meanResponseS: number | null;
  attacksStopped: number;
  meanFinalTrust: number | null;
  meanBatteryPct: number | null;
  waterUsedL: number;
}

const nums = (xs: readonly (number | null | undefined)[]) =>
  xs.filter((x): x is number => typeof x === "number");
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : null);

/** Totals over stored incidents; fields missing on older records are skipped, not counted as zero. */
export function summarize(list: readonly IncidentSummary[]): Analytics {
  const resolved = list.filter((r) => r.outcome === "RESOLVED");
  return {
    total: list.length,
    resolved: resolved.length,
    meanResponseS: mean(nums(resolved.map((r) => r.responseTimeS))),
    attacksStopped: sum(nums(list.map((r) => r.attacksStopped))),
    meanFinalTrust: mean(nums(list.map((r) => r.finalTrust))),
    meanBatteryPct: mean(nums(list.map((r) => r.batteryPct))),
    waterUsedL: sum(nums(list.map((r) => r.waterUsedL))),
  };
}
