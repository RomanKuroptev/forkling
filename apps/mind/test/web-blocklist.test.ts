import { describe, expect, it } from 'vitest'
import { BASE_BLOCKLIST, BASE_HOSTS, blockedBy, credentialIn, HOST_WORDS, normalHost, openAllowed, openUrlProblem, stripTracking } from '../src/web/blocklist.ts'

describe('the base blocklist (decided 7.3)', () => {
  it('holds the groups decided names, each entry a lowercase host, once', () => {
    expect(BASE_BLOCKLIST.never).toEqual(expect.arrayContaining(['reddit.com', 'redd.it', 'knowyourmeme.com']))
    expect(BASE_BLOCKLIST.needsLogin).toEqual(
      expect.arrayContaining(['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'linkedin.com', 'threads.net', 'tiktok.com', 'discord.com', 'patreon.com']),
    )
    expect(BASE_BLOCKLIST.shorteners).toEqual(expect.arrayContaining(['bit.ly', 'tinyurl.com', 't.co']))
    expect(BASE_BLOCKLIST.adult.length).toBeGreaterThan(0)
    expect(BASE_BLOCKLIST.betting.length).toBeGreaterThan(0)
    for (const h of BASE_HOSTS) expect(h).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
    expect(HOST_WORDS).toEqual(['casino', 'porn', 'xxx', 'poker', 'slots', 'bet'])
  })

  it('matches the host and every parent domain', () => {
    for (const host of ['reddit.com', 'old.reddit.com', 'www.reddit.com', 'i.redd.it', 'm.facebook.com', 'www.linkedin.com', 'REDDIT.COM', 'reddit.com.'])
      expect(blockedBy(host), host).not.toBeNull()
  })

  it('does not match a host that only ends in the same letters', () => {
    for (const host of ['notreddit.com', 'myx.com', 'en.wikipedia.org', 'esolangs.org', 'example.com', 'reddit.com.example.org'])
      expect(blockedBy(host), host).toBeNull()
  })

  it('blocks host names with the words, and lets the common innocent ones through', () => {
    for (const host of ['bestcasino.example', 'free-porn.example', 'xxx.example', 'pokerroom.example', 'slots-fun.example', 'bet.example', 'bet10.example', 'unibet.example', 'my-bet.example'])
      expect(blockedBy(host), host).not.toBeNull()
    for (const host of ['betterexplained.com', 'beta.example.org', 'bethlehem.example', 'alphabetic.example'])
      expect(blockedBy(host), host).toBeNull()
  })

  it("matches Roman's entries from config the same way", () => {
    expect(blockedBy('news.example.org', ['example.org'])).toBe('example.org is blocked')
    expect(blockedBy('example.org', ['example.org.'])).not.toBeNull()
    expect(blockedBy('example.net', ['example.org'])).toBeNull()
  })

  it('normalises a host: lowercase, no trailing dot', () => {
    expect(normalHost(' Example.COM.. ')).toBe('example.com')
    const t0 = performance.now()
    expect(normalHost(`${'.'.repeat(200_000)}x`)).toHaveLength(200_001)
    expect(performance.now() - t0).toBeLessThan(200)
  })
})

describe('a credential in a query (decided 7.5)', () => {
  it('refuses parameters named like a token, key, secret, password, auth, session, signature or code', () => {
    for (const q of ['token=a', 'access_token=a', 'api_key=a', 'apiKey=a', 'key=a', 'client_secret=a', 'password=a', 'auth=a', 'session=a', 'sessionid=a', 'X-Amz-Signature=a', 'sig=a', 'code=a', 'authcode=a', 'keys=a'])
      expect(credentialIn(`https://example.com/p?${q}`), q).not.toBeNull()
  })

  it('lets ordinary parameters through', () => {
    for (const q of ['q=moths', 'page=2', 'author=ann', 'keyword=sun', 'lang=en', 'id=12', 'title=The_history_of_the_lighthouse_of_sweden'])
      expect(credentialIn(`https://example.com/p?${q}`), q).toBeNull()
  })

  it('refuses a JWT and 32 or more hex or base64 characters as a value', () => {
    expect(credentialIn('https://example.com/p?x=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_DEF-123')).not.toBeNull()
    expect(credentialIn(`https://example.com/p?x=${'a1'.repeat(16)}`)).not.toBeNull()
    expect(credentialIn('https://example.com/p?x=QWxhZGRpbjpvcGVuIHNlc2FtZQQWxhZGRpbjpvcGVu==')).not.toBeNull()
    expect(credentialIn('https://example.com/p?x=Ab3_Ab3-Ab3_Ab3-Ab3_Ab3-Ab3_Ab3-Ab')).not.toBeNull()
    expect(credentialIn(`https://example.com/p?x=${'a1'.repeat(15)}`)).toBeNull()
    expect(credentialIn('https://example.com/p?x=the-long-history-of-lighthouses-in-2024')).toBeNull()
  })

  it('ignores tracking parameters, which are stripped instead', () => {
    expect(credentialIn('https://example.com/p?utm_source=a&fbclid=IwAR0abcdefghijklmnopqrstuvwxyz0123456789')).toBeNull()
  })
})

describe('tracking parameters (decided 7.5)', () => {
  it('strips utm_*, fbclid and gclid and keeps the rest', () => {
    expect(stripTracking('https://example.com/p?utm_source=x&a=1&UTM_Medium=y&fbclid=z&gclid=w')).toBe('https://example.com/p?a=1')
    expect(stripTracking('https://example.com/p?utm_source=x')).toBe('https://example.com/p')
    expect(stripTracking('https://example.com/p?a=1#top')).toBe('https://example.com/p?a=1#top')
    expect(stripTracking('not a url')).toBe('not a url')
  })
})

describe('the open rule on a URL (spec v5 2.1)', () => {
  it('needs https, no port, no login, a host not blocked and no credential', () => {
    expect(openAllowed('https://example.com/a')).toBe(true)
    expect(openUrlProblem('http://example.com/a')).toBe('not https')
    expect(openUrlProblem('https://example.com:8443/a')).toBe('has a port')
    expect(openUrlProblem('https://user:pw@example.com/a')).toBe('has a login in the address')
    expect(openUrlProblem('https://www.reddit.com/r/x')).toBe('reddit.com is blocked')
    expect(openUrlProblem('https://example.com/a?token=1')).toMatch(/credential/)
    expect(openUrlProblem('https://example.org/a', ['example.org'])).toBe('example.org is blocked')
    expect(openUrlProblem('nope')).toBe('not a URL')
  })
})
