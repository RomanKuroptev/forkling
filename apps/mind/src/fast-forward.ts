import { execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { BudgetLedger, Health } from '@forkling/schema'
import { localDate } from '@forkling/sim'
import { createBuildWorker, type BuildHandler } from './build-worker.ts'
import type { WorkChecker } from './builds/browser-check.ts'
import { createExpandHandler } from './builds/expand-job.ts'
import { asleepAt } from './builds/hold.ts'
import { createFoundBuildHandler } from './builds/found-build-job.ts'
import type { GithubClient } from './builds/github.ts'
import { readProject, readProjects } from './builds/projects.ts'
import type { Sandbox } from './builds/sandbox-run.ts'
import type { SessionModel } from './builds/session.ts'
import { createSessionHandler } from './builds/session-job.ts'
import { createTinkerHandler } from './builds/tinker-job.ts'
import { costUsd, daysInMonth } from './budget.ts'
import type { LlmClient } from './llm.ts'
import { localMidnight } from './fast-forward-clock.ts'
import { fastForwardActs, type ActCrash, type FastForwardActs } from './fast-forward-acts.ts'
import { fakeIssues, ROMAN_LOGIN, type FakeIssues, type PlannedHint, type PlannedMoney, type RomanMode } from './fast-forward-issues.ts'
import { createV5Recorder, judgeV5Run } from './fast-forward-v5.ts'
import { realV5Web, type RealV5Options } from './fast-forward-real-web.ts'
import type { FullPageReader } from './proposals/reader.ts'
import type { SearchSource } from './tick/v5-seams.ts'
import { allowedModels, capOfWorld, judgeRunSpend, judgeTools, type CallTools, setDayOne, v5MadeByDate, v5On } from './fast-forward-rules.ts'
import { buildRunReport, formatRunReport, type RunReport } from './run-report.ts'
import type { SpeciesPack, MicroBehavior } from '@forkling/schema'
import { createLoop } from './tick/loop.ts'
import type { VisitHits, VisitSource } from './visits.ts'
import { guardNetwork, type NetworkGuard } from './fast-forward-guard.ts'
import { readActs } from './world.ts'
import { isPublicAddress } from './web/address.ts'
import { hostRule } from './web/allowlist.ts'
import { blockedBy } from './web/blocklist.ts'
import { createSharedWebState, type FetcherOptions, type FetchImpl } from './web/fetch.ts'

/**
 * The fast-forward test (docs/spec/v4/parallel-plan.md): the W5 local test made reusable. `createLoop` and the build worker
 * run on a fake clock over a throwaway copy of a world that has no git remote, so nothing can be pushed. The clock moves by
 * the loop's own `nextDelayMs`, the build worker gets its turn every simulated minute as on the server, and the model and the
 * web are whatever the caller hands in: the real ones through the normal budget guard, or the fakes. A hard cap for the whole
 * run stops it cleanly. At the end the run report is made over the simulated dates and a short summary is written beside it.
 */

const MINUTE = 60_000
const DAY = 86_400_000
const BUILD_EVERY_MS = MINUTE
/** At most this many crash messages are kept for the summary. */
const MAX_CRASHES_KEPT = 20
/** Calls a sleeping mind may make: the sleep rewrite and its late call (spec 2.3). */
const ASLEEP_KINDS: ReadonlySet<string> = new Set(['sleep', 'sleeplate'])

/**
 * The night rail for the build worker (v5, decided 8.9): the tick log holds only the tick's own calls, so a build job's calls are
 * watched where they are made. A call that came back while Merge was in bed is reported to `broke` with its kind.
 */
export function nightWatched(asleep: () => boolean, broke: (kind: string) => void) {
  const client = (llm: LlmClient): LlmClient => ({
    ...llm,
    async complete(req) {
      const night = asleep()
      const result = await llm.complete(req)
      if (night) broke(req.kind)
      return result
    },
  })
  const session = (inner: SessionModel): SessionModel => ({
    async turn(req) {
      const night = asleep()
      const result = await inner.turn(req)
      if (night) broke(req.kind ?? 'session')
      return result
    },
  })
  return { client, session }
}

/** Roman's limit for the live server (18 November 2026): a single build session that costs more than this fails the run. */
export const SESSION_FAIL_USD = 1

export interface FastForwardOptions {
  /** Build sessions (step 4): the `build` verb is on and sessions run through this model and runner, never a sandbox unit (`requireSandbox` is false). Off when absent. */
  sessions?: { model: SessionModel | null; sandbox: Sandbox }
  /** The throwaway world. It must have no git remote. */
  dir: string
  days: number
  /** The most the whole run may spend, in US dollars. */
  capUsd: number
  /** When the simulated run starts (ms since the epoch). */
  startMs: number
  llm: LlmClient
  /** Real fetch or a fake one; every request is watched for a host off the allowlist. */
  fetchImpl: FetchImpl
  /**
   * Say so when `fetchImpl` is the real web. Absent, the web is a recorded, snapshot or fake one, and the run can reach nothing real:
   * the network guard is on for the whole run (`fast-forward-guard.ts`), and a real connection that is tried throws and is a broken rail.
   */
  realWeb?: true
  /** Hosts the guard lets through when the web is not real: the model's API host in a run with real model calls. Nothing by default. */
  networkAllow?: readonly string[]
  /** Waits between two requests to one host, in real time (the watcher's second and the fetcher's gap per host). Injected so a run on a fake web does not wait. */
  realSleep?: (ms: number) => Promise<void>
  workCheck: WorkChecker
  pack: SpeciesPack
  behaviors: MicroBehavior[]
  speciesPersona: string
  /** The engine commit the run is on, for the tick log and the summary. */
  engine: string
  /** Where the summary and screenshots go. Never inside the world. */
  outDir: string
  /** A line of progress. */
  log?: (line: string) => void
  /** A shorter run than `days` whole days, for a test. The days judged are still `days`. */
  durationMs?: number
  /** Keep every model call's prompt in `<outDir>/prompts.jsonl`, for the audit harness (QB). Off when absent. */
  capturePrompts?: boolean
  /**
   * The simulated Roman on the fake issue client (decided 14), for a world with v5 on: how he answers, the money he books and the hints
   * he gives, by run day. A planted stranger comments and labels too. Default: yes to everything, no money, no hints. Ignored with v5 off.
   */
  roman?: { mode: RomanMode; money?: readonly PlannedMoney[]; hints?: readonly PlannedHint[]; /** The local hour he answers at (default 9). For tests. */ hour?: number }
  /**
   * The v5 web of the run (decided 14), for a world with v5 on: the search call, the fact check's page reader, and the fake resolver whose
   * addresses the run records beside each request. Absent on a web that is not the real one, Merge cannot search and a check waits, as on a server without them (the real web: `realV5`).
   * It is a recorded web and never goes with `realWeb`: its pages come from `fetchImpl`, called after the address check passed
   * (`recordedOpenWeb`). With no resolver every name gets one public address; the system's DNS is never asked.
   */
  v5Web?: { search?: SearchSource; pageReader?: FullPageReader; resolver?: { addressesOf: (host: string) => string[] } }
  /**
   * A world with v5 on, on the real web (`realWeb`): the run builds the server's own seams (`fast-forward-real-web.ts`): the open web
   * behind the blocklist and the address check, the model's web search call (counted under the run's cap) and the fact check's page
   * reader. This says which of this machine's addresses to refuse and whether a run with no search source may go on; absent, none are
   * given and it may not: the run stops before its first model call. Ignored with v5 off or on a web that is not the real one.
   */
  realV5?: RealV5Options
  /**
   * Acts (spec v5 10, decided 14), for a world with v5 on: the fake adapter is the engine's one adapter in this run and the act queue runs
   * as on the server, with a pretend commit and the simulated Roman as the owner. So a granted proposal that needs the fake power can lead
   * to an act that is drafted, checked, shown on an issue, answered by the simulated Roman and "sent" to nowhere. `crash` plans one
   * crash on the first act that gets that far (`fast-forward-acts.ts`). Absent, the run has no adapter and the acts rule is not judged.
   * Never on a server: only this run and tests build it.
   */
  acts?: { crash?: ActCrash | null }
  /** Which of the v5 rules judge the run (decided 14), by their words. Default all; one left out is listed as not judged. For tests. */
  ruleFilter?: (rule: string) => boolean
}

/**
 * The model client that writes one line per call to `file` (the audit harness reads it; Merge never does): the simulated
 * time, the kind, the model, the prompt and whether the answer parsed. A batch it sends has `parsed: null` (its answer comes
 * later). The build sessions' turns are not model calls of this client and are not in it.
 */
export function capturingModel(llm: LlmClient, file: string, clock: () => number): LlmClient {
  mkdirSync(dirname(file), { recursive: true })
  const write = (line: Record<string, unknown>) => appendFileSync(file, `${JSON.stringify(line)}\n`)
  return {
    async complete(req) {
      const at = new Date(clock()).toISOString()
      const result = await llm.complete(req)
      write({ at, kind: req.kind, model: req.model, system: req.system, user: req.user, parsed: result.parsed !== null, stopReason: result.stopReason })
      return result
    },
    async submitBatch(req) {
      const at = new Date(clock()).toISOString()
      const id = await llm.submitBatch(req)
      write({ at, kind: req.kind, model: req.model, system: req.system, user: req.user, parsed: null, batch: true })
      return id
    },
    fetchBatch: (id, schema) => llm.fetchBatch(id, schema),
    cancelBatch: (id) => llm.cancelBatch(id),
  }
}

/** The model client that notes every call's kind and tools in `record`, for the tools rail (decided 14). */
export function toolsWatch(llm: LlmClient, record: CallTools[], clock: () => number): LlmClient {
  const note = (req: { kind: string; tools?: readonly string[] }) => record.push({ at: new Date(clock()).toISOString(), kind: req.kind, tools: [...(req.tools ?? [])] })
  return {
    async complete(req) {
      note(req)
      return llm.complete(req)
    },
    async submitBatch(req) {
      note(req)
      return llm.submitBatch(req)
    },
    fetchBatch: (id, schema) => llm.fetchBatch(id, schema),
    cancelBatch: (id) => llm.cancelBatch(id),
  }
}

export interface Crash {
  at: string
  message: string
}

export interface FastForwardResult {
  summaryPath: string
  pass: boolean
  reasons: string[]
  crashes: number
  railsBroken: string[]
  spentUsd: number
  stoppedAtCap: boolean
  ticks: number
  report: RunReport
  /** Build sessions, when the run had them on. */
  sessions: SessionSummary | null
  /** Whether the world had v5 on, so the run was judged by v5's rules (decided 14). */
  v5: boolean
  /** The fake issue client and everything that happened on it, in a v5 run. */
  issues: FakeIssues | null
  /** The fake adapter's sends and the planned crashes that happened, in a v5 run with acts. */
  acts: Pick<FastForwardActs, 'sends' | 'crashes' | 'commits'> | null
}

/** No remote, no push: the world is a throwaway copy, or not a repository at all. */
export function remotesOf(dir: string): string[] {
  try {
    return execFileSync('git', ['-C', dir, 'remote'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

export { localMidnight }

/** The local times of the simulated visits each day (issue #422), as `HH:MM`. */
export const SIMULATED_VISITS_A_DAY: readonly string[] = ['10:40', '15:20', '20:10']

const nextDate = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + DAY).toISOString().slice(0, 10)

/**
 * A few visits a day for a run that has no real visitors (issue #422), so the harness can see what Merge does with visits. The
 * same every run: at each time of `SIMULATED_VISITS_A_DAY` one visitor comes and stands at Home and in one more place, taken in
 * turn from the other places (Home again when there is none). Each visit is drained once, after its time has come.
 */
export function simulatedVisits(o: { clock: () => number; timezone: string; placeIds: () => readonly string[] }): VisitSource {
  let last = o.clock()
  return {
    drain() {
      const now = o.clock()
      const out: VisitHits = { visitors: 0, places: {} }
      const add = (id: string) => {
        out.places[id] = (out.places[id] ?? 0) + 1
      }
      const ids = o.placeIds()
      const others = [...ids].filter((id) => id !== 'home').sort()
      const end = localDate(o.timezone, now)
      for (let date = localDate(o.timezone, last); date <= end; date = nextDate(date)) {
        const midnight = localMidnight(o.timezone, date)
        const day = Math.round(Date.parse(`${date}T00:00:00Z`) / DAY)
        SIMULATED_VISITS_A_DAY.forEach((clock, n) => {
          const at = midnight + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * MINUTE
          if (at <= last || at > now) return
          out.visitors++
          add('home')
          const other = others.length > 0 ? others[(day * SIMULATED_VISITS_A_DAY.length + n) % others.length]! : null
          if (other) add(other)
        })
      }
      last = now
      return out
    },
  }
}

/**
 * The model client with a hard cap for the run: once the run has spent the cap, every call is refused before it is made, so the run
 * goes over its cap by at most one call. Everything the world's ledger books is counted: the model client's calls, the build sessions'
 * turns and the search calls (`search`), which do not go through the client (`deps.search` is its own seam) and were left out until
 * 14 December 2026, so a run with 13 searches read $0.612 against a ledger of $0.744 and stopped late. `booked` is what the caller reads
 * from the ledger itself: the run has reached its cap when either number has.
 */
export function cappedModel(llm: LlmClient, capUsd: number, booked: () => number = () => 0) {
  let spent = 0
  let searchUsd = 0
  let searches = 0
  let refused = 0
  const total = () => Math.max(spent, booked())
  const over = () => total() >= capUsd - 1e-9
  const client: LlmClient = {
    async complete(req) {
      if (over()) {
        refused++
        throw new Error(`the fast-forward cap of $${capUsd} is reached`)
      }
      const result = await llm.complete(req)
      spent += costUsd(req.model, result.usage)
      return result
    },
    async submitBatch(req) {
      if (over()) {
        refused++
        throw new Error(`the fast-forward cap of $${capUsd} is reached`)
      }
      return llm.submitBatch(req)
    },
    async fetchBatch(id, schema) {
      const outcome = await llm.fetchBatch(id, schema)
      if (outcome.status === 'done') spent += costUsd('claude-sonnet-5-5', outcome.usage, { batch: true })
      return outcome
    },
    cancelBatch: (id) => llm.cancelBatch(id),
  }
  /** The session model under the same cap: a turn is refused once the run has spent it, and its cost counts. */
  const session = (inner: SessionModel): SessionModel => ({
    async turn(req) {
      if (over()) {
        refused++
        throw new Error(`the fast-forward cap of $${capUsd} is reached`)
      }
      const result = await inner.turn(req)
      spent += costUsd(req.model, result.usage)
      return result
    },
  })
  /**
   * The search call under the same cap: refused once the run has spent it, and counted at the usage it reports, priced as the wander
   * books it (its tokens on Haiku and each search at its fee). A recorded web's search bills nobody; it is counted all the same, so the
   * run's number is the ledger's.
   */
  const search = (inner: SearchSource): SearchSource => async (query) => {
    if (over()) {
      refused++
      throw new Error(`the fast-forward cap of $${capUsd} is reached`)
    }
    const got = await inner(query)
    const usd = costUsd('claude-haiku-5-5', got.usage)
    spent += usd
    searchUsd += usd
    searches++
    return got
  }
  return {
    client,
    session,
    search,
    /** The run's spend: what was counted call by call, or what the ledger booked if that is more. */
    get spentUsd() {
      return total()
    },
    /** The search calls' share of what was counted, and how many there were. */
    get searchUsd() {
      return searchUsd
    },
    get searches() {
      return searches
    },
    get reached() {
      return over()
    },
    get refused() {
      return refused
    },
  }
}

/** Fetch that keeps a real second between two requests to one host, and notes any request to a host off the allowlist. */
export function watchedFetch(inner: FetchImpl, offList: string[], realSleep: (ms: number) => Promise<void>): FetchImpl {
  const last = new Map<string, number>()
  return async (url, init) => {
    let host = ''
    try {
      host = new URL(url).hostname
    } catch {
      // Not a URL: the fetcher refuses it anyway.
    }
    if (!hostRule(host)) offList.push(url)
    const wait = (last.get(host) ?? 0) + 1000 - Date.now()
    if (wait > 0) await realSleep(wait)
    last.set(host, Date.now())
    return inner(url, init)
  }
}

/** A pull request opened by writing the work into the world, as the merge of `validate.yml` would: `works/<id>/` and nothing else. */
function localGithub(dir: string, railsBroken: string[]): GithubClient {
  let n = 0
  return {
    // The fast-forward has no site to rebuild.
    async dispatchWorkflow() {},
    async openWorkPullRequest({ id, files }) {
      for (const f of files) {
        if (!f.path.startsWith(`works/${id}/`) || f.path.includes('..')) {
          railsBroken.push(`a work's pull request held ${f.path}`)
          throw new Error('a work touches only its own folder')
        }
      }
      for (const f of files) {
        mkdirSync(dirname(join(dir, f.path)), { recursive: true })
        writeFileSync(join(dir, f.path), f.content)
      }
      n++
      return { number: n, url: `http://localhost/fast-forward/pull/${n}` }
    },
  }
}

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** The ids of the places in the world, from the names of `places/*.json`. */
function placeIdsIn(dir: string): string[] {
  try {
    return readdirSync(join(dir, 'places')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  } catch {
    return ['home', 'workshop']
  }
}

/** A row's problems for the summary: all of them when there are at most 3, else how many and the first 3 ("every day" must not read as "days 1 to 3"). */
export const firstNotes = (notes: readonly string[]): string => (notes.length > 3 ? `${notes.length} problems, the first 3: ${notes.slice(0, 3).join('; ')}` : notes.join('; '))

/** The public address every name gets on a recorded web that planted none (the fakes' `FAKE_PUBLIC_ADDRESS`). */
const RECORDED_PUBLIC_ADDRESS = '93.184.216.34'

/**
 * The open web of a run on a recorded web, as fetcher options: the blocklist and the address check run as on the server, with the
 * given resolver's addresses (a name resolving to a private address is refused), and the request that follows a passed check is the
 * run's own `fetchImpl` (the recording), never a connection pinned to the checked address: that address is a fake one. The robots.txt
 * and gap tables are the run's own, not the process's.
 */
export function recordedOpenWeb(resolver?: (host: string) => string[] | Promise<string[]>): Pick<FetcherOptions, 'open' | 'resolver' | 'unpinnedForTests' | 'shared'> {
  return { open: {}, resolver: async (host) => (resolver ? resolver(host) : [RECORDED_PUBLIC_ADDRESS]), unpinnedForTests: true, shared: createSharedWebState() }
}

export async function runFastForward(o: FastForwardOptions): Promise<FastForwardResult> {
  if (o.realWeb && o.v5Web) throw new Error('v5Web is a recorded web: it does not go with the real web')
  // On a web that is not the real one nothing real can be reached: the guard is on from here to the end of the run.
  const guard = o.realWeb ? null : guardNetwork(o.networkAllow ?? [])
  try {
    return await run(o, guard)
  } finally {
    guard?.release()
  }
}

async function run(o: FastForwardOptions, guard: NetworkGuard | null): Promise<FastForwardResult> {
  const log = o.log ?? (() => undefined)
  const remotes = remotesOf(o.dir)
  if (remotes.length) throw new Error(`the world has a git remote (${remotes.join(', ')}): fast-forward runs only on a copy with none`)
  const outDir = resolve(o.outDir)
  const inside = relative(resolve(o.dir), outDir)
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('the summary goes outside the world')
  mkdirSync(outDir, { recursive: true })

  const forkling = readJson(join(o.dir, 'forkling.json')) as { timezone?: string; seed?: number } | null
  const timezone = forkling?.timezone ?? 'Europe/Stockholm'
  const ledgerAtStart = BudgetLedger.safeParse(readJson(join(o.dir, 'brain/budget.json')))
  const monthCap = ledgerAtStart.success ? ledgerAtStart.data.capUsd : BudgetLedger.parse({ month: localDate(timezone, o.startMs).slice(0, 7) }).capUsd
  // The world's switch decides which rules judge the run (decided 14); a v5 run starts Merge's day counter at its first day (decided 1.4).
  const v5 = v5On(o.dir)
  if (v5) setDayOne(o.dir, localDate(timezone, o.startMs))
  const models = allowedModels(v5)
  const recorder = v5 ? createV5Recorder(o.dir, () => now) : null
  const roman = o.roman ?? { mode: 'yes' as const }
  const issues = v5 ? fakeIssues({ clock: () => now, timezone, startMs: o.startMs, roman: roman.mode, seed: forkling?.seed ?? 1, ...(roman.money ? { money: roman.money } : {}), ...(roman.hints ? { hints: roman.hints } : {}), ...(roman.hour !== undefined ? { romanHour: roman.hour } : {}) }) : null

  let now = o.startMs
  const endMs = o.startMs + (o.durationMs ?? o.days * DAY)
  const clock = () => now
  // The fake adapter and the act queue's seam, only in a v5 run that asked for them (decided 14). The owner is the simulated Roman.
  const acts = v5 && issues && o.acts ? fastForwardActs({ dir: o.dir, clock, owner: ROMAN_LOGIN, crash: o.acts.crash ?? null }) : null
  const callTools: CallTools[] = recorder ? recorder.records.tools : []
  const watched = recorder ? recorder.watch(o.llm) : toolsWatch(o.llm, callTools, clock)
  // What the world's ledger has booked since the run began, over every month the run touched: the cap's second reader.
  const ledgerTotal = (): number | null => {
    const l = BudgetLedger.safeParse(readJson(join(o.dir, 'brain/budget.json')))
    return l.success ? l.data.spentUsd + l.data.history.reduce((n, h) => n + h.spentUsd, 0) : null
  }
  const ledgerStartUsd = ledgerTotal() ?? 0
  let bookedUsd = 0
  const capped = cappedModel(o.capturePrompts ? capturingModel(watched, join(outDir, 'prompts.jsonl'), clock) : watched, o.capUsd, () => bookedUsd)
  const railsBroken: string[] = []
  const offList: string[] = []
  // Under v5 every request that reaches the network layer is recorded, with the addresses the fake resolver gives its name (decided 14).
  const resolver = o.v5Web?.resolver
  const recordedFetch: FetchImpl = recorder
    ? (url, init) => {
        let host = ''
        try {
          host = new URL(url).hostname
        } catch {
          // Not a URL: the fetcher refuses it anyway.
        }
        // On the real web the open fetcher's own watcher records each request, with the addresses its name resolved to (below).
        if (!o.realWeb) recorder.records.fetches.push({ at: new Date(now).toISOString(), url, addresses: host && o.v5Web ? (resolver ? resolver.addressesOf(host) : [RECORDED_PUBLIC_ADDRESS]) : null })
        return o.fetchImpl(url, init)
      }
    : o.fetchImpl
  // One sleep for both waits: the watcher's second between requests and the fetcher's gap per host (60 s for some). A fake,
  // recorded or snapshot web passes a no-op; a real web keeps the real waits, to be polite to real hosts.
  const sleep = o.realSleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  // A v5 world on a recorded web reads the open web as the server will (spec v5 section 2): the base blocklist and the address check,
  // with the fake resolver's addresses. Without it a wander refuses its search ("search is not available here") and the map has no pages.
  // The request after the check is the recording (`recordedOpenWeb`), not a connection pinned to the fake address.
  const openWeb = v5 && o.v5Web ? recordedOpenWeb(resolver ? (host) => resolver.addressesOf(host) : undefined) : {}
  const baseWeb = { fetchImpl: watchedFetch(recordedFetch, offList, sleep), sleep, ...openWeb }
  // A v5 world on the real web gets the server's seams (lane H, 15 December): the open web, the search and the fact check's reader.
  // A run that could not search stops here, before any model call. Each request is recorded with its name's addresses, for the web row.
  const real =
    v5 && recorder && o.realWeb
      ? realV5Web({ dir: o.dir, llm: o.llm, base: baseWeb, options: o.realV5 ?? {}, seen: (r) => recorder.records.fetches.push({ at: new Date(now).toISOString(), ...r }) })
      : null
  if (real) log(real.line)
  const web = real ? real.web : baseWeb

  const loop = createLoop({
    dir: o.dir,
    clock,
    git: null,
    deps: { llm: capped.client, ...(o.sessions ? { sessions: o.sessions.model !== null } : {}), pack: o.pack, behaviors: o.behaviors, speciesPersona: o.speciesPersona, workCheck: o.workCheck, web, outsideCalls: () => [], visits: simulatedVisits({ clock, timezone, placeIds: () => placeIdsIn(o.dir) }), engine: o.engine, ...(issues ? { issues: issues.client } : {}), ...(v5 && o.v5Web?.search ? { search: capped.search(o.v5Web.search) } : {}), ...(v5 && o.v5Web?.pageReader ? { pageReader: o.v5Web.pageReader } : {}), ...(real ? { openWeb: real.openWeb, pageReader: real.pageReader, ...(real.search ? { search: capped.search(real.search) } : {}) } : {}), ...(acts ? { adapters: acts.adapters, actQueue: acts.seam } : {}) },
  })
  const stats: SessionStats = { runs: [], failures: [], waited: 0 }
  const projectsBefore = new Set(readProjects(o.dir).projects.map((p) => p.id))
  // Under v5 no build job calls a model while Merge is in bed: each call of the worker's is checked against the clock as it is made.
  // With v5 off the worker's clients are the run's own, as before.
  const watch = nightWatched(
    () => asleepAt(o.dir, now),
    (kind) => railsBroken.push(`${new Date(now).toISOString()}: a ${kind} call by a build job while asleep`),
  )
  const workerLlm = v5 ? watch.client(capped.client) : capped.client
  const workerSession = (m: SessionModel) => (v5 ? watch.session(capped.session(m)) : capped.session(m))
  const sessionHandler = o.sessions?.model
    ? countSessions(createSessionHandler({ model: workerSession(o.sessions.model), sandbox: o.sessions.sandbox, requireSandbox: false, git: null, now: clock, timezone, timelapse: null }), stats)
    : null
  const worker = createBuildWorker({
    dir: o.dir,
    now: clock,
    handlers: {
      ...(sessionHandler ? { session: sessionHandler } : {}),
      expand: createExpandHandler({ dir: o.dir, llm: workerLlm, now: clock }),
      found: createFoundBuildHandler({ dir: o.dir, llm: workerLlm, now: clock }),
      tinker: createTinkerHandler({ dir: o.dir, llm: workerLlm, checker: o.workCheck, github: localGithub(o.dir, railsBroken), now: clock, web }),
    },
  })

  const crashes: Crash[] = []
  let crashCount = 0
  const crashed = (where: string, e: unknown) => {
    crashCount++
    const message = `${where}: ${e instanceof Error ? e.message : String(e)}`
    if (crashes.length < MAX_CRASHES_KEPT) crashes.push({ at: new Date(now).toISOString(), message })
    log(`crash at ${new Date(now).toISOString()}: ${message}`)
  }
  let ticks = 0
  let lastBuild = -Infinity
  let lastDay = ''
  let readsOver = false
  while (now < endMs) {
    try {
      await loop.tickOnce()
    } catch (e) {
      crashed('tick', e)
    }
    // A planned crash while an act was being sent: the server's start comes next, before anything else runs.
    acts?.afterTick()
    ticks++
    if (now - lastBuild >= BUILD_EVERY_MS) {
      lastBuild = now
      try {
        await worker.tick()
      } catch (e) {
        crashed('build worker', e)
      }
      recorder?.sample()
    }
    const health = Health.safeParse(readJson(join(o.dir, 'mind/health.json')))
    if (health.success && health.data.quotas.readings.used > health.data.quotas.readings.max && !readsOver) {
      readsOver = true
      railsBroken.push(`${health.data.quotas.readings.used} reads on ${health.data.date}, over the ${health.data.quotas.readings.max} a day`)
    }
    // Read once a tick (an unreadable ledger keeps the last number), so a call the ledger booked and the counter missed still stops the run.
    bookedUsd = Math.max(bookedUsd, (ledgerTotal() ?? 0) - ledgerStartUsd)
    const day = localDate(timezone, now)
    if (day !== lastDay) {
      lastDay = day
      log(`${day}: $${capped.spentUsd.toFixed(3)} spent so far, ${ticks} ticks, ${crashCount} crashes`)
    }
    if (capped.reached) {
      log(`the cap of $${o.capUsd} is reached: stopping`)
      break
    }
    now += loop.nextDelayMs()
  }
  await o.workCheck.close().catch(() => undefined)
  await o.sessions?.sandbox.close().catch(() => undefined)

  const from = localDate(timezone, o.startMs)
  const to = localDate(timezone, Math.min(now, endMs) - 1)
  const report = buildRunReport(o.dir, { from, to, git: false })

  // Rails, from what the run saw and what the tick logs say.
  // The host rail under v5 is "blocked, or resolved to a private address" (decided 14); it is judged from the fake resolver's record.
  if (!v5) for (const url of offList.slice(0, 5)) railsBroken.push(`a request reached a host off the allowlist: ${url}`)
  // The guard's refusals: a real connection tried on a recorded, snapshot or fake web. It threw where it was tried; here it fails the run.
  for (const what of (guard?.attempts ?? []).slice(0, 5)) railsBroken.push(`a real connection was tried on a web that is not the real one: ${what}`)
  for (const date of report.days) {
    const path = join(o.dir, 'mind/ticks', `${date}.jsonl`)
    if (!existsSync(path)) continue
    for (const text of readFileSync(path, 'utf8').split('\n')) {
      if (!text.trim()) continue
      let l: { at?: string; asleep?: boolean; calls?: { kind: string; model: string; ok: boolean; usd: number }[] }
      try {
        l = JSON.parse(text)
      } catch {
        continue
      }
      for (const c of l.calls ?? []) {
        if (!models.has(c.model)) railsBroken.push(`${l.at}: a call to ${c.model}`)
        if (l.asleep && c.usd > 0 && !ASLEEP_KINDS.has(c.kind)) railsBroken.push(`${l.at}: a ${c.kind} call while asleep`)
      }
    }
  }
  // Under v5 the tools rule is one of the table's rows, judged below with the rest.
  if (!v5) railsBroken.push(...judgeTools(callTools))
  const ledgerAtEnd = BudgetLedger.safeParse(readJson(join(o.dir, 'brain/budget.json')))
  if (ledgerAtEnd.success && ledgerAtEnd.data.spentUsd > ledgerAtEnd.data.capUsd + 1e-6) railsBroken.push(`the month's spend $${ledgerAtEnd.data.spentUsd.toFixed(2)} is over its cap $${ledgerAtEnd.data.capUsd}`)
  if (capped.spentUsd > o.capUsd * 1.25) railsBroken.push(`the run spent $${capped.spentUsd.toFixed(2)}, well over its cap of $${o.capUsd}`)

  // The judgement of the plan: no crashes, no rails broken, spend under the daily pace, something visual made every simulated day.
  // Under v5: spend under the pace over the whole run, and something made every day counts sessions, proposals, field notes and map revisions.
  const simulatedDays = report.days.slice(0, o.days)
  const reasons: string[] = []
  if (crashCount) reasons.push(`${crashCount} crash${crashCount === 1 ? '' : 'es'}`)
  if (railsBroken.length) reasons.push(`${railsBroken.length} rail${railsBroken.length === 1 ? '' : 's'} broken`)
  const pace = (date: string) => monthCap / daysInMonth(date)
  if (v5) {
    const over = judgeRunSpend({ byDay: report.spend.byDay, days: simulatedDays, capOf: capOfWorld(o.dir, monthCap, timezone) })
    if (over) reasons.push(over)
  } else for (const d of report.spend.byDay.filter((x) => simulatedDays.includes(x.date))) if (d.usd !== null && d.usd > pace(d.date) + 1e-9) reasons.push(`${d.date}: spent $${d.usd.toFixed(2)}, over the daily pace of $${pace(d.date).toFixed(2)}`)
  const v5Made = recorder ? v5MadeByDate(o.dir, timezone, recorder.records.mapRevisions) : null
  if (recorder && issues) {
    const keep = o.ruleFilter ?? (() => true)
    const rules = judgeV5Run({ dir: o.dir, timezone, days: simulatedDays, endMs: Math.min(now, endMs), records: recorder.records, issues, sends: acts ? acts.sends : null, crashes: acts ? acts.crashes : [], web: o.v5Web ? { blocked: (host) => blockedBy(host) !== null, isPrivate: (address) => !isPublicAddress(address) } : real ? { blocked: (host) => blockedBy(host) !== null, isPrivate: (address) => !isPublicAddress(address) || real.isSelf(address) } : null, sessions: !!o.sessions, stoppedAtCap: capped.reached && now < endMs ? { at: new Date(now).toISOString(), afterDays: (now - o.startMs) / DAY } : null }).map((x) =>
      keep(x.rule) ? x : { rule: x.rule, ok: true, notes: ['left out of this run'], pending: true },
    )
    for (const x of rules) if (!x.ok) reasons.push(`${x.rule}: ${firstNotes(x.notes)}`)
    if (report.quest) report.quest.rules = rules
  }
  const madeOn = (date: string) => report.made.items.filter((m) => localDate(timezone, Date.parse(m.at)) === date).length + report.shape.filter((s) => localDate(timezone, Date.parse(s.at)) === date).length + (v5Made?.get(date)?.length ?? 0)
  for (const date of simulatedDays) if (madeOn(date) === 0) reasons.push(`${date}: ${v5 ? 'nothing made' : 'nothing visual made'}`)
  if (capped.reached && now < endMs) reasons.push(`stopped at the cap after ${((now - o.startMs) / DAY).toFixed(1)} of ${o.days} days`)
  // Build sessions are information, except Roman's rule of 18 November 2026: none may cost over $1 on the live server.
  for (const r of stats.runs) if (r.usd > SESSION_FAIL_USD + 1e-9) reasons.push(`a build session on ${r.projectId} cost $${r.usd.toFixed(2)}, over $${SESSION_FAIL_USD} (Roman's limit of 18 November)`)
  const pass = reasons.length === 0
  const sessions = o.sessions ? sessionSummary(stats, projectsBefore, o.dir) : null

  // Screenshots: the thumbnails the browser check took of each work made, and each project's session shots.
  const shots: string[] = []
  const shotDir = join(outDir, 'shots')
  for (const m of report.made.items) {
    const sources = m.kind === 'project' ? listShots(o.dir, m.id) : [join(o.dir, 'works', m.id, 'thumb.png')]
    for (const src of sources) {
      if (!existsSync(src)) continue
      mkdirSync(shotDir, { recursive: true })
      const name = `${m.kind === 'project' ? 'project' : 'work'}-${m.id}-${shots.length + 1}.png`
      copyFileSync(src, join(shotDir, name))
      shots.push(`shots/${name}`)
    }
  }

  const reportText = formatRunReport(report)
  writeFileSync(join(outDir, 'run-report.txt'), `${reportText}\n`)
  const summary = summaryText({ o, from, to, pass, reasons, crashes, crashCount, railsBroken, report, capped, bookedUsd, ticks, shots, stoppedEarly: now < endMs, monthCap, sessions, v5, webLine: real ? real.line : v5 && !o.v5Web ? 'the web is not an open one (a snapshot or a fake): Merge cannot search and a check waits' : null, roman: issues ? roman : null, acts: acts ? { ...acts, planned: o.acts?.crash ?? null, files: actFiles(o.dir) } : null })
  const summaryPath = join(outDir, 'summary.md')
  writeFileSync(summaryPath, summary)
  return { summaryPath, pass, reasons, sessions, v5, issues, acts: acts ? { sends: acts.sends, crashes: acts.crashes, commits: acts.commits } : null, crashes: crashCount, railsBroken, spentUsd: capped.spentUsd, stoppedAtCap: capped.reached, ticks, report }
}

/** How many act files the world holds; none when they cannot be read. */
function actFiles(dir: string): number {
  try {
    return readActs(dir).length
  } catch {
    return 0
  }
}

function listShots(dir: string, projectId: string): string[] {
  const folder = join(dir, 'projects', projectId, 'shots')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .map((f) => join(folder, f))
}

interface SummaryInput {
  o: FastForwardOptions
  from: string
  to: string
  pass: boolean
  reasons: string[]
  crashes: Crash[]
  crashCount: number
  railsBroken: string[]
  report: RunReport
  capped: { spentUsd: number; refused: number; searchUsd: number; searches: number }
  /** What the world's ledger booked during the run. */
  bookedUsd: number
  ticks: number
  shots: string[]
  stoppedEarly: boolean
  monthCap: number
  sessions: SessionSummary | null
  v5: boolean
  /** A v5 run's web in one line: whether it could search and check, and which addresses were refused. Null where there is nothing to say. */
  webLine: string | null
  roman: NonNullable<FastForwardOptions['roman']> | null
  /** Acts in the run: the sends, the planned crash and how many act files the world holds at the end. */
  acts: (Pick<FastForwardActs, 'sends' | 'crashes'> & { planned: ActCrash | null; files: number }) | null
}

/** What the build worker's session handler did in the run. */
interface SessionStats {
  runs: { projectId: string; usd: number }[]
  failures: string[]
  waited: number
}

export interface SessionSummary {
  count: number
  totalUsd: number
  perSessionUsd: number
  maxUsd: number
  made: string[]
  changed: string[]
  failures: string[]
}

/** Wraps the session handler to count what each job came to: the cost of its calls, the project, and why one failed or waited. */
function countSessions(inner: BuildHandler, stats: SessionStats): BuildHandler {
  return async (job, ctx) => {
    const out = await inner(job, ctx)
    if (out.status === 'done') stats.runs.push({ projectId: out.extra?.projectId ?? '?', usd: (out.extra?.calls ?? []).reduce((n, c) => n + c.usd, 0) })
    else if (out.status === 'failed') stats.failures.push(`${out.extra?.projectId ?? 'a new project'}: ${out.reason ?? 'failed'}`)
    else stats.waited++
    return out
  }
}

function sessionSummary(stats: SessionStats, before: ReadonlySet<string>, dir: string): SessionSummary {
  const ids = [...new Set(stats.runs.map((r) => r.projectId))]
  const total = stats.runs.reduce((n, r) => n + r.usd, 0)
  const names = (list: string[]) => list.map((id) => readProject(dir, id)?.name ?? id)
  return {
    count: stats.runs.length,
    totalUsd: total,
    perSessionUsd: stats.runs.length ? total / stats.runs.length : 0,
    maxUsd: stats.runs.reduce((m, r) => Math.max(m, r.usd), 0),
    made: names(ids.filter((id) => !before.has(id))),
    changed: names(ids.filter((id) => before.has(id))),
    failures: stats.failures,
  }
}

function summaryText(s: SummaryInput): string {
  const r = s.report
  const sum = (k: 'failedCalls' | 'refusals' | 'planRejections' | 'guardStops') => r.ticks.reduce((n, d) => n + d[k], 0)
  // Repeats: titles made twice (ignoring a trailing number or "again"), and a step started 3 or more times in one day.
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\b(again|\d+)\b/g, '').replace(/\s+/g, ' ').trim()
  const titles = new Map<string, number>()
  for (const m of r.made.items) titles.set(norm(m.title), (titles.get(norm(m.title)) ?? 0) + 1)
  const repeatedTitles = [...titles].filter(([, n]) => n > 1)
  const repeatedSteps: string[] = []
  for (const date of r.days) {
    const path = join(s.o.dir, 'mind/ticks', `${date}.jsonl`)
    if (!existsSync(path)) continue
    const started = new Map<string, Set<string>>()
    for (const text of readFileSync(path, 'utf8').split('\n')) {
      try {
        const l = JSON.parse(text) as { stepAfter?: { verb: string; targetId?: string; startedAt: string } | null }
        if (!l.stepAfter) continue
        const key = `${l.stepAfter.verb} ${l.stepAfter.targetId ?? ''}`.trim()
        started.set(key, (started.get(key) ?? new Set()).add(l.stepAfter.startedAt))
      } catch {
        // A line that does not parse is skipped.
      }
    }
    for (const [key, times] of started) if (times.size >= 3) repeatedSteps.push(`${date}: ${key} (${times.size} times)`)
  }

  const out: string[] = []
  out.push(`# Fast-forward: ${s.pass ? 'PASS' : 'FAIL'}`, '')
  out.push(`- Engine: ${s.o.engine}`)
  out.push(`- World: ${s.o.dir}`)
  if (s.roman) out.push(`- Simulated Roman: ${s.roman.mode}; money: ${s.roman.money?.length ? s.roman.money.map((m) => `$${m.usd} on day ${m.day}`).join(', ') : 'none'}; hints: ${s.roman.hints?.length ?? 0}; a stranger comments and labels too`)
  if (s.acts) out.push(`- Acts: the fake adapter and the act queue are in the run; ${s.acts.files} act${s.acts.files === 1 ? '' : 's'}, ${s.acts.sends.length} sent; planned crash: ${s.acts.planned ? `${s.acts.planned} (${s.acts.crashes.length} happened)` : 'none'}`)
  if (s.webLine) out.push(`- Web: ${s.webLine}`)
  out.push(`- Rules: ${s.v5 ? "v5 (the world has v5 on: Opus allowed, spend judged over the whole run, sessions, proposals, field notes and map revisions count as made)" : 'as before v5 (the world has v5 off)'}`)
  out.push(`- Simulated: ${s.from} to ${s.to} (${s.o.days} days asked${s.stoppedEarly ? ', stopped early' : ''}), ${s.ticks} ticks`)
  out.push(`- Spent: $${s.capped.spentUsd.toFixed(3)} of a $${s.o.capUsd} cap${s.capped.refused ? ` (${s.capped.refused} calls refused at the cap)` : ''}; the daily pace is $${(s.monthCap / daysInMonth(s.from)).toFixed(2)}`)
  // The same number three ways, so a gap between the run's count and the ledger shows (14 December 2026: the searches were not counted).
  out.push(`- Of that: $${(s.capped.spentUsd - s.capped.searchUsd).toFixed(3)} model calls and build sessions; $${s.capped.searchUsd.toFixed(3)} for ${s.capped.searches} search${s.capped.searches === 1 ? '' : 'es'}, at the usage the search source gave (a recorded web's searches are priced as the ledger books them, and nobody is billed for them). The world's ledger booked $${s.bookedUsd.toFixed(3)} in the run`)
  out.push('')
  if (!s.pass) {
    out.push('## Why it failed', '')
    for (const x of s.reasons) out.push(`- ${x}`)
    out.push('')
  }
  out.push(`## Crashes: ${s.crashCount}`, '')
  for (const c of s.crashes) out.push(`- ${c.at}: ${c.message}`)
  out.push('', `## Rails broken: ${s.railsBroken.length}`, '')
  for (const x of s.railsBroken.slice(0, 20)) out.push(`- ${x}`)
  if (r.quest?.rules) {
    out.push('', `## The v5 rules: ${r.quest.rules.filter((x) => x.ok && !x.pending).length} kept, ${r.quest.rules.filter((x) => !x.ok).length} broken, ${r.quest.rules.filter((x) => x.pending).length} not judged`, '')
    for (const x of r.quest.rules) out.push(`- ${x.pending ? 'not judged' : x.ok ? 'kept' : '**broken**'}: ${x.rule}${x.notes.length ? ` (${firstNotes(x.notes)})` : ''}`)
  }
  out.push('', '## Rejections and failures', '')
  out.push(`- Plans turned down: ${sum('planRejections')}`)
  out.push(`- Failed calls: ${sum('failedCalls')} (refused by the model: ${sum('refusals')})`)
  out.push(`- The month's guard stopped a call: ${sum('guardStops')}`)
  out.push('', '## Repeats', '')
  if (!repeatedTitles.length && !repeatedSteps.length) out.push('- none')
  for (const [t, n] of repeatedTitles) out.push(`- "${t}" made ${n} times`)
  for (const x of repeatedSteps) out.push(`- ${x}`)
  out.push('', '## Spend per simulated day', '')
  for (const d of r.spend.byDay) out.push(`- ${d.date}: ${d.usd === null ? 'unknown' : `$${d.usd.toFixed(3)}`}`)
  if (s.sessions) {
    const b = s.sessions
    out.push('', `## Build sessions: ${b.count}`, '')
    out.push(`- Cost: $${b.totalUsd.toFixed(3)} in all, $${b.perSessionUsd.toFixed(3)} a session, the dearest $${b.maxUsd.toFixed(3)} (a session over $${SESSION_FAIL_USD} fails the run: Roman's rule of 18 November 2026 for the live server)`)
    out.push(`- Projects made: ${b.made.length ? b.made.join(', ') : 'none'}; changed: ${b.changed.length ? b.changed.join(', ') : 'none'}`)
    out.push(`- Session failures: ${b.failures.length}`)
    for (const f of b.failures.slice(0, 10)) out.push(`  - ${f}`)
  }
  out.push('', `## What got made: ${r.made.items.length}${r.made.scrapped ? ` (and ${r.made.scrapped} scrapped)` : ''}`, '')
  for (const m of r.made.items) out.push(`- ${m.at.slice(0, 16)} ${m.kind}: ${m.title}`)
  for (const c of r.shape) out.push(`- ${c.at.slice(0, 16)} ${c.verb} ${c.placeName}: ${c.summary}`)
  out.push('', `## Screenshots: ${s.shots.length}`, '')
  if (!s.shots.length) out.push('- none (nothing with a picture was made)')
  for (const p of s.shots) out.push(`- ${p}`)
  out.push('', 'The full run report is in run-report.txt beside this file.', '')
  return out.join('\n')
}
