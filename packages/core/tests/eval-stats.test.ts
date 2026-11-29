import { describe, expect, it } from "vitest";
import { ci95, mean, toCsv, wilson } from "../src/eval/stats.js";

describe("eval stats", () => {
  it("gives sensible intervals", () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(ci95([2, 2, 2])).toBe(0);
    const [lo, hi] = wilson(0, 30);
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThan(0.1);
    expect(hi).toBeLessThan(0.12);
    expect(toCsv([{ a: 1, b: "x,y" }])).toBe('a,b\n1,"x,y"\n');
  });
});
