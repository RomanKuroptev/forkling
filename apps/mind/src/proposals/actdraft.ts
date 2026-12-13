import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { ActTarget, AdapterId, isRunningTrial, type PlanStep } from '@forkling/schema'
import type { Adapter } from '../acts/adapter.ts'
import { ACT_FILE_ROOTS, asText, draftAct, OPEN_ACT_STATES } from '../acts/draft.ts'
import { datesTrusted, isGrantedFor, pastBackstop, pastEnd, todayIn } from '../acts/powers.ts'
import { clampText } from '../decision.ts'
import type { Tick } from '../tick/context.ts'
import { v5On } from '../tick/v5-seams.ts'
import { readActs, readPowers, readProposalsChecked } from '../world.ts'

/** The verbs whose answer may carry an act (decided 5.1). A build session's answer is lane F's. */
export const ACT_VERBS: ReadonlySet<string> = new Set(['write', 'tinker'])

/** The act a step's answer may carry (C.md, "Lane B, decision.ts, the act draft"). Only in the schema when `actOffer` gave adapters. */
export const ActDraftAnswer = z
  .object({ adapter: AdapterId, targets: z.array(ActTarget).min(1).max(10), files: z.array(z.string().max(200)).max(20), link: z.string().max(500).nullable() })
  .strict()
export type ActDraftAnswer = z.infer<typeof ActDraftAnswer>

/** What a step may offer Merge: the trial it serves and the adapters it may use there. */
export interface ActOffer {
  proposal: string
  adapters: Pick<Adapter, 'id' | 'describe'>[]
  /** Whether Roman's yes is needed before a send: false only when every offered adapter is in `actsWithoutAsking` and the trial is not past its end day (#576). */
  asks: boolean
}

/**
 * Code's checks before the step's paid call (decided 5.1): the step's answer gets an `act` field only when all hold, so with no trial,
 * no granted adapter or v5 off its prompt and schema are what they were. The same rules `draftAct` checks again when the draft comes
 * back: v5 on, a write or tinker step that carries a proposal, the trial running with dates that can be trusted and not past the
 * backstop, the proposals readable, a granted adapter the engine has, and no open act on the trial.
 */
export function actOffer(t: Pick<Tick, 'config' | 'dir' | 'nowIso' | 'deps'>, step: Pick<PlanStep, 'verb' | 'proposal'>): ActOffer | null {
  if (!v5On(t) || !step.proposal || !ACT_VERBS.has(step.verb)) return null
  const engine = t.deps.adapters ?? {}
  if (Object.keys(engine).length === 0) return null
  try {
    const today = todayIn(t.dir, t.nowIso)
    if (today === null) return null
    const { proposals, blind } = readProposalsChecked(t.dir)
    if (blind) return null
    const p = proposals.find((x) => x.id === step.proposal)
    if (!p || !isRunningTrial(p.state) || !datesTrusted(p, today) || pastBackstop(p, today)) return null
    if (readActs(t.dir).some((a) => a.proposal === p.id && OPEN_ACT_STATES.has(a.state))) return null
    const powers = readPowers(t.dir)
    const adapters = (p.granted ?? []).filter((id) => Object.hasOwn(engine, id) && isGrantedFor(powers, id, p.id)).map((id) => ({ id, describe: engine[id]!.describe }))
    if (adapters.length === 0) return null
    const without = t.config.actsWithoutAsking ?? []
    const asks = pastEnd(p, today) || adapters.some((a) => !without.includes(a.id))
    return { proposal: p.id, adapters, asks }
  } catch {
    return null
  }
}

