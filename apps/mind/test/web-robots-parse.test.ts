import { describe, expect, it } from 'vitest'
import { internalName } from '../src/web/blocklist.ts'
import { MAX_PATTERN_CHARS, MAX_RULES, parseRobots, robotsAllows } from '../src/web/robots.ts'

// The third review of #519: robots.txt is parsed once, only the groups that matter are kept, and patterns and rules are capped.
describe('robots.txt parsed once and capped', () => {
  it('cuts a long Disallow to 2 KiB, which only refuses more, and drops a long Allow', () => {
    const long = `/${'a'.repeat(5000)}`
    const parsed = parseRobots(`User-agent: *\nDisallow: ${long}$\nAllow: /b${'b'.repeat(5000)}\nDisallow: /c`)
    const rules = parsed.groups[0]!.rules
    expect(rules).toHaveLength(2)
    expect(rules[0]).toEqual({ allow: false, pattern: long.slice(0, MAX_PATTERN_CHARS) })
    expect(robotsAllows(`User-agent: *\nDisallow: ${long}$`, `${long.slice(0, MAX_PATTERN_CHARS)}zzz`)).toBe(false)
  })

  it('does not leave half a %xx at the end of a cut pattern', () => {
    const p = parseRobots(`User-agent: *\nDisallow: /${'丁'.repeat(1000)}`).groups[0]!.rules[0]!.pattern
    expect(p.length).toBeLessThanOrEqual(MAX_PATTERN_CHARS)
    expect(p).toMatch(/(%[0-9A-F]{2})+$/)
  })

  it('keeps at most MAX_RULES rules, and a group whose Disallows were left out refuses everything', () => {
    const many = Array.from({ length: MAX_RULES + 10 }, (_, i) => `Allow: /ok${i}`).join('\n')
    const robots = `User-agent: *\n${many}\nDisallow: /secret`
    expect(parseRobots(robots).groups[0]!.rules).toHaveLength(MAX_RULES + 1)
    expect(robotsAllows(robots, '/secret')).toBe(false)
    expect(robotsAllows(robots, '/ok5')).toBe(true)
  })

  it('keeps only the groups that can matter', () => {
    const parsed = parseRobots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /a')
    expect(parsed.groups.map((g) => g.agents)).toEqual([['*']])
  })

  it('parses a 500 KiB rule of non-ASCII characters quickly, once', () => {
    const t0 = performance.now()
    const parsed = parseRobots(`User-agent: *\nDisallow: /${'一'.repeat(512_000)}\n`)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(parsed.groups[0]!.rules[0]!.pattern.length).toBeLessThanOrEqual(MAX_PATTERN_CHARS)
  })
})

describe('internal names', () => {
  it('are a single label or end in a local-only suffix; public names and addresses are left alone', () => {
    for (const h of ['intranet', 'printer.local', 'db.internal', 'nas.lan', 'router.home.arpa', 'app.localhost', 'localhost', 'X.LOCAL.']) expect(internalName(h), h).not.toBeNull()
    for (const h of ['example.com', 'local.example.com', 'internal.org', 'lan.party.se', '93.184.215.14', '[2606:2800:220:1::248]']) expect(internalName(h), h).toBeNull()
  })
})
