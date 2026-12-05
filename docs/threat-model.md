# Threat model

Scope: the read-only release (engine, RPC adapter, API, web, CLI, SDK). There is no signing, no custody and no user account in scope; those need their own threat model before they exist.

## Assets

1. **The user's trust in a label.** A wrong "fine" is the worst outcome this product can cause.
2. **The user's privacy.** Which addresses someone looks at is sensitive.
3. **The operator's RPC credentials.**
4. **Availability** of the hosted service.

There are no user secrets to protect because the system never receives any.

## Threats and mitigations

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| **Misleading security labels** | Six fixed labels; PQ labels unreachable in this ruleset; revoked authority never improves a label; "unknown" for anything unread; tests assert no PQ label on any cluster | Wording can still be misread. Most decoders have only thin live coverage |
| **RPC poisoning or staleness** | Genesis hash checked against the expected chain; every response field validated; slots recorded; reports say RPC answers are not state proofs | A malicious provider on the right chain can return false account data. Multi-provider comparison is not built |
| **Malicious account bytes** | Bounds-checked reader; decoders never throw to the caller; text cleaned of control characters and length-capped; 3,000-case fuzz | Decoder logic errors on layouts never seen live |
| **Dependency cycles and fan-out** | Visited set; depth, node, per-account and total byte bounds; inventory cap | — |
| **Frontend injection** | Chain text rendered with `textContent`; hrefs limited to same-origin paths and https; CSP `default-src 'none'`, `script-src 'self'`, no inline script or style attributes; no third-party script, font or analytics | A browser bug |
| **Wallet phishing** | The site never asks for a wallet connection, seed phrase or signature, and says so on every page. Any page that does is not QSHIFT | Look-alike sites; mitigated only by user habit |
| **Forged or tampered reports** | Digest, snapshot hashes and replay; capability provenance check; authenticity reported as not established | A forger can build a self-consistent manifest from invented bytes. Only a fresh read or a future signature addresses that |
| **Registry spoofing** | No registry code exists; operations return `unsupported`; the activation checklist requires verifying the official program ID | Applies when the registry ships |
| **Mock data leaking into production** | Fixture adapter bound to `localnet`; fixture mode refused when `NODE_ENV=production`; mock registry adapter refuses real clusters; persistent banner | Operator running production without `NODE_ENV=production` and with the flag set |
| **Credential leakage** | RPC URL server-side only; never in errors, logs or client responses; `.env` ignored; secret scan | Operator mistakes outside the repository |
| **SSRF and confused deputy** | The server accepts no URL from clients; RPC endpoints come only from configuration and must be HTTPS; redirects refused; webhooks not implemented | Applies when webhooks ship |
| **Denial of service** | Per-client rate limit; body size caps; scan timeout; bounded caches; header and request timeouts; short cache for repeated scans | Distributed floods; in-memory limiter is per process |
| **Privacy leakage** | No addresses, query strings, IPs or user agents in logs; limiter keyed on a salted hash that changes each start; no cookies; `Referrer-Policy: no-referrer` | The RPC provider sees which accounts the server reads. A reverse proxy may log more than QSHIFT does |
| **Supply-chain compromise** | No runtime dependencies; two dev dependencies | No lockfile yet; CI actions are pinned by tag, not by hash |
| **Replay, unauthorized authority changes, key leakage** | Not applicable: there is no write path and no key | Becomes central when writes exist |

## The static website

The GitHub Pages site has no QSHIFT server, which changes a few things:

| Concern | Position |
| --- | --- |
| Supply chain of the page | Served from this repository's Pages build. Modules are the source with types stripped; no third-party script, font or analytics. A compromise of the repository or of GitHub Pages would compromise the site |
| Network policy | CSP by `<meta>`: `script-src 'self'`, `connect-src https:`. `connect-src` is broad because a visitor may choose their own RPC provider. The page holds no secret to exfiltrate and no script from elsewhere can run |
| Clickjacking | `frame-ancestors` cannot be set from a meta tag. The site has no action that moves value, so framing gains an attacker nothing beyond a misleading presentation |
| Custom RPC endpoint | HTTPS only; URLs with a username or password refused; kept in memory for the tab unless the visitor ticks "Remember" (then in that browser's local storage); never sent anywhere except as the request target; never combined with public endpoints |
| Hostile or faulty RPC provider | Each provider must return the cluster's known genesis hash before its reads are used; responses must be JSON-RPC 2.0, match the request id, carry exactly one of result/error; owner-query results must be owned by the queried program; lamports kept as exact u64. A provider can still lie about account contents: responses are not state proofs |
| Forged or misdated report | Only the outcome "reproduced" is shown as verified. Unknown capability manifest, other engine version or a future timestamp give "inconclusive". Reports are unsigned: integrity, not authenticity |
| Privacy | The RPC operator sees the visitor's IP and requested accounts. QSHIFT sees nothing |
| Look-alike sites | The real site never asks for a wallet, seed phrase or signature. That sentence is on every page |

## Trust boundaries

```
browser  ──HTTPS──▶  QSHIFT API  ──HTTPS──▶  RPC provider  ──▶  cluster
(untrusted input)    (holds RPC URL)         (untrusted answers)
```

Everything crossing a boundary is validated on arrival: request bodies, manifests, RPC responses.

## Out of scope today, required later

Signing flows, key storage, backup and recovery, extension message passing, webhook delivery, API keys and billing, multi-tenant data.
