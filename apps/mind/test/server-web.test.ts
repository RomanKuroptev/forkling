import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LlmClient, SearchRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { staticResolver } from '../src/web/address.ts'
import { createSharedWebState, type FetchImpl } from '../src/web/fetch.ts'
import { checkLookup, LOOKUP_FAILED, serverWeb, serverWebHealth, type ServerWeb } from '../src/web/server-web.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * The server's open web (spec v5 2.1 and 2.2, decided 7 and 17): what `serve.ts` adds to the loop's deps. Nothing at all while v5 is
 * off; under v5 the open web, the search and the page reader only when the server's own addresses are set, failing closed otherwise.
 * No real network: the resolver and the fetch are fakes, and the unpinned path is the tests' own option.
 */

const cat = loadSpecies('cat')
const usage = { input: 600, cacheRead: 0, cacheWrite: 0, output: 20, searches: 1 }
const ENV = { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7, 2a02:c207::7' }
/** A machine with no network interfaces: only the variable counts. */
const none = () => ({})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'server-web-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** mind/state.json as the sample world has it (an empty object when there is none). */
const stateOnDisk = (): { pausedHosts?: Record<string, string> } => {
  const full = join(dir, 'mind/state.json')
  return existsSync(full) ? (JSON.parse(readFileSync(full, 'utf8')) as { pausedHosts?: Record<string, string> }) : {}
}
const setConfig = (config: unknown) => {
  mkdirSync(join(dir, 'mind'), { recursive: true })
  writeFileSync(join(dir, 'mind/config.json'), JSON.stringify(config))
}
const searchingModel = () => {
  const requests: SearchRequest[] = []
  const llm = {
    async complete() {
      throw new Error('not in this test')
    },
    async search(req: SearchRequest) {
      requests.push(req)
      return { hits: [{ url: 'https://example.org/a', title: 'A page', pageAge: null, cited: null }], errors: [], queries: ['pigments'], usage, stopReason: 'end_turn' }
    },
  } as unknown as LlmClient
  return { llm, requests }
}
/** A fake web for the open path: a resolver that knows three hosts, and pages that record every request that reached it. */
const fakeWeb = () => {
  const requested: string[] = []
  const fetchImpl: FetchImpl = async (url) => {
    requested.push(url)
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
    return new Response(`<html><head><title>Pigments</title></head><body><p>${'Ochre is an earth pigment used for a very long time. '.repeat(20)}</p></body></html>`, { headers: { 'content-type': 'text/html' } })
  }
  const resolver = staticResolver({ 'example.org': ['93.184.216.34'], 'inside.example': ['10.0.0.7'], 'self.example': ['203.0.114.7'] })
  return { requested, base: { fetchImpl, resolver, unpinnedForTests: true as const, shared: createSharedWebState(), sleep: async () => {} } }
}

describe('with v5 off, the server adds nothing', () => {
  it.each([['no config file', null], ['v5 off', { v5: { on: false } }]])('%s: no deps at all and no warning, whatever the environment says', (_name, config) => {
    if (config) setConfig(config)
    else rmSync(join(dir, 'mind/config.json'), { force: true })
    const { llm } = searchingModel()
    const got = serverWeb({ dir, interfaces: none, env: ENV, llm, base: {} })
    expect(got.deps).toEqual({})
    expect(Object.keys(got.deps)).toHaveLength(0)
    expect(got.warnings).toEqual([])
    expect(serverWebHealth(dir, got)).toEqual([])
  })
})

describe('with v5 on', () => {
  beforeEach(() => setConfig({ v5: { on: true } }))

  it("fails closed without the server's own addresses: no open web, no search, no page reader, and a warning", () => {
    const { llm } = searchingModel()
    for (const env of [{}, { FORKLING_PUBLIC_ADDRESSES: '' }, { FORKLING_PUBLIC_ADDRESSES: ' , ' }]) {
      const got = serverWeb({ dir, interfaces: none, env, llm, base: {} })
      expect(got.deps).toEqual({})
      expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES is not set'])
      expect(serverWebHealth(dir, got)).toEqual(got.warnings)
    }
  })

  it('fails closed when an entry is not an address, rather than dropping it', () => {
    const { llm } = searchingModel()
    const got = serverWeb({ dir, interfaces: none, env: { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7, my-server' }, llm, base: {} })
    expect(got.deps).toEqual({})
    expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not an IP address'])
  })

  // The review of #584: an entry that is an address but not the server's public one is as bad as a host name.
  it.each([
    ['a loopback address', '127.0.0.1'],
    ['the unspecified address', '0.0.0.0'],
    ['a private address', '10.0.0.7'],
    ['an IPv4-mapped IPv6 address', '::ffff:203.0.114.7'],
    ['an IPv6 address with a zone id', 'fe80::1%eth0'],
    ['a public IPv6 address with a zone id', '2a02:c207::7%eth0'],
    ['a link-local IPv6 address', 'fe80::1'],
    ['the IPv6 loopback', '::1'],
    ['a good address with a bad one', '203.0.114.7, 127.0.0.1'],
  ])('fails closed on %s alone or among others (%s)', (_name, value) => {
    const { llm } = searchingModel()
    const got = serverWeb({ dir, interfaces: none, env: { FORKLING_PUBLIC_ADDRESSES: value }, llm, base: {} })
    expect(got.deps).toEqual({})
    expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not a public IP address'])
    expect(got.warnings.join(' ')).not.toContain(value.split(',')[0]!.trim())
  })

  it('takes an address in capitals as the same address', () => {
    const got = serverWeb({ dir, interfaces: none, env: { FORKLING_PUBLIC_ADDRESSES: '2A02:C207::7' }, llm: null, base: {} })
    expect(got.deps.openWeb?.selfAddresses).toEqual(['2a02:c207::7'])
  })

  it("only the IPv4 set: the machine's public IPv6 is refused too, and /health says the variable lacks a family (never the address)", async () => {
    const interfaces = () => ({
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }, { address: '::1', family: 'IPv6', internal: true }],
      eth0: [
        { address: '203.0.114.7', family: 'IPv4', internal: false },
        { address: '2a02:c207::7', family: 'IPv6', internal: false },
        { address: 'fe80::1', family: 'IPv6', internal: false, scopeid: 2 },
      ],
    })
    const web = fakeWeb()
    const got = serverWeb({ dir, interfaces, env: { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7' }, llm: null, base: web.base })
    expect(got.deps.openWeb?.selfAddresses).toEqual(['203.0.114.7', '2a02:c207::7'])
    expect(got.warnings).toEqual(['search is off: there is no model', 'FORKLING_PUBLIC_ADDRESSES has no IPv6 address, but this machine has a public one (it is refused all the same)'])
    expect(serverWebHealth(dir, got).join(' ')).not.toMatch(/2a02|203\.0/)
    // The wander fetcher refuses a host that resolves to the machine's IPv6, before any request.
    const t = createTick(dir, { now: new Date('2026-12-11T09:00:00.000Z'), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: web.base, ...got.deps })
    web.base.resolver = staticResolver({ 'self6.example': ['2a02:c207:0:0:0:0:0:7'] })
    const t6 = createTick(dir, { now: new Date('2026-12-11T09:00:00.000Z'), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: web.base, ...got.deps })
    expect(t.fetcher?.open).toBeDefined()
    await expect(t6.fetcher!.text('https://self6.example/')).rejects.toThrow()
    expect(await got.deps.pageReader!.readFull('https://self6.example/x')).toEqual({ ok: false, error: 'could not read: the address is not a public one' })
    expect(web.requested).toEqual([])
  })

  it('only the IPv6 set while the machine has a public IPv4: the same line for IPv4', () => {
    const interfaces = () => ({ eth0: [{ address: '203.0.114.7', family: 'IPv4', internal: false }] })
    const got = serverWeb({ dir, interfaces, env: { FORKLING_PUBLIC_ADDRESSES: '2a02:c207::7' }, llm: null, base: {} })
    expect(got.deps.openWeb?.selfAddresses).toEqual(['2a02:c207::7', '203.0.114.7'])
    expect(got.warnings).toContain('FORKLING_PUBLIC_ADDRESSES has no IPv4 address, but this machine has a public one (it is refused all the same)')
  })

  it('behind NAT (no public address on any interface): the variable alone, and no family line', () => {
    const interfaces = () => ({ eth0: [{ address: '10.0.0.5', family: 'IPv4', internal: false }, { address: 'fe80::5', family: 'IPv6', internal: false }] })
    const got = serverWeb({ dir, interfaces, env: { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7' }, llm: null, base: {} })
    expect(got.deps.openWeb?.selfAddresses).toEqual(['203.0.114.7'])
    expect(got.warnings).toEqual(['search is off: there is no model'])
  })

  it('the variable stays required even when an interface has a public address', () => {
    const interfaces = () => ({ eth0: [{ address: '203.0.114.7', family: 'IPv4', internal: false }] })
    const got = serverWeb({ dir, interfaces, env: {}, llm: null, base: {} })
    expect(got.deps).toEqual({})
    expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES is not set'])
  })

  it('wires the open web, the search and the page reader when the addresses are set', () => {
    const { llm } = searchingModel()
    const got = serverWeb({ dir, interfaces: none, env: ENV, llm, base: {} })
    expect(got.deps.openWeb?.selfAddresses).toEqual(['203.0.114.7', '2a02:c207::7'])
    expect(typeof got.deps.search).toBe('function')
    expect(typeof got.deps.pageReader?.readFull).toBe('function')
    expect(got.warnings).toEqual([])
  })

  it('has no search without a model, and says so; the open web and the page reader stay', () => {
    const got = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: {} })
    expect(got.deps.search).toBeUndefined()
    expect(got.deps.openWeb).toBeDefined()
    expect(got.deps.pageReader).toBeDefined()
    expect(got.warnings).toEqual(['search is off: there is no model'])
  })

  it("the search is lane A's search call on the server's model (the tick books it; Roman's hosts are filtered by code in runSearch)", async () => {
    const { llm, requests } = searchingModel()
    const { search } = serverWeb({ dir, interfaces: none, env: ENV, llm, base: {} }).deps
    const got = await search!('pigments')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ kind: 'search', model: 'claude-haiku-5-5', maxUses: 1 })
    expect(requests[0]!.blockedDomains).toContain('reddit.com')
    expect(got).toMatchObject({ searches: 1, usage, results: [{ url: 'https://example.org/a' }] })
  })

  it('the page reader reads a public page through the open rules', async () => {
    const web = fakeWeb()
    const { pageReader } = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: web.base }).deps
    const got = await pageReader!.readFull('https://example.org/ochre?utm_source=x')
    expect(got).toMatchObject({ ok: true, finalUrl: 'https://example.org/ochre' })
    expect(got.ok && got.text).toContain('Ochre is an earth pigment')
  })

  it("refuses a private address, the server's own address and a blocked host, before any request", async () => {
    const web = fakeWeb()
    setConfig({ v5: { on: true }, blocklist: ['example.org'] })
    const { pageReader } = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: web.base }).deps
    expect(await pageReader!.readFull('https://inside.example/x')).toEqual({ ok: false, error: 'could not read: the address is not a public one' })
    expect(await pageReader!.readFull('https://self.example/x')).toEqual({ ok: false, error: 'could not read: the address is not a public one' })
    expect(await pageReader!.readFull('https://example.org/x')).toEqual({ ok: false, error: 'could not read: the address may not be read' })
    expect(web.requested).toEqual([])
  })

  it('the page reader reads nothing once v5 is switched off, without a restart', async () => {
    const web = fakeWeb()
    const { pageReader } = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: web.base }).deps
    setConfig({ v5: { on: false } })
    expect(await pageReader!.readFull('https://example.org/ochre')).toEqual({ ok: false, error: 'could not read: the open web is off' })
    expect(web.requested).toEqual([])
  })

  it('the page reader leaves alone a host the tick has paused (mind/state.json), without a request', async () => {
    const web = fakeWeb()
    writeFileSync(join(dir, 'mind/state.json'), JSON.stringify({ ...stateOnDisk(), pausedHosts: { 'example.org': '2099-01-01T00:00:00.000Z' } }))
    const { pageReader } = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: web.base }).deps
    expect(await pageReader!.readFull('https://example.org/ochre')).toEqual({ ok: false, error: 'could not read: the site asked me to wait' })
    expect(web.requested).toEqual([])
  })

  it('a host that answers the page reader 429 is paused for the reader and for the next tick, which saves it', async () => {
    const web = fakeWeb()
    const inner = web.base.fetchImpl
    web.base.fetchImpl = async (url, init) => (url.includes('/busy') ? (web.requested.push(url), new Response('slow down', { status: 429 })) : inner(url, init))
    const got = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: web.base })
    expect((await got.deps.pageReader!.readFull('https://example.org/busy')).ok).toBe(false)
    const asked = web.requested.length
    expect(await got.deps.pageReader!.readFull('https://example.org/ochre')).toEqual({ ok: false, error: 'could not read: the site asked me to wait' })
    expect(web.requested.length).toBe(asked)
    expect(Object.keys(got.deps.openWeb!.pauses!())).toEqual(['example.org'])
    const t = createTick(dir, { now: new Date(), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: web.base, ...got.deps })
    expect(Object.keys(t.mind.pausedHosts)).toContain('example.org')
    expect(Object.keys(t.fetcher!.pausedHosts())).toContain('example.org')
  })

  it("with v5 off, the reader's pauses are not merged into the tick", async () => {
    const t = createTick(dir, { now: new Date(), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: {}, openWeb: { selfAddresses: ['203.0.114.7'], pauses: () => ({ 'example.org': '2099-01-01T00:00:00.000Z' }) } }) // v5 on here
    expect(Object.keys(t.mind.pausedHosts)).toContain('example.org')
    setConfig({ v5: { on: false } })
    const off = createTick(dir, { now: new Date(), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: {}, openWeb: { selfAddresses: ['203.0.114.7'], pauses: () => ({ 'example.org': '2099-01-01T00:00:00.000Z' }) } })
    expect(off.mind.pausedHosts).toEqual(stateOnDisk().pausedHosts ?? {})
  })

  it('/health warns when v5 was switched on after the server started', () => {
    setConfig({ v5: { on: false } })
    const atStart = serverWeb({ dir, interfaces: none, env: ENV, llm: null, base: {} })
    expect(serverWebHealth(dir, atStart)).toEqual([])
    setConfig({ v5: { on: true } })
    expect(serverWebHealth(dir, atStart)).toEqual(['the open web is off until the server restarts: v5.on was set after it started'])
  })
})

