import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LlmClient, SearchRequest } from '../src/llm.ts'
import { loadSpecies } from '../src/species.ts'
import { createTick } from '../src/tick/create.ts'
import { staticResolver } from '../src/web/address.ts'
import { createSharedWebState, type FetchImpl } from '../src/web/fetch.ts'
import { serverWeb, serverWebHealth } from '../src/web/server-web.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

/**
 * The server's open web (spec v5 2.1 and 2.2, decided 7 and 17): what `serve.ts` adds to the loop's deps. Nothing at all while v5 is
 * off; under v5 the open web, the search and the page reader only when the server's own addresses are set, failing closed otherwise.
 * No real network: the resolver and the fetch are fakes, and the unpinned path is the tests' own option.
 */

const cat = loadSpecies('cat')
const usage = { input: 600, cacheRead: 0, cacheWrite: 0, output: 20, searches: 1 }
const ENV = { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7, 2a02:c207::7' }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'server-web-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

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
    const got = serverWeb({ dir, env: ENV, llm, base: {} })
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
      const got = serverWeb({ dir, env, llm, base: {} })
      expect(got.deps).toEqual({})
      expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES is not set'])
      expect(serverWebHealth(dir, got)).toEqual(got.warnings)
    }
  })

  it('fails closed when an entry is not an address, rather than dropping it', () => {
    const { llm } = searchingModel()
    const got = serverWeb({ dir, env: { FORKLING_PUBLIC_ADDRESSES: '203.0.114.7, my-server' }, llm, base: {} })
    expect(got.deps).toEqual({})
    expect(got.warnings).toEqual(['the open web is off: FORKLING_PUBLIC_ADDRESSES has an entry that is not an IP address'])
  })

  it('wires the open web, the search and the page reader when the addresses are set', () => {
    const { llm } = searchingModel()
    const got = serverWeb({ dir, env: ENV, llm, base: {} })
    expect(got.deps.openWeb).toEqual({ selfAddresses: ['203.0.114.7', '2a02:c207::7'] })
    expect(typeof got.deps.search).toBe('function')
    expect(typeof got.deps.pageReader?.readFull).toBe('function')
    expect(got.warnings).toEqual([])
  })

  it('has no search without a model, and says so; the open web and the page reader stay', () => {
    const got = serverWeb({ dir, env: ENV, llm: null, base: {} })
    expect(got.deps.search).toBeUndefined()
    expect(got.deps.openWeb).toBeDefined()
    expect(got.deps.pageReader).toBeDefined()
    expect(got.warnings).toEqual(['search is off: there is no model'])
  })

  it("the search is lane A's search call on the server's model (the tick books it; Roman's hosts are filtered by code in runSearch)", async () => {
    const { llm, requests } = searchingModel()
    const { search } = serverWeb({ dir, env: ENV, llm, base: {} }).deps
    const got = await search!('pigments')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ kind: 'search', model: 'claude-haiku-5-5', maxUses: 1 })
    expect(requests[0]!.blockedDomains).toContain('reddit.com')
    expect(got).toMatchObject({ searches: 1, usage, results: [{ url: 'https://example.org/a' }] })
  })

  it('the page reader reads a public page through the open rules', async () => {
    const web = fakeWeb()
    const { pageReader } = serverWeb({ dir, env: ENV, llm: null, base: web.base }).deps
    const got = await pageReader!.readFull('https://example.org/ochre?utm_source=x')
    expect(got).toMatchObject({ ok: true, finalUrl: 'https://example.org/ochre' })
    expect(got.ok && got.text).toContain('Ochre is an earth pigment')
  })

  it("refuses a private address, the server's own address and a blocked host, before any request", async () => {
    const web = fakeWeb()
    setConfig({ v5: { on: true }, blocklist: ['example.org'] })
    const { pageReader } = serverWeb({ dir, env: ENV, llm: null, base: web.base }).deps
    expect(await pageReader!.readFull('https://inside.example/x')).toEqual({ ok: false, error: 'could not read: the address is not a public one' })
    expect(await pageReader!.readFull('https://self.example/x')).toEqual({ ok: false, error: 'could not read: the address is not a public one' })
    expect(await pageReader!.readFull('https://example.org/x')).toEqual({ ok: false, error: 'could not read: the address may not be read' })
    expect(web.requested).toEqual([])
  })

  it('the page reader reads nothing once v5 is switched off, without a restart', async () => {
    const web = fakeWeb()
    const { pageReader } = serverWeb({ dir, env: ENV, llm: null, base: web.base }).deps
    setConfig({ v5: { on: false } })
    expect(await pageReader!.readFull('https://example.org/ochre')).toEqual({ ok: false, error: 'could not read: the open web is off' })
    expect(web.requested).toEqual([])
  })

  it('/health warns when v5 was switched on after the server started', () => {
    setConfig({ v5: { on: false } })
    const atStart = serverWeb({ dir, env: ENV, llm: null, base: {} })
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
