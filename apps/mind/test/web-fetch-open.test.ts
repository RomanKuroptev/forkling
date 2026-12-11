import { describe, expect, it } from 'vitest'
import { staticResolver, type Resolver } from '../src/web/address.ts'
import { createFetcher, createSharedWebState, DEFAULT_GAP_MS, isLoginRedirect, MAX_PAUSED_HOSTS, WebError, type FetchImpl, type SharedWebState } from '../src/web/fetch.ts'
import { robotsAllowsOpen } from '../src/web/robots.ts'

const NOW = Date.parse('2026-12-08T10:00:00Z')

const HOSTS: Record<string, string[]> = {
  'example.com': ['93.184.215.14'],
  'www.example.com': ['93.184.215.14'],
  'other.example': ['151.101.1.69'],
  'en.wikipedia.org': ['185.15.59.224'],
  'sneaky.example': ['93.184.215.14', '10.0.0.7'],
  'metadata.example': ['169.254.169.254'],
  'mapped.example': ['::ffff:127.0.0.1'],
  'me.example': ['203.0.114.10'],
}

/**
 * The open fetcher with a fake fetch and resolver. `order` records every resolver call and every fetch, in order, so a test can
 * see that the check came first. robots.txt is a 404 unless the table gives one.
 */
function setup(answers: Record<string, () => Response | Promise<Response>>, o: { blocklist?: string[]; self?: string[]; shared?: SharedWebState; resolver?: Resolver } = {}) {
  const order: string[] = []
  const fetched: string[] = []
  const sleeps: number[] = []
  let now = NOW
  const base = o.resolver ?? staticResolver(HOSTS)
  const resolver: Resolver = async (host) => {
    order.push(`resolve ${host}`)
    return base(host)
  }
  const fetchImpl: FetchImpl = async (url) => {
    order.push(`fetch ${url}`)
    fetched.push(url)
    const answer = answers[url]
    if (!answer) {
      if (url.endsWith('/robots.txt')) return new Response('not found', { status: 404 })
      throw new Error(`no answer for ${url}`)
    }
    return answer()
  }
  const shared = o.shared ?? createSharedWebState()
  const make = () =>
    createFetcher({
      fetchImpl,
      unpinnedForTests: true,
      resolver,
      shared,
      open: { blocklist: o.blocklist ?? [], selfAddresses: o.self ?? [] },
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms)
        now += ms
      },
    })
  return { fetcher: make(), make, order, fetched, sleeps, shared, advance: (ms: number) => (now += ms) }
}

const ok = (body: string, headers: Record<string, string> = {}) => () => new Response(body, { status: 200, headers })
const status = (n: number, headers: Record<string, string> = {}) => () => new Response(n >= 300 && n < 400 ? null : 'x', { status: n, headers })
const redirect = (to: string) => status(302, { location: to })

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'no error'
  } catch (error) {
    return error instanceof WebError ? error.code : `not a WebError: ${(error as Error).message}`
  }
}

