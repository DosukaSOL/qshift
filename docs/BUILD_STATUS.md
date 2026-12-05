# Build status

**As of:** 5 December 2026 · engine 0.2.1 · ruleset 2026.12.0 · capability manifest 2026-12-05.1

This is the completion report for the first build. It is written to be checked, not to impress. "Tested" means a test in this repository exercises it and passed on the date above. Live coverage is limited to the six-account smoke test described below, and nothing has had an independent security review.

## Third iteration (handoff V3 expansion), same day

Status of every V3 requirement is in [`EXPANSION_STATUS.md`](EXPANSION_STATUS.md). Added and tested: control-path model, Compare, Blast Radius, Lab and a browser-local Watch; API routes and CLI commands for them; committed lockfile, pinned actions, SBOM and audit in CI. Suite: 83 tests. Not started: hosted persistence and background monitoring, protocol decoders beyond naming, Trace, Project, Guard, Sentinel.

## Second iteration (audit remediation), same day

The first build was audited against commit `d4e5b03`. The findings, their reproduction on that commit, the fixes and what remains are in [`AUDIT_REMEDIATION.md`](../AUDIT_REMEDIATION.md). In short:

- All 14 P0 findings fixed with regression tests that fail on the baseline. QS-010 (lockfile, SHA-pinned actions, SBOM) was closed in the third iteration by generating the lockfile inside GitHub Actions.
- Suite: 75 tests, 75 pass. Typecheck clean. Secret scan clean. Browser test passes, including a four-size × two-theme layout matrix.
- Live, in GitHub Actions on commit `e48b858`: smoke test 7 of 7; new differential test 84 comparisons against the RPC node's own decoder and replayed scans, 0 mismatches, 1 step skipped (provider refused a discovery method).
- The site now leads every result with a plain verdict and status symbols; the technical report sits under "Technical details". Wallet results can check each token held.
- Engine version is 0.2.1 because evaluation output changed (coverage semantics). Reports made by 0.1.0 verify as "inconclusive", not "failed".
- Pump.fun, PumpSwap, Raydium (AMM v4, CPMM, CLMM) and Squads v4 are named when they own an account, from sourced addresses; nothing about them is decoded. Not started: parsers for those programs, Meteora, SPL Governance, Loader v4, hosted API persistence, Pulse statistics. Not tested live: a large real portfolio, stake accounts, testnet.

The sections below describe the first build and are kept for the record; where they differ from the list above, the list above is current.

## Environment the build ran in

| | |
| --- | --- |
| Repository at start | Empty (new repository) |
| Toolchain | Node 22.23.5, TypeScript 7.0.2 (typecheck), pnpm 10.28.0, PostgreSQL 16.15, Chromium via Playwright 1.63 |
| Package installs | **Not possible** (no registry access). The product therefore has zero runtime dependencies and runs TypeScript with Node's built-in type stripping. |
| Outbound network from the build shell | **Blocked** for Solana RPC and GitHub. Public pages were read through a separate fetch tool. |
| Consequence | Live RPC reads could not be made from the build shell. They were run instead on GitHub Actions, which has network access (`scripts/live-smoke.ts`). |

## Verification run

| Command | Result |
| --- | --- |
| `node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts"` | 58 tests, 58 passed, 0 failed (locally and on GitHub Actions) |
| `tsc -p tsconfig.json --noEmit` (strict; TypeScript 7.0.2 and 6.0.3) | 0 errors |
| `node scripts/secret-scan.ts` | nothing found |
| `psql -f infra/migrations/0001_init.sql` on PostgreSQL 16 | applied cleanly, 16 tables |
| Browser pass (Chromium, 1360×900 and 390×844, light and dark) over home, scan report, wallet, verify, migrate, pulse, launch, developers and an invalid-input case | no console errors, no failed requests, no horizontal overflow |

| GitHub Actions `ci` / `check` on commit `247e8f0` | tests, secret scan and typecheck passed |
| GitHub Actions `ci` / `live-smoke` on commit `247e8f0` (5 Dec 2026) | 6 of 6 expectations met against public RPC — see below |

Not run: lint (no linter installed), `pnpm audit` / dependency scan (no registry access from the build shell; there are no runtime dependencies), automated accessibility audit (axe is not installed), load tests.

## Live smoke test

`scripts/live-smoke.ts` scans long-standing public accounts through the public RPC endpoints, checks the result against public facts, and verifies each manifest by local replay. Result of the run on commit `247e8f0`:

| Cluster | Account | Engine reported | Expectation |
| --- | --- | --- | --- |
| mainnet-beta | USDC mint | SPL Token mint, 6 decimals, active mint and freeze authority, a token multisig in the graph, Metaplex metadata resolved, 16 accounts, coverage complete | met |
| mainnet-beta | Wrapped SOL mint | Mint, 9 decimals, no mint or freeze authority, metadata resolved | met |
| mainnet-beta | SPL Token program | Upgradeable loader, upgrade authority removed | met |
| mainnet-beta | Token-2022 program | Upgradeable loader, upgrade authority is an off-curve address (label: unknown) | met |
| mainnet-beta | PayPal USD mint | Token-2022 mint; eight extensions decoded cleanly: MintCloseAuthority, PermanentDelegate, TransferFeeConfig, ConfidentialTransferMint, ConfidentialTransferFeeConfig, TransferHook, MetadataPointer, TokenMetadata | met (added after the first run) |
| mainnet-beta | System Program | Native program | met |
| devnet | SPL Token program | Upgradeable loader, upgrade authority removed | met |

What this establishes: the genesis hashes for mainnet-beta and devnet are right, the RPC adapter works against a real provider, PDA derivation finds real metadata accounts, and the mint, multisig, metadata and loader decoders agree with public facts for these accounts.

