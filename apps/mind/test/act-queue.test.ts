import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatProposal, type Act, type Power, type Proposal } from '@forkling/schema'
import { draftAct } from '../src/acts/draft.ts'
import { fakeAdapter, type FakeAdapter } from '../src/acts/fake-adapter.ts'
import { readOutbox } from '../src/acts/hash.ts'
import { bodyProblem, defangPosted } from '../src/issues.ts'
import { hashLine, queueLockPath, recoverActs, runActQueue, type ActQueueDeps, type ActReader } from '../src/acts/queue.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient, type IssueLabel, type IssueState } from '../src/issues-types.ts'
import { readActs, readPowers, readProposalsChecked } from '../src/world.ts'
import { questUnreadable, readQuest } from '../src/proposals/quest-state.ts'
import { syncPowersStep } from '../src/acts/powers.ts'

const NOW = '2026-12-10T10:00:00.000Z'
/** A trial's start: 30 days before its end, the longest trial the schema takes. */
const thirtyBefore = (endsOn: string) => new Date(Date.parse(`${endsOn}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10)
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
  granted: ['fake'],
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

type FakeIssues = IssueClient & { issues: Map<number, IssueState & { title: string; body: string; kind: string; author: string }>; posted: { number: number; body: string }[]; label(number: number, l: Partial<IssueLabel> & { name: string }): void }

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
      issues.set(number, { number, open: true, locked: false, labels: [{ name: kind, by: 'server', byOwner: true, at: NOW }], comments: [], title, body, kind, author: 'RomanKuroptev' })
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
      return { sha: 'c0ffee' }
    },
    repoUrl: 'https://github.com/owner/world',
    owner: 'RomanKuroptev',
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
      return { sha: 'c0ffee' }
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

  it('makes a send that throws unknown (it may have gone out), without writing the error, which might hold a key', async () => {
    const dir = world()
    const failing = fakeAdapter({ failWith: 'timeout for key sk-secret-123' })
    draft(dir, undefined, failing)
    const d = deps(dir, { adapters: { fake: failing } })
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'unknown', reason: 'the send may have gone out; it is never sent again' })
    await runActQueue(d)
    expect(act(dir).state).toBe('unknown')
    expect(readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).not.toContain('sk-secret')
    expect(JSON.stringify(d.issues.posted)).not.toContain('sk-secret')
  })

  it('fails only an act the adapter refused before sending anything', async () => {
    const dir = world()
    const refusing = fakeAdapter({ refuseWith: 'the place is closed, key sk-secret-9' })
    draft(dir, undefined, refusing)
    const d = deps(dir, { adapters: { fake: refusing } })
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the adapter refused it before sending' })
    expect(JSON.stringify(d.issues.posted) + readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).not.toContain('sk-secret')
  })

  it('gives the adapter exactly the bytes and fields that were hashed', async () => {
    const dir = world()
    const a = draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    const read = readOutbox(dir, a)
    if (!read.ok) throw new Error(read.reason)
    expect(d.adapter.sent[0]!.bytes).toEqual(read.snapshot.files.map((f) => f.bytes))
    expect(d.adapter.sent[0]!.act).toEqual({ id: a.id, proposal: a.proposal, adapter: a.adapter, targets: a.targets, files: a.files, link: a.link })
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

describe('the safety review of #530', () => {
  async function waiting(o: { config?: unknown } = {}) {
    const dir = world(o)
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    return { dir, d }
  }
  const write = (dir: string, a: Act) => writeFileSync(join(dir, `acts/${a.id}.json`), JSON.stringify(a))

  it('does nothing while v5 is off', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'mind/config.json'), '{}')
    expect(await runActQueue(d)).toEqual({ changed: [], problems: [] })
    expect(act(dir).state).toBe('waiting')
    expect(d.adapter.sent).toEqual([])
  })

  it('runs one queue at a time: two runs at once send once', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    const [one, two] = await Promise.all([runActQueue(d), runActQueue(d)])
    expect(d.adapter.sent).toHaveLength(1)
    expect([one.busy, two.busy].filter(Boolean)).toHaveLength(1)
    expect(act(dir).state).toBe('sent')
  })

  it('reads the act file again before sending: an act changed meanwhile is not sent', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    const read = d.issues.readIssue
    d.issues.readIssue = async (n) => {
      const issue = await read(n)
      if (['waiting', 'approved'].includes(act(dir).state)) write(dir, { ...act(dir), state: 'failed', reason: 'stopped by hand' })
      return issue
    }
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('failed')
  })

  it('never sends a forged approved act with no issue', async () => {
    const dir = world()
    write(dir, { ...draft(dir), state: 'approved' })
    const d = deps(dir)
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'it has no issue' })
  })

  it('never sends an approved act whose issue has no yes', async () => {
    const { dir, d } = await waiting()
    write(dir, { ...act(dir), state: 'approved' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('approved')
  })

  it('takes a yes only on the act\'s own issue', async () => {
    const { dir, d } = await waiting()
    const other = await d.issues.openIssue({ kind: 'act', title: 'another', body: 'x' })
    d.issues.label(other.number, { name: 'yes' })
    await runActQueue(d)
    expect(act(dir).state).toBe('waiting')
    write(dir, { ...act(dir), state: 'approved', issue: other.number })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
  })

  it('sends neither act when two claim the same issue', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    const forged: Act = { ...act(dir), id: 'jam-9', state: 'approved' }
    writeFileSync(join(dir, 'acts/jam-0.json'), JSON.stringify({ ...forged, id: 'jam-0' }))
    write(dir, forged)
    await runActQueue(d)
    expect(readActs(dir).map((a) => [a.id, a.state, a.reason])).toEqual([['jam-0', 'failed', 'its issue belongs to another act'], ['jam-1', 'failed', 'its issue belongs to another act'], ['jam-9', 'failed', 'its issue belongs to another act']])
    expect(d.adapter.sent).toEqual([])
  })

  it('never counts a comment that says yes', async () => {
    const { dir, d } = await waiting()
    d.issues.issues.get(100)!.comments.push({ id: 1, authorAssociation: 'OWNER', at: NOW, updatedAt: NOW, body: 'yes' })
    await runActQueue(d)
    expect(act(dir).state).toBe('waiting')
    expect(d.adapter.sent).toEqual([])
  })

  it('takes a no after the approval as no, and holds when the yes is taken away', async () => {
    const limited = () => ({ ...fakeAdapter({ at: () => NOW }), limits: { ...fakeAdapter().limits, perDay: 1 } })
    const setUp = async () => {
      const dir = world()
      const adapter = limited()
      const a = draft(dir, undefined, adapter)
      writeFileSync(join(dir, 'acts/old-1.json'), JSON.stringify({ ...a, id: 'old-1', proposal: 'old', state: 'sent', issue: 999, sendingAt: '2026-12-10T08:00:00.000Z' }))
      const d = deps(dir, { adapters: { fake: adapter } })
      await runActQueue(d)
      d.issues.label(100, { name: 'yes' })
      await runActQueue(d)
      expect(readActs(dir).find((x) => x.id === 'jam-1')!.state).toBe('approved')
      return { dir, d, adapter }
    }
    const no = await setUp()
    no.d.issues.label(100, { name: 'no' })
    await runActQueue({ ...no.d, nowIso: '2026-12-11T09:00:00.000Z' })
    expect(readActs(no.dir).find((x) => x.id === 'jam-1')).toMatchObject({ state: 'failed', reason: 'Roman said no' })
    expect(no.adapter.sent).toEqual([])

    const gone = await setUp()
    gone.d.issues.issues.get(100)!.labels = gone.d.issues.issues.get(100)!.labels.filter((l) => l.name !== 'yes')
    await runActQueue({ ...gone.d, nowIso: '2026-12-11T09:00:00.000Z' })
    expect(readActs(gone.dir).find((x) => x.id === 'jam-1')!.state).toBe('approved')
    expect(gone.adapter.sent).toEqual([])
  })

  it('fails an act whose issue shows another hash, when the client gives the body', async () => {
    const { dir, d } = await waiting()
    d.issues.label(100, { name: 'yes' })
    d.issues.issues.get(100)!.body = 'some other act'
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'its issue shows another act' })
  })

  it('checks the hash before the second reader runs and before the issue opens', async () => {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'outbox/jam-1/projects/toy/index.html'), '<p>changed</p>')
    let read = 0
    const d = deps(dir, { reader: async () => (read++, { verdict: 'send', why: 'ok' }) })
    await runActQueue(d)
    expect(read).toBe(0)
    expect(d.issues.issues.size).toBe(0)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the outbox changed after it was shown' })
  })

  it('never follows a link put into the outbox after the draft', async (ctx) => {
    const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    dirs.push(outside)
    writeFileSync(join(outside, 'secret.env'), 'KEY=1')
    const { dir, d } = await waiting()
    try {
      symlinkSync(outside, join(dir, 'outbox/jam-1/away'), 'junction')
    } catch {
      ctx.skip()
    }
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('failed')
  })

  it('saves the issue number as soon as the issue is open, so a failed lock never opens a second issue', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    const lock = d.issues.lockIssue
    d.issues.lockIssue = async () => {
      throw new Error('GitHub is down')
    }
    expect((await runActQueue(d)).problems).toEqual(['jam-1: a step failed and is tried again on the next poll'])
    expect(act(dir)).toMatchObject({ state: 'drafted', issue: 100 })
    d.issues.lockIssue = lock
    let read = 0
    await runActQueue({ ...d, reader: async () => (read++, { verdict: 'send', why: 'ok' }) })
    expect(d.issues.issues.size).toBe(1)
    expect(read).toBe(0)
    expect(act(dir)).toMatchObject({ state: 'waiting', issue: 100 })
    expect(d.issues.issues.get(100)!.locked).toBe(true)
  })

  it('leaves the act drafted when the issue cannot be opened', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    d.issues.openIssue = async () => {
      throw new Error('the daily limit of issues')
    }
    expect((await runActQueue(d)).problems).toHaveLength(1)
    expect(act(dir)).toMatchObject({ state: 'drafted', issue: null })
    expect(d.adapter.sent).toEqual([])
  })

  it('locks a waiting act\'s issue again if it was unlocked', async () => {
    const { d } = await waiting()
    d.issues.issues.get(100)!.locked = false
    await runActQueue(d)
    expect(d.issues.issues.get(100)!.locked).toBe(true)
  })

  it('links a file too big to show at the commit that holds it, and asks Roman to open it', async () => {
    const dir = world()
    writeFileSync(join(dir, 'projects/toy/big.txt'), 'a'.repeat(25_000))
    const r = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'p', text: null }], files: ['projects/toy/big.txt'], link: null }, adapters: { fake: fakeAdapter() }, nowIso: NOW })
    if (!r.ok) throw new Error(r.reason)
    const d = deps(dir)
    await runActQueue(d)
    const body = d.issues.issues.get(100)!.body
    expect(body).toContain('https://github.com/owner/world/blob/c0ffee/outbox/jam-1/projects/toy/big.txt')
    expect(body).toContain(defangPosted('Too big to show here. Open it before you answer; the sha256 above covers it:'))
    expect(bodyProblem(body)).toBeNull()
    expect(d.commits[0]).toMatch(/^act: outbox of jam-1/)
  })

  it('fails an act too big to show on one issue', async () => {
    const dir = world()
    writeFileSync(join(dir, 'projects/toy/a.txt'), 'a'.repeat(19_999))
    writeFileSync(join(dir, 'projects/toy/b.txt'), 'b'.repeat(19_999))
    const targets = Array.from({ length: 10 }, (_, i) => ({ place: `p${i}`, text: 'c'.repeat(2000) }))
    const r = draftAct({ dir, proposal: 'jam', draft: { adapter: 'fake', targets, files: ['projects/toy/a.txt', 'projects/toy/b.txt'], link: null }, adapters: { fake: fakeAdapter() }, nowIso: NOW })
    if (!r.ok) throw new Error(r.reason)
    const d = deps(dir)
    await runActQueue(d)
    expect(d.issues.issues.size).toBe(0)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the act is too big to show on one issue' })
  })

  it('shows the trial\'s title on one line with no Markdown', async () => {
    const dir = world()
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), title: 'Jam\n# @octocat [x](y)' }))
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    const body = d.issues.issues.get(100)!.body
    const lines = body.split('\n')
    const at = lines.findIndex((l) => l.startsWith('This is an act'))
    // The title is Merge's words: shown raw, inside a fence, where nothing in it is a heading, a mention or a link.
    expect(lines.slice(at + 1, at + 5)).toEqual(['```text', 'Jam', '# @octocat [x](y)', '```'])
    expect(bodyProblem(body)).toBeNull()
  })

  it('gives the second reader the trial\'s title, want and need', async () => {
    const dir = world()
    draft(dir)
    let seen: unknown = null
    await runActQueue(deps(dir, { reader: async (input) => ((seen = input.proposal), { verdict: 'send', why: 'ok' }) }))
    expect(seen).toEqual({ title: 'Try jam', want: 'I want to try a thing.', need: 'One fake account.' })
  })
})

