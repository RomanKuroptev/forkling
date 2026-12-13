import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { ActTarget, AdapterId, isRunningTrial, type PlanStep } from '@forkling/schema'
import type { Adapter } from '../acts/adapter.ts'
import { ACT_FILE_ROOTS, asText, draftAct, madePathProblem, OPEN_ACT_STATES, readMadeFile } from '../acts/draft.ts'
import { datesTrusted, isGrantedFor, pastBackstop, todayIn } from '../acts/powers.ts'
import { asksFirstIn } from '../acts/queue.ts'
import { clampText } from '../decision.ts'
import type { Tick } from '../tick/context.ts'
import { v5On } from '../tick/v5-seams.ts'
import { mayTry, recordQuestTry, type TryRule } from './quest-mind.ts'
import { readActs, readPowers, readProposalsChecked } from '../world.ts'

/** The verbs whose answer may carry an act (decided 5.1). A build session's answer is lane F's. */
export const ACT_VERBS: ReadonlySet<string> = new Set(['write', 'tinker'])

/** The act a step's answer may carry (C.md, "Lane B, decision.ts, the act draft"). Only in the schema when `actOffer` gave adapters. */
export const ActDraftAnswer = z
  .object({ adapter: AdapterId, targets: z.array(ActTarget).min(1).max(10), files: z.array(z.string().max(200)).max(20), link: z.string().max(500).nullable() })
  .strict()
export type ActDraftAnswer = z.infer<typeof ActDraftAnswer>

/** What a step may offer Merge: the trial it serves and the adapters it may use there, each with whether Roman's yes is needed. */
export interface ActOffer {
  proposal: string
  /** `asks`: Roman's own yes is needed before a send through it (`asksFirstIn`, the queue's own rule). */
  adapters: (Pick<Adapter, 'id' | 'describe'> & { asks: boolean })[]
}

/** After a returned act, one new draft a local day per trial, so a returned act cannot cost a Sonnet check on every step. */
export const REDRAFT: TryRule = { perDay: 1, total: Number.MAX_SAFE_INTEGER, waitMs: 0 }
const redraftKey = (proposal: string) => `actdraft:${proposal}`
const RETURNED = 'returned by the second reader'

/** The step's prompt as it stands, without the act line: an act is never offered beside text from the web or a visitor. */
export interface ActPrompt {
  user: string
  /** The step read web text or a visitor's note into its prompt (a trip's pages, a note it answers), data block or not. */
  untrusted: boolean
}

/**
 * Code's checks before the step's paid call (decided 5.1): the step's answer gets an `act` field only when all hold, so with no trial,
 * no granted adapter or v5 off its prompt and schema are what they were. The same rules `draftAct` checks again when the draft comes
 * back: v5 on, a write or tinker step that carries a proposal, the trial running with dates that can be trusted and not past the
 * backstop, the proposals readable, a granted adapter the engine has, and no open act on the trial. Two more of the lane's own: a step
 * whose prompt carries web text or a visitor's note is never offered one (the coordinator's decision, 13 December: a call that reads
 * web text or notes has no act), and after a returned act only one new draft a local day (`REDRAFT`).
 */
export function actOffer(t: Pick<Tick, 'config' | 'dir' | 'nowIso' | 'nowMs' | 'today' | 'mind' | 'deps'>, step: Pick<PlanStep, 'verb' | 'proposal'>, prompt: ActPrompt): ActOffer | null {
  if (!v5On(t) || !step.proposal || !ACT_VERBS.has(step.verb)) return null
  if (prompt.untrusted || /<\s*data\b/i.test(prompt.user)) return null
  const engine = t.deps.adapters ?? {}
  if (Object.keys(engine).length === 0) return null
  try {
    const today = todayIn(t.dir, t.nowIso)
    if (today === null) return null
    const { proposals, blind } = readProposalsChecked(t.dir)
    if (blind) return null
    const p = proposals.find((x) => x.id === step.proposal)
    if (!p || !isRunningTrial(p.state) || !datesTrusted(p, today) || pastBackstop(p, today)) return null
    const acts = readActs(t.dir).filter((a) => a.proposal === p.id)
    if (acts.some((a) => OPEN_ACT_STATES.has(a.state))) return null
    if (acts.some((a) => a.state === 'failed' && a.reason?.startsWith(RETURNED)) && !mayTry(t, redraftKey(p.id), REDRAFT)) return null
    const powers = readPowers(t.dir)
    const asks = asksFirstIn(t.dir, today)
    const adapters = (p.granted ?? []).filter((id) => Object.hasOwn(engine, id) && isGrantedFor(powers, id, p.id)).map((id) => ({ id, describe: engine[id]!.describe, asks: asks(id, p.id) }))
    return adapters.length > 0 ? { proposal: p.id, adapters } : null
  } catch {
    return null
  }
}

/** Who sees an act before it is sent, as code knows it: the same rule as the queue's, never the model's words. */
export function whoSees(o: ActOffer): string {
  const without = o.adapters.filter((a) => !a.asks).map((a) => a.id)
  if (without.length === 0) return 'Roman sees it before anything is sent.'
  if (without.length === o.adapters.length) return `It is checked before it is sent; Roman has said ${without.length === 1 ? 'this adapter' : 'these adapters'} may go without asking him each time.`
  return `Roman sees it before anything is sent, except through ${without.join(', ')}: an act through ${without.length === 1 ? 'that adapter' : 'those adapters'} is checked and then sent without asking him each time, as he allowed.`
}

