# Working on this repo

- Safety-relevant decisions (trust, quarantine, policy, command verification) live in `packages/core` as deterministic, tested code. AI output only explains and recommends.
- Signing keys never live in the browser.
- Every run must be reproducible from a scenario file and a seed.
- The UI shows only what is in the event log.
- In docs, say exactly what was validated and how (simulated vs real hardware).
- Commit titles use Conventional Commits: `feat: ...`, `fix: ...`, `docs: ...`, `chore: ...`.

## Commands

- `pnpm install`
- `pnpm check` runs lint, format check, typecheck and tests; it must pass before every commit.