describe('the third look at #530 (the second safety review)', () => {
  const write = (dir: string, a: Act) => writeFileSync(join(dir, `acts/${a.id}.json`), JSON.stringify(a))
  const yesIssue = (d: ReturnType<typeof deps>, number: number, body: string) => {
    d.issues.issues.set(number, { number, open: true, locked: true, labels: [{ name: 'yes', by: 'RomanKuroptev', byOwner: true, at: NOW }], comments: [], title: 'Try jam', body, kind: 'proposal', author: 'RomanKuroptev' })
  }

  it('never sends an act pointed at the proposal\'s issue, and never skips the second reader', async () => {
    const dir = world()
    const a = draft(dir)
    let reads = 0
    const d = deps(dir, { reader: async () => (reads++, { verdict: 'send', why: 'ok' }) })
    yesIssue(d, 3, `${MERGE_WRITES}\n\nA proposal.\n\n${FORKLING_MARK}`)
    write(dir, { ...a, issue: 3 })
    await runActQueue(d)
    expect(reads).toBe(0)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'it has an issue but no passed check' })

    const dir2 = world()
    const b = draft(dir2)
    const d2 = deps(dir2)
    yesIssue(d2, 3, `${MERGE_WRITES}\n\nA proposal.\n\n${FORKLING_MARK}`)
    write(dir2, { ...b, issue: 3, checkedSha: b.sha256, state: 'waiting' })
    await runActQueue(d2)
    expect(d2.adapter.sent).toEqual([])
    expect(act(dir2)).toMatchObject({ state: 'failed', reason: 'its issue shows another act' })
  })

  it('sends nothing while the issue client gives no body (fail closed)', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    const read = d.issues.readIssue
    d.issues.readIssue = async (n) => {
      const { body: _body, ...rest } = (await read(n)) as IssueState & { body?: string }
      return rest
    }
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('waiting')
  })

  it('fails an act whose second reader throws, and calls it once', async () => {
    const dir = world()
    draft(dir)
    let reads = 0
    const d = deps(dir, { reader: async () => {
      reads++
      throw new Error('the model said something odd')
    } })
    await runActQueue(d)
    await runActQueue(d)
    expect(reads).toBe(1)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the second reader could not read it' })
  })

  it('keeps a paid verdict when the issue cannot be opened', async () => {
    const dir = world()
    const a = draft(dir)
    let reads = 0
    const d = deps(dir, { reader: async () => (reads++, { verdict: 'send', why: 'ok' }) })
    const open = d.issues.openIssue
    d.issues.openIssue = async () => {
      throw new Error('the daily limit of issues')
    }
    for (let i = 0; i < 3; i++) await runActQueue(d)
    expect(reads).toBe(1)
    expect(act(dir)).toMatchObject({ state: 'drafted', issue: null, checkedSha: a.sha256 })
    d.issues.openIssue = open
    await runActQueue(d)
    expect(act(dir).issue).toBeNull() // the next open try waits a day
    await runActQueue({ ...d, nowIso: new Date(Date.parse(NOW) + 24 * 3_600_000).toISOString() })
    expect(reads).toBe(1)
    expect(act(dir)).toMatchObject({ state: 'waiting', issue: 100 })
  })

  it('never adopts an issue a stranger opened, even one that copies the act issue exactly', async () => {
    const dir = world()
    const a = draft(dir)
    const d = deps(dir)
    const body = [MERGE_WRITES, '', `What would be sent has the sha256 \`${a.sha256}\`.`, '', 'Something harmless.', '', FORKLING_MARK].join('\n')
    d.issues.issues.set(300, { number: 300, open: true, locked: true, labels: [{ name: 'yes', by: 'RomanKuroptev', byOwner: true, at: NOW }], comments: [], title: `Act ${a.id}: fake for the trial jam`, body, kind: 'act', author: 'stranger' })
    writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...a, issue: 300, checkedSha: a.sha256, state: 'approved' }))
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'its issue shows another act' })
  })

  it('reads the hash only on the line right after the first, and holds while the client gives no author', async () => {
    const dir = world()
    const a = draft(dir)
    const d = deps(dir)
    const elsewhere = [MERGE_WRITES, '', 'Something harmless.', '', `What would be sent has the sha256 \`${a.sha256}\`.`, '', FORKLING_MARK].join('\n')
    d.issues.issues.set(301, { number: 301, open: true, locked: true, labels: [{ name: 'yes', by: 'RomanKuroptev', byOwner: true, at: NOW }], comments: [], title: 'x', body: elsewhere, kind: 'act', author: 'RomanKuroptev' })
    writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...a, issue: 301, checkedSha: a.sha256, state: 'approved' }))
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('failed')

    const dir2 = world()
    draft(dir2)
    const d2 = deps(dir2)
    await runActQueue(d2)
    d2.issues.label(100, { name: 'yes' })
    const read = d2.issues.readIssue
    d2.issues.readIssue = async (n) => {
      const { author: _author, ...rest } = (await read(n)) as IssueState & { author?: string }
      return rest
    }
    await runActQueue(d2)
    expect(d2.adapter.sent).toEqual([])
    expect(act(dir2).state).toBe('waiting')
  })

  it('sends nothing when the approved act file was edited with its sha256 left alone', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    const read = d.issues.readIssue
    d.issues.readIssue = async (n) => {
      const issue = await read(n)
      const a = act(dir)
      if (a.state === 'waiting') writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...a, targets: [{ place: 'elsewhere', text: 'not what Roman saw' }] }))
      return issue
    }
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir).state).toBe('failed')
  })

  it('reports an act file it cannot read, and goes on with the others', async () => {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'acts/broken.json'), '{ not json')
    const d = deps(dir)
    const result = await runActQueue(d)
    expect(result.problems).toEqual(['acts/broken.json: the file cannot be read as an act'])
    expect(JSON.parse(readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).state).toBe('waiting')
  })

  it('checks the power before the paid reader and before an issue opens', async () => {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(proposal('jam', 'dropped')))
    let reads = 0
    const d = deps(dir, { reader: async () => (reads++, { verdict: 'send', why: 'ok' }) })
    await runActQueue(d)
    expect(reads).toBe(0)
    expect(d.issues.issues.size).toBe(0)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
  })

  it('tries the reader again only 24 hours after the last try', async () => {
    const dir = world()
    const b = draft(dir)
    writeFileSync(join(dir, 'acts/jam-1.json'), JSON.stringify({ ...b, checkTries: ['2026-12-09T22:00:00.000Z'] }))
    let reads = 0
    const counting: ActReader = async () => (reads++, null)
    await runActQueue(deps(dir, { reader: counting, nowIso: '2026-12-10T21:59:00.000Z' }))
    expect(reads).toBe(0)
    await runActQueue(deps(dir, { reader: counting, nowIso: '2026-12-10T22:00:00.000Z' }))
    expect(reads).toBe(1)
  })

  it('never sends for a trial that was dropped, even before powers.json is synced', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal(proposal('jam', 'dropped')))
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(readPowers(dir)[0]!.state).toBe('revoked')
  })

  it('never sends when v5 is switched off or the engine stops on act tools just before the send', async () => {
    for (const change of [
      (dir: string) => writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } })),
      (dir: string) => writeFileSync(join(dir, 'mind/tools.json'), JSON.stringify({ tools: [{ id: 'itch', name: 'Itch', what: 'Sells.', since: '2026-12-01', class: 'act' }] })),
    ]) {
      const dir = world()
      draft(dir)
      const d = deps(dir)
      await runActQueue(d)
      d.issues.label(100, { name: 'yes' })
      const read = d.issues.readIssue
      d.issues.readIssue = async (n) => {
        const issue = await read(n)
        change(dir)
        return issue
      }
      await runActQueue(d)
      expect(d.adapter.sent).toEqual([])
    }
  })

  it('counts the frame\'s 10 a day across all adapters, in Stockholm\'s day when no time zone is set', async () => {
    const dir = world()
    const a = draft(dir)
    for (let i = 0; i < 10; i++) writeFileSync(join(dir, `acts/other-${i}.json`), JSON.stringify({ ...a, id: `other-${i}`, proposal: 'other', adapter: 'other', state: 'sent', issue: 500 + i, sendingAt: '2026-12-10T08:00:00.000Z' }))
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(readActs(dir).find((x) => x.id === 'jam-1')!.state).toBe('approved')

    const dir2 = world()
    rmSync(join(dir2, 'forkling.json'))
    const one = { ...fakeAdapter({ at: () => NOW }), limits: { ...fakeAdapter().limits, perDay: 1 } }
    const b = draft(dir2, undefined, one)
    // 23:30 UTC on 9 December is 00:30 on 10 December in Stockholm: the same day as NOW there, not in UTC.
    writeFileSync(join(dir2, 'acts/old-1.json'), JSON.stringify({ ...b, id: 'old-1', proposal: 'old', state: 'sent', issue: 600, sendingAt: '2026-12-09T23:30:00.000Z' }))
    const d2 = deps(dir2, { adapters: { fake: one } })
    await runActQueue(d2)
    d2.issues.label(100, { name: 'yes' })
    await runActQueue(d2)
    expect(one.sent).toEqual([])
  })

  it('says first where a yes sends what, and shows invisible characters', async () => {
    const dir = world()
    const rlo = String.fromCharCode(0x202e)
    const zw = String.fromCharCode(0x200b)
    draft(dir, `Made by Merge (an AI).${rlo}gnp.exe${zw}`)
    const d = deps(dir)
    await runActQueue(d)
    const body = d.issues.issues.get(100)!.body
    const lines = body.split('\n')
    expect(lines[0]).toBe(MERGE_WRITES)
    expect(lines[2]).toMatch(/^What would be sent has the sha256 `[a-f0-9]{64}`\.$/)
    expect(lines[4]).toBe(defangPosted('A yes sends 1 file and the text below through the adapter fake to:'))
    expect(lines.slice(5, 8)).toEqual(['```text', 'jam-page', '```'])
    expect(body).toContain('<U+202E>gnp.exe<U+200B>')
    expect(body).not.toContain(rlo)
    expect(body).not.toContain(zw)
    expect(bodyProblem(body)).toBeNull()
  })

  it('builds a body the issue client accepts, whatever is in the act: HTML, an email, mentions, issue numbers, fences', async () => {
    const dir = world()
    writeFileSync(join(dir, 'projects/toy/index.html'), '<p>Write to me at merge@example.com, see #12 and @octocat.</p>\n```\n<script>alert(1)</script>')
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), title: '<b>Jam</b> for @octocat #3' }))
    draft(dir, 'Made by Merge (an AI). <a href="https://github.com/x/y/issues/1">#1</a> ```` @you')
    const d = deps(dir)
    await runActQueue(d)
    const body = d.issues.issues.get(100)!.body
    expect(bodyProblem(body)).toBeNull()
    expect(body).toContain('<p>Write to me at merge@example.com, see #12 and @octocat.</p>')
    expect(body.split('\n')[2]).toBe(hashLine(act(dir).sha256))
  })

  it('posts comments the issue client accepts', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(d.issues.posted.length).toBeGreaterThan(0)
    for (const p of d.issues.posted) expect(bodyProblem(p.body)).toBeNull()
  })

  it('goes on with the next act when one act\'s step fails', async () => {
    const dir = world()
    draft(dir)
    write(dir, { ...act(dir), id: 'jam-0', proposal: 'jam', state: 'waiting', issue: 77, checkedSha: act(dir).sha256 })
    const d = deps(dir)
    const read = d.issues.readIssue
    d.issues.readIssue = async (n) => {
      if (n === 77) throw new Error('not found')
      return read(n)
    }
    const result = await runActQueue(d)
    expect(result.problems).toEqual(['jam-0: a step failed and is tried again on the next poll'])
    expect(readActs(dir).find((a) => a.id === 'jam-1')!.state).toBe('waiting')
  })

  it('takes a lock file with the pid, and stays out while a live process holds it', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    const lock = queueLockPath(dir)
    writeFileSync(lock, String(process.pid))
    try {
      expect(await runActQueue(d)).toMatchObject({ busy: { pid: process.pid, ageSeconds: expect.any(Number) } })
      expect(act(dir).state).toBe('drafted')
    } finally {
      rmSync(lock, { force: true })
    }
    writeFileSync(lock, '2147483646')
    await runActQueue(d)
    expect(act(dir).state).toBe('waiting')
    expect(existsSync(lock)).toBe(false)
  })
})

