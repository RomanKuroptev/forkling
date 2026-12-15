import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import { fakeFetch, fakeModel, fakeResolver, loadRecordedWeb, recordedFetch, recordedSearch } from '../src/fast-forward-fakes.ts'
import { NO_SEARCH_STOP, realV5Web, type RealV5Options } from '../src/fast-forward-real-web.ts'
import { localMidnight, runFastForward, type FastForwardOptions } from '../src/fast-forward.ts'
import type { LlmClient } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createFetcher, createSharedWebState } from '../src/web/fetch.ts'
import { NO_LIST_RUN } from '../src/web/server-web.ts'

/**
 * A fast-forward of a v5 world on the real web has the server's seams: the open web behind the address check, a search source
 * counted under the run's cap, and the fact check's page reader. Before this it had none of them, and a real 3-day run made 0
 * searches and checked nothing.
 *
 * Nothing here is real: the model is the fake one, the search is the recorded one, the resolver is the fake one and the fetch is
 * the recording (`unpinnedForTests`). The real `fetch` and the real socket connect are stubbed to throw.
 */

const webFile = fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url))
const merge = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const template = fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url))
const cat = loadSpecies('cat')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HOUR = 3_600_000
const noInterfaces = () => ({})

const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})
afterEach(() => vi.restoreAllMocks())
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), name))
  roots.push(d)
  return d
}

function noRealNetwork() {
  const realConnect = net.Socket.prototype.connect
  const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('the real fetch was called')
  })
  const connected = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (this: net.Socket, ...args: unknown[]) {
    // A pipe is not the network (git and the like are child processes with pipes).
    const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0]
    if (typeof first === 'string' || (first && typeof first === 'object' && typeof (first as { path?: unknown }).path === 'string')) return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args)
    throw new Error('a real socket was opened')
  } as never)
  return { fetched, realSockets: () => connected.mock.results.filter((r) => r.type === 'throw').length }
}

const world = (v5: boolean) => {
  const dir = temp('ff-real-world-')
  copyFileSync(join(merge, 'forkling.json'), join(dir, 'forkling.json'))
  mkdirSync(join(dir, 'places'))
  for (const f of readdirSync(join(template, 'places'))) copyFileSync(join(template, 'places', f), join(dir, 'places', f))
  if (v5) {
    mkdirSync(join(dir, 'mind'), { recursive: true })
    writeFileSync(join(dir, 'mind/config.json'), '{"v5":{"on":true}}\n')
  }
  return dir
}
const checker = (): WorkChecker => ({
  async check() {
    return { ok: true, reasons: [], thumb: PNG }
  },
  available: async () => true,
  close: async () => undefined,
})
const options = (dir: string, over: Partial<FastForwardOptions> = {}): FastForwardOptions => ({
  dir,
  days: 1,
  capUsd: 1,
  startMs: localMidnight('Europe/Stockholm', '2026-11-03'),
  durationMs: 14 * HOUR,
  llm: fakeModel({ v5: true }),
  fetchImpl: fakeFetch,
  realWeb: true,
  realSleep: async () => undefined,
  workCheck: checker(),
  pack: cat.pack,
  behaviors: cat.behaviors,
  speciesPersona: cat.persona,
  engine: 'test-engine-abc123',
  outDir: temp('ff-real-out-'),
  ...over,
})
/** A model client that counts its calls and fails the test's point if one is made. */
const counting = (): { llm: LlmClient; calls: () => number } => {
  const inner = fakeModel({ v5: true })
  let calls = 0
  return {
    llm: {
      ...inner,
      complete: ((req: Parameters<LlmClient['complete']>[0]) => {
        calls++
        return inner.complete(req)
      }) as LlmClient['complete'],
    },
    calls: () => calls,
  }
}

