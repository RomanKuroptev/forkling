import { z } from 'zod'
import { AdapterId, isRunningTrial, MAX_WAYS, Proposal, PROPOSAL_LIMITS, PROPOSE_WAYS, Way, WaysMap, type PlanStep } from '@forkling/schema'
import { modelFor } from '../budget.ts'
import { clampText } from '../decision.ts'
import { claimsHuman } from '../honesty.ts'
import type { Tick } from '../tick/context.ts'
import { readProposalCheck } from '../world.ts'
import { quoteInHeldLine, quoteOnPage } from './match.ts'
import { buildProposeFitUser, buildProposeUser, buildScoutUser } from './prompts.ts'
import { knownAddress, questSources, type QuestSource } from './sources.ts'
import { mapDue, mapDueWhy, romanCommented } from './state.ts'
import { questWaits, updateProposal, updateProposalNow } from './steps.ts'
import { writeV5Now } from '../tick/v5-seams.ts'
import { clearQuestTry, mayTry, recordQuestTry, useFetch, type TryRule } from './quest-mind.ts'
import { V5_PATHS } from '../world.ts'

/** What the propose call answers (structured output). Plain strings, checked again by `Proposal` before anything is written. */
export const ProposeOutput = z.object({
  title: z.string(),
  want: z.string(),
  need: z.string(),
  risk: z.string(),
  measure: z.string(),
  facts: z.array(z.object({ claim: z.string(), url: z.string(), quote: z.string(), main: z.boolean() })),
  needs: z.array(z.string()),
  opens: z.string().nullable(),
})
export type ProposeOutput = z.infer<typeof ProposeOutput>

/** What the shorter try answers: the four parts only. The title, facts, needs and opens stay as the first answer gave them. */
export const ProposeFitOutput = z.object({ want: z.string(), need: z.string(), risk: z.string(), measure: z.string() })
export type ProposeFitOutput = z.infer<typeof ProposeFitOutput>

/** The words of the four parts together, counted as `Proposal` counts them (a test holds the two to the same number). */
export const partsWords = (p: Pick<ProposeOutput, 'want' | 'need' | 'risk' | 'measure'>): number =>
  [p.want, p.need, p.risk, p.measure].map((x) => x.trim()).join(' ').trim().split(/\s+/).filter(Boolean).length

/** What the scout call answers: the whole map. */
export const ScoutOutput = z.object({
  ways: z.array(
    z.object({
      kind: z.string(),
      place: z.string(),
      url: z.string(),
      allowsAi: z.string(),
      pay: z.string(),
      evidenceUrl: z.string().nullable(),
      romanPart: z.string(),
      needs: z.string(),
      verdict: z.enum(['propose', 'not-now', 'no']),
      reason: z.string(),
    }),
  ),
})
export type ScoutOutput = z.infer<typeof ScoutOutput>

/** Output limits of the two Opus calls (thinking is billed as output). */
const PROPOSE_MAX_TOKENS = 8000
/** The shorter try writes four parts of at most 250 words, and thinks first. */
export const PROPOSE_FIT_MAX_TOKENS = 4000
const SCOUT_MAX_TOKENS = 12000

export const proposalSlug = (title: string): string =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .replace(/-$/, '') || 'proposal'

