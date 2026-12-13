import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatProposal, parseFieldNote, parseProposal, Proposal, type FieldNote, type Hints, type WaysMap } from '@forkling/schema'
import { readHints, readWays, V5_PATHS } from '../world.ts'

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
  /**
   * The quest files that did not read this tick (the third review of #549), by path from the world's top: a single file
   * (`mind/hints.json`, `quest/ways.json`), one proposal or note that does not parse, or a whole folder (`proposals/`,
   * `fieldnotes/`) that could not be listed. Unreadable means "do nothing with it this tick": the steps that use it wait, and no write
   * of the tick ever overwrites it (`writeV5`, `writeV5Now`). It never means empty.
   */
  unreadable?: Set<string>
}

/** The folders and files of the quest, as `unreadable` names them. */
export const QUEST_FILES = { proposals: 'proposals/', fieldNotes: 'fieldnotes/', ways: V5_PATHS.ways, hints: V5_PATHS.hints } as const

/** Whether any of the quest's `which` did not read this tick (a folder: any file in it). */
export function questUnreadable(quest: QuestState | null | undefined, which: keyof typeof QUEST_FILES): boolean {
  const name = QUEST_FILES[which]
  return [...(quest?.unreadable ?? [])].some((p) => (name.endsWith('/') ? p.startsWith(name) : p === name))
}

/** Each `.md` of a folder that parses; one that does not is named in `broken`, never dropped silently. */
function readEach<T>(dir: string, folder: string, parse: (text: string) => T | null, broken: Set<string>): T[] {
  const full = join(dir, folder)
  if (!existsSync(full)) return []
  const out: T[] = []
  for (const f of readdirSync(full).filter((x) => x.endsWith('.md')).sort()) {
    const rel = `${folder}/${f}`
    let item: T | null = null
    try {
      item = parse(readFileSync(join(full, f), 'utf8'))
    } catch {
      item = null
    }
    if (item) out.push(item)
    else broken.add(rel)
  }
  return out
}

/**
 * The quest's files, with a note for each one that does not fit. A file that does not fit is named in `unreadable`, so the steps that
 * use it do nothing this tick and nothing overwrites it; the tick goes on with the rest.
 */
export function readQuest(dir: string): { quest: QuestState; problems: string[] } {
  const problems: string[] = []
  const unreadable = new Set<string>()
  const attempt = <T>(what: string, path: string, read: () => T, fallback: T): T => {
    try {
      return read()
    } catch (e) {
      problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`)
      unreadable.add(path)
      return fallback
    }
  }
  const brokenFiles = (folder: string, what: string, read: (broken: Set<string>) => unknown[]) => {
    const broken = new Set<string>()
    const out = attempt(what, `${folder}/`, () => read(broken), [])
    for (const p of broken) {
      problems.push(`${what}: ${p} does not fit, so it is left as it is`)
      unreadable.add(p)
    }
    return out
  }
  const proposals = brokenFiles('proposals', 'proposals', (b) => readEach(dir, 'proposals', parseProposal, b)) as Proposal[]
  const fieldNotes = brokenFiles('fieldnotes', 'field notes', (b) => readEach(dir, 'fieldnotes', parseFieldNote, b)) as FieldNote[]
  return {
    quest: {
      proposals,
      ways: attempt('the map of ways', V5_PATHS.ways, () => readWays(dir), null),
      fieldNotes,
      hints: attempt('hints', V5_PATHS.hints, () => readHints(dir), []),
      ...(unreadable.size > 0 ? { unreadable } : {}),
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
