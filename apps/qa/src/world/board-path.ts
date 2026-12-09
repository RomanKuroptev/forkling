import type { Place } from '@forkling/schema'
import { kit } from '@forkling/schema/kit'
import { bodyWorldFor, findPath, onQuestBoard, placeCentre, toLandPlace, type Point2 } from '@forkling/sim'
import type { CheckResult } from '../report/finding.ts'

/** Steps along each leg of a path are tested every this many meters. */
const STEP = 0.2

/**
 * Merge's path never crosses the quest board (spec v5 8.2, decided 11.1). From the front of every place to the front of every other,
 * on the walking grid the body walks (with the board blocked, as the viewer and the mind build it when `dayOne` is set), no point of
 * the path may lie on the board's foot. Pure: no browser.
 */
export function boardPathFindings(fixture: string, input: { seed: number; places: readonly Place[]; board: Parameters<typeof onQuestBoard>[0] | null }): CheckResult[] {
  const { board } = input
  if (!board) return []
  const world = bodyWorldFor({ seed: input.seed, places: input.places as Place[], kit, questBoard: true })
  const fronts: { id: string; at: Point2 }[] = input.places.map((p) => {
    const [cx, cz] = placeCentre(toLandPlace(p))
    return { id: p.id, at: { x: cx, z: cz + p.exterior.footprint[1] / 2 + 2 } }
  })
  const crossed: string[] = []
  for (const a of fronts) {
    for (const b of fronts) {
      if (a.id === b.id) continue
      const path = findPath(world.grid, a.at, b.at)
      if (!path) continue
      const pts = [a.at, ...path]
      const hit = pts.some((q, i) => {
        if (onQuestBoard(board, q.x, q.z)) return true
        const prev = pts[i - 1]
        if (!prev) return false
        const n = Math.ceil(Math.hypot(q.x - prev.x, q.z - prev.z) / STEP)
        return Array.from({ length: n }, (_, k) => (k + 1) / (n + 1)).some((t) => onQuestBoard(board, prev.x + (q.x - prev.x) * t, prev.z + (q.z - prev.z) * t))
      })
      if (hit) crossed.push(`${a.id} to ${b.id}`)
    }
  }
  if (crossed.length === 0) return []
  return [
    {
      id: 'world.board-path',
      fingerprint: `world.board-path|${fixture}`,
      severity: 'major',
      title: "Merge's path crosses the quest board",
      what: `On the walking grid, the path from ${crossed.slice(0, 3).join('; ')}${crossed.length > 3 ? ` and ${crossed.length - 3} more` : ''} goes through the board at x ${board.x.toFixed(1)}, z ${board.z.toFixed(1)}.`,
      causes: 'The viewer draws the board where the body walks through it: the grid does not block the same cells (dayOne, or the places, differ from the mind).',
      evidence: [],
      fixKind: 'code',
      fixture,
      where: 'packages/sim/src/quest-board.ts',
    },
  ]
}
