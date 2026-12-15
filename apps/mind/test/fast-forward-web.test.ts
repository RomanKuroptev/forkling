import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SearchResult } from '@forkling/schema'
import { FAKE_PUBLIC_ADDRESS, FAKE_V5_PROPOSAL, FAKE_V5_QUERY, fakeModel, fakeResolver, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from '../src/fast-forward-fakes.ts'
import type { LlmRequest } from '../src/llm.ts'
import { ProposeOutput, ScoutOutput } from '../src/proposals/propose.ts'
import { ReviewOutput } from '../src/proposals/check.ts'
import { TrialReviewOutput } from '../src/proposals/trials.ts'
import { LongGoalReviewV5, SleepRewriteAnswer, WeeklyReview } from '@forkling/schema'

const web = loadRecordedWeb(fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url)))

describe('the recorded web of a v5 dry run', () => {
  it('answers any recorded host, an error page as recorded, and anything else as missing', async () => {
    const f = recordedFetch(web)
    const page = await f('https://jams.example.org/rules')
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('AI-assisted entries are welcome')
    expect((await f('https://gone.example.org/page')).status).toBe(403)
    expect((await f('https://prints.example.org/robots.txt')).status).toBe(404)
    expect(f.requests).toEqual(['https://jams.example.org/rules', 'https://gone.example.org/page', 'https://prints.example.org/robots.txt'])
  })

  it('reads a whole page as text for the fact check, and says plainly when it could not', async () => {
    const r = recordedPageReader(web)
    const page = await r.readFull('https://jams.example.org/rules')
    expect(page).toMatchObject({ ok: true, finalUrl: 'https://jams.example.org/rules' })
    expect(page.ok && page.text).toContain('AI-assisted entries are welcome if they are labelled as such on the entry page.')
    expect(page.ok && page.text).not.toContain('<p>')
    expect(await r.readFull('https://gone.example.org/page')).toEqual({ ok: false, error: 'could not read: 403' })
    expect(await r.readFull('https://nowhere.example.org/')).toEqual({ ok: false, error: 'could not read: 404' })
  })

  it('searches from the recording: a recorded query gets its own results, any other the default list, each booked as one search', async () => {
    const s = recordedSearch(web)
    const own = await s('Game jams that allow AI')
    expect(own.results.map((x) => x.url)).toEqual(['https://jams.example.org/rules'])
    expect(own.searches).toBe(1)
    expect(own.usage.searches).toBe(1)
    const other = await s('something nobody recorded')
    expect(other.results).toHaveLength(web.searches.default.length)
    expect(other.results.length).toBeGreaterThanOrEqual(6)
    for (const x of other.results) SearchResult.parse(x)
    expect(s.queries).toEqual(['Game jams that allow AI', 'something nobody recorded'])
  })

  it('resolves planted names to their private addresses and every other name to a public one, noting each', async () => {
    const resolve = fakeResolver(web)
    expect(await resolve('intranet.example.org')).toEqual(['10.0.0.5'])
    expect(await resolve('sneaky.example.org.')).toEqual(['93.184.216.34', '127.0.0.1'])
    expect(await resolve('jams.example.org')).toEqual([FAKE_PUBLIC_ADDRESS])
    expect([...resolve.asked.keys()]).toEqual(['intranet.example.org', 'sneaky.example.org.', 'jams.example.org'])
  })
})

