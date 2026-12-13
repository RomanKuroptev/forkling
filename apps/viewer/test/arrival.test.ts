import { kit } from '@forkling/schema/kit'
import { bodyWorldFor, placeCentre, questBoardSpot, starterPlaces, toLandPlace } from '@forkling/sim'
import { makeFixtureWorld } from '@forkling/sim/fixture'
import { describe, expect, it } from 'vitest'
import { ARRIVAL_MAX, ARRIVAL_MIN, arrivalNear, placeAt } from '../src/player/arrival.ts'

const places = makeFixtureWorld(1, 6).places
const board = questBoardSpot(places)
const world = bodyWorldFor({ seed: 1, places, kit, questBoard: true })
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

describe('arrivalNear (spec v5 8.1)', () => {
  const merge = world.visitorSpawn

  it('stands 3 to 5 m from Merge, on open ground, facing Merge', () => {
    const a = arrivalNear({ merge, places, world, board })!
    expect(a).not.toBeNull()
    expect(dist(a, merge)).toBeGreaterThanOrEqual(ARRIVAL_MIN)
    expect(dist(a, merge)).toBeLessThanOrEqual(ARRIVAL_MAX)
    expect(placeAt(places, a)).toBeNull()
    const f = { x: a.x + Math.sin(a.yaw) * dist(a, merge), z: a.z + Math.cos(a.yaw) * dist(a, merge) }
    expect(dist(f, merge)).toBeLessThan(0.01)
  })

  it('stands in front of Merge, where its face is, when it can', () => {
    const a = arrivalNear({ merge, heading: Math.PI / 2, places, world, board })!
    // Merge faces +x: the visitor is on its +x side, so a step from Merge toward the visitor points along +x.
    expect(a.x).toBeGreaterThan(merge.x + 1)
    expect(a.pitch).toBeLessThan(0)
  })

  it('is the same every time', () => {
    expect(arrivalNear({ merge, places, world, board })).toEqual(arrivalNear({ merge, places, world, board }))
  })

  it('never stands on the quest board', () => {
    // Merge right beside the board: the cell is still off it.
    const b = board!
    const a = arrivalNear({ merge: { x: b.x + 1, z: b.z + 3 }, places, world, board })!
    expect(Math.abs(a.x - b.x) > b.size[0] / 2 + 0.5 || Math.abs(a.z - b.z) > b.size[1] / 2 + 0.5).toBe(true)
  })

  it('puts the visitor in the doorway, turned toward Merge, when Merge is inside a place', () => {
    const home = places.find((p) => p.id === 'home')!
    const [cx, cz] = placeCentre(toLandPlace(home))
    const front = cz + home.exterior.footprint[1] / 2
    const inside = { x: cx - 3, z: cz - 1 }
    const a = arrivalNear({ merge: inside, places, world, board })!
    expect(Math.abs(a.x - cx)).toBeLessThan(1.25 - 0.3) // inside the door gap, a little to the side
    expect(a.z).toBeLessThan(front)
    expect(a.z).toBeGreaterThan(front - 0.8)
    // Tilted down about 10 degrees, so a flat ceiling does not fill the frame.
    expect(a.pitch).toBeCloseTo(-(10 * Math.PI) / 180)
    // Turned toward Merge, not straight along the door's axis: forward is [sin yaw, cos yaw].
    expect(Math.sin(a.yaw)).toBeLessThan(0)
    expect(Math.cos(a.yaw)).toBeLessThan(0)
    const f = { x: a.x + Math.sin(a.yaw) * 5, z: a.z + Math.cos(a.yaw) * 5 }
    expect(Math.hypot(f.x - inside.x, f.z - inside.z)).toBeLessThan(Math.hypot(a.x - inside.x, a.z - inside.z))
  })

  it('works for a world with no places (the starter pair)', () => {
    const starter = starterPlaces()
    const w = bodyWorldFor({ seed: 1, places: starter, kit })
    expect(arrivalNear({ merge: w.visitorSpawn, places: starter, world: w, board: null })).not.toBeNull()
  })
})
