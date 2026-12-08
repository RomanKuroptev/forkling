import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatProposal, type Act, type Power, type Proposal } from '@forkling/schema'
import { draftAct } from '../src/acts/draft.ts'
import { fakeAdapter, type FakeAdapter } from '../src/acts/fake-adapter.ts'
import { recoverActs, runActQueue, type ActQueueDeps, type ActReader } from '../src/acts/queue.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient, type IssueLabel, type IssueState } from '../src/issues-types.ts'
import { readActs, readPowers } from '../src/world.ts'

const NOW = '2026-12-10T10:00:00.000Z'
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

const proposal = (id: string, state: Proposal['state']): Proposal => ({
  id,
  title: `Try ${id}`,
  want: 'I want to try a thing.',
  need: 'One fake account.',
  risk: 'Small.',
  measure: 'Acts sent, counted by the engine.',
  facts: [{ claim: 'The page says so.', url: 'https://example.com/a', quote: 'the page says so plainly', main: true }],
  needs: ['fake'],
  opens: null,
  state,
  checks: 1,
  issue: 3,
  createdAt: '2026-12-01T10:00:00.000Z',
  sentAt: '2026-12-02T10:00:00.000Z',
  answeredAt: '2026-12-03T10:00:00.000Z',
  trial: { startedOn: '2026-12-03', endsOn: '2027-01-02' },
  review: null,
  endReason: null,
  history: [],
})
const power = (state: Power['state'] = 'trial', approvalsInARow = 0): Power => ({ adapter: 'fake', proposal: 'jam', grantedAt: NOW, state, approvalsInARow })

function world(o: { config?: unknown; powers?: Power[] } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'act-queue-'))
  dirs.push(dir)
  const files: Record<string, string> = {
    'proposals/jam.md': formatProposal(proposal('jam', 'trial')),
    'mind/powers.json': JSON.stringify(o.powers ?? [power()]),
    'projects/toy/index.html': '<p>a toy</p>',
    'mind/config.json': JSON.stringify(o.config ?? { v5: { on: true } }),
    'forkling.json': JSON.stringify({ timezone: 'Europe/Stockholm' }),
  }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  return dir
}

function draft(dir: string, text = 'A small toy, made by Merge (an AI).', adapter: FakeAdapter = fakeAdapter()): Act {
  const r = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'jam-page', text }], files: ['projects/toy/index.html'], link: null }, adapters: { fake: adapter }, nowIso: NOW })
  if (!r.ok) throw new Error(r.reason)
  return r.act
}

type FakeIssues = IssueClient & { issues: Map<number, IssueState & { title: string; body: string; kind: string }>; posted: { number: number; body: string }[]; label(number: number, l: Partial<IssueLabel> & { name: string }): void }

function fakeIssues(): FakeIssues {
  const issues: FakeIssues['issues'] = new Map()
  const posted: FakeIssues['posted'] = []
  let next = 100
  return {
    issues,
    posted,
    label(number, l) {
      issues.get(number)!.labels.push({ by: 'RomanKuroptev', byOwner: true, at: '2026-12-10T11:00:00Z', ...l })
    },
    openIssue: async ({ kind, title, body }) => {
      const number = next++
      issues.set(number, { number, open: true, locked: false, labels: [{ name: kind, by: 'server', byOwner: true, at: NOW }], comments: [], title, body, kind })
      return { number, url: `https://github.com/x/y/issues/${number}` }
    },
    lockIssue: async (n) => {
      issues.get(n)!.locked = true
    },
    readIssue: async (n) => structuredClone(issues.get(n)!),
    comment: async (number, body) => {
      posted.push({ number, body })
      return { id: posted.length }
    },
    pinned: async () => ({ number: 1 }),
  }
}

const passes: ActReader = async () => ({ verdict: 'send', why: 'It is honest and says it is an AI.' })

function deps(dir: string, over: Partial<ActQueueDeps> = {}): ActQueueDeps & { issues: FakeIssues; adapter: FakeAdapter; commits: string[] } {
  const adapter = (over.adapters?.fake as FakeAdapter | undefined) ?? fakeAdapter({ at: () => NOW })
  const commits: string[] = []
  return {
    dir,
    issues: fakeIssues(),
    adapters: { fake: adapter },
    reader: passes,
    nowIso: NOW,
    commit: async (message) => {
      commits.push(`${message} | ${readActs(dir).map((a) => `${a.id}:${a.state}`).join(',')}`)
    },
    env: {},
    ...over,
    adapter,
    commits,
  } as ActQueueDeps & { issues: FakeIssues; adapter: FakeAdapter; commits: string[] }
}

