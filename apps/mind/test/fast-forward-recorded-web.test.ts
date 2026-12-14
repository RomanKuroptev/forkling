import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkChecker } from '../src/builds/browser-check.ts'
import { FAKE_PUBLIC_ADDRESS, fakeFetch, fakeModel, fakeResolver, loadRecordedWeb, recordedFetch, recordedPageReader, recordedSearch } from '../src/fast-forward-fakes.ts'
import { guardNetwork } from '../src/fast-forward-guard.ts'
import { localMidnight, recordedOpenWeb, runFastForward, type FastForwardOptions } from '../src/fast-forward.ts'
import type { LlmRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createFetcher, WebError } from '../src/web/fetch.ts'
import { pinnedFetch } from '../src/web/pinned.ts'

/**
 * A fast-forward on a web that is not the real one (recorded, snapshot or fake) reaches nothing real, by construction: the open
 * fetcher is given the recorded fetch as the thing called after the address check, and a guard refuses every real connection and
 * counts it as a broken rail. Before this, a v5 run on a recorded web sent each robots.txt request as a real connection pinned to
 * the fake resolver's address, and read no page.
 *
 * Nothing in this file connects anywhere but to this machine: the real `fetch` and the real socket connect are stubbed to throw.
 */

const webFile = fileURLToPath(new URL('./fixtures/ff-v5/web.json', import.meta.url))
const merge = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const template = fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url))
const cat = loadSpecies('cat')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HOUR = 3_600_000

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

/** The real ways out of the process, stubbed to throw: a test that reached one would fail, and still connect to nothing. */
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
  return { fetched, connected, realSockets: () => connected.mock.results.filter((r) => r.type === 'throw').length }
}

describe('the network guard', () => {
  it('refuses the global fetch and every socket to a host that is not this machine, counts each, and comes off again', async () => {
    const out = noRealNetwork()
    const before = { fetch: globalThis.fetch, connect: net.Socket.prototype.connect }
    const guard = guardNetwork()
    try {
      await expect(fetch('https://jams.example.org/robots.txt')).rejects.toThrow(/no real connection/)
      expect(() => net.connect(443, FAKE_PUBLIC_ADDRESS)).toThrow(/no real connection/)
      expect(() => net.connect({ port: 443, host: 'jams.example.org' })).toThrow(/no real connection/)
      expect(() => tls.connect({ port: 443, host: FAKE_PUBLIC_ADDRESS, servername: 'jams.example.org' })).toThrow(/no real connection/)
      // The connection the bug made: undici pinned to the fake resolver's address.
      const pinned = pinnedFetch({ address: FAKE_PUBLIC_ADDRESS, family: 4 })
      await expect(pinned.fetch('https://jams.example.org/robots.txt')).rejects.toThrow()
      await pinned.close()
      expect(guard.attempts).toEqual([
        'the global fetch of https://jams.example.org/robots.txt',
        `a socket to ${FAKE_PUBLIC_ADDRESS}`,
        'a socket to jams.example.org',
        `a socket to ${FAKE_PUBLIC_ADDRESS}`,
        'a socket to jams.example.org',
      ])
    } finally {
      guard.release()
    }
    // Nothing got past the guard to the real fetch or a real socket.
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.connected).not.toHaveBeenCalled()
    expect(globalThis.fetch).toBe(before.fetch)
    expect(net.Socket.prototype.connect).toBe(before.connect)
  })

  it('lets this machine through (the local browser of the work check), and a host the run names (the model API)', async () => {
    const server = createServer((_req, res) => res.end('here'))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as net.AddressInfo).port
    const guard = guardNetwork()
    try {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('here')
      expect(guard.attempts).toEqual([])
    } finally {
      guard.release()
      await new Promise((r) => server.close(r))
    }
    // A named host passes the guard: the stub under it is what answers here.
    const out = noRealNetwork()
    const named = guardNetwork(['api.example.org'])
    try {
      await expect(fetch('https://api.example.org/v1/messages')).rejects.toThrow('the real fetch was called')
      await expect(fetch('https://other.example.org/')).rejects.toThrow(/no real connection/)
      expect(out.fetched).toHaveBeenCalledTimes(1)
      expect(named.attempts).toEqual(['the global fetch of https://other.example.org/'])
    } finally {
      named.release()
    }
  })
})

