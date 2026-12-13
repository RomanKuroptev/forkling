import { describe, expect, it } from 'vitest'
import { formatProposal, MindState, parseProposal, Proposal, ProposalCheck, QuestMindState, StreamEntry } from '../src/index.ts'

const base = {
  id: 'enter-the-jam',
  title: 'Enter the jam',
  want: 'I want to enter one small game.',
  need: 'Roman makes an account once.',
  risk: 'Nobody plays it.',
  measure: 'The entry exists on the jam page after 30 days.',
  facts: [{ claim: 'The jam welcomes AI-assisted entries.', url: 'https://jam.example.org/rules', quote: 'AI-assisted entries are welcome', main: true }],
  state: 'draft',
  createdAt: '2026-12-10T12:00:00.000Z',
}
const HASH = 'a'.repeat(64)

describe("lane B's schema additions (optional and additive)", () => {
  it('a proposal without them still parses, without the fields', () => {
    expect(Proposal.parse(base)).not.toHaveProperty('comments')
  })

  it('keeps Roman\'s comments, the sent hash and the needs granted at the yes, through the file', () => {
    const p = Proposal.parse({ ...base, comments: [{ id: 7, at: '2026-12-11T09:00:00Z', text: 'Why this jam?' }], sentHash: HASH })
    const text = formatProposal(p)
    expect(text.indexOf('history:')).toBeLessThan(text.indexOf('comments:'))
    expect(parseProposal(text)).toEqual(p)
    expect(() => Proposal.parse({ ...base, sentHash: 'nothex' })).toThrow()
    expect(() => Proposal.parse({ ...base, comments: Array.from({ length: 21 }, (_, i) => ({ id: i + 1, at: '2026-12-11T09:00:00Z', text: 'x' })) })).toThrow()
  })

  it('a check may carry the hash of the text it checked', () => {
    const check = { proposal: 'enter-the-jam', checkedAt: '2026-12-10T12:30:00.000Z', facts: [], review: null }
    expect(ProposalCheck.parse(check).hash).toBeUndefined()
    expect(ProposalCheck.parse({ ...check, hash: HASH }).hash).toBe(HASH)
  })

  it('the mind state may hold the quest\'s clocks and counts, and is unchanged without them', () => {
    expect(MindState.parse({}).quest).toBeUndefined()
    const quest = QuestMindState.parse({})
    expect(quest).toEqual({ polls: {}, fetches: null, tries: {} })
    const full = MindState.parse({ quest: { polls: { queue: '2026-12-10T12:00:00Z' }, fetches: { day: '2026-12-10', count: 3 }, tries: { 'factcheck:enter-the-jam': { day: '2026-12-10', today: 1, total: 1, lastAt: '2026-12-10T12:00:00Z' } } } })
    expect(full.quest?.tries['factcheck:enter-the-jam']).toMatchObject({ total: 1, nextAt: null })
    expect(() => QuestMindState.parse({ tries: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, { day: '2026-12-10', today: 1, total: 1, lastAt: '2026-12-10T12:00:00Z' }])) })).toThrow()
  })
})

describe('StreamEntry.proposal', () => {
  const entry = { id: '2026-12-20#1', at: '2026-12-20T10:00:00Z', kind: 'step', verb: 'build', text: 'Started build.' }
  it('is optional, so entries from before v5 parse unchanged', () => {
    expect(StreamEntry.parse(entry)).not.toHaveProperty('proposal')
  })
  it('holds a proposal id, and nothing else', () => {
    expect(StreamEntry.parse({ ...entry, proposal: 'pocket-jam-entry' }).proposal).toBe('pocket-jam-entry')
    for (const bad of ['Pocket', '-x', 'a'.repeat(49), 'a b', '../x']) expect(StreamEntry.safeParse({ ...entry, proposal: bad }).success).toBe(false)
  })
})
