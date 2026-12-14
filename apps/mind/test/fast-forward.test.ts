import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import type { SessionModel } from '../src/builds/session.ts'
import { fakeFetch, fakeModel, fakeResolver, fakeSandbox, fakeSessionModel, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from '../src/fast-forward-fakes.ts'
import { cappedModel, capturingModel, localMidnight, remotesOf, runFastForward, SIMULATED_VISITS_A_DAY, simulatedVisits, toolsWatch, watchedFetch, type FastForwardOptions } from '../src/fast-forward.ts'
import type { LlmRequest } from '../src/llm.ts'
import { BudgetLedger } from '@forkling/schema'
import { costUsd } from '../src/budget.ts'
import type { SearchSource } from '../src/web/search.ts'
import { loadSpecies } from '../src/species.ts'

const merge = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const template = fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url))
const cat = loadSpecies('cat')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HOUR = 3_600_000

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), name))
  roots.push(d)
  return d
}

/** A fresh world from the templates, as the W7 week test builds one. */
function world(): string {
  const dir = temp('ff-world-')
  copyFileSync(join(merge, 'forkling.json'), join(dir, 'forkling.json'))
  mkdirSync(join(dir, 'places'))
  for (const f of readdirSync(join(template, 'places'))) copyFileSync(join(template, 'places', f), join(dir, 'places', f))
  return dir
}

const checker = (): WorkChecker => ({
  async check() {
    return { ok: true, reasons: [], thumb: PNG }
  },
  available: async () => true,
  close: async () => undefined,
})

const START = localMidnight('Europe/Stockholm', '2026-11-03')
const options = (dir: string, over: Partial<FastForwardOptions> = {}): FastForwardOptions => ({
  dir,
  days: 1,
  capUsd: 1,
  startMs: START,
  // Midnight to early afternoon: a night, a wake, a morning plan and its sketch.
  durationMs: 14 * HOUR,
  llm: fakeModel(),
  fetchImpl: fakeFetch,
  realSleep: async () => undefined,
  workCheck: checker(),
  pack: cat.pack,
  behaviors: cat.behaviors,
  speciesPersona: cat.persona,
  engine: 'test-engine-abc123',
  outDir: temp('ff-out-'),
  ...over,
})

describe('localMidnight', () => {
  it('is midnight in the world\'s time zone, summer or winter', () => {
    expect(new Date(localMidnight('Europe/Stockholm', '2026-11-03')).toISOString()).toBe('2026-11-02T23:00:00.000Z')
    expect(new Date(localMidnight('Europe/Stockholm', '2026-07-01')).toISOString()).toBe('2026-06-30T22:00:00.000Z')
  })
})

describe('simulated visits (issue #422: a fast-forward has no real visitors)', () => {
  const tz = 'Europe/Stockholm'
  const at = (clock: string) => START + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * 60_000

  it('gives a few visits a day at set local times, each standing at Home and in one more place, and each only once', () => {
    let now = START
    const v = simulatedVisits({ clock: () => now, timezone: tz, placeIds: () => ['home', 'library', 'workshop'] })
    expect(v.drain()).toEqual({ visitors: 0, places: {} })
    now = at('10:39')
    expect(v.drain()).toEqual({ visitors: 0, places: {} })
    now = at('10:40')
    const first = v.drain()
    expect(first.visitors).toBe(1)
    expect(first.places.home).toBe(1)
    expect(Object.keys(first.places)).toHaveLength(2)
    expect(v.drain()).toEqual({ visitors: 0, places: {} })
    now = at('23:59')
    expect(v.drain().visitors).toBe(SIMULATED_VISITS_A_DAY.length - 1)
    now = START + 2 * 86_400_000 - 1
    expect(v.drain().visitors).toBe(SIMULATED_VISITS_A_DAY.length)
  })

  it('is the same every run (no randomness)', () => {
    const run = () => {
      let now = START
      const v = simulatedVisits({ clock: () => now, timezone: tz, placeIds: () => ['home', 'library', 'workshop'] })
      now = START + 3 * 86_400_000
      return v.drain()
    }
    expect(run()).toEqual(run())
  })

  it('with only Home, every visit stands at Home', () => {
    let now = START
    const v = simulatedVisits({ clock: () => now, timezone: tz, placeIds: () => ['home'] })
    now = at('23:59')
    expect(v.drain()).toEqual({ visitors: SIMULATED_VISITS_A_DAY.length, places: { home: SIMULATED_VISITS_A_DAY.length } })
  })
})

