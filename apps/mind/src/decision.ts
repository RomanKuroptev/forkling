import { z } from 'zod'
import { PlanStep } from '@forkling/schema'

/**
 * What the model returns, for every kind of thinking. Kept to plain strings, numbers and nulls so it fits structured
 * outputs; everything is checked again by the real schemas and the validator before any of it reaches the world.
 */
export const LlmStep = z.object({
  /** One of the ten mind verbs, spelled exactly. */
  verb: z.string(),
  /** A topic, a place id, a name, an idea or a note id, by verb; null for rest. */
  target: z.string().nullable(),
  reason: z.string(),
  minutes: z.number(),
  /** The want this step serves (its id from the wants list); null for a care step or when there are none yet. */
  wantId: z.string().nullable(),
  /** True to think harder about a tend, write, sketch or found request: costs 30 points. */
  deep: z.boolean().nullable(),
  /** For a tinker: a whole work or a sketch. Null for every other verb. */
  size: z.enum(['full', 'sketch']).nullable(),
})
export type LlmStep = z.infer<typeof LlmStep>

export const Decision = z.object({
  /** One sentence in its own voice: why it does what it does next. */
  thought: z.string(),
  /** Set or replace the long goal. Null leaves it as it is. */
  longGoal: z.object({ text: z.string(), reason: z.string() }).nullable(),
  dropLongGoal: z.boolean(),
  /** Replace the rest of today's plan; the first step starts now. Null keeps the plan. */
  plan: z.array(LlmStep).nullable(),
  planReason: z.string().nullable(),
  /** A reason to stay up late tonight, or null. */
  stayUpLate: z.string().nullable(),
})
export type Decision = z.infer<typeof Decision>

/**
 * Spec v5, only while `v5.on` (decided 8.2, 4.2, 7.10): a step also carries its plain line, the proposal it serves, whether a write is a
 * field note, and a wander's search. Each is null when it does not apply. With v5 off the answer is `Decision`, word for word.
 */
export const LlmStepV5 = LlmStep.extend({
  plain: z.string().nullable(),
  proposal: z.string().nullable(),
  kind: z.enum(['fieldnote']).nullable(),
  /** The description is the only word of the schema the model reads about a search; the wander line says the rest where search can run. */
  query: z.string().nullable().describe("A wander's web search: the words to look for, at most 200 characters. Null when the step does not search."),
})
export type LlmStepV5 = z.infer<typeof LlmStepV5>

export const DecisionV5 = Decision.extend({ plan: z.array(LlmStepV5).nullable() })
export type DecisionV5 = z.infer<typeof DecisionV5>

/** The answer a decide or morning call asks for. */
export const decisionSchema = (v5: boolean) => (v5 ? DecisionV5 : Decision)

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Cuts text to `max` characters, ending in an ellipsis when it had to. */
export const clampText = (text: string, max: number) => {
  if (text.length <= max) return text
  // Never cut between the two halves of a surrogate pair (an emoji, say): a lone half would be posted.
  let end = max - 1
  if (end > 0 && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
  return `${text.slice(0, end).trimEnd()}…`
}

/**
 * A model step as a plan step, with lengths and ranges forced into what the schema allows. Null if it has no content. With `oneLine`
 * (v5 only) the reason is put on one line: step prompts print it outside a data block, where a line break would start a new line.
 */
export function planStepFrom(step: LlmStep & Partial<Pick<LlmStepV5, 'plain' | 'proposal' | 'kind' | 'query'>>, opts: { oneLine?: boolean } = {}): PlanStep | null {
  const reason = opts.oneLine ? step.reason.replace(/\s+/g, ' ').trim() : step.reason.trim()
  const verb = step.verb.trim()
  if (!verb || !reason) return null
  const target = step.target?.trim()
  const wantId = step.wantId?.trim()
  const plain = step.plain?.trim()
  const proposal = step.proposal?.trim()
  const query = step.query?.trim()
  const parsed = PlanStep.safeParse({
    verb,
    ...(target ? { targetId: clampText(target, 120) } : {}),
    reason: clampText(reason, 200),
    ...(wantId ? { wantId: clampText(wantId, 40) } : {}),
    ...(step.deep === true ? { deep: true } : {}),
    ...(step.size ? { size: step.size } : {}),
    minutes: clamp(Math.round(Number.isFinite(step.minutes) ? step.minutes : 10), 1, 240),
    // Spec v5: present only in a v5 answer. The plain line is cut to fit; a proposal id or a search is kept as given, for the plan check.
    ...(plain ? { plain: clampText(plain, 60) } : {}),
    ...(proposal ? { proposal } : {}),
    ...(step.kind === 'fieldnote' ? { kind: 'fieldnote' as const } : {}),
    ...(query ? { query: clampText(query, 200) } : {}),
  })
  return parsed.success ? parsed.data : null
}