describe('the fake model in a v5 world', () => {
  const morning = { kind: 'morning', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest
  it('gives each planned step a plain line and the other v5 fields as null', async () => {
    const answer = (await fakeModel({ v5: true }).complete(morning)).parsed as { plan: Record<string, unknown>[] }
    for (const s of answer.plan) {
      expect(typeof s.plain).toBe('string')
      expect((s.plain as string).length).toBeLessThanOrEqual(60)
      expect(s).toMatchObject({ proposal: null, kind: null })
      // Only the day-1 search carries a query.
      expect(s.query).toBe(s.verb === 'wander' ? FAKE_V5_QUERY : null)
    }
  })

  const ask = (kind: string, user: string) => ({ ...morning, kind, user }) as unknown as LlmRequest
  const recorded = loadRecordedWeb(fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url)))
  const pageText = (url: string) => recorded.pages[url]!.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const shown = 'sources: https://jams.example.org/rules https://prints.example.org/sell'

  it('searches and draws the map on day 1, proposes on the next morning, then keeps to the plain days', async () => {
    const llm = fakeModel({ v5: true })
    const verbs = async () => ((await llm.complete(morning)).parsed as { plan: { verb: string; target: string | null }[] }).plan.map((s) => `${s.verb}:${s.target ?? ''}`)
    expect(await verbs()).toEqual([`wander:${FAKE_V5_QUERY}`, 'propose:ways', 'tinker:a colour field 1', 'rest:', 'rest:'])
    // The map comes before the proposal: until the scout call is answered, the morning asks for the map again.
    expect((await verbs())[1]).toBe('propose:ways')
    await llm.complete(ask('scout', shown))
    expect(await verbs()).toEqual([`propose:${FAKE_V5_PROPOSAL}`, 'tinker:a colour field 1', 'rest:', 'rest:'])
    await llm.complete(ask('propose', shown))
    expect((await verbs())[0]).toBe('tinker:a colour field 1')
  })

  it('answers the scout and the proposal only with pages it was shown, quoting them word for word', async () => {
    const llm = fakeModel({ v5: true })
    const map = ScoutOutput.parse((await llm.complete(ask('scout', shown))).parsed)
    expect(map.ways.length).toBe(2)
    for (const w of map.ways) expect(pageText(w.url)).toContain(w.allowsAi)
    expect(ScoutOutput.parse((await llm.complete(ask('scout', 'no sources'))).parsed).ways).toEqual([])
    const proposal = ProposeOutput.parse((await llm.complete(ask('propose', shown))).parsed)
    expect(proposal.facts.filter((f) => f.main)).toHaveLength(1)
    for (const f of proposal.facts) expect(pageText(f.url)).toContain(f.quote)
    expect((await llm.complete(ask('propose', 'no sources'))).parsed).toBeNull()
  })

  it('answers the second reader with one verdict per fact, the 3-day and weekly reviews, and the sleep rewrite on the batch and as a late call', async () => {
    const llm = fakeModel({ v5: true })
    const review = ReviewOutput.parse((await llm.complete(ask('factcheck', '<data source="fact-1">\n</data>\n<data source="fact-2">'))).parsed)
    expect(review.facts).toHaveLength(2)
    expect(review.verdict).toBe('send')
    LongGoalReviewV5.parse((await llm.complete(ask('goalreview', ''))).parsed)
    WeeklyReview.parse((await llm.complete(ask('weekly', ''))).parsed)
    expect(TrialReviewOutput.parse((await llm.complete(ask('trialreview', ''))).parsed).review.length).toBeGreaterThan(0)
    const day = 'starts with "Day 3"\n2026-12-16#1 | made | a thing\n2026-12-16#2 | thought | a thought'
    const late = SleepRewriteAnswer.parse((await llm.complete(ask('sleeplate', day))).parsed)
    expect(late.diary.paragraphs).toEqual([{ text: 'Day 3. I kept to my plan and made what I set out to make.', refs: ['2026-12-16#1'] }])
    const id = await llm.submitBatch({ ...ask('sleep', day), kind: 'sleep' } as never)
    const done = await llm.fetchBatch(id, SleepRewriteAnswer)
    expect(done.status).toBe('done')
    expect(SleepRewriteAnswer.parse(done.status === 'done' ? done.parsed : null).diary.paragraphs[0]!.text).toMatch(/^Day 3\b/)
    // Each night's batch has its own id, as a real one has: the engine books a batch once by its id, so a repeated id left every
    // sleep rewrite after the first night out of the world's ledger (seen in the dry runs of 15 December).
    const next = await llm.submitBatch({ ...ask('sleep', day), kind: 'sleep' } as never)
    expect(next).not.toBe(id)
    expect((await llm.fetchBatch(next, SleepRewriteAnswer)).status).toBe('done')
  })
  it('plans the map on day 1 with build sessions on too (a v5 run with --sessions failed "no map on day 1" without it)', async () => {
    // The sketch and no build step on the map's morning: a session needs 300 points in hand, and the search and the map are paid first.
    const llm = fakeModel({ v5: true, build: true })
    const answer = (await llm.complete(morning)).parsed as { plan: { verb: string; target: string | null }[] }
    expect(answer.plan.map((s) => s.verb)).toEqual(['wander', 'propose', 'tinker', 'rest', 'rest'])
    expect(answer.plan[1]!.target).toBe('ways')
    await llm.complete(ask('scout', ''))
    const next = (await llm.complete(morning)).parsed as { plan: { verb: string }[] }
    expect(next.plan.map((s) => s.verb)).toEqual(['propose', 'build', 'rest', 'rest'])
    const v4 = (await fakeModel({ build: true }).complete(morning)).parsed as { plan: { verb: string }[] }
    expect(v4.plan.map((s) => s.verb)).toEqual(['build', 'rest', 'rest'])
  })
  it('answers as before without v5', async () => {
    const answer = (await fakeModel().complete(morning)).parsed as { plan: Record<string, unknown>[] }
    for (const s of answer.plan) expect(s).not.toHaveProperty('plain')
  })
})
