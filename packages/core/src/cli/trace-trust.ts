import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { AttackSpec } from "@edr/protocol";
import { withAttacks } from "../attacks/loader.js";
import { toCsv } from "../eval/stats.js";
import { MissionEngine, type DetectorMode } from "../mission/engine.js";
import { loadScenarioFile } from "../mission/scenario-loader.js";
import { TRUST_THRESHOLDS, trustGroup } from "../trust/trust.js";

/**
 * Traces GNSS trust episodes on slow-drift runs, to explain why some missions abort.
 * An episode is a stretch of frames with at least one GNSS finding active. For each one it
 * records when it started and ended, which findings were active, the points charged at its
 * start, and the points recovered before the next one; per run it records when trust first
 * fell below the actuation and quarantine limits, every responder change and the outcome.
 * Usage: pnpm trace:trust [--seeds 30] [--drift 0.25] [--detectors rules,hybrid] [--out DIR]
 */
const { values } = parseArgs({
  options: {
    seeds: { type: "string", default: "30" },
    drift: { type: "string", default: "0.25" },
    detectors: { type: "string", default: "rules,learned,hybrid" },
    out: { type: "string", default: "docs/results" },
  },
});
const SCENARIOS = {
  fire: "sim/scenarios/solar-farm-inverter-fire.yaml",
  highway: "sim/scenarios/highway-collision.yaml",
  clinic: "sim/scenarios/clinic-medical-drop.yaml",
};
const drift: AttackSpec = {
  kind: "GNSS_DRIFT",
  afterDispatchS: 5,
  rateMps: Number(values.drift),
  direction: { x: 0, y: 1, z: 0 },
  durationS: 90,
  stealth: true,
};
const r1 = (x: number) => Math.round(x * 10) / 10;

interface Episode {
  droneId: string;
  startS: number;
  endS: number;
  kinds: Set<string>;
  trustBefore: number;
  charged: number;
  trustMin: number;
  recovered: number;
}

const episodes: Record<string, string | number>[] = [];
const runs: Record<string, string | number>[] = [];
for (const detector of values.detectors.split(",") as DetectorMode[])
  for (const [scenario, file] of Object.entries(SCENARIOS))
    for (let seed = 1; seed <= Number(values.seeds); seed++) {
      const engine = new MissionEngine(
        { ...withAttacks(loadScenarioFile(file), [drift]), seed },
        { detector },
      );
      const list: Episode[] = [];
      const open = new Map<string, Episode>();
      const cross: Record<string, number> = {};
      for (const d of engine.drones.values()) {
        const update = d.trustScore.update.bind(d.trustScore);
        d.trustScore.update = (kinds, dt, contained) => {
          const before = d.trustScore.value;
          const gnss = [...kinds].filter((k) => trustGroup(k) === "GNSS");
          const started = update(kinds, dt, contained);
          const after = d.trustScore.value;
          const t = engine.t;
          let ep = open.get(d.spec.id);
          if (gnss.length && !ep) {
            ep = {
              droneId: d.spec.id,
              startS: t,
              endS: t,
              kinds: new Set(),
              trustBefore: before,
              charged: 0,
              trustMin: before,
              recovered: 0,
            };
            open.set(d.spec.id, ep);
            list.push(ep);
          }
          if (ep && gnss.length) {
            gnss.forEach((k) => ep.kinds.add(k));
            ep.endS = t;
          } else if (ep) open.delete(d.spec.id);
          const last = list.filter((e) => e.droneId === d.spec.id).at(-1);
          if (after > before && last) last.recovered += after - before;
          if (after < before && ep) ep.charged += before - after;
          if (last) last.trustMin = Math.min(last.trustMin, after);
          for (const [name, limit] of Object.entries(TRUST_THRESHOLDS))
            if (after < limit && before >= limit) cross[`${d.spec.id}:${name}`] ??= t;
          return started;
        };
      }
      const responders: string[] = [];
      while (!engine.machine.terminal && engine.t < engine.scenario.maxDurationS) {
        engine.step();
        const id = engine.assigned?.spec.id;
        if (id && !responders.at(-1)?.startsWith(`${id}@`))
          responders.push(`${id}@${r1(engine.t)}`);
      }
      const quarantined = [...engine.drones.values()]
        .filter((d) => d.status === "QUARANTINED")
        .map((d) => d.spec.id);
      const outcome = engine.state;
      list.forEach((e, i) =>
        episodes.push({
          detector,
          scenario,
          seed,
          outcome,
          episode: i + 1,
          droneId: e.droneId,
          startS: r1(e.startS),
          endS: r1(e.endS),
          kinds: [...e.kinds].sort().join(" "),
          trustBefore: r1(e.trustBefore),
          charged: r1(e.charged),
          trustMin: r1(e.trustMin),
          recoveredAfter: r1(e.recovered),
        }),
      );
      const first = (name: string) =>
        Math.min(
          ...Object.entries(cross)
            .filter(([k]) => k.endsWith(`:${name}`))
            .map(([, t]) => t),
        );
      runs.push({
        detector,
        scenario,
        seed,
        outcome,
        episodes: list.length,
        charged: r1(list.reduce((s, e) => s + e.charged, 0)),
        recovered: r1(list.reduce((s, e) => s + e.recovered, 0)),
        firstNoActuationS: Number.isFinite(first("actuation")) ? r1(first("actuation")) : "",
        firstQuarantineS: Number.isFinite(first("quarantine")) ? r1(first("quarantine")) : "",
        responders: responders.join(" "),
        quarantined: quarantined.join(" "),
      });
    }

mkdirSync(join(values.out, "raw"), { recursive: true });
writeFileSync(join(values.out, "raw", "trust-episodes.csv"), toCsv(episodes));
writeFileSync(join(values.out, "raw", "trust-runs.csv"), toCsv(runs));
console.log(`${runs.length} runs, ${episodes.length} episodes -> ${values.out}/raw/trust-*.csv`);
