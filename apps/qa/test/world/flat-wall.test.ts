import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { placeCentre, starterPlaces, toLandPlace } from '@forkling/sim'
import { FLAT_WALL_SHARE, flatShare, flatWallFindings, wallStops } from '../../src/world/flat-wall.ts'

/** A picture of `w` by `h` that is `flat` of one colour on its left and varied on its right. */
function picture(flat: number): PNG {
  const p = new PNG({ width: 100, height: 100 })
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 100; x++) {
      const i = (y * 100 + x) * 4
      const same = x < flat * 100
      p.data[i] = same ? 240 : (x * 37) % 256
      p.data[i + 1] = same ? 120 : (y * 53) % 256
      p.data[i + 2] = same ? 200 : (x * y) % 256
      p.data[i + 3] = 255
    }
  }
  return p
}

describe('the flat wall check (the pink wall)', () => {
  it('measures the share of the biggest colour', () => {
    expect(flatShare(picture(0.9))).toBeGreaterThan(0.89)
    expect(flatShare(picture(0.3))).toBeLessThan(0.4)
  })
  it('finds a picture more than 60% one colour, and passes the rest', () => {
    const where = { fixture: 'day-7', place: 'home', shot: 'x.png' }
    expect(flatWallFindings(flatShare(picture(0.9)), where)).toHaveLength(1)
    expect(flatWallFindings(flatShare(picture(0.3)), where)).toEqual([])
    expect(FLAT_WALL_SHARE).toBe(0.6)
  })
  it('stops the visitor just outside the front wall, beside the door, on both sides, facing it', () => {
    const home = starterPlaces().find((p) => p.id === 'home')!
    const [px, pz] = placeCentre(toLandPlace(home))
    const stops = wallStops(home, 0.3)
    expect(stops.length).toBeGreaterThanOrEqual(4)
    for (const at of stops) {
      expect(at.yaw).toBe(180)
      expect(at.z).toBeCloseTo(pz + home.exterior.footprint[1] / 2 + 0.4)
      expect(Math.abs(at.x - px)).toBeGreaterThan(1.25 + 0.3)
      expect(Math.abs(at.x - px)).toBeLessThan(home.exterior.footprint[0] / 2)
    }
    expect(stops.some((s) => s.x > px)).toBe(true)
    expect(stops.some((s) => s.x < px)).toBe(true)
  })
})
