import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseProposal } from '@forkling/schema'
import { isMarkedBody } from '../src/issues.ts'
import type { IssueClient } from '../src/issues-types.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { buildTrialReviewUser, forProposal, reviewDue, trialEvidence, trialReviewStep } from '../src/proposals/trials.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const ID = 'pocket-jam-entry'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-trials-'))
  cpSync(sampleWorldDir('day-7'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const read = () => parseProposal(readFileSync(join(dir, `proposals/${ID}.md`), 'utf8'))!
function writer(seen: LlmRequest<unknown>[]): LlmClient {
  return {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      seen.push(req as LlmRequest<unknown>)
      return { parsed: { review: 'The entry went in and three people played it. The measure was met.' } as T, stopReason: 'end_turn', usage: { input: 3000, cacheRead: 0, cacheWrite: 0, output: 800 } }
    },
  }
}
function comments() {
  const posted: { n: number; body: string }[] = []
  const client: IssueClient = {
    openIssue: async () => ({ number: 1, url: '' }),
    lockIssue: async () => undefined,
    readIssue: async (n) => ({ number: n, open: true, locked: true, labels: [], comments: [] }),
    comment: async (n, body) => {
      posted.push({ n, body })
      return { id: 1 }
    },
    pinned: async () => ({ number: 1 }),
  }
  return { client, posted }
}

describe('a trial reaches day 30 (spec v5 3.5, decided 3.2.9)', () => {
  it('is due on its end day, not before, and only while it runs', () => {
    const p = read()
    expect(reviewDue(p, '2027-01-11')).toBe(false)
    expect(reviewDue(p, '2027-01-12')).toBe(true)
    expect(reviewDue({ ...p, state: 'review' }, '2027-02-01')).toBe(false)
  })

  it('counts its evidence from the files: steps that carried its id, its project, its money', () => {
    mkdirSync(join(dir, 'memory/stream'), { recursive: true })
    appendFileSync(join(dir, 'memory/stream/2026-12-20.jsonl'), `${JSON.stringify({ at: '2026-12-20T10:00:00Z', kind: 'step', verb: 'build', text: `Started build (pocket-toy): more levels ${forProposal(ID)}` })}\n${JSON.stringify({ at: '2026-12-20T11:00:00Z', kind: 'step', verb: 'write', text: 'Started write (x): other' })}\n`)
    const t = createTick(dir, { now: new Date('2027-01-12T10:00:00Z'), llm: writer([]), pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    const e = trialEvidence(t, read())
    expect(e.steps).toEqual({ build: 1 })
    expect(e.projects.map((p) => p.name)).toHaveLength(1)
    expect(e.days).toBe(30)
    expect(buildTrialReviewUser(read(), e)).toContain('steps you took for it: build 1')
  })

  it('writes the review with one Opus call, moves it to review, and posts it on the issue with the marks', async () => {
    const seen: LlmRequest<unknown>[] = []
    const gh = comments()
    const t = createTick(dir, { now: new Date('2027-01-12T10:00:00Z'), llm: writer(seen), pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, issues: gh.client })
    await trialReviewStep(t)
    writeV5(t)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'trialreview', model: 'claude-opus-5-5' })
    expect(seen[0]!.tools).toBeUndefined()
    expect(read()).toMatchObject({ state: 'review', review: 'The entry went in and three people played it. The measure was met.' })
    expect(gh.posted).toHaveLength(1)
    expect(gh.posted[0]!.n).toBe(3)
    expect(isMarkedBody(gh.posted[0]!.body)).toBe(true)
    expect(gh.posted[0]!.body).toContain('`kept`')
  })

  it('waits while Merge sleeps', async () => {
    const seen: LlmRequest<unknown>[] = []
    const t = createTick(dir, { now: new Date('2027-01-12T02:00:00Z'), llm: writer(seen), pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    await trialReviewStep(t)
    expect(seen).toHaveLength(0)
  })

  it('pins the review prompt (prompt text: reviewed before merge)', async () => {
    const e = { days: 30, steps: { build: 4, write: 1 }, projects: [{ name: 'Pocket toy', sessions: 4, captions: ['added a second level'] }], acts: [], money: { earnedUsd: 0, spentUsd: 0 }, roman: ['12 people played it'] }
    await expect(buildTrialReviewUser(read(), e)).toMatchFileSnapshot('golden/v5-trialreview.txt')
  })
})
