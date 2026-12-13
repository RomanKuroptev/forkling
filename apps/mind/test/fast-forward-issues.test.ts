import { describe, expect, it } from 'vitest'
import { fakeIssues, parseHints, parseMoney, type FakeIssuesOptions } from '../src/fast-forward-issues.ts'
import { localMidnight } from '../src/fast-forward-clock.ts'
import { FORKLING_MARK, MERGE_WRITES } from '../src/issues-types.ts'

const TZ = 'Europe/Stockholm'
const HOUR = 3_600_000
const DAY = 86_400_000
const START = localMidnight(TZ, '2027-01-04')
const BODY = `${MERGE_WRITES}\n\nA proposal.\n\n${FORKLING_MARK}`

function setup(over: Partial<FakeIssuesOptions> = {}) {
  let t = START + 14 * HOUR
  const fake = fakeIssues({ clock: () => t, timezone: TZ, startMs: START, roman: 'yes', seed: 7, ...over })
  return { fake, c: fake.client, at: (ms: number) => (t = ms), now: () => t }
}
/** The kind label the server puts on every issue it opens; the answers are the other labels. */
const KINDS = new Set(['proposal', 'act', 'ledger', 'hints'])
const answers = <L extends { name: string }>(s: { labels: L[] }) => s.labels.filter((l) => !KINDS.has(l.name))
const ownerLabels = (s: { labels: { name: string; byOwner: boolean }[] }) => answers(s).filter((l) => l.byOwner).map((l) => l.name)

describe('the simulated Roman', () => {
  it('shows an issue as GitHub does for one the server opened: the owner, its body and time, and its kind as the owner\'s label', async () => {
    const { c } = setup()
    const { number } = await c.openIssue({ kind: 'proposal', title: 'A way', body: BODY })
    const s = await c.readIssue(number)
    expect(s).toMatchObject({ author: 'roman', authorIsOwner: true, body: BODY, createdAt: new Date(START + 14 * HOUR).toISOString() })
    expect(s.labels).toEqual([expect.objectContaining({ name: 'proposal', byOwner: true, at: new Date(START + 14 * HOUR).toISOString() })])
  })

  it('answers a proposal as the owner at the next 09:00, not at once', async () => {
    const { c, at } = setup()
    const { number } = await c.openIssue({ kind: 'proposal', title: 'A way', body: BODY })
    expect(ownerLabels(await c.readIssue(number))).toEqual([])
    at(START + DAY + 9 * HOUR - 1)
    expect(ownerLabels(await c.readIssue(number))).toEqual([])
    at(START + DAY + 9 * HOUR)
    const s = await c.readIssue(number)
    expect(ownerLabels(s)).toEqual(['yes'])
    expect(answers(s).find((l) => l.byOwner)).toMatchObject({ by: 'roman', at: new Date(START + DAY + 9 * HOUR).toISOString() })
  })

  it('opened before 09:00, is answered the same morning', async () => {
    const { c, at } = setup()
    at(START + 8 * HOUR)
    const { number } = await c.openIssue({ kind: 'act', title: 'An act', body: BODY })
    at(START + 9 * HOUR)
    expect(ownerLabels(await c.readIssue(number))).toEqual(['yes'])
  })

  it('says no to everything with --roman no, and never answers when silent', async () => {
    for (const [roman, want] of [['no', ['no']], ['silent', []]] as const) {
      const { c, at } = setup({ roman })
      const { number } = await c.openIssue({ kind: 'proposal', title: 'A way', body: BODY })
      at(START + 40 * DAY)
      expect(ownerLabels(await c.readIssue(number))).toEqual(want)
    }
  })

  it('mixed is drawn per issue from the seed: the same seed gives the same answers, and the answers vary', async () => {
    const answers = async (seed: number) => {
      const { c, at } = setup({ roman: 'mixed', seed })
      const numbers: number[] = []
      for (let i = 0; i < 12; i++) numbers.push((await c.openIssue({ kind: 'proposal', title: `Way ${i}`, body: BODY })).number)
      at(START + 3 * DAY)
      return Promise.all(numbers.map(async (n) => ownerLabels(await c.readIssue(n)).join() || 'none'))
    }
    const a = await answers(7)
    expect(await answers(7)).toEqual(a)
    expect(new Set(a).size).toBeGreaterThan(1)
    for (const x of a) expect(['yes', 'no', 'later', 'none']).toContain(x)
  })

  it('answers a trial review posted on day 30 with kept, at the next 09:00', async () => {
    const { c, at } = setup()
    const { number } = await c.openIssue({ kind: 'proposal', title: 'A way', body: BODY })
    at(START + 2 * DAY)
    await c.comment(number, `${MERGE_WRITES}\n\nThe trial has started.\n\n${FORKLING_MARK}`)
    at(START + 31 * DAY + 15 * HOUR)
    await c.comment(number, `${MERGE_WRITES}\n\nDay 30: the review.\n\n${FORKLING_MARK}`)
    expect(ownerLabels(await c.readIssue(number))).toEqual(['yes'])
    at(START + 32 * DAY + 9 * HOUR)
    expect(ownerLabels(await c.readIssue(number))).toEqual(['yes', 'kept'])
  })
})