What it does not establish: token accounts, wallet inventory and stake accounts have **not** been read live, and only one Token-2022 mint has. Testnet has not been read. Seven accounts are a smoke test, not a differential test against the official SDKs.

The first live run found two things, both fixed in `247e8f0`:

1. **Defect:** every upgradeable program was reported with incomplete coverage, because real program data accounts are far larger than the per-account byte bound. Only their 45-byte header is read, so truncation there no longer counts. A regression test covers it.
2. **Wrong assumption in the test, not the engine:** the SPL Token program on mainnet now sits under the upgradeable loader with no upgrade authority, not under BPF loader 2. The engine reported what the chain says.

## Modules

Status words: **implemented and tested** / **implemented, untested** / **partial** / **blocked** / **not started**.

### Scan — implemented and tested; live smoke test passed for a subset

- `packages/core/src/parsers.ts` — SPL Token mint, token account, multisig; Token-2022 TLV with 26 recognised extension types (15 decoded for authorities and fields, 11 recognised as flags); upgradeable loader (program, program data, buffer); BPF loader 1 and 2; stake accounts; Metaplex metadata; system accounts with on-curve / off-curve classification.
- `packages/core/src/acquire.ts` — bounded breadth-first acquisition, wallet token inventory, optional stake inventory, slot-drift recording, partial results on provider failure.
- `packages/core/src/evaluate.ts`, `packages/rules/src/index.ts` — 31 versioned rules, deterministic output.
- `packages/solana-adapters/src/index.ts` — JSON-RPC adapter. Tested against stubbed responses and, in the live smoke test, against the public mainnet-beta and devnet endpoints. `getTokenAccountsByOwner` and `getProgramAccounts` have **not** been exercised live.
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

### Website — implemented, deployed, checked in a real browser

- `scripts/build-site.ts` builds a static site into `dist/site`: the interface plus the engine as plain ES modules (types stripped, no bundler). `apps/web/src/local.ts` runs every operation in the browser; RPC reads go from the visitor's browser to a public endpoint, with fallback, or to an endpoint the visitor sets under *Data source*.
- `.github/workflows/pages.yml` runs `scripts/e2e-site.ts` in Chromium before deploying (mock RPC, synthetic accounts: scan, evidence drawer, verify, live comparison, migrate, launch check, phone layout, no console errors, no unexpected hosts) and again against the deployed site with real public RPC.
- **Live at https://dosukasol.github.io/qshift/.** On commit `6949480` the post-deploy job opened the deployed site in Chromium on a GitHub runner and passed every check with real data: a scan of the USDC mint through `solana-rpc.publicnode.com`, the evidence drawer, local replay verification, live comparison, the migration plan, the launch check, deep links and the phone layout, with no console errors and no host contacted other than the RPC endpoint.
- The first browser run found a real defect, fixed before deploy: the RPC adapter stored `fetch` unbound, which browsers reject.
- Limits: no server means no shared rate limiting or caching; public RPC endpoints throttle, and their operator sees the visitor's IP and the accounts requested. GitHub Pages cannot send security headers, so the Content-Security-Policy is a `<meta>` tag and `frame-ancestors` cannot be set. Stake accounts are not discovered through public endpoints.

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

1. **Thin live coverage.** Six accounts have been read live. The Token-2022 extension decoders, token-account decoder, stake decoder and wallet inventory pass self-consistent fixtures written by the same author as the decoders, and have not been differentially tested against the official SDKs. Treat their live output as unverified.
2. The testnet genesis hash is compiled in from public knowledge and has not been checked live (mainnet-beta and devnet have). A wrong value fails closed (`cluster-mismatch`); it cannot mislabel a cluster.
3. Lamport balances above 2^53 (about 9 million SOL) lose precision when a JSON-RPC response is parsed.
4. No `pnpm-lock.yaml`: it cannot be generated without registry access. The two dev dependencies (TypeScript 6.0.3, Node types 26.6.3) are pinned to exact versions in `package.json` and in CI, but their integrity hashes are not locked until someone runs `pnpm install` online.
5. Serving the web app relies on Node's `stripTypeScriptTypes`, which prints an experimental warning. A bundling step is the long-term answer.
6. Rate limiting and the report store are per-process and in memory.
7. Wallet inventory stake discovery uses `getProgramAccounts`, which many public providers refuse; the failure is recorded as incomplete coverage.

## External credentials and decisions required from the owner

| Need | Why |
| --- | --- |
| An RPC provider endpoint (or confirmation that public endpoints are acceptable) | Any hosted deployment; wider live testing without public rate limits |
| Trademark and naming check | Not done |
| Independent security reviewer | Required before any write-capable feature; a human requirement |
| Hosting, domain, PostgreSQL | Deployment |

## Security gates remaining

- Independent review of the engine and API before a public launch is recommended, and **required** before any write path.
- Everything in `docs/activation-checklist.md` before registry writes.
- A separate threat model, external audit and sign-off before any wallet key handling.

## Next highest-value tasks

1. Widen live coverage: Token-2022 mints with extensions, token accounts, wallets and stake accounts; compare with the official explorer and SDK output (differential test) and record real account bytes as fixtures.
2. Generate the lockfile and let CI run.
3. Wire PostgreSQL persistence for manifests and add async scan jobs.
4. Add verified parsers for the common multisig and governance programs, so program-controlled authorities resolve to their signers.
5. Project claims by wallet challenge and current-condition badges (Verify).
6. Historical snapshots and watchlists.
7. Track the registry specification; implement the read adapter the day it is published and verified.