/** A new id for `title`: its slug, with `-2`, `-3` … when one exists (a closed id is never reused, decided 3.2.8). */
export function newProposalId(title: string, taken: readonly string[]): string {
  const base = proposalSlug(title)
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

/**
 * The model's proposal, held to the rules code can check (decided 3.1, 3.3.3): every fact's address is one the call was shown, the
 * texts fit their lengths, the needs are powers that exist. Returns the problems when it cannot be a proposal.
 */
export function proposalFrom(out: ProposeOutput, base: Pick<Proposal, 'id' | 'createdAt' | 'checks' | 'issue' | 'sentAt' | 'history'> & { at: string }, sources: readonly QuestSource[], powers: readonly string[]): { proposal: Proposal; dropped: string[] } | { problems: string[]; over?: { words: number; only: boolean } } {
  const dropped: string[] = []
  const facts = out.facts.filter((f) => {
    if (!knownAddress(sources, f.url)) {
      dropped.push(`a fact cites ${clampText(f.url, 80)}, which is not one of the pages you were shown, so it was left out`)
      return false
    }
    // A quote of the wrong length drops that fact only; on the main claim the proposal cannot stand, and the schema says so.
    const q = f.quote.trim().length
    if (!f.main && (q < 12 || q > 300)) {
      dropped.push(`a fact's quote is ${q} characters, outside 12 to 300, so it was left out`)
      return false
    }
    return true
  })
  const needs = out.needs.filter((n) => {
    if (AdapterId.safeParse(n).success && powers.includes(n)) return true
    dropped.push(`"${clampText(n, 40)}" is not a power that exists, so it was left out of needs`)
    return false
  })
  const texts = [out.title, out.want, out.need, out.risk, out.measure, out.opens ?? '', ...facts.map((f) => f.claim)]
  if (texts.some((x) => claimsHuman(x))) return { problems: ['it claimed to be human'] }
  const parsed = Proposal.safeParse({
    id: base.id,
    // On one line: the title is printed in lines of later prompts, outside any data block.
    title: clampText(out.title.replace(/\s+/g, ' ').trim(), 60),
    want: out.want.trim(),
    need: out.need.trim(),
    risk: out.risk.trim(),
    measure: out.measure.trim(),
    facts: facts.slice(0, 8).map((f) => ({ claim: clampText(f.claim.trim(), 200), url: f.url.trim(), quote: f.quote.trim(), main: f.main })),
    needs: needs.slice(0, 2),
    opens: out.opens?.trim() ? clampText(out.opens.trim(), 140) : null,
    state: 'draft',
    checks: base.checks,
    issue: base.issue,
    createdAt: base.createdAt,
    sentAt: base.sentAt,
    answeredAt: null,
    history: [...base.history, { at: base.at, state: 'draft', reason: base.history.length === 0 ? 'written' : 'revised' }].slice(-30),
  })
  if (!parsed.success) {
    const problems = [...dropped, ...parsed.error.issues.map((i) => `${i.path.join('.') || 'proposal'}: ${i.message}`)]
    // Over its words, and whether that is all that is wrong with it (then saying it shorter would make it a proposal).
    const n = partsWords(out)
    return n > PROPOSAL_LIMITS.words ? { problems, over: { words: n, only: parsed.error.issues.length === 1 } } : { problems }
  }
  return { proposal: parsed.data, dropped }
}

/** The map from the scout's answer (decided 4.1.4): rows on pages it was shown, each "allows AI" quote checked word for word. */
export async function mapFrom(out: ScoutOutput, at: string, sources: readonly QuestSource[], readPage: ((url: string) => Promise<string | null>) | null): Promise<{ map: WaysMap; dropped: string[] }> {
  const dropped: string[] = []
  const ways: Way[] = []
  for (const w of out.ways) {
    if (ways.length >= MAX_WAYS) {
      dropped.push(`more than ${MAX_WAYS} rows: the rest were left out`)
      break
    }
    if (!knownAddress(sources, w.url)) {
      dropped.push(`"${clampText(w.place, 60)}" is at an address you were not shown, so the row was left out`)
      continue
    }
    if ([w.kind, w.place, w.allowsAi, w.pay, w.romanPart, w.needs, w.reason].some((x) => claimsHuman(x))) {
      dropped.push(`"${clampText(w.place, 60)}" claimed to be human, so the row was left out`)
      continue
    }
    const quote = w.allowsAi.trim().slice(0, 300)
    let found: boolean | null = false
    if (quote) {
      // Only a page's own words count: a search result's snippet never makes a quote "found", for the map, for Roman or for a note
      // (the fourth review of #548); without a page's own line, the page is read.
      const local = sources.find((s) => s.from !== 'search' && knownAddress([s], w.url))?.lines.some((l) => quoteInHeldLine(quote, l))
      if (local) found = true
      else {
        const page = readPage ? await readPage(w.url) : null
        found = page === null ? null : quoteOnPage(quote, page)
      }
    }
    const evidenceUrl = w.evidenceUrl && knownAddress(sources, w.evidenceUrl) ? w.evidenceUrl.trim() : null
    const row = Way.safeParse({
      kind: clampText(w.kind.trim() || 'unnamed', 60),
      place: clampText(w.place.trim() || 'unnamed', 120),
      url: w.url.trim(),
      allowsAi: { quote, found },
      // Pay without a page that says it is not known (the review of #543).
      pay: evidenceUrl ? clampText(w.pay.trim() || 'unknown', 100) : 'unknown',
      evidenceUrl,
      romanPart: clampText(w.romanPart.trim() || 'unknown', 140),
      needs: clampText(w.needs.trim() || 'none', 40),
      verdict: w.verdict,
      reason: clampText(w.reason.trim() || 'no reason given', 140),
    })
    if (row.success) ways.push(row.data)
    else dropped.push(`"${clampText(w.place, 60)}" did not fit a row: ${row.error.issues[0]?.message ?? 'unknown'}`)
  }
  return { map: WaysMap.parse({ writtenAt: at, ways }), dropped }
}

/** A way rejected earlier stays on the map with its reason (decided 4.1.3), even if the new answer leaves it out. */
export function keepRejected(map: WaysMap, old: WaysMap | null): WaysMap {
  const key = (u: string) => u.trim().replace(/#.*$/, '').replace(/\/$/, '')
  const have = new Set(map.ways.map((w) => key(w.url)))
  const kept = (old?.ways ?? []).filter((w) => w.verdict === 'no' && !have.has(key(w.url)))
  return { ...map, ways: [...map.ways, ...kept].slice(0, MAX_WAYS) }
}

/** The most lines of `whyReturned`; each is cut to 300 characters in the prompt, so the check's block is at most 3,600. */
export const WHY_LINES = 12

/**
 * Why a proposal came back, from its last check, in plain lines for the revision prompt: code's reasons, then what the second reader
 * said, the main claim marked and what sends a proposal back before what is only listed. The prompt puts every line in a data block.
 */
export function whyReturned(t: Pick<Tick, 'dir'>, p: Proposal): string[] {
  const lines = p.history.filter((h) => h.state === 'returned').slice(-2).map((h) => h.reason)
  let check = null
  try {
    check = readProposalCheck(t.dir, p.id)
  } catch {
    check = null
  }
  if (check) {
    // Which fact is the main claim is said, and the main claim comes first: it is what sends a proposal back (decided 3.2.2).
    const order = p.facts.map((f, i) => ({ i, main: f.main })).sort((a, b) => Number(b.main) - Number(a.main))
    const fact = (i: number) => `fact ${i + 1}${p.facts[i]?.main ? ' (the main claim)' : ''}`
    for (const { i } of order) {
      const f = check.facts[i]
      if (f?.readError) lines.push(`${fact(i)}: the page could not be read (${f.readError})`)
      else if (f && !f.found) lines.push(`${fact(i)}: the words were not found on ${f.url}`)
    }
    const r = check.review
    if (r) {
      for (const { i } of order) {
        const f = r.facts[i]
        if (f && f.supports !== 'yes') lines.push(`${fact(i)}: the second reader says the page supports it ${f.supports === 'no' ? 'not at all' : 'only partly'}: ${f.why}`)
      }
      for (const c of r.contradicted) lines.push(`a page contradicts this statement of yours: ${c}`)
      if (r.ruleBroken.rule) lines.push(`it breaks a rule${r.ruleBroken.forGood ? ' that is closed for good' : ' that is closed for now'}: ${r.ruleBroken.rule}`)
      // One line, so it is never lost behind a long list of unsupported statements.
      if (r.romanPartMissing) lines.push(`it leaves out about Roman's part: ${r.romanPartMissing}`)
      for (const o of r.omissions) lines.push(`the second reader says it leaves out: ${o}`)
      if (!r.measurable) lines.push('the measure cannot be counted')
      for (const u of r.unsupported) lines.push(`not supported by a page and not marked as your guess: ${u}`)
    }
  }
  return [...new Set(lines)].slice(0, WHY_LINES)
}

/** Roman's own comments on a proposal, the last 5, oldest first (kept on the proposal by the issue queue). */
const romanSaid = (p: Proposal): string[] => (p.comments ?? []).slice(-5).map((c) => c.text)

/** The powers that exist, by id (the adapters the engine has). What each does comes with lane C's adapters. */
const powersOf = (t: Tick): { id: string; what: string }[] => Object.keys(t.deps.adapters ?? {}).map((id) => ({ id, what: 'an adapter of the engine' }))

const tell = (t: Tick, text: string) => {
  t.justNow.push(text)
  t.remember.push({ at: t.nowIso, kind: 'event', text, verb: 'propose' })
}

/** A propose step that has run its time (spec v5 3.2, decided 3.3): a new proposal, a revision, the end of a trial, or the map. */
export async function proposeStep(t: Tick): Promise<void> {
  const pending = t.pendingPropose
  if (!pending || !t.quest) return
  t.pendingPropose = null
  const { step, index } = pending
  const target = step.targetId?.trim() ?? ''
  // A quest file that did not read is never taken as empty: no proposal and no map is written over it this tick.
  if (questWaits(t, target === PROPOSE_WAYS ? ['proposals', 'ways'] : ['proposals'], 'the propose step', true)) return tell(t, 'I could not do my propose step: one of my quest files could not be read, so it waits.')
  if (target === PROPOSE_WAYS) return scout(t, step, index)
  const known = t.quest.proposals.find((p) => p.id === target || p.title.toLowerCase() === target.toLowerCase())
  if (known?.state === 'review') return tell(t, `I could not end my trial of "${clampText(known.title, 60)}": its review is with Roman, and his label or the 7 days end it.`)
  if (known && isRunningTrial(known.state)) return endTrial(t, known, step)
  return propose(t, step, index, known ?? null)
}

/** Merge ends its own trial (decided 3.2.10): no label, no call, its reason kept. */
function endTrial(t: Tick, p: Proposal, step: PlanStep): void {
  const reason = clampText(step.reason, 200)
  updateProposal(t, { ...p, state: 'ended', endReason: reason, history: [...p.history, { at: t.nowIso, state: 'ended' as const, reason: clampText(`I ended it: ${step.reason}`, 140) }].slice(-30) })
  tell(t, `I ended my trial of "${clampText(p.title, 60)}": ${clampText(step.reason, 140)}`)
  t.parts.push(`ended trial ${p.id}`)
}

/** The Opus calls (propose, scout): booked before the call and on disk at once; with no usable answer, an hour's wait and 1 a day (decided 16.6). */
export const OPUS_TRIES: TryRule = { perDay: 1, total: 1000, waitMs: 3_600_000 }

/**
 * The one try to say an over-long proposal shorter: at most 1 a local day, booked on disk before the call, with no wait and no end
 * (the day's one proposal slot bounds it). It is never cleared, so a second propose step on the same day buys no second try.
 */
export const FIT_TRY_KEY = 'propose-fit'
export const FIT_TRIES: TryRule = { perDay: 1, total: Number.MAX_SAFE_INTEGER, waitMs: 0 }

const LIMIT = PROPOSAL_LIMITS.words

async function propose(t: Tick, step: PlanStep, index: number, known: Proposal | null): Promise<void> {
  const quest = t.quest!
  // The plan check allowed this step when it was made; the state may have moved since (a label, the clock). Check again in code.
  if (!known && quest.proposals.some((p) => p.state === 'waiting')) return tell(t, 'I did not write the proposal: another one is waiting for Roman, and one waits at a time.')
  if (!known && mapDue(quest.ways, quest.proposals)) return tell(t, 'I did not write the proposal: my map of ways is due first.')
  if (known && !['draft', 'returned', 'checked', 'waiting', 'later'].includes(known.state)) return tell(t, `I could not revise "${clampText(known.title, 60)}": it is ${known.state}.`)
  if (known?.state === 'waiting' && !romanCommented(known)) return tell(t, `I could not revise "${clampText(known.title, 60)}": it waits for Roman, and I may revise it only after he comments.`)
  const sources = questSources(t)
  const powers = powersOf(t)
  const user = buildProposeUser({
    title: known?.title ?? step.targetId ?? '',
    reason: step.reason,
    revising: known ? { proposal: known, why: whyReturned(t, known), romanSaid: romanSaid(known), checksLeft: PROPOSAL_LIMITS.checks - known.checks } : null,
    sources,
    map: quest.ways,
    powers,
  })
  if (!mayTry(t, 'propose', OPUS_TRIES)) return tell(t, 'I did not write the proposal: my last tries gave nothing usable, so I wait a while before the next.')
  recordQuestTry(t, 'propose', OPUS_TRIES)
  const model = modelFor('propose', t.budget, t.credits)
  const result = await t.ask('propose', model, user, ProposeOutput, PROPOSE_MAX_TOKENS)
  if (!result) return
  const out = ProposeOutput.safeParse(result.parsed)
  if (out.success) clearQuestTry(t, 'propose')
  if (!out.success) {
    t.notes.push(`propose: no usable answer (stopped: ${result.stopReason ?? 'unknown'})`)
    return
  }
  const id = known?.id ?? newProposalId(out.data.title || step.targetId || 'proposal', quest.proposals.map((p) => p.id))
  const base = { id, at: t.nowIso, createdAt: known?.createdAt ?? t.nowIso, checks: known?.checks ?? 0, issue: known?.issue ?? null, sentAt: known?.sentAt ?? null, history: known?.history ?? [] }
  const from = (o: ProposeOutput) => proposalFrom(o, base, sources, powers.map((p) => p.id))
  let made = from(out.data)
  /** Set when the first answer was over its words and the one shorter try made it fit. */
  let shortened: { from: number; to: number } | null = null
  if ('problems' in made && made.over) {
    // Over its words (the real 7-day run threw away two paid drafts, of 269 and 296 words). Code never cuts Merge's text: when the
    // length is all that is wrong, Merge says it again itself, once, in this step. The pair is the day's one proposal.
    const first = made.over.words
    const count = `its four parts were ${first} words and the limit is ${LIMIT} together`
    const notWritten = (why: string, note: string) => {
      t.notes.push(`propose: not written (${note})`)
      return tell(t, `My proposal could not be written down: ${count}. ${why}`)
    }
    if (!made.over.only) return notWritten(`More was wrong with it too: ${clampText(made.problems.find((p) => !p.includes('words together')) ?? 'it did not fit its form', 140)}.`, made.problems.slice(0, 3).join('; '))
    if (t.asleep) return notWritten('I was asleep, so I did not try to say it shorter.', `${first} words; asleep, no shorter try`)
    if (!mayTry(t, FIT_TRY_KEY, FIT_TRIES)) return notWritten('I had already used my one try to say it shorter today.', `${first} words; the day's shorter try is used`)
    recordQuestTry(t, FIT_TRY_KEY, FIT_TRIES)
    const parts = { want: out.data.want, need: out.data.need, risk: out.data.risk, measure: out.data.measure }
    // The model is picked now, not before the first call: that call was paid for since, and near the cap this one is Sonnet, as a first
    // call there would be. It is booked with the mark `again`, so the Sunday price counts the pair as one proposal.
    const again = await t.ask('propose', modelFor('propose', t.budget, t.credits), buildProposeFitUser({ title: out.data.title || step.targetId || '', parts, words: first }), ProposeFitOutput, PROPOSE_FIT_MAX_TOKENS, { again: true })
    const fit = again ? ProposeFitOutput.safeParse(again.parsed) : null
    if (!fit?.success) return notWritten('My one try to say it shorter gave nothing I could use.', `${first} words; the shorter try gave no usable answer${again ? ` (stopped: ${again.stopReason ?? 'unknown'})` : ''}`)
    made = from({ ...out.data, ...fit.data })
    if ('problems' in made) {
      const second = partsWords(fit.data)
      if (made.over) return notWritten(`My one try to say it shorter came to ${second} words, still over, so nothing was written and nothing was cut.`, `${first} words, then ${second} after the shorter try`)
      return notWritten(`My shorter try was ${second} words, but it did not fit its form: ${clampText(made.problems[0] ?? 'unknown', 120)}.`, `${first} words; the shorter try: ${made.problems.slice(0, 3).join('; ')}`)
    }
    shortened = { from: first, to: partsWords(fit.data) }
    t.notes.push(`propose: ${first} words, said again in ${shortened.to}`)
  }
  if ('problems' in made) {
    t.notes.push(`propose: not written (${made.problems.slice(0, 3).join('; ')})`)
    return tell(t, `My proposal could not be written down: ${clampText(made.problems[0] ?? 'it did not fit its form', 160)}.`)
  }
  for (const d of made.dropped) t.notes.push(`propose: ${d}`)
  updateProposalNow(t, made.proposal)
  t.remember.push({ at: t.nowIso, kind: 'made', text: `${known ? 'revised' : 'wrote'} the proposal "${made.proposal.title}"`, verb: 'propose', goalRef: `today:${index}` })
  t.justNow.push(`I ${known ? 'revised' : 'wrote'} my proposal "${clampText(made.proposal.title, 60)}". Code checks its facts next.${shortened ? ` Its first draft was ${shortened.from} words and the limit is ${LIMIT}, so I said it again shorter, in ${shortened.to}.` : ''}${made.dropped.length > 0 ? ` ${made.dropped.length} part(s) were left out: ${clampText(made.dropped[0]!, 140)}.` : ''}`)
  t.parts.push(`${known ? 'revised' : 'wrote'} proposal ${id}`)
}

async function scout(t: Tick, step: PlanStep, index: number): Promise<void> {
  const quest = t.quest!
  const sources = questSources(t)
  const due = mapDueWhy(quest.ways, quest.proposals)
  const user = buildScoutUser({ reason: step.reason, due, sources, map: quest.ways })
  if (!mayTry(t, 'scout', OPUS_TRIES)) return tell(t, 'I did not redraw my map: my last tries gave nothing usable, so I wait a while before the next.')
  recordQuestTry(t, 'scout', OPUS_TRIES)
  const result = await t.ask('scout', modelFor('scout', t.budget, t.credits), user, ScoutOutput, SCOUT_MAX_TOKENS)
  if (!result) return
  const out = ScoutOutput.safeParse(result.parsed)
  if (out.success) clearQuestTry(t, 'scout')
  if (!out.success) {
    t.notes.push(`scout: no usable answer (stopped: ${result.stopReason ?? 'unknown'})`)
    return
  }
  const reader = t.deps.pageReader
  const made = await mapFrom(out.data, t.nowIso, sources, reader ? readMapPage(t, reader) : null)
  const map = keepRejected(made.map, quest.ways)
  const dropped = made.dropped
  for (const d of dropped) t.notes.push(`scout: ${d}`)
  quest.ways = map
  writeV5Now(t, { path: V5_PATHS.ways, text: `${JSON.stringify(map, null, 2)}\n` })
  writeV5Now(t, { path: V5_PATHS.waysPage, text: renderWays(map) })
  const unread = map.ways.filter((w) => w.allowsAi.quote && w.allowsAi.found === null).length
  t.remember.push({ at: t.nowIso, kind: 'made', text: `my map of ways: ${map.ways.length} rows`, verb: 'propose', goalRef: `today:${index}` })
  t.justNow.push(`I wrote my map of ways: ${map.ways.length} rows, ${map.ways.filter((w) => w.verdict === 'propose').length} worth a proposal.${unread > 0 ? ` ${unread} page(s) could not be read to check their words.` : ''}${dropped.length > 0 ? ` ${dropped.length} row(s) were left out.` : ''}`)
  t.parts.push('wrote the map of ways')
}

/** Check fetches for the map's quotes in one step, at most; each is one of the day's 15 (decided 3.4.4, kept in `MindState.quest`). */
const MAP_CHECK_FETCHES = 5

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function readMapPage(t: Tick, reader: NonNullable<Tick['deps']['pageReader']>) {
  let left = MAP_CHECK_FETCHES
  return async (url: string): Promise<string | null> => {
    if (left <= 0 || !useFetch(t)) return null
    left--
    // A reader that throws is a page not read (the scout call is already paid for); a page that ends on another site is not this one.
    const read = await reader.readFull(url).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
    if (!read.ok) {
      t.notes.push(`scout: could not read ${clampText(url, 80)} (${clampText(read.error, 80)})`)
      return null
    }
    if (hostOf(read.finalUrl) !== hostOf(url)) {
      t.notes.push(`scout: ${clampText(url, 80)} moved to another site, so it is not read`)
      return null
    }
    return read.text
  }
}

/** `quest/ways.md`, made from the map (decided 4.1.4). */
export function renderWays(map: WaysMap): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ')
  const allows = (w: Way) => (w.allowsAi.found === null ? 'page not read' : !w.allowsAi.quote ? 'nothing found' : `"${w.allowsAi.quote}"${w.allowsAi.found ? '' : ' (not found on the page)'}`)
  return [
    '# My map of ways to earn',
    '',
    `Written ${map.writtenAt.slice(0, 10)}. Every row is a place I read; the quotes are checked word for word on their pages.`,
    '',
    '| Kind | Place | What it says about AI | Pay | Roman would | Needs | Verdict | Why |',
    '|---|---|---|---|---|---|---|---|',
    ...map.ways.map((w) => `| ${cell(w.kind)} | [${cell(w.place)}](${w.url}) | ${cell(allows(w))} | ${cell(w.pay)}${w.evidenceUrl ? ` ([source](${w.evidenceUrl}))` : ''} | ${cell(w.romanPart)} | ${cell(w.needs)} | ${w.verdict} | ${cell(w.reason)} |`),
    '',
  ].join('\n')
}
