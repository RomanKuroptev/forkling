import { describe, expect, it } from 'vitest'
import { SpeciesPack } from '@forkling/schema'
import catSpecies from '@forkling/species-cat/species.json'
import { loadFixtureWorld } from '../src/world/fixtureWorld.ts'

const pack = SpeciesPack.parse(catSpecies)

describe('the fixture world (?world=local&fixture=10)', () => {
  it('is a loaded world of the asked number of places, with Home first, and a cat to watch', () => {
    const world = loadFixtureWorld(10, pack)
    expect(world.places).toHaveLength(10)
    expect(world.places.map((p) => p.id)).toContain('home')
    expect(world.forkling.species).toBe('cat')
    expect(world.pack).toBe(pack)
  })
  it('has one place closed, a third one (never Home or the Workshop), so the boarded door can be seen', () => {
    const closed = loadFixtureWorld(10, pack).places.filter((p) => p.state.closed)
    expect(closed).toHaveLength(1)
    expect(['home', 'workshop']).not.toContain(closed[0]!.id)
    expect(closed[0]!.state.closed!.reason.length).toBeGreaterThan(0)
    expect(loadFixtureWorld(2, pack).places.some((p) => p.state.closed)).toBe(false)
  })
  it("gives the cat a wander step in progress, so it is reading at Home's desk, on the fixture's own clock", () => {
    const at = Date.parse('2026-12-20T12:00:00Z')
    const world = loadFixtureWorld(10, pack, at)
    expect(world.goals.today?.steps[0]).toMatchObject({ verb: 'wander' })
    expect(world.goals.now).toMatchObject({ index: 0, startedAt: '2026-12-20T12:00:00.000Z' })
    expect(Date.parse(world.goals.now!.until)).toBeGreaterThan(at)
    expect(world.forkling.intention.type).toBe('mind_read')
    expect(Number.isFinite(Date.parse(world.forkling.lastTickAt))).toBe(true)
  })
  it('is the same every time, and bounded by what a world may have', () => {
    const at = Date.parse('2026-12-20T12:00:00Z')
    expect(JSON.stringify(loadFixtureWorld(10, pack, at).places)).toBe(JSON.stringify(loadFixtureWorld(10, pack, at).places))
    expect(loadFixtureWorld(500, pack).places).toHaveLength(64)
    expect(loadFixtureWorld(0, pack).places.length).toBeGreaterThanOrEqual(2)
  })
})

describe('the fixture world with ?dayOne', () => {
  it('has no dayOne by default, and a local date with the option', () => {
    expect(loadFixtureWorld(4, pack).forkling.dayOne).toBeUndefined()
    expect(loadFixtureWorld(4, pack, Date.parse('2026-12-20T12:00:00Z'), { dayOne: true }).forkling.dayOne).toBe('2026-12-20')
  })
})
