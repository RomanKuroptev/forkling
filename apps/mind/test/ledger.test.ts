import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Credits, type Credit } from '@forkling/schema'
import { CREDITS_PATH, parseLedgerComment, readCredits, syncLedger } from '../src/credits.ts'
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

  it('reads only the first line', () => {
    expect(parseLedgerComment('gift 2\n\nearned 500 nowhere')).toEqual({ kind: 'gift', usd: 2, source: 'roman', note: '' })
  })

  it('refuses anything else', () => {
    for (const body of ['', 'thanks!', 'earned', 'earned 0 itch', 'earned -3 itch', 'earned 1,000 itch', 'earned 3.505 itch', 'earned abc itch', 'paid 3 itch', 'earned 3.5.0 itch', 'earned 100000 itch'])
      expect(parseLedgerComment(body), body).toBeNull()
  })

  it('requires a where for earned', () => {
    expect(parseLedgerComment('earned 3.50')).toBeNull()
  })
})

// A fake ledger issue: comments by Roman (OWNER), a stranger, and the server itself (OWNER, with the mark).
function fakeIssues(comments: IssueComment[]): IssueClient & { posted: { number: number; body: string }[]; state: IssueState } {
  const posted: { number: number; body: string }[] = []
  const state: IssueState = { number: 7, open: true, locked: true, labels: [], comments }
  let next = 9000
  return {
    posted,
    state,
    openIssue: async () => {
      throw new Error('the ledger step never opens an issue of its own')
    },
    lockIssue: async () => {},
    readIssue: async (n) => {
      expect(n).toBe(7)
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
      return { number: 7 }
    },
  }
}

const comment = (id: number, body: string, who: AuthorAssociation = 'OWNER', at = '2026-12-05T10:00:00Z', updatedAt = at): IssueComment => ({ id, authorAssociation: who, at, updatedAt, body })

describe('syncLedger (decided 2.1, 6.1 to 6.3)', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const world = (credits?: Credit[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
    dirs.push(dir)
    mkdirSync(join(dir, 'brain'), { recursive: true })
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
      { at: '2026-12-05T10:00:00Z', usd: 3.5, source: 'itch', note: 'first sale', kind: 'earned', earned: true, comment: 1 },
      { at: '2026-12-05T10:00:00Z', usd: 5, source: 'roman', note: 'winter', kind: 'gift', comment: 2 },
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
    expect(reply).toContain('$3.50')
    expect(reply).toContain('earned')
    await syncLedger({ issues, dir })
    expect(issues.posted).toHaveLength(1)
  })

  it('answers a comment it cannot read once, and books nothing', async () => {
    const dir = world()
    const issues = fakeIssues([comment(1, 'got some money today')])
    const result = await syncLedger({ issues, dir })
    expect(result.changed).toBe(false)
    expect(issues.posted).toHaveLength(1)
    expect(issues.posted[0]!.body).toContain('earned 3.50')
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
})
