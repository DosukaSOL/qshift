# Protocol sources (source lock)

Checked on **5 December 2026** for capability manifest **2026-12-05.1**. Recheck before every release and bump the manifest version when anything changes. The machine-readable copy is `SOURCES` in `packages/protocol-adapters/src/index.ts`.

Proposals, test clusters, experimental repositories and activated production features are different states. QSHIFT enables nothing below.

| Source | Publisher | What was established | What could not be established |
| --- | --- | --- | --- |
| [Solana Is Going Post-Quantum](https://solana.com/news/solana-is-going-post-quantum) (3 Dec 2026) | Solana Foundation | Recovery keys through a new native program; Quantumglow replaces BLS12-381 consensus signatures; Ed25519-PoKoS; transaction v1 raises the size limit from 1,232 to 4,096 bytes; candidate schemes and sizes; targets of Q1 2027, 31 March 2027 and end of 2027; no action needed by asset owners today | Program ID, interface, accepted schemes, networks for the registry; path for keys imported without a seed ("to be detailed soon") |
| [Quantumglow](https://www.anza.xyz/blog/quantumglow-will-solana%E2%80%99s-performance-survive-quantum-computing) (30 Jul 2026) | Anza | A design: BLS votes replaced by a hash-based XMSS-style scheme (Ax) | Ax parameters and signature sizes; implementation or activation status |
| [SIMD-0385 Transaction V1](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md) | SIMD repository | Status field "Activated"; 4,096-byte maximum; 64-byte Ed25519 signatures; at most 12 signatures | Feature key (placeholder in the document); which cluster; commit hash |
| [SIMD-0579 Keccak-p[1600] syscall](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0579-keccak-p1600-syscall.md) | SIMD repository | Status "Idea"; cost 10 + 5 per round | Feature key; commit hash |
| [Ed25519-PoKoS](https://github.com/anza-xyz/cryptography/tree/master/experimental/ed25519-pokos) | Anza | Listed as experimental by its path | **Not read** — the page could not be fetched. Licence, commit, API and audit status unverified |
| [solana-falcon512](https://github.com/blueshift-gg/solana-falcon512) | Blueshift | MIT; states "not audited"; verifies compressed Falcon-512 signatures only; no program ID given | Commit hash |
| [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final), [FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) | NIST | Reference standards for ML-DSA and SLH-DSA | Not re-read on this date |
| Falcon / FN-DSA specification | NIST | — | **Not located from an official source in this build.** The Blueshift repository points at the FIPS 206 initial public draft. QSHIFT encodes no Falcon parameters beyond the sizes the Foundation post states |
| [PDA derivation](https://solana.com/developers/docs/core/pda/pda-derivation) | Solana documentation | Derivation rule and test vectors used in `packages/core/test/primitives.test.ts` | — |

## Feature state recorded in the manifest

| Feature | State | Enabled in QSHIFT |
| --- | --- | --- |
| Recovery-key registry | announced | no |
| Post-quantum transaction signing | announced | no |
| Ed25519-PoKoS | experimental | no |
| Transaction v1 | specified (reported live by the Foundation; not observed by QSHIFT) | no |
| Keccak-p[1600] syscall | proposal | no |
| Quantumglow consensus | design-published | no |
| Wallet compatibility | unknown | no |

`observedSlot` is `null` on every cluster: QSHIFT has not observed any activation on-chain.

## Program IDs compiled into the engine

Native programs and loaders, SPL Token, Token-2022, the Associated Token Account program and Metaplex Token Metadata, listed in `packages/core/src/parsers.ts`. The Token-2022 ID was confirmed against the Solana Program documentation on 5 December 2026, and the System, SPL Token and Token-2022 program IDs and the Metaplex metadata program ID were exercised by the live smoke test on the same date. The remaining IDs are long-standing public constants and were not individually re-fetched. No governance, multisig, liquidity or launchpad program ID is included.

## Programs QSHIFT names but does not parse

Identification only (`KNOWN_PROGRAMS` in `packages/core/src/parsers.ts`). An account owned by one of these is named in the technical details, is still reported as "no parser", and still makes coverage incomplete. No layout, pool, lock or safety property is inferred. Mainnet-beta only; the same names are never assumed on other clusters. The live smoke test checks that each address is an executable program on mainnet-beta.

| Program | Mainnet-beta address | Where the address was read (5 Dec 2026) |
| --- | --- | --- |
| Pump.fun (bonding curve) | `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P` | Pump developer updates channel (code samples naming `PUMP_PROGRAM_ID`), which points to `github.com/pump-fun/pump-public-docs`; the repository itself was not fetched from the build environment |
| PumpSwap (Pump AMM) | `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA` | Same channel (`PUMP_AMM_PROGRAM_ID`) |
| Raydium AMM v4 | `675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8` | `docs.raydium.io/reference/program-addresses` |
| Raydium CPMM | `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C` | Raydium developer docs (CPMM / IDL pages) |
| Raydium CLMM | `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK` | Raydium developer docs (CLMM page) |
| Squads v4 multisig | `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` | `github.com/Squads-Protocol/v4` README |

Not listed because no official source was read in this build: Meteora, SPL Governance, Loader v4. Parsers for any of the above are not started; see `AUDIT_REMEDIATION.md`.

## Commit hashes

None were retrieved: GitHub tree pages and the GitHub API were not reachable from the build environment. Record them at the first recheck.
