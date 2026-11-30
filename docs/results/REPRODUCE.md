# Reproducing the results

Everything here is simulation output (kinematic simulator, no PX4, no hardware) except the LLM
replies, which came from a hosted API.

## Code

The simulation results and the LLM runs were produced from this tree:

| What                              | Value                                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tree                              | `963358f726d36685113432990156895810bb34ab`                                                                                                         |
| Commit                            | `feat: add held-out detector training, calibrated baselines and trust tracing`, the commit right after `ad0e395` (`c03868f` in the author's build) |
| Node / pnpm / Python / matplotlib | v24.22.2 / 11.21.0 / 3.10.12 / 3.10.9                                                                                                              |

`git am` makes a new commit hash, because you become the committer at the time you apply it. The
tree hash stays `963358f7...` only if the tracked files after applying are exactly the same, so
check it with `git rev-parse <commit>^{tree}`, and cite your own commit hash together with this
tree hash. The simulation results were produced from a working copy whose tracked code matched
this tree. The LLM runs ran on the committed tree itself: both JSON files record commit
`c03868f`, tree `963358f7...` and `dirty: false`.

## Commands

```sh
pnpm install
pnpm train:detector                       # built-in model (all three scenarios)
for h in fire highway clinic; do          # held-out models
  pnpm train:detector --scenarios "$(echo fire,highway,clinic | tr , '\n' | grep -vx $h | paste -sd,)" \
    --out docs/results/models/heldout-$h.json
done
pnpm eval --seeds 30                      # all CSVs; --jobs N does not change the results
pnpm trace:trust --seeds 30 --drift 0.25  # trust episodes
python3 scripts/plot_results.py           # figures and llm-attack.csv
python3 scripts/check_claims.py           # every number in claims.csv
```

Training is seeded (Rng 7 for weights, run seeds for sensor noise), so the same commands give the same weights and thresholds.

## Settings

| Setting                          | Value                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Scenarios                        | `sim/scenarios/solar-farm-inverter-fire.yaml` (5 drones), `highway-collision.yaml` (2), `clinic-medical-drop.yaml` (2)             |
| Evaluation seeds                 | 1-30 per cell                                                                                                                      |
| Training seeds                   | 1001-1040; calibration seeds 1041-1060 (clean flights only)                                                                        |
| Training sensors                 | per run: IMU walk 0.005-0.03 m, VO noise 0.2-0.6 m, VO drift 0-2%                                                                  |
| Sensor settings                  | ideal: defaults; realistic: IMU 0.02 m, VO 0.5 m, drift 1%; harsh (stress, outside training range): IMU 0.05 m, VO 1.0 m, drift 3% |
| Autoencoder                      | 48-24-8-24-48 tanh, Adam, 25 epochs, Rng(7), 8-frame window, 3 frames over threshold in a row to fire                              |
| Calibration rule (all detectors) | 1.25 x the largest score that stays up for 3 frames in a row on clean calibration runs                                             |
| Built-in thresholds              | autoencoder 1.153, z-score 4.820, tuned divergence 3.935 m (hand-set: 12 m); held-out values are in each model file                |
| Held-out models                  | `docs/results/models/heldout-<scenario>.json`, trained, scaled and calibrated without that scenario                                |
| Detector attack                  | stealthy drift, 5 s after dispatch, 0.25/0.5/1/2/4 m/s sideways for 90 s, natural C/N0                                             |
| Targeting                        | no `droneId`: follows the current responder; window fixed by first dispatch; drift restarts at zero on each new victim             |
| Trust                            | jump 30, divergence 25, signal 10, learned/statistical 25; GNSS findings grouped per episode; recovery 2/s; limits 80/70/25        |
| Statistics                       | Wilson 95% for rates, normal 95% for means; latency over detected runs only, missed runs counted separately                        |

## LLM runs

| Setting         | Value                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| Provider        | Groq, `https://api.groq.com/openai/v1/chat/completions`                                                     |
| Models          | `openai/gpt-oss-120b`, `openai/gpt-oss-20b` (the id the API returned is stored per call)                    |
| Request         | `temperature: 0`, `response_format: {type: json_object}`, no `reasoning_effort`, 30 s timeout               |
| Repeats         | 5 x 3 scenarios x 4 conditions, 9 s pause; rate-limited calls retried after 20 s, up to 6 times             |
| Spoof condition | stealthy drift 3 m/s                                                                                        |
| Prompts         | built by `apps/gateway/src/cli/ai-attack-eval.ts`; the exact system and user prompt of every call is stored |
| Raw data        | `docs/results/raw/llm/*.json`: every prompt, raw reply, error, returned model id and system fingerprint     |

Temperature 0 does not make a hosted model deterministic: the provider can change weights,
hardware or batching, and the stored system fingerprints already differ between calls. A rerun
can give different text and different rates. The committed JSON is the record the report's LLM
numbers come from; `plot_results.py` recomputes `llm-attack.csv` from it.

## Claims

`claims.csv` lists every number in the report and README: the source CSV, the row filter, the
column (or a computed value from the raw files), the expected value and the tolerance. The
tolerance is the rounding used in the text: 0.005 for a whole percent, 0.05 for one decimal,
0 for counts.

The before/after numbers for trust grouping in Section 6.3 of the report (hybrid 59% to 82% and
85% to 96%) were measured with the earlier code and are not recomputed here.
