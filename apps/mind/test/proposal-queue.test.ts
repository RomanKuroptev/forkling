import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, parseProposal, Proposal, type ProposalInput } from '@forkling/schema'
import { isMarkedBody } from '../src/issues.ts'
import type { IssueClient, IssueComment, IssueLabel, IssueState } from '../src/issues-types.ts'
import type { LlmClient } from '../src/llm.ts'
import { answerLabel, applyAnswer, issueBody, POLL_MS, queueStep, resetQueuePolls } from '../src/proposals/queue.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'end_turn', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }

/** An in-memory issue client for these tests (lane H writes the fast-forward's). Roman's answers are set on it directly. */
function memoryIssues() {
  const issues = new Map<number, IssueState & { title: string; body: string; kind: string }>()
  const log: string[] = []
  let next = 100
  const client: IssueClient = {
    async openIssue({ kind, title, body }) {
      const number = next++
      issues.set(number, { number, open: true, locked: false, labels: [], comments: [], title, body, kind })
      log.push(`open ${number}`)
      return { number, url: `https://github.com/o/r/issues/${number}` }
    },
    async lockIssue(n) {
      issues.get(n)!.locked = true
      log.push(`lock ${n}`)
    },
    async readIssue(n) {
      log.push(`read ${n}`)
      const i = issues.get(n)!
      return { number: n, open: i.open, locked: i.locked, labels: [...i.labels], comments: [...i.comments] }
    },
    async comment(n, body) {
      issues.get(n)!.comments.push({ id: next++, authorAssociation: 'OWNER', at: 'x', updatedAt: 'x', body })
      log.push(`comment ${n}`)
      return { id: next }
    },
    async pinned() {
      return { number: 1 }
    },
  }
  const label = (n: number, l: IssueLabel) => issues.get(n)!.labels.push(l)
  const say = (n: number, c: IssueComment) => issues.get(n)!.comments.push(c)
  return { client, issues, log, label, say }
}

const proposal = (over: Partial<ProposalInput> = {}): Proposal =>
  Proposal.parse({
    id: 'enter-the-jam',
    title: 'Enter the jam',
    want: 'I want to enter one small game.',
    need: 'Roman makes an account once.',
    risk: 'Nobody plays it.',
    measure: 'The entry exists on the jam page after 30 days.',
    facts: [{ claim: 'The jam welcomes AI-assisted entries.', url: 'https://jam.example.org/rules', quote: 'AI-assisted entries are welcome', main: true }],
    state: 'checked',
    checks: 1,
    createdAt: '2026-12-10T12:00:00.000Z',
    ...over,
  })

