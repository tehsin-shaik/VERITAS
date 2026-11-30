import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { AttackSpec, Scenario, SensorModel } from "@edr/protocol";
import { loadAttackFile, withAttacks } from "../attacks/loader.js";
import { ci95, mean, toCsv, wilson } from "../eval/stats.js";
import type { LearnedModel } from "../detectors/learned.js";
import { MissionEngine, type DetectorMode } from "../mission/engine.js";
import { loadScenarioFile, parseScenario } from "../mission/scenario-loader.js";

/**
 * Monte Carlo evaluation. Every run is a scenario file plus a seed, so any row can be
 * re-run with `pnpm sim`. Writes raw and summary CSVs to --out (default docs/results).
 * Usage: pnpm eval [--seeds 30] [--only name,name] [--out DIR] [--jobs N]
 * Runs are spread over --jobs worker processes; results do not depend on the job count.
 */
const { values } = parseArgs({
  options: {
    seeds: { type: "string", default: "30" },
    only: { type: "string" },
    out: { type: "string", default: "docs/results" },
    jobs: { type: "string", default: String(Math.max(1, cpus().length - 1)) },
    worker: { type: "string" },
  },
});
const SEEDS = Array.from({ length: Number(values.seeds) }, (_, i) => i + 1);
const OUT = values.out;
const only = values.only?.split(",");

const SCENARIOS = {
  fire: "sim/scenarios/solar-farm-inverter-fire.yaml",
  highway: "sim/scenarios/highway-collision.yaml",
  clinic: "sim/scenarios/clinic-medical-drop.yaml",
} as const;
type ScenarioId = keyof typeof SCENARIOS;
const base = Object.fromEntries(
  Object.entries(SCENARIOS).map(([id, f]) => [id, loadScenarioFile(f)]),
) as Record<ScenarioId, Scenario>;

/** The original sensor noise, and a rougher one with real IMU and VO drift. */
const SENSORS: Record<string, SensorModel> = {
  ideal: {},
  realistic: { imuWalkSdM: 0.02, voNoiseSdM: 0.5, voDriftPerM: 0.01 },
  /** Stress test outside the training range (IMU 0.005-0.03, VO 0.2-0.6, drift 0-2%), all at once. */
  harsh: { imuWalkSdM: 0.05, voNoiseSdM: 1.0, voDriftPerM: 0.03 },
};
const SENSOR_IDS = Object.keys(SENSORS);

interface RunSpec {
  scenario: ScenarioId;
  seed: number;
  attacks?: AttackSpec[];
  attackFiles?: string[];
  sensors?: string;
  defenses?: boolean;
  detector?: DetectorMode;
  disabledChecks?: string[];
  /** Turn on peer checks with this k-of-n quorum. */
  quorumK?: number;
  /** Detector model file (JSON) for held-out runs; default is the built-in model. */
  model?: string;
}

const models = new Map<string, LearnedModel>();
const loadModel = (file: string) => {
  if (!models.has(file)) models.set(file, JSON.parse(readFileSync(file, "utf8")) as LearnedModel);
  return models.get(file)!;
};

function simulate(spec: RunSpec) {
  let sc: Scenario = { ...base[spec.scenario], seed: spec.seed };
  if (spec.sensors) sc = { ...sc, sensorModel: SENSORS[spec.sensors] };
  if (spec.quorumK) sc = parseScenario({ ...sc, swarm: { ...sc.swarm, quorumK: spec.quorumK } });
  const extra = [
    ...(spec.attackFiles ?? []).flatMap((f) => loadAttackFile(`sim/attacks/${f}.yaml`)),
    ...(spec.attacks ?? []),
  ];
  if (extra.length) sc = withAttacks(sc, extra);
  const engine = new MissionEngine(sc, {
    defenses: spec.defenses ?? true,
    detector: spec.detector ?? "rules",
    disabledChecks: spec.disabledChecks ?? [],
    ...(spec.model ? { model: loadModel(spec.model) } : {}),
  });
  const r = engine.run();
  const s = r.security;
  return {
    resolved: r.outcome === "RESOLVED" ? 1 : 0,
    outcome: r.outcome,
    responder: r.assignedDroneId ?? "",
    responseTimeS: r.responseTimeS ?? NaN,
    detected: s.firstDetectionS !== null ? 1 : 0,
    latencyS:
      s.firstDetectionS !== null && s.attackStartS !== null
        ? s.firstDetectionS - s.attackStartS
        : NaN,
    firstDetectionS: s.firstDetectionS ?? NaN,
    detections: s.detections.join(" "),
    minTrust: s.minTrust,
    maxNavErrorM: s.maxNavErrorM,
    commandsRejected: s.commandsRejected,
    telemetryRejected: s.telemetryRejected,
    swarmQuarantines: s.swarmQuarantines,
  };
}

type Row = Record<string, string | number>;
type Result = ReturnType<typeof simulate>;

