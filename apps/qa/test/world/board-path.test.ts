import { makeFixtureWorld } from '@forkling/sim/fixture'
import { questBoardSpot } from '@forkling/sim'
import { describe, expect, it } from 'vitest'
import { boardPathFindings } from '../../src/world/board-path.ts'

const places = makeFixtureWorld(1, 6).places

describe('world.board-path', () => {
  it('finds nothing when the grid blocks the board', () => {
    expect(boardPathFindings('t', { seed: 1, places, board: questBoardSpot(places) })).toEqual([])
  })
  it('finds nothing when there is no board', () => {
    expect(boardPathFindings('t', { seed: 1, places, board: null })).toEqual([])
  })
  it('reports a board that stands where the paths run (a board the grid does not know about)', () => {
    // A made-up board across the middle of the land, bigger than the grid's: paths between places must cross it.
    const b = questBoardSpot(places)!
    const wide = { ...b, size: [200, 200] as const }
    const found = boardPathFindings('t', { seed: 1, places, board: wide })
    expect(found).toHaveLength(1)
    expect(found[0]!.id).toBe('world.board-path')
  })
})
