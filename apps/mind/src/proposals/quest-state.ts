import { formatProposal, Proposal, type FieldNote, type Hints, type WaysMap } from '@forkling/schema'
import { readFieldNotes, readHints, readProposals, readWays, V5_PATHS } from '../world.ts'

/**
 * The quest's files as one tick sees and changes them (spec v5 3, 4). Read once when the tick starts, and only while v5 is on; the
 * steps change these lists and queue the files to write, and the tick writes them with the rest of the world.
 */
export interface QuestState {
  proposals: Proposal[]
  ways: WaysMap | null
  fieldNotes: FieldNote[]
  hints: Hints
  /**
   * The ids whose issue this tick could not read (the second review of #542): their 7-day clock waits a tick, so a failure never
   * changes a state, and they are not sent. Every other proposal goes on.
   */
  unread?: Set<string>
}

/** The quest's files, or the empty quest with a note when one of them does not fit (the tick goes on; the file is left as it is). */
export function readQuest(dir: string): { quest: QuestState; problems: string[] } {
  const problems: string[] = []
  const attempt = <T>(what: string, read: () => T, fallback: T): T => {
    try {
      return read()
    } catch (e) {
      problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`)
      return fallback
    }
  }
  return {
    quest: {
      proposals: attempt('proposals', () => readProposals(dir), []),
      ways: attempt('the map of ways', () => readWays(dir), null),
      fieldNotes: attempt('field notes', () => readFieldNotes(dir), []),
      hints: attempt('hints', () => readHints(dir), []),
    },
    problems,
  }
}

/** A file a v5 step wants written with the tick: its path from the world's top and its text. */
export interface V5Write {
  path: string
  text: string
}

/** The file of a proposal, checked against its schema first so a broken one is never written. */
export function proposalWrite(p: Proposal): V5Write {
  return { path: V5_PATHS.proposal(p.id), text: formatProposal(Proposal.parse(p)) }
}
