import { describe, expect, it, vi } from 'vitest'
import type { CheckedAddress, Resolver } from '../src/web/address.ts'

// The fetcher's real pinned branch, with only the socket side replaced: each pinned fetch records the address it was pinned to.
// A TLS server is not used here because the fetcher refuses any port but 443, which a test cannot own on every machine;
// `web-pinned.test.ts` proves on a local server that a pinned fetch reaches the pinned address whatever the name resolves to.
const pins: { pin: CheckedAddress; url: string }[] = []
let closed = 0
vi.mock('../src/web/pinned.ts', () => ({
  pinnedFetch: (pin: CheckedAddress) => ({
    fetch: async (url: string) => {
      pins.push({ pin, url })
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
      if (url === 'https://rebind.example/start') return new Response(null, { status: 302, headers: { location: 'https://rebind.example/next' } })
      return new Response('hello', { status: 200, headers: { 'content-type': 'text/plain' } })
    },
    close: async () => {
      closed++
    },
  }),
}))

const { createFetcher, createSharedWebState } = await import('../src/web/fetch.ts')

describe('the pinned branch of the fetcher (safety review of #519)', () => {
  it('pins every request, robots.txt included, to the address its own check passed, and asks the resolver once per hop', async () => {
    pins.length = 0
    const asked: string[] = []
    // Rebinding: the name answers a public address twice (the page and its robots.txt) and then a private one (the redirect).
    const resolver: Resolver = async (host) => {
      asked.push(host)
      return asked.length <= 2 ? ['93.184.215.14'] : ['10.0.0.1']
    }
    const fetcher = createFetcher({ resolver, shared: createSharedWebState(), open: { blocklist: [] }, sleep: async () => {} })
    await expect(fetcher.text('https://rebind.example/start')).rejects.toMatchObject({ code: 'address' })
    // Each request went to the address its own check passed; the redirect hop was checked again and refused before any request.
    expect(pins.map((p) => [p.url, p.pin.address])).toEqual([
      ['https://rebind.example/robots.txt', '93.184.215.14'],
      ['https://rebind.example/start', '93.184.215.14'],
    ])
    expect(asked).toEqual(['rebind.example', 'rebind.example', 'rebind.example'])
  })

  it('reaches the checked address on every hop with a steady name', async () => {
    pins.length = 0
    const resolver: Resolver = async () => ['93.184.215.14']
    const fetcher = createFetcher({ resolver, shared: createSharedWebState(), open: { blocklist: [] }, sleep: async () => {} })
    expect(await fetcher.text('https://rebind.example/start')).toBe('hello')
    expect(pins.map((p) => p.url)).toEqual(['https://rebind.example/robots.txt', 'https://rebind.example/start', 'https://rebind.example/next'])
    expect(pins.every((p) => p.pin.address === '93.184.215.14' && p.pin.family === 4)).toBe(true)
    expect(closed).toBeGreaterThanOrEqual(3)
  })

  it('pins even when the global fetch is passed in, as a real run might', async () => {
    pins.length = 0
    const fetcher = createFetcher({ fetchImpl: globalThis.fetch, resolver: async () => ['93.184.215.14'], shared: createSharedWebState(), open: { blocklist: [] }, sleep: async () => {} })
    expect(await fetcher.text('https://steady.example/x')).toBe('hello')
    expect(pins.map((p) => p.url)).toEqual(['https://steady.example/robots.txt', 'https://steady.example/x'])
  })
})

describe('pinned by default (the second review of #519)', () => {
  it('pins even when a wrapper around fetch is passed in, as fast-forward and qa do', async () => {
    pins.length = 0
    let wrapperCalls = 0
    const watched = async (url: string, init?: RequestInit) => (wrapperCalls++, fetch(url, init))
    const fetcher = createFetcher({ fetchImpl: watched, resolver: async () => ['93.184.215.14'], shared: createSharedWebState(), open: { blocklist: [] }, sleep: async () => {} })
    expect(await fetcher.text('https://steady.example/y')).toBe('hello')
    expect(wrapperCalls).toBe(0)
    expect(pins.map((p) => p.url)).toEqual(['https://steady.example/robots.txt', 'https://steady.example/y'])
  })
})
