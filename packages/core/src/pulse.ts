/**
 * Pulse aggregation primitives. Pure. They exist before any registry does so that the
 * counting rules — idempotent replay, rollback reconciliation, honest percentages —
 * are fixed and tested ahead of real data.
 */
import type { PulseMetric } from "@qshift/schemas";

export interface RegistryEvent {
  /** Unique, stable key (e.g. `${signature}:${instructionIndex}`). Replays reuse it. */
  key: string;
  slot: number;
  account: string;
  scheme: string;
  kind: "register" | "remove";
}

export interface RegistryAggregate {
  /** Accounts, not users: one person may control many accounts. */
  registeredAccounts: number;
  byScheme: Record<string, number>;
  eventsApplied: number;
  highestSlot: number | null;
}

/**
 * Folds events into deduplicated per-account state. Applying the same event twice
 * changes nothing; events above `rollbackToSlot` are discarded so a rolled-back fork
 * reconciles to the surviving history.
 */
export function aggregateRegistry(events: readonly RegistryEvent[], rollbackToSlot: number | null = null): RegistryAggregate {
  const unique = new Map<string, RegistryEvent>();
  for (const e of events) {
    if (rollbackToSlot !== null && e.slot > rollbackToSlot) continue;
    if (!unique.has(e.key)) unique.set(e.key, e);
  }
  const ordered = [...unique.values()].sort((a, b) => a.slot - b.slot || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const state = new Map<string, Set<string>>();
  for (const e of ordered) {
    const set = state.get(e.account) ?? new Set<string>();
    if (e.kind === "register") set.add(e.scheme);
    else set.delete(e.scheme);
    if (set.size) state.set(e.account, set);
    else state.delete(e.account);
  }
  const byScheme: Record<string, number> = {};
  for (const set of state.values()) for (const s of set) byScheme[s] = (byScheme[s] ?? 0) + 1;
  return {
    registeredAccounts: state.size,
    byScheme,
    eventsApplied: ordered.length,
    highestSlot: ordered.length ? ordered[ordered.length - 1]!.slot : null,
  };
}

/** A percentage is only produced when the denominator is known and positive. */
export function percentage(numerator: number, denominator: number | null): number | null {
  if (denominator === null || !Number.isFinite(denominator) || denominator <= 0) return null;
  if (!Number.isFinite(numerator) || numerator < 0) return null;
  return Math.round((numerator / denominator) * 10000) / 100;
}

/** Registry metrics before activation: explicitly not available, never zero. */
export function unavailableRegistryMetrics(sourceIds: string[], reason: string): PulseMetric[] {
  const mk = (id: string, title: string): PulseMetric => ({
    id,
    title,
    value: null,
    state: "not-available",
    denominator: null,
    asOf: null,
    sourceIds,
    note: reason,
  });
  return [
    mk("registry.registered-accounts", "Accounts with a registered recovery key"),
    mk("registry.by-scheme", "Registrations by signature scheme"),
    mk("registry.new-registrations", "New registrations per day"),
  ];
}