describe('the v5 web of a run on the real web (the seams, with fakes under them)', () => {
  const web = loadRecordedWeb(webFile)
  const build = (over: Partial<RealV5Options> = {}, llm: LlmClient = fakeModel({ v5: true })) => {
    const fetchImpl = recordedFetch(web)
    const seen: { url: string; addresses: string[] }[] = []
    const real = realV5Web({
      dir: world(true),
      llm,
      base: { fetchImpl, sleep: async () => undefined },
      options: { search: recordedSearch(web), web: { resolver: fakeResolver(web), unpinnedForTests: true, shared: createSharedWebState() }, interfaces: noInterfaces, ...over },
      seen: (r) => seen.push(r),
    })
    return { real, seen, fetchImpl }
  }

  it("gives a search source, the open web and the server's page reader, which reads a page through the address check", async () => {
    const out = noRealNetwork()
    const { real, seen, fetchImpl } = build()
    expect(real.search).toBeDefined()
    expect(real.openWeb.selfAddresses).toEqual([])
    const got = await real.pageReader.readFull('https://jams.example.org/rules')
    expect(got).toMatchObject({ ok: true })
    expect(got.ok && got.text).toContain('AI-assisted entries are welcome')
    expect(fetchImpl.requests).toEqual(['https://jams.example.org/robots.txt', 'https://jams.example.org/rules'])
    // Every request is told to the run, with the addresses its name resolved to.
    expect(seen).toEqual(fetchImpl.requests.map((url) => ({ url, addresses: fakeResolver(web).addressesOf('jams.example.org') })))
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.realSockets()).toBe(0)
  })

  it('refuses a name that resolves to a private address: nothing is asked of the web and nothing is recorded as fetched', async () => {
    const { real, seen, fetchImpl } = build()
    expect(await real.pageReader.readFull('https://intranet.example.org/')).toMatchObject({ ok: false })
    expect(fetchImpl.requests).toEqual([])
    expect(seen).toEqual([])
    // The wander's fetcher, as the tick builds it from the run's web and the open web's addresses.
    const fetcher = createFetcher({ ...real.web, open: { selfAddresses: real.openWeb.selfAddresses } })
    await expect(fetcher.text('https://sneaky.example.org/')).rejects.toMatchObject({ code: 'address' })
    expect(fetchImpl.requests).toEqual([])
  })

  it('says in one line what is available, and that no addresses were given; given ones are refused and never printed', () => {
    expect(build().real.line).toBe(`the real web under v5: search is available, the fact check's page reader is available; ${NO_LIST_RUN}`)
    const { real } = build({ publicAddresses: '203.0.114.7, 2a02:c207::7' })
    expect(real.openWeb.selfAddresses).toEqual(['203.0.114.7', '2a02:c207::7'])
    expect(real.isSelf('203.0.114.7')).toBe(true)
    expect(real.isSelf('93.184.216.34')).toBe(false)
    expect(real.line).toContain("this machine's own public addresses (2, given or on its interfaces) are refused")
    expect(real.line).not.toContain('203.0.114.7')
  })

  it('a list with an entry that is not a public address stops it: the check is the server\'s, not a weaker one', () => {
    for (const bad of ['10.0.0.5', 'my-machine', '203.0.114.7,127.0.0.1']) expect(() => build({ publicAddresses: bad })).toThrow(/cannot open the web: .*--public-addresses.*nothing was spent/)
  })

  it('with no search source it stops, unless the run was told to go on without one', () => {
    // The fake model client cannot search, as a client with no web search could not.
    expect(() => build({ search: undefined })).toThrow(NO_SEARCH_STOP)
    const { real } = build({ search: undefined, requireSearch: false })
    expect(real.search).toBeUndefined()
    expect(real.line).toContain('search is NOT available')
  })

  it("builds the model's own web search call when the client can search", async () => {
    const asked: unknown[] = []
    const llm: LlmClient = {
      ...fakeModel({ v5: true }),
      async search(req) {
        asked.push(req)
        return { hits: [{ url: 'https://jams.example.org/rules', title: 'Rules', cited: null, pageAge: null }], queries: ['game jams'], errors: [], stopReason: 'end_turn', usage: { input: 500, cacheRead: 0, cacheWrite: 0, output: 20, searches: 1 } }
      },
    }
    const { real } = build({ search: undefined }, llm)
    const got = await real.search!('game jams')
    expect(got.results.map((r) => r.url)).toEqual(['https://jams.example.org/rules'])
    expect(got.searches).toBe(1)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'search', tools: ['web_search'], model: 'claude-haiku-5-5' })
  })
})

