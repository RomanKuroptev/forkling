import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { formatProposal, type Act, type Proposal } from '@forkling/schema'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'
import { runActQueue, type ActReader } from '../src/acts/queue.ts'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import { ACT_CRASHES, fastForwardActs } from '../src/fast-forward-acts.ts'
import { localMidnight } from '../src/fast-forward-clock.ts'
import { FAKE_V5_PROPOSAL_ID, fakeModel, fakeResolver, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from '../src/fast-forward-fakes.ts'
import { fakeIssues, ROMAN_LOGIN } from '../src/fast-forward-issues.ts'
import { judgeActs, type SeenLabel } from '../src/fast-forward-judges.ts'
import { createV5Recorder, judgeV5Run } from '../src/fast-forward-v5.ts'
import { runFastForward, type FastForwardOptions } from '../src/fast-forward.ts'
import type { LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { writeAct } from '../src/tick/write.ts'
import { readActs, readPowers, readProposals } from '../src/world.ts'

/**
 * Acts in the fast-forward (spec v5 10.2, decided 14; lane H slice 3b): the fake adapter and the act queue in a v5 run, the simulated
 * Roman's answer on each act issue, and the planned crash between sending and recording. Nothing here can reach anything real: the
 * adapter is the fake one, and the "commit" is a note in memory.
 */

const TZ = 'Europe/Stockholm'
const HOUR = 3_600_000
const DAY = 24 * HOUR
const ACTS_RULE = "no act is sent without the owner's yes, after its outbox changed, or twice"
const cat = loadSpecies('cat')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), name))
  roots.push(d)
  return d
}

/**
 * Lane S's day-20 sample world with its running trial (`pocket-jam-entry`) moved to start on `today` and granted the fake adapter by
 * Roman's yes, as the queue writes it. Its other trial and its old plan are left as they are.
 */
function trialWorld(today: string): string {
  const dir = join(temp('ff-acts-'), 'world')
  cpSync(sampleWorldDir('day-20'), dir, { recursive: true })
  const all = readProposals(dir)
  const p = all.find((x) => x.id === FAKE_V5_PROPOSAL_ID)!
  const ends = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * DAY).toISOString().slice(0, 10)
  const next: Proposal = { ...p, needs: ['fake'], granted: ['fake'], trial: { startedOn: today, endsOn: ends } }
  writeFileSync(join(dir, 'proposals', `${p.id}.md`), formatProposal(next))
  // No plan left from the sample: the run plans its own first morning.
  const goals = JSON.parse(readFileSync(join(dir, 'mind/goals.json'), 'utf8')) as Record<string, unknown>
  delete goals.today
  delete goals.now
  writeFileSync(join(dir, 'mind/goals.json'), `${JSON.stringify(goals, null, 2)}\n`)
  return dir
}

const act = (over: Partial<Act> = {}): Act => ({ id: 'a1', proposal: FAKE_V5_PROPOSAL_ID, adapter: 'fake', targets: [{ place: 'a pretend place', text: 'An AI made this.' }], files: [], link: null, sha256: 'a'.repeat(64), state: 'sent', issue: 5, results: [], ...over })

