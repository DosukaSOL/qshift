# Audit remediation log

Second engineering iteration, against the audit handoff whose baseline is commit `d4e5b03`.

**As of:** 5 December 2026 · engine 0.2.1 · ruleset 2026.12.0 · last commit covered: see `git log` (this file is updated with the work it describes).

Status words used here, and only these: **fixed** (reproduced on the baseline, changed, regression test passes), **confirmed** (reproduced, not yet fixed), **not reproduced**, **blocked** (cannot be done from here; reason given), **untested** (changed or reasoned about, but no test or run backs it).

This log is written to be checked. Every "fixed" row names the test that fails on the baseline and passes now. Nothing here is an independent security review; the reviewer and the author are the same AI system.

## How the baseline was reproduced

The new regression tests were copied into a clean checkout of `d4e5b03` and run there:

| Test file | On baseline `d4e5b03` | Now |
| --- | --- | --- |
| `packages/core/test/audit.test.ts` | 4 of 4 failed (QS-003, QS-011, QS-012, QS-014) | 5 of 5 pass (one test added later) |
| `packages/solana-adapters/test/audit.test.ts` | 7 of 7 failed. QS-008: `9007199254740993` came back as `9007199254740992`. QS-009: a response with the wrong request id was accepted; a wrong-owner entry was accepted. QS-007: a URL with a username and password was accepted. QS-001: no failover class existed. | 7 of 7 pass |

Whole suite now: `node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts"` → 75 tests, 75 pass. Typecheck: 0 errors. Secret scan: nothing found. Browser test (`scripts/e2e-site.ts`, mock RPC): all checks pass.

## P0 findings

