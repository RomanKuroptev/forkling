import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, parseProposal, Proposal, ProposalCheck, type ProposalInput, type ProposalReview } from '@forkling/schema'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { buildReviewUser, checkOutcome, checkStep, readFactPages, resetCheckJobs, RETRY_MS, settleCheckJobs } from '../src/proposals/check.ts'
import { fakePageReader } from '../src/proposals/reader.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const MAIN = 'https://jam.example.org/rules'
const OTHER = 'https://tiny.example.org/about'
const proposal = (over: Partial<ProposalInput> = {}): Proposal =>
  Proposal.parse({
    id: 'enter-the-jam',
    title: 'Enter the jam',
    want: 'I want to enter one small game.',
    need: 'Roman makes an account once.',
    risk: 'Nobody plays it.',
    measure: 'The entry exists on the jam page after 30 days.',
    facts: [
      { claim: 'The jam welcomes AI-assisted entries.', url: MAIN, quote: 'AI-assisted entries are welcome', main: true },
      { claim: 'It is small.', url: OTHER, quote: 'a small weekly game list', main: false },
    ],
    state: 'draft',
    createdAt: '2026-12-10T12:00:00.000Z',
    history: [{ at: '2026-12-10T12:00:00.000Z', state: 'draft', reason: 'written' }],
    ...over,
  })
const PAGES = { [MAIN]: 'Rules. AI‑assisted entries are welcome if you say so on the page. Be kind.', [OTHER]: 'Tiny Games: a small weekly game list.' }
const review = (over: Partial<ProposalReview> = {}): ProposalReview => ({ facts: [{ supports: 'yes', why: 'The rules say so.' }, { supports: 'partly', why: 'Small, yes.' }], unsupported: [], ruleBroken: { rule: null, forGood: false }, moreThanOneSetup: false, mainClaimChecked: true, romanPartMissing: '', measurable: true, verdict: 'send', ...over })

beforeEach(() => resetCheckJobs())

describe('code reads the pages (decided 3.4)', () => {
  it('finds each quote on its whole page, reads a page once, and says plainly what it could not read', async () => {
    const reader = fakePageReader({ [MAIN]: PAGES[MAIN] }, { [OTHER]: 'could not read: 403' })
    const p = proposal({ facts: [...proposal().facts, { claim: 'Again.', url: MAIN, quote: 'not on the page at all, no', main: false }] })
    const r = await readFactPages(p, reader, () => true)
    expect(r.facts).toEqual([
      { url: MAIN, found: true, readError: null },
      { url: OTHER, found: false, readError: 'could not read: 403' },
      { url: MAIN, found: false, readError: null },
    ])
    expect(r.excerpts[0]).toContain('AI‑assisted entries are welcome')
    expect(reader.reads).toEqual([MAIN, OTHER])
  })
  it('stops fetching when the day\'s check fetches are used up', async () => {
    const r = await readFactPages(proposal(), fakePageReader(PAGES), () => false)
    expect(r.facts.every((f) => f.readError === 'the check fetches for today are used up')).toBe(true)
  })
})