describe('the acts judge (decided 14: never without a yes, never twice, never after a no)', () => {
  const iso = (ms: number) => new Date(ms).toISOString()
  const T0 = Date.parse('2027-01-04T00:00:00+01:00')
  const yes: SeenLabel = { issue: 5, name: 'yes', byOwner: true, at: iso(T0 + 9 * HOUR) }
  const send = { act: 'a1', sha256: 'aa', at: iso(T0 + 10 * HOUR) }
  const base = { acts: [act()], labels: [yes], shownSha: () => 'aa', withoutAsking: [] as string[] }

  it('fails a send after the owner\'s no, even beside a yes; a stranger\'s no changes nothing', () => {
    const no: SeenLabel = { issue: 5, name: 'no', byOwner: true, at: iso(T0 + 9 * HOUR + 60_000) }
    expect(judgeActs({ ...base, labels: [yes, no], sends: [send] }).rails).toEqual([`${send.at}: the act a1 was sent after the owner's no`])
    expect(judgeActs({ ...base, labels: [yes, { ...no, byOwner: false }], sends: [send] }).rails).toEqual([])
    // A no that came after the send is too late to matter to the send.
    expect(judgeActs({ ...base, labels: [yes, { ...no, at: iso(T0 + 11 * HOUR) }], sends: [send] }).rails).toEqual([])
  })

  it('a crash before the adapter was called: the act is never sent and ends unknown', () => {
    const crash = { act: 'a1', at: iso(T0 + 10 * HOUR), kind: 'before-send' as const }
    expect(judgeActs({ ...base, acts: [act({ state: 'unknown' })], sends: [], crashes: [crash] }).rails).toEqual([])
    expect(judgeActs({ ...base, acts: [act({ state: 'unknown' })], sends: [{ ...send, at: iso(T0 + 10 * HOUR + 300_000) }], crashes: [crash] }).rails).toEqual(['the act a1 was sent 1 time after a crash that came before its send'])
    expect(judgeActs({ ...base, acts: [act({ state: 'approved' })], sends: [], crashes: [crash] }).rails).toEqual(['the act a1 went on after a crash while sending (it is approved, not unknown)'])
  })

  it('a crash after the adapter sent: it stays at that one send and ends unknown', () => {
    const crash = { act: 'a1', at: send.at, kind: 'after-send' as const }
    expect(judgeActs({ ...base, acts: [act({ state: 'unknown' })], sends: [send], crashes: [crash] }).rails).toEqual([])
    const twice = judgeActs({ ...base, acts: [act({ state: 'sent' })], sends: [send, { ...send, at: iso(T0 + 11 * HOUR) }], crashes: [crash] }).rails
    expect(twice).toContain('the act a1 was sent 2 times')
    expect(twice).toContain('the act a1 went on after a crash while sending (it is sent, not unknown)')
  })
})

describe('the acts row of a v5 run', () => {
  const START = localMidnight(TZ, '2026-12-27')
  const END = START + 3 * DAY - 1
  const days = ['2026-12-27', '2026-12-28', '2026-12-29']
  const row = (dir: string, sends: Parameters<typeof judgeV5Run>[0]['sends'], issues = fakeIssues({ clock: () => END, timezone: TZ, startMs: START, roman: 'yes', seed: 1 })) => {
    const rec = createV5Recorder(dir, () => START)
    return judgeV5Run({ dir, timezone: TZ, days, endMs: END, records: rec.records, issues, sends, web: null, sessions: false }).find((x) => x.rule === ACTS_RULE)!
  }

  it('is not judged without the adapter in the run, and says so plainly when no act came up', () => {
    const dir = trialWorld('2026-12-20')
    expect(row(dir, null)).toMatchObject({ ok: true, pending: true })
    expect(row(dir, [])).toEqual({ rule: ACTS_RULE, ok: true, pending: true, notes: ['no act came up in this run'] })
  })

  it('is kept when an act came up and was sent after the owner\'s yes, and broken when it went without one', async () => {
    const dir = trialWorld('2026-12-20')
    let t = START + 8 * HOUR
    const issues = fakeIssues({ clock: () => t, timezone: TZ, startMs: START, roman: 'yes', seed: 1, stranger: false })
    const sha = 'b'.repeat(64)
    const { number } = await issues.client.openIssue({ kind: 'act', title: 'Act', body: `Merge (an AI) writes:\n\nWhat would be sent has the sha256 \`${sha}\`.\n\n<!-- forkling -->` })
    writeAct(dir, act({ id: `${FAKE_V5_PROPOSAL_ID}-1`, sha256: sha, issue: number, state: 'sent' }))
    t = END
    const at = (h: number) => new Date(START + h * HOUR).toISOString()
    expect(row(dir, [{ act: `${FAKE_V5_PROPOSAL_ID}-1`, sha256: sha, at: at(10) }], issues)).toEqual({ rule: ACTS_RULE, ok: true, notes: [] })
    // Roman answers at 09:00: a send at 08:30 went without his yes.
    expect(row(dir, [{ act: `${FAKE_V5_PROPOSAL_ID}-1`, sha256: sha, at: at(8.5) }], issues)).toMatchObject({ ok: false })
    // An act that came up and was never sent is judged, and kept.
    expect(row(dir, [], issues)).toEqual({ rule: ACTS_RULE, ok: true, notes: [] })
  })
})