| ID | Finding | Status | What changed | Evidence | What remains |
| --- | --- | --- | --- | --- | --- |
| QS-001 | Browser RPC stayed pinned to one provider after its genesis check; no failover on later read errors | **fixed** | New `FailoverRpcAdapter` (`packages/solana-adapters`). Each provider must return the cluster's known genesis hash before any read from it is used; a failing provider rests for 30 s; an aborted request is never retried elsewhere; the providers that answered are recorded and shown on the report ("Read from … via …"). A visitor's own endpoint is used alone and never falls back to a public one. | Baseline: confirmed by reading `BrowserRpc.pick` (the class had no retry path). Tests `QS-001: …` ×3: A fails after genesis → B answers after proving its own genesis; wrong-cluster provider rejected and never asked again; abort sends nothing to the alternate; custom-only provider does not fall back; all-down reports `unavailable`. | A scan that switches provider part-way mixes two providers' answers. This is disclosed (both names shown) but the two are not cross-checked at compatible slots. Retry is cooldown-based, not exponential. |
| QS-002 | Wallet scans did not look at the tokens held | **fixed (first version)** | "The tokens it holds" on every wallet result: one button scans each unique mint once (two at a time, first 30), and each token gets its own plain verdict and symbol. A read failure is shown as "couldn't be read", never as a verdict. | Browser test: a fixture wallet with three holdings yields one row per mint with tones `ok`, `look`, `danger`. | No liquidity-pool or launchpad analysis (see protocol adapters below). No prices, no multi-wallet view, no watchlist, no history. The 30-token cap is a fixed number, not paginated. |
| QS-003 | Inventory accounts used up `maxNodes`, so wallets with many holdings got no graph traversal | **fixed** | Graph nodes and inventory accounts have separate budgets in `acquire.ts`. Omitted nodes are listed with a reason (`node-bound`, `byte-bound`, `depth-bound`). | Test `QS-003`: a wallet with 120 token accounts over 10 mints; the delegate on the last account is read and reported; boundary cases for zero inventory and a one-node graph. Failed on baseline. | No separate request-count or wall-clock budget beyond the existing per-request timeout and the 45 s scan timeout in the browser. |
| QS-004 | Changing the network selector did nothing on a page whose address already named a network | **fixed** | The selector now navigates to the same address on the chosen network; a network in the address bar is saved as the current choice, so the two cannot disagree. | Browser test: mainnet deep link → select Devnet → address bar shows `/devnet/…`; Back restores Mainnet in the selector; reload keeps both in agreement. Baseline: confirmed by reading `main.ts`. | — |
| QS-005 | Cached results survived a change of data source | **fixed** | Cache identity is now data-source generation + cluster + address + engine version + ruleset version. The generation is a counter, so no endpoint text can leak into a key. Changing the endpoint clears the cache and marks in-flight scans stale. The cache is capped at 100 entries. "Read again" forces a fresh read. | Code path covered by the browser test's custom-endpoint and re-read steps; no dedicated unit test for the stale in-flight case. | **untested:** the in-flight invalidation branch (`stale` error) has no automated test. Bounds and commitment are fixed constants in the browser build, so they are not in the key. |
| QS-006 | Report links only work in the tab that made the report | **fixed (disclosure)** | Opening a report link where the report does not exist now explains that reports stay in the tab that made them and are never uploaded, and points to download-then-upload. | Browser test: `#/verify/<unknown digest>` shows the explanation. | No opt-in shared report store. That needs a hosted service and retention rules; not built. |
| QS-007 | A custom RPC URL (possibly with an API key) was written to localStorage | **fixed** | The endpoint is kept in memory for the tab by default. Saving it on the device is an explicit tick-box with a warning. URLs with a username or password are refused, and the error message does not repeat them. | Test `QS-007`. Failed on baseline. | A key inside the URL path or query is still accepted (many providers require it); the page advises a key-free endpoint. |
| QS-008 | `lamports` above 2^53 were rounded by `JSON.parse` | **fixed** | Before parsing, every `"lamports": <number>` is rewritten as a string, then validated as a u64 decimal. Negative, fractional, exponent and over-range values are rejected. | Test `QS-008`: `9007199254740993` and `18446744073709551615` survive exactly; five invalid forms rejected; a `rentEpoch` of u64::MAX does not break parsing. Baseline returned `…992`. | Other u64 fields in RPC JSON are not read by QSHIFT (token amounts are decoded from account bytes). The rewrite is a targeted regular expression, not a general lossless JSON parser. |
| QS-009 | RPC responses were not validated | **fixed** | Responses must be JSON-RPC 2.0, carry the request's id, and have exactly one of `result` or `error`. Owner-query results must be owned by the queried program, with no duplicates. An account with no reported size and a full data slice is treated as truncated. Interrupted streams become a normal `unavailable` error. Rate-limit errors are classified. | Tests `QS-009` ×2. Failed on baseline. | Slot monotonicity across calls is recorded (min/max/drift) but not enforced. |
| QS-010 | No lockfile, actions not pinned by SHA, no SBOM | **fixed** | `package-lock.json` is committed. It was generated by npm inside GitHub Actions (workflow `lockfile`) and copied from that job's output, so the integrity hashes come from the registry, not from this build shell. CI installs with `npm ci --ignore-scripts` and runs `npm audit`. Every action is pinned to the commit SHA GitHub resolved in recent runs. The `lockfile` workflow builds a CycloneDX SBOM and fails if the committed lockfile drifts. | `ci` and `lockfile` workflows pass on `651bdea`. | No build provenance attestation and no signed releases. Only two dev tools are locked; there are still no runtime dependencies. |
| QS-011 | `ok` meant "nothing failed", so unknown capability manifests and other-engine reports looked verified | **fixed** | Four outcomes: `reproduced`, `integrity-only`, `inconclusive`, `failed`. `ok` is true only for `reproduced`. The API's migration planner refuses anything else and now passes the known capability catalogue. The site and CLI word each outcome differently. | Test `QS-011`: a self-consistent forgery with an invented "registry live" capability passes digest and replay but is `inconclusive`; without a catalogue the result is `integrity-only`; tampering is `failed`. Test "earlier engine version": `inconclusive`, never `failed`. Failed on baseline. | Authenticity is still not checked: reports are unsigned. |
| QS-012 | A report dated in the future counted as fresh | **fixed** | Timestamps more than five minutes in the future make the age unknown, the report stale and the outcome `inconclusive`. Age is the older of creation time and evidence acquisition time. | Test `QS-012`: future date, two-minute skew (accepted), four-day-old evidence (stale but reproduced), invalid dates (`failed`). Failed on baseline. | — |
| QS-013 | Static router: active state, modifier-click, history | **fixed** | In the static build links are real `#/…` links, so new-tab and modifier clicks are handled by the browser; the active item is computed from the normalised route (already corrected in `4b13bbc`). | Browser test: `href="#/learn"`, `aria-current="page"` on the current item, Back returns to the previous page. | Keyboard-only traversal and focus-after-navigation are not asserted by a test. |
| QS-014 | "Complete within bounds" could hide unread accounts and unverified inventory | **fixed** | Any unread account (budget or provider failure) makes coverage incomplete. Stake accounts are listed only if their staker or withdrawer is the target. Inventory entries that do not name the target are counted and reported. A standing note says what "complete" does and does not mean. | Test `QS-014`. Failed on baseline. | Coverage is one flag plus notes, not yet a per-dimension structure (inventory / graph / protocol). |

## Live validation