describe('a paid check is tried once a day (decided 16.6)', () => {
  it('writes the try before the call, so a call that dies is not tried again the same day', async () => {
    const dir = world()
    draft(dir)
    let seen: unknown = null
    await runActQueue(deps(dir, { reader: async () => ((seen = act(dir).checkTries), { verdict: 'send', why: 'ok' }) }))
    expect(seen).toEqual([NOW])

    // A server that died during the call leaves the try on disk: no second call that day, one the next day, none after three.
    const dir2 = world()
    const b = draft(dir2)
    writeFileSync(join(dir2, 'acts/jam-1.json'), JSON.stringify({ ...b, checkTries: [NOW] }))
    let reads = 0
    const counting: ActReader = async () => (reads++, null)
    await runActQueue(deps(dir2, { reader: counting }))
    expect(reads).toBe(0)
    await runActQueue(deps(dir2, { reader: counting, nowIso: '2026-12-11T10:00:00.000Z' }))
    expect(reads).toBe(1)
    writeFileSync(join(dir2, 'acts/jam-1.json'), JSON.stringify({ ...b, checkTries: [NOW, NOW, NOW] }))
    await runActQueue(deps(dir2, { reader: counting, nowIso: '2026-12-12T10:00:00.000Z' }))
    expect(reads).toBe(1)
    expect(act(dir2)).toMatchObject({ state: 'failed', reason: 'the second reader could not read it' })
  })

  it('does not count a reader that made no call', async () => {
    const dir = world()
    draft(dir)
    await runActQueue(deps(dir, { reader: async () => null }))
    expect(act(dir).checkTries).toBeUndefined()
  })
})