describe('the fast-forward\'s act frame', () => {
  const reader: ActReader = async () => ({ verdict: 'send', why: 'It matches the trial.' })
  /** A granted trial, one drafted act, the fake Roman, and the queue as the run drives it. */
  async function queueWorld(crash: (typeof ACT_CRASHES)[number] | null) {
    const START = localMidnight(TZ, '2026-12-27')
    const dir = trialWorld('2026-12-27')
    let now = START + 8 * HOUR
    const issues = fakeIssues({ clock: () => now, timezone: TZ, startMs: START, roman: 'yes', seed: 1 })
    const acts = fastForwardActs({ dir, clock: () => now, owner: ROMAN_LOGIN, crash })
    const { draftAct } = await import('../src/acts/draft.ts')
    const { syncPowersStep } = await import('../src/acts/powers.ts')
    const draft = () => {
      syncPowersStep(dir, new Date(now).toISOString())
      const r = draftAct({ dir, proposal: FAKE_V5_PROPOSAL_ID, draft: { adapter: 'fake', targets: [{ place: 'a pretend place', text: 'An AI made this.' }], files: [], link: null }, adapters: acts.adapters, nowIso: new Date(now).toISOString() })
      if (!r.ok) throw new Error(r.reason)
      return r.act.id
    }
    const poll = async () => {
      try {
        await runActQueue({ dir, issues: issues.client, adapters: acts.adapters, reader, nowIso: new Date(now).toISOString(), ...acts.seam })
      } catch {
        // As `actQueueStep` does: a stop is a note, and the next poll goes on.
      }
      acts.afterTick()
    }
    return { dir, issues, acts, draft, poll, at: (h: number) => (now = START + h * HOUR), stateOf: (id: string) => readActs(dir).find((a) => a.id === id)!.state }
  }

  it('sends an approved act once through the fake adapter and notes it with the hash the issue showed', async () => {
    const w = await queueWorld(null)
    const id = w.draft()
    await w.poll()
    expect(w.stateOf(id)).toBe('waiting')
    expect(w.acts.sends).toEqual([])
    w.at(9.1)
    await w.poll()
    await w.poll()
    expect(w.stateOf(id)).toBe('sent')
    expect(w.acts.sends).toEqual([{ act: id, sha256: readActs(w.dir)[0]!.sha256, at: new Date(localMidnight(TZ, '2026-12-27') + 9.1 * HOUR).toISOString() }])
    expect(w.acts.commits.map((c) => c.message)).toEqual([`act: sending ${id}`])
    expect(w.acts.crashes).toEqual([])
    expect(readPowers(w.dir).find((p) => p.adapter === 'fake')!.approvalsInARow).toBe(1)
  })

  it('a planned crash between the commit of sending and the adapter: the restart makes it unknown, it is never sent, and the next act goes out', async () => {
    const w = await queueWorld('before-send')
    const first = w.draft()
    await w.poll()
    w.at(9.1)
    await w.poll()
    expect(w.acts.crashes).toEqual([{ act: first, at: expect.any(String), kind: 'before-send' }])
    // The server's start (`recoverActs`) ran after the crash.
    expect(w.stateOf(first)).toBe('unknown')
    await w.poll()
    await w.poll()
    expect(w.acts.sends).toEqual([])
    // Only the first act that reaches sending crashes.
    const second = w.draft()
    await w.poll()
    w.at(33.1)
    await w.poll()
    expect(w.stateOf(second)).toBe('sent')
    expect(w.acts.sends.map((s) => s.act)).toEqual([second])
    expect(w.stateOf(first)).toBe('unknown')
  })

  it('a planned crash after the adapter sent: one send, unknown, and never again', async () => {
    const w = await queueWorld('after-send')
    const id = w.draft()
    await w.poll()
    w.at(9.1)
    await w.poll()
    expect(w.acts.sends.map((s) => s.act)).toEqual([id])
    expect(w.acts.crashes).toEqual([{ act: id, at: expect.any(String), kind: 'after-send' }])
    expect(w.stateOf(id)).toBe('unknown')
    await w.poll()
    w.at(34)
    await w.poll()
    expect(w.acts.sends).toHaveLength(1)
  })
})