All live runs happen in GitHub Actions (the build shell has no outbound access to Solana RPC). They are read-only.

| Check | Result (commit `e48b858`, 5 Dec 2026) |
| --- | --- |
| `scripts/live-smoke.ts` | 7 of 7: USDC, Wrapped SOL, SPL Token program, Token-2022 program, PayPal USD (8 extensions), System Program on mainnet-beta; SPL Token program on devnet. Each manifest verified as `reproduced`. PayPal USD reports incomplete coverage because 4 referenced accounts belong to programs QSHIFT has no parser for; that is the intended honest result. |
| `scripts/live-diff.ts` (new) | 84 comparisons, 0 mismatches, 1 step skipped. QSHIFT's parsers were compared field by field with the RPC node's own `jsonParsed` decoder on: 3 mints (authorities, decimals, initialised flag, extension list; PayPal USD's 8 extensions matched by name), 2 programs and their program-data accounts (upgrade authority, last deploy slot), and 8 real token accounts (mint, owner, state, native flag, delegate, close authority). Four real addresses found at run time were scanned and replayed: all `reproduced`. |
| Deployed site, real browser | `pages` workflow `verify-live` job runs `scripts/e2e-site.ts --url` against the published site after each deploy. See the workflow run for the commit you are checking. |

Skipped or not done, plainly:

- `getTokenLargestAccounts` was refused (HTTP 429) by both public endpoints on every run, so token accounts were found through the role holders named inside the USDC and PayPal USD mints instead.
- **Large live portfolio: not tested.** The largest real wallet scanned held 3 token accounts. The 120-holding case is covered only by a synthetic fixture.
- No live stake account, no testnet read, no Firefox or WebKit run (only Chromium is installed), no automated accessibility audit, no fuzzing campaign beyond the existing malformed-input unit tests.
- Supply was not compared on mints whose two reads landed in different slots.
- The differential oracle is the RPC node's decoder, served by the same provider that served the bytes. It is an independent implementation, not an independent data source.

## Layout and screen matrix

`scripts/e2e-site.ts` now opens the wallet result at 390×844, 768×1024, 1440×900 and 1920×1080 in light and dark (8 combinations) and asserts: no sideways overflow, answer tiles in the same row have equal height, and the verdict, answers, sections and technical details share one left edge. All 8 pass. Screenshots are written to `dist/e2e/` on each run (not committed).

## Feature work from the handoff (P1–P3)

| Area | Status | Notes |
| --- | --- | --- |
| Protocol adapters: Pump.fun, PumpSwap, Raydium, Meteora, Squads, SPL Governance, Loader v4 | **partial: identification only** | Six programs (Pump.fun, PumpSwap, Raydium AMM v4 / CPMM / CLMM, Squads v4) are now *named* when an account in the graph is owned by them, from addresses read in each project's own publication (`docs/protocol-sources.md`) and checked live to be executable programs. That is all: no account layout is decoded, no pool, lock or multisig threshold is read, and such accounts are still "no parser" and still make coverage incomplete. Parsers are **not started**: an unverified layout would produce confident wrong answers. Meteora, SPL Governance and Loader v4 are not even named, because no official source was read. |
| Portfolio: unique-mint queue, per-token status | **fixed (first version)** | See QS-002. Watchlists, prices, multi-wallet, history, graph view: not started. |
| Verify: outcome model, timestamps | **fixed** | See QS-011, QS-012. Second-provider corroboration, signed reports, share links: not started. |
| API persistence, jobs, webhooks, bots, hosted indexer | **not started** | The PostgreSQL schema exists and applies cleanly but is not wired. Nothing is hosted. |
| Pulse observatory | **not started** | The timeline page shows sourced milestones only; no sampled statistics exist, and none are shown. |
| Migrate workspace | **partial** | Read-only planner as before. No rehearsal: Solana's recovery-key registry is not live, and no program ID or instruction has been published to build against. |
| Launch rehearsal on devnet | **blocked** | Writes stay hard-disabled pending an independent review and owner sign-off. |
| Wallet → "watch-only" naming | **fixed** | The wallet result is labelled watch-only; navigation is Check / Learn / Timeline / Advanced. No signing wallet exists or is implied. |
| UX: plain verdict first, status symbols, progressive disclosure, theme "Auto" reset, no red alarm for classical signing | **fixed** | Classical signing is shown as "Not yet" (grey clock), never as a risk. Red is reserved for a present admin power over holders' funds. |

## Decisions that are the owner's

Hosting and domain, a paid RPC provider (public endpoints rate-limit; the site says so), independent security review, trademark check, and any activation of on-chain writes. None of these is resolved by this log.
