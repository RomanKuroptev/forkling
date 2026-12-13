import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_BYTES, readCapped } from '../src/web/fetch.ts'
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
    // 64 MB of zeros, gzipped to about 64 KB: a decompression bomb.
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024))
    server = createServer((req, res) => {
      hosts.push(req.headers.host ?? '')
      if (req.url === '/bomb') {
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': String(bomb.length), 'content-type': 'text/html' })
        res.end(bomb)
        return
      }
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

  it('stops a gzip bomb at 2 MB after decompression, through undici', async () => {
    const pinned = pinnedFetch({ address: '127.0.0.1', family: 4 })
    try {
      const res = await pinned.fetch(`http://bomb.invalid:${port}/bomb`, { method: 'GET', redirect: 'manual' })
      const started = performance.now()
      await expect(readCapped(res, 'http://bomb.invalid/bomb')).rejects.toMatchObject({ code: 'too-big' })
      expect(performance.now() - started).toBeLessThan(2000)
      expect(MAX_BYTES).toBe(2 * 1024 * 1024)
    } finally {
      await pinned.close()
    }
  })
})
