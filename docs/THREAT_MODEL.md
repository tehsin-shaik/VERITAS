# Threat model

> Draft.

| Threat                                | Example                                  | Planned defence                                                    |
| ------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------ |
| Rogue drone joins the swarm           | Unenrolled node sends tasks or maps      | Per-drone keys, signed heartbeats, enrolment list                  |
| Forged or replayed telemetry/commands | Injected packets on the link             | Signatures, nonces, TTL, sequence numbers                          |
| GNSS spoofing                         | Position jumps or slowly drifts          | Physics limits, IMU/visual-odometry cross-check, peer range checks |
| Compromised but authenticated drone   | Valid signature, false pose              | Peer cross-checks, k-of-n quarantine vote                          |
| Misleading AI/vision output           | Model reports "area clear" during a fire | Cross-check against thermal and other sensors; human approval      |
| Communication loss                    | Degraded mesh                            | Local autonomy, safe fallback behaviour                            |