describe('a v5 run on the real web', () => {
  it('searches, reads what it found through the address check, counts the searches under the cap, and the web row is judged', async () => {
    const out = noRealNetwork()
    const dir = world(true)
    const web = loadRecordedWeb(webFile)
    const fetchImpl = recordedFetch(web)
    const search = recordedSearch(web)
    const lines: string[] = []
    const result = await runFastForward(
      options(dir, { fetchImpl, log: (l) => lines.push(l), realV5: { search, web: { resolver: fakeResolver(web), unpinnedForTests: true, shared: createSharedWebState() }, interfaces: noInterfaces } }),
    )
    expect(result.reasons).toEqual([])
    expect(result.railsBroken).toEqual([])
    // The line at the start, before anything is spent.
    expect(lines[0]).toBe(`the real web under v5: search is available, the fact check's page reader is available; ${NO_LIST_RUN}`)
    expect(search.queries.length).toBeGreaterThan(0)
    expect(fetchImpl.requests).toContain('https://jams.example.org/rules')
    const summary = readFileSync(result.summaryPath, 'utf8')
    expect(summary).toContain(`- Web: the real web under v5: search is available`)
    // Counted under the cap, as a recorded web's searches are: the run's number holds them.
    const counted = /\$(\d+\.\d+) for (\d+) search/.exec(summary)!
    expect(Number(counted[2])).toBe(search.queries.length)
    expect(Number(counted[1])).toBeGreaterThan(0)
    expect(result.spentUsd).toBeGreaterThanOrEqual(Number(counted[1]))
    const row = result.report.quest!.rules!.find((x) => x.rule.startsWith('no blocked host'))!
    expect(row).toMatchObject({ ok: true })
    expect(row.pending).toBeUndefined()
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.realSockets()).toBe(0)
  }, 900_000)

  it('refuses a search once the cap is reached', async () => {
    noRealNetwork()
    const web = loadRecordedWeb(webFile)
    const search = recordedSearch(web)
    // A cap the first calls of the morning use up: the search that comes after them is refused and never reaches the source.
    const result = await runFastForward(options(world(true), { capUsd: 0.000001, fetchImpl: recordedFetch(web), realV5: { search, web: { resolver: fakeResolver(web), unpinnedForTests: true, shared: createSharedWebState() }, interfaces: noInterfaces } }))
    expect(result.stoppedAtCap).toBe(true)
    expect(search.queries).toEqual([])
  }, 300_000)

  it('with no search source it stops before the first model call', async () => {
    noRealNetwork()
    const { llm, calls } = counting()
    await expect(runFastForward(options(world(true), { llm, realV5: { interfaces: noInterfaces } }))).rejects.toThrow(NO_SEARCH_STOP)
    // The default is the same: a real v5 run with nothing said about its web needs a search source.
    await expect(runFastForward(options(world(true), { llm }))).rejects.toThrow(NO_SEARCH_STOP)
    expect(calls()).toBe(0)
  })

  it('with a bad list of public addresses it stops before the first model call', async () => {
    noRealNetwork()
    const { llm, calls } = counting()
    await expect(runFastForward(options(world(true), { llm, realV5: { publicAddresses: '192.168.1.20', search: recordedSearch(loadRecordedWeb(webFile)), interfaces: noInterfaces } }))).rejects.toThrow(/cannot open the web/)
    expect(calls()).toBe(0)
  })

  it('a world with v5 off is as before: no seams are built and nothing is required', async () => {
    noRealNetwork()
    const lines: string[] = []
    const result = await runFastForward(options(world(false), { llm: fakeModel(), durationMs: 2 * HOUR, log: (l) => lines.push(l) }))
    expect(result.v5).toBe(false)
    expect(lines.join('\n')).not.toContain('the real web under v5')
    expect(readFileSync(result.summaryPath, 'utf8')).not.toContain('- Web:')
  }, 300_000)
})
