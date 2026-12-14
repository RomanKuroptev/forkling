import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, Proposal, type ProposalReview } from '@forkling/schema'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { checkStep, resetCheckJobs, settleCheckJobs } from '../src/proposals/check.ts'
import { recordQuestTry, writeQuestNow } from '../src/proposals/quest-mind.ts'
import { fakePageReader } from '../src/proposals/reader.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { settleJobs } from '../src/tick/jobs.ts'
import { writeWorld } from '../src/tick/write.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/** The third check of #545: a mid-tick write of mind state puts only `quest` on disk, never another field of the tick's mind. */

const cat = loadSpecies('cat')
const MAIN = 'https://jam.example.org/rules'
const PAGES = { [MAIN]: 'Rules. AI-assisted entries are welcome if you say so on the page.' }
const RULE = { perDay: 1, total: 3, waitMs: 3_600_000 }

let dir: string
beforeEach(() => {
  resetCheckJobs()
  dir = mkdtempSync(join(tmpdir(), 'v5-quest-mind-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const stateOnDisk = () => JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8')) as Record<string, unknown>
const withoutQuest = (s: Record<string, unknown>) => {
  const { quest: _quest, ...rest } = s
  return rest
}
const deps = (llm: LlmClient, iso: string, extra: Partial<TickDeps> = {}): TickDeps => ({
  now: new Date(iso),
  llm,
  pack: cat.pack,
  behaviors: cat.behaviors,
  speciesPersona: cat.persona,
  pageReader: fakePageReader(PAGES, {}),
  ...extra,
})
const review: ProposalReview = { facts: [{ supports: 'yes', why: 'The rules say so.' }], unsupported: [], ruleBroken: { rule: null, forGood: false }, moreThanOneSetup: false, mainClaimChecked: true, romanPartMissing: '', omissions: [], contradicted: [], measurable: true, verdict: 'send' }
function reviewer(seen: LlmRequest<unknown>[]): LlmClient {
  return {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      seen.push(req as LlmRequest<unknown>)
      return { parsed: review as T, stopReason: 'end_turn', usage: { input: 4000, cacheRead: 0, cacheWrite: 0, output: 600 } }
    },
  }
}

describe('the mid-tick write of mind state', () => {
  it('changes only quest on disk: every other field stays as it was at the start of the tick', () => {
    const before = stateOnDisk()
    const t = createTick(dir, deps(reviewer([]), '2026-12-10T13:00:00Z'))
    // The tick has changed other fields in memory that are not yet booked.
    t.mind.jobs = { seen: ['a-finished-job'], pending: [] }
    ;(t.mind as Record<string, unknown>).lastThoughtAt = '2026-12-10T12:59:00.000Z'
    recordQuestTry(t, 'k', RULE)
    const after = stateOnDisk()
    expect(withoutQuest(after)).toEqual(withoutQuest(before))
    expect(after.quest).toEqual(JSON.parse(JSON.stringify(t.mind.quest)))
    expect((after.quest as { tries: Record<string, unknown> }).tries.k).toMatchObject({ total: 1, today: 1 })
    expect(existsSync(join(dir, 'mind/state.json.tmp'))).toBe(false)
  })

  it('removes a temporary file a process left when it died mid-write', () => {
    writeFileSync(join(dir, 'mind/state.json.tmp'), '{"half":')
    const t = createTick(dir, deps(reviewer([]), '2026-12-10T13:00:00Z'))
    recordQuestTry(t, 'k', RULE)
    expect(existsSync(join(dir, 'mind/state.json.tmp'))).toBe(false)
    expect((stateOnDisk().quest as { tries: Record<string, unknown> }).tries.k).toMatchObject({ total: 1 })
  })

  it('writes nothing in a dry run or with v5 off', () => {
    const before = readFileSync(join(dir, 'mind/state.json'), 'utf8')
    const dry = createTick(dir, deps(reviewer([]), '2026-12-10T13:00:00Z', { dryRun: true }))
    recordQuestTry(dry, 'k', RULE)
    expect(readFileSync(join(dir, 'mind/state.json'), 'utf8')).toBe(before)
    const off = createTick(dir, deps(reviewer([]), '2026-12-10T13:00:00Z'))
    off.config = { ...off.config, v5: { ...off.config.v5, on: false } }
    off.mind.quest = { ...(off.mind.quest ?? { polls: {}, tries: {} }), polls: { x: '2026-12-10T13:00:00.000Z' } } as never
    writeQuestNow(off)
    expect(readFileSync(join(dir, 'mind/state.json'), 'utf8')).toBe(before)
  })

  it('a booked build result, the reader call, then the process dies: the job id is not on disk, so the next tick books its cost', async () => {
    mkdirSync(join(dir, 'proposals'), { recursive: true })
    const p = Proposal.parse({
      id: 'enter-the-jam',
      title: 'Enter the jam',
      want: 'I want to enter one small game.',
      need: 'Roman makes an account once.',
      risk: 'Nobody plays it.',
      measure: 'The entry exists on the jam page after 30 days.',
      facts: [{ claim: 'The jam welcomes AI-assisted entries.', url: MAIN, quote: 'AI-assisted entries are welcome', main: true }],
      state: 'draft',
      createdAt: '2026-12-10T12:00:00.000Z',
      history: [{ at: '2026-12-10T12:00:00.000Z', state: 'draft', reason: 'written' }],
    })
    writeFileSync(join(dir, `proposals/${p.id}.md`), formatProposal(p))
    const seen: LlmRequest<unknown>[] = []
    // The first tick starts the reading of the pages, outside the tick.
    const first = createTick(dir, deps(reviewer(seen), '2026-12-10T13:00:00Z'))
    await checkStep(first)
    writeWorld(first)
    writeV5(first)
    await settleCheckJobs()

    // A build job finished, with a $0.90 call to book.
    const call = { at: '2026-12-10T13:00:05.000Z', kind: 'session', model: 'claude-haiku-5-5', input: 1000, cacheRead: 0, cacheWrite: 0, output: 100, usd: 0.9 }
    mkdirSync(join(dir, 'mind/builds'), { recursive: true })
    writeFileSync(join(dir, 'mind/builds/job-1.result.json'), JSON.stringify({ id: 'job-1', kind: 'tinker', status: 'failed', reason: 'no', calls: [call], at: call.at }))

    const t = createTick(dir, deps(reviewer(seen), '2026-12-10T13:00:10Z'))
    settleJobs(t)
    expect(t.mind.jobs?.seen).toContain('job-1')
    await checkStep(t)
    expect(seen).toHaveLength(1)
    // The process dies here, before the tick's own write.
    const disk = stateOnDisk() as { jobs?: { seen: string[] }; quest: { tries: Record<string, unknown> } }
    expect(disk.quest.tries['factcheck:enter-the-jam']).toMatchObject({ total: 1 })
    expect(disk.jobs?.seen ?? []).not.toContain('job-1')

    const next = createTick(dir, deps(reviewer(seen), '2026-12-10T13:01:00Z'))
    settleJobs(next)
    expect(next.calls).toContainEqual(call)
    expect(next.mind.jobs?.seen).toContain('job-1')
  })
})
