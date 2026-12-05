# Launch thread (second edition)

Nine posts. Post 1 carries the intro video; posts 2–9 each carry the graphic named beside them. Every post is under 280 characters. Posts 2–5 are for everyone; posts 6–8 are the technical ones.

**1 — video: `qshift-intro-v2.mp4`**

Is your Solana wallet ready for quantum computers?

QSHIFT gives a plain answer for any wallet or token:
✅ fine
⚠️ worth a look
🛑 real risk

No wallet connection. Nothing to sign. Runs in your browser.

https://dosukasol.github.io/qshift/

**2 — `qshift-thread-02-short-version.png`**

The short version: you have time.

On Dec 3 the Solana Foundation published its post-quantum roadmap:
• today: no action needed
• Q1 2027 target: recovery keys for wallets
• end of 2027 target: network upgrade

Goals, not promises. QSHIFT tracks them for you.

**3 — `qshift-thread-03-plain-answer.png`**

Paste an address, get answers a human can read:

• Do I need to migrate now?
• Is it quantum-proof today?
• Is anything wrong right now?
• What should I do?

One verdict on top. The full technical report is still there, folded under “Technical details”.

**4 — `qshift-thread-04-symbols.png`**

Every answer has a symbol, a colour and a word, so nothing depends on colour alone.

✅ OK
⚠️ Review
🛑 Risk
🕓 Not yet
❔ Unknown

“Unknown” is never rounded up to “fine”. If QSHIFT couldn't read something, it says so.

**5 — `qshift-thread-05-your-tokens.png`**

A wallet can be fine while a token inside it isn't.

One tap checks every token you hold:
• can more be minted?
• can balances be frozen?
• can someone move or burn your tokens? (Token-2022 permanent delegate)

Each token gets its own verdict.

**6 — `qshift-thread-06-two-questions.png`**

Under the hood, a report keeps two questions apart:

1. Admin control: what can this role do today? (mint, freeze, permanent delegate, transfer hook, upgrade authority)
2. Cryptographic transition: how is it authorized? (Ed25519, M-of-N multisig, PDA, unknown)

**7 — `qshift-thread-07-proof.png`**

Don't trust it. Check it.

Each report carries the exact account bytes, slots and rule versions behind it, hashed over canonical JSON (RFC 8785 + SHA-256).

Your browser replays the rules: same input, same findings. Only “reproduced” counts as verified.

**8 — `qshift-thread-08-honest.png`**

Tested against the real chain on every push:
• 7/7 live mainnet + devnet scans match public facts
• 0 mismatches in 84 live checks vs the RPC node's own decoder

Clear about limits: not an audit, not a “quantum-safe” badge, never asks for a seed phrase or a signature.

**9 — `qshift-thread-09-links.png`**

Free, open source (Apache-2.0), independent of the Solana Foundation.

Try it: https://dosukasol.github.io/qshift/
Code: https://github.com/DosukaSOL/qshift

Paste a wallet. Get a plain answer.

---

The numbers in post 8 are from GitHub Actions run `ci` on commit `e48b858` (5 December 2026): `live-smoke` 7 of 7, `live-differential` 84 comparisons, 0 mismatches, 1 step skipped (a public endpoint refused `getTokenLargestAccounts`). Re-check them before posting on a later date.
