import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { placeCentre, starterPlaces, toLandPlace } from '@forkling/sim'
import { MIN_LINES, flatWallFindings, lineCount, wallStops } from '../../src/world/flat-wall.ts'

/** A picture of 100 by 200 pixels, all one light, with `v` vertical and `h` horizontal lines (3 pixels wide, 20 levels darker). */
function picture(v: number, h: number): PNG {
  const p = new PNG({ width: 100, height: 200 })
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 100; x++) {
      const line = [...Array(v).keys()].some((k) => x >= 10 + k * 30 && x < 13 + k * 30) || [...Array(h).keys()].some((k) => y >= 40 + k * 40 && y < 43 + k * 40)
      const i = (y * 100 + x) * 4
      p.data[i] = p.data[i + 1] = p.data[i + 2] = line ? 150 : 170
      p.data[i + 3] = 255
    }
  }
  return p
}

describe('the flat wall check (the pink wall)', () => {
  it('counts the lines across the middle of a picture', () => {
    expect(lineCount(picture(0, 0))).toBe(0)
    expect(lineCount(picture(1, 1))).toBe(2)
    expect(lineCount(picture(2, 2))).toBe(4)
  })
  it('finds a picture with fewer than two lines, and passes one with a cross', () => {
    const where = { fixture: 'day-7', place: 'home', shot: 'x' }
    expect(flatWallFindings(lineCount(picture(0, 0)), where)).toHaveLength(1)
    expect(flatWallFindings(lineCount(picture(1, 0)), where)).toHaveLength(1)
    expect(flatWallFindings(lineCount(picture(1, 1)), where)).toEqual([])
    expect(MIN_LINES).toBe(2)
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
