# Changelog

All notable changes are recorded here. Versions follow semantic versioning; the ruleset and the capability manifest are versioned separately.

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
