import type { Place } from '@forkling/schema'
import { placeCentre, toLandPlace } from './land.ts'

/**
 * The quest board (spec v5 8.2, decided 11.1): the one object in the world that is not a kit part. It stands beside the Workshop
 * (the place with id `workshop`), else beside Home, on open ground and outside every place. The body's walking grid blocks it, so
 * Merge walks around it, and the viewer draws it there. Pure.
 *
 * It stands only while `forkling.dayOne` is set (the v5 fresh start): the mind and the viewer both read that one condition, so they
 * always block the same cells (coordinator, 8 December).
 */
export interface QuestBoardSpot {
  /** The middle of its foot, in world meters. */
  x: number
  z: number
  /** Which way its face looks (radians, 0 facing +z, the way a place's door faces). */
  yaw: number
  /** Its foot, width along its face and depth, in meters. */
  size: readonly [number, number]
}

/** The board's foot: 2.4 m wide, 0.6 m deep. */
export const QUEST_BOARD_SIZE = [2.4, 0.6] as const
/** How far from the place's wall it stands, and the open ground it keeps from every other place (meters). */
const GAP = 2
const CLEAR = 1.5

/** Where the quest board stands, or null when there is no Workshop and no Home or no open ground beside them. */
export function questBoardSpot(places: readonly Place[]): QuestBoardSpot | null {
  const host = places.find((p) => p.id === 'workshop') ?? places.find((p) => p.id === 'home')
  if (!host) return null
  const land = places.map(toLandPlace)
  const [cx, cz] = placeCentre(toLandPlace(host))
  const [w, d] = host.exterior.footprint
  const [bw, bd] = QUEST_BOARD_SIZE
  // Beside the front corners, facing the way the door faces (+z), first on the right, then on the left, then out in front to the right.
  const frontZ = cz + d / 2 - bd / 2 - 0.5
  const candidates: [number, number][] = [
    [cx + w / 2 + GAP + bw / 2, frontZ],
    [cx - w / 2 - GAP - bw / 2, frontZ],
    [cx + w / 2 - bw / 2, cz + d / 2 + GAP + 2 + bd / 2],
  ]
  const clear = ([x, z]: [number, number]) =>
    land.every((p) => {
      const [px, pz] = placeCentre(p)
      return Math.abs(x - px) >= p.footprint[0] / 2 + bw / 2 + CLEAR || Math.abs(z - pz) >= p.footprint[1] / 2 + bd / 2 + CLEAR
    })
  const at = candidates.find(clear)
  return at ? { x: at[0], z: at[1], yaw: 0, size: QUEST_BOARD_SIZE } : null
}

/** Whether a point is on the board's foot, widened by `margin` meters. For the walking grid and for checks. */
export function onQuestBoard(spot: QuestBoardSpot, x: number, z: number, margin = 0): boolean {
  const c = Math.cos(spot.yaw)
  const s = Math.sin(spot.yaw)
  const dx = x - spot.x
  const dz = z - spot.z
  // Into the board's own frame: u along its face, v through it.
  const u = dx * c - dz * s
  const v = dx * s + dz * c
  return Math.abs(u) <= spot.size[0] / 2 + margin && Math.abs(v) <= spot.size[1] / 2 + margin
}
