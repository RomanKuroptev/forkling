import { describe, expect, it } from 'vitest'
import { Act, sendableOf } from '../src/index.ts'

const act = {
  id: 'jam-1',
  proposal: 'jam',
  adapter: 'fake',
  targets: [{ place: 'p', text: 'hi' }],
  files: ['projects/t/index.html'],
  link: null,
  sha256: 'a'.repeat(64),
  state: 'drafted',
  issue: null,
  results: [],
}

describe("lane C's optional act fields", () => {
  it('reads an act without them, as before', () => {
    expect(Act.parse(act)).not.toHaveProperty('checkedSha')
  })

  it('takes checkedSha as 64 hex characters only', () => {
    expect(Act.safeParse({ ...act, checkedSha: 'b'.repeat(64) }).success).toBe(true)
    expect(Act.safeParse({ ...act, checkedSha: 'xyz' }).success).toBe(false)
  })

  it('takes up to three tries, as times', () => {
    const at = '2026-12-10T10:00:00.000Z'
    expect(Act.safeParse({ ...act, checkTries: [at, at, at] }).success).toBe(true)
    expect(Act.safeParse({ ...act, checkTries: [at, at, at, at] }).success).toBe(false)
    expect(Act.safeParse({ ...act, checkTries: ['yesterday'] }).success).toBe(false)
  })

  it('takes up to three open tries, as times', () => {
    const at = '2026-12-10T10:00:00.000Z'
    expect(Act.safeParse({ ...act, openTries: [at, at, at] }).success).toBe(true)
    expect(Act.safeParse({ ...act, openTries: [at, at, at, at] }).success).toBe(false)
    expect(Act.safeParse({ ...act, openTries: ['yesterday'] }).success).toBe(false)
  })

  it('takes sendingAt and reason', () => {
    expect(Act.safeParse({ ...act, sendingAt: '2026-12-10T10:00:00.000Z', reason: 'Roman said no' }).success).toBe(true)
    expect(Act.safeParse({ ...act, reason: 'x'.repeat(141) }).success).toBe(false)
  })

  it('gives an adapter only the sendable fields', () => {
    expect(Object.keys(sendableOf(Act.parse({ ...act, checkedSha: 'b'.repeat(64), issue: 4 }))).sort()).toEqual(['adapter', 'files', 'id', 'link', 'proposal', 'targets'])
  })
})