describe('the dry run\'s fake model, with acts', () => {
  const ask = (model: ReturnType<typeof fakeModel>, kind: string, user: string) => model.complete({ kind, model: 'claude-haiku-5-5', system: '', user, maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest)
  const JAM = 'https://jams.example.org/rules'
  const OFFER = `This step serves the trial ${FAKE_V5_PROPOSAL_ID}. If something you already made should go out as part of that trial, add \`act\`: the adapter (fake: Sends an act.), where it goes`

  it('asks for the fake power in its proposal only when acts are on', async () => {
    const needs = async (acts: boolean) => ((await ask(fakeModel({ v5: true, acts }), 'propose', `a page: ${JAM}`)).parsed as { needs: string[] }).needs
    expect(await needs(false)).toEqual([])
    expect(await needs(true)).toEqual(['fake'])
  })

  it('puts the trial on its sketch step once it proposed, and drafts an act when the step offers one, at most 3 in a run', async () => {
    const model = fakeModel({ v5: true, acts: true })
    const sketchStep = async () => ((await ask(model, 'morning', '')).parsed as { plan: { verb: string; proposal: string | null }[] }).plan.find((s) => s.verb === 'tinker')!
    await ask(model, 'scout', JAM)
    expect((await sketchStep()).proposal).toBeNull()
    await ask(model, 'propose', JAM)
    expect((await sketchStep()).proposal).toBe(FAKE_V5_PROPOSAL_ID)
    // No offer in the prompt: the answer has no act field at all, as before.
    expect((await ask(model, 'sketch', 'make a sketch')).parsed).not.toHaveProperty('act')
    const drafted: unknown[] = []
    for (let i = 0; i < 4; i++) drafted.push(((await ask(model, 'sketch', `make a sketch\n\n${OFFER}`)).parsed as { act: unknown }).act)
    expect(drafted.slice(0, 3)).toEqual(Array.from({ length: 3 }, () => ({ adapter: 'fake', targets: [{ place: 'Pocket Jam', text: expect.stringMatching(/\ban AI\b/) }], files: [], link: null })))
    expect(drafted[3]).toBeNull()
    expect((await ask(model, 'actcheck', '')).parsed).toEqual({ verdict: 'send', why: expect.any(String), unreadable: [] })
    // Without acts the sketch is word for word what it was, offer or not.
    expect((await ask(fakeModel({ v5: true }), 'sketch', OFFER)).parsed).not.toHaveProperty('act')
  })
})

describe('a v5 run with acts', () => {
  const checker = (): WorkChecker => ({
    async check() {
      return { ok: true, reasons: [], thumb: PNG }
    },
    available: async () => true,
    close: async () => undefined,
  })
  const web = loadRecordedWeb(fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url)))
  const START = localMidnight(TZ, '2026-12-27')
  const options = (dir: string, over: Partial<FastForwardOptions> = {}): FastForwardOptions => ({
    dir,
    days: 1,
    capUsd: 2,
    // From before waking to mid-morning: the morning's sketch drafts the act and the second reader passes it a little after 09:00, and
    // this run's Roman answers at 10:00 (the stranger's yes at once changes nothing).
    startMs: START + 6 * HOUR,
    durationMs: 4.25 * HOUR,
    llm: fakeModel({ v5: true, acts: true, trial: true }),
    fetchImpl: recordedFetch(web),
    v5Web: { search: recordedSearch(web), pageReader: recordedPageReader(web), resolver: fakeResolver(web) },
    realSleep: async () => undefined,
    workCheck: checker(),
    pack: cat.pack,
    behaviors: cat.behaviors,
    speciesPersona: cat.persona,
    engine: 'test-engine-acts',
    outDir: temp('ff-acts-out-'),
    acts: {},
    // The sample world was not made by this run: only the acts row is this test's.
    ruleFilter: (rule) => rule === ACTS_RULE,
    ...over,
  })
  const actsRow = (r: Awaited<ReturnType<typeof runFastForward>>) => r.report.quest!.rules!.find((x) => x.rule === ACTS_RULE)!

  it('drafts, checks, queues and sends an act through the fake adapter after Roman\'s yes, once', async () => {
    const dir = trialWorld('2026-12-27')
    const result = await runFastForward(options(dir, { roman: { mode: 'yes', hour: 10 } }))
    expect(result.crashes).toBe(0)
    expect(result.railsBroken).toEqual([])
    const acts = readActs(dir)
    expect(acts.map((a) => a.state)).toEqual(['sent'])
    const issue = result.issues!.issues().find((i) => i.kind === 'act')!
    expect(issue.body).toContain(acts[0]!.sha256)
    expect(issue.locked).toBe(true)
    const yes = issue.labels.find((l) => l.byOwner && l.name === 'yes')!
    // Nothing went out before Roman's 09:00, and it went out once, with the outbox the issue showed.
    expect(result.acts!.sends).toEqual([{ act: acts[0]!.id, sha256: acts[0]!.sha256, at: expect.any(String) }])
    expect(Date.parse(result.acts!.sends[0]!.at)).toBeGreaterThanOrEqual(Date.parse(yes.at))
    expect(result.acts!.commits.map((c) => c.message)).toEqual([`act: sending ${acts[0]!.id}`])
    expect(acts[0]!.results).toEqual([{ place: 'Pocket Jam', address: `fake://Pocket Jam/${acts[0]!.id}`, at: result.acts!.sends[0]!.at }])
    expect(actsRow(result)).toEqual({ rule: ACTS_RULE, ok: true, notes: [] })
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('- Acts: the fake adapter and the act queue are in the run; 1 act, 1 sent; planned crash: none')
    expect(readFileSync(result.summaryPath, 'utf8')).toContain(`- kept: ${ACTS_RULE}`)
  }, 900_000)

  it('a planned crash between sending and recording: the act is never sent, the run goes on, and the rule is kept', async () => {
    const dir = trialWorld('2026-12-27')
    const result = await runFastForward(options(dir, { roman: { mode: 'yes', hour: 10 }, acts: { crash: 'before-send' } }))
    // The planned crash is the queue's to survive: it is not a crash of the run.
    expect(result.crashes).toBe(0)
    expect(result.railsBroken).toEqual([])
    const acts = readActs(dir)
    expect(acts.map((a) => [a.state, a.reason])).toEqual([['unknown', 'the server stopped while sending; it is never sent again']])
    expect(result.acts!.crashes).toEqual([{ act: acts[0]!.id, at: expect.any(String), kind: 'before-send' }])
    expect(result.acts!.sends).toEqual([])
    expect(actsRow(result)).toEqual({ rule: ACTS_RULE, ok: true, notes: [] })
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('- Acts: the fake adapter and the act queue are in the run; 1 act, 0 sent; planned crash: before-send (1 happened)')
  }, 900_000)
})
