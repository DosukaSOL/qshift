# Decisions, assumptions and blockers

Reversible engineering decisions made during the first build, with the reason for each. Items marked **Owner** need a decision from the project owner.

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | **Zero runtime dependencies; TypeScript run by Node's type stripping.** No Next.js, Fastify, Solana Kit or Wallet Standard yet. | Packages could not be installed in the build environment. It also removes the supply-chain surface for a security tool. The handoff's recommended stack remains a valid later choice; the boundaries (core / adapters / API / web) are the same. |
| 2 | **Account decoders live in `packages/core`, not `packages/solana-adapters`.** | Replay must be pure and run in a browser, so decoding cannot sit beside network code. `solana-adapters` contains only the RPC client. |
| 3 | **The web app is plain TypeScript modules served by the API process**, with no bundler. | Lets the same engine files run in the browser for local verification, under a strict CSP, with no build step. |
| 4 | **No numeric readiness score.** | The handoff prefers findings over a score in the MVP. A score invites being read as a probability. |
| 5 | **Two dimensions, separate findings.** Admin control (role-specific rules) and cryptographic transition (one generic rule per authority edge). | Keeps ordinary admin risk distinct from future cryptographic risk and avoids double counting. |
| 6 | **Off-curve authorities are labelled "unknown", not attributed to a multisig product.** | No governance or multisig program ID was verified from an official source in this build. |
| 7 | **Canonical JSON = RFC 8785 restricted to integers**; u64 values are strings. | Removes number-formatting ambiguity between implementations while staying byte-compatible with full JCS for the values used. |
| 8 | **SHA-256 through WebCrypto; no hand-written cryptographic primitive.** The Ed25519 on-curve test is public-key arithmetic for classification only, checked against the Solana documentation's PDA vectors. | "Do not generate cryptographic primitives." |
| 9 | **Manifests are unsigned.** Authenticity is reported as not established. | A signing key needs rotation, revocation and custody decisions that belong to the owner. |
| 10 | **Reports are kept in memory**; the PostgreSQL schema exists but is not wired. | Persistence without a deployed database would be untestable end to end here. |
| 11 | **The write gate is a hard-coded `false`.** | A flag can be flipped by mistake; a code change goes through review. |
| 12 | **Fixture mode is an explicit environment flag, refused in production.** | The interface had to be exercised in a real browser without RPC access, without ever letting synthetic data pass as live. |
| 13 | **Logo: Higgsfield concept 4 ("displaced ring")**, wordmark outlined from Inter Display SemiBold. | Most legible at 16–32 px, strongest silhouette, works in one colour. Outlines mean no font file is shipped. |
| 14 | **The repository is public under Apache-2.0** (owner's instruction, 5 December 2026). | Permissive, widely understood, and carries an explicit patent grant, which matters for cryptography-adjacent code. The name and logo are excluded from the grant. |
| 15 | **Commits are authored with the owner's GitHub no-reply address.** | Requested by the owner so commits count as contributions, without exposing a personal email. |

| 16 | **The public website is a static site with the engine in the browser.** | "Anyone can use it without installing anything" with no server to run, pay for or trust. The shipped modules are the source files with types removed, so they can be compared with the repository. |
| 17 | **Visitors may set their own RPC endpoint on the static site.** | The rule against client-supplied RPC URLs protects a server from being used as a proxy. With no server, the request comes from the visitor's own browser. |

## Assumptions

- Transactions on all three public clusters are signed with Ed25519 only. SIMD-0385 specifies 64-byte Ed25519 signatures.
- The genesis hashes compiled into `packages/core/src/parsers.ts` are correct (mainnet-beta and devnet confirmed live; testnet not). They fail closed if not.
- An RPC provider returns the full data length in `space` when a data slice is requested.
- Public RPC endpoints are acceptable defaults for local use.

## Blockers

| Blocker | Effect | Unblocked by |
| --- | --- | --- |
| No outbound access to Solana RPC from the build shell | Live reads run only in CI (six accounts so far) | Running the CLI from any networked machine |
| No package registry access | No lockfile, no linter, no dependency audit | `pnpm install` online |
| Recovery-key registry unpublished | Migrate writes, registration lookup, Pulse registry metrics | Official specification, deployment and activation |
| Ed25519-PoKoS repository unreadable from the build environment | Its licence, commit and API are unverified | Reading the repository directly |
| No independent reviewer | Any write path; public launch confidence | Owner |

## Owner choices needed

1. ~~Licence~~ — Apache-2.0, decided.
2. ~~Public repository~~ — public, decided.
3. RPC provider.
4. Trademark clearance for the name and mark.
5. Whether reports should be signed, and who holds the key.