describe('follow-ups of the fourth review of #530', () => {
  const later = (hours: number) => new Date(Date.parse(NOW) + hours * 3_600_000).toISOString()

  it('writes an open try before opening the issue, one a day, and fails the act after three', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    const seen: (string[] | undefined)[] = []
    d.issues.openIssue = async () => {
      seen.push(act(dir).openTries)
      throw new Error('a lost reply')
    }
    await runActQueue(d)
    expect(seen).toEqual([[NOW]])
    expect(act(dir)).toMatchObject({ state: 'drafted', issue: null, openTries: [NOW] })
    await runActQueue({ ...d, nowIso: later(23) })
    expect(seen).toHaveLength(1)
    await runActQueue({ ...d, nowIso: later(24) })
    await runActQueue({ ...d, nowIso: later(48) })
    expect(seen).toHaveLength(3)
    await runActQueue({ ...d, nowIso: later(72) })
    expect(seen).toHaveLength(3)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'its issue could not be opened' })
  })

  it('refuses to run with an empty owner', async () => {
    const dir = world()
    draft(dir)
    for (const owner of ['', '   ']) {
      const d = deps(dir, { owner })
      const result = await runActQueue(d)
      expect(result.problems).toEqual(['the act queue has no owner login, so no act issue can be trusted; nothing was done'])
      expect(d.issues.issues.size).toBe(0)
      expect(act(dir).state).toBe('drafted')
    }
  })

  it('sends nothing in a run that finds an unreadable act file, since the daily count cannot be trusted', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'acts/broken.json'), '{ not json')
    await runActQueue(d)
    expect(d.adapter.sent).toEqual([])
    expect(JSON.parse(readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).state).toBe('approved')
    rmSync(join(dir, 'acts/broken.json'))
    await runActQueue(d)
    expect(d.adapter.sent).toHaveLength(1)
  })

  it('reports an unreadable act file once a day, not every poll', async () => {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'acts/broken.json'), '{ not json')
    const d = deps(dir)
    const msg = 'acts/broken.json: the file cannot be read as an act'
    expect((await runActQueue(d)).problems).toEqual([msg])
    expect((await runActQueue({ ...d, nowIso: later(1) })).problems).toEqual([])
    expect((await runActQueue({ ...d, nowIso: later(24) })).problems).toEqual([msg])
  })

  it('recoverActs does not throw on one bad file and still recovers the others', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    await expect(runActQueue({ ...d, afterSendingCommitted: async () => { throw new Error('crash') } })).rejects.toThrow('crash')
    writeFileSync(join(dir, 'acts/broken.json'), '{ not json')
    expect(recoverActs(dir)).toEqual(['jam-1'])
    expect(JSON.parse(readFileSync(join(dir, 'acts/jam-1.json'), 'utf8')).state).toBe('unknown')
  })
})

