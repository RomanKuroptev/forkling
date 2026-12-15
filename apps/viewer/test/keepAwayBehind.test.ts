import { describe, expect, it } from 'vitest'
import { CLEAR_OF_BODY, KEEP_FROM_MERGE, behindFor, keepAwayStep } from '../src/player/keepAway.ts'

type Point = { x: number; z: number }
type Box = { min: [number, number, number]; max: [number, number, number] }

/** How far a point is from a box on the ground (the audit's `gapToBox`). */
const gap = (at: Point, box: Box) => Math.hypot(Math.max(box.min[0] - at.x, 0, at.x - box.max[0]), Math.max(box.min[2] - at.z, 0, at.z - box.max[2]))

/** Walks a visitor straight at `goal` for 2.5 s past Merge standing still at `m`, facing `heading`, its drawn body reaching `back` behind its middle. */
function walk(m: Point, heading: number, back: number, from: Point, goal: Point, box: Box) {
  let at = from
  let v = { x: 0, z: 0 }
  let nearest = Infinity
  for (let i = 0; i < 75; i++) {
    const d = Math.hypot(goal.x - at.x, goal.z - at.z)
    if (d < 0.05) break
    const want = { x: ((goal.x - at.x) / d) * 2.5, z: ((goal.z - at.z) / d) * 2.5 }
    v = { x: v.x + (want.x - v.x) * 0.2, z: v.z + (want.z - v.z) * 0.2 }
    const next = { x: at.x + v.x / 30, z: at.z + v.z / 30 }
    const kept = keepAwayStep(m, at, next, v, KEEP_FROM_MERGE, heading, back)
    at = kept ? kept.at : next
    if (kept) v = kept.v
    nearest = Math.min(nearest, gap(at, box))
  }
  return { at, nearest }
}

describe("the visitor stays off Merge's back, however far its drawn body reaches behind it (issues 613, 608, 618)", () => {
  // v5-day-20: Merge sits at Home's desk at (5.5, 13.55) facing the wall (-z), drawn 1.35 times its size. Its drawn box, tail and
  // all, runs from z 13.02 to 14.33: 0.78 m behind its middle. Walking straight at it from x 7.66, z 15.67 (3 m off, from the room's
  // middle), the visitor came to x 5.7, z 14.5: 0.24 m from that box, with the camera over its tail.
  const merge = { x: 5.5, z: 13.55 }
  const box: Box = { min: [5.338, -1.74, 13.02], max: [5.662, -0.737, 14.326] }
  const back = box.max[2] - merge.z

  it('keeps the visitor at least 0.3 m from the drawn body when walking at it from behind', () => {
    const { nearest } = walk(merge, Math.PI, back, { x: 7.66, z: 15.67 }, merge, box)
    expect(nearest).toBeGreaterThanOrEqual(0.3)
  })

  it('also straight from behind and from either side behind it', () => {
    for (const from of [{ x: 5.5, z: 16.55 }, { x: 3.4, z: 15.67 }, { x: 7.9, z: 14.5 }]) expect(walk(merge, Math.PI, back, from, merge, box).nearest, JSON.stringify(from)).toBeGreaterThanOrEqual(0.3)
  })

  it('takes the distance behind from the drawn body when that is further than the usual one, and never less', () => {
    expect(behindFor(KEEP_FROM_MERGE, back)).toBeCloseTo(back + CLEAR_OF_BODY)
    expect(behindFor(KEEP_FROM_MERGE, 0.2)).toBeCloseTo(behindFor(KEEP_FROM_MERGE))
    expect(behindFor(KEEP_FROM_MERGE, 5)).toBeLessThanOrEqual(KEEP_FROM_MERGE)
  })
})