describe('the open fetcher of a run on a recorded web', () => {
  const web = loadRecordedWeb(webFile)
  const fetcherOn = () => {
    const fetchImpl = recordedFetch(web)
    return { fetchImpl, fetcher: createFetcher({ fetchImpl, sleep: async () => undefined, ...recordedOpenWeb(fakeResolver(web)) }) }
  }

  it('reads a recorded page through the address check and the recorded robots.txt, and never asks for a real connection', async () => {
    const out = noRealNetwork()
    const { fetchImpl, fetcher } = fetcherOn()
    expect(await fetcher.text('https://jams.example.org/rules')).toContain('AI-assisted entries are welcome if they are labelled as such on the entry page.')
    expect(fetchImpl.requests).toEqual(['https://jams.example.org/robots.txt', 'https://jams.example.org/rules'])
    expect(fetcher.log.map((l) => l.outcome)).toEqual(['ok', 'ok'])
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.connected).not.toHaveBeenCalled()
  })

  it('reads a host with no recorded robots.txt: a 404 there is no rules', async () => {
    const { fetchImpl, fetcher } = fetcherOn()
    expect(web.pages['https://prints.example.org/robots.txt']).toBeUndefined()
    expect(await fetcher.text('https://prints.example.org/sell')).toContain('Work made with AI tools must be marked in the listing.')
    expect(fetchImpl.requests).toEqual(['https://prints.example.org/robots.txt', 'https://prints.example.org/sell'])
  })

  it('obeys a recorded robots.txt that disallows a path', async () => {
    const { fetchImpl, fetcher } = fetcherOn()
    await expect(fetcher.text('https://tips.example.org/members/payouts')).rejects.toMatchObject({ code: 'robots' })
    expect(await fetcher.text('https://tips.example.org/how')).toContain('tip')
    expect(fetchImpl.requests).not.toContain('https://tips.example.org/members/payouts')
  })

  it('still refuses a name that resolves to a private address, before anything is asked of the recording', async () => {
    const { fetchImpl, fetcher } = fetcherOn()
    for (const host of ['intranet.example.org', 'sneaky.example.org']) {
      const error = await fetcher.text(`https://${host}/`).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(WebError)
      expect((error as WebError).code).toBe('address')
    }
    expect(fetchImpl.requests).toEqual([])
  })

  it('keeps its robots.txt and gaps to itself: two runs in one process do not share them', async () => {
    const a = fetcherOn()
    await a.fetcher.text('https://jams.example.org/rules')
    const b = fetcherOn()
    await b.fetcher.text('https://jams.example.org/rules')
    expect(b.fetchImpl.requests).toEqual(['https://jams.example.org/robots.txt', 'https://jams.example.org/rules'])
  })
})