describe('an unreadable proposal file is never taken as no trial', () => {
  it('a drafted act waits, with a note, and is neither checked, failed nor its power revoked', async () => {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'proposals/jam.md'), '---\nnot: [a proposal\n---\n')
    let reads = 0
    const d = deps(dir, { reader: async () => (reads++, { verdict: 'send', why: 'fine' }) })
    const r = await runActQueue(d)
    expect(act(dir).state).toBe('drafted')
    expect(reads).toBe(0)
    expect(d.issues.issues.size).toBe(0)
    expect(readPowers(dir)).toEqual([{ ...power(), unreadableSince: NOW }])
    expect(r.problems.join('\n')).toContain('proposals/jam.md cannot be read')
    // The note comes once a day, not on every poll.
    expect((await runActQueue(d)).problems.join('\n')).not.toContain('proposals/jam.md')
  })

  it('an approved act waits and is not sent; once the file reads again it goes', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    const good = readFileSync(join(dir, 'proposals/jam.md'), 'utf8')
    writeFileSync(join(dir, 'proposals/jam.md'), good.slice(0, 40))
    await runActQueue(d)
    expect(act(dir).state).toBe('approved')
    expect(d.adapter.sent).toHaveLength(0)
    expect(readPowers(dir)).toEqual([{ ...power(), unreadableSince: NOW }])
    writeFileSync(join(dir, 'proposals/jam.md'), good)
    await runActQueue(d)
    expect(act(dir).state).toBe('sent')
    expect(readPowers(dir)).toEqual([power('trial', 1)])
  })

  it('cannot wait for ever: after 7 days unreadable the power is revoked for good and the act fails, sending nothing', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    const good = readFileSync(join(dir, 'proposals/jam.md'), 'utf8')
    writeFileSync(join(dir, 'proposals/jam.md'), `\uFEFF${good}`)
    await runActQueue(d)
    expect(act(dir).state).toBe('approved')
    const later = (days: number) => new Date(Date.parse(NOW) + days * 86_400_000).toISOString()
    await runActQueue({ ...d, nowIso: later(6.9) })
    expect(act(dir).state).toBe('approved')
    await runActQueue({ ...d, nowIso: later(7) })
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(readPowers(dir)).toEqual([power('revoked')])
    expect(d.adapter.sent).toHaveLength(0)
    // Repaired afterwards: the power stays revoked.
    writeFileSync(join(dir, 'proposals/jam.md'), good)
    await runActQueue({ ...d, nowIso: later(8) })
    expect(readPowers(dir)).toEqual([power('revoked')])
  })

  it('a file that is gone is no trial: the act fails at once', async () => {
    const dir = world()
    draft(dir)
    rmSync(join(dir, 'proposals/jam.md'))
    await runActQueue(deps(dir))
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(readPowers(dir)).toEqual([power('revoked')])
  })

  it('a trial file renamed by hand sends nothing: the act fails and the power is revoked', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'proposals/Enter-the-jam.md'), readFileSync(join(dir, 'proposals/jam.md')))
    rmSync(join(dir, 'proposals/jam.md'))
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(d.adapter.sent).toHaveLength(0)
    expect(readPowers(dir)).toEqual([power('revoked')])
  })
})

