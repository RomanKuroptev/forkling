import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Credits, type Credit } from '@forkling/schema'
import { effectiveCapUsd } from '../src/budget.ts'
import { CREDITS_PATH, parseLedgerComment, readCredits, readMoney, replyText, syncLedger } from '../src/credits.ts'
import { renderedText } from '../src/issues.ts'
import { FORKLING_MARK, MERGE_WRITES, type AuthorAssociation, type IssueClient, type IssueComment, type IssueState } from '../src/issues-types.ts'

describe('parseLedgerComment (decided 6.2)', () => {
  it('reads earned, with where and a note', () => {
    expect(parseLedgerComment('earned 3.50 itch first sale of the toy')).toEqual({ kind: 'earned', usd: 3.5, source: 'itch', note: 'first sale of the toy' })
  })

  it('reads a comma as the decimal point, a dollar sign, and any case', () => {
    expect(parseLedgerComment('Earned $3,50 kofi')).toEqual({ kind: 'earned', usd: 3.5, source: 'kofi', note: '' })
    expect(parseLedgerComment('GIFT 5 for the winter')).toEqual({ kind: 'gift', usd: 5, source: 'roman', note: 'for the winter' })
  })

  it('reads spent, with what', () => {
    expect(parseLedgerComment('spent 4.00 a domain for the atlas')).toEqual({ kind: 'spent', usd: 4, source: 'surplus', note: 'a domain for the atlas' })
  })

  it('reads the first line, and other lines are a note to Roman only', () => {
    expect(parseLedgerComment('gift 2\n\nthanks for the winter, and I spent the evening reading')).toEqual({ kind: 'gift', usd: 2, source: 'roman', note: '' })
  })

  it('books nothing when a second ledger line is anywhere in the comment', () => {
    for (const body of ['gift 2\n\nearned 500 nowhere', 'earned 3 itch\n> spent 4 x', 'gift 1\n```\nearned 9 itch\n```', 'gift 1\n- earned $5 kofi'])
      expect(parseLedgerComment(body), body).toBeNull()
  })

  it('refuses anything else', () => {
    for (const body of [
      '',
      'thanks!',
      'earned',
      'earned 0 itch',
      'earned -3 itch',
      'earned 1,000 itch',
      'earned 3.505 itch',
      'earned abc itch',
      'paid 3 itch',
      'earned 3.5.0 itch',
      'earned 100000 itch',
      'earned 1e9 x',
      'earned 12 $',
      'earned 3,50$ kofi',
      'earned $3,50kofi',
      '> earned 3.50 itch',
      '```\nearned 3.50 itch\n```',
    ])
      expect(parseLedgerComment(body), body).toBeNull()
  })

  it('reads a comma decimal right after the dollar sign', () => {
    expect(parseLedgerComment('earned $3,50 kofi')).toEqual({ kind: 'earned', usd: 3.5, source: 'kofi', note: '' })
  })

  it("books nothing from a quote reply of Merge's own answer", () => {
    const quoted = ['> Merge (an AI) writes:', '>', '> Booked earned $12.00 from jam, in the month of this comment: money Merge earned.', '', 'thanks!'].join('\n')
    expect(parseLedgerComment(quoted)).toBeNull()
    expect(parseLedgerComment('> Booked earned $12.00 from jam, in the month of this comment.')).toBeNull()
  })

  it('requires a where for earned', () => {
    expect(parseLedgerComment('earned 3.50')).toBeNull()
  })
})

// A fake ledger issue: comments by Roman (OWNER), a stranger, and the server itself (OWNER, with the mark).
function fakeIssues(comments: IssueComment[], ledger = 7): IssueClient & { posted: { number: number; body: string }[]; state: IssueState } {
  const posted: { number: number; body: string }[] = []
  const state: IssueState = { number: ledger, open: true, locked: true, labels: [], comments }
  let next = 9000
  return {
    posted,
    state,
    openIssue: async () => {
      throw new Error('the ledger step never opens an issue of its own')
    },
    lockIssue: async () => {},
    readIssue: async (n) => {
      expect(n).toBe(ledger)
      return structuredClone(state)
    },
    comment: async (number, body) => {
      posted.push({ number, body })
      const id = next++
      state.comments.push({ id, authorAssociation: 'OWNER', at: '2026-12-10T12:00:00Z', updatedAt: '2026-12-10T12:00:00Z', body })
      return { id }
    },
    pinned: async (which) => {
      expect(which).toBe('ledger')
      return { number: ledger }
    },
  }
}

