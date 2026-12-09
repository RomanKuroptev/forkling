import type { Place } from '@forkling/schema'
import { isWalkable, lineOfSight, onQuestBoard, placeCentre, toLandPlace, type BodyWorld, type Point2, type QuestBoardSpot } from '@forkling/sim'

/** Where a visitor first stands, and the way it faces (radians, 0 along +z, as `Player` reads it). */
export interface Arrival {
  x: number
  z: number
  yaw: number
  /** Radians up from level (negative looks down), so Merge sits in the middle of the first view, not at its foot. */
  pitch: number
}

/** The nearest and the furthest the visitor starts from Merge, outdoors (meters; spec v5 8.1 says a few metres). */
export const ARRIVAL_MIN = 3
export const ARRIVAL_MAX = 5
/** The ground round the arrival cell must be this flat (meters of height difference within 1 m). */
const FLAT = 0.25
/** How far past Merge the view is looked at for buildings (it should show sky and land, look.md). */
const VIEW_PAST = 12
/** The first view indoors tilts down about 10 degrees: a flat ceiling filled 35 to 40% of a level view (look review of #514). */
const INDOOR_PITCH = -(10 * Math.PI) / 180
/** How far the eyes are above Merge's middle (meters): the first view tilts down toward it. */
const EYE_ABOVE_MERGE = 1
/** The board counts as in the first view within this angle of the view's middle (radians; the phone's horizontal half-angle is about 18 degrees, a laptop's 50). */
const BOARD_IN_VIEW = (25 * Math.PI) / 180
/** Open ground kept from every footprint and from the board (meters). */
const CLEAR = 1
/** How far in from a place's front edge the visitor stands at its door: the doorway's step, inside the wall ring (meters). */
const DOOR_STAND = 0.4
/** How far right of the door's middle the first indoor view stands. */
const DOOR_SIDE = 0.45

type Rect = { x0: number; x1: number; z0: number; z1: number }

const rectOf = (p: Place, pad = 0): Rect => {
  const [cx, cz] = placeCentre(toLandPlace(p))
  const [w, d] = p.exterior.footprint
  return { x0: cx - w / 2 - pad, x1: cx + w / 2 + pad, z0: cz - d / 2 - pad, z1: cz + d / 2 + pad }
}
const inside = (r: Rect, x: number, z: number) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1

const yawToward = (from: Point2, to: Point2) => Math.atan2(to.x - from.x, to.z - from.z)

/** The place whose footprint holds the point, if any. */
export function placeAt(places: readonly Place[], p: Point2): Place | null {
  return places.find((pl) => inside(rectOf(pl), p.x, p.z)) ?? null
}

/**
 * Where a visitor stands to meet Merge (spec v5 8.1, decided 11.4). Pure.
 * - Merge inside a place: that place's doorway (on its step), turned toward Merge.
 * - Otherwise a flat, walkable cell 3 to 5 m from Merge, outside every footprint and the quest board, facing Merge; among those the
 *   one whose view past Merge meets the fewest buildings (so the picture has sky and land), then the nearest to 4 m. Same input,
 *   same answer.
 * Null when no such cell exists; the caller keeps the old start then.
 */
export function arrivalNear(o: { merge: Point2; places: readonly Place[]; world: Pick<BodyWorld, 'grid' | 'heightAt'>; board: QuestBoardSpot | null; heading?: number }): Arrival | null {
  const { merge, places, world, board, heading } = o
  const here = placeAt(places, merge)
  if (here) {
    const [cx, cz] = placeCentre(toLandPlace(here))
    const front = cz + here.exterior.footprint[1] / 2
    // In the doorway, on its step (inside the front wall's ring), turned toward Merge: its face is in the first view.
    // A little to the right of the door's middle: a bench or shelf beside the door is then not cut by the edge of the first picture.
    const spot = { x: cx + DOOR_SIDE, z: front - DOOR_STAND }
    if (isWalkable(world.grid, spot.x, spot.z)) return { ...spot, yaw: yawToward(spot, merge), pitch: INDOOR_PITCH }
  }
  const rects = places.map((p) => rectOf(p, CLEAR))
  const open = (x: number, z: number) => isWalkable(world.grid, x, z) && !rects.some((r) => inside(r, x, z)) && !(board && onQuestBoard(board, x, z, CLEAR))
  const flat = (x: number, z: number) => {
    const y = world.heightAt(x, z)
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => Math.abs(world.heightAt(x + dx!, z + dz!) - y) <= FLAT)
  }
  // A view with the quest board in it is worth a little more (the visitor sees it from the first picture), when one exists.
  const boardBonus = (x: number, z: number, yaw: number) => {
    if (!board) return 0
    const d = Math.hypot(board.x - x, board.z - z)
    const off = Math.abs(Math.atan2(Math.sin(Math.atan2(board.x - x, board.z - z) - yaw), Math.cos(Math.atan2(board.x - x, board.z - z) - yaw)))
    return d < 30 && off < BOARD_IN_VIEW ? 0.4 : 0
  }
  let best: { a: Arrival; score: number } | null = null
  for (let r = 0; r <= 4; r++) {
    const radius = [3.5, 4, 3, 4.5, 5][r]!
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2
      const x = merge.x + Math.sin(ang) * radius
      const z = merge.z + Math.cos(ang) * radius
      if (!open(x, z) || !flat(x, z) || !lineOfSight(world.grid, { x, z }, merge)) continue
      const yaw = yawToward({ x, z }, merge)
      let blocked = 0
      for (let s = 1; s <= VIEW_PAST; s++) {
        const px = x + Math.sin(yaw) * (radius + s)
        const pz = z + Math.cos(yaw) * (radius + s)
        if (rects.some((q) => inside(q, px, pz))) blocked++
      }
      // Merge's face is readable from the front: a cell in front of it is worth more than one behind it.
      const off = heading === undefined ? 0 : Math.abs(Math.atan2(Math.sin(ang - heading), Math.cos(ang - heading)))
      const score = blocked * 2 + off * 10 + Math.abs(radius - 3.5) + r * 0.01 - boardBonus(x, z, yaw)
      if (!best || score < best.score) best = { a: { x, z, yaw, pitch: -Math.atan2(EYE_ABOVE_MERGE, radius) * 0.5 }, score }
    }
  }
  return best?.a ?? null
}
