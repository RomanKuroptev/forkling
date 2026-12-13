import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The day file's rename, made to fail as a Windows virus scanner or indexer can make it fail for a moment.
const fs = vi.hoisted(() => ({ failures: 0, code: 'EPERM', calls: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      fs.calls++
      if (fs.failures > 0) {
        fs.failures--
        throw Object.assign(new Error('busy'), { code: fs.code })
      }
      real.renameSync(from, to)
    },
  }
})

const { RENAME_WAITS_MS, resetSearchOff, runSearch, searchesLeft } = await import('../src/web/search.ts')

const NOW = Date.parse('2026-12-08T10:00:00Z')
const usage = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 5, searches: 1 }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'search-rename-'))
  resetSearchOff()
  fs.failures = 0
  fs.code = 'EPERM'
  fs.calls = 0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("the day file's rename", () => {
  it('is tried again after a short wait when the file is busy for a moment', async () => {
    fs.failures = 2
    const source = vi.fn(async () => ({ results: [], searches: 1, usage }))
    const started = performance.now()
    const got = await runSearch({ dir, now: NOW, query: 'pigments', source })
    expect(got.kind).toBe('ok')
    expect(source).toHaveBeenCalledTimes(1)
    // Two failed tries waited the first two waits before the third went through.
    expect(performance.now() - started).toBeGreaterThanOrEqual(RENAME_WAITS_MS[0]! + RENAME_WAITS_MS[1]! - 5)
    expect(searchesLeft(dir, NOW)).toBe(19)
  })

  it('fails closed when the file stays busy: no search is made', async () => {
    fs.failures = 100
    const source = vi.fn(async () => ({ results: [], searches: 1, usage }))
    const got = await runSearch({ dir, now: NOW, query: 'pigments', source })
    expect(got).toEqual({ kind: 'uncounted', query: 'pigments' })
    expect(source).not.toHaveBeenCalled()
    expect(fs.calls).toBe(RENAME_WAITS_MS.length + 1)
  })

  it('is not tried again for an error that is not a brief lock', async () => {
    fs.failures = 1
    fs.code = 'ENOSPC'
    const source = vi.fn(async () => ({ results: [], searches: 1, usage }))
    expect((await runSearch({ dir, now: NOW, query: 'pigments', source })).kind).toBe('uncounted')
    expect(fs.calls).toBe(1)
    expect(source).not.toHaveBeenCalled()
  })
})