/**
 * Experiments run twice: once to collect every run spec, which worker processes then simulate,
 * and once to build the tables from those results in the original order.
 */
let phase: "collect" | "report" = "collect";
const pending: RunSpec[] = [];
const results = new Map<string, Result>();
function run(spec: RunSpec): Result {
  const key = JSON.stringify(spec);
  if (phase === "collect") {
    pending.push(spec);
    return {} as Result;
  }
  return results.get(key)!;
}

/** Groups rows by the given keys and reports rates with Wilson CIs and means with 95% CIs. */
function summarize(rows: Row[], keys: string[], rates: string[], means: string[]): Row[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = keys.map((key) => r[key]).join("|");
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((g) => {
    const out: Row = Object.fromEntries(keys.map((k) => [k, g[0]![k]!]));
    out.n = g.length;
    for (const m of rates) {
      const k = g.reduce((s, r) => s + Number(r[m]), 0);
      const [lo, hi] = wilson(k, g.length);
      Object.assign(out, {
        [m]: k / g.length,
        [`${m}Lo`]: lo,
        [`${m}Hi`]: hi,
        [`${m}Count`]: k,
      });
    }
    for (const m of means) {
      const xs = g.map((r) => Number(r[m])).filter((x) => Number.isFinite(x));
      Object.assign(out, { [m]: mean(xs), [`${m}Ci`]: ci95(xs) });
    }
    return out;
  });
}

function write(name: string, raw: Row[], summary: Row[]) {
  if (phase === "collect") return;
  mkdirSync(join(OUT, "raw"), { recursive: true });
  writeFileSync(join(OUT, "raw", `${name}.csv`), toCsv(raw));
  writeFileSync(join(OUT, `${name}.csv`), toCsv(summary));
  console.log(`${name}: ${raw.length} runs -> ${join(OUT, `${name}.csv`)}`);
}

const stealthDrift = (rateMps: number): AttackSpec => ({
  kind: "GNSS_DRIFT",
  afterDispatchS: 5,
  rateMps,
  direction: { x: 0, y: 1, z: 0 },
  durationS: 90,
  stealth: true,
});