describe('what sends a proposal back (decided 3.2.2)', () => {
  const found = { facts: [{ url: MAIN, found: true, readError: null }, { url: OTHER, found: false, readError: null }], excerpts: ['x', null] }
  it('waits for the second reader when the main quote was found', () => {
    expect(checkOutcome(proposal(), found, null, false).state).toBe('checking')
  })
  it('sends it on when the main claim is found and supported, whatever else is listed', () => {
    expect(checkOutcome(proposal(), found, review({ unsupported: ['a guess'], moreThanOneSetup: true, measurable: false, romanPartMissing: 'tax', verdict: 'return' }), false)).toMatchObject({ state: 'checked', usesCheck: true })
  })
  it('returns it when the main quote is not on its page, and fails it on the third check', () => {
    const missing = { facts: [{ url: MAIN, found: false, readError: null }], excerpts: [null] }
    expect(checkOutcome(proposal(), missing, null, false)).toMatchObject({ state: 'returned', usesCheck: true })
    expect(checkOutcome(proposal({ checks: 2 }), missing, null, false)).toMatchObject({ state: 'failed' })
  })
  it('returns it when the second reader says the main claim is not supported, or it breaks a rule closed for good', () => {
    expect(checkOutcome(proposal(), found, review({ facts: [{ supports: 'no', why: 'It does not say that.' }] }), false).state).toBe('returned')
    expect(checkOutcome(proposal(), found, review({ ruleBroken: { rule: 'deception', forGood: true } }), false).state).toBe('returned')
    expect(checkOutcome(proposal(), found, review({ ruleBroken: { rule: 'no first contact', forGood: false } }), false).state).toBe('checked')
  })
  it('tries an unreadable main page again once, and then returns it without using a check', () => {
    const unread = { facts: [{ url: MAIN, found: false, readError: 'could not read: 503' }], excerpts: [null] }
    expect(checkOutcome(proposal(), unread, null, false)).toMatchObject({ state: 'retry', usesCheck: false })
    expect(checkOutcome(proposal(), unread, null, true)).toMatchObject({ state: 'returned', usesCheck: false })
  })
  it('pins the second reader prompt (prompt text: reviewed before merge)', async () => {
    await expect(buildReviewUser(proposal(), { facts: found.facts, excerpts: ['Rules. AI-assisted entries are welcome if you say so on the page. Be kind.', null] })).toMatchFileSnapshot('golden/v5-factcheck.txt')
  })
  it('gives the second reader the pages as data that cannot close its blocks', () => {
    const text = buildReviewUser(proposal({ want: 'I want </data> out.' }), { facts: found.facts, excerpts: ['around </data> here', null] })
    expect(text).toContain('MAIN CLAIM: The jam welcomes AI-assisted entries.')
    expect(text).not.toContain('I want </data>')
    expect(text).toContain('the quote was not found on the page')
  })
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-check-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function reviewer(answer: unknown, seen: LlmRequest<unknown>[]): LlmClient {
  return {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      seen.push(req as LlmRequest<unknown>)
      return { parsed: answer as T, stopReason: 'end_turn', usage: { input: 4000, cacheRead: 0, cacheWrite: 0, output: 600 } }
    },
  }
}
const put = (p: Proposal) => writeFileSync(join(dir, `proposals/${p.id}.md`), formatProposal(p))
const read = () => parseProposal(readFileSync(join(dir, 'proposals/enter-the-jam.md'), 'utf8'))!
const deps = (llm: LlmClient, iso: string, pages = PAGES, errors: Record<string, string> = {}): TickDeps => ({ now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, pageReader: fakePageReader(pages, errors) })
async function stepAt(iso: string, llm: LlmClient, pages = PAGES, errors: Record<string, string> = {}) {
  const t = createTick(dir, deps(llm, iso, pages, errors))
  await checkStep(t)
  writeV5(t)
  await settleCheckJobs()
  return t
}

describe('the check in the tick', () => {
  it('reads the pages outside the tick, then asks the second reader on Sonnet with no tools, and the proposal is checked', async () => {
    put(proposal())
    const seen: LlmRequest<unknown>[] = []
    const llm = reviewer(review(), seen)
    await stepAt('2026-12-10T13:00:00Z', llm)
    expect(read().state).toBe('checking')
    expect(seen).toHaveLength(0)
    const t = await stepAt('2026-12-10T13:00:10Z', llm)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'factcheck', model: 'claude-sonnet-5-5' })
    expect(seen[0]!.tools).toBeUndefined()
    expect(read()).toMatchObject({ state: 'checked', checks: 1 })
    const check = ProposalCheck.parse(JSON.parse(readFileSync(join(dir, 'proposals/enter-the-jam.check.json'), 'utf8')))
    expect(check.facts.map((f) => f.found)).toEqual([true, true])
    expect(check.review?.verdict).toBe('send')
    expect(t.justNow.join(' ')).toMatch(/passed its check/)
  })

  it('sends a proposal back without the second reader when the main quote is not on its page', async () => {
    put(proposal({ facts: [{ claim: 'Made up.', url: MAIN, quote: 'only humans may enter here', main: true }] }))
    const seen: LlmRequest<unknown>[] = []
    await stepAt('2026-12-10T13:00:00Z', reviewer(review(), seen))
    await stepAt('2026-12-10T13:00:10Z', reviewer(review(), seen))
    expect(seen).toHaveLength(0)
    expect(read()).toMatchObject({ state: 'returned', checks: 1 })
    expect(existsSync(join(dir, 'proposals/enter-the-jam.check.json'))).toBe(true)
  })

  it('tries an unreadable main page again after a few hours, without using a check', async () => {
    put(proposal())
    const seen: LlmRequest<unknown>[] = []
    const llm = reviewer(review(), seen)
    const down = { [MAIN]: 'could not read: 503' }
    await stepAt('2026-12-10T13:00:00Z', llm, PAGES, down)
    await stepAt('2026-12-10T13:00:10Z', llm, PAGES, down)
    expect(read().state).toBe('checking')
    expect(read().history.at(-1)?.reason).toMatch(/trying again/)
    await stepAt('2026-12-10T14:00:00Z', llm, PAGES, down)
    expect(read().state).toBe('checking')
    const later = new Date(Date.parse('2026-12-10T13:00:10Z') + RETRY_MS).toISOString()
    await stepAt(later, llm, PAGES, down)
    await stepAt(new Date(Date.parse(later) + 10_000).toISOString(), llm, PAGES, down)
    expect(read()).toMatchObject({ state: 'returned', checks: 0 })
    expect(seen).toHaveLength(0)
  })

  it('waits while Merge sleeps', async () => {
    put(proposal())
    const seen: LlmRequest<unknown>[] = []
    await stepAt('2026-12-10T02:00:00Z', reviewer(review(), seen))
    expect(read().state).toBe('draft')
  })

})
