import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { internalName, openUrlProblem } from '../src/web/blocklist.ts'
import { MAX_GROUPS, MAX_PATTERN_CHARS, MAX_ROBOTS_CHARS, MAX_RULE_CHARS, MAX_RULES, MAX_STAR_PIECE_CHARS, MAX_STAR_RULES, normalPath, parsedAllows, parseRobots, robotsAllows, robotsAllowsOpen, type ParsedRobots } from '../src/web/robots.ts'

// The reviews of #519: robots.txt is parsed once, only the groups that matter are kept, and over any cap the host is not read.
const groupsOf = (p: ParsedRobots) => (p.overflow ? null : p.groups)

describe('robots.txt over a cap: the host is not read', () => {
  it('a pattern over 2 KiB, Allow or Disallow, overflows', () => {
    const long = `/${'a'.repeat(MAX_PATTERN_CHARS)}`
    expect(parseRobots(`User-agent: *\nDisallow: ${long}`).overflow).toBe(true)
    expect(parseRobots(`User-agent: *\nAllow: ${long}`).overflow).toBe(true)
    expect(parseRobots(`User-agent: *\nDisallow: /${'丁'.repeat(300)}`).overflow).toBe(true)
    expect(robotsAllows(`User-agent: *\nAllow: ${long}`, '/anything')).toBe(false)
    expect(robotsAllowsOpen(`User-agent: *\nAllow: ${long}`, '/anything')).toBe(false)
  })

  it('the first proof of the third review: a Disallow past the rule cap is not lost to an earlier Allow', () => {
    const filler = Array.from({ length: MAX_RULES }, (_, i) => `Disallow: /f${i}`).join('\n')
    const robots = `User-agent: *\nAllow: /p\n${filler}\nDisallow: /p/secret`
    expect(parseRobots(robots).overflow).toBe(true)
    expect(robotsAllows(robots, '/p/secret')).toBe(false)
    expect(robotsAllows(robots, '/p/open')).toBe(false)
  })

  it('the second proof: a long Disallow is never cut to tie with an Allow', () => {
    const long = `/${'a'.repeat(MAX_PATTERN_CHARS + 10)}`
    const robots = `User-agent: *\nAllow: /${'a'.repeat(MAX_PATTERN_CHARS - 1)}\nDisallow: ${long}`
    expect(robotsAllows(robots, long)).toBe(false)
  })

  it('pattern characters past the cap overflow', () => {
    const rules = Array.from({ length: Math.ceil(MAX_RULE_CHARS / 2000) + 1 }, (_, i) => `Disallow: /${String(i).padStart(4, '0')}${'x'.repeat(1990)}`).join('\n')
    expect(parseRobots(`User-agent: *\n${rules}`).overflow).toBe(true)
  })

  it('50,000 groups keep almost nothing: unwanted ones are never kept, wanted ones past the cap overflow', () => {
    // 50,000 unwanted groups are over 500 KiB: the file overflows and nothing of it is kept.
    const unwanted = Array.from({ length: 50_000 }, (_, i) => `User-agent: b${i}\nDisallow: /${i}`).join('\n')
    const t0 = performance.now()
    expect(parseRobots(`${unwanted}\nUser-agent: *\nDisallow: /a`)).toEqual({ overflow: true })
    // Under the 500 KiB, the one group that matters is all that is kept.
    const fewer = Array.from({ length: 10_000 }, (_, i) => `User-agent: b${i}\nDisallow: /${i}`).join('\n')
    expect(groupsOf(parseRobots(`${fewer}\nUser-agent: *\nDisallow: /a`))).toEqual([{ agents: ['*'], rules: [{ allow: false, pattern: '/a' }] }])
    const wanted = Array.from({ length: 50_000 }, () => 'User-agent: *\nDisallow: /x').join('\n')
    expect(parseRobots(wanted).overflow).toBe(true)
    expect(parseRobots(Array.from({ length: MAX_GROUPS }, () => 'User-agent: *\nDisallow: /x').join('\n')).overflow).toBe(false)
    expect(performance.now() - t0).toBeLessThan(1000)
  })

  it('keeps each agent once, and only the agents that matter', () => {
    const parsed = parseRobots('User-agent: *\nUser-agent: *\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /a\n\nUser-agent: GPTBot\nDisallow: /')
    expect(groupsOf(parsed)).toEqual([{ agents: ['*', 'claudebot'], rules: [{ allow: false, pattern: '/a' }] }])
  })

  it('parses a 500 KiB rule of non-ASCII characters quickly, and refuses the host', () => {
    const t0 = performance.now()
    const parsed = parseRobots(`User-agent: *\nDisallow: /${'一'.repeat(512_000)}\n`)
    expect(performance.now() - t0).toBeLessThan(200)
    expect(parsed.overflow).toBe(true)
  })
})