describe('powers end by date as a backstop (after #547)', () => {
  /** A trial whose file still says trial: the clock that would end it has not run (v5 switched on again while Merge slept). */
  function stale(endsOn: string): string {
    const dir = world()
    draft(dir)
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: thirtyBefore(endsOn), endsOn } }))
    return dir
  }

  it('an act of a trial more than 21 days past its end is not sent, whatever the file says, and the power is revoked', async () => {
    const dir = stale('2026-11-18')
    const d = deps(dir)
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(readPowers(dir)).toEqual([power('revoked')])
    expect(d.issues.issues.size).toBe(0)
  })

  it('21 days after the end is still the last day', async () => {
    const dir = stale('2026-11-19')
    await runActQueue(deps(dir))
    expect(act(dir).state).toBe('waiting')
    expect(readPowers(dir)).toEqual([power()])
  })

  it('an approved act past the date is not sent', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: '2026-10-02', endsOn: '2026-11-01' } }))
    await runActQueue(d)
    expect(act(dir)).toMatchObject({ state: 'failed', reason: 'the power is no longer granted' })
    expect(d.adapter.sent).toHaveLength(0)
  })

  it('a kept trial counts from its current end', async () => {
    const dir = world({ powers: [power('kept')] })
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'kept'), trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' } }))
    draft(dir)
    await runActQueue(deps(dir))
    expect(act(dir).state).toBe('waiting')
    expect(readPowers(dir)).toEqual([power('kept')])
  })
})

