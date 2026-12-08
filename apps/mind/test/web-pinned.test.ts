import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pinnedFetch, pinnedLookup } from '../src/web/pinned.ts'

describe('pinnedLookup (decided 7.2)', () => {
  it('answers with the checked address only, in both forms Node asks for', () => {
    const lookup = pinnedLookup({ address: '93.184.215.14', family: 4 }) as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void
    const one: unknown[] = []
    lookup('anything.example', {}, (...a) => one.push(...a))
    expect(one).toEqual([null, '93.184.215.14', 4])
    const all: unknown[] = []
    lookup('anything.example', { all: true }, (...a) => all.push(...a))
    expect(all).toEqual([null, [{ address: '93.184.215.14', family: 4 }]])
  })
})

describe('pinnedFetch', () => {
  let server: Server
  let port = 0
  const hosts: string[] = []
  beforeAll(async () => {
    server = createServer((req, res) => {
      hosts.push(req.headers.host ?? '')
      res.end('pinned')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  it('connects to the pinned address whatever the name resolves to, and still sends the name', async () => {
    // `.invalid` never resolves; the connection reaches the local server only because the lookup is pinned.
    const pinned = pinnedFetch({ address: '127.0.0.1', family: 4 })
    try {
      const res = await pinned.fetch(`http://never-resolves.invalid:${port}/x`, { method: 'GET', redirect: 'manual' })
      expect(await res.text()).toBe('pinned')
      expect(hosts.at(-1)).toBe(`never-resolves.invalid:${port}`)
    } finally {
      await pinned.close()
    }
  })
})