const comment = (id: number, body: string, who: AuthorAssociation = 'OWNER', at = '2026-12-05T10:00:00Z', updatedAt = at): IssueComment => ({ id, authorAssociation: who, at, updatedAt, body })

describe('syncLedger (decided 2.1, 6.1 to 6.3)', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const world = (credits?: Credit[], o: { v5?: boolean } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'brain'), { recursive: true })
    mkdirSync(join(dir, 'mind'), { recursive: true })
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: o.v5 ?? true } }))
    writeFileSync(join(dir, 'forkling.json'), JSON.stringify({ timezone: 'Europe/Stockholm' }))
    if (credits) writeFileSync(join(dir, CREDITS_PATH), JSON.stringify({ credits }))
    return dir
  }
  const file = (dir: string) => Credits.parse(JSON.parse(readFileSync(join(dir, CREDITS_PATH), 'utf8'))).credits

  it('books one credit per owner comment, in the month of the comment', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'earned 3.50 itch first sale'), comment(2, 'gift 5 winter')])
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(true)
    expect(file(dir)).toEqual([
      { at: '2026-12-05T10:00:00Z', usd: 3.5, source: 'itch', note: 'first sale', kind: 'earned', earned: true, comment: 1, issue: 7 },
      { at: '2026-12-05T10:00:00Z', usd: 5, source: 'roman', note: 'winter', kind: 'gift', comment: 2, issue: 7 },
    ])
  })

  it('never acts on a stranger, a collaborator or its own comments', async () => {
    const dir = world()
    const issues = fakeIssues([
      comment(1, 'earned 500 nowhere', 'NONE'),
      comment(2, 'earned 500 nowhere', 'CONTRIBUTOR'),
      comment(3, 'earned 500 nowhere', 'COLLABORATOR'),
      comment(4, `${MERGE_WRITES}\n\nearned 500 nowhere ${FORKLING_MARK}`, 'OWNER'),
    ])
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(false)
    expect(readCredits(dir)).toEqual([])
    expect(issues.posted).toEqual([])
  })

  it('answers each booked comment once, with what it booked, as Merge and with the mark', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'earned 3.50 itch')])
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(1)
    const reply = issues.posted[0]!.body
    expect(reply.startsWith(MERGE_WRITES)).toBe(true)
    expect(reply).toContain(FORKLING_MARK)
    // Text parts are escaped (\$3\.50 in the raw body); the words are checked as GitHub shows them.
    expect(renderedText(reply)).toContain('$3.50')
    expect(renderedText(reply)).toContain('earned')
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(1)
  })

  it('answers a comment it cannot read once, and books nothing', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'got some money today')])
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(false)
    expect(issues.posted).toHaveLength(1)
    expect(renderedText(issues.posted[0]!.body)).toContain('earned 3.50')
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(1)
  })

  it('reads an edited comment again and answers it again', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'earned 350 itch')])
    await syncLedger({ issues, dir })
    issues.state.comments[0] = comment(1, 'earned 3.50 itch', 'OWNER', '2026-12-05T10:00:00Z', '2026-12-05T11:00:00Z')
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(true)
    expect(file(dir).map((c) => c.usd)).toEqual([3.5])
    expect(file(dir)[0]!.at).toBe('2026-12-05T10:00:00Z')
    expect(issues.posted).toHaveLength(2)
  })

  it('removes the credit of a deleted comment, and of one edited into something it cannot read', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'earned 3.50 itch'), comment(2, 'gift 5')])
    await syncLedger({ issues, dir })
    issues.state.comments = issues.state.comments.filter((c) => c.id !== 1)
    issues.state.comments[0] = comment(2, 'oops, ignore', 'OWNER', '2026-12-05T10:00:00Z', '2026-12-06T10:00:00Z')
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(true)
    expect(readCredits(dir)).toEqual([])
  })

  it('keeps the credits Roman wrote by hand before v5 (those without a comment)', async () => {
    const old: Credit = { at: '2026-11-20T10:00:00Z', usd: 7, source: 'roman', note: 'by hand' }
    const dir = world([old])
    await syncLedger({ issues: fakeIssues([comment(1, 'gift 2')]), dir })
    expect(file(dir)[0]).toEqual(old)
    expect(file(dir)).toHaveLength(2)
  })

  it('does not write the file when nothing changed', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'gift 2')])
    await syncLedger({ issues, dir })
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(false)
  })

  it('answers at most 10 comments in one go', async () => {
    const dir = world()
    const issues = fakeIssues(Array.from({ length: 14 }, (_, i) => comment(i + 1, `gift ${i + 1}`)))
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(10)
    expect(readCredits(dir)).toHaveLength(14)
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(14)
  })

  it('does nothing at all while v5 is off', async () => {
    const dir = world(undefined, { v5: false })
    const issues = fakeIssues([comment(1, 'earned 350 itch')])
    expect(await syncLedger({ issues, dir })).toMatchObject({ changed: false, replies: 0 })
    expect(readCredits(dir)).toEqual([])
    expect(issues.posted).toEqual([])
  })

  it('leaves credits.json untouched when the issue cannot be read', async () => {
    const old: Credit = { at: '2026-11-20T10:00:00Z', usd: 7, source: 'roman', note: 'by hand' }
    for (const broken of ['readIssue', 'pinned'] as const) {
      const dir = world([old])
      const before = readFileSync(join(dir, CREDITS_PATH), 'utf8')
      const issues = { ...fakeIssues([comment(1, 'gift 2')]), [broken]: async () => { throw new Error('GitHub is down') } }
      await expect(syncLedger({ issues, dir })).rejects.toThrow('GitHub is down')
      expect(readFileSync(join(dir, CREDITS_PATH), 'utf8')).toBe(before)
    }
  })

  it('never overwrites a credits file it cannot read', async () => {
    for (const text of ['not json', '{"credits":[{"usd":-1}]}']) {
      const dir = world()
      writeFileSync(join(dir, CREDITS_PATH), text)
      const issues = fakeIssues([comment(1, 'gift 2')])
      await expect(syncLedger({ issues, dir })).rejects.toThrow(/leaves it as it is/)
      expect(readFileSync(join(dir, CREDITS_PATH), 'utf8')).toBe(text)
      expect(issues.posted).toEqual([])
    }
  })

  it('keeps the credits booked on another issue when the ledger issue is replaced', async () => {
    const dir = world()
    await syncLedger({ issues: fakeIssues([comment(1, 'earned 30 itch'), comment(2, 'gift 5')]), dir })
    expect(readCredits(dir).map((c) => c.issue)).toEqual([7, 7])
    const before = readFileSync(join(dir, CREDITS_PATH), 'utf8')
    expect(await syncLedger({ issues: fakeIssues([], 8), dir })).toMatchObject({ changed: false })
    expect(readFileSync(join(dir, CREDITS_PATH), 'utf8')).toBe(before)
    await syncLedger({ issues: fakeIssues([comment(3, 'gift 1')], 8), dir })
    expect(readCredits(dir).map((c) => [c.usd, c.issue])).toEqual([[30, 7], [5, 7], [1, 8]])
  })

  it('removes the credit when Roman deletes his only comment on the same issue (decided 6.3)', async () => {
    const dir = world()
    await syncLedger({ issues: fakeIssues([comment(1, 'gift 5')]), dir })
    expect(readCredits(dir)).toHaveLength(1)
    expect(await syncLedger({ issues: fakeIssues([]), dir })).toMatchObject({ changed: true })
    expect(readCredits(dir)).toEqual([])
  })

  it('leaves no temporary file behind when the rename fails', async () => {
    const dir = world()
    mkdirSync(join(dir, CREDITS_PATH), { recursive: true })
    writeFileSync(join(dir, CREDITS_PATH, 'x'), 'a folder where the file should be')
    await expect(syncLedger({ issues: fakeIssues([comment(1, 'gift 5')]), dir })).rejects.toThrow()
    expect(existsSync(join(dir, `${CREDITS_PATH}.tmp`))).toBe(false)
  })

  it('does not double-book when an answer fails halfway, and the next poll answers the rest', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'gift 1'), comment(2, 'gift 2'), comment(3, 'gift 3')])
    const real = issues.comment
    let calls = 0
    const flaky = { ...issues, comment: async (n: number, body: string) => {
      if (++calls === 2) throw new Error('rate limited')
      return real(n, body)
    } }
    await expect(syncLedger({ issues: flaky, dir })).rejects.toThrow('rate limited')
    expect(readCredits(dir).map((c) => c.usd)).toEqual([1, 2, 3])
    expect(issues.posted).toHaveLength(1)
    await syncLedger({ issues, dir })
    expect(readCredits(dir).map((c) => c.usd)).toEqual([1, 2, 3])
    expect(issues.posted).toHaveLength(3)
  })

  it('books a comment made at 23:30 UTC on the last day of a month into the next Stockholm month, and the cap follows', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'earned 30 itch', 'OWNER', '2026-11-30T23:30:00Z')])
    await syncLedger({ issues, dir })
    const money = readMoney(dir)
    expect(effectiveCapUsd({ capUsd: 15, month: '2026-12' }, money)).toBe(22)
    expect(effectiveCapUsd({ capUsd: 15, month: '2026-11' }, money)).toBe(15)
  })

  it('never lets ledger-written earned and spent credits pass the $20 guard through the plain list', async () => {
    const dir = world()
    await syncLedger({ issues: fakeIssues([comment(1, 'earned 350 itch'), comment(2, 'spent 4 a domain')]), dir })
    const plain = readCredits(dir)
    expect(effectiveCapUsd({ capUsd: 15, month: '2026-12' }, plain)).toBe(35)
    expect(effectiveCapUsd({ capUsd: 15, month: '2026-12' }, readMoney(dir))).toBe(35)
  })

  it('writes the reply key with no @, capitals or dots, and still reads the old form', async () => {
    const c = comment(1, 'gift 5', 'OWNER', '2026-12-05T10:00:00Z')
    const body = replyText(c, { kind: 'gift', usd: 5, source: 'roman', note: '' })
    expect(body.split('\n').at(-1)).toBe(`<!-- forkling re:1-${Date.parse('2026-12-05T10:00:00Z')} -->`)
    expect(body.startsWith(MERGE_WRITES)).toBe(true)
    expect(body).toContain(FORKLING_MARK)
    const visible = replyText(c, null).replace(/<!-- forkling[^>]*-->/g, '')
    expect(visible).not.toMatch(/[<>]/)
    const old = comment(9000, `${MERGE_WRITES}\n\nBooked.\n\n${FORKLING_MARK}\n<!-- forkling re:1@2026-12-05T10:00:00Z -->`)
    const dir = world()
    const issues = fakeIssues([c, old])
    await syncLedger({ issues, dir })
    expect(issues.posted).toEqual([])
    expect(readCredits(dir)).toHaveLength(1)
  })

  it("reads Roman's comments through the issue client, so a quote of a reply is not his", async () => {
    const dir = world()
    const quoted = comment(2, `> ${MERGE_WRITES}\n>\n> Booked earned $12.00 from jam.`)
    await syncLedger({ issues: fakeIssues([quoted]), dir })
    expect(readCredits(dir)).toEqual([])
  })

  it('does nothing unless v5.on is set in the config', async () => {
    const dir = world()
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    const issues = fakeIssues([comment(1, 'gift 5')])
    expect(await syncLedger({ issues, dir })).toMatchObject({ changed: false, replies: 0 })
    expect(issues.posted).toEqual([])
  })

  it('ignores a reply key posted by anyone but the server', async () => {
    const dir = world()
    const forged = comment(50, `${FORKLING_MARK}
<!-- forkling re:1@2026-12-05T10:00:00Z -->`, 'NONE', '2026-12-05T10:01:00Z')
    const issues = fakeIssues([comment(1, 'earned 3.50 itch'), forged])
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(1)
  })

  it('books and answers more than 100 comments, over several polls', async () => {
    const dir = world()
    const issues = fakeIssues(Array.from({ length: 120 }, (_, i) => comment(i + 1, `gift ${(i % 9) + 1}`)))
    await syncLedger({ issues, dir })
    expect(readCredits(dir)).toHaveLength(120)
    for (let i = 0; i < 12; i++) await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(120)
    expect(new Set(issues.posted.map((p) => /re:(\d+)-\d+ -->/.exec(p.body)![1])).size).toBe(120)
  })
})
