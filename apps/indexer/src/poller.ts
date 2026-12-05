/**
 * Indexer skeleton. There is nothing to index yet — the recovery-key registry does
 * not exist on any cluster — so this file provides only the job discipline the real
 * indexer will need: idempotent event keys, bounded retries with exponential backoff,
 * and a dead-letter list. It performs no network I/O by itself.
 */
export interface Job<T> {
  /** Unique key: running the same key twice must not apply its effect twice. */
  key: string;
  payload: T;
}

export interface RunResult {
  applied: string[];
  skipped: string[];
  deadLettered: { key: string; error: string }[];
}

export interface RunnerOptions {
  maxAttempts: number;
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
}

export function backoffDelay(attempt: number, baseDelayMs: number, capMs = 60_000): number {
  return Math.min(capMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
}

export class JobRunner<T> {
  private readonly done = new Set<string>();
  private readonly opts: RunnerOptions;
  constructor(opts: RunnerOptions) {
    if (!Number.isInteger(opts.maxAttempts) || opts.maxAttempts < 1) throw new Error("maxAttempts must be a positive integer");
    this.opts = opts;
  }
  async run(jobs: readonly Job<T>[], handler: (job: Job<T>) => Promise<void>): Promise<RunResult> {
    const result: RunResult = { applied: [], skipped: [], deadLettered: [] };
    for (const job of jobs) {
      if (this.done.has(job.key)) {
        result.skipped.push(job.key);
        continue;
      }
      let lastError = "";
      let ok = false;
      for (let attempt = 1; attempt <= this.opts.maxAttempts && !ok; attempt++) {
        try {
          await handler(job);
          ok = true;
        } catch (e) {
          lastError = e instanceof Error ? e.message.slice(0, 200) : "error";
          if (attempt < this.opts.maxAttempts) await this.opts.sleep(backoffDelay(attempt, this.opts.baseDelayMs));
        }
      }
      if (ok) {
        this.done.add(job.key);
        result.applied.push(job.key);
      } else {
        result.deadLettered.push({ key: job.key, error: lastError });
      }
    }
    return result;
  }
}
