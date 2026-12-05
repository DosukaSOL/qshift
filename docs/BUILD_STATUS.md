# Build status

**As of:** 5 December 2026 · engine 0.1.0 · ruleset 2026.12.0 · capability manifest 2026-12-05.1

This is the completion report for the first build. It is written to be checked, not to impress. "Tested" means a test in this repository exercises it and passed on the date above; nothing here has been run against a live Solana RPC, and nothing has had an independent security review.

## Environment the build ran in

| | |
| --- | --- |
| Repository at start | Empty (new repository) |
| Toolchain | Node 22.23.5, TypeScript 7.0.2 (typecheck), pnpm 10.28.0, PostgreSQL 16.15, Chromium via Playwright 1.63 |
| Package installs | **Not possible** (no registry access). The product therefore has zero runtime dependencies and runs TypeScript with Node's built-in type stripping. |
| Outbound network from the build shell | **Blocked** for Solana RPC and GitHub. Public pages were read through a separate fetch tool. |
| Consequence | Live RPC smoke tests could not be run. Every scan test uses synthetic fixtures. |

## Verification run

| Command | Result |
| --- | --- |
| `node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts"` | 57 tests, 57 passed, 0 failed |
| `tsc -p tsconfig.json --noEmit` (strict; TypeScript 7.0.2 and 6.0.3) | 0 errors |
| `node scripts/secret-scan.ts` | nothing found |
| `psql -f infra/migrations/0001_init.sql` on PostgreSQL 16 | applied cleanly, 16 tables |
| Browser pass (Chromium, 1360×900 and 390×844, light and dark) over home, scan report, wallet, verify, migrate, pulse, launch, developers and an invalid-input case | no console errors, no failed requests, no horizontal overflow |

| GitHub Actions `ci` on the pushed commit | tests, secret scan and typecheck — see the Actions tab for the latest run |

Not run: lint (no linter installed), `pnpm audit` / dependency scan (no registry access from the build shell; there are no runtime dependencies), automated accessibility audit (axe is not installed), load tests.

## Modules

Status words: **implemented and tested** / **implemented, untested** / **partial** / **blocked** / **not started**.

### Scan — implemented and tested on fixtures; untested against live RPC

- `packages/core/src/parsers.ts` — SPL Token mint, token account, multisig; Token-2022 TLV with 26 recognised extension types (15 decoded for authorities and fields, 11 recognised as flags); upgradeable loader (program, program data, buffer); BPF loader 1 and 2; stake accounts; Metaplex metadata; system accounts with on-curve / off-curve classification.
- `packages/core/src/acquire.ts` — bounded breadth-first acquisition, wallet token inventory, optional stake inventory, slot-drift recording, partial results on provider failure.
- `packages/core/src/evaluate.ts`, `packages/rules/src/index.ts` — 31 versioned rules, deterministic output.
- `packages/solana-adapters/src/index.ts` — JSON-RPC adapter. **Tested only against stubbed responses.**
- Acceptance criteria from the handoff, each covered by a test in `packages/core/test/scan.test.ts`: revoked and active authorities; Token-2022 permanent delegate discovered; malformed accounts do not crash (plus a 3,000-case fuzz); failed RPC gives a partial report; clusters stay isolated; identical inputs give identical reports; no signer prompt (source scan for signing and sending code).

Known gaps: Loader v4 is reported as unknown. `ConfidentialMintBurn` (extension 24) is reported as not decoded. Governance and multisig programs (Squads, SPL Governance), liquidity pools, vesting and launchpad adapters are **not started**: program-controlled authorities are reported as "program-controlled, controller unknown". Compressed assets, NFTs beyond the Metaplex metadata account, historical snapshot comparison, watchlists and share images are **not started**.

### Verify — implemented and tested

- `packages/core/src/manifest.ts` — manifest build, structural validation, digest (RFC 8785 restricted to integers, SHA-256 via WebCrypto), per-snapshot hash check, rule replay, capability provenance check, staleness, live comparison.
- Runs in the browser (`/verify`) using the same engine files, and in the CLI.
- Tests: tampered manifest fails; re-digested forgery fails replay; edited snapshot bytes fail; stale report marked; changed authority shows in live comparison; wrong genesis refused.

**Not started:** signed attestations, project profile claims by wallet challenge, badges and embeddable widgets, multi-provider disagreement checks. The `verified_project_claims` table exists in the schema only. The acceptance items "unauthorized ownership claim fails" and "changed authority invalidates a current-condition badge" are therefore **not met**.

### Pulse — partial

- Capability manifest, sources and milestones: `packages/protocol-adapters/src/index.ts`; view at `/pulse`. **Implemented and tested.**
- Aggregation rules (idempotent replay, rollback, no percentage without a denominator): `packages/core/src/pulse.ts`. **Implemented and tested** on synthetic events.
- Registry indexing, time series, exports, watchlists: **blocked** on the registry existing. Metrics are served as `not-available`.
- Observed account or authority statistics: **not started**.

### Migrate — planner implemented and tested; writes blocked

- `packages/tx-planner/src/index.ts` (`buildMigrationPlan`), view at `/migrate`, endpoint `POST /v1/migration/plans`.
- Registry adapter contract and the unavailable adapter: `packages/protocol-adapters/src/index.ts`. Every operation returns `unsupported` on every cluster. The mock adapter (`packages/test-fixtures`) cannot be constructed for mainnet-beta, devnet or testnet.
- **Not started:** Wallet Standard connection, fee and rent estimates, localnet rehearsal. **Blocked:** intent building, simulation, signing, receipts — no official interface is published.
- Acceptance: "unsupported cluster refuses writes" and "mock mode cannot leak into production" are tested. The items about previews, simulation, resumption and receipts apply to a write path that does not exist; only the mock's receipt check (wrong cluster, stale state) is tested.