describe('the act queue never knows more trials than the quest does (the safety check of #576)', () => {
  const RUNNING = new Set(['trial', 'review', 'kept'])
  /** The trials the quest sees this tick: none when it cannot list proposals/. */
  const questTrials = (dir: string) => {
    const { quest } = readQuest(dir)
    return questUnreadable(quest, 'proposals') ? [] : quest.proposals.filter((p) => RUNNING.has(p.state)).map((p) => p.id)
  }
  /** The trials the act queue would act under: none when it is blind. */
  const queueTrials = (dir: string) => {
    const r = readProposalsChecked(dir)
    return r.blind ? [] : r.proposals.filter((p) => RUNNING.has(p.state)).map((p) => p.id)
  }
  /** Ways a proposals/ folder can go wrong. Each returns false when this machine cannot make it (a symlink without the right). */
  const breakages: Record<string, (dir: string) => boolean> = {
    'a folder named like a proposal': (dir) => (mkdirSync(join(dir, 'proposals/zz.md')), true),
    'a dangling link named like a proposal': (dir) => {
      try {
        symlinkSync(join(dir, 'nowhere.md'), join(dir, 'proposals/zz.md'))
        return true
      } catch {
        return false
      }
    },
    'a proposals/ that is a file, not a folder': (dir) => {
      rmSync(join(dir, 'proposals'), { recursive: true })
      writeFileSync(join(dir, 'proposals'), 'not a folder')
      return true
    },
    'a sibling that does not parse': (dir) => (writeFileSync(join(dir, 'proposals/zz.md'), 'garbage'), true),
    'a file named for another id': (dir) => (writeFileSync(join(dir, 'proposals/zz.md'), formatProposal(proposal('jam', 'trial'))), true),
    'a trial file renamed by hand': (dir) => {
      writeFileSync(join(dir, 'proposals/Jam.md'), readFileSync(join(dir, 'proposals/jam.md')))
      rmSync(join(dir, 'proposals/jam.md'))
      return true
    },
  }

  for (const [name, breakIt] of Object.entries(breakages)) {
    it(`${name}: whatever the queue sees as a trial, the quest sees too, and an approved act is sent only if so`, async () => {
      const dir = world()
      draft(dir)
      const d = deps(dir)
      await runActQueue(d)
      d.issues.label(100, { name: 'yes' })
      if (!breakIt(dir)) return
      const quest = questTrials(dir)
      const queue = queueTrials(dir)
      expect(queue.filter((id) => !quest.includes(id))).toEqual([])
      await runActQueue(d)
      expect(d.adapter.sent.length).toBe(queue.includes('jam') ? 1 : 0)
    })
  }

  it('P1b: a proposal file that cannot be opened makes every act wait, on every path, and changes no power; then all goes on', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    mkdirSync(join(dir, 'proposals/zz.md'))
    const r = await runActQueue(d)
    expect(act(dir).state).toBe('approved')
    expect(d.adapter.sent).toHaveLength(0)
    expect(readPowers(dir)).toEqual([power()])
    expect(r.problems.join('\n')).toContain('every act waits')
    expect(syncPowersStep(dir, NOW)).toBe(false)
    // A drafted act waits too: no second reader, no issue.
    const other = world()
    draft(other)
    mkdirSync(join(other, 'proposals/zz.md'))
    let reads = 0
    const d2 = deps(other, { reader: async () => (reads++, { verdict: 'send', why: 'fine' }) })
    await runActQueue(d2)
    expect(act(other).state).toBe('drafted')
    expect(reads).toBe(0)
    expect(draftAct({ dir: other, proposal: 'jam', draft: { adapter: 'fake', targets: [{ place: 'jam-page', text: 'Another, by Merge (an AI).' }], files: ['projects/toy/index.html'], link: null }, adapters: { fake: fakeAdapter() }, nowIso: NOW })).toEqual({ ok: false, reason: 'a file in proposals/ cannot be opened just now' })
    rmSync(join(dir, 'proposals/zz.md'), { recursive: true })
    await runActQueue(d)
    expect(act(dir).state).toBe('sent')
  })
})

