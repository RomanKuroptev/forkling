import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import {
  Act,
  Artifact,
  Audience,
  Beliefs,
  BudgetLedger,
  type FieldNote,
  Forkling,
  Goals,
  Hints,
  Interests,
  MindConfig,
  MindState,
  parseFieldNote,
  parseProposal,
  Powers,
  type Proposal,
  ProposalCheck,
  SearchDay,
  SourceStats,
  Tools,
  Visitors,
  Wants,
  WaysMap,
  actTools,
  type Note,
  type NotesHidden,
} from '@forkling/schema'
import { readMoney } from './credits.ts'
import { foldBudgetJournal, type Money } from './budget.ts'
import { readNotes, readNotesHidden } from './notes.ts'
import { DEFAULT_SEED } from './seed.ts'

/** Everything a tick reads from a world repo, validated. */
export interface WorldFiles {
  dir: string
  forkling: Forkling
  goals: Goals
  mindState: MindState
  /** `brain/budget.json` with the budget journal folded in (lane C's rule 1; with v5 off there is no journal and it is the file as stored). */
  budget: BudgetLedger
  /** `brain/budget.json` exactly as stored on disk, before the fold: `writeWorld` compares its `journalN` (lane C's rule 6). */
  budgetOnDisk: BudgetLedger
  /**
   * `brain/credits.json` (spec v4 5.3) through `readMoney`: money Roman has added, or none; under v5 with the world's time zone. The
   * effective cap is `budget.capUsd` plus this month's.
   */
  credits: Money
  /** `mind/sources.json`: each source's weekly numbers. */
  sources: SourceStats
  /** The forkling's own `brain/persona.md`, or empty. Pet era: nothing reads it any more. */
  persona: string
  /** `self/seed.md`: the only authored personality text, or the engine's own copy until the world has one. */
  seed: string
  /** `memory/beliefs.json`: everything it has believed, dropped ones included. */
  beliefs: Beliefs
  /** `notes/*.json` (spec 10.1): every note a visitor left, and `mind/notes-hidden.json`, the ones Roman hid. */
  notes: Note[]
  notesHidden: NotesHidden
  /** `memory/visitors.json` (spec v4 7): who Merge has talked to, by the name they gave; empty before the first named note. */
  visitors: Visitors
  /** `mind/tools.json` (spec v4 8): what Roman has given Merge, or none. */
  tools: Tools
  /** `self/about.md` (spec 9.2): who Merge says it is now, or empty before its first weekly review. */
  about: string
  /** `self/page.md` (spec 9.7): Merge's own notes to itself, or empty. */
  page: string
  /** `mind/wants.json` (spec 9.4): the wants list, or an empty one. */
  wants: Wants
  /** `memory/summary.md`: its long-term memory, or empty. */
  summary: string
  /** `brain/interests.json`: what it is into, and its obsessions. */
  interests: Interests
  /** Everything in `art/`. */
  art: Artifact[]
}

class WorldFileError extends Error {
  constructor(file: string, lines: string[]) {
    super(`${file}:\n${lines.map((l) => `  ${l}`).join('\n')}`)
  }
}

const lines = (error: z.ZodError) => error.issues.map((i) => `${i.path.map(String).join('.') || 'file'}: ${i.message}`)

function readJson<T>(dir: string, rel: string, schema: z.ZodType<T>, fallback?: unknown): T {
  const full = join(dir, rel)
  let raw: unknown
  if (existsSync(full)) {
    try {
      raw = JSON.parse(readFileSync(full, 'utf8'))
    } catch (e) {
      throw new WorldFileError(rel, [`isn't valid JSON: ${(e as Error).message}`])
    }
  } else if (fallback !== undefined) {
    raw = fallback
  } else {
    throw new WorldFileError(rel, ['is missing'])
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new WorldFileError(rel, lines(parsed.error))
  return parsed.data
}

function listJson(dir: string, rel: string): string[] {
  const full = join(dir, rel)
  if (!existsSync(full)) return []
  return readdirSync(full)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => `${rel}/${f}`)
}

/**
 * `mind/tools.json` (spec v4 8, spec v5 4.1.7, decided 5.6). The rail: an entry of class `act` stops the engine, with a plain message.
 * The server checks it at start and every tick checks it again.
 * - With v5 off (or a `mind/config.json` that does not parse), every act entry stops it, as in v4.
 * - Under v5, an act entry passes only when its id is one of the engine's adapters (`adapters`, which only tests and fast-forward runs
 *   pass in this build) and that adapter is granted in `mind/powers.json`. Anything else still stops the engine: the rail Roman knows.
 */
