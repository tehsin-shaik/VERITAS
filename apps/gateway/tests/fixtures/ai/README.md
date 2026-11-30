# AI provider fixtures

Hand-written provider responses in the OpenAI chat-completions format, used by `ai.test.ts`.
They were not captured from a live model. Each one checks that the gateway either accepts a well-formed answer or falls back to the deterministic rule-based advisor.

| File                             | What it tests                                                    |
| -------------------------------- | ---------------------------------------------------------------- |
| `analysis-valid.json`            | A well-formed on-scene analysis that passes the schema           |
| `analysis-fenced.json`           | The same JSON wrapped in a Markdown code fence                   |
| `analysis-invalid-json.json`     | Content that is not valid JSON                                   |
| `analysis-schema-violation.json` | Valid JSON that does not match the analysis schema               |
| `analysis-unsafe.json`           | A suggested command that the safety policy must not pass through |
| `narrative-valid.json`           | A well-formed post-incident narrative                            |
| `not-a-completion.json`          | A body that is not a chat-completions response at all            |

The advisor only explains and recommends; whatever these responses say, policy checks and human approval decide what runs. See the root [README](../../../../../README.md#how-it-works).
