# Indexer

**Status: skeleton.** There is nothing to index until Solana's recovery-key registry exists.

`src/poller.ts` provides only the job discipline the real indexer will need — idempotent keys, bounded retries with exponential backoff, a dead-letter list — with tests. The counting rules live in `packages/core/src/pulse.ts`. No network code here.
