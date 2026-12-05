# Methodology

Ruleset **2026.12.0**. The executable definition is `packages/rules/src/index.ts`; this page explains it. `GET /v1/rules` and `qshift rules` print the same list.

## What a report is

A report is a deterministic function of two inputs: the account bytes that were read (the snapshot bundle) and the capability manifest for the cluster. Nothing else. Given the same inputs, the same engine version produces a byte-identical report.

## What a report is not

- Not a probability of loss, and not a score.
- Not a statement that anything is "quantum-safe". No rule can produce that conclusion.
- Not proof of who controls a key. QSHIFT records public keys and the roles they hold.
- Not a state proof. Account bytes are what an RPC provider returned.

## Labels

| Label | Produced when |
| --- | --- |
| Classical authorization observed | A role's holder is an on-curve address owned by the System Program (or unfunded), or a token multisig whose signers are all such addresses |
| Mixed dependencies | Classical and unresolved roles are both present, or a multisig has unresolved signers |
| Unknown | The holder is off-curve (program-controlled), was not retrieved, or is of a kind QSHIFT cannot interpret; or the registry cannot be observed |
| Not applicable | The role does not exist, or the finding is about admin control rather than authorization |
| Recovery registered | Never, in this ruleset. Requires `recoveryKeyRegistry` to be activated-verified and enabled |
| PQ authorization verified | Never, in this ruleset. Requires `pqSpendAuthorization` to be activated-verified and enabled |

An on-curve address does not show how a key was generated, whether a seed phrase exists, who holds the key or whether it has ever signed. An off-curve address has no private key; it is controlled by a program and is exactly as strong as that program's signers.

## Two dimensions

**Cryptographic transition** — how each role is authorized. One finding per authority edge:

| Rule | Reports |
| --- | --- |
| QS-AUTH-000 | The scanned account itself is signature-authorized |
| QS-AUTH-001 | A role is held by a signature-authorized address |
| QS-AUTH-002 | A role is held by an SPL Token multisig |
| QS-AUTH-003 | A role is held by a program-controlled (off-curve) address |
| QS-AUTH-004 | The holder could not be resolved |
| QS-REG-001 | Whether recovery-key registration can be observed |

**Admin control** — what a role can do today:

| Rule | Reports | Severity |
| --- | --- | --- |
| QS-TOK-001 / 002 | Mint authority active / revoked | attention / info |
| QS-TOK-003 / 004 | Freeze authority active / none | attention / info |
| QS-T22-001 | Permanent delegate | high |
| QS-T22-002 | Transfer hook program | attention |
| QS-T22-003 | Transfer fee configuration | notice |
| QS-T22-004 | Mint close authority | notice |
| QS-T22-005 | Default account state frozen | notice |
| QS-T22-006 | Other authority-bearing extension (pause is attention) | notice |
| QS-T22-007 | Non-transferable | info |
| QS-ACC-001 | Delegated allowance on a token account | attention |
| QS-ACC-002 | Close authority differs from owner | notice |
| QS-ACC-003 | Frozen token account | notice |
| QS-MSIG-001 | Multisig M-of-N | info |
| QS-PRG-001 / 002 / 003 | Upgradeable / authority removed / non-upgradeable loader | attention / info / info |
| QS-STK-001 / 002 | Stake authorities / lockup custodian | info / notice |
| QS-MPX-001 | Metaplex metadata update authority and mutability | notice or info |

**Coverage** — what could not be established: QS-COV-001 (graph truncated by bounds), QS-COV-003 (no parser or malformed data), QS-T22-900 (extension not decoded), QS-PRG-900 (upgrade state unknown).

A revoked authority removes an admin role. It is never described as post-quantum protection, and it never improves a cryptographic label.

## Summary label

Computed only from the cryptographic dimension, excluding QS-REG-001: classical only → *Classical authorization observed*; classical plus unresolved → *Mixed dependencies*; only unresolved → *Unknown*; none → *Not applicable*, with the explicit statement that this is not a security claim. If the target itself could not be read the summary is *Unknown*.

## Bounds

Defaults: depth 3, 64 accounts, 8 KiB per account, 512 KiB total, 200 inventory accounts. Hard ceilings: depth 5, 256 accounts, 16 KiB, 2 MiB, 1,000. Anything cut off is listed and makes coverage incomplete.

## Slots

Each RPC call records its context slot. A report states the minimum and maximum slot across calls. A multi-call scan is not an atomic snapshot, and the report says so whenever the slots differ.

## Verification

`verifyManifest` checks, in order: structure; digest; every snapshot's SHA-256; engine and ruleset version; replay equality; whether the embedded capability manifest is one the engine ships; freshness (24 hours by default); authenticity (always "not done": manifests are unsigned). Failure of structure, digest, snapshot hashes or replay fails verification. Version mismatch, an unknown capability manifest and staleness are cautions.

## Verification outcomes

Verifying a report gives one of four outcomes. Only the first is shown as verified.

| Outcome | Meaning |
| --- | --- |
| reproduced | The file is intact, this engine re-derives the same findings from the evidence inside it, and its capability manifest is one this build knows. |
| integrity-only | Intact and replayed, but the capability manifest was not checked against a catalogue. |
| inconclusive | Intact, but a verdict cannot be reached: made by another engine or ruleset version, unknown capability manifest, or dated in the future. |
| failed | Modified, malformed, or the evidence does not produce the report. |

None of these says who made the report or that the evidence matches the chain. Use "compare with live state" for the second; the first needs signatures, which do not exist yet.

## What "complete" coverage means

Coverage is complete when every account referenced within the scan's budgets was read and interpreted, nothing was cut off, and every inventory entry names the scanned address as owner or authority. It does not mean every asset or exposure of an address was found: holdings under programs QSHIFT cannot parse, liquidity positions and anything outside the budgets are not covered, and the report says so.

## Plain-language layer

The site puts a verdict, a few yes/no answers and a status symbol in front of each report (`apps/web/src/plain.ts`). It is derived only from the report's findings and adds no facts. Symbols: OK, Review, Risk, Not yet, Unknown; each has a colour, a shape and a word. Classical (Ed25519) signing is shown as "Not yet", never as a risk; "Risk" is reserved for a present power over holders' funds, such as a Token-2022 permanent delegate.
