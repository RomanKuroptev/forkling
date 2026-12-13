import { z } from 'zod'
import { Timestamp } from './intention.ts'

export const CreditKind = z.enum(['earned', 'gift', 'spent'])
export type CreditKind = z.infer<typeof CreditKind>

/**
 * One piece of money in (spec v4 5.3): a donation or anything else Roman credits to the month it arrived in. Only Roman adds to
 * `brain/credits.json`; Merge and the server never write it, which is why it is a file of its own and not part of `brain/budget.json`
 * (the server rewrites that one every tick).
 */
export const Credit = z.object({
  at: Timestamp,
  usd: z.number().positive(),
  /** Where it came from, in a word: `roman`, `donation`. */
  source: z.string().min(1).max(60),
  note: z.string().max(300).default(''),
  /**
   * Spec v5 1.2, decided 6: `earned` is money Merge earned, `gift` a gift from Roman, `spent` Merge's own surplus spent on something
   * Roman agreed to. A credit without a kind is a gift (every credit before v5). Read it with `creditKind`.
   */
  kind: CreditKind.optional(),
  /** True when Merge earned it (spec v5 1.2). `kind` says the same and wins. */
  earned: z.boolean().optional(),
  /** The proposal it came from. */
  proposal: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
  /** The ledger issue comment it was booked from: one credit per comment (decided 6.3). */
  comment: z.number().int().positive().optional(),
  /** The ledger issue that comment is on. A booked credit is dropped only when its comment is gone from this same issue (decided 6.3). */
  issue: z.number().int().positive().optional(),
})
export type Credit = z.infer<typeof Credit>

/** `brain/credits.json`: starts as `{ "credits": [] }`. The effective model cap of a month is `capUsd` plus the credits of that month. */
export const Credits = z.object({ credits: z.array(Credit).default([]) })
export type Credits = z.infer<typeof Credits>

/** The most points that may be held, as the schema and the allowance both name it (spec v4 5.2). */
export const POINTS_HELD_MAX = 1500

/** What a credit is: its `kind`, else earned when `earned` is true, else a gift. The one reader of the two fields. */
export const creditKind = (c: Pick<Credit, 'kind' | 'earned'>): CreditKind => c.kind ?? (c.earned === true ? 'earned' : 'gift')