const experiments: Record<string, () => void> = {
  /** The attack matrix from the validation doc, now over many seeds. */
  baseline() {
    const attacks = [
      "none",
      "gnss-jump",
      "gnss-drift",
      "telemetry-forgery",
      "command-replay",
      "command-tamper",
    ];
    const raw: Row[] = [];
    for (const scenario of Object.keys(SCENARIOS) as ScenarioId[])
      for (const attack of attacks)
        for (const defenses of [true, false])
          for (const seed of SEEDS)
            raw.push({
              scenario,
              attack,
              defenses: defenses ? "on" : "off",
              seed,
              ...run({
                scenario,
                seed,
                defenses,
                attackFiles: attack === "none" ? [] : [attack],
              }),
            });
    write(
      "baseline",
      raw,
      summarize(
        raw,
        ["scenario", "attack", "defenses"],
        ["resolved", "detected"],
        ["latencyS", "minTrust", "maxNavErrorM", "responseTimeS"],
      ),
    );
  },

  /** Rule-based vs learned vs hybrid detection on clean runs and a stealthy drift spoofer. */
  detectors() {
    const raw: Row[] = [];
    const modes = ["none", "rules", "tuned-rules", "stat", "learned", "hybrid"] as const;
    for (const scenario of Object.keys(SCENARIOS) as ScenarioId[])
      for (const sensors of SENSOR_IDS)
        for (const mode of modes)
          for (const rate of [0, 0.25, 0.5, 1, 2, 4])
            for (const seed of SEEDS)
              raw.push({
                scenario,
                sensors,
                detector: mode,
                driftMps: rate,
                seed,
                ...run({
                  scenario,
                  seed,
                  sensors,
                  defenses: mode !== "none",
                  detector: mode === "none" ? "rules" : mode,
                  attacks: rate > 0 ? [stealthDrift(rate)] : [],
                }),
              });
    write(
      "detectors",
      raw,
      summarize(
        raw,
        ["sensors", "detector", "driftMps"],
        ["resolved", "detected"],
        ["latencyS", "maxNavErrorM", "minTrust"],
      ),
    );
  },

  /**
   * Leave one scenario out: each model is trained, scaled and calibrated on the other two
   * scenarios only (pnpm train:detector --scenarios), then frozen and tested on this one.
   */
  heldout() {
    const raw: Row[] = [];
    const modes = ["tuned-rules", "stat", "learned", "hybrid"] as const;
    for (const scenario of Object.keys(SCENARIOS) as ScenarioId[])
      for (const sensors of SENSOR_IDS)
        for (const mode of modes)
          for (const rate of [0, 0.25, 0.5, 1, 2, 4])
            for (const seed of SEEDS)
              raw.push({
                heldOut: scenario,
                sensors,
                detector: mode,
                driftMps: rate,
                seed,
                ...run({
                  scenario,
                  seed,
                  sensors,
                  detector: mode,
                  model: join(OUT, "models", `heldout-${scenario}.json`),
                  attacks: rate > 0 ? [stealthDrift(rate)] : [],
                }),
              });
    write(
      "heldout",
      raw,
      summarize(
        raw,
        ["sensors", "detector", "driftMps"],
        ["resolved", "detected"],
        ["latencyS", "maxNavErrorM", "minTrust"],
      ),
    );
  },

  /** Rule detectors with one check turned off at a time, against three spoofers. */
  ablation() {
    const variants: Record<string, string[]> = {
      all: [],
      "no-jump": ["GNSS_POSITION_JUMP"],
      "no-divergence": ["GNSS_SENSOR_DIVERGENCE"],
      "no-signal": ["GNSS_SIGNAL_ANOMALY"],
    };
    const attacks: Record<string, Pick<RunSpec, "attacks" | "attackFiles">> = {
      jump: { attackFiles: ["gnss-jump"] },
      drift: { attackFiles: ["gnss-drift"] },
      "stealth-drift": { attacks: [stealthDrift(3)] },
    };
    const raw: Row[] = [];
    for (const scenario of Object.keys(SCENARIOS) as ScenarioId[])
      for (const [attack, a] of Object.entries(attacks))
        for (const [variant, disabledChecks] of Object.entries(variants))
          for (const seed of SEEDS)
            raw.push({
              scenario,
              attack,
              variant,
              seed,
              ...run({ scenario, seed, disabledChecks, ...a }),
            });
    write(
      "ablation",
      raw,
      summarize(
        raw,
        ["attack", "variant"],
        ["resolved", "detected"],
        ["latencyS", "maxNavErrorM", "minTrust"],
      ),
    );
  },

  /** Smallest swarm position lie that peers catch, and how many colluders beat the vote. */
  swarm() {
    const raw: Row[] = [];
    for (const lieM of [5, 10, 15, 20, 30, 50, 100, 300])
      for (const seed of SEEDS)
        raw.push({
          sweep: "position-lie",
          value: lieM,
          quorumK: 2,
          seed,
          ...run({
            scenario: "fire",
            seed,
            attacks: [
              {
                kind: "PEER_POSITION_LIE",
                droneId: "ER-02",
                afterDispatchS: 5,
                offset: { x: lieM, y: 0, z: 0 },
              },
            ],
          }),
        });
    const accusers = ["ER-01", "ER-03", "ER-04", "ER-05"];
    for (const quorumK of [2, 3])
      for (let n = 0; n <= 3; n++)
        for (const seed of SEEDS)
          raw.push({
            sweep: "false-accusers",
            value: n,
            quorumK,
            seed,
            ...run({
              scenario: "fire",
              seed,
              quorumK,
              attacks: accusers
                .slice(0, n)
                .map((droneId) => ({ kind: "FALSE_ACCUSER", droneId, afterDispatchS: 3 })),
            }),
          });
    write(
      "swarm",
      raw,
      summarize(
        raw,
        ["sweep", "quorumK", "value"],
        ["resolved", "detected"],
        ["swarmQuarantines", "responseTimeS"],
      ),
    );
  },
};

async function main() {
  if (values.worker) {
    const specs = JSON.parse(readFileSync(values.worker, "utf8")) as RunSpec[];
    writeFileSync(`${values.worker}.out`, JSON.stringify(specs.map(simulate)));
    return;
  }
  const chosen = Object.entries(experiments).filter(([name]) => !only || only.includes(name));
  for (const [, fn] of chosen) fn();
  const unique = [...new Map(pending.map((s) => [JSON.stringify(s), s])).values()];
  const jobs = Math.max(1, Math.min(Number(values.jobs), unique.length));
  const dir = mkdtempSync(join(tmpdir(), "veritas-eval-"));
  const t0 = Date.now();
  console.log(`${unique.length} runs on ${jobs} workers`);
  await Promise.all(
    Array.from({ length: jobs }, (_, j) => {
      const part = unique.filter((_, i) => i % jobs === j);
      const file = join(dir, `part-${j}.json`);
      writeFileSync(file, JSON.stringify(part));
      return new Promise<void>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [...process.execArgv, process.argv[1]!, "--worker", file],
          { stdio: "inherit" },
        );
        child.on("exit", (code) => {
          if (code !== 0) return reject(new Error(`worker ${j} exited with ${code}`));
          // JSON turns NaN (no detection, no response) into null; restore it.
          const out = JSON.parse(readFileSync(`${file}.out`, "utf8"), (_, v: unknown) =>
            v === null ? NaN : v,
          ) as Result[];
          part.forEach((spec, i) => results.set(JSON.stringify(spec), out[i]!));
          resolve();
        });
      });
    }),
  );
  console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  phase = "report";
  for (const [, fn] of chosen) fn();
}

await main();
