import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchResult } from '@forkling/schema'
import { SearchDay } from '@forkling/schema'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchOffError, type LlmClient, type SearchRequest } from '../src/llm.ts'
import { checkedResults, createSearchSource, plainSearch, resultOf, runSearch, searchBlockedDomains, searchesLeft, SEARCHES_PER_DAY, searchItem, type SearchSource } from '../src/web/search.ts'
import { readSearchDay } from '../src/world.ts'

const usage = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 5, searches: 1 }
const r = (url: string, title = 'A page', cited: string | null = null): SearchResult => ({ url, title, cited })
const fake = (results: SearchResult[], searches = 1): SearchSource => vi.fn(async () => ({ results, searches, usage: { ...usage, searches } }))

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'search-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (query: string, source: SearchSource, blocklist: string[] = []) => runSearch({ dir, date: '2026-12-08', at: '2026-12-08T10:00:00.000Z', query, source, blocklist })

describe('the blocked domains sent with a search', () => {
  it('are the base hosts and Roman entries as plain ASCII hostnames, once each', () => {
    const d = searchBlockedDomains(['Example.COM.', 'bad host', 'xn--e1afmkfd.example'])
    expect(d).toContain('reddit.com')
    expect(d).toContain('example.com')
    expect(d).toContain('xn--e1afmkfd.example')
    expect(d).not.toContain('bad host')
    expect(new Set(d).size).toBe(d.length)
  })
})

describe('a hit becomes a stored result', () => {
  it('keeps https only, strips tracking and cuts the title and the cited text', () => {
    expect(resultOf({ url: 'http://example.org/', title: 't', pageAge: null, cited: null })).toBeNull()
    expect(resultOf({ url: 'not a url', title: 't', pageAge: null, cited: null })).toBeNull()
    const got = resultOf({ url: 'https://example.org/a?utm_source=x&id=2', title: 'x'.repeat(300), pageAge: null, cited: 'y'.repeat(400) })!
    expect(got.url).toBe('https://example.org/a?id=2')
    expect(got.title).toHaveLength(200)
    expect(got.cited).toHaveLength(300)
  })
})

describe('the real search source', () => {
  it('makes one search call on Haiku with the tool alone and the blocklist', async () => {
    const search = vi.fn(async (_: SearchRequest) => ({ hits: [{ url: 'https://example.org/', title: 'Ex', pageAge: null, cited: null }], errors: [], queries: ['q'], usage, stopReason: 'end_turn' }))
    const source = createSearchSource({ llm: { search } as unknown as LlmClient, blocklist: ['example.net'] })
    const got = await source('pigments')
    expect(got).toEqual({ results: [r('https://example.org/', 'Ex')], searches: 1, usage })
    const req = search.mock.calls[0]![0]
    expect(req).toMatchObject({ kind: 'search', tools: ['web_search'], model: 'claude-haiku-5-5', maxUses: 1 })
    expect(req.blockedDomains).toContain('example.net')
    expect(req.user).toContain('<data kind="search-query">\npigments\n</data>')
  })

  it('says search is off when the client cannot search', async () => {
    await expect(createSearchSource({ llm: {} as LlmClient })('x')).rejects.toBeInstanceOf(SearchOffError)
  })
})

describe('checking results', () => {
  it('drops blocked hosts, credentials, the narrow news rule and repeats, and keeps the rest', () => {
    const got = checkedResults([
      r('https://example.org/a'),
      r('https://www.reddit.com/r/x'),
      r('https://example.org/b?token=abcdefabcdefabcdefabcdefabcdefabcd'),
      r('https://example.org/c', 'The war of 1812'),
      r('https://example.org/d', 'Fine', 'He was killed in action'),
      r('https://example.org/a'),
      r('https://example.org/e', 'Tax rules for small sellers'),
      r('https://mine.example/', 'x'),
    ], ['mine.example'])
    expect(got.results.map((x) => x.url)).toEqual(['https://example.org/a', 'https://example.org/e'])
    expect(got.dropped).toBe(6)
  })
})

describe('one search for a wander step', () => {
  it('stores the search and its checked results in mind/searches/<date>.json', async () => {
    const got = await run('  natural   pigments ', fake([r('https://example.org/a'), r('https://reddit.com/x')]))
    expect(got).toMatchObject({ kind: 'ok', query: 'natural pigments', searches: 1, dropped: 1 })
    const day = readSearchDay(dir, '2026-12-08')!
    expect(SearchDay.parse(day).searches).toEqual([{ at: '2026-12-08T10:00:00.000Z', query: 'natural pigments', results: [r('https://example.org/a')] }])
    expect(searchesLeft(dir, '2026-12-08')).toBe(SEARCHES_PER_DAY - 1)
    expect(searchesLeft(dir, '2026-12-09')).toBe(SEARCHES_PER_DAY)
  })

  it('stores nothing when no search ran', async () => {
    const got = await run('pigments', fake([], 0))
    expect(got.kind).toBe('ok')
    expect(readSearchDay(dir, '2026-12-08')).toBeNull()
  })

  it('makes no call for a query with a word of the narrow news rule', async () => {
    const source = fake([])
    expect(await run('election results', source)).toEqual({ kind: 'news', query: 'election results', word: 'election' })
    expect(await run('tax rules for selling prints', fake([]))).toMatchObject({ kind: 'ok' })
    expect(source).not.toHaveBeenCalled()
  })

  it('stops at 20 searches a day', async () => {
    for (let i = 0; i < SEARCHES_PER_DAY; i++) expect((await run(`query ${i}`, fake([]))).kind).toBe('ok')
    const source = fake([])
    expect(await run('one more', source)).toEqual({ kind: 'limit', query: 'one more' })
    expect(source).not.toHaveBeenCalled()
  })

  it('search is off: a plain state with no usage and nothing stored', async () => {
    const got = await run('pigments', async () => {
      throw new SearchOffError()
    })
    expect(got).toEqual({ kind: 'off', query: 'pigments' })
    expect(plainSearch(got)).toBe('search is off, so I could not search')
    expect(readSearchDay(dir, '2026-12-08')).toBeNull()
  })

  it('a failed call has no usage', async () => {
    const got = await run('pigments', async () => {
      throw new Error('socket hang up')
    })
    expect(got).toEqual({ kind: 'failed', query: 'pigments', reason: 'socket hang up' })
  })

  it('refuses an empty or over-long query', async () => {
    expect((await run('   ', fake([]))).kind).toBe('bad-query')
    expect((await run('x'.repeat(201), fake([]))).kind).toBe('bad-query')
  })
})

describe('the results as an item for the read call', () => {
  it('lists each result with its host and cited words, and offers the results as its links', () => {
    const item = searchItem('ochre', [r('https://example.org/ochre', 'Ochre', 'Ochre is an earth pigment.'), r('https://example.net/red', 'Red')])
    expect(item.title).toBe('Search results for "ochre"')
    expect(item.text).toBe('1. Ochre (example.org)\n   "Ochre is an earth pigment."\n2. Red (example.net)')
    expect(item.links).toEqual([{ title: 'Ochre', url: 'https://example.org/ochre' }, { title: 'Red', url: 'https://example.net/red' }])
    expect(item.images).toEqual([])
    expect(item.open).toBe(true)
  })
})
