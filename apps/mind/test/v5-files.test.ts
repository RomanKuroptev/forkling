import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Act, Audience, FieldNote, Hints, Powers, Proposal, ProposalCheck, SearchDay, WaysMap } from '@forkling/schema'
import { readActs, readAudience, readFieldNotes, readHints, readPowers, readProposalCheck, readProposals, readSearchDay, readWays, V5_PATHS } from '../src/world.ts'
import { writeAct, writeAudience, writeFieldNote, writeHints, writePowers, writeProposal, writeProposalCheck, writeSearchDay, writeWays } from '../src/tick/write.ts'

const AT = '2026-12-08T10:00:00+01:00'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-files-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('the v5 files, read and written (decided 3 to 7, 13.5)', () => {
  it('a world without them reads as empty', () => {
    expect(readProposals(dir)).toEqual([])
    expect(readProposalCheck(dir, 'x')).toBeNull()
    expect(readActs(dir)).toEqual([])
    expect(readPowers(dir)).toEqual([])
    expect(readWays(dir)).toBeNull()
    expect(readFieldNotes(dir)).toEqual([])
    expect(readHints(dir)).toEqual([])
    expect(readSearchDay(dir, '2026-12-08')).toBeNull()
    expect(readAudience(dir)).toEqual({ weeks: [] })
  })

  it('writes each file where the readers find it, and a second write of the same is no change', () => {
    const p = Proposal.parse({ id: 'jam', title: 'A jam', want: 'w', need: 'n', risk: 'r', measure: 'm', facts: [{ claim: 'c', url: 'https://example.org/', quote: 'the words on the page', main: true }], state: 'draft', createdAt: AT })
    expect(writeProposal(dir, p)).toBe(true)
    expect(writeProposal(dir, p)).toBe(false)
    expect(readProposals(dir)).toEqual([p])
    const check = ProposalCheck.parse({ proposal: 'jam', checkedAt: AT, facts: [{ url: 'https://example.org/', found: true, readError: null }], review: null })
    writeProposalCheck(dir, check)
    expect(readProposalCheck(dir, 'jam')).toEqual(check)
    expect(readProposals(dir)).toEqual([p])
    const act = Act.parse({ id: 'post', proposal: 'jam', adapter: 'fake', targets: [{ place: 'fake', text: 'hi' }], sha256: 'b'.repeat(64), state: 'drafted' })
    writeAct(dir, act)
    expect(readActs(dir)).toEqual([act])
    const powers = Powers.parse([{ adapter: 'fake', proposal: 'jam', grantedAt: AT, state: 'trial' }])
    writePowers(dir, powers)
    expect(readPowers(dir)).toEqual(powers)
    const ways = WaysMap.parse({ writtenAt: AT, ways: [] })
    writeWays(dir, ways)
    expect(readWays(dir)).toEqual(ways)
    const note = FieldNote.parse({ id: 'n', title: 'N', from: 'jam', finding: 'f', sources: [{ url: 'https://example.org/', quote: 'the words on the page' }], state: 'checking', writtenAt: AT, body: 'Body.' })
    writeFieldNote(dir, note)
    expect(readFieldNotes(dir)).toEqual([note])
    const hints = Hints.parse([{ id: 1, at: AT, text: 'A hint.' }])
    writeHints(dir, hints)
    expect(readHints(dir)).toEqual(hints)
    const day = SearchDay.parse({ date: '2026-12-08', searches: [] })
    writeSearchDay(dir, day)
    expect(readSearchDay(dir, '2026-12-08')).toEqual(day)
    const audience = Audience.parse({ weeks: [{ week: '2026-W50', visitors: 1, returning: 0, notes: 0 }] })
    writeAudience(dir, audience)
    expect(readAudience(dir)).toEqual(audience)
  })

  it('a JSON file that does not fit is an error naming it; a front-matter file that does not fit is left out', () => {
    mkdirSync(join(dir, 'mind'), { recursive: true })
    writeFileSync(join(dir, V5_PATHS.powers), '[{"adapter":"fake"}]')
    expect(() => readPowers(dir)).toThrow(/mind\/powers\.json/)
    mkdirSync(join(dir, 'proposals'), { recursive: true })
    writeFileSync(join(dir, 'proposals/bad.md'), 'not a proposal')
    expect(readProposals(dir)).toEqual([])
  })
})
