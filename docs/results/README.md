# Evaluation results

Everything here is simulation output. Nothing comes from real hardware.

| File             | What it is                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| `baseline.csv`   | 3 scenarios × 6 attack conditions × defences on/off                                                      |
| `detectors.csv`  | No detection, rules, learned and hybrid detectors × stealthy drift rate × ideal/realistic backup sensors |
| `ablation.csv`   | One rule check turned off at a time, against jump, drift and stealthy drift                              |
| `swarm.csv`      | Swarm position-lie size, and colluding false accusers for k = 2 and 3                                    |
| `llm-attack.csv` | LLM advisor under spoofing and prompt injection, per model and condition                                 |
| `raw/`           | One row per run; any row can be re-run with `pnpm sim` from its scenario and seed                        |
| `figures/`       | SVG and PDF charts drawn from the CSVs                                                                   |

Rates come with Wilson 95% intervals (`…Lo`, `…Hi`); means come with a 95% half-width (`…Ci`). Latency is in seconds from the attack start, and navigation error is in metres.

To regenerate:

```bash
pnpm eval                          # all CSVs, seeds 1-30 (about 30 min on 4 cores)
python3 scripts/plot_results.py    # figures and llm-attack.csv (needs matplotlib)
EDR_AI_BASE_URL=... EDR_AI_MODEL=... EDR_AI_API_KEY=... pnpm ai:attack-eval --repeats 5
```

The LLM results depend on a hosted model, so a rerun will not give exactly the same text.
