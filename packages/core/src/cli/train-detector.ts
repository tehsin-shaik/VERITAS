import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Scenario } from "@edr/protocol";
import { initAutoencoder, reconstructionError, trainAutoencoder } from "../learn/autoencoder.js";
import { collectFrames, randomSensorModel, windowsOf } from "../learn/data.js";
import { GNSS_THRESHOLDS } from "../detectors/gnss.js";
import {
  FRAME_FEATURES,
  LEARNED_WINDOW,
  scaleInput,
  statScore,
  type LearnedModel,
} from "../detectors/learned.js";
import { horizontalDist } from "../mission/vec.js";
import { Rng } from "../mission/rng.js";
import { loadScenarioFile } from "../mission/scenario-loader.js";

const ALL_SCENARIOS: Record<string, string> = {
  fire: "sim/scenarios/solar-farm-inverter-fire.yaml",
  highway: "sim/scenarios/highway-collision.yaml",
  clinic: "sim/scenarios/clinic-medical-drop.yaml",
};
/** Seed ranges kept apart from the evaluation seeds (1-999). */
const TRAIN_SEEDS = [1001, 1040];
const CALIBRATION_SEEDS = [1041, 1060];
const PERSIST = 3;
const MARGIN = 1.25;

const { values } = parseArgs({
  options: {
    epochs: { type: "string", default: "25" },
    /** Scenario ids to train and calibrate on; leave one out for a held-out test. */
    scenarios: { type: "string", default: "fire,highway,clinic" },
    out: {
      type: "string",
      default: fileURLToPath(new URL("../detectors/learned-model.ts", import.meta.url)),
    },
  },
});
const SCENARIO_IDS = values.scenarios.split(",");
const SCENARIOS = SCENARIO_IDS.map((id) => {
  const file = ALL_SCENARIOS[id];
  if (!file) throw new Error(`unknown scenario ${id}`);
  return file;
});

function cleanRuns(from: number, to: number): Scenario[] {
  const runs: Scenario[] = [];
  for (const file of SCENARIOS) {
    const base = loadScenarioFile(file);
    for (let seed = from; seed <= to; seed++) {
      runs.push({ ...base, seed, sensorModel: randomSensorModel(new Rng(seed).fork("sensors")) });
    }
  }
  return runs;
}

const train: number[][] = [];
for (const run of cleanRuns(TRAIN_SEEDS[0]!, TRAIN_SEEDS[1]!)) {
  for (const frames of collectFrames(run).values()) train.push(...windowsOf(frames, 4));
}
const dim = LEARNED_WINDOW * FRAME_FEATURES;
const mean = Array.from(
  { length: dim },
  (_, i) => train.reduce((s, x) => s + x[i]!, 0) / train.length,
);
const std = mean.map((m, i) =>
  Math.max(1e-3, Math.sqrt(train.reduce((s, x) => s + (x[i]! - m) ** 2, 0) / train.length)),
);
const scaled = train.map((x) => scaleInput({ mean, std }, x));

const rng = new Rng(7);
const net = initAutoencoder([dim, 24, 8, 24, dim], rng.fork("init"));
let finalLoss = 0;
trainAutoencoder(
  net,
  scaled,
  {
    epochs: Number(values.epochs),
    batchSize: 64,
    learningRate: 1e-3,
    onEpoch: (e, loss) => {
      finalLoss = loss;
      console.log(`epoch ${e + 1}  loss ${loss.toFixed(4)}`);
    },
  },
  rng.fork("shuffle"),
);

/** Largest score that stays up for `persist` steps in a row. */
const worstPersisted = (scores: number[], persist: number) => {
  let w = 0;
  for (let i = persist - 1; i < scores.length; i++)
    w = Math.max(w, Math.min(...scores.slice(i - persist + 1, i + 1)));
  return w;
};

// Every alarm level uses the same rule: the worst persisted score on clean calibration runs
// (other seeds, same scenarios as training), times MARGIN.
let worst = 0;
let worstStat = 0;
let worstGap = 0;
let calibrationWindows = 0;
for (const run of cleanRuns(CALIBRATION_SEEDS[0]!, CALIBRATION_SEEDS[1]!)) {
  for (const frames of collectFrames(run).values()) {
    const windows = windowsOf(frames);
    const scores = windows.map((x) => reconstructionError(net, scaleInput({ mean, std }, x)));
    calibrationWindows += scores.length;
    worst = Math.max(worst, worstPersisted(scores, PERSIST));
    worstStat = Math.max(
      worstStat,
      worstPersisted(
        windows.map((x) => statScore({ mean, std }, x)),
        PERSIST,
      ),
    );
    const gaps = frames.map((f) =>
      Math.min(horizontalDist(f.gnss, f.vo), horizontalDist(f.gnss, f.imu)),
    );
    worstGap = Math.max(worstGap, worstPersisted(gaps, GNSS_THRESHOLDS.divergenceFrames));
  }
}

const round = (v: number) => Number(v.toPrecision(6));
const model: LearnedModel = {
  mean: mean.map(round),
  std: std.map(round),
  net: { layers: net.layers.map((l) => ({ w: l.w.map((r) => r.map(round)), b: l.b.map(round) })) },
  threshold: round(worst * MARGIN),
  persistFrames: PERSIST,
  statThreshold: round(worstStat * MARGIN),
  divergenceM: round(worstGap * MARGIN),
  meta: {
    scenarios: SCENARIO_IDS.join(","),
    architecture: `${dim}-24-8-24-${dim} tanh autoencoder`,
    trainWindows: train.length,
    trainSeeds: `${TRAIN_SEEDS[0]}-${TRAIN_SEEDS[1]}`,
    calibrationSeeds: `${CALIBRATION_SEEDS[0]}-${CALIBRATION_SEEDS[1]}`,
    calibrationWindows,
    epochs: Number(values.epochs),
    finalLoss: round(finalLoss),
  },
};
writeFileSync(
  values.out,
  values.out.endsWith(".json")
    ? `${JSON.stringify(model)}\n`
    : `// Generated by \`pnpm train:detector\`. Do not edit by hand.\nimport type { LearnedModel } from "./learned.js";\n\nexport const LEARNED_MODEL: LearnedModel = ${JSON.stringify(model)};\n`,
);
console.log(`threshold ${model.threshold} (worst clean ${round(worst)}), wrote ${values.out}`);
