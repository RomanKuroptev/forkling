import type { BudgetLedger } from '@forkling/schema'
import type { ModelId } from '../budget.ts'

/**
 * The model of a plan call or a review call (decided 9). This is lane F's stand-in for `modelFor(kind, ...)` in `budget.ts` (lane C):
 * Opus 5.5, and Sonnet, never lower, within $1.50 of the cap. Swap it for `modelFor` once that is on main.
 */
export const OPUS_FALLBACK_USD = 1.5
export type BuildCallKind = 'buildplan' | 'buildreview'

/** `ledger` is the month's ledger as the guards read it, so its `capUsd` is the effective cap. */
export function modelForBuildCall(_kind: BuildCallKind, ledger: Pick<BudgetLedger, 'capUsd' | 'spentUsd'>): ModelId {
  return ledger.capUsd - ledger.spentUsd <= OPUS_FALLBACK_USD ? 'claude-sonnet-5-5' : 'claude-opus-5-5'
}
