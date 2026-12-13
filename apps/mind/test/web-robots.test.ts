import { describe, expect, it } from 'vitest'
import { matches, MAX_ROBOTS_CHARS, normalPath, robotsAllows, robotsAllowsOpen, slimRobots } from '../src/web/robots.ts'

describe('a robots.txt pattern (safety review of #519)', () => {
  it('matches ordinary rules as before: a prefix, `*` for anything, `$` for the end', () => {
    expect(matches('/wiki/', '/wiki/Moth')).toBe(true)
    expect(matches('/wiki/', '/w/index.php')).toBe(false)
    expect(matches('/*.php', '/w/index.php?x=1')).toBe(true)
    expect(matches('/*.php$', '/w/index.php?x=1')).toBe(false)
    expect(matches('/*.php$', '/w/index.php')).toBe(true)
    expect(matches('/a*b*c', '/axxbyyc')).toBe(true)
    expect(matches('/a*b*c', '/axxcyyb')).toBe(false)
    expect(matches('/a*', '/a')).toBe(true)
    expect(matches('/*', '/')).toBe(true)
    expect(matches('/x$', '/x')).toBe(true)
    expect(matches('/x$', '/xy')).toBe(false)
    expect(matches('/a*ab$', '/aab')).toBe(true)
    expect(matches('/a*ab$', '/ab')).toBe(false)
    expect(matches('/*a*$', '/bab')).toBe(true)
    expect(matches('', '/x')).toBe(false)
  })

  it('does not stall on a hostile pattern with many `*`', () => {
    const rule = `/${'*a'.repeat(40)}*b`
    const robots = `User-agent: *\nDisallow: ${rule}\n`
    const path = `/${'a'.repeat(5000)}`
    const started = performance.now()
    expect(robotsAllows(robots, path)).toBe(true)
    expect(robotsAllowsOpen(robots, `${path}b`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(200)
  })
})

describe("Merge's own group", () => {
  it('is only a group that names forkling exactly, in any case', () => {
    expect(robotsAllows('User-agent: Forkling\nDisallow: /\n', '/x')).toBe(false)
    // An empty name, or a part of the name, is not Merge's group: the `*` group applies.
    expect(robotsAllows('User-agent:\nDisallow: /\n\nUser-agent: *\nAllow: /\n', '/x')).toBe(true)
    expect(robotsAllows('User-agent: fork\nDisallow: /\n\nUser-agent: *\nAllow: /\n', '/x')).toBe(true)
  })
})

describe('the robots.txt kept in the process', () => {
  const robots = [
    'User-agent: Googlebot',
    'Disallow: /g',
    '',
    'User-agent: *',
    'Disallow: /private',
    '',
    'User-agent: ClaudeBot',
    'User-agent: Bingbot',
    'Disallow: /no-claude',
    '',
    'User-agent: forkling',
    '',
    'User-agent: other',
    'Disallow: /',
  ].join('\n')

  it('keeps only the groups that matter and gives the same answers', () => {
    const slim = slimRobots(robots)
    expect(slim).not.toMatch(/googlebot|bingbot|other/i)
    for (const path of ['/g', '/private', '/no-claude', '/x', '/']) {
      expect(robotsAllows(slim, path)).toBe(robotsAllows(robots, path))
      expect(robotsAllowsOpen(slim, path)).toBe(robotsAllowsOpen(robots, path))
    }
  })

  it('refuses everything for a robots.txt over 500 KiB, never reading a cut part of it', () => {
    const big = `User-agent: *
Disallow: /a
${'#'.repeat(MAX_ROBOTS_CHARS)}
Disallow: /b
`
    expect(robotsAllows(big, '/a')).toBe(false)
    expect(robotsAllows(big, '/b')).toBe(false)
    expect(robotsAllows(big, '/c')).toBe(false)
  })
})

describe('robots.txt lines (the second review of #519)', () => {
  it('reads CR-only, CRLF and LF as line ends, and nothing else (RFC 9309)', () => {
    expect(robotsAllows('User-agent: *\rDisallow: /\r', '/x')).toBe(false)
    expect(robotsAllows('User-agent: *\r\nDisallow: /a\r\n', '/a')).toBe(false)
    // U+2028 is not a line end: a Disallow behind it stays inside the user-agent line, so it cannot hide in a later group.
    expect(slimRobots('User-agent: *\u2028Disallow: /x\nDisallow: /y')).toBe('')
    expect(robotsAllows('User-agent: *\nDisallow: /b # not /x\n', '/x')).toBe(true)
  })

  it('parses a hostile line of a long run of spaces quickly', () => {
    for (const end of ['y\r', 'y ', 'y']) {
      const robots = `User-agent: *\nDisallow${' '.repeat(500 * 1024)}${end}\n`
      const t0 = performance.now()
      robotsAllows(robots, '/x')
      robotsAllowsOpen(robots, '/x')
      slimRobots(robots)
      expect(performance.now() - t0).toBeLessThan(1000)
    }
  })

  it('compares paths and rules percent-normalised', () => {
    expect(normalPath('/%7Ea/%2f/%e4')).toBe('/~a/%2F/%E4')
    expect(normalPath('/ä')).toBe('/%C3%A4')
    expect(robotsAllows('User-agent: *\nDisallow: /%7Ea', '/~a/b')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /~a', '/%7ea/b')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /ä', '/%c3%a4')).toBe(false)
    expect(robotsAllows('User-agent: *\nDisallow: /a%2Fb', '/a/b')).toBe(true)
  })
})
