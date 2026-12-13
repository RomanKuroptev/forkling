import { describe, expect, it } from 'vitest'
import { renameOver, RENAME_WAITS_MS } from '../src/proposals/rename.ts'

const fail = (code: string) => Object.assign(new Error(code), { code })

describe('renameOver (a rename Windows refuses for a moment)', () => {
  it('tries again after 20, 40, 80 and 160 ms on EPERM, EBUSY or EACCES, then goes through', () => {
    expect(RENAME_WAITS_MS).toEqual([20, 40, 80, 160])
    const at: number[] = []
    const codes = ['EPERM', 'EBUSY', 'EACCES', 'EPERM']
    const start = Date.now()
    renameOver('a', 'b', () => {
      at.push(Date.now() - start)
      const code = codes.shift()
      if (code) throw fail(code)
    })
    expect(at).toHaveLength(5)
    // Each try waits at least its step (the clock may run a little late, never early).
    expect(at[4]! - at[0]!).toBeGreaterThanOrEqual(295)
  })

  it('throws after the fourth wait, and at once on any other error', () => {
    let tries = 0
    expect(() => renameOver('a', 'b', () => (tries++, (() => { throw fail('EBUSY') })()))).toThrow('EBUSY')
    expect(tries).toBe(5)
    tries = 0
    expect(() => renameOver('a', 'b', () => (tries++, (() => { throw fail('ENOENT') })()))).toThrow('ENOENT')
    expect(tries).toBe(1)
  })
})