/** The one line the step's prompt gets when it may carry an act (for Roman to see). Code picks the last sentence (`whoSees`). */
export function actOfferLine(o: ActOffer): string {
  const adapters = o.adapters.map((a) => `${a.id}: ${clampText(a.describe, 160)}`).join('; ')
  return `This step serves the trial ${o.proposal}. If something you already made should go out as part of that trial, add \`act\`: the adapter (${adapters}), where it goes and the words that go with it, and the files of your own work that are already in your world, as paths under ${ACT_FILE_ROOTS.join(', ')}. Say plainly in it that an AI made it. ${whoSees(o)} Otherwise leave \`act\` null.`
}

/** Words that say plainly an AI made a text: "an AI", "AI-made", "made by AI", "artificial intelligence". */
const SAYS_AI = /\b(?:an AI\b|AI[- ](?:made|written|generated)\b|(?:made|written|generated) by (?:an )?AI\b|artificial intelligence\b)/i
/** Words that deny it: "not an AI", "no AI", "never AI", "without AI", "AI-free". Any of them fails the floor, whatever else the text says. */
const DENIES_AI = /\b(?:not|no|never|without)\s+(?:an?\s+)?AI\b|\bAI[- ]?free\b/i
const sayAi = (text: string) => SAYS_AI.test(text) && !DENIES_AI.test(text)

/** The most of one file the floor reads; a bigger file does not count as saying it. */
const SAYS_AI_FILE_BYTES = 1_000_000

/**
 * Whether the act says, where a reader meets it, that an AI made it (autonomy rule 6; the safety checks of #588): every target's text
 * when one has text, with no denial anywhere in it. Only when no target has text does a file count: one of its text files, read the
 * safe way (`readMadeFile`), with HTML comments taken out. Code's own floor before the second reader, which checks the same.
 */
export function saysAi(draft: Pick<ActDraftAnswer, 'targets' | 'files'>, dir: string): boolean {
  const texts = draft.targets.map((t) => t.text).filter((x): x is string => x !== null && x.trim() !== '')
  if (texts.length > 0) return texts.every(sayAi)
  return draft.files.some((f) => {
    if (madePathProblem(f) !== null) return false
    const read = readMadeFile(dir, f, SAYS_AI_FILE_BYTES)
    const text = read.ok ? asText(read.bytes) : null
    return text !== null && sayAi(text.replace(/<!--[\s\S]*?(?:-->|$)/g, ' '))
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
    recordQuestTry(t, redraftKey(offer.proposal), REDRAFT)
    const today = todayIn(t.dir, t.nowIso)
    // The queue's own rule, asked again now for the adapter the act uses; unknown today asks, as the queue then sends nothing.
    const asks = today === null || asksFirstIn(t.dir, today)(r.act.adapter, r.act.proposal)
    const next = asks ? 'A second reader and then Roman see it before anything is sent.' : 'A second reader checks it, and then it is sent without Roman\'s yes each time, as he allowed for this adapter; its issue is the record.'
    t.notes.push(`act ${r.act.id} drafted for ${offer.proposal}`)
    t.parts.push(`drafted an act for ${offer.proposal}`)
    t.justNow.push(`I drafted an act for the trial ${offer.proposal} (${r.act.id}). ${next}`)
    return
  }
  t.notes.push(`act for ${offer.proposal} refused: ${clampText(r.reason, 160)}`)
  t.justNow.push(`The act I drafted for the trial ${offer.proposal} was refused: ${clampText(r.reason, 160)}.`)
}

/** The one refusal for any path an act may not carry: it says nothing about what is on the disk outside the world (#588). */
export const OUTSIDE_ROOTS = `an act carries only files under ${ACT_FILE_ROOTS.slice(0, -1).join(', ')} or ${ACT_FILE_ROOTS[ACT_FILE_ROOTS.length - 1]}`

/**
 * Code's checks of the lane's own, then `draftAct`'s. Every path is checked by `madePathProblem` (the rule `readMadeFile` uses) before
 * anything touches the disk, with one refusal for all of them. Then a file not written yet is said plainly, so Merge learns the order
 * (the coordinator, 13 December), then the AI floor, then `draftAct`.
 */
function checkedDraft(t: Tick, offer: ActOffer, draft: ActDraftAnswer): ReturnType<typeof draftAct> {
  if (draft.files.some((f) => madePathProblem(f) !== null)) return { ok: false, reason: OUTSIDE_ROOTS }
  const missing = draft.files.find((f) => notYetInWorld(t.dir, f))
  if (missing) return { ok: false, reason: `${clampText(missing, 120)} is not in my world yet; an act can carry it once it is` }
  if (!saysAi(draft, t.dir)) return { ok: false, reason: 'it does not say plainly that an AI made it' }
  return draftAct({ dir: t.dir, proposal: offer.proposal, draft, adapters: t.deps.adapters ?? {}, nowIso: t.nowIso })
}

/**
 * Whether a path that passed `madePathProblem` names nothing yet: each part is looked at with `lstat` (no link is followed; a link on
 * the way stops the walk and is left to `draftAct`'s refusal), and only "no such file" there counts.
 */
function notYetInWorld(dir: string, path: string): boolean {
  let at = dir
  for (const part of path.split('/')) {
    at = join(at, part)
    try {
      if (lstatSync(at).isSymbolicLink()) return false
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT'
    }
  }
  return false
}
