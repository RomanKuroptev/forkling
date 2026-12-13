/**
 * The act queue reads the proposal files from disk, so what this tick's intake changed (Roman's `dropped`, the review clock) must be on
 * disk before it runs (the safety check of #582, item 5), and the reader makes no call while Merge sleeps or the guard says no.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, Proposal } from '@forkling/schema'
import { actQueueStep, flushProposalWrites, guardedReader, type ActQueueSeam } from '../src/acts/step.ts'
import { draftAct } from '../src/acts/draft.ts'
import { fakeAdapter, type FakeAdapter } from '../src/acts/fake-adapter.ts'
import { runActQueue, recoverActs } from '../src/acts/queue.ts'
import type { IssueClient, IssueLabel, IssueState } from '../src/issues-types.ts'
import { FORKLING_MARK, MERGE_WRITES } from '../src/issues-types.ts'
import type { LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { createTick } from '../src/tick/create.ts'
import { readActs, readPowers, readProposalsChecked } from '../src/world.ts'
import type { ActReader } from '../src/acts/queue.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
let llmCalls = 0
const llm: LlmClient = { ...noBatch, complete: async () => (llmCalls++, { parsed: null, stopReason: 'refusal', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }
const NOW = '2026-12-12T10:00:00.000Z'
const LATER = '2026-12-12T10:20:00.000Z'

type Fake = IssueClient & { issues: Map<number, IssueState & { title?: string; kind?: string }> }
function fakeIssues(): Fake {
  const issues: Fake['issues'] = new Map()
  let next = 100
  return {
    issues,
    openIssue: async ({ kind, title, body }: { kind: string; title: string; body: string }) => {
      const number = next++
      issues.set(number, { number, open: true, locked: false, labels: [{ name: kind, by: 'owner', byOwner: true, at: NOW }], comments: [], title, body, kind, author: 'owner', authorIsOwner: true, createdAt: NOW })
      return { number, url: `https://github.com/owner/world/issues/${number}` }
    },
    lockIssue: async (n: number) => {
      issues.get(n)!.locked = true
    },
    readIssue: async (n: number) => {
      const i = issues.get(n)
      if (!i) throw new Error(`no issue ${n}`)
      return structuredClone(i)
    },
    comment: async () => ({ id: 1 }),
    pinned: async () => ({ number: 1 }),
  } as unknown as Fake
}
const label = (f: Fake, n: number, name: string, at = '2026-12-12T09:00:00Z') => f.issues.get(n)!.labels.push({ name, by: 'owner', byOwner: true, at } as IssueLabel)

let dir: string
beforeEach(() => {
  llmCalls = 0
  dir = mkdtempSync(join(tmpdir(), 'r582-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
  const p = Proposal.parse({
    id: 'jam', title: 'Try jam', want: 'I want to try a thing.', need: 'One fake account.', risk: 'Small.', measure: 'Acts sent, counted by the engine.',
    facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so plainly', main: true }],
    needs: ['fake'], granted: ['fake'], state: 'trial', checks: 1, issue: 3,
    createdAt: '2026-12-01T10:00:00.000Z', sentAt: '2026-12-02T10:00:00.000Z', answeredAt: '2026-12-03T10:00:00.000Z',
    trial: { startedOn: '2026-12-03', endsOn: '2027-01-02' },
  })
  writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(p))
  mkdirSync(join(dir, 'projects/toy'), { recursive: true })
  writeFileSync(join(dir, 'projects/toy/index.html'), '<p>a toy</p>')
  writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([{ adapter: 'fake', proposal: 'jam', grantedAt: NOW, state: 'trial', approvalsInARow: 0 }]))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const seam = (commits: string[]): ActQueueSeam => ({ commit: async (m) => (commits.push(m), { sha: 'a'.repeat(40) }), repoUrl: 'https://github.com/owner/world', owner: 'owner' })
const deps = (iso: string, over: Record<string, unknown> = {}) => ({ now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, ...over })

/** An act approved by Roman (yes on its issue), ready to send on the next poll. */
async function approvedAct(f: Fake, adapter: FakeAdapter) {
  const r = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'A toy by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null }, adapters: { fake: adapter }, nowIso: NOW })
  if (!r.ok) throw new Error(r.reason)
  // Grants the power and opens the act's issue, with a reader that passes.
  await runActQueue({ dir, issues: f, adapters: { fake: adapter }, reader: async () => ({ verdict: 'send', why: 'ok' }), nowIso: NOW, commit: async () => ({ sha: 'a'.repeat(40) }), repoUrl: 'https://github.com/owner/world', owner: 'owner', env: {} })
  const a = readActs(dir)[0]!
  expect(a.state).toBe('waiting')
  label(f, a.issue!, 'yes')
  return a
}

