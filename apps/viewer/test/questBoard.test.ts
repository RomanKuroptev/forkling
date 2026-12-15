import type { QuestSummary } from '@forkling/schema'
import { describe, expect, it } from 'vitest'
import { readQuest, questUrls } from '../src/world/questStore.ts'
import { QUEST_BOARD_FIGURE, boardHeightFor, boardLines, dayFor, fitPx, questHref } from '../src/world/questBoardLayout.ts'

const quest = (over: Partial<QuestSummary> = {}): QuestSummary => ({ day: 7, earnedUsd: 12.5, rentUsd: 10.5, ownUsd: 0, giftsUsd: 0, spentUsd: 0, capRaiseUsd: 0, trials: [], waiting: null, trying: 'scouting ways to earn', ...over })
const texts = (l: ReturnType<typeof boardLines>) => l.map((o) => o.text)

describe('the quest board (spec v5 8.2)', () => {
  it('is at least as tall as the Workshop front', () => {
    // frontHeight(3.4) = 5.9 m
    expect(boardHeightFor(3.4)).toBeGreaterThanOrEqual(5.9)
    expect(boardHeightFor(12)).toBeGreaterThanOrEqual(12)
  })
  it('shows the day, the money and what Merge is trying', () => {
    const t = texts(boardLines(quest({ trials: [{ id: 'a', title: 'Pocket jam entry', measure: 'm', day: 3, project: null }] }), 7))
    expect(t).toContain('DAY 7')
    expect(t.join('|')).toContain('$12.50 of $23 earned this month')
    expect(t.join('|')).toContain('Roman pays the rest: $10.50')
    expect(t).toContain('trying: Pocket jam entry')
  })
  it('shows at most two trying lines', () => {
    const trial = (id: string) => ({ id, title: `T ${id}`, measure: 'm', day: 1, project: null })
    expect(texts(boardLines(quest({ trials: [trial('a'), trial('b')] }), 7)).filter((x) => x.startsWith('trying:'))).toHaveLength(2)
  })
  it('says +$Y of its own above $23, and never a rent below zero', () => {
    const t = texts(boardLines(quest({ earnedUsd: 31, rentUsd: 0, ownUsd: 8 }), 20)).join('|')
    expect(t).toContain('+$8 of its own')
    expect(t).not.toContain('Roman pays')
  })
  it('uses the plain line when no trial runs', () => {
    expect(texts(boardLines(quest({ trying: 'waiting for Roman: Tiny prints' }), 7))).toContain('now: waiting for Roman: Tiny prints')
  })
  it('shows NO SIGNAL and invents no number without quest data', () => {
    const lines = boardLines(null, 4)
    expect(texts(lines).slice(0, 2)).toEqual(['DAY 4', 'NO SIGNAL'])
    expect(lines.filter((l) => l.role === 'signal')).toHaveLength(1)
    // Under the bar, a small plain line or two in the board's own words, and no number at all.
    const notes = lines.slice(2)
    expect(notes.length).toBeGreaterThan(0)
    for (const n of notes) {
      expect(n.role).toBe('note')
      expect(n.text).not.toMatch(/\d|\$/)
    }
  })
  it('fits NO SIGNAL on one line inside its bar (#614: it wrapped onto two overlapping lines)', () => {
    // Press Start 2P is square: a character is about as wide as the size in pixels.
    const square = (text: string) => (px: number) => text.length * px
    const room = 512 - 2 * 36
    const px = fitPx(square('NO SIGNAL'), 54, room)
    expect(square('NO SIGNAL')(px)).toBeLessThanOrEqual(room)
    expect(px).toBeGreaterThanOrEqual(40)
    expect(px).toBeLessThanOrEqual(54)
    // A line that already fits keeps its size, and nothing goes below the smallest size.
    expect(fitPx(square('NO'), 54, room)).toBe(54)
    expect(fitPx(square('x'.repeat(200)), 54, room, 20)).toBe(20)
  })
  it('works out the day from dayOne alone, in the world time zone', () => {
    expect(dayFor('2026-12-10', 'Europe/Stockholm', Date.parse('2026-12-12T12:00:00Z'))).toBe(3)
  })
  it('opens the quest page in the site root, from the world or from the root', () => {
    expect(questHref('https://x.github.io/merge/world/')).toBe('https://x.github.io/merge/quest/')
    expect(questHref('https://x.github.io/merge/')).toBe('https://x.github.io/merge/quest/')
  })
  it('shows whole dollars whole and the rest with cents', () => {
    expect(QUEST_BOARD_FIGURE(23)).toBe('$23')
    expect(QUEST_BOARD_FIGURE(3.5)).toBe('$3.50')
  })
})

describe('reading the quest numbers (decided 10.1)', () => {
  const q = { day: 3, earnedUsd: 1, rentUsd: 22, ownUsd: 0, giftsUsd: 0, spentUsd: 0, capRaiseUsd: 0, trials: [], waiting: null, trying: 'scouting ways to earn' }
  const now = { updatedAt: '2026-12-10T10:00:00Z', asleep: false, step: null, thought: null, mood: 'ok', quest: q }
  const answer = (map: Record<string, unknown>): typeof fetch => (async (url: string) => (url in map ? new Response(JSON.stringify(map[url])) : new Response('no', { status: 404 }))) as unknown as typeof fetch
  it('takes the quest from now.json first, then from quest.json', async () => {
    const urls = questUrls({ mindUrl: 'https://m.example', siteRoot: 'https://s.example/merge/' })
    expect(urls).toEqual(['https://m.example/now.json', 'https://s.example/merge/quest.json'])
    expect(await readQuest(urls, answer({ [urls[0]!]: now }))).toEqual(q)
    expect(await readQuest(urls, answer({ [urls[1]!]: q }))).toEqual(q)
  })
  it('gives null when neither has it, or the answer does not fit', async () => {
    const urls = questUrls({ mindUrl: null, siteRoot: 'https://s.example/' })
    expect(await readQuest(urls, answer({}))).toBeNull()
    expect(await readQuest(urls, answer({ [urls[0]!]: { day: 'x' } }))).toBeNull()
  })
})
