# 0002: Advisory AI with a rule-based fallback

## Context

A model can explain sensor evidence and answer operator questions, but it can be slow, unavailable, wrong or manipulated. Emergency missions cannot wait for it, and a model must never be able to trigger actuation.

## Decision

- The AI runs in the gateway, outside the deterministic core, behind a hard deadline.
- Every output is validated against a zod schema and labelled LIVE or RULES with the fallback reason.
- Missing configuration, timeouts, provider errors and invalid output all return deterministic rule-based output.
- Suggested commands are only checked against the safety policy for display. Approval executes the scenario plan.
- Advice is logged as an `AI_ADVICE` event so the audit chain shows what the operator saw.

## Consequences

Missions behave identically with or without a model. Runs that receive live advice have extra audit events, so their audit heads differ from headless runs; the mission outcome does not. Comparing model quality is left to phase 6.
