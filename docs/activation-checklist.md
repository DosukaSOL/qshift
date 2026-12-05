# Activation checklist for write-capable features

No write path exists. `writesEnabled()` returns `false` for every cluster and every registry operation returns `unsupported`. This checklist is what must be true before that changes. Passing unit tests is not sufficient; independent review is a human requirement.

## A. Protocol facts (verify each from the official source and record it in `docs/protocol-sources.md`)

- [ ] Final specification of the recovery-key program is published.
- [ ] Program ID confirmed for each cluster from an official source, and confirmed again on-chain (executable, owner, upgrade authority).
- [ ] Instruction and account layouts taken from the official IDL or specification — none inferred.
- [ ] Accepted signature schemes, parameter sets and encodings confirmed.
- [ ] Proof format for ownership (Ed25519-PoKoS) confirmed, with a reviewed official library. Path for keys imported without a seed understood.
- [ ] Transaction size, compute and any fragmentation mechanism confirmed against the real cluster and against real wallets. No chunking protocol of QSHIFT's own.
- [ ] Semantics confirmed: what registration does and does not change, revocation, rotation, address continuity.
- [ ] Feature activation observed on-chain; `observedSlot` recorded.

## B. Read adapter first

- [ ] Official read adapter implemented behind the `RegistryAdapter` contract.
- [ ] `readRegistration` tested on devnet or testnet against registrations made with official tooling.
- [ ] Capability manifest updated; labels "recovery registered" covered by tests, including that a registration does not imply post-quantum spending.

## C. Write path on test networks only

- [ ] Intents are allowlisted: expected program IDs, accounts and fee; decoded human-readable effects.
- [ ] Simulation compared with intent; unknown or unexpected writable accounts, transfers or delegations rejected.
- [ ] Explicit per-transaction approval in the user's own wallet. No bulk or blind signing. Consent to connect is not consent to transact.
- [ ] Blockhash expiry, fee payer and balance handled; a signed transaction is never retried with changed intent.
- [ ] Per-step state tracked; resume is idempotent and re-reads state.
- [ ] Completion uses finalization evidence; receipts verified for cluster and freshness.
- [ ] No secret ever reaches the website or backend. Key generation, backup and proofs happen only in a reviewed wallet or isolated signer.
- [ ] Test-network credentials are separate from anything mainnet.

## D. Gate

- [ ] Threat model updated for writes.
- [ ] Independent security review completed; findings resolved or accepted in writing.
- [ ] Kill switch tested: one change disables all writes.
- [ ] Owner approval for mainnet enablement, recorded.
- [ ] If the protocol slips: stay read-only. No substitute registry.
