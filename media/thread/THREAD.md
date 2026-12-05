# Launch thread

Nine posts. Post 1 carries the intro video; posts 2–9 each carry the graphic named beside them. Every post is under 280 characters.

**1 — video: `qshift-intro.mp4`**

Introducing QSHIFT.

Paste any Solana address and see who can sign for it, how each role is authorized, and what the post-quantum transition changes.

No wallet connection. Nothing to sign. Runs in your browser.

https://dosukasol.github.io/qshift/

**2 — `qshift-thread-02-roadmap.png`**

Why now: on Dec 3 the Solana Foundation published its post-quantum roadmap.

• Recovery keys for assets: target Q1 2027
• Quantumglow for consensus: target end of 2027

Their guidance for asset owners today: no action needed. QSHIFT agrees, and never says otherwise.

**3 — `qshift-thread-03-keys.png`**

In plain words: every token, wallet and program answers to keys.

Someone can mint more. Someone can freeze accounts. Someone can upgrade the code.

Before asking “is it quantum-safe?”, ask the simpler question: who holds those keys?

**4 — `qshift-thread-04-two-questions.png`**

A QSHIFT report keeps two questions apart:

1. Admin control: what can this role do today? (mint, freeze, permanent delegate, transfer hook, upgrade authority)
2. Cryptographic transition: how is it authorized? (Ed25519, M-of-N multisig, PDA, or unknown)

**5 — `qshift-thread-05-labels.png`**

Six labels, nothing else.

“Classical authorization observed” means an Ed25519 signature: normal today, a conditional future exposure.

“Unknown” is never rounded up to “fine”. And the two PQ labels can't appear until Solana's registry is live and verified.

**6 — `qshift-thread-06-evidence.png`**

Don't trust it. Check it.

Every report ships with the exact account bytes, slots and rule versions it was computed from, hashed over canonical JSON (RFC 8785 + SHA-256).

Replay the rules in your browser: same input, same answer.

**7 — `qshift-thread-07-never-asks.png`**

What QSHIFT will never ask for:

✕ seed phrase
✕ wallet connection
✕ signature
✕ private key

It is read-only by construction: there is no signing or sending code in the engine, and a test fails if any appears. If a site asks, it isn't QSHIFT.

**8 — `qshift-thread-08-limits.png`**

What it is not:

• not a “quantum-safe” badge or a score
• not an audit (no independent review yet)
• not a wallet, a token or a custody product

Revoking a mint authority removes an admin power. It doesn't make anything post-quantum. We say so on every report.

**9 — `qshift-thread-09-links.png`**

Free, open source (Apache-2.0), zero runtime dependencies, independent of the Solana Foundation.

Try it: https://dosukasol.github.io/qshift/
Code: https://github.com/DosukaSOL/qshift

Paste a mint. See who can sign for it.
