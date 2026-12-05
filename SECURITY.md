# Security policy

QSHIFT is a read-only tool. It never asks for a seed phrase, a private key, a wallet connection or a signature. **If something calling itself QSHIFT asks you for any of those, it is not QSHIFT — do not proceed.**

## Reporting a vulnerability

Please report privately, not in a public issue:

- Use GitHub's **private vulnerability reporting** on this repository (Security → Report a vulnerability).

Include what you found, how to reproduce it, and the impact you expect. Do not include real secrets or private keys in a report.

What to expect: an acknowledgement, an assessment, and credit in the changelog if you want it. There is no bug bounty at this time.

## What counts

Especially welcome:

- Any input (account bytes, RPC response, manifest, request) that makes QSHIFT report something safer than the evidence supports.
- A label of "PQ authorization verified" or "recovery registered" produced on any cluster today.
- A way to make fixture or mock data appear as live data.
- Script or markup injection through chain-derived text.
- A manifest that verifies after being modified.
- Leakage of the operator's RPC endpoint, or of addresses or client identifiers into logs.
- A way to make the server fetch a URL chosen by a client.

Out of scope: findings that require a malicious RPC provider returning false data on the correct chain (a documented limit — RPC responses are not state proofs), and volumetric denial of service.

## Status of assurance

This code has **not** had an independent security review. Open source is not an audit. Every write-capable feature is disabled and gated by `docs/activation-checklist.md`, which requires independent review before anything is enabled.

## Supported versions

Only the latest commit on the default branch.
