# Threat model

> "Status" says what exists in code today; all of it is simulation or PX4 SITL only, never real hardware.

| Threat                                | Example                                   | Defence                                                                                                                       | Status                                                                                                                                           |
| ------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rogue drone joins the swarm           | Unenrolled node sends tasks or maps       | Per-drone keys, signed heartbeats, enrolment list                                                                             | Implemented (simulation): signed heartbeats checked against the enrolment key ring; unknown, borrowed or forged keys are rejected and never vote |
| Forged or replayed telemetry/commands | Injected packets on the link              | Signatures, nonces, TTL, sequence numbers                                                                                     | Implemented: signed telemetry with increasing sequence; commands checked for key, signature, freshness, nonce, role, policy                      |
| GNSS spoofing                         | Position jumps or slowly drifts           | Physics limits, IMU/visual-odometry cross-check, peer position checks                                                         | Implemented: jump, VO+IMU divergence and C/N0 checks, GNSS isolation, peer position checks                                                       |
| Compromised but authenticated drone   | Valid signature, false pose               | Peer cross-checks, k-of-n quarantine vote                                                                                     | Implemented (simulation): peer range, azimuth and elevation checks and a k-of-n vote, then quarantine and reassignment                           |
| False accusation by a drone           | Enrolled drone objects to honest peers    | Votes need k trusted accusers who outnumber vouchers; a drone outvoted alone against two peers is discredited and quarantined | Implemented (simulation)                                                                                                                         |
| Misleading AI/vision output           | Model reports "area clear" during a fire  | Cross-check against thermal and other sensors; human approval                                                                 | Advisory only: schema-checked, deadline, rule fallback, policy preview, human approval; vision cross-checks planned                              |
| Unauthorised access to the gateway    | Another local page reads the event stream | Sessions on every read, expiring tokens, single-use stream tickets, origin check                                              | Implemented; dev accounts have no passwords, so the gateway must stay on localhost                                                               |
| Communication loss                    | Degraded mesh                             | Local autonomy, safe fallback behaviour                                                                                       | Planned                                                                                                                                          |

## Limits of the defences

- A valid signature proves who sent a message and that it was not changed. It does not prove the content is physically true; that is what the plausibility and cross-sensor checks are for.
- An attacker who spoofs GNSS, visual odometry and IMU consistently at the same time is not caught by the single-drone checks.
- `quorumK` or more colluding drones can quarantine an honest drone, and a liar can stay below the radar if its lie is within the tolerance (15 m by default). Peer ranging and direction finding are simulated, not measured on radios.
- A false accuser that targets only one drone is never discredited. It cannot quarantine anyone on its own, but it keeps its vote.
- Discrediting lasts for the rest of the run.
- Simulated keys are derived from the scenario seed so runs are reproducible. Real deployments need keys generated and stored on the device.
- The AI advisor can still be wrong while passing its schema. It cannot actuate anything, but an operator could be misled; that is why the plan, interlocks and policy result are shown next to the advice.
- The MAVLink link to PX4 SITL is unsigned and on localhost. The bridge trusts PX4's reported position as the drone's true position; a compromised autopilot is out of scope. Only core decisions become PX4 commands, and the ROS 2 node is read-only.
- Prompt injection through event text is reduced (facts are sent as JSON and marked as data) but not ruled out.