export function readTools(dir: string, o: { adapters?: Readonly<Record<string, unknown>> } = {}): Tools {
  const tools = readJson(dir, 'mind/tools.json', Tools, {})
  const act = actTools(tools)
  if (act.length === 0) return tools
  const config = MindConfig.safeParse(existsSync(join(dir, 'mind/config.json')) ? safeJson(join(dir, 'mind/config.json')) : {})
  if (!config.success || !config.data.v5.on)
    throw new Error(`mind/tools.json has an entry of class act (${act.map((t) => t.id).join(', ')}). Merge cannot act outside its own world yet, so the engine will not start until it is taken out of the file.`)
  const adapters = o.adapters ?? {}
  const notAdapter = act.filter((t) => !Object.hasOwn(adapters, t.id))
  if (notAdapter.length > 0)
    throw new Error(`mind/tools.json has an entry of class act that is not an engine adapter (${notAdapter.map((t) => t.id).join(', ')}). The engine will not start until it is taken out of the file.`)
  const granted = new Set(readPowers(dir).filter((p) => p.state !== 'revoked').map((p) => p.adapter))
  const notGranted = act.filter((t) => !granted.has(t.id))
  if (notGranted.length > 0)
    throw new Error(`mind/tools.json has an entry of class act that is not granted in mind/powers.json (${notGranted.map((t) => t.id).join(', ')}). The engine will not start until it is taken out of the file or granted by a yes on a proposal.`)
  return tools
}

const safeJson = (full: string): unknown => {
  try {
    return JSON.parse(readFileSync(full, 'utf8'))
  } catch {
    return null
  }
}

/** Reads and validates a world repo. A file that doesn't fit is an error naming the file and every problem in it. */
export function readWorld(dir: string, monthFor: (forkling: Forkling) => string, o: { adapters?: Readonly<Record<string, unknown>> } = {}): WorldFiles {
  const forkling = readJson(dir, 'forkling.json', Forkling)
  const personaPath = join(dir, 'brain/persona.md')
  // The stored ledger, then the budget journal folded into it, before anything else in the tick reads it (lane C's rule 1). The fold
  // runs whenever the journal file exists, whatever the config says; with v5 off the file never exists and the ledger is untouched.
  const stored = readJson(dir, 'brain/budget.json', BudgetLedger, { month: monthFor(forkling) })
  const summaryPath = join(dir, 'memory/summary.md')

  return {
    dir,
    forkling,
    goals: readJson(dir, 'mind/goals.json', Goals, {}),
    mindState: readJson(dir, 'mind/state.json', MindState, {}),
    budget: foldBudgetJournal(dir, stored, forkling.timezone),
    budgetOnDisk: stored,
    credits: readMoney(dir),
    sources: readJson(dir, 'mind/sources.json', SourceStats, {}),
    persona: existsSync(personaPath) ? readFileSync(personaPath, 'utf8') : '',
    seed: existsSync(join(dir, 'self/seed.md')) ? readFileSync(join(dir, 'self/seed.md'), 'utf8') : DEFAULT_SEED,
    beliefs: readJson(dir, 'memory/beliefs.json', Beliefs, []),
    wants: readJson(dir, 'mind/wants.json', Wants, {}),
    notes: readNotes(dir),
    notesHidden: readNotesHidden(dir),
    visitors: readJson(dir, 'memory/visitors.json', Visitors, {}),
    tools: readTools(dir, o),
    about: existsSync(join(dir, 'self/about.md')) ? readFileSync(join(dir, 'self/about.md'), 'utf8').trim() : '',
    page: existsSync(join(dir, 'self/page.md')) ? readFileSync(join(dir, 'self/page.md'), 'utf8').trim() : '',
    summary: existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : '',
    interests: readJson(dir, 'brain/interests.json', Interests, {}),
    art: listJson(dir, 'art').flatMap((rel) => {
      try {
        const parsed = Artifact.safeParse(JSON.parse(readFileSync(join(dir, rel), 'utf8')))
        return parsed.success ? [parsed.data] : []
      } catch {
        return []
      }
    }),
  }
}

/**
 * Where the v5 files live in a world repo (spec v5, decided 3 to 7, 13.5). The server writes them; a pull request may never touch them.
 * Nothing reads or writes them while v5 is off; the readers here are for the lanes that will.
 */
