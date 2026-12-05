# Wallet

**Status: not started, on purpose.** This workspace contains no key handling and no signing code.

`src/signers.ts` is a gate that makes every signer mode except watch-only unselectable, and refuses any signer or network change that does not come from the user. The watch-only view lives in the web app at `/wallet`.

A wallet that handles keys needs its own threat model, an external audit, remediation and owner sign-off before it touches funds. A wallet that compiles is not a wallet that is ready.