/** The one line the step's prompt gets when it may carry an act (for Roman to see). Code picks the last sentence: whether Roman's yes is needed. */
export function actOfferLine(o: ActOffer): string {
  const adapters = o.adapters.map((a) => `${a.id}: ${clampText(a.describe, 160)}`).join('; ')
  const who = o.asks ? 'Roman sees it before anything is sent.' : 'It is checked before it is sent; Roman has said this adapter may go without asking him each time.'
  return `This step serves the trial ${o.proposal}. If something you already made should go out as part of that trial, add \`act\`: the adapter (${adapters}), where it goes and the words that go with it, and the files of your own work that are already in your world, as paths under ${ACT_FILE_ROOTS.join(', ')}. Say plainly in it that an AI made it. ${who} Otherwise leave \`act\` null.`
}

/** Words that say plainly an AI made a text: "an AI", "AI-made", "made by AI", "artificial intelligence". */
const SAYS_AI = /\b(?:an AI\b|AI[- ](?:made|written|generated)\b|(?:made|written|generated) by (?:an )?AI\b|artificial intelligence\b)/i

/**
 * Whether the act says, where a reader meets it, that an AI made it (autonomy rule 6; the safety check of the actcheck slice): every
 * target's text when it has one, else at least one of its text files. Code's own check before the second reader reads it.
 */
export function saysAi(draft: Pick<ActDraftAnswer, 'targets' | 'files'>, dir: string): boolean {
  const texts = draft.targets.map((t) => t.text).filter((x): x is string => x !== null && x.trim() !== '')
  if (texts.length > 0) return texts.every((x) => SAYS_AI.test(x))
  return draft.files.some((f) => {
    try {
      const text = asText(readFileSync(join(dir, f)))
      return text !== null && SAYS_AI.test(text)
    } catch {
      return false
    }
  })
}

/** A step's answer schema with the act field, when it is offered; the schema as it was otherwise. */
export function withAct<T extends z.ZodRawShape>(schema: z.ZodObject<T>, offer: ActOffer | null) {
  return offer ? schema.extend({ act: ActDraftAnswer.nullable() }) : schema
}

/**
 * Hands the act a step's answer carried to `draftAct` (all code, no call): written as `drafted` for the act queue, or refused with a
 * plain reason that goes into the step's result and to Merge. Only an offered step's answer is read for it.
 */
export function landActDraft(t: Tick, offer: ActOffer | null, answer: unknown): void {
  if (!offer || answer === null || typeof answer !== 'object' || !('act' in answer) || answer.act == null) return
  const draft = ActDraftAnswer.safeParse(answer.act)
  const r = draft.success ? checkedDraft(t, offer, draft.data) : { ok: false as const, reason: 'the act did not fit its form' }
  if (r.ok) {
    t.notes.push(`act ${r.act.id} drafted for ${offer.proposal}`)
    t.parts.push(`drafted an act for ${offer.proposal}`)
    t.justNow.push(`I drafted an act for the trial ${offer.proposal} (${r.act.id}). A second reader and then Roman see it before anything is sent.`)
    return
  }
  t.notes.push(`act for ${offer.proposal} refused: ${clampText(r.reason, 160)}`)
  t.justNow.push(`The act I drafted for the trial ${offer.proposal} was refused: ${clampText(r.reason, 160)}.`)
}

/** Code's checks of the lane's own, then `draftAct`'s. A file not on disk yet is said plainly, so Merge learns the order (decided with the coordinator, 13 December). */
function checkedDraft(t: Tick, offer: ActOffer, draft: ActDraftAnswer): ReturnType<typeof draftAct> {
  const missing = draft.files.find((f) => !onDisk(t.dir, f))
  if (missing) return { ok: false, reason: `${clampText(missing, 120)} is not in my world yet; an act can carry it once it is` }
  if (!saysAi(draft, t.dir)) return { ok: false, reason: 'it does not say plainly that an AI made it' }
  return draftAct({ dir: t.dir, proposal: offer.proposal, draft, adapters: t.deps.adapters ?? {}, nowIso: t.nowIso })
}

const onDisk = (dir: string, path: string): boolean => {
  try {
    lstatSync(join(dir, path))
    return true
  } catch {
    return false
  }
}
