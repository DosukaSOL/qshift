<p align="center">
  <img src="brand/qshift-banner.svg" alt="QSHIFT — evidence for Solana's post-quantum transition. Independent. Read-only. Open core." width="100%">
</p>

<p align="center">
  <a href="https://dosukasol.github.io/qshift/"><img alt="Website: live" src="https://img.shields.io/badge/website-live-25D9A8"></a>
  <img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-15122E">
  <img alt="Status: read-only MVP" src="https://img.shields.io/badge/status-read--only%20MVP-6C4DF6">
  <img alt="Runtime dependencies: none" src="https://img.shields.io/badge/runtime%20dependencies-0-25D9A8">
  <img alt="Node 22.18 or newer" src="https://img.shields.io/badge/node-%E2%89%A5%2022.18-15122E">
  <img alt="Writes: disabled" src="https://img.shields.io/badge/on--chain%20writes-disabled-15122E">
  <img alt="Ruleset 2026.12.0" src="https://img.shields.io/badge/ruleset-2026.12.0-6C4DF6">
</p>

<h3 align="center">See who can sign for it, and what the post-quantum transition changes.</h3>

<p align="center">
  Paste a Solana address. QSHIFT reads the chain, lists every authority behind it with the evidence,<br>
  and tells you what is known, what is not, and what you can do today.<br>
  <strong>No wallet connection. Nothing to sign. No account.</strong>
</p>

<p align="center">
  <a href="https://dosukasol.github.io/qshift/"><strong>Open QSHIFT in your browser →</strong></a><br>
  <sub>Nothing to install. The engine runs on your device and reads public chain data directly.</sub>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-works-today">What works today</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#safety-model">Safety model</a> ·
  <a href="docs/BUILD_STATUS.md">Build status</a> ·
  <a href="docs/methodology.md">Methodology</a>
</p>

---

> **Independent.** QSHIFT is not affiliated with or endorsed by the Solana Foundation, Anza or any wallet.
> **Calm by design.** Classical (Ed25519) authorization is a conditional future exposure, not a present problem. The Solana Foundation's 3 December 2026 post says asset owners need to take no action today. QSHIFT never tells you to move funds.

<p align="center">
  <img src="docs/screenshots/scan-report-dark.png" alt="A QSHIFT scan report for a Token-2022 mint: authorization findings on the left, the evidence drawer on the right." width="92%">
  <br><sub>Scan report with the evidence drawer open. The screenshot uses the built-in synthetic fixtures, which the interface labels as such.</sub>
</p>

## Why QSHIFT

Solana has announced a post-quantum roadmap: a native recovery-key registry targeted for the first quarter of 2027 and a consensus upgrade (Quantumglow) targeted for the end of 2027. Between now and then, the useful questions are factual ones:

- **Which keys control this asset?** Mint, freeze, permanent delegate, transfer hook, upgrade authority, multisig signers, delegates.
- **How is each of those roles authorized?** A classical signature, a multisig of classical signers, a program-controlled address, or unknown.
- **What can I do today, and what has to wait for the protocol?**
- **Can I check the answer myself?**

QSHIFT answers those with reproducible evidence. It does not sell a score, a token or a "quantum-safe" badge.

## What works today

| Module | What you get now | State |
| --- | --- | --- |
| **Scan** | Classification of any address; SPL Token and Token-2022 mints and accounts (26 extension types recognised, others reported as unknown), token multisigs, upgradeable and legacy programs, stake accounts, Metaplex metadata; bounded dependency graph; findings with evidence and limits; partial reports when a provider fails | Implemented and tested; **smoke-tested live** on mainnet-beta and devnet for mints, metadata, a token multisig and programs. Token-2022 extensions, wallets and stake accounts are tested on synthetic fixtures only |
| **Verify** | Evidence manifests with a canonical SHA-256 digest; local replay in the browser or CLI; live comparison; tamper and staleness detection | Implemented and tested |
| **Pulse** | Capability manifest per cluster with cited sources; milestone timeline; registry metrics shown as *not available* (never as zero) | Implemented; indexing waits for the registry |
| **Migrate** | Read-only plan: authority matrix, preparation steps, optional hygiene, post-quantum steps blocked on protocol capability | Planner implemented and tested; **no transactions, by design** |
| **Launch** | Token configuration validator and plain-language dry run with explicit acknowledgement of irreversible steps | Validator implemented and tested; builds nothing |
| **API / SDK / CLI** | 20 routes with an OpenAPI 3.1 contract, a typed client, and a zero-dependency CLI | Implemented and tested locally |
| **Wallet** | Watch-only inventory view; signer-mode gate that refuses every signing mode | Watch-only only; **no signing wallet exists** |
| **Website** | The whole interface as a static site on GitHub Pages: the engine runs in the browser, with a plain-language guide and examples | Live; checked end to end in a real browser on every deploy |

The candid, per-module report — including what is untested, partial, blocked or not started — is in **[docs/BUILD_STATUS.md](docs/BUILD_STATUS.md)**.

