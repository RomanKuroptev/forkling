import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SearchResult } from '@forkling/schema'
import { FAKE_PUBLIC_ADDRESS, fakeModel, fakeResolver, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from '../src/fast-forward-fakes.ts'
import type { LlmRequest } from '../src/llm.ts'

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
    expect(other.results).toHaveLength(4)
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
      expect(s).toMatchObject({ proposal: null, kind: null, query: null })
    }
  })
  it('answers as before without v5', async () => {
    const answer = (await fakeModel().complete(morning)).parsed as { plan: Record<string, unknown>[] }
    for (const s of answer.plan) expect(s).not.toHaveProperty('plain')
  })
})
