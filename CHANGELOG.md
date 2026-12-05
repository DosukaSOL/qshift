# Changelog

All notable changes are recorded here. Versions follow semantic versioning; the ruleset and the capability manifest are versioned separately.

## Unreleased — handoff V3 expansion (2026-12-05)

See `docs/EXPANSION_STATUS.md`. Report format and engine version are unchanged (0.2.1).

### Added
- Control paths: who can exercise which power, under which constraint (`controlPaths`).
- Compare (2–5 tokens), Blast Radius (reverse lookup over the reports you made), Lab (what-if scenarios, simulated) and Watch (browser-local, checks when opened).
- API: `POST /v1/compare`, `POST /v1/scenarios/evaluate`, `GET /v1/authorities/{address}/exposure`. CLI: `qshift paths`, `qshift whatif`.
- Committed `package-lock.json` (generated in CI), `npm ci` in CI, actions pinned by commit, SBOM and `npm audit`.

### Changed
- The Advanced page is now "Tools", grouped as Intelligence / Protection / Transition. Tools that do not exist are shown as not built.

## 0.2.1 — 2026-12-05

Audit remediation and a plain-language interface. See `AUDIT_REMEDIATION.md`.

### Changed
- Every result opens with a plain verdict, yes/no answers and a status symbol (colour, shape and word). The technical report is folded under "Technical details".
- Navigation is Check / Learn / Timeline / Advanced. Theme switch has Auto, Light and Dark.
- Verification has four outcomes (`reproduced`, `integrity-only`, `inconclusive`, `failed`); only `reproduced` is `ok`. **Breaking** for API/SDK callers that treated `ok` as "nothing failed".
- Coverage is incomplete whenever any account was left unread or an inventory entry does not name the target.
- Engine version 0.2.1: reports from earlier versions verify as `inconclusive`.

### Added
- Provider failover with per-provider chain identity check; the answering provider is shown.
- "The tokens it holds": per-token verdicts for a wallet's holdings.
- `scripts/live-diff.ts`: differential validation against the RPC node's decoder on live accounts (CI job `live-differential`).
- Layout matrix in the browser test (four sizes, two themes).
- Name-only directory of six well-known programs (Pump.fun, PumpSwap, Raydium AMM v4/CPMM/CLMM, Squads v4): identified, not parsed.

### Fixed
- u64 lamports above 2^53 were rounded. RPC responses were not validated (version, id, result/error, owner, duplicates).
- Wallets with many holdings got no graph traversal.
- Reports dated in the future counted as fresh.
- Changing network on a result page had no effect. Cached results survived a change of data source.
- Custom RPC endpoints were stored on the device by default; URLs with credentials were accepted.

## 0.1.0 — 2026-12-05

First build. Read-only.

### Added
- Deterministic engine: account decoders (SPL Token, Token-2022, loaders, stake, Metaplex metadata), bounded dependency graph, 31 rules (ruleset 2026.12.0).
- Evidence manifests with canonical digest; local replay verification; live comparison.
- Capability manifest 2026-12-05.1 with cited sources; every protocol feature disabled.
- Read-only JSON-RPC adapter.
- HTTP API (17 routes, OpenAPI 3.1), typed SDK, CLI.
- Web app: Scan, Verify, Migrate, Pulse, Launch, Wallet (watch-only), Developers. Light and dark themes.
- Migration planner (read-only) and launch configuration validator (dry run).
- Gated registry adapter contract; mock adapter restricted to localnet.
- Brand kit.
- PostgreSQL schema (not yet used by the API).

- Static website for GitHub Pages: the engine runs in the browser; plain-language guide, examples, data-source settings.
- Apache-2.0 licence.

### Known limitations
- Live coverage is a six-account smoke test on mainnet-beta and devnet. No independent security review. See `docs/BUILD_STATUS.md`.

### Fixed
- Upgradeable programs were reported with incomplete coverage because their program data accounts exceed the per-account byte bound (found by the first live run).
