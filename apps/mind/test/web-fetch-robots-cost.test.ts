import { describe, expect, it } from 'vitest'
import type { Resolver } from '../src/web/address.ts'
import { createFetcher, createSharedWebState, WebError, type FetchImpl } from '../src/web/fetch.ts'

// The third review of #519, through the fetcher's own path (fake fetch after the address check).
function open(answers: Record<string, () => Response>, resolver: Resolver = async () => ['93.184.215.14']) {
  const fetchImpl: FetchImpl = async (url) => {
    const answer = answers[url]
    if (answer) return answer()
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
    throw new Error(`no answer for ${url}`)
  }
  return createFetcher({ fetchImpl, unpinnedForTests: true, resolver, shared: createSharedWebState(), open: { blocklist: [] }, sleep: async () => {} })
}

describe('a hostile robots.txt through the fetcher', () => {
  it('is parsed once when read: with a 500 KiB rule of non-ASCII characters each check stays under 100 ms, redirects included', async () => {
    const huge = `User-agent: *\nDisallow: /${'一'.repeat(512_000)}\n`
    const answers: Record<string, () => Response> = { 'https://example.com/robots.txt': () => new Response(huge, { status: 200 }) }
    for (let i = 0; i < 5; i++) answers[`https://example.com/r${i}`] = () => new Response(null, { status: 302, headers: { location: `https://example.com/r${i + 1}` } })
    answers['https://example.com/r5'] = () => new Response('done', { status: 200, headers: { 'content-type': 'text/plain' } })
    const fetcher = open(answers)
    // The first fetch reads and parses robots.txt.
    expect(await fetcher.text('https://example.com/r5')).toBe('done')
    const t0 = performance.now()
    expect(await fetcher.text('https://example.com/r0')).toBe('done')
    // Six checks: the start and five redirects, each against the kept parsed rules.
    expect((performance.now() - t0) / 6).toBeLessThan(100)
  })
})

describe('internal names at the fetcher', () => {
  it('are refused before any lookup', async () => {
    const asked: string[] = []
    const fetcher = open({}, async (h) => (asked.push(h), ['93.184.215.14']))
    for (const url of ['https://intranet/', 'https://printer.local/', 'https://db.internal/', 'https://nas.lan/', 'https://router.home.arpa/', 'https://app.localhost/']) {
      await expect(fetcher.text(url), url).rejects.toBeInstanceOf(WebError)
    }
    expect(asked).toEqual([])
  })
})