describe('labels (decided 2.2, 3.2)', () => {
  const issue = (labels: IssueLabel[]): IssueState => ({ number: 1, open: true, locked: true, labels, comments: [] })
  it('takes only the owner\'s answer labels set after the proposal was sent, newest first', () => {
    const labels: IssueLabel[] = [
      { name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-10T12:00:00Z' },
      { name: 'later', by: 'owner', byOwner: true, at: '2026-12-01T12:00:00Z' },
      { name: 'yes', by: 'stranger', byOwner: false, at: '2026-12-11T12:00:00Z' },
      { name: 'no', by: 'owner', byOwner: true, at: '2026-12-11T13:00:00Z' },
    ]
    expect(answerLabel(issue(labels), 'waiting', '2026-12-10T12:00:00Z')).toEqual({ name: 'no', at: '2026-12-11T13:00:00Z' })
    expect(answerLabel(issue(labels.slice(0, 3)), 'waiting', '2026-12-10T12:00:00Z')).toBeNull()
    expect(answerLabel(issue([{ name: 'kept', by: 'owner', byOwner: true, at: '2026-12-11T12:00:00Z' }]), 'waiting', null)).toBeNull()
    expect(answerLabel(issue([{ name: 'kept', by: 'owner', byOwner: true, at: '2026-12-11T12:00:00Z' }]), 'review', null)?.name).toBe('kept')
  })
  it('starts a 30-day trial on yes, and another on kept', () => {
    const yes = applyAnswer(proposal({ state: 'waiting', sentAt: '2026-12-10T12:00:00Z' }), { name: 'yes', at: '2026-12-11T09:00:00Z' }, '2026-12-11T09:05:00Z', '2026-12-11')
    expect(yes).toMatchObject({ state: 'trial', answeredAt: '2026-12-11T09:00:00Z', trial: { startedOn: '2026-12-11', endsOn: '2027-01-10' } })
    expect(() => Proposal.parse(yes)).not.toThrow()
    const kept = applyAnswer({ ...yes, state: 'review' }, { name: 'kept', at: '2027-01-11T09:00:00Z' }, '2027-01-11T09:05:00Z', '2027-01-11')
    expect(kept).toMatchObject({ state: 'kept', trial: { startedOn: '2027-01-11', endsOn: '2027-02-10' } })
    expect(applyAnswer({ ...yes, state: 'review' }, { name: 'dropped', at: 'x' }, 'y', '2027-01-11').state).toBe('dropped')
  })
  it('writes an issue body with the marks, Roman\'s list first, a mark per fact', () => {
    const body = issueBody(proposal({ opens: 'no first contact' }), {
      proposal: 'enter-the-jam',
      checkedAt: '2026-12-10T12:30:00.000Z',
      facts: [{ url: 'https://jam.example.org/rules', found: true, readError: null }],
      review: { facts: [{ supports: 'yes', why: 'It says so.' }], unsupported: ['It will be fun (no guess mark).'], ruleBroken: { rule: null, forGood: false }, moreThanOneSetup: false, mainClaimChecked: true, romanPartMissing: 'how prizes are paid', measurable: true, verdict: 'send' },
    })
    expect(isMarkedBody(body)).toBe(true)
    expect(body.indexOf('For Roman, first')).toBeLessThan(body.indexOf('What I want to try'))
    expect(body).toContain('how prizes are paid')
    expect(body).toContain('words found on the page; second reader: yes (It says so.)')
  })
})

let dir: string
beforeEach(() => {
  resetQueuePolls()
  dir = mkdtempSync(join(tmpdir(), 'v5-queue-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (p: Proposal) => writeFileSync(join(dir, `proposals/${p.id}.md`), formatProposal(p))
const read = (id = 'enter-the-jam') => parseProposal(readFileSync(join(dir, `proposals/${id}.md`), 'utf8'))!
async function poll(iso: string, issues: IssueClient) {
  const t = createTick(dir, { now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, issues })
  await queueStep(t)
  writeV5(t)
  return t
}

describe('the queue in the tick', () => {
  it('opens and locks an issue for a checked proposal, then reads Roman\'s yes into a trial, every 5 minutes', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(gh.log).toEqual(['open 100', 'lock 100'])
    expect(gh.issues.get(100)).toMatchObject({ kind: 'proposal', locked: true, title: 'Proposal: Enter the jam' })
    expect(read()).toMatchObject({ state: 'waiting', issue: 100, sentAt: '2026-12-10T13:00:00.000Z' })
    gh.label(100, { name: 'yes', by: 'owner', byOwner: true, at: '2026-12-10T13:02:00Z' })
    await poll('2026-12-10T13:03:00Z', gh.client)
    expect(read().state).toBe('waiting')
    const t = await poll(new Date(Date.parse('2026-12-10T13:00:00Z') + POLL_MS).toISOString(), gh.client)
    expect(read()).toMatchObject({ state: 'trial', trial: { startedOn: '2026-12-10', endsOn: '2027-01-09' } })
    expect(t.justNow.join(' ')).toMatch(/Roman answered my proposal "Enter the jam": yes/)
  })

  it('ignores a stranger\'s label and a stranger\'s comment', async () => {
    put(proposal({ state: 'waiting', issue: 100, sentAt: '2026-12-10T12:00:00.000Z' }))
    const gh = memoryIssues()
    await gh.client.openIssue({ kind: 'proposal', title: 't', body: 'b' })
    gh.label(100, { name: 'yes', by: 'stranger', byOwner: false, at: '2026-12-10T12:30:00Z' })
    gh.say(100, { id: 7, authorAssociation: 'NONE', at: '2026-12-10T12:31:00Z', updatedAt: '2026-12-10T12:31:00Z', body: 'earned 500' })
    const t = await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.justNow.join(' ')).not.toMatch(/Roman/)
  })

  it('sends nothing while one waits, or while two trials run', async () => {
    const gh = memoryIssues()
    put(proposal())
    put(proposal({ id: 'other', title: 'Other', state: 'waiting', issue: 5, sentAt: '2026-12-10T12:00:00.000Z' }))
    await gh.client.openIssue({ kind: 'proposal', title: 't', body: 'b' })
    gh.issues.set(5, { ...gh.issues.get(100)!, number: 5 })
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read().state).toBe('checked')
    rmSync(join(dir, 'proposals/other.md'))
    for (const id of ['t1', 't2']) put(proposal({ id, title: id, state: 'trial', trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' } }))
    await poll('2026-12-10T14:00:00Z', gh.client)
    expect(read().state).toBe('checked')
  })

  it('sends a revision of one Roman has seen as a comment on its issue', async () => {
    const gh = memoryIssues()
    await gh.client.openIssue({ kind: 'proposal', title: 't', body: 'b' })
    put(proposal({ issue: 100, sentAt: '2026-12-01T12:00:00.000Z' }))
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(gh.log.slice(1)).toEqual(['comment 100'])
    expect(isMarkedBody(gh.issues.get(100)!.comments[0]!.body)).toBe(true)
    expect(read()).toMatchObject({ state: 'waiting', issue: 100, sentAt: '2026-12-10T13:00:00.000Z' })
  })

  it('makes no request at all without an issue client', async () => {
    put(proposal())
    const t = createTick(dir, { now: new Date('2026-12-10T13:00:00Z'), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    await queueStep(t)
    expect(t.v5Writes).toEqual([])
  })
})
