import { describe, expect, it } from 'vitest'
import { DEFAULT_OWNER_NAME, Forkling, ownerNameOf } from '../src/index.ts'

/** Lane D's additive field (decided 16.13): the owner's first name, the one setting the site's own lines read. */
const forkling = { name: 'Merge', species: 'cat', position: [0, 0, 0], intention: { type: 'sit', startedAt: '2026-12-14T10:00:00Z', seed: 1, reason: 'Resting.' }, lastTickAt: '2026-12-14T10:00:00Z', timezone: 'Europe/Stockholm' }

describe('forkling.json: ownerName', () => {
  it('a file without it still reads, and the name is then the one the engine already uses', () => {
    const f = Forkling.parse(forkling)
    expect(f.ownerName).toBeUndefined()
    expect(ownerNameOf(f)).toBe(DEFAULT_OWNER_NAME)
    expect(DEFAULT_OWNER_NAME).toBe('Roman')
  })
  it('takes one first name and gives it back', () => {
    expect(ownerNameOf(Forkling.parse({ ...forkling, ownerName: 'Anna' }))).toBe('Anna')
    expect(ownerNameOf(Forkling.parse({ ...forkling, ownerName: 'Zoë' }))).toBe('Zoë')
    expect(Forkling.safeParse({ ...forkling, ownerName: 'Jean-Luc' }).success).toBe(true)
  })
  it('refuses anything that could be a full name, an address or markup', () => {
    for (const bad of ['Anna Example', 'anna@example.org', '<b>Anna</b>', '', 'A'.repeat(31), 'Anna_Example', 'Anna.Example']) expect(Forkling.safeParse({ ...forkling, ownerName: bad }).success, bad).toBe(false)
  })
})