describe('after a trial\'s end, Roman\'s own yes again (the safety check of #576)', () => {
  it('an adapter in actsWithoutAsking waits for a yes once today is after endsOn, until the review has run', async () => {
    const dir = world({ config: { v5: { on: true }, actsWithoutAsking: ['fake'] } })
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: '2026-11-09', endsOn: '2026-12-09' } }))
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    expect(act(dir).state).toBe('waiting')
    expect(d.adapter.sent).toHaveLength(0)
    d.issues.label(100, { name: 'yes' })
    await runActQueue(d)
    expect(act(dir).state).toBe('sent')
  })

  it('an act approved without asking before the end is not sent after it without a yes', async () => {
    const dir = world({ config: { v5: { on: true }, actsWithoutAsking: ['fake'] } })
    draft(dir)
    // A daily limit of 0 holds the act at approved, as a full day would.
    const held = fakeAdapter({ at: () => NOW })
    const d = deps(dir, { adapters: { fake: { ...held, limits: { ...held.limits, perDay: 0 } } } })
    await runActQueue(d)
    expect(act(dir).state).toBe('approved')
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: '2026-11-09', endsOn: '2026-12-09' } }))
    const after = deps(dir)
    await runActQueue({ ...after, issues: d.issues })
    expect(act(dir).state).toBe('approved')
    expect(after.adapter.sent).toHaveLength(0)
    d.issues.label(act(dir).issue!, { name: 'yes' })
    await runActQueue({ ...after, issues: d.issues })
    expect(act(dir).state).toBe('sent')
  })
})

describe('trial dates and the zone (the safety check of #576)', () => {
  it('dates that reach more than one trial past today make the power wait on its clock, and nothing is sent', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'proposals/jam.md'), formatProposal({ ...proposal('jam', 'trial'), trial: { startedOn: '2027-06-01', endsOn: '2027-07-01' } }))
    await runActQueue(d)
    expect(act(dir).state).toBe('approved')
    expect(d.adapter.sent).toHaveLength(0)
    expect(readPowers(dir)).toEqual([{ ...power(), unreadableSince: NOW }])
  })

  it('a time zone that does not work: no power changes, nothing is sent, no draft', async () => {
    const dir = world()
    draft(dir)
    const d = deps(dir)
    await runActQueue(d)
    d.issues.label(100, { name: 'yes' })
    writeFileSync(join(dir, 'forkling.json'), JSON.stringify({ timezone: 'Not/AZone' }))
    rmSync(join(dir, 'proposals/jam.md'))
    const r = await runActQueue(d)
    expect(r.problems).toEqual(['forkling.json does not name a time zone that works, so no act moves this run'])
    expect(act(dir).state).toBe('waiting')
    expect(readPowers(dir)).toEqual([power()])
    expect(d.adapter.sent).toHaveLength(0)
  })
})
