import { kit } from '@forkling/schema/kit'
import { bodyWorldFor, questBoardSpot, type BodyWorld, type QuestBoardSpot } from '@forkling/sim'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { createWorldClock, type WorldClock } from '../clock.ts'
import { species, type SpeciesEntry } from '../species/registry.ts'
import type { LoadedWorld } from './loadWorld.ts'

export interface WorldView {
  world: LoadedWorld
  species: SpeciesEntry
  /** What the body walks on, as the sim sees it: the same world the mind builds from the same files. */
  simWorld: BodyWorld
  clock: WorldClock
  /** True while `forkling.dayOne` is set (the v5 world): the quest board stands and the visitor arrives beside Merge. */
  dayOne: boolean
  /** Where the quest board stands, or null (no dayOne, or no open ground). The same spot the walking grid blocks. */
  board: QuestBoardSpot | null
}

const WorldContext = createContext<WorldView | null>(null)

export function WorldProvider({ world, children }: { world: LoadedWorld; children: ReactNode }) {
  const view = useMemo(() => {
    const dayOne = world.forkling.dayOne !== undefined
    return {
      world,
      // loadWorld only accepts species from the registry, so this always exists.
      species: species[world.forkling.species]!,
      simWorld: bodyWorldFor({ seed: world.forkling.seed, places: world.places, kit, questBoard: dayOne }),
      clock: createWorldClock(world.forkling.timezone, location.search),
      dayOne,
      board: dayOne ? questBoardSpot(world.places) : null,
    }
  }, [world])
  return <WorldContext.Provider value={view}>{children}</WorldContext.Provider>
}

export function useWorld(): WorldView {
  const view = useContext(WorldContext)
  if (!view) throw new Error('useWorld must be used inside a WorldProvider')
  return view
}
