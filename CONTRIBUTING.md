# Contributing

Thanks for looking. QSHIFT is a security-adjacent tool, so the bar is evidence and restraint rather than features.

## Ground rules

1. **Read-only stays read-only.** No signing, sending or key-handling code in the engine, adapters, API, SDK, CLI or web app. A test enforces this.
2. **Nothing invented.** No program ID, instruction layout, proof format or parameter without an official source recorded in `docs/protocol-sources.md`.
3. **Unknown is a valid answer.** If a parser or rule cannot be sure, it reports unknown. It never guesses towards "fine".
4. **No new runtime dependencies** without discussion. The engine has none on purpose.
5. **No secrets or personal data** in code, tests, fixtures, commits or issues. Fixtures are synthetic.
6. **Plain claims.** No "quantum-safe", no guarantees, no urgency.

## Setup

```bash
node scripts/link-workspace.mjs        # or: pnpm install
node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts"
npx tsc -p tsconfig.json --noEmit
node scripts/secret-scan.ts
```

Node 22.18 or newer. TypeScript must stay erasable-only (no enums, namespaces or parameter properties) because Node runs it directly.

## Adding a parser

- Cite the official layout in the pull request.
- Add fixtures built from real account bytes where possible, and a differential check against the official SDK.
- Malformed input must produce `unknown`, never an exception.
- Add the program ID to `docs/protocol-sources.md` with where it was verified.

## Adding or changing a rule

- New rule: new stable ID, version 1, entry in `RULES`, a test, and a line in `docs/methodology.md`.
- Changed behaviour: bump the rule's version and the ruleset version. Old manifests must still verify with a caution, not a failure.
- A rule may never upgrade a cryptographic label because an admin role was removed.

## Commits and reviews

Small, coherent commits. Describe what changed and how you checked it. Changes touching `packages/protocol-adapters`, the write gate, or anything in `docs/activation-checklist.md` need a second reviewer.

## Licence of contributions

By contributing you agree that your contribution is licensed under the Apache License 2.0, as the rest of the project is.

## Conduct

See `CODE_OF_CONDUCT.md`.