const act = (dir: string) => readActs(dir)[0]!

describe('the second reader comes first (decided 9.3)', () => {
  it('opens a locked act issue for a checked act, showing what would be sent and its hash, as Merge', async () => {
    const dir = world()
    const a = draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'waiting', issue: 100 })
    const issue = d.issues.issues.get(100)!
    expect(issue.kind).toBe('act')
    expect(issue.locked).toBe(true)
    expect(issue.body.startsWith(MERGE_WRITES)).toBe(true)
    expect(issue.body).toContain(FORKLING_MARK)
    expect(issue.body).toContain(a.sha256)
    expect(issue.body).toContain('A small toy, made by Merge (an AI).')
    expect(issue.body).toContain('<p>a toy</p>')
    expect(issue.body).toContain('projects/toy/index.html')
  })

  it('fails an act the second reader returns, with its reason, and opens nothing', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir, { reader: async () => ({ verdict: 'return', why: 'It does not say it is an AI.' }) })
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', issue: null, reason: 'returned by the second reader: It does not say it is an AI.' })
    expect(d.issues.issues.size).toBe(0)
  })

  it('waits while the check cannot run (no budget for Sonnet)', async () => {
    const dir = world()
    draft(dir)
    await runActQueue(deps(dir, { reader: async () => null }))
    expect(act(dir).state).toBe('drafted')
  })

  it('puts Merge\'s text and files in code blocks, so an @name in them notifies nobody', async () => {
    const dir = world()
    draft(dir, 'hello @octocat ```` and more')
    const d = deps(dir)
    await runActQueue(d)
    const body = d.issues.issues.get(100)!.body
    const at = body.indexOf('@octocat')
    const before = body.slice(0, at)
    const fences = before.match(/^`{3,}/gm) ?? []
    expect(fences.length % 2).toBe(1)
    expect(fences.at(-1)!.length).toBeGreaterThan(4)
  })
})

describe('the yes binds to what was shown (decided 5.3, 5.4)', () => {
  async function waiting() {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    return { dir, d }
  }

  it('sends nothing without a yes', async () => {
    const { dir, d } = await waiting()
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('waiting')
  })

  it('ignores a yes that the owner did not set', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes', by: 'stranger', byOwner: false })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('waiting')
  })

  it('sends on the owner\'s yes, commits `sending` before the send, records the results and says so on the issue', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    let sentAtCommit = -1
    d.commit = async (message) => {
      d.commits.push(`${message} | ${act(dir).state}`)
      if (act(dir).state === 'sending') sentAtCommit = d.adapter.sent.length
    }
    await runActQueue(d)
    expect(sentAtCommit).toBe(0)
    expect(d.adapter.sent).toHaveLength(1)
    expect(act(dir)).toMatchObject({ state: 'sent', results: [{ place: 'jam-page', address: 'fake://jam-page/jam-1', at: NOW }] })
    expect(d.issues.posted.at(-1)!.body).toContain('fake://jam-page/jam-1')
    await runActQueue(d)
    expect(d.adapter.sent).toHaveLength(1)
  })

  it('takes no as no, even beside a yes', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    d.issues.label(100, { name: 'no' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'Roman said no' })
  })

  it('fails an act whose outbox changed after it was shown, says so, and sends nothing', async () => {
    const { dir, d } = await waiting()
    writeFileSync(join(dir, 'outbox/jam-1/projects/toy/index.html'), '<p>another toy</p>')
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the outbox changed after it was shown' })
    expect(d.issues.posted.at(-1)!.body).toContain('changed')
  })

  it('fails an act whose power was revoked before the send', async () => {
    const { dir, d } = await waiting()
    writeFileSync(join(dir, 'mind/powers.json'), JSON.stringify([power('revoked')]))
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
  })

  it('fails a send that throws, without writing the error, which might hold a key', async () => {
    const dir = world()
    const failing = fakeAdapter({ failWith: 'denied for key sk-secret-123' })
    draft(dir, undefined, failing)
    const d = deps(dir, { adapters: { fake: failing } })
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the send failed' })
    expect(readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).not.toContain('sk-secret')
    expect(JSON.stringify(d.issues.posted)).not.toContain('sk-secret')
  })

  it('gives the adapter its key from the environment, and nothing else', async () => {
    const dir = world()
    const keyed = { ...fakeAdapter({ at: () => NOW }), keyEnv: 'FORKLING_ACT_KEY_FAKE' }
    draft(dir, undefined, keyed)
    const d = deps(dir, { adapters: { fake: keyed }, env: { FORKLING_ACT_KEY_FAKE: 'k-1' } })
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(keyed.sent[0]!.hadKey).toBe(true)
    expect(JSON.stringify(readActs(dir))).not.toContain('k-1')
    expect(JSON.stringify(d.issues.posted)).not.toContain('k-1')
    expect(d.issues.issues.get(100)!.body).not.toContain('k-1')
  })
})

describe('never twice after a crash (decided 5.4)', () => {
  it('leaves an act in `sending` when the server stops between the commit and the send, and never sends it again', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await expect(runActQueue({ ...d, afterSendingCommitted: async () => { throw new Error('crash') } })).rejects.toThrow('crash')
    expect(act(dir).state).toBe('sending')
    expect(d.adapter.sent).toEqual([])
    expect(recoverActs(dir)).toEqual(['jam-1'])
    expect(act(dir)).toMatchObject({ state: 'unknown', reason: 'the server stopped while sending; it is never sent again' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
  })

  it('treats a `sending` act the queue finds as unknown too', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...act(dir), state: 'sending' }))
    await runActQueue(d)
    expect(act(dir).state).toBe('unknown')
    expect(d.adapter.sent).toEqual([])
  })

  it('does not send when the commit of `sending` fails', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await expect(runActQueue({ ...d, commit: async () => { throw new Error('push failed') } })).rejects.toThrow('push failed')
    expect(d.adapter.sent).toEqual([])
  })
})

describe('the yes may fall away for one adapter (decided 5.7)', () => {
  it('counts approvals in a row on the power, and a no starts again from zero', async () => {
    const dir = world({ powers: [power('trial', 3)] })
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(readPowers(dir)[0]!.approvalsInARow).toBe(4)

    const dir2 = world({ powers: [power('trial', 3)] })
    draft(dir2)
    const d2 = deps(dir2)
    await runActQueue(d2)
    d2.issues.label(100, { name: 'no' })
    await runActQueue(d2)
    expect(readPowers(dir2)[0]!.approvalsInARow).toBe(0)
  })

  it('for an adapter in actsWithoutAsking, still opens the issue as the record, sends without waiting and comments the result', async () => {
    const dir = world({ config: { v5: { on: true }, actsWithoutAsking: ['fake'] }, powers: [power('trial', 10)] })
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    expect(d.issues.issues.get(100)!.kind).toBe('act')
    expect(d.adapter.sent).toHaveLength(1)
    expect(act(dir).state).toBe('sent')
    expect(d.issues.posted.at(-1)!.body).toContain('fake://jam-page/jam-1')
    expect(readPowers(dir)[0]!.approvalsInARow).toBe(10)
  })

  it('still runs the second reader for it', async () => {
    const dir = world({ config: { v5: { on: true }, actsWithoutAsking: ['fake'] } })
    draft(dir)
    const d = deps(dir, { reader: async () => ({ verdict: 'return', why: 'no' }) })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
  })
})

describe('the adapter\'s daily limit', () => {
  it('holds an approved act until the next local day', async () => {
    const dir = world()
    const limited = { ...fakeAdapter({ at: () => NOW }), limits: { ...fakeAdapter().limits, perDay: 1 } }
    const sentToday: Act = { ...draft(dir, undefined, limited), id: 'jam-0', state: 'sent', results: [{ place: 'p', address: 'fake://p/jam-0', at: '2026-12-10T08:00:00Z' }] }
    writeFileSync(join(dir, 'acts/jam-0.json'), JSON.stringify(sentToday))
    const d = deps(dir, { adapters: { fake: limited } })
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(readActs(dir).find((a) => a.id === 'jam-1')!.state).toBe('approved')
    expect(limited.sent).toEqual([])
    await runActQueue({ ...d, nowIso: '2026-12-11T09:00:00.000Z' })
    expect(readActs(dir).find((a) => a.id === 'jam-1')!.state).toBe('sent')
  })
})