export const V5_PATHS = {
  proposal: (id: string) => `proposals/${id}.md`,
  proposalCheck: (id: string) => `proposals/${id}.check.json`,
  act: (id: string) => `acts/${id}.json`,
  outbox: (id: string) => `outbox/${id}`,
  powers: 'mind/powers.json',
  ways: 'quest/ways.json',
  waysPage: 'quest/ways.md',
  fieldNote: (id: string) => `fieldnotes/${id}.md`,
  hints: 'mind/hints.json',
  searchDay: (date: string) => `mind/searches/${date}.json`,
  audience: 'mind/audience.json',
} as const

/** The files of a folder with one ending, sorted, as paths from the world's top. */
function listFiles(dir: string, rel: string, ending: string): string[] {
  const full = join(dir, rel)
  if (!existsSync(full)) return []
  return readdirSync(full)
    .filter((f) => f.endsWith(ending))
    .sort()
    .map((f) => `${rel}/${f}`)
}

/**
 * The only name a proposal file may have: `<id>.md`, with the id pattern of a proposal (a slug of at most 48 characters), the same as
 * the quest's. Any other `.md` in `proposals/` is not a proposal: it is never read, so it grants nothing.
 */
export const PROPOSAL_FILE_NAME = /^[a-z0-9][a-z0-9-]{0,47}\.md$/

function proposalFiles(dir: string, onUnreadable: (id: string, error: unknown) => void): Proposal[] {
  // A file that cannot be opened has error set; one that opened but does not parse (or holds another id) has null.
  const byId = new Map<string, Proposal[]>()
  const claimed = new Map<string, number>()
  for (const rel of listFiles(dir, 'proposals', '.md')) {
    const name = rel.slice('proposals/'.length)
    if (!PROPOSAL_FILE_NAME.test(name)) continue
    const id = name.slice(0, -'.md'.length)
    let p: Proposal | null = null
    try {
      p = parseProposal(readFileSync(join(dir, rel), 'utf8'))
    } catch (e) {
      onUnreadable(id, e)
      continue
    }
    if (p) claimed.set(p.id, (claimed.get(p.id) ?? 0) + 1)
    // A file is taken only when its name is exactly its own id: a file named for one id that holds another is not that proposal.
    if (!p || p.id !== id) {
      onUnreadable(id, null)
      continue
    }
    byId.set(id, [...(byId.get(id) ?? []), p])
  }
  // Two files that hold one id cannot both be it, and neither is taken: a duplicate id grants nothing.
  return [...byId.values()].flatMap((ps) => (ps.length === 1 && claimed.get(ps[0]!.id) === 1 ? ps : []))
}

/**
 * `proposals/<id>.md`, every one that fits and is named for its own id (`PROPOSAL_FILE_NAME`); any other file is left out. None when
 * the folder is missing. A file that cannot be opened throws.
 */
export function readProposals(dir: string): Proposal[] {
  return proposalFiles(dir, (_id, e) => {
    if (e) throw e
  })
}

/**
 * The proposals as `readProposals` reads them, with the ids whose file opened but does not parse (truncated, a schema it does not
 * fit, a BOM) or holds another id: each holds only itself, as in the quest (`readQuest`). `blind` is true when the folder cannot be
 * listed or a file named like a proposal cannot be opened (a folder named `x.md`, a dangling link, no permission): then nothing about
 * the proposals can be trusted, and the acts and powers fail closed. A file that is gone is not unreadable: no file is no trial.
 * Never throws.
 */
export function readProposalsChecked(dir: string): { proposals: Proposal[]; unreadable: string[]; blind: boolean } {
  const unreadable: string[] = []
  let blind = false
  try {
    const proposals = proposalFiles(dir, (id, error) => {
      if (error) blind = true
      else unreadable.push(id)
    })
    return { proposals, unreadable, blind }
  } catch {
    return { proposals: [], unreadable, blind: true }
  }
}

/** `proposals/<id>.check.json`, or null when there is none. A file that does not fit is an error. */
export const readProposalCheck = (dir: string, id: string): ProposalCheck | null => (existsSync(join(dir, V5_PATHS.proposalCheck(id))) ? readJson(dir, V5_PATHS.proposalCheck(id), ProposalCheck) : null)

/** `acts/*.json`. A file that does not fit is an error: an act is never guessed at. */
export const readActs = (dir: string): Act[] => listFiles(dir, 'acts', '.json').map((rel) => readJson(dir, rel, Act))

