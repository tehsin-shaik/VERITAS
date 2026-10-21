# Threat model

> "Status" says what exists in code today; all of it is simulation only.

| Threat                                | Example                                   | Defence                                                                          | Status                                                                                                                      |
| ------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Rogue drone joins the swarm           | Unenrolled node sends tasks or maps       | Per-drone keys, signed heartbeats, enrolment list                                | Per-drone Ed25519 keys and enrolment key ring; heartbeats planned                                                           |
| Forged or replayed telemetry/commands | Injected packets on the link              | Signatures, nonces, TTL, sequence numbers                                        | Implemented: signed telemetry with increasing sequence; commands checked for key, signature, freshness, nonce, role, policy |
| GNSS spoofing                         | Position jumps or slowly drifts           | Physics limits, IMU/visual-odometry cross-check, peer range checks               | Implemented: jump, VO+IMU divergence and C/N0 checks, GNSS isolation; peer range checks planned                             |
| Compromised but authenticated drone   | Valid signature, false pose               | Peer cross-checks, k-of-n quarantine vote                                        | Trust-based quarantine and reassignment implemented; peer votes planned                                                     |
| Misleading AI/vision output           | Model reports "area clear" during a fire  | Cross-check against thermal and other sensors; human approval                    | Advisory only: schema-checked, deadline, rule fallback, policy preview, human approval; vision cross-checks planned         |
| Unauthorised access to the gateway    | Another local page reads the event stream | Sessions on every read, expiring tokens, single-use stream tickets, origin check | Implemented; dev accounts have no passwords, so the gateway must stay on localhost                                          |
| Communication loss                    | Degraded mesh                             | Local autonomy, safe fallback behaviour                                          | Planned                                                                                                                     |

## Limits of the defences

- A valid signature proves who sent a message and that it was not changed. It does not prove the content is physically true; that is what the plausibility and cross-sensor checks are for.
- An attacker who spoofs GNSS, visual odometry and IMU consistently at the same time is not caught by the single-drone checks.
- Simulated keys are derived from the scenario seed so runs are reproducible. Real deployments need keys generated and stored on the device.
- The AI advisor can still be wrong while passing its schema. It cannot actuate anything, but an operator could be misled; that is why the plan, interlocks and policy result are shown next to the advice.
- Prompt injection through event text is reduced (facts are sent as JSON and marked as data) but not ruled out.
