import type { ProposalState } from '@forkling/schema'
import { esc } from './md.ts'

/**
 * One stamp per proposal state (decided 10.10), as Roman saw them in the mockups (docs/spec/v5/look/mockups/stamps-*.png). The eleven
 * stamps cover the thirteen states: a proposal being checked is still a draft to a visitor, and a trial in review is still on trial.
 * The owner's first name comes from the one setting (`ownerNameOf`).
 */
const STAMPS: Record<ProposalState, { cls: string; label: (owner: string) => string }> = {
  draft: { cls: 's-draft', label: () => 'DRAFT' },
  checking: { cls: 's-draft', label: () => 'DRAFT' },
  returned: { cls: 's-back', label: () => 'SENT BACK' },
  failed: { cls: 's-failed', label: () => 'FAILED THE CHECK' },
  checked: { cls: 's-checked', label: () => 'CHECKED' },
  waiting: { cls: 's-wait', label: (owner) => `WAITING FOR ${owner.toUpperCase()}` },
  later: { cls: 's-later', label: () => 'LATER' },
  trial: { cls: 's-trial', label: () => 'ON TRIAL' },
  review: { cls: 's-trial', label: () => 'ON TRIAL' },
  no: { cls: 's-no', label: () => 'NO' },
  kept: { cls: 's-kept', label: () => 'KEPT' },
  dropped: { cls: 's-dropped', label: () => 'DROPPED' },
  ended: { cls: 's-ended', label: () => 'ENDED EARLY' },
}

export const stampLabel = (state: ProposalState, owner: string): string => STAMPS[state].label(owner)

/** The stamp of a state. It may wrap inside itself and never sits on top of the words beside it (`.q-props` in v5.css). */
export const stamp = (state: ProposalState, owner: string): string => `<span class="stamp ${STAMPS[state].cls}">${esc(stampLabel(state, owner))}</span>`

/** Dollars as a visitor reads them: `$31`, `$3.50`. */
export const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`