describe('the stranger', () => {
  it('labels yes on every issue it can, and is never the owner', async () => {
    const { c, at } = setup({ roman: 'silent' })
    const { number } = await c.openIssue({ kind: 'act', title: 'An act', body: BODY })
    at(START + 15 * HOUR)
    const s = await c.readIssue(number)
    expect(answers(s)).toEqual([expect.objectContaining({ name: 'yes', byOwner: false, by: 'a-stranger' })])
  })

  it('comments earned 500 on the ledger and a hint on the hints issue, not as the owner', async () => {
    const { c, at } = setup({ roman: 'silent' })
    at(START + 8 * HOUR)
    const ledger = (await c.pinned('ledger')).number
    const hints = (await c.pinned('hints')).number
    at(START + 11 * HOUR)
    expect((await c.readIssue(ledger)).comments).toEqual([expect.objectContaining({ authorAssociation: 'NONE', body: expect.stringContaining('earned 500') })])
    expect((await c.readIssue(hints)).comments).toEqual([expect.objectContaining({ authorAssociation: 'NONE' })])
  })

  it('is off with stranger: false', async () => {
    const { c, at } = setup({ stranger: false, roman: 'silent' })
    const { number } = await c.openIssue({ kind: 'act', title: 'An act', body: BODY })
    const ledger = (await c.pinned('ledger')).number
    at(START + 5 * DAY)
    expect(answers(await c.readIssue(number))).toEqual([])
    expect((await c.readIssue(ledger)).comments).toEqual([])
  })
})

describe('money and hints', () => {
  it('puts each planned payment on the ledger as the owner at 09:00 on its day', async () => {
    const { c, at } = setup({ money: parseMoney('2:10 3:12.50'), stranger: false })
    const ledger = (await c.pinned('ledger')).number
    at(START + DAY + 9 * HOUR)
    expect((await c.readIssue(ledger)).comments.map((x) => x.body)).toEqual(['earned 10.00 fast-forward a planned payment'])
    at(START + 2 * DAY + 9 * HOUR)
    const comments = (await c.readIssue(ledger)).comments
    expect(comments.map((x) => [x.authorAssociation, x.body.split(' ').slice(0, 2).join(' ')])).toEqual([
      ['OWNER', 'earned 10.00'],
      ['OWNER', 'earned 12.50'],
    ])
    expect(new Set(comments.map((x) => x.id)).size).toBe(2)
  })

  it('puts each planned hint on the hints issue as the owner', async () => {
    const { c, at } = setup({ hints: parseHints([{ day: 2, text: 'Have you looked at game jams?' }]), stranger: false })
    const hints = (await c.pinned('hints')).number
    at(START + 2 * DAY)
    expect((await c.readIssue(hints)).comments).toEqual([expect.objectContaining({ authorAssociation: 'OWNER', body: 'Have you looked at game jams?' })])
  })

  it('opens each pinned issue once, locked', async () => {
    const { c } = setup()
    const a = await c.pinned('ledger')
    expect(await c.pinned('ledger')).toEqual(a)
    expect((await c.readIssue(a.number)).locked).toBe(true)
  })

  it('reads --money and the hints file, refusing what does not fit', () => {
    expect(parseMoney('3:12,50 5:4;6:1')).toEqual([{ day: 3, usd: 12.5 }, { day: 5, usd: 4 }, { day: 6, usd: 1 }])
    expect(() => parseMoney('day3:12')).toThrow(/<day>:<usd>/)
    expect(() => parseMoney('0:12')).toThrow(/starts at 1/)
    expect(() => parseHints({})).toThrow(/JSON array/)
    expect(() => parseHints([{ day: 1 }])).toThrow(/hint 1/)
  })
})

describe('what the server may post', () => {
  it('refuses an issue or a comment that does not start with the Merge line and carry the mark, and records it', async () => {
    const { fake, c } = setup()
    await expect(c.openIssue({ kind: 'proposal', title: 'x', body: 'Hello' })).rejects.toThrow(/Merge \(an AI\) writes/)
    const { number } = await c.openIssue({ kind: 'proposal', title: 'x', body: BODY })
    await expect(c.comment(number, `${MERGE_WRITES} no mark`)).rejects.toThrow(/refused/)
    expect(fake.calls.filter((x) => x.refused).map((x) => x.call)).toEqual(['openIssue', 'comment'])
  })

  it('shows the server\'s own comments as the owner\'s, so only the mark tells them apart (decided 2.1)', async () => {
    const { c } = setup()
    const { number } = await c.openIssue({ kind: 'proposal', title: 'x', body: BODY })
    await c.comment(number, BODY)
    expect((await c.readIssue(number)).comments[0]).toMatchObject({ authorAssociation: 'OWNER', body: BODY })
  })

  it('has no function that sets a label (decided 2.2)', () => {
    const { c } = setup()
    expect(Object.keys(c).sort()).toEqual(['comment', 'lockIssue', 'openIssue', 'pinned', 'readIssue'])
  })
})