describe('the open fetcher (spec v5 2.1, decided 7)', () => {
  it('reads any public https host that is not blocked, after robots.txt and the address check', async () => {
    const s = setup({ 'https://example.com/a': ok('hello') })
    expect(await s.fetcher.text('https://example.com/a')).toBe('hello')
    expect(s.order).toEqual(['resolve example.com', 'resolve example.com', 'fetch https://example.com/robots.txt', 'fetch https://example.com/a'])
  })

  it('refuses a blocked host, a credential in the query, plain http and a port, before any lookup', async () => {
    const s = setup({}, { blocklist: ['example.org'] })
    for (const url of ['https://old.reddit.com/r/x', 'https://news.example.org/', 'https://example.com/?api_key=1', 'http://example.com/', 'https://example.com:8443/'])
      expect(await codeOf(s.fetcher.text(url)), url).toBe('not-allowed')
    expect(s.order).toEqual([])
  })

  it('refuses a name with a private address among its answers, a mapped loopback, metadata, and the server itself, without fetching', async () => {
    const s = setup({}, { self: ['203.0.114.10'] })
    for (const url of ['https://sneaky.example/', 'https://mapped.example/', 'https://metadata.example/latest', 'https://me.example/', 'https://nowhere.example/'])
      expect(await codeOf(s.fetcher.text(url)), url).toBe('address')
    // Nothing was fetched at all, not even robots.txt.
    expect(s.fetched).toEqual([])
    expect(s.fetcher.log.filter((l) => l.outcome === 'address').map((l) => l.host)).toEqual(['sneaky.example', 'mapped.example', 'metadata.example', 'me.example', 'nowhere.example'])
  })

  it('refuses a host written as an address', async () => {
    const s = setup({})
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'https://0x7f.1/', 'https://8.8.8.8/']) expect(await codeOf(s.fetcher.text(url)), url).toBe('address')
    expect(s.fetched).toEqual([])
  })

  it('checks the address again at every redirect hop, and refuses a redirect to a private name', async () => {
    const s = setup({ 'https://example.com/go': redirect('https://metadata.example/latest/meta-data') })
    expect(await codeOf(s.fetcher.text('https://example.com/go'))).toBe('address')
    expect(s.fetched).toEqual(['https://example.com/robots.txt', 'https://example.com/go'])
    expect(s.order.at(-1)).toBe('resolve metadata.example')
  })

  it('refuses a redirect to a blocked host or to plain http', async () => {
    const s = setup({ 'https://example.com/a': redirect('https://bit.ly/x'), 'https://example.com/b': redirect('http://example.com/b') })
    expect(await codeOf(s.fetcher.text('https://example.com/a'))).toBe('redirect-not-allowed')
    expect(await codeOf(s.fetcher.text('https://example.com/b'))).toBe('redirect-not-allowed')
  })

  it('follows a redirect to another public host, checking it too', async () => {
    const s = setup({ 'https://example.com/a': redirect('https://other.example/b'), 'https://other.example/b': ok('there') })
    expect(await s.fetcher.text('https://example.com/a')).toBe('there')
    expect(s.order).toContain('resolve other.example')
    expect(s.order.indexOf('resolve other.example')).toBeLessThan(s.order.indexOf('fetch https://other.example/b'))
  })

  it('checks a picture like a page', async () => {
    const s = setup({})
    expect(await codeOf(s.fetcher.bytes('https://metadata.example/cat.png'))).toBe('address')
    expect(s.fetched).toEqual([])
  })

  it('strips tracking parameters and a trailing dot before reading', async () => {
    const s = setup({ 'https://example.com/a?b=1': ok('ok') })
    await s.fetcher.text('https://example.com./a?utm_source=x&b=1&fbclid=y')
    expect(s.fetched.at(-1)).toBe('https://example.com/a?b=1')
  })

  it('says "needs a login" for a 401 and for a redirect to a login page', async () => {
    const s = setup({ 'https://example.com/a': status(401), 'https://example.com/b': redirect('/login?next=/b'), 'https://example.com/c': redirect('https://example.com/accounts/login/') })
    for (const url of ['https://example.com/a', 'https://example.com/b', 'https://example.com/c']) {
      const e = await s.fetcher.text(url).catch((err: WebError) => err)
      expect(e, url).toBeInstanceOf(WebError)
      expect((e as WebError).code).toBe('login')
      expect((e as WebError).message).toMatch(/needs a login/)
    }
  })

  it('knows a login path', () => {
    for (const l of ['/login', '/signin?x=1', 'https://a.example/users/sign_in', '/auth/', '/accounts/login/', '/sso']) expect(isLoginRedirect(l), l).toBe(true)
    for (const l of ['/blog/logins-are-hard', '/author/ann', '/wiki/Moon', '/']) expect(isLoginRedirect(l), l).toBe(false)
  })

  it('waits 5 seconds between requests to a host with no rule, and keeps the allowlist gaps', async () => {
    const s = setup({ 'https://example.com/a': ok('1'), 'https://example.com/b': ok('2'), 'https://en.wikipedia.org/wiki/A': ok('3'), 'https://en.wikipedia.org/wiki/B': ok('4') })
    await s.fetcher.text('https://example.com/a')
    await s.fetcher.text('https://example.com/b')
    await s.fetcher.text('https://en.wikipedia.org/wiki/A')
    await s.fetcher.text('https://en.wikipedia.org/wiki/B')
    expect(s.sleeps).toEqual([DEFAULT_GAP_MS, DEFAULT_GAP_MS, 2000, 2000])
  })

  it('shares the gaps and robots.txt across fetchers in one process', async () => {
    const s = setup({ 'https://example.com/a': ok('1'), 'https://example.com/b': ok('2') })
    await s.fetcher.text('https://example.com/a')
    const second = s.make()
    await second.text('https://example.com/b')
    expect(s.fetched.filter((u) => u.endsWith('robots.txt'))).toHaveLength(1)
    expect(s.sleeps).toEqual([DEFAULT_GAP_MS, DEFAULT_GAP_MS])
  })

  it('treats a 410 robots.txt as no rules and anything else unreadable as a refusal', async () => {
    const s = setup({ 'https://example.com/robots.txt': status(410), 'https://example.com/a': ok('1'), 'https://other.example/robots.txt': status(500) })
    expect(await s.fetcher.text('https://example.com/a')).toBe('1')
    expect(await codeOf(s.fetcher.text('https://other.example/a'))).toBe('robots')
  })

  it("obeys the groups for Claude's agents", async () => {
    const robots = 'User-agent: *\nAllow: /\n\nUser-agent: ClaudeBot\nDisallow: /private/\n'
    const s = setup({ 'https://example.com/robots.txt': ok(robots), 'https://example.com/open': ok('1') })
    expect(await s.fetcher.text('https://example.com/open')).toBe('1')
    expect(await codeOf(s.fetcher.text('https://example.com/private/x'))).toBe('robots')
  })

  it('keeps at most 200 paused hosts', async () => {
    const answers: Record<string, () => Response> = {}
    const hosts: Record<string, string[]> = {}
    for (let i = 0; i < MAX_PAUSED_HOSTS + 5; i++) {
      hosts[`h${i}.example`] = ['93.184.215.14']
      answers[`https://h${i}.example/`] = status(429)
    }
    const s = setup(answers, { resolver: staticResolver(hosts) })
    for (let i = 0; i < MAX_PAUSED_HOSTS + 5; i++) await codeOf(s.fetcher.text(`https://h${i}.example/`))
    expect(Object.keys(s.fetcher.pausedHosts())).toHaveLength(MAX_PAUSED_HOSTS)
  })
})

