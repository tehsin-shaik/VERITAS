import type { Rng } from "../mission/rng.js";

/** One dense layer: out = act(W x + b). */
export interface Layer {
  w: number[][];
  b: number[];
}

/** A small fully connected autoencoder with tanh hidden layers and a linear output. */
export interface Autoencoder {
  layers: Layer[];
}

export function initAutoencoder(sizes: number[], rng: Rng): Autoencoder {
  const layers: Layer[] = [];
  for (let i = 0; i + 1 < sizes.length; i++) {
    const nIn = sizes[i]!;
    const nOut = sizes[i + 1]!;
    const limit = Math.sqrt(6 / (nIn + nOut));
    layers.push({
      w: Array.from({ length: nOut }, () =>
        Array.from({ length: nIn }, () => rng.range(-limit, limit)),
      ),
      b: new Array<number>(nOut).fill(0),
    });
  }
  return { layers };
}

/** Activations of every layer, input first. */
function forwardAll(model: Autoencoder, x: number[]): number[][] {
  const acts = [x];
  model.layers.forEach((layer, li) => {
    const input = acts[acts.length - 1]!;
    const last = li === model.layers.length - 1;
    acts.push(
      layer.w.map((row, j) => {
        let s = layer.b[j]!;
        for (let k = 0; k < row.length; k++) s += row[k]! * input[k]!;
        return last ? s : Math.tanh(s);
      }),
    );
  });
  return acts;
}

/** Mean squared reconstruction error of one input. */
export function reconstructionError(model: Autoencoder, x: number[]): number {
  const out = forwardAll(model, x)[model.layers.length]!;
  let e = 0;
  for (let i = 0; i < x.length; i++) e += (out[i]! - x[i]!) ** 2;
  return e / x.length;
}

export interface TrainOptions {
  epochs: number;
  batchSize: number;
  learningRate: number;
  onEpoch?: (epoch: number, loss: number) => void;
}

/** Adam on mean squared reconstruction error. Deterministic for a given rng. */
export function trainAutoencoder(
  model: Autoencoder,
  data: number[][],
  opts: TrainOptions,
  rng: Rng,
): void {
  const b1 = 0.9;
  const b2 = 0.999;
  const eps = 1e-8;
  const zeros = () =>
    model.layers.map((l) => ({
      w: l.w.map((row) => row.map(() => 0)),
      b: l.b.map(() => 0),
    }));
  const m = zeros();
  const v = zeros();
  let step = 0;
  const order = data.map((_, i) => i);
  for (let epoch = 0; epoch < opts.epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    let total = 0;
    for (let start = 0; start < order.length; start += opts.batchSize) {
      const batch = order.slice(start, start + opts.batchSize);
      const grad = zeros();
      for (const idx of batch) {
        const x = data[idx]!;
        const acts = forwardAll(model, x);
        const out = acts[acts.length - 1]!;
        let delta = out.map((o, k) => (2 * (o - x[k]!)) / x.length);
        total += out.reduce((s, o, k) => s + (o - x[k]!) ** 2, 0) / x.length;
        for (let li = model.layers.length - 1; li >= 0; li--) {
          const layer = model.layers[li]!;
          const input = acts[li]!;
          const g = grad[li]!;
          for (let j = 0; j < layer.w.length; j++) {
            g.b[j]! += delta[j]!;
            const gRow = g.w[j]!;
            for (let k = 0; k < input.length; k++) gRow[k]! += delta[j]! * input[k]!;
          }
          if (li === 0) break;
          delta = input.map((a, k) => {
            let s = 0;
            for (let j = 0; j < layer.w.length; j++) s += layer.w[j]![k]! * delta[j]!;
            return s * (1 - a * a);
          });
        }
      }
      step++;
      const lr = (opts.learningRate * Math.sqrt(1 - b2 ** step)) / (1 - b1 ** step);
      model.layers.forEach((layer, li) => {
        const update = (p: number[], gr: number[], mm: number[], vv: number[]) => {
          for (let k = 0; k < p.length; k++) {
            const gk = gr[k]! / batch.length;
            mm[k] = b1 * mm[k]! + (1 - b1) * gk;
            vv[k] = b2 * vv[k]! + (1 - b2) * gk * gk;
            p[k] = p[k]! - (lr * mm[k]!) / (Math.sqrt(vv[k]!) + eps);
          }
        };
        layer.w.forEach((row, j) => update(row, grad[li]!.w[j]!, m[li]!.w[j]!, v[li]!.w[j]!));
        update(layer.b, grad[li]!.b, m[li]!.b, v[li]!.b);
      });
    }
    opts.onEpoch?.(epoch, total / order.length);
  }
}