### API and SDK — implemented and tested locally

- `apps/api/src/app.ts`, `openapi.ts`, `static.ts`, `main.ts`; `packages/sdk/src/index.ts`.
- Tests: typed errors for invalid input, quota enforcement, OpenAPI document matches served routes, API output reproduces core output, no addresses in logs, path traversal refused, fixture mode refused in production.
- **Partial:** scans are synchronous with a short in-memory cache; there is no async job status. Reports are held in memory (500 most recent) — PostgreSQL persistence is **not wired** although the schema exists and applies. OpenAPI response bodies are typed as generic objects; the precise contracts are the TypeScript types in `packages/schemas`.
- **Not started:** API keys and quotas per key, usage metering, webhooks (endpoint returns 501), Telegram and Discord bots, partner adapters. No partnership or live integration exists or is claimed.

### Launch — validator implemented and tested; no transactions

- `validateLaunchConfig` in `packages/tx-planner/src/index.ts`, view at `/launch`, CLI `launch-check`.
- Tests: invalid configuration rejected; revocation requires acknowledgement by name; permanent delegate is off unless acknowledged; u64 overflow detected with integer arithmetic.
- **Not started:** transaction building, devnet creation and rescan, vesting and liquidity integrations, fee and rent estimates. `executable` is always `false`.

### Wallet — watch-only only

- `/wallet` shows a read-only inventory. `apps/wallet-extension/src/signers.ts` is a gate that makes every mode except watch-only unselectable, with tests.
- **Not started:** the extension itself, Wallet Standard, transaction decoding, key storage, backup, any signing. No key-handling code exists in this repository.

### Brand — implemented

- `brand/` — four Higgsfield concepts, the chosen mark, lockups, monochrome and on-dark variants, favicon, app icon, avatar, banner, social preview, PNG exports, and the build script. Usage guide in `brand/README.md`.
- Trademark clearance has **not** been done; a quick search found similarly named companies (see the brand guide).

### Infrastructure and operations — partial

- `infra/migrations/0001_init.sql` — applied on PostgreSQL 16 in this build; not used by the running API.
- `infra/docker-compose.yml` — **untested** (never executed). `.github/workflows/ci.yml` runs on GitHub.
- **Not started:** metrics and tracing, status page, backups and restore test, runbook, SBOM, release signing, load tests.

## Actual versus demo data

- Production paths read real RPC data when a provider is reachable. No production view substitutes fixture data.
- Fixture mode (`QSHIFT_FIXTURE_MODE=1`) adds a `localnet` cluster backed by synthetic accounts, shows a persistent banner, marks each report as synthetic, and refuses to start when `NODE_ENV=production`.
- All screenshots in this repository are from fixture mode.

## Known defects and limitations

1. **Never run against a live cluster.** Layout decoders follow the published layouts and pass self-consistent fixtures, but the fixtures were written by the same author as the decoders. They have not been differentially tested against the official SDKs. Treat live output as unverified until the first smoke test.
2. Genesis hashes for mainnet-beta, devnet and testnet are compiled in from public knowledge and were not re-fetched here. A wrong value fails closed (`cluster-mismatch`), it cannot mislabel a cluster.
3. Lamport balances above 2^53 (about 9 million SOL) lose precision when a JSON-RPC response is parsed.
4. No `pnpm-lock.yaml`: it cannot be generated without registry access. The two dev dependencies (TypeScript 6.0.3, Node types 26.6.3) are pinned to exact versions in `package.json` and in CI, but their integrity hashes are not locked until someone runs `pnpm install` online.
5. Serving the web app relies on Node's `stripTypeScriptTypes`, which prints an experimental warning. A bundling step is the long-term answer.
6. Rate limiting and the report store are per-process and in memory.
7. Wallet inventory stake discovery uses `getProgramAccounts`, which many public providers refuse; the failure is recorded as incomplete coverage.

## External credentials and decisions required from the owner

| Need | Why |
| --- | --- |
| An RPC provider endpoint (or confirmation that public endpoints are acceptable) | First live smoke test and any hosted deployment |
| Licence decision | Apache-2.0 is proposed; nothing is published until confirmed |
| Trademark and naming check | Not done |
| Independent security reviewer | Required before any write-capable feature; a human requirement |
| Hosting, domain, PostgreSQL | Deployment |

## Security gates remaining

- Independent review of the engine and API before a public launch is recommended, and **required** before any write path.
- Everything in `docs/activation-checklist.md` before registry writes.
- A separate threat model, external audit and sign-off before any wallet key handling.

## Next highest-value tasks

1. Run the CLI against mainnet and devnet for a set of well-known mints, wallets and programs, and compare with the official explorer and SDK output (differential test). Record real account bytes as fixtures.
2. Generate the lockfile and let CI run.
3. Wire PostgreSQL persistence for manifests and add async scan jobs.
4. Add verified parsers for the common multisig and governance programs, so program-controlled authorities resolve to their signers.
5. Project claims by wallet challenge and current-condition badges (Verify).
6. Historical snapshots and watchlists.
7. Track the registry specification; implement the read adapter the day it is published and verified.
