import { describe, expect, it } from 'vitest'
import { kit } from '@forkling/schema/kit'
import { bodyWorldFor, buildBodyWorld } from '../src/body-world.ts'
import { makeFixtureWorld } from '../src/fixture-world.ts'
import { placeCentre, toLandPlace } from '../src/land.ts'
import { findPath, isWalkable } from '../src/nav.ts'
import { onQuestBoard, questBoardSpot } from '../src/quest-board.ts'
import { starterPlaces } from '../src/starter-places.ts'

const fixture = makeFixtureWorld(1, 10)
const outsideEvery = (places: typeof fixture.places, x: number, z: number) =>
  places.map(toLandPlace).every((p) => {
    const [cx, cz] = placeCentre(p)
    return Math.abs(x - cx) > p.footprint[0] / 2 || Math.abs(z - cz) > p.footprint[1] / 2
  })

describe('the quest board (spec v5 8.2, decided 11.1)', () => {
  it('stands beside the Workshop, outside every place, facing the way the door does', () => {
    for (const places of [starterPlaces(), fixture.places]) {
      const spot = questBoardSpot(places)!
      expect(spot).not.toBeNull()
      const [wx, wz] = placeCentre(toLandPlace(places.find((p) => p.id === 'workshop')!))
      expect(Math.hypot(spot.x - wx, spot.z - wz)).toBeLessThan(15)
      expect(spot.yaw).toBe(0)
      for (const [dx, dz] of [[-1.2, -0.3], [1.2, -0.3], [-1.2, 0.3], [1.2, 0.3]] as const) expect(outsideEvery(places, spot.x + dx, spot.z + dz)).toBe(true)
    }
  })

  it('stands beside Home when there is no Workshop, and nowhere without either', () => {
    const home = starterPlaces().filter((p) => p.id === 'home')
    const spot = questBoardSpot(home)!
    const [hx] = placeCentre(toLandPlace(home[0]!))
    expect(Math.abs(spot.x - hx)).toBeLessThan(15)
    expect(questBoardSpot([])).toBeNull()
  })

  it('is the same every time for the same places', () => {
    expect(questBoardSpot(fixture.places)).toEqual(questBoardSpot(fixture.places))
  })

  it('leaves the walking grid exactly as it was when it does not stand', () => {
    const before = buildBodyWorld(1, fixture.places, kit)
    const off = bodyWorldFor({ seed: 1, places: fixture.places, kit })
    expect(off.grid.walkable).toEqual(before.grid.walkable)
    expect(off.visitorSpawn).toEqual(before.visitorSpawn)
  })

  it('blocks its foot in the grid when it stands, and no path the body takes crosses it', { timeout: 60_000 }, () => {
    for (const places of [starterPlaces(), fixture.places]) {
      const world = bodyWorldFor({ seed: 1, places, kit, questBoard: true })
      const spot = questBoardSpot(places)!
      expect(isWalkable(world.grid, spot.x, spot.z)).toBe(false)
      const sun: [number, number, number] = [0.3, 0.8, 0.3]
      const targets = Object.values(world.spots(sun)).flat().filter((_, i) => i % 3 === 0).slice(0, 40)
      // Paths from both sides of the board to every named spot, sampled every 5 cm along each leg.
      const starts = [
        { x: spot.x - 4, z: spot.z + 3 },
        { x: spot.x + 4, z: spot.z + 3 },
        { x: spot.x, z: spot.z + 4 },
      ].filter((p) => isWalkable(world.grid, p.x, p.z))
      expect(starts.length).toBeGreaterThan(0)
      let legs = 0
      let crossed = 0
      for (const from of starts) {
        for (const to of targets) {
          const path = findPath(world.grid, from, to)
          if (!path) continue
          const points = [from, ...path]
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1]!
            const b = points[i]!
            const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05))
            for (let k = 0; k <= n; k++) if (onQuestBoard(spot, a.x + ((b.x - a.x) * k) / n, a.z + ((b.z - a.z) * k) / n)) crossed++
            legs++
          }
        }
      }
      expect(crossed).toBe(0)
      expect(legs).toBeGreaterThan(10)
    }
  })
})