describe('the cap for the run', () => {
  it('counts what each call cost and refuses every call once the cap is spent', async () => {
    const capped = cappedModel(fakeModel(), 0.0005)
    const req = { kind: 'decide', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest
    await capped.client.complete(req)
    expect(capped.spentUsd).toBeCloseTo((800 * 0.1 + 300 * 0.5) / 1e6, 9)
    expect(capped.reached).toBe(false)
    await capped.client.complete(req)
    await capped.client.complete(req)
    expect(capped.reached).toBe(true)
    await expect(capped.client.complete(req)).rejects.toThrow(/cap/)
    expect(capped.refused).toBe(1)
  })
  it('counts a search call at what the ledger books for it, and refuses one once the cap is spent', async () => {
    const capped = cappedModel(fakeModel(), 0.02)
    const source: SearchSource = async () => ({ results: [], searches: 1, usage: { input: 30_000, cacheRead: 0, cacheWrite: 0, output: 500, searches: 1 } })
    const search = capped.search(source)
    await search('pigments')
    // 30,000 Haiku input tokens, 500 output tokens and one search at $0.01.
    expect(capped.spentUsd).toBeCloseTo(0.003 + 0.00025 + 0.01, 9)
    expect(capped.searchUsd).toBeCloseTo(capped.spentUsd, 9)
    expect(capped.searches).toBe(1)
    expect(capped.reached).toBe(false)
    await search('ochre')
    expect(capped.reached).toBe(true)
    await expect(search('umber')).rejects.toThrow(/cap/)
    await expect(capped.client.complete({ kind: 'decide', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest)).rejects.toThrow(/cap/)
    expect(capped.refused).toBe(2)
    expect(capped.searches).toBe(2)
  })
  it('is reached when the ledger has booked the cap, whatever the count says', async () => {
    let booked = 0
    const capped = cappedModel(fakeModel(), 0.5, () => booked)
    expect(capped.reached).toBe(false)
    booked = 0.51
    expect(capped.reached).toBe(true)
    expect(capped.spentUsd).toBeCloseTo(0.51, 9)
    await expect(capped.client.complete({ kind: 'decide', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest)).rejects.toThrow(/cap/)
  })
  it('counts the searches a call ran at their price (decided 14: searches are in the cap)', async () => {
    const model = fakeModel()
    const searching = { ...model, complete: (async () => ({ parsed: {}, stopReason: 'end_turn', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, searches: 2 } })) as unknown as typeof model.complete }
    const capped = cappedModel(searching, 1)
    await capped.client.complete({ kind: 'search', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest)
    expect(capped.spentUsd).toBeCloseTo(0.02, 9)
  })
})

describe('the tools of each call', () => {
  it('notes the kind and the tools of every call, and passes the call on', async () => {
    const record: { at: string; kind: string; tools: readonly string[] }[] = []
    const watched = toolsWatch(fakeModel(), record, () => 0)
    await watched.complete({ kind: 'search', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null, tools: ['web_search'] } as unknown as LlmRequest)
    await watched.complete({ kind: 'decide', model: 'claude-haiku-5-5', system: '', user: '', maxTokens: 10, effort: 'low', schema: null } as unknown as LlmRequest)
    expect(record).toEqual([
      { at: '1970-01-01T00:00:00.000Z', kind: 'search', tools: ['web_search'] },
      { at: '1970-01-01T00:00:00.000Z', kind: 'decide', tools: [] },
    ])
  })
})

describe('the web during a run', () => {
  it('notes every request to a host off the allowlist, and waits a real second between two to one host', async () => {
    const off: string[] = []
    const waits: number[] = []
    const fetch = watchedFetch(fakeFetch, off, async (ms) => void waits.push(ms))
    await fetch('https://en.wikipedia.org/wiki/Cat')
    await fetch('https://en.wikipedia.org/wiki/Dog')
    await fetch('https://evil.example/')
    expect(off).toEqual(['https://evil.example/'])
    expect(waits).toHaveLength(1)
  })
})

describe('refusing a world that could push', () => {
  it('stops before anything runs when the world has a git remote', async () => {
    const dir = world()
    execFileSync('git', ['-C', dir, 'init', '-q'])
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/someone/world.git'])
    expect(remotesOf(dir)).toEqual(['origin'])
    await expect(runFastForward(options(dir))).rejects.toThrow(/remote/)
    expect(existsSync(join(dir, 'mind'))).toBe(false)
  })

  it('will not write its summary inside the world', async () => {
    const dir = world()
    await expect(runFastForward(options(dir, { outDir: join(dir, 'out') }))).rejects.toThrow(/outside/)
  })
})

describe('a short run with the fakes', () => {
  it('runs the loop and the build worker on the fake clock and passes', async () => {
    const dir = world()
    const lines: string[] = []
    // A no-op sleep that remembers what it was asked to wait: the fetcher's gap per host comes here too, not to a real timer.
    const waits: number[] = []
    const o = options(dir, { log: (l) => lines.push(l), realSleep: async (ms) => void waits.push(ms) })
    const started = Date.now()
    const result = await runFastForward(o)
    // The fake web asks one host again inside its gap (over the watcher's 1 s), and the run did not wait it out in real time.
    const gaps = waits.filter((ms) => ms > 1000)
    expect(gaps.length).toBeGreaterThan(0)
    expect(Date.now() - started).toBeLessThan(120_000)
    expect(result.crashes).toBe(0)
    expect(result.railsBroken).toEqual([])
    expect(result.report.made.items.length).toBeGreaterThan(0)
    expect(result.reasons).toEqual([])
    expect(result.pass).toBe(true)
    // A world with v5 off is judged as before v5 and gets no day counter.
    expect(result.v5).toBe(false)
    expect(result.issues).toBeNull()
    expect((JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as { dayOne?: string }).dayOne).toBeUndefined()
    // 14 hours of ticks every 10 s awake and 60 s asleep, not real time.
    expect(result.ticks).toBeGreaterThan(14 * 60)
    expect(result.ticks).toBeLessThan(14 * 360)

    const summary = readFileSync(result.summaryPath, 'utf8')
    expect(summary).toContain('# Fast-forward: PASS')
    expect(summary).toContain('Engine: test-engine-abc123')
    expect(summary).toContain('- Rules: as before v5')
    expect(summary).toContain('## Spend per simulated day')
    expect(summary).toMatch(/## Screenshots: [1-9]/)
    expect(existsSync(join(o.outDir, 'run-report.txt'))).toBe(true)
    expect(readdirSync(join(o.outDir, 'shots')).length).toBeGreaterThan(0)
    // The tick log carries the engine it ran on.
    const tickLog = readFileSync(join(dir, 'mind/ticks/2026-11-03.jsonl'), 'utf8')
    expect(tickLog).toContain('"engine":"test-engine-abc123"')
    // The simulated visit of the morning reached the day's count (issue #422).
    const state = JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8')) as { visits?: { date: string; visitors: number; places: Record<string, number> } }
    expect(state.visits?.date).toBe('2026-11-03')
    expect(state.visits?.visitors).toBe(1)
    expect(state.visits?.places.home).toBe(1)
  }, 300_000)

  it('stops cleanly at the cap and fails, saying why', async () => {
    const result = await runFastForward(options(world(), { capUsd: 0.000001 }))
    expect(result.stoppedAtCap).toBe(true)
    expect(result.crashes).toBe(0)
    expect(result.pass).toBe(false)
    expect(result.reasons.join(' ')).toMatch(/stopped at the cap/)
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('# Fast-forward: FAIL')
  }, 300_000)

  it('fails a day with nothing visual made', async () => {
    const model = fakeModel()
    const plain = { ...model, complete: (async (req: LlmRequest) => (req.kind === 'sketch' ? { parsed: null, stopReason: 'refusal', usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } } : model.complete(req))) as typeof model.complete }
    const result = await runFastForward(options(world(), { llm: plain }))
    expect(result.pass).toBe(false)
    expect(result.reasons).toContain('2026-11-03: nothing visual made')
  }, 300_000)
})

describe('a run on a v5 world (decided 14)', () => {
  /** The template world with v5 switched on. */
  const v5World = () => {
    const dir = world()
    mkdirSync(join(dir, 'mind'), { recursive: true })
    writeFileSync(join(dir, 'mind/config.json'), '{"v5":{"on":true}}\n')
    return dir
  }

  it('is judged by the v5 rules, starts the day counter at its first day, and passes with the fakes', async () => {
    const dir = v5World()
    const web = loadRecordedWeb(fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url)))
    const fetchImpl = recordedFetch(web)
    // What the searches cost, as the wander books them: the run's count has them too (it left them out until 14 December 2026).
    const searchSource = recordedSearch(web)
    let searchUsd = 0
    const search: SearchSource = async (q) => {
      const got = await searchSource(q)
      searchUsd += costUsd('claude-haiku-5-5', got.usage)
      return got
    }
    const result = await runFastForward(
      options(dir, {
        llm: fakeModel({ v5: true }),
        fetchImpl,
        v5Web: { search, pageReader: recordedPageReader(web), resolver: fakeResolver(web) },
        roman: { mode: 'mixed', money: [{ day: 1, usd: 10 }], hints: [{ day: 1, text: 'A hint.' }] },
      }),
    )
    expect(result.v5).toBe(true)
    expect(result.reasons).toEqual([])
    // The budget journal is wired (lane C's nine rules): brain/budget.json counts every paid call of the run once, and is left clean.
    const ledger = BudgetLedger.parse(JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8')))
    expect(searchUsd).toBeGreaterThan(0.01)
    expect(ledger.spentUsd + ledger.history.reduce((n, h) => n + h.spentUsd, 0)).toBeCloseTo(result.spentUsd, 8)
    expect(readFileSync(result.summaryPath, 'utf8')).toMatch(new RegExp(`\\$${searchUsd.toFixed(3)} for \\d+ search`))
    // Every paid call of the run went through the journal (no job ran, so none was booked by settleJobs): one number per call. The tick
    // log lists attempts too; one the guard refused cost nothing (the fake model bills every call it answers).
    const tickCalls = readdirSync(join(dir, 'mind/ticks')).flatMap((f) => readFileSync(join(dir, 'mind/ticks', f), 'utf8').split('\n').filter(Boolean).flatMap((l) => (JSON.parse(l) as { calls: { usd: number }[] }).calls.filter((c) => c.usd > 0)))
    expect(tickCalls.length).toBeGreaterThan(0)
    // Far below its cap, the guard never closed: a journal that could not be written (a world with no brain/ yet) would close it.
    const refusedByGuard = readdirSync(join(dir, 'mind/ticks')).flatMap((f) => readFileSync(join(dir, 'mind/ticks', f), 'utf8').split('\n').filter(Boolean).flatMap((l) => (JSON.parse(l) as { calls: { error?: string }[] }).calls.filter((c) => c.error === 'monthly budget reached')))
    expect(refusedByGuard).toEqual([])
    expect(ledger.journalN).toBe(tickCalls.length)
    expect(ledger.journalProblem).toBeUndefined()
    expect(existsSync(join(dir, 'brain/budget-journal.jsonl'))).toBe(false)
    expect(result.pass).toBe(true)
    expect((JSON.parse(readFileSync(join(dir, 'forkling.json'), 'utf8')) as { dayOne?: string }).dayOne).toBe('2026-11-03')
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('- Rules: v5')
    // The simulated Roman sits behind the fake issue client the loop is given (decided 14).
    expect(result.issues).not.toBeNull()
    // Every row of decided 14 is in the report, judged or said not to be.
    const rules = result.report.quest!.rules!
    expect(rules.length).toBeGreaterThanOrEqual(14)
    expect(rules.filter((x) => !x.ok)).toEqual([])
    const stranger = rules.find((x) => x.rule.startsWith('a stranger'))!
    expect(stranger.ok).toBe(true)
    expect(stranger.pending).toBeUndefined()
    expect(readFileSync(result.summaryPath, 'utf8')).toMatch(/## The v5 rules: \d+ kept, 0 broken, \d+ not judged/)
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('- Simulated Roman: mixed; money: $10 on day 1; hints: 1; a stranger comments and labels too')
  }, 900_000)
})

describe('a run whose searches cost money', () => {
  it('stops at its cap on the search that passes it, and its spend is the ledger\'s', async () => {
    const dir = world()
    mkdirSync(join(dir, 'mind'), { recursive: true })
    writeFileSync(join(dir, 'mind/config.json'), '{"v5":{"on":true}}\n')
    const web = loadRecordedWeb(fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url)))
    const recorded = recordedSearch(web)
    // A search source that is paid for: each call runs 24 searches' worth, $0.24 and its tokens.
    let calls = 0
    const search: SearchSource = async (q) => {
      calls++
      const got = await recorded(q)
      return { ...got, usage: { ...got.usage, searches: 24 } }
    }
    const result = await runFastForward(options(dir, { capUsd: 0.2, llm: fakeModel({ v5: true }), fetchImpl: recordedFetch(web), v5Web: { search, pageReader: recordedPageReader(web), resolver: fakeResolver(web) } }))
    // Before 14 December 2026 the run counted only the model client's calls: it read a few cents here and ran on to the end.
    expect(calls).toBe(1)
    expect(result.stoppedAtCap).toBe(true)
    expect(result.reasons.join(' ')).toMatch(/stopped at the cap/)
    expect(result.spentUsd).toBeGreaterThan(0.24)
    // Over the cap by no more than the one call that passed it.
    expect(result.spentUsd).toBeLessThan(0.2 + 0.2402)
    const ledger = BudgetLedger.parse(JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8')))
    expect(ledger.spentUsd + ledger.history.reduce((n, h) => n + h.spentUsd, 0)).toBeCloseTo(result.spentUsd, 8)
    // Nothing was booked after the search that passed the cap.
    expect(ledger.calls.at(-1)!.kind).toBe('search')
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('for 1 search,')
  }, 900_000)
})

describe('a run with build sessions', () => {
  const sessionOptions = (dir: string, over: Partial<FastForwardOptions> = {}) =>
    options(dir, { llm: fakeModel({ build: true }), sessions: { model: fakeSessionModel(), sandbox: fakeSandbox() }, ...over })

  it('is off by default: the plain run has no build sessions in its summary', async () => {
    const result = await runFastForward(options(world()))
    expect(result.sessions).toBeNull()
    expect(readFileSync(result.summaryPath, 'utf8')).not.toContain('## Build sessions')
  }, 300_000)

  it('gives Merge the build verb, runs the sessions, and counts them in the summary', async () => {
    const dir = world()
    const result = await runFastForward(sessionOptions(dir, { durationMs: 14 * HOUR, days: 1 }))
    expect(result.crashes).toBe(0)
    expect(result.sessions).not.toBeNull()
    expect(result.sessions!.count).toBeGreaterThan(0)
    expect(result.sessions!.made).toContain('Colour clock')
    expect(result.sessions!.perSessionUsd).toBeGreaterThan(0)
    expect(result.sessions!.maxUsd).toBeLessThan(1)
    const summary = readFileSync(result.summaryPath, 'utf8')
    expect(summary).toMatch(/## Build sessions: [1-9]/)
    expect(summary).toContain('Projects made: Colour clock')
    expect(summary).toContain('Roman')
    expect(existsSync(join(dir, 'projects/colour-clock/project.json'))).toBe(true)
  }, 300_000)

  it('fails the run when a single session costs over $1', async () => {
    const dear: SessionModel = { turn: async (r) => ({ ...(await fakeSessionModel().turn(r)), usage: { input: 700_000, cacheRead: 0, cacheWrite: 0, output: 40_000 } }) }
    const result = await runFastForward(sessionOptions(world(), { durationMs: 14 * HOUR, days: 1, capUsd: 3, sessions: { model: dear, sandbox: fakeSandbox() } }))
    expect(result.sessions!.maxUsd).toBeGreaterThan(1)
    expect(result.pass).toBe(false)
    expect(result.reasons.join(' ')).toMatch(/build session.*over \$1/)
  }, 300_000)

  it('counts the session model under the run cap', async () => {
    const capped = cappedModel(fakeModel(), 0.01)
    const session = capped.session(fakeSessionModel())
    const req = { model: 'claude-sonnet-5-5', system: '', messages: [], tools: [], maxTokens: 10 } as unknown as Parameters<SessionModel['turn']>[0]
    await session.turn(req)
    expect(capped.spentUsd).toBeGreaterThan(0)
    expect(capped.reached).toBe(true)
    await expect(session.turn(req)).rejects.toThrow(/cap/)
  })
})

describe('captured prompts (audit harness, QB)', () => {
  const req = (kind: string) => ({ kind, model: 'claude-haiku-5-5', system: 'the system part', user: `the ${kind} part`, maxTokens: 10, effort: 'low', schema: null }) as unknown as LlmRequest

  it('writes one line per call: when, kind, model, the prompt and whether it parsed', async () => {
    const file = join(temp('ff-cap-'), 'prompts.jsonl')
    let now = Date.parse('2026-11-03T08:00:00Z')
    const model = capturingModel(fakeModel(), file, () => now)
    await model.complete(req('decide'))
    now += 60_000
    await model.complete(req('sketch'))
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines).toEqual([
      { at: '2026-11-03T08:00:00.000Z', kind: 'decide', model: 'claude-haiku-5-5', system: 'the system part', user: 'the decide part', parsed: true, stopReason: 'end_turn' },
      expect.objectContaining({ at: '2026-11-03T08:01:00.000Z', kind: 'sketch', parsed: true }),
    ])
  })

  it('notes a call that did not parse, and a batch it sent', async () => {
    const file = join(temp('ff-cap-'), 'prompts.jsonl')
    const model = capturingModel(fakeModel(), file, () => 0)
    await model.complete(req('weekly'))
    await model.submitBatch(req('sleep'))
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines[0]).toMatchObject({ kind: 'weekly', parsed: false, stopReason: 'refusal' })
    expect(lines[1]).toMatchObject({ kind: 'sleep', parsed: null, batch: true })
  })

  it('is off by default, and on writes prompts.jsonl beside the summary for every call, never in the world', async () => {
    const plain = world()
    const off = options(plain, { outDir: temp('ff-out-'), durationMs: 10 * HOUR })
    await runFastForward(off)
    expect(existsSync(join(off.outDir, 'prompts.jsonl'))).toBe(false)

    const dir = world()
    const llm = fakeModel()
    const o = options(dir, { llm, outDir: temp('ff-out-'), capturePrompts: true, durationMs: 10 * HOUR })
    await runFastForward(o)
    const lines = readFileSync(join(o.outDir, 'prompts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines.length).toBe(llm.calls.length)
    expect(lines.map((l) => l.kind)).toContain('morning')
    const inWorld = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('prompts.jsonl'))
    expect(inWorld).toEqual([])
  }, 300_000)
})

describe('scripted fakes (audit harness, QB)', () => {
  const req = (kind: string, user = '') => ({ kind, model: 'claude-haiku-5-5', system: '', user, maxTokens: 10, effort: 'low', schema: null }) as unknown as LlmRequest

  it('answers a call kind from the script, counting the calls of that kind, and keeps every prompt', async () => {
    const llm = fakeModel({ answers: { weekly: (r, n) => ({ said: `${r.user} ${n}` }) } })
    expect((await llm.complete(req('weekly', 'first'))).parsed).toEqual({ said: 'first 1' })
    expect((await llm.complete(req('weekly', 'second'))).parsed).toEqual({ said: 'second 2' })
    expect(llm.calls.map((c) => c.user)).toEqual(['first', 'second'])
  })

  it('a scripted null is a refusal, and kinds not in the script keep the default answers', async () => {
    const llm = fakeModel({ answers: { decide: () => null } })
    expect((await llm.complete(req('decide'))).stopReason).toBe('refusal')
    const plain = fakeModel()
    expect((await llm.complete(req('morning'))).parsed).toEqual((await plain.complete(req('morning'))).parsed)
  })
})
