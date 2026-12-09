import { describe, expect, it } from 'vitest'
import { bodyMarker, bodyOf, bodyProblem, createIssueClient, defangPosted, defangTitle, fixedProblem, localMidnight, markedBody, showInvisible } from '../src/issues.ts'
import { FORKLING_MARK, MERGE_WRITES } from '../src/issues-types.ts'

/**
 * The second safety review of the issue client: a `text` part is plain text, never Markdown; `fixed` parts hold only code's own
 * characters; nothing invisible; counts that hold under concurrency. Every case below was a proof in that review.
 */

const BS = '\\'
const ZWJ = '‍'
/** The body as GitHub renders its text: backslash escapes removed. */
const rendered = (body: string) => body.replace(/\\([!-/:-@[-`{-~])/g, '$1')
const handMade = (line: string) => `${MERGE_WRITES}\n\n${line}\n\n${FORKLING_MARK}`

describe('a text part is plain text', () => {
  const cases = [
    '@octocat', '@org/team', '#12', 'GH-12', 'owner/repo#12', 'fixes #12', 'closes owner/repo#12', '- [ ] #12',
    `GH${BS}-12`, `owner/repo${BS}#12`, `owner${BS}/repo#12`, `https://github${BS}.com/o/r/issues/12`, `https://github.com${BS}/o/r/issues/12`,
    `@${BS}octocat`, `${BS}@octocat`, `torvalds/linux${BS}#1`, 'https://github.com/o/r/issues/12', '<https://github.com/o/r/pull/3>',
    '&commat;x', '&num;12', '&#x23;12', '&#35;12', '&#x40;octocat', '&lt;!--', '&amp;#64;x',
    '<details>x', '<!-- x', '<img src=x>', '![alt hidden](https://evil.example/p.png)', '[x](javascript:alert(1))', '[click](https://evil.example)',
    '[a]: https://evil.example "this line is hidden"', 'see [^1]\n\n[^1]: note', '- [ ] task', '| a | b |\n|---|---|\n| 1 | 2 |',
    '## What a yes grants', '```js\nx', '   ~~~\nx', '*emphasis* and _this_', '> a quote', '1. a list',
  ]
  it.each(cases)('%s: nothing forms, nobody is notified, nothing is referred to', (c) => {
    const body = bodyOf([{ text: c }])
    expect(bodyProblem(body)).toBeNull()
    const text = rendered(body.slice(MERGE_WRITES.length).replace(FORKLING_MARK, ''))
    expect(text).not.toMatch(/@[A-Za-z0-9]|#\d|GH-\d|github\.com\/o\/r/)
    // Every punctuation character in the part is escaped or an entity: no Markdown can form.
    const line = body.split('\n').slice(2, -2).join('\n')
    expect(line.replace(/\\[!-/:-@[-`{-~]/g, '').replace(/&(?:amp|lt|gt);/g, '')).not.toMatch(/[!-/:-@[-`{-~]/)
  })

  it('leaves letters, digits and spaces byte for byte, and keeps what was written readable', () => {
    expect(defangPosted('Plain words 42 here')).toBe('Plain words 42 here')
    expect(rendered(defangPosted('x & y < z'))).toBe('x &amp; y &lt; z')
    expect(rendered(defangPosted('a.b: (c)'))).toBe('a.b: (c)')
    expect(defangPosted('@x #1 GH-2')).toBe(`${BS}@${ZWJ}x ${BS}#${ZWJ}1 GH${ZWJ}${BS}-2`)
  })

  it('refuses the same things built by hand', () => {
    for (const line of [`owner/repo${BS}#12`, `GH${BS}-12`, '#12', '![x](https://evil.example/a.png)', '[a]: https://x "hidden"', 'hi @octocat', '<!-- x', 'a &#x40;b', `https://github${BS}.com/o/r/issues/12`]) {
      expect(bodyProblem(handMade(line))).not.toBeNull()
    }
    expect(bodyProblem(handMade(`a ${BS} b`))).toMatch(/backslash/)
    expect(bodyProblem(handMade('```\n@octocat\n``` x'))).toMatch(/never closed/)
  })

  it('a title is plain text on GitHub: joiners only, no escapes or entities', () => {
    expect(defangTitle('Try @octocat & #12 <b>')).toBe(`Try @${ZWJ}octocat & #${ZWJ}12 <b>`)
  })
})

describe('fixed parts', () => {
  it("post code's own Markdown as given: a heading, a list, lane C's hash line byte for byte", () => {
    const hash = 'What would be sent has the sha256 `ab12cd34`.'
    const body = bodyOf([{ fixed: hash }, { fixed: '## What a yes grants\n- email, 30 days' }, { code: '@octocat </details>' }])
    const lines = body.split('\n')
    expect(lines.slice(0, 3)).toEqual([MERGE_WRITES, '', hash])
    expect(body).toContain('## What a yes grants\n- email, 30 days')
    expect(bodyProblem(body)).toBeNull()
  })

  it('refuse anything but their characters, "#" before a digit, "GH-" and a fence', () => {
    for (const bad of ['@x', '<b>', 'a & b', '[a](b)', '!', `a${BS}b`, '#12', 'GH-1', '```', "Roman's", 'a/b', '*x*']) {
      expect(fixedProblem(bad)).not.toBeNull()
      expect(() => bodyOf([{ fixed: bad }])).toThrow()
    }
    expect(fixedProblem('Booked $3.50 (earned), 10% on 2026-12-09: `x`')).toBeNull()
  })
})

describe('invisible characters', () => {
  const hidden = ['\u{E0041}\u{E0042}', '️', '\u{E0100}', 'ㅤ', 'ᅟ', 'ᅠ', 'ﾠ', '͏', '\u0007', '\u001b', '\u0085', '‮', '​', '\r', ' ']
  it.each(hidden)('%j is shown, in text and in code parts', (h) => {
    const shown = showInvisible(`a${h}b`)
    expect(shown).toMatch(/^a(<U\+[0-9A-F]{4,5}>)+b$/)
    expect(bodyOf([{ code: `a${h}b` }])).toContain(shown)
    expect(bodyProblem(bodyOf([{ text: `a${h}b` }, { code: `a${h}b` }]))).toBeNull()
    expect(bodyProblem(handMade(`a${h}b`))).not.toBeNull()
  })
  it('keeps a newline and a tab', () => {
    expect(showInvisible('a\nb\tc')).toBe('a\nb\tc')
  })
})

describe('markers', () => {
  it('carries a valid marker, and throws for one that does not fit, never dropping it silently', () => {
    expect(bodyMarker(markedBody('x', 'proposal:enter-the-jam:abc123'))).toBe('proposal:enter-the-jam:abc123')
    expect(bodyMarker(markedBody('x', 're:123-1765188000000'))).toBe('re:123-1765188000000')
    expect(() => markedBody('x', 'RE:1')).toThrow(/not a marker/)
    expect(() => markedBody('x', 'Bad Marker -->')).toThrow(/not a marker/)
  })
})

describe('the day in Stockholm', () => {
  it('starts at local midnight, also on the days the clocks change', () => {
    expect(localMidnight(Date.parse('2026-12-09T12:00:00Z'))).toBe(Date.parse('2026-12-08T23:00:00Z'))
    expect(localMidnight(Date.parse('2026-07-01T12:00:00Z'))).toBe(Date.parse('2026-06-30T22:00:00Z'))
    // 29 March 2026: clocks go forward at 02:00; midnight was still winter time.
    expect(localMidnight(Date.parse('2026-03-29T12:00:00Z'))).toBe(Date.parse('2026-03-28T23:00:00Z'))
    // 25 October 2026: clocks go back at 03:00; midnight was still summer time.
    expect(localMidnight(Date.parse('2026-10-25T12:00:00Z'))).toBe(Date.parse('2026-10-24T22:00:00Z'))
  })
})

describe('the client under load', () => {
  it('never posts past the day\'s limit when calls arrive during the rebuild of the count', async () => {
    const now = Date.parse('2026-12-09T12:00:00Z')
    const made = bodyOf([{ text: 'x' }])
    const today = Array.from({ length: 39 }, (_, i) => ({ id: i + 1, user: { login: 'Owner' }, author_association: 'OWNER', created_at: '2026-12-09T08:00:00Z', updated_at: '2026-12-09T08:00:00Z', body: made }))
    let posts = 0
    let gets = 0
    const fake = async (url: string, init: RequestInit) => {
      await new Promise((r) => setTimeout(r, 5))
      const u = new URL(url)
      let body: unknown = []
      if (init.method === 'POST') body = (posts++, { id: 1000 + posts })
      else if (u.pathname.endsWith('/issues/comments')) body = (gets++, u.searchParams.get('page') === '1' ? today : [])
      return new Response(JSON.stringify(body), { status: init.method === 'POST' ? 201 : 200 })
    }
    const c = createIssueClient({ token: 'TKN', repo: 'Owner/merge', fetch: fake as typeof fetch, clock: () => now })
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => c.comment(5, bodyOf([{ text: 'reply' }]))))
    expect(posts).toBe(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(3)
    expect(gets).toBe(1)
  })

  it('scrubs the token before cutting an error to length', async () => {
    const token = 'ghp_SECRETSECRETSECRET'
    const fake = async () => new Response(JSON.stringify({ message: `${'x'.repeat(190)}${token}` }), { status: 400 })
    const c = createIssueClient({ token, repo: 'Owner/merge', fetch: fake as unknown as typeof fetch, clock: () => 0 })
    const err = (await c.readIssue(1).then(() => null, (e: unknown) => e as Error))!
    expect(err.message).not.toContain('ghp_')
    expect(err.message).not.toContain('SECRET')
  })
})

describe('v5 off', () => {
  it('makes no request to GitHub through a whole tick, with the real client set', async () => {
    const { cpSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { runTick } = await import('../src/tick.ts')
    const { loadSpecies } = await import('../src/species.ts')
    const { noBatch } = await import('./noBatch.ts')
    const { sampleWorldDir } = await import('../../../test/fixtures/v5/samples.ts')
    const dir = mkdtempSync(join(tmpdir(), 'v5-off-issues-'))
    try {
      cpSync(sampleWorldDir('day-7'), dir, { recursive: true })
      writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
      const requests: string[] = []
      const fake = async (url: string) => (requests.push(url), new Response('[]'))
      const issues = createIssueClient({ token: 't', repo: 'Owner/merge', fetch: fake as unknown as typeof fetch, clock: () => Date.parse('2026-12-16T13:00:00Z') })
      const cat = loadSpecies('cat')
      const llm = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'end_turn' as const, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } }) }
      await runTick(dir, { now: new Date('2026-12-16T13:00:00Z'), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, issues })
      expect(requests).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
