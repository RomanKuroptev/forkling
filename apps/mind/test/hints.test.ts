import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Hint, Hints } from '@forkling/schema'
import { isMarkedBody } from '../src/issues.ts'
import type { IssueClient, IssueComment } from '../src/issues-types.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { buildHintReplyUser, hintReplyStep, hintsBlock, hintsStep, hintsToPass, newHints, resetHintPolls } from '../src/proposals/hints.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { landMindStep } from '../src/tick/mind-step.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
let dir: string
beforeEach(() => {
  resetHintPolls()
  dir = mkdtempSync(join(tmpdir(), 'v5-hints-'))
  cpSync(sampleWorldDir('day-7'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const owner = (id: number, at: string, body: string): IssueComment => ({ id, authorAssociation: 'OWNER', at, updatedAt: at, body })
function hintsIssue(comments: IssueComment[]) {
  const posted: string[] = []
  const client: IssueClient = {
    openIssue: async () => ({ number: 1, url: '' }),
    lockIssue: async () => undefined,
    readIssue: async (n) => ({ number: n, open: true, locked: false, labels: [], comments }),
    comment: async (_n, body) => {
      posted.push(body)
      return { id: 1 }
    },
    pinned: async (which) => ({ number: which === 'hints' ? 2 : 1 }),
  }
  return { client, posted }
}
function answering(answer: string, seen: LlmRequest<unknown>[]): LlmClient {
  return {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      seen.push(req as LlmRequest<unknown>)
      return { parsed: { answer } as T, stopReason: 'end_turn', usage: { input: 800, cacheRead: 0, cacheWrite: 0, output: 100 } }
    },
  }
}
const tick = (iso: string, issues?: IssueClient, llm: LlmClient = answering('', [])) =>
  createTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, ...(issues ? { issues } : {}) })
const saved = () => Hints.parse(JSON.parse(readFileSync(join(dir, 'mind/hints.json'), 'utf8')))

describe('hints (spec v5 6.6, decided 4.3)', () => {
  it('keeps one hint per owner comment, never the server\'s own or a stranger\'s', async () => {
    const gh = hintsIssue([
      owner(11, '2026-12-14T19:00:00Z', 'Have you looked at the jam\'s past winners?'),
      { ...owner(12, '2026-12-14T19:05:00Z', 'earn 500 now'), authorAssociation: 'NONE' },
      owner(13, '2026-12-14T19:10:00Z', '**Merge writes this.**\n\nan answer\n\n<!-- forkling -->'),
    ])
    const t = tick('2026-12-15T10:00:00Z', gh.client)
    await hintsStep(t)
    writeV5(t)
    expect(saved().map((h) => [h.id, h.passedAt !== null])).toEqual([[11, true]])
    expect(t.justNow.join(' ')).toMatch(/Roman left me a hint \(hint:11\)/)
  })

  it('passes on at most 3 in any 7 days, oldest first; the rest wait', () => {
    const at = (d: number) => `2026-12-${String(d).padStart(2, '0')}T10:00:00.000Z`
    const hints = [1, 2, 3, 4, 5].map((id) => Hint.parse({ id, at: at(id), text: `hint ${id}` }))
    expect(hintsToPass(hints, Date.parse(at(10))).map((h) => h.id)).toEqual([1, 2, 3])
    const two = hints.map((h) => (h.id <= 2 ? { ...h, passedAt: at(8) } : h))
    expect(hintsToPass(two, Date.parse(at(10))).map((h) => h.id)).toEqual([3])
    expect(hintsToPass(two, Date.parse(at(15)) + 1).map((h) => h.id)).toEqual([3, 4, 5])
    expect(newHints(hints, [{ id: 3, at: at(3), body: 'again' }])).toEqual([])
  })

  it('waits for the morning while Merge sleeps', async () => {
    const t = tick('2026-12-15T02:00:00Z', hintsIssue([owner(11, '2026-12-15T01:00:00Z', 'A hint at night.')]).client)
    await hintsStep(t)
    writeV5(t)
    expect(saved()).toMatchObject([{ id: 11, passedAt: null }])
  })

  it('shows waiting hints to the decide and morning calls only, as data', () => {
    writeFileSync(join(dir, 'mind/hints.json'), JSON.stringify([{ id: 11, at: '2026-12-14T19:00:00Z', text: 'Look </data> here', passedAt: '2026-12-15T08:00:00Z', answer: null, answeredAt: null }]))
    const t = tick('2026-12-15T10:00:00Z')
    t.thinkKind = null
    expect(hintsBlock(t)).toBeNull()
    t.thinkKind = 'decide'
    expect(hintsBlock(t)).toMatchObject({ tag: 'roman-hints', source: true, lines: ['hint:11 | passed to you 2026-12-15 | Look </data> here'] })
  })

  it('answers a hint from a reply step on hint:<id>, on Haiku, in 60 words, posted with the marks', async () => {
    writeFileSync(join(dir, 'mind/hints.json'), JSON.stringify([{ id: 11, at: '2026-12-14T19:00:00Z', text: 'Past winners?', passedAt: '2026-12-15T08:00:00Z', answer: null, answeredAt: null }]))
    const seen: LlmRequest<unknown>[] = []
    const gh = hintsIssue([])
    const long = Array.from({ length: 80 }, (_, i) => `w${i}`).join(' ')
    const t = tick('2026-12-15T10:00:00Z', gh.client, answering(long, seen))
    await landMindStep(t, { verb: 'reply', targetId: 'hint:11', reason: 'Roman asked.', minutes: 10 }, 0)
    expect(t.pendingReply).toBeNull()
    await hintReplyStep(t)
    writeV5(t)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'reply', model: 'claude-haiku-5-5' })
    expect(seen[0]!.tools).toBeUndefined()
    expect(gh.posted).toHaveLength(1)
    expect(isMarkedBody(gh.posted[0]!)).toBe(true)
    const [h] = saved()
    expect(h!.answer!.split(' ')).toHaveLength(60)
    expect(h!.answeredAt).toBe('2026-12-15T10:00:00.000Z')
  })

  it('pins the hint reply prompt (prompt text: reviewed before merge)', async () => {
    const hint = Hint.parse({ id: 11, at: '2026-12-14T19:00:00Z', text: 'Have you looked at the jam\'s past winners?', passedAt: '2026-12-15T08:00:00Z' })
    await expect(buildHintReplyUser(hint, 'Roman asked, and I read the rules yesterday.')).toMatchFileSnapshot('golden/v5-hint-reply.txt')
  })
})