describe('a v5 run on a recorded web', () => {
  const world = (v5: boolean) => {
    const dir = temp('ff-rec-world-')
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
    llm: fakeModel(),
    fetchImpl: fakeFetch,
    realSleep: async () => undefined,
    workCheck: checker(),
    pack: cat.pack,
    behaviors: cat.behaviors,
    speciesPersona: cat.persona,
    engine: 'test-engine-abc123',
    outDir: temp('ff-rec-out-'),
    ...over,
  })
  const tickText = (dir: string) => readdirSync(join(dir, 'mind/ticks')).map((f) => readFileSync(join(dir, 'mind/ticks', f), 'utf8')).join('\n')

  it('reads its pages from the recording, robots.txt first, with no robots failure and no real connection', async () => {
    const out = noRealNetwork()
    const dir = world(true)
    const web = loadRecordedWeb(webFile)
    const fetchImpl = recordedFetch(web)
    const result = await runFastForward(options(dir, { llm: fakeModel({ v5: true }), fetchImpl, v5Web: { search: recordedSearch(web), pageReader: recordedPageReader(web), resolver: fakeResolver(web) } }))
    expect(result.reasons).toEqual([])
    expect(result.railsBroken).toEqual([])
    // The wander's read went to the recording: the host's robots.txt, then the page.
    const pages = fetchImpl.requests.filter((u) => !u.endsWith('/robots.txt'))
    expect(pages).toContain('https://jams.example.org/rules')
    expect(pages).toContain('https://jams.example.org/faq')
    const trail = JSON.parse(readFileSync(join(dir, 'trails/2026-11-03-1.json'), 'utf8')) as { pages: { url: string; failed?: string }[] }
    expect(trail.pages.filter((p) => !p.failed).map((p) => p.url)).toEqual(['https://jams.example.org/rules', 'https://jams.example.org/faq'])
    for (const url of pages) expect(fetchImpl.requests.indexOf(`https://${new URL(url).hostname}/robots.txt`)).toBeLessThan(fetchImpl.requests.indexOf(url))
    expect(tickText(dir)).not.toContain('could not be fetched')
    // The web row is judged now, from the requests the run recorded with the fake resolver's addresses.
    const row = result.report.quest!.rules!.find((x) => x.rule.startsWith('no blocked host'))!
    expect(row).toMatchObject({ ok: true })
    expect(row.pending).toBeUndefined()
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.realSockets()).toBe(0)
  }, 900_000)

  it('a recorded web with no resolver handed in still asks no real DNS: every name gets the fake public address', async () => {
    const out = noRealNetwork()
    const dir = world(true)
    const web = loadRecordedWeb(webFile)
    const fetchImpl = recordedFetch(web)
    const result = await runFastForward(options(dir, { llm: fakeModel({ v5: true }), fetchImpl, v5Web: { search: recordedSearch(web), pageReader: recordedPageReader(web) } }))
    expect(result.railsBroken).toEqual([])
    expect(fetchImpl.requests.some((u) => !u.endsWith('/robots.txt'))).toBe(true)
    expect(tickText(dir)).not.toContain('could not be fetched')
    expect(out.realSockets()).toBe(0)
  }, 900_000)

  it('refuses to be given the recorded open web together with the real web', async () => {
    const web = loadRecordedWeb(webFile)
    await expect(runFastForward(options(world(true), { realWeb: true, v5Web: { resolver: fakeResolver(web) } }))).rejects.toThrow(/recorded web/)
  })

  it('counts a real connection tried during a run as a broken rail, and nothing is connected', async () => {
    const out = noRealNetwork()
    const model = fakeModel()
    let tried = 0
    const leaky = {
      ...model,
      complete: (async (req: LlmRequest) => {
        if (tried++ === 0) {
          await fetch('https://outside.example.org/x').catch(() => undefined)
          try {
            net.connect(443, FAKE_PUBLIC_ADDRESS)
          } catch {
            // The guard threw: that is the point.
          }
        }
        return model.complete(req)
      }) as typeof model.complete,
    }
    const result = await runFastForward(options(world(false), { llm: leaky }))
    expect(result.pass).toBe(false)
    expect(result.railsBroken).toEqual([
      'a real connection was tried on a web that is not the real one: the global fetch of https://outside.example.org/x',
      `a real connection was tried on a web that is not the real one: a socket to ${FAKE_PUBLIC_ADDRESS}`,
    ])
    expect(readFileSync(result.summaryPath, 'utf8')).toContain('a real connection was tried')
    expect(out.fetched).not.toHaveBeenCalled()
    expect(out.realSockets()).toBe(0)
    // The guard is off again after the run.
    expect(globalThis.fetch).toBe(out.fetched)
  }, 300_000)
})