## Quick start

**Just want to use it?** Open **https://dosukasol.github.io/qshift/** — no install, no account. Paste an address or try one of the examples.

To run it yourself you need **Node 22.18 or newer**. There are no runtime dependencies to install.

```bash
git clone https://github.com/DosukaSOL/qshift.git && cd qshift
node scripts/link-workspace.mjs      # links the workspace packages (or: pnpm install)

# Web app + API on http://127.0.0.1:8787, reading mainnet/devnet/testnet through public RPC
node apps/api/src/main.ts

# Try the interface with clearly labelled synthetic data (no network needed)
QSHIFT_FIXTURE_MODE=1 node apps/api/src/main.ts
```

### Command line

```bash
# Scan a mint, wallet, token account or program and keep the evidence
node apps/cli/src/main.ts scan <address> --cluster mainnet-beta --out report.json

# Re-run the public rules against the evidence inside the file. No network.
node apps/cli/src/main.ts verify report.json

# Compare the report with current chain state
node apps/cli/src/main.ts verify report.json --live

node apps/cli/src/main.ts capabilities     # what the protocol supports today, with sources
node apps/cli/src/main.ts rules            # the complete rule set
node apps/cli/src/main.ts fixture 3        # a synthetic Token-2022 example
```

Use your own provider with `--rpc https://…` or `QSHIFT_RPC_URL`. The endpoint is never printed, logged or echoed in errors.

### Checks

```bash
node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts"   # 83 tests
npx tsc -p tsconfig.json --noEmit                                 # strict typecheck (after pnpm install)
node scripts/secret-scan.ts                                       # credential tripwire
node scripts/live-smoke.ts                                        # read-only check against mainnet-beta and devnet
```

## How it works

```mermaid
flowchart LR
  RPC[(Solana RPC<br/>read-only)] -->|bounded reads| ACQ[acquire]
  ACQ --> BUNDLE[Snapshot bundle<br/>bytes · slots · hashes]
  BUNDLE --> EVAL[evaluate<br/>pure · deterministic]
  CAP[Capability manifest<br/>cited sources] --> EVAL
  RULES[Public rules<br/>versioned] --> EVAL
  EVAL --> REPORT[Findings · graph · coverage]
  REPORT --> MAN[Evidence manifest<br/>RFC 8785 + SHA-256]
  MAN --> UI[Web]
  MAN --> API[API · SDK]
  MAN --> CLI[CLI]
  MAN -->|replay| VERIFY[verify<br/>browser or CLI]
```

1. **Acquire.** A read-only adapter fetches the target and the accounts it references, within hard bounds on depth, node count and bytes. Every call records its slot; a multi-call scan is reported as a slot range, not as an atomic snapshot.
2. **Evaluate.** A pure function turns those bytes into typed accounts, a dependency graph and findings. No network, clock or randomness: the same input gives byte-identical output.
3. **Manifest.** The report, the exact account bytes and the capability manifest are serialized canonically and hashed.
4. **Verify.** Anyone can recompute the digest, check each snapshot hash and replay the rules — in the browser, with nothing uploaded.

### The vocabulary

QSHIFT uses six labels and nothing else:

| Label | Meaning |
| --- | --- |
| Classical authorization observed | The role is exercised with an Ed25519 signature. A conditional future exposure. |
| Mixed dependencies | Some roles are classical, others could not be resolved. |
| Unknown | Not enough evidence. Reported as unknown, never as safe. |
| Not applicable | No such role exists (for example a revoked authority). Not a security claim. |
| Recovery registered | Reserved. Cannot be produced until the native registry is activated and verified. |
| PQ authorization verified | Reserved. Cannot be produced until post-quantum signing exists and is verified. |

Admin risk (what a role can do today) and cryptographic transition (how a role is authorized) are reported separately. There is no numeric score in this release.

## Safety model

| | |
| --- | --- |
| **Read-only by construction** | The RPC adapter implements four read methods. No package in the engine, API, SDK, CLI or web app contains signing or sending code; a test enforces that. |
| **No secrets, ever** | No seed phrase, private key or signature is requested anywhere. The backend holds no user secrets because it never receives any. |
| **Writes are off** | The write gate is hard-coded off. Registry operations return a typed `unsupported` error on every cluster — never a fake success. Turning writes on is a code change gated by [docs/activation-checklist.md](docs/activation-checklist.md). |
| **Untrusted input everywhere** | RPC responses, manifests, query strings and token metadata are validated and bounded. The UI renders chain text with `textContent` only, under a strict Content-Security-Policy with no inline or third-party script. |
| **Private by default** | Logs contain no addresses, query strings, IP addresses or user agents. Rate limiting keys on a salted hash. No analytics, no cookies. |
| **Honest about limits** | Missing data is "unknown". Fixture data is labelled and refused in production. RPC responses are described as provider answers, not state proofs. |
| **No invented protocol** | No program ID, instruction, proof format or registry layout is guessed. See [docs/protocol-sources.md](docs/protocol-sources.md). |