/** The proposal's issue #3 as the server posted it, with Roman's `dropped` on it. */
function proposalIssueDropped(f: Fake) {
  f.issues.set(3, {
    number: 3, open: true, locked: true, author: 'owner', authorIsOwner: true, createdAt: '2026-12-02T10:00:00Z',
    body: `${MERGE_WRITES}\n\nline\n${FORKLING_MARK}\n<!-- forkling proposal:jam:abc -->`,
    labels: [{ name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-02T10:00:00Z' }, { name: 'yes', by: 'owner', byOwner: true, at: '2026-12-03T09:00:00Z' }, { name: 'dropped', by: 'owner', byOwner: true, at: '2026-12-12T09:30:00Z' }],
    comments: [],
  } as IssueState)
}


/** Issue #3 of the trial with Roman's own labels: a yes long ago, and whatever else is given. */
function proposalIssue(f: Fake, extra: IssueLabel[] = []) {
  f.issues.set(3, {
    number: 3, open: true, locked: true, author: 'owner', authorIsOwner: true, createdAt: '2026-12-02T10:00:00Z',
    body: `${MERGE_WRITES}\n\nline\n${FORKLING_MARK}\n<!-- forkling proposal:jam:abc -->`,
    labels: [{ name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-02T10:00:00Z' }, { name: 'yes', by: 'owner', byOwner: true, at: '2026-12-03T09:00:00Z' }, ...extra],
    comments: [],
  } as IssueState)
}

describe('what the intake changed this tick is on disk before the queue reads it', () => {
  it("Roman's dropped read in this tick: the approved act is not sent, in the real tick", async () => {
    const f = fakeIssues()
    const adapter = fakeAdapter({ at: () => LATER })
    await approvedAct(f, adapter)
    proposalIssueDropped(f)
    await runTick(dir, deps(LATER, { issues: f, actQueue: seam([]), adapters: { fake: adapter } }))
    expect(readProposalsChecked(dir).proposals.find((p) => p.id === 'jam')!.state).toBe('dropped')
    expect(adapter.sent).toHaveLength(0)
    expect(readActs(dir)[0]!.state).toBe('failed')
    expect(readPowers(dir)[0]!.state).toBe('revoked')
  })

  it('a review the 7-day clock ends in this tick: the approved act is not sent, in the real tick', async () => {
    const f = fakeIssues()
    const adapter = fakeAdapter({ at: () => LATER })
    await approvedAct(f, adapter)
    proposalIssue(f)
    const p = readProposalsChecked(dir).proposals[0]!
    // Reviewed on 25 November with no label since: 17 days, so the clock ends it whether or not the issue reads; not past the backstop.
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...p, state: 'review', trial: { startedOn: '2026-10-26', endsOn: '2026-11-25' }, history: [...p.history, { at: '2026-11-25T09:00:00.000Z', state: 'review', reason: 'day 30' }] }))
    await runTick(dir, deps(LATER, { issues: f, actQueue: seam([]), adapters: { fake: adapter } }))
    expect(readProposalsChecked(dir).proposals[0]!.state).toBe('ended')
    expect(adapter.sent).toHaveLength(0)
  })

  it('any proposal write the tick queued is flushed first (a closed issue, which never touches a running trial, goes the same way)', async () => {
    const f = fakeIssues()
    const adapter = fakeAdapter({ at: () => LATER })
    await approvedAct(f, adapter)
    const t = createTick(dir, deps(LATER, { issues: f, actQueue: seam([]), adapters: { fake: adapter } }))
    const p = readProposalsChecked(dir).proposals[0]!
    t.v5Writes.push({ path: 'proposals/jam.md', text: formatProposal({ ...p, state: 'dropped' }) })
    await actQueueStep(t)
    expect(adapter.sent).toHaveLength(0)
    expect(readProposalsChecked(dir).proposals[0]!.state).toBe('dropped')
  })

  it('a queued proposal write that cannot reach the disk (a file the quest could not read is never overwritten) stops the queue for this tick', async () => {
    const f = fakeIssues()
    const adapter = fakeAdapter({ at: () => LATER })
    await approvedAct(f, adapter)
    const t = createTick(dir, deps(LATER, { issues: f, actQueue: seam([]), adapters: { fake: adapter } }))
    const p = readProposalsChecked(dir).proposals[0]!
    t.quest = { ...t.quest!, unreadable: new Set(['proposals/jam.md']) }
    t.v5Writes.push({ path: 'proposals/jam.md', text: formatProposal({ ...p, state: 'dropped' }) })
    await actQueueStep(t)
    expect(adapter.sent).toHaveLength(0)
    expect(readActs(dir)[0]!.state).toBe('waiting')
    expect(t.notes.some((n) => n.includes('so the queue waits'))).toBe(true)
  })
})

describe('the reader makes no call while Merge sleeps or the guard says no', () => {
  const input = {} as Parameters<ActReader>[0]
  const spy = () => {
    const calls: unknown[] = []
    const reader: ActReader = async (i) => (calls.push(i), { verdict: 'send', why: 'ok' })
    return { calls, reader }
  }

  it('asleep: null, and the inner reader is never called', async () => {
    const s = spy()
    const t = createTick(dir, deps('2026-12-12T01:00:00.000Z'))
    expect(t.asleep).toBe(true)
    expect(await guardedReader(t, s.reader)(input)).toBeNull()
    expect(s.calls).toHaveLength(0)
  })

  it('at the cap, or with a journal that cannot be trusted: null', async () => {
    const s = spy()
    const t = createTick(dir, deps(LATER))
    expect(t.asleep).toBe(false)
    expect(await guardedReader({ ...t, budget: { ...t.budget, spentUsd: 1000 } }, s.reader)(input)).toBeNull()
    expect(await guardedReader({ ...t, budget: { ...t.budget, journalProblem: 'unreadable' } }, s.reader)(input)).toBeNull()
    expect(s.calls).toHaveLength(0)
    expect(await guardedReader(t, s.reader)(input)).toEqual({ verdict: 'send', why: 'ok' })
    expect(s.calls).toHaveLength(1)
  })
})
