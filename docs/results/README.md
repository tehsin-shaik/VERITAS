# Evaluation results

Everything here is simulation output. Nothing comes from real hardware.

<p align="center">
  <img src="figures/detectors.svg" alt="Learned vs rule-based detectors against a stealthy GNSS spoofer" width="100%">
</p>

<table>
  <tr>
    <td width="50%"><img src="figures/heldout.svg" alt="Held-out scenario results"><br><sub><b>Held-out scenario</b> (<code>heldout.csv</code>): clean false alarms and slow-drift completion, trained on two scenarios and tested on the third.</sub></td>
    <td width="50%"><img src="figures/ablation.svg" alt="Ablation of rule checks"><br><sub><b>Ablation</b> (<code>ablation.csv</code>): one rule check turned off at a time, against GNSS jump, drift and stealthy drift.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="figures/swarm.svg" alt="Swarm trust results"><br><sub><b>Swarm</b> (<code>swarm.csv</code>): position-lie size vs detection, and colluding false accusers for k = 2 and 3.</sub></td>
    <td width="50%"><img src="figures/llm-attack.svg" alt="LLM advisor under attack"><br><sub><b>LLM advisor</b> (<code>llm-attack.csv</code>): spoofed telemetry and prompt injection, per model and condition.</sub></td>
  </tr>
</table>

The top figure (<code>detectors.csv</code>) compares no detection, rules, learned and hybrid detectors as the stealthy drift rate changes, with ideal and realistic backup sensors. PDF versions of every figure sit next to the SVGs in [`figures/`](figures). Every number quoted in the report is listed in [`claims.csv`](claims.csv) and rechecked by `python3 scripts/check_claims.py`; [`REPRODUCE.md`](REPRODUCE.md) gives the commit and commands.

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