/** `mind/powers.json`, or none. */
export const readPowers = (dir: string): Powers => readJson(dir, V5_PATHS.powers, Powers, [])

/** `quest/ways.json`, or null before the first map. */
export const readWays = (dir: string): WaysMap | null => (existsSync(join(dir, V5_PATHS.ways)) ? readJson(dir, V5_PATHS.ways, WaysMap) : null)

/** `fieldnotes/*.md`, every one that fits. */
export function readFieldNotes(dir: string): FieldNote[] {
  return listFiles(dir, 'fieldnotes', '.md').flatMap((rel) => {
    const n = parseFieldNote(readFileSync(join(dir, rel), 'utf8'))
    return n ? [n] : []
  })
}

/** Decided 8.3: what the 3-day review said had moved, one file a day, `mind/reviews/<date>.md`. */
export const REVIEW_NOTES_DIR = 'mind/reviews'
export interface ReviewNote {
  /** The local date it was written. */
  date: string
  /** When, as a timestamp. */
  at: string
  text: string
}
/** The text of a review note file as the writer makes it: a heading, the time in italics, the text. */
export const formatReviewNote = (n: ReviewNote): string => `# What moved, ${n.date}\n\n*${n.at}*\n\n${n.text.trim()}\n`
export function parseReviewNote(date: string, file: string): ReviewNote | null {
  const m = /^# What moved, [^\n]*\n\n\*(\d{4}-\d{2}-\d{2}T[^*\n]+)\*\n\n([\s\S]+?)\n*$/.exec(file.replace(/\r\n/g, '\n'))
  return m && Number.isFinite(Date.parse(m[1]!)) ? { date, at: m[1]!, text: m[2]! } : null
}
/** Every review note that fits, oldest first. A missing folder gives none. */
export function readReviewNotes(dir: string): ReviewNote[] {
  return listFiles(dir, REVIEW_NOTES_DIR, '.md').flatMap((rel) => {
    const date = rel.split('/').at(-1)!.slice(0, -3)
    const n = /^\d{4}-\d{2}-\d{2}$/.test(date) ? parseReviewNote(date, readFileSync(join(dir, rel), 'utf8')) : null
    return n ? [n] : []
  })
}
/** The newest review note, or null. This is what the next morning is given. */
export const readLatestReviewNote = (dir: string): ReviewNote | null => readReviewNotes(dir).at(-1) ?? null

/** `mind/hints.json`, or none. */
export const readHints = (dir: string): Hints => readJson(dir, V5_PATHS.hints, Hints, [])

/** `mind/searches/<date>.json`, or null for a day with none. */
export const readSearchDay = (dir: string, date: string): SearchDay | null => (existsSync(join(dir, V5_PATHS.searchDay(date))) ? readJson(dir, V5_PATHS.searchDay(date), SearchDay) : null)

/** `mind/audience.json`, or no weeks. */
export const readAudience = (dir: string): Audience => readJson(dir, V5_PATHS.audience, Audience, {})

const normalize = (text: string) => text.replace(/\r\n/g, '\n')

/** Writes a JSON file the way the repo keeps it. Returns whether the content changed. */
export function writeJson(dir: string, rel: string, value: unknown): boolean {
  const full = join(dir, rel)
  const text = `${JSON.stringify(value, null, 2)}\n`
  if (existsSync(full) && normalize(readFileSync(full, 'utf8')) === text) return false
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
  return true
}

/** A text file of the world, or null if it isn't there. */
export function readText(dir: string, rel: string): string | null {
  const full = join(dir, rel)
  return existsSync(full) ? readFileSync(full, 'utf8') : null
}

/** Writes a text file (a journal entry, the memory summary). Returns whether the content changed. */
export function writeText(dir: string, rel: string, text: string): boolean {
  const full = join(dir, rel)
  if (existsSync(full) && normalize(readFileSync(full, 'utf8')) === text) return false
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, text)
  return true
}

/** Writes a binary file (a thumbnail). Returns whether the content changed. */
export function writeBytes(dir: string, rel: string, bytes: Buffer): boolean {
  const full = join(dir, rel)
  if (existsSync(full) && readFileSync(full).equals(bytes)) return false
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, bytes)
  return true
}

export function deleteFile(dir: string, rel: string): void {
  rmSync(join(dir, rel), { force: true })
}
