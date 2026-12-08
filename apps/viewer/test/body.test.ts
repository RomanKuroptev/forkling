import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Place } from '@forkling/schema'
import { kit } from '@forkling/schema/kit'
import { DOOR_HALF, placeCentre, starterPlaces, toLandPlace } from '@forkling/sim'
import { CAPSULE_RADIUS, FOV_MAX, FOV_NORMAL, fovFor } from '../src/player/body.ts'
import { doorLane } from '../src/world/insideWalls.ts'
import { furnitureBoxes } from '../src/world/solidFurniture.ts'

const day = (n: number, id: string): Place => Place.parse(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../test/fixtures/worlds/day-${n}/places/${id}.json`, import.meta.url)), 'utf8')))

describe('the wider body (the pink wall)', () => {
  it('is 0.45 m wide in radius, and still fits every doorway with room to spare', () => {
    expect(CAPSULE_RADIUS).toBe(0.45)
    expect(DOOR_HALF - CAPSULE_RADIUS).toBeGreaterThanOrEqual(0.7)
  })

  it('walks straight in through every starter and sample doorway without touching furniture', () => {
    for (const p of [...starterPlaces(), day(7, 'home'), day(7, 'workshop'), day(7, 'hillside-room-five-lamps')]) {
      const [px, pz] = placeCentre(toLandPlace(p))
      const lane = doorLane(p)
      for (const b of furnitureBoxes(p, kit, 0)) {
        // Only what stands between the door and the middle of the room is walked past.
        const beside = b.max[2]! <= pz + lane.z0 + 1e-6 || b.min[2]! >= pz + lane.z1 - 1e-6
        const clear = beside || b.max[0]! < px - CAPSULE_RADIUS || b.min[0]! > px + CAPSULE_RADIUS
        expect(clear, `${p.id} ${b.part} stands where the capsule walks in`).toBe(true)
      }
    }
  })
})

describe('the lens on a narrow screen', () => {
  it('keeps 70 degrees from an aspect of 0.6 up', () => {
    for (const a of [0.6, 1, 1.6, 2.4]) expect(fovFor(a)).toBe(FOV_NORMAL)
  })
  it('widens on a phone, the sideways view of a 0.6 screen, up to a limit', () => {
    const phone = fovFor(390 / 844)
    expect(phone).toBeGreaterThan(80)
    expect(phone).toBeLessThanOrEqual(FOV_MAX)
    expect(fovFor(0.2)).toBe(FOV_MAX)
    const h = (fov: number, a: number) => Math.tan((fov * Math.PI) / 360) * a
    expect(h(phone, 390 / 844)).toBeCloseTo(h(FOV_NORMAL, 0.6), 5)
  })
  it('does not break on a missing size', () => {
    expect(fovFor(0)).toBe(FOV_NORMAL)
    expect(fovFor(Number.NaN)).toBe(FOV_NORMAL)
  })
})
