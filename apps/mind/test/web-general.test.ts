import { describe, expect, it } from 'vitest'
import { PAGE_TOKENS } from '../src/web/clean.ts'
import { estimateTokens } from '../src/budget.ts'
import { createFetcher, createSharedWebState, plainFailure, WebError, type FetchImpl } from '../src/web/fetch.ts'
import { generalPage, mainPart, pageImages, pageLinks, generalTitle, readFullText, readUrl } from '../src/web/sources/index.ts'
import { resolveStart } from '../src/web/start.ts'
import { openAllowed } from '../src/web/blocklist.ts'

const html = (body: string, head = '<title>A page about moths</title>') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`
const words = (n: number, w = 'moth') => Array.from({ length: n }, (_, i) => `${w}${i % 7}`).join(' ')

/** An open fetcher over a table of answers; every host resolves to one public address, and robots.txt is a 404. */
function openFetcher(answers: Record<string, { body: string; type?: string; status?: number }>, blocklist: string[] = []) {
  const fetched: string[] = []
  const fetchImpl: FetchImpl = async (url) => {
    fetched.push(url)
    const a = answers[url]
    if (!a) return new Response('not found', { status: 404 })
    return new Response(a.body, { status: a.status ?? 200, headers: { 'content-type': a.type ?? 'text/html; charset=utf-8' } })
  }
  const fetcher = createFetcher({ fetchImpl, resolver: async () => ['93.184.215.14'], shared: createSharedWebState(), open: { blocklist }, sleep: async () => {} })
  return { fetcher, fetched }
}

describe('the general reader (spec v5 2.1 item 5)', () => {
  it('turns any page into a page item: title, main text, links that pass the open rule, pictures without a licence', async () => {
    const page = html(
      `<nav><a href="/menu">Menu</a></nav><article><h1>Moths</h1><p>${words(400)}</p>
       <a href="/next#part">Next page</a> <a href="https://other.example/x?utm_source=a">Elsewhere</a>
       <a href="https://www.reddit.com/r/moths">Reddit</a> <a href="https://blocked.example/">Blocked by Roman</a>
       <a href="http://plain.example/">Plain http</a> <a href="javascript:void(0)">Script</a> <a href="mailto:a@b.c">Mail</a>
       <img src="/moth.jpg"> <img src="data:image/png;base64,AAAA"></article><footer>Footer words</footer>`,
      '<title>Moths - Example</title><meta property="og:image" content="https://cdn.example/og.png">',
    )
    const { fetcher } = openFetcher({ 'https://example.com/moths': { body: page } }, ['blocked.example'])
    const item = await generalPage(fetcher, 'https://example.com/moths')
    expect(item).toMatchObject({ source: 'example.com', kind: 'page', tier: 'reference', url: 'https://example.com/moths', title: 'Moths - Example' })
    expect(item.text).toContain('moth0')
    expect(item.text).not.toContain('Menu')
    expect(item.text).not.toContain('Footer words')
    expect(item.links.map((l) => l.url)).toEqual(['https://example.com/next', 'https://other.example/x?utm_source=a'])
    expect(item.images).toEqual([
      { url: 'https://cdn.example/og.png', licence: null, credit: null },
      { url: 'https://example.com/moth.jpg', licence: null, credit: null },
    ])
  })

  it('cuts the text to 3,000 tokens', async () => {
    const { fetcher } = openFetcher({ 'https://example.com/long': { body: html(`<p>${words(20_000)}</p>`) } })
    const item = await generalPage(fetcher, 'https://example.com/long')
    expect(estimateTokens(item.text)).toBeLessThanOrEqual(PAGE_TOKENS + 5)
  })

  it('reads plain text as it is, with no links', async () => {
    const { fetcher } = openFetcher({ 'https://example.com/a.txt': { body: words(50), type: 'text/plain' } })
    const item = await generalPage(fetcher, 'https://example.com/a.txt')
    expect(item.text).toContain('moth3')
    expect(item.links).toEqual([])
  })

  it('says plainly when a page comes back empty (a page drawn by scripts) or is not a page of text', async () => {
    const { fetcher } = openFetcher({
      'https://example.com/app': { body: html('<div id="root"></div><script>render()</script>') },
      'https://example.com/file.pdf': { body: '%PDF', type: 'application/pdf' },
    })
    const empty = await generalPage(fetcher, 'https://example.com/app').catch((e: WebError) => e)
    expect((empty as WebError).code).toBe('empty')
    expect(plainFailure(empty)).toBe('could not read: the page came back empty')
    const pdf = await generalPage(fetcher, 'https://example.com/file.pdf').catch((e: WebError) => e)
    expect((pdf as WebError).code).toBe('not-a-page')
  })
})

describe('the full-text mode for the fact check (decided 3.4 item 1)', () => {
  it('gives the whole cleaned page, not cut to 3,000 tokens, with where it came from', async () => {
    const tail = 'the quoted sentence is right at the end of a very long page'
    const { fetcher } = openFetcher({ 'https://example.com/long': { body: html(`<p>${words(20_000)}</p><p>${tail}</p>`) } })
    const full = await readFullText(fetcher, 'https://example.com/long')
    expect(full.url).toBe('https://example.com/long')
    expect(full.title).toBe('A page about moths')
    expect(full.text).toContain(tail)
    expect(estimateTokens(full.text)).toBeGreaterThan(PAGE_TOKENS)
  })

  it('throws a WebError a check can say plainly', async () => {
    const { fetcher } = openFetcher({ 'https://example.com/gone': { body: 'x', status: 410 } })
    const e = await readFullText(fetcher, 'https://example.com/gone').catch((err: unknown) => err)
    expect(plainFailure(e)).toBe('could not read: 410')
    const blocked = await readFullText(fetcher, 'https://www.reddit.com/r/x').catch((err: unknown) => err)
    expect(plainFailure(blocked)).toBe('could not read: the address may not be read')
  })
})

describe('readUrl on the open web', () => {
  it('reads a host with no adapter through the general reader, and refuses a blocked one before any request', async () => {
    const { fetcher, fetched } = openFetcher({ 'https://example.com/moths': { body: html(`<p>${words(10)}</p>`) } })
    expect((await readUrl(fetcher, 'https://example.com/moths')).source).toBe('example.com')
    const before = fetched.length
    await expect(readUrl(fetcher, 'https://old.reddit.com/r/x')).rejects.toMatchObject({ code: 'not-allowed' })
    expect(fetched.length).toBe(before)
  })

  it('keeps the allowlist rule for a fetcher without the open web', async () => {
    const fetcher = createFetcher({ fetchImpl: async () => new Response('x') })
    await expect(readUrl(fetcher, 'https://example.com/moths')).rejects.toMatchObject({ code: 'not-allowed' })
  })
})

describe('the page helpers', () => {
  it('finds the title, the main part, the links and the pictures', () => {
    expect(generalTitle('<meta property="og:title" content="OG"><title>T</title>', 'https://e.example/p')).toBe('OG')
    expect(generalTitle('<h1>Head</h1>', 'https://e.example/p')).toBe('Head')
    expect(generalTitle('', 'https://e.example/p')).toBe('/p')
    expect(mainPart('<body><main>in main</main><p>out</p></body>')).toBe('in main')
    expect(pageLinks('<a href="/a">A</a><a href="/a">A again</a><a href="https://e.example/p">Self</a><a href="/b"><img src="x"></a>', 'https://e.example/p')).toEqual([
      { title: 'A', url: 'https://e.example/a' },
      { title: 'A again', url: 'https://e.example/a' },
    ])
    expect(pageImages('<img src="/a.png"><img src="/a.png"><img src="http://e.example/b.png">', 'https://e.example/').map((i) => i.url)).toEqual(['https://e.example/a.png'])
  })
})

describe('resolveStart on the open web', () => {
  it('starts from any seen address the open rule allows, and never from one it was not shown', () => {
    const readable = (u: string) => openAllowed(u)
    const seen = [{ title: 'Moths', url: 'https://example.com/moths' }]
    expect(resolveStart('https://example.com/moths', [], seen, () => false, readable)).toEqual({ ok: true, kind: 'feed', value: 'https://example.com/moths', url: 'https://example.com/moths' })
    expect(resolveStart('Moths', [], seen, () => false, readable)).toMatchObject({ ok: true, kind: 'topic', url: 'https://example.com/moths' })
    expect(resolveStart('https://example.com/other', [], seen, () => false, readable)).toMatchObject({ ok: false, unseen: true })
    expect(resolveStart('https://www.reddit.com/r/x', [], [{ title: 'R', url: 'https://www.reddit.com/r/x' }], () => false, readable)).toMatchObject({ ok: false, reason: 'https://www.reddit.com/r/x may not be read' })
    // Without the open rule the allowlist still decides.
    expect(resolveStart('https://example.com/moths', [], seen)).toMatchObject({ ok: false, reason: 'https://example.com/moths is not on the allowlist' })
  })
})

describe('plainFailure (spec v5 2.1 item 5b)', () => {
  it('says each failure in plain words', () => {
    expect(plainFailure(new WebError('http', '403 from x', 403))).toBe('could not read: 403')
    expect(plainFailure(new WebError('login', 'x'))).toBe('could not read: needs a login')
    expect(plainFailure(new WebError('address', 'x'))).toBe('could not read: the address is not a public one')
    expect(plainFailure(new WebError('robots', 'x'))).toBe('could not read: the site asks readers like me not to')
    expect(plainFailure(new Error('boom'))).toBe('could not read: boom')
  })
})