describe('the fifth review of #519', () => {
  it('a rule split by the 500 KiB boundary is never read: over 500 KiB the host is refused', () => {
    // `Disallow: /p/s` and then `Allow: /p/sea` crossing the boundary, which a cut would make `Allow: /p/se`.
    const head = 'User-agent: *\nDisallow: /p/s\n'
    const pad = '#'.repeat(MAX_ROBOTS_CHARS - head.length - 'Allow: /p/se'.length)
    const robots = `${head}${pad}Allow: /p/sea\n`
    expect(robots.length).toBeGreaterThan(MAX_ROBOTS_CHARS)
    expect(parseRobots(robots).overflow).toBe(true)
    expect(robotsAllows(robots, '/p/secret')).toBe(false)
  })

  it('500 KiB of comments and then `Disallow: /` is not ignored: the host is refused', () => {
    const robots = `User-agent: *\n${'#'.repeat(MAX_ROBOTS_CHARS)}\nDisallow: /\n`
    expect(robotsAllows(robots, '/anything')).toBe(false)
  })

  it('a piece after a `*` over 250 characters overflows; at 250 it is kept', () => {
    expect(parseRobots(`User-agent: *\nDisallow: /*${'a'.repeat(MAX_STAR_PIECE_CHARS + 1)}`).overflow).toBe(true)
    expect(parseRobots(`User-agent: *\nDisallow: /*${'a'.repeat(MAX_STAR_PIECE_CHARS)}*b`).overflow).toBe(false)
    // The first piece is a prefix (one startsWith), so it may be long.
    expect(parseRobots(`User-agent: *\nDisallow: /${'a'.repeat(1000)}`).overflow).toBe(false)
  })

  it("the reviewer's two worst files stay fast to check", () => {
    const one = `User-agent: *\n${Array.from({ length: 4900 }, () => `Disallow: /*${'a'.repeat(22)}b`).join('\n')}`
    const two = `User-agent: *\n${Array.from({ length: 260 }, () => `Disallow: /*${'a'.repeat(50)}b${'a'.repeat(450)}`).join('\n')}`
    // The first has 4,900 rules with a `*` (over 500); the second a 501-character piece after its `*`: both overflow, so neither is ever checked.
    expect(parseRobots(one).overflow).toBe(true)
    expect(parseRobots(two).overflow).toBe(true)
    // The worst kept shape: 500 wildcard rules and 4,500 prefixes, against an 8,000-character path.
    const worst = `User-agent: *\n${Array.from({ length: MAX_RULES }, (_, i) => (i < MAX_STAR_RULES ? `Disallow: /*${'a'.repeat(22)}b` : `Disallow: /${'a'.repeat(24)}`)).join('\n')}`
    const parsed = parseRobots(worst)
    expect(parsed.overflow).toBe(false)
    const t0 = performance.now()
    parsedAllows(parsed, `/${'a'.repeat(8000)}`)
    expect(performance.now() - t0).toBeLessThan(100)
  })

  it('more than 500 rules with a `*` overflow', () => {
    const stars = (n: number) => `User-agent: *\n${Array.from({ length: n }, (_, i) => `Disallow: /*.x${i}`).join('\n')}`
    expect(parseRobots(stars(MAX_STAR_RULES)).overflow).toBe(false)
    expect(parseRobots(stars(MAX_STAR_RULES + 1)).overflow).toBe(true)
  })

  it('normalPath joins its pieces once, so a kept pattern is a flat string', () => {
    expect(normalPath(`/${'一'.repeat(3)}`)).toBe(`/${'%E4%B8%80'.repeat(3)}`)
  })
})

describe('every recorded robots.txt of an allowlisted host fits the caps with room', () => {
  const manifest = JSON.parse(readFileSync(join(__dirname, '../../../qa/web-snapshot/manifest.json'), 'utf8')) as { entries: { url: string; file?: string }[] }
  const recorded = manifest.entries.filter((e) => e.url.endsWith('/robots.txt') && e.file)
  it('has some to check', () => expect(recorded.length).toBeGreaterThanOrEqual(5))
  for (const e of recorded) {
    it(e.url, () => {
      const parsed = parseRobots(readFileSync(join(__dirname, '../../../qa/web-snapshot', e.file!), 'utf8'))
      expect(parsed.overflow).toBe(false)
      const groups = groupsOf(parsed)!
      // At most a fifth of each cap, so a real file can grow a lot before it is refused.
      expect(groups.reduce((n, g) => n + g.rules.length, 0)).toBeLessThan(MAX_RULES / 5)
      expect(groups.reduce((n, g) => n + g.rules.reduce((c, r) => c + r.pattern.length, 0), 0)).toBeLessThan(MAX_RULE_CHARS / 5)
    })
  }
})

describe('internal names and long addresses', () => {
  it('are a single label or end in a local-only suffix; public names and addresses are left alone', () => {
    for (const h of ['intranet', 'printer.local', 'db.internal', 'nas.lan', 'router.home.arpa', 'app.localhost', 'localhost', 'X.LOCAL.', 'box.localdomain', 'wiki.intranet', 'mail.corp', 'tv.home', 'git.private']) expect(internalName(h), h).not.toBeNull()
    for (const h of ['example.com', 'local.example.com', 'internal.org', 'lan.party.se', 'home.example', '93.184.215.14', '[2606:2800:220:1::248]']) expect(internalName(h), h).toBeNull()
  })

  it('an address over 8 KiB is refused', () => {
    expect(openUrlProblem(`https://example.com/${'a'.repeat(8 * 1024)}`)).toBe('the address is over 8 KiB')
    expect(openUrlProblem(`https://example.com/${'a'.repeat(1000)}`)).toBeNull()
  })
})
