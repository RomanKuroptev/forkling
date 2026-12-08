import { z } from 'zod'
import { BeliefOp } from './memory.ts'

/**
 * One edit to the wants list, in the flat shape a structured answer needs (plain strings, nulls and arrays). `op` says which of
 * the other fields mean anything: an add has `kind`, `text` and `why`, a drop has `id`, a reorder has `ids`. Code turns it into
 * a typed edit and turns down one with a missing part (`wantEditsFrom` in the sim).
 */
export const ReflectionWantEdit = z.object({
  op: z.enum(['add', 'drop', 'reorder']),
  kind: z.enum(['question', 'obsession', 'project']).nullable(),
  text: z.string().nullable(),
  why: z.string().nullable(),
  id: z.string().nullable(),
  ids: z.array(z.string()).nullable(),
})
export type ReflectionWantEdit = z.infer<typeof ReflectionWantEdit>

/**
 * What a reflection returns (spec 9.3). The limits (3 questions, 5 insights, 4 want edits, text lengths) are applied in code, not
 * in the schema, because a structured answer should not fail for being a word too long. Nothing here lets Merge set its own
 * importance, pick the next reflection's time or touch a file: it only says what it thinks.
 */
export const ReflectionAnswer = z.object({
  questions: z.array(z.string()),
  /** Each cites the stream ids it rests on; one that cites nothing real is dropped. */
  insights: z.array(z.object({ text: z.string(), cites: z.array(z.string()) })),
  beliefOps: z.array(BeliefOp),
  wants: z.array(ReflectionWantEdit),
  /** A reason, if the plan for today no longer fits what Merge now wants; null otherwise. */
  planNoLongerFits: z.string().nullable(),
  /** Merge's own page (spec 9.7): the whole new `self/page.md`, up to 300 words of plain text, or null to leave it as it is. Code keeps it only if it fits the limits and the day's one change is unused. */
  page: z.string().nullable(),
})
export type ReflectionAnswer = z.infer<typeof ReflectionAnswer>

/**
 * What the sleep rewrite returns (spec 9.4), at sleep time on the Batch API or, if it is late, as a normal call. Plain strings,
 * nulls and arrays, like the reflection: the limits (250 words, 12 slots, 12 wants, at most half of the wants changed) are applied
 * in code. `wants` is the whole list as Merge now wants it: a kept want keeps its id, a new one has a null id.
 */
export const SleepRewriteAnswer = z.object({
  diary: z.object({
    title: z.string(),
    paragraphs: z.array(z.object({ text: z.string(), refs: z.array(z.string()) })),
  }),
  slots: z.array(z.object({ title: z.string(), text: z.string() })),
  beliefOps: z.array(BeliefOp),
  wants: z.array(z.object({ id: z.string().nullable(), kind: z.enum(['question', 'obsession', 'project']), text: z.string(), why: z.string() })),
  /** Merge's own page (spec 9.7): the whole new `self/page.md`, up to 300 words of plain text, or null to leave it as it is. Code keeps it only if it fits the limits and the day's one change is unused. */
  page: z.string().nullable(),
})
export type SleepRewriteAnswer = z.infer<typeof SleepRewriteAnswer>

/**
 * What the weekly review returns (spec 9.5), on Sunday at 20:00. Plain strings, nulls and arrays like the other answers; the
 * limits (300 words, 8 traits, 30% of the lines, 2 renames) are applied in code. `about` is the whole new `self/about.md`, or null
 * to leave it; `aboutChanges` is the reason for each change, kept beside the copy in `self/history/`.
 */
export const LongGoalReview = z.object({
  action: z.enum(['continue', 'finish', 'drop', 'change']),
  text: z.string().nullable(),
  reason: z.string(),
})
export type LongGoalReview = z.infer<typeof LongGoalReview>

/**
 * The 3-day review under v5, and only then (the shape sent with v5 off is `LongGoalReview`, as it was). `moved` (spec v5 6.1 2a, decided
 * 8.3): what moved in these days, up to 150 words, hard on itself; kept in `mind/reviews/<date>.md` for the next morning, and code acts on
 * none of it. `project` (decided 8.4): the id of the project that is the big work now, or null to leave it as it is.
 */
export const LongGoalReviewV5 = LongGoalReview.extend({ moved: z.string().nullable(), project: z.string().nullable() })
export type LongGoalReviewV5 = z.infer<typeof LongGoalReviewV5>

export const WeeklyReview = z.object({
  about: z.string().nullable(),
  aboutChanges: z.array(z.object({ what: z.string(), why: z.string() })),
  longGoal: LongGoalReview,
  renames: z.array(z.object({ kind: z.enum(['place', 'work']), id: z.string(), name: z.string(), reason: z.string() })),
  /** One optional request to Roman, up to 120 words (spec 9.5), or null. Nothing changes because of it. */
  request: z.string().nullable(),
  /** Spec v4 8: what kind of request it is, and its title (up to 60 characters); null when there is no request. Optional so older answers still parse. */
  requestKind: z.enum(['tool', 'setting', 'other']).nullish(),
  requestTitle: z.string().nullish(),
})
export type WeeklyReview = z.infer<typeof WeeklyReview>