describe("the tick's fetcher gets the open web only while this tick's config has v5 on", () => {
  const deps = (over: Record<string, unknown> = {}) => ({ now: new Date('2026-12-11T09:00:00.000Z'), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, web: {}, ...over })

  it('v5 on: open, with the blocklist read this tick', () => {
    setConfig({ v5: { on: true }, blocklist: ['pigment-shop.example'] })
    const t = createTick(dir, deps({ openWeb: { selfAddresses: ['203.0.114.7'] } }))
    expect(t.fetcher?.open).toEqual({ selfAddresses: ['203.0.114.7'], blocklist: ['pigment-shop.example'] })
  })

  it('v5 off: the allowlist fetcher, even when the server started with v5 on', () => {
    setConfig({ v5: { on: false } })
    const t = createTick(dir, deps({ openWeb: { selfAddresses: ['203.0.114.7'] } }))
    expect(t.fetcher).not.toBeNull()
    expect(t.fetcher?.open).toBeUndefined()
  })

  it('without openWeb (the Actions tick, or v5 off at start): the allowlist fetcher, as before', () => {
    setConfig({ v5: { on: true } })
    const t = createTick(dir, deps())
    expect(t.fetcher?.open).toBeUndefined()
  })
})

vi.setConfig({ testTimeout: 20_000 })

describe('the lookup check at start', () => {
  const on = (): ServerWeb => ({ deps: { openWeb: {} } as ServerWeb['deps'], warnings: [], v5AtStart: true })
  it('adds nothing when a public name resolves', async () => {
    const web = on()
    await checkLookup(web, staticResolver({ 'example.com': ['93.184.216.34'] }))
    expect(web.warnings).toEqual([])
  })
  it('adds one line for the log and /health when the lookup fails', async () => {
    const web = on()
    await checkLookup(web, async () => {
      throw new Error('did not resolve')
    })
    expect(web.warnings).toEqual([LOOKUP_FAILED])
  })
  it('does not look anything up while the open web is off', async () => {
    const web: ServerWeb = { deps: {}, warnings: ['x'], v5AtStart: true }
    let asked = 0
    await checkLookup(web, async () => {
      asked += 1
      throw new Error('no')
    })
    expect(asked).toBe(0)
    expect(web.warnings).toEqual(['x'])
  })
})
