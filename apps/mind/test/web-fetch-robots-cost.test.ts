import { describe, expect, it } from 'vitest'
import type { Resolver } from '../src/web/address.ts'
import { createFetcher, createSharedWebState, WebError, type FetchImpl } from '../src/web/fetch.ts'

// The reviews of #519, through the fetcher's own path (fake fetch after the address check).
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
  it('over a cap: the host is refused plainly and quickly, at every check', async () => {
    const huge = `User-agent: *\nDisallow: /${'一'.repeat(512_000)}\n`
    const fetcher = open({ 'https://example.com/robots.txt': () => new Response(huge, { status: 200 }) })
    const error = await fetcher.text('https://example.com/a').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WebError)
    expect((error as WebError).message).toContain('the robots file of example.com is too big to read safely')
    expect(fetcher.log.at(-1)?.outcome).toBe('robots-too-big')
    const t0 = performance.now()
    await fetcher.text('https://example.com/b').catch(() => null)
    expect(performance.now() - t0).toBeLessThan(100)
  })

  it('a robots.txt over the 2 MB body cap is never parsed, cut or whole: the host is refused as too big', async () => {
    const huge = `User-agent: *\nAllow: /\n${'#'.repeat(3 * 1024 * 1024)}`
    const fetcher = open({ 'https://example.com/robots.txt': () => new Response(huge, { status: 200 }) })
    const error = await fetcher.text('https://example.com/a').catch((e: unknown) => e)
    expect((error as WebError).message).toContain('the robots file of example.com is too big to read safely')
    expect(fetcher.log.at(-1)?.outcome).toBe('robots-too-big')
  })

  it('hosts refused for a too-big robots.txt are kept within the same 500-host bound as the rest', async () => {
    const shared = createSharedWebState()
    const fetchImpl: FetchImpl = async () => new Response('x', { status: 200, headers: { 'content-length': String(3 * 1024 * 1024) } })
    const fetcher = createFetcher({ fetchImpl, unpinnedForTests: true, resolver: async () => ['93.184.215.14'], shared, open: { blocklist: [] }, sleep: async () => {} })
    for (let i = 0; i < 510; i++) await fetcher.text(`https://h${i}.example.com/a`).catch(() => null)
    expect(shared.robots.size).toBe(500)
    expect(shared.robots.get('h509.example.com')?.parsed).toEqual({ overflow: true })
  })

  it('a large robots.txt within the caps costs under 100 ms a check, redirects included', async () => {
    // 4,000 rules: 400 with a `*` (the most allowed is 500), the rest prefixes.
    const rules = Array.from({ length: 4_000 }, (_, i) => (i < 400 ? `Disallow: /private/${i}/*.php$` : `Disallow: /private/${i}/`)).join('\n')
    const answers: Record<string, () => Response> = { 'https://example.com/robots.txt': () => new Response(`User-agent: *\n${rules}\n`, { status: 200 }) }
    for (let i = 0; i < 5; i++) answers[`https://example.com/r${i}`] = () => new Response(null, { status: 302, headers: { location: `https://example.com/r${i + 1}` } })
    answers['https://example.com/r5'] = () => new Response('done', { status: 200, headers: { 'content-type': 'text/plain' } })
    const fetcher = open(answers)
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
    for (const url of ['https://intranet/', 'https://printer.local/', 'https://db.internal/', 'https://nas.lan/', 'https://router.home.arpa/', 'https://app.localhost/', 'https://mail.corp/']) {
      await expect(fetcher.text(url), url).rejects.toBeInstanceOf(WebError)
    }
    expect(asked).toEqual([])
  })
})