describe('robotsAllowsOpen (decided 7.6)', () => {
  it('needs the forkling (or *) group and every group naming Claude-User, ClaudeBot or anthropic-ai', () => {
    expect(robotsAllowsOpen('User-agent: *\nDisallow:', '/a')).toBe(true)
    expect(robotsAllowsOpen('User-agent: *\nDisallow: /', '/a')).toBe(false)
    expect(robotsAllowsOpen('User-agent: anthropic-ai\nDisallow: /', '/a')).toBe(false)
    expect(robotsAllowsOpen('User-agent: Claude-User\nDisallow: /x', '/a')).toBe(true)
    expect(robotsAllowsOpen('User-agent: Claude-User\nDisallow: /x', '/x/1')).toBe(false)
    expect(robotsAllowsOpen('User-agent: GPTBot\nDisallow: /', '/a')).toBe(true)
    // A forkling group that allows is not enough when ClaudeBot is kept out.
    expect(robotsAllowsOpen('User-agent: forkling\nAllow: /\n\nUser-agent: ClaudeBot\nDisallow: /', '/a')).toBe(false)
  })
})

describe('no token on the open web (safety review of #519)', () => {
  it('never sends an Authorization header, even on a redirect to a host that has one', async () => {
    const headers: Record<string, string>[] = []
    const fetcher = createFetcher({
      authorization: { 'api.github.com': 'Bearer secret' },
      resolver: staticResolver({ 'example.com': ['93.184.215.14'], 'api.github.com': ['140.82.121.6'] }),
      shared: createSharedWebState(),
      open: { blocklist: [] },
      sleep: async () => {},
      unpinnedForTests: true,
      fetchImpl: async (url, init) => {
        headers.push({ ...(init?.headers as Record<string, string>) })
        if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
        if (url === 'https://example.com/go') return new Response(null, { status: 302, headers: { location: 'https://api.github.com/repos/a/b' } })
        return new Response('{}', { status: 200 })
      },
    })
    await fetcher.text('https://example.com/go')
    expect(headers.length).toBeGreaterThan(2)
    expect(headers.every((h) => !('Authorization' in h))).toBe(true)
  })

  it('still sends it on the allowlist path', async () => {
    let sent: string | undefined
    const fetcher = createFetcher({
      authorization: { 'api.github.com': 'Bearer secret' },
      sleep: async () => {},
      unpinnedForTests: true,
      fetchImpl: async (url, init) => {
        if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
        sent = (init?.headers as Record<string, string>).Authorization
        return new Response('{}', { status: 200 })
      },
    })
    await fetcher.json('https://api.github.com/repos/a/b')
    expect(sent).toBe('Bearer secret')
  })
})

describe('hosts written as numbers, at the fetcher', () => {
  for (const url of ['https://2130706433/', 'https://0177.0.0.1/', 'https://127.1/', 'https://[::ffff:7f00:1]/', 'https://0x7f.1/']) {
    it(`refuses ${url} before any lookup or request`, async () => {
      const { fetcher, order } = setup({})
      await expect(fetcher.text(url)).rejects.toMatchObject({ code: 'address' })
      expect(order).toEqual([])
    })
  }
})

describe('a timeout while the body is read (the second review of #519)', () => {
  it('is a timeout WebError, not a raw error', async () => {
    const stalled = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
          },
        }),
        { status: 200, headers: { 'content-type': 'text/plain' } },
      )
    const { fetcher } = setup({ 'https://example.com/slow': stalled })
    const error = await fetcher.text('https://example.com/slow').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WebError)
    expect((error as WebError).code).toBe('timeout')
    expect(fetcher.log.at(-1)?.outcome).toBe('timeout')
  })
})