Full threat model: [docs/threat-model.md](docs/threat-model.md). To report a vulnerability: [SECURITY.md](SECURITY.md).

## HTTP API

Read-only, credential-free for low volume, CORS-enabled. Contract at `/openapi.json`.

```bash
curl -s -X POST http://127.0.0.1:8787/v1/scans \
  -H 'content-type: application/json' \
  -d '{"cluster":"mainnet-beta","address":"<address>"}'
```

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/capabilities` | Capability manifest, sources, milestones |
| POST | `/v1/scans` | Scan an address, return its evidence manifest |
| GET | `/v1/accounts/{address}/readiness` | Report for any address |
| GET | `/v1/tokens/{address}/readiness` | Report for a mint |
| GET | `/v1/programs/{address}/readiness` | Report for a program |
| GET | `/v1/accounts/{address}/dependencies` | Bounded dependency graph |
| GET | `/v1/accounts/{address}/registrations` | `501` until the registry is activated and verified |
| GET | `/v1/reports/{id}` | Fetch a manifest by digest |
| POST | `/v1/verify` | Local replay, optional live comparison |
| POST | `/v1/migration/plans` | Read-only migration plan |
| POST | `/v1/launch/validate` | Launch configuration dry run |
| GET | `/v1/network/metrics` | Transition metrics |
| GET | `/v1/rules` | The rule set |

The server never accepts an RPC URL from a client and never initiates a transaction.

## Repository layout

```
apps/
  api/               read-only HTTP API; also serves the web app
  web/               interface (TypeScript modules, no build step, no third-party script)
  cli/               qshift command line
  indexer/           job runner skeleton (nothing to index until the registry exists)
  wallet-extension/  signer-mode gate only; no key handling
packages/
  core/              public deterministic engine: parsers, graph, manifest, verify
  rules/             public auditable rule set
  schemas/           versioned contracts
  solana-adapters/   read-only JSON-RPC adapter
  protocol-adapters/ capability manifests, sources, gated registry contract
  tx-planner/        migration planner and launch validator (no secrets, no transactions)
  sdk/               typed API client and local engine facade
  test-fixtures/     synthetic accounts and adapters (refuse real clusters)
brand/               logo kit and usage guide
docs/                status, decisions, methodology, threat model, sources
infra/               PostgreSQL schema and local compose file
```

## Documentation

- [`docs/EXPANSION_STATUS.md`](docs/EXPANSION_STATUS.md): what exists, what is partial and what is not started, requirement by requirement, with the mode each feature works in.
- [`AUDIT_REMEDIATION.md`](AUDIT_REMEDIATION.md): every audit finding, how it was reproduced, what changed, and what is still open.

| | |
| --- | --- |
| [Build status](docs/BUILD_STATUS.md) | What is implemented, tested, partial, blocked or not started |
| [Decisions](docs/DECISIONS.md) | Choices made, assumptions, and what needs the owner |
| [Methodology](docs/methodology.md) | Every rule, the labels, and what a report can and cannot show |
| [Protocol sources](docs/protocol-sources.md) | Source lock for the capability manifest |
| [Threat model](docs/threat-model.md) | Threats, mitigations, residual risk |
| [Activation checklist](docs/activation-checklist.md) | What must be true before any write path is enabled |
| [Deployment](docs/deployment.md) | Configuration, hardening, rollback |
| [Brand](brand/README.md) | Logo, colours, clear space, usage |
| [Media](media/README.md) | Intro film source, launch thread and its graphics |

## Roadmap

| Phase | Target | Scope |
| --- | --- | --- |
| 0–1 | December 2026 | Read-only MVP: Scan, Verify, Pulse, CLI, API *(this release)* |
| 2 | January–February 2027 | Live-RPC validation, more parsers, history, watchlists, bots, persistence |
| 3 | When the official registry is available | Verified read adapter, then reviewed test-network migration |
| 4 | April–June 2027 | Reviewed Launch transactions, webhooks, integrations |
| 5 | Second half of 2027 | Audited wallet beta; Quantumglow observatory |

Dates are targets. They never override security review, and Solana's own dates are goals stated by their authors, not promises.

## Brand

<p>
  <img src="brand/qshift-lockup.svg" alt="QSHIFT logo" height="56">
</p>

The mark is a ring whose tail is a displaced piece of itself: a Q in the middle of a shift. Concepts were generated with Higgsfield and the chosen mark is kept as editable vector geometry. See [brand/README.md](brand/README.md).

## License and disclaimers

Licensed under the **Apache License 2.0** — see [LICENSE](LICENSE) and [NOTICE](NOTICE). You can use, modify and redistribute the code, including commercially, and the licence includes a patent grant. The QSHIFT name and logo are not covered by that licence; see [brand/README.md](brand/README.md).

QSHIFT reports describe on-chain data as returned by an RPC provider at a point in time. They are not an audit, a guarantee, investment advice, or a statement that anything is "quantum-safe". Open source is not an assurance guarantee either: this code has not had an independent security review.
