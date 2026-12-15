import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Forkling, Hints, MindConfig, MindState, POINTS_HELD_MAX, Powers } from '@forkling/schema'
import { localDate } from '@forkling/sim'
import type { MigrationPlan, Move } from './migrate.ts'
import { RENT_SENTENCE, withRentSentence } from './seed.ts'

/**
 * Merge's fresh start (docs/spec/v4/merge-fresh-start.md): everything Merge remembers, made and earned in its first life moves to
 * `archive/v1/` with the same relative paths, and the mind starts again from the template. Who it is (`forkling.json`, the seed), its
 * money (`brain/budget.json`, `brain/credits.json`), the engine's running state (`mind/config.json`, `sources.json`, `health.json`,
 * `ticks/`, `tools.json`, `notes-hidden.json`), the visitors (`notes/`, `memory/visitors.json`), the workflows and the pet-era
 * `archive/` stay as they are. Nothing is deleted. It is safe to run twice: a path whose `archive/v1/` copy exists is left alone, and a
 * fresh file is written only where the path is gone. Moving `mind/state.json` resets the points: the first waking tick grants the
 * daily amount. With `startPoints` the fresh state holds that many instead, topped up for today, so the first waking tick that day
 * grants nothing more and tomorrow adds the daily amount as usual (Roman, 21 November: a build session needs 300 in hand). Run it
 * on a clone, read the plan, then commit and push the result yourself.
 *
 * The second fresh start (spec v5 9) takes the archive's name: `archive: 'v2'` moves the life to `archive/v2/` and leaves `archive/v1/`
 * as it is. A life lived under v5 also leaves its quest: proposals, acts and their outbox, the map, field notes, powers, hints and
 * searches move with the rest. A fresh start to `v2` or later also sets `forkling.dayOne` to the world's date, so the day counter
 * starts at 1 (decided 1.4); the first one (`v1`) writes nothing new to `forkling.json`, as before.
 *
 * The start of a v5 life (`v5`, the command's `--v5`; `docs/ops/v5-fresh-start.md`) is the same run plus what a v4 world lacks:
 * `v5.on` in `mind/config.json` with everything else there kept, the approved rent sentence in `self/seed.md` and no other character
 * of it changed, an empty `brain/credits.json` and the template's `.gitignore` where the world has none, the template's workflows
 * with `FORKLING_REF` at the given tag, the owner's first name (and the tip link, only when one is given) in `forkling.json`, and
 * `mind/powers.json` as an empty list (the engine writes that file only when a power changes, and without it the site's quest page
 * says the powers are not known), and `mind/hints.json` the same way (without it the page says it is not known whether there are hints).
 * Each of these is written only where it differs, so a second run is a no-op here too. Without `v5` none of it is looked at.
 *
 * `dayOne` names the day the new life starts: day 1 in `forkling.json` and the day the start points are for. Without it both are
 * the date at run time, so a run late in the evening makes the next morning day 2 with a daily grant on top of the start points.
 * With it the command can run the night before: the world must stay asleep until that day (an awake tick before it would take the
 * daily grant, and the day itself would add another).
 */
export const FRESH_ARCHIVE = 'archive/v1'

/** `archive/<name>` for a life's name: `v1`, `v2` and so on. */
export function freshArchive(name: string): string {
  if (!/^v[1-9]\d{0,2}$/.test(name)) throw new Error(`the archive's name is v and a number, like v2, not "${name}"`)
  return `archive/${name}`
}

/** What Merge v1 remembered, made and earned, outside `memory/` (whose every entry but the visitors moves too). */
const MOVED = [
  'brain/interests.json',
  'brain/persona.md',
  'mind/goals.json',
  'mind/wants.json',
  'mind/state.json',
  'mind/builds',
  'journal',
  'notebook',
  'souvenirs',
  'trails',
  'works',
  'places',
  'art',
  'self/page.md',
  'self/page-history',
  'self/about.md',
  'self/history',
  'self/requests',
  'projects',
  'requests',
  'wishes',
  // A life under v5 (spec v5 9): its quest. The audience numbers are about visitors and stay, as the visitors do.
  'proposals',
  'acts',
  'outbox',
  'quest',
  'fieldnotes',
  'mind/powers.json',
  'mind/hints.json',
  'mind/searches',
  // What the 3-day reviews said had moved (decided 8.3): the old life's own words about itself.
  'mind/reviews',
]

/** Where the points of a `--start-points` fresh state came from, in its one grant. */
export const FRESH_START_SOURCE = 'fresh start'

/** A fresh plan, and the points the fresh state starts with when it is written with them. */
export interface FreshPlan extends MigrationPlan {
  startPoints?: number
  /** The day the start points are for (the world's own date). */
  startDay?: string
  /** Where the life goes: `archive/v1`, `archive/v2`, ... */
  archive: string
  /** The day 1 written to `forkling.json` (a fresh start to v2 or later that changes something), else absent. */
  dayOne?: string
  /** What the start of a v5 life adds (`--v5`), each part only where it changes something. Absent without `v5`. */
  v5?: FreshV5Plan
}

/** The v5 part of a fresh plan. */
export interface FreshV5Plan {
  /** `mind/config.json` gets `v5.on`. */
  config: boolean
  /** `self/seed.md` before and after the rent sentence, or null when it is already there. */
  seed: { before: string; after: string } | null
  /** Files copied from the template because the world has none: `brain/credits.json`, `.gitignore`. */
  copies: string[]
  /** Workflow files written from the template (those that differ from it at this ref). */
  workflows: string[]
  /** The tag `FORKLING_REF` is pinned to, or null for the template's own. */
  ref: string | null
  /** Keys set in `forkling.json`: `ownerName`, `tipUrl`. */
  forkling: Record<string, string>
  /** `mind/powers.json` is written as an empty list: the old one moved with the life, or there was none. */
  powers: boolean
  /** `mind/hints.json` is written as an empty list, for the same reason. */
  hints: boolean
}

/** What `--v5` takes. */
export interface FreshV5Options {
  /** The engine tag the world's workflows are pinned to (`FORKLING_REF`), like `v0.20.0`. Without it the template's own. */
  ref?: string
  /** The owner's first name, written when it differs. Without it "Roman" is written only where the world has none. */
  ownerName?: string
  /** The tip link. Written only when given. */
  tipUrl?: string
}

export interface FreshOptions {
  apply: boolean
  /** Points in hand in the fresh `mind/state.json`, a whole number from 0 to POINTS_HELD_MAX. */
  startPoints?: number
  now?: () => Date
  /** The archive's name, `v1` (default) or later. */
  archive?: string
  /** The day the new life starts (`YYYY-MM-DD`, today or up to 7 days ahead in the world's time zone). Default: the date at run time. */
  dayOne?: string
  /** The start of a v5 life. */
  v5?: FreshV5Options
}

/** In `memory/`, only the visitors stay, so people who wrote are still known by name. */
const MEMORY_KEPT = new Set(['visitors.json'])

/** The fresh mind's files, copied from the template only where the path is now gone. */
const START_FROM_TEMPLATE = [
  'places/home.json',
  'places/workshop.json',
  'memory/beliefs.json',
  'memory/people.json',
  'memory/summary.md',
  'memory/stream/.gitkeep',
  'mind/goals.json',
  'mind/state.json',
  'brain/interests.json',
  'journal/.gitkeep',
  'notebook/.gitkeep',
  'souvenirs/.gitkeep',
  'trails/.gitkeep',
  'projects/.gitkeep',
  'requests/.gitkeep',
  'works/.gitkeep',
  'wishes/.gitkeep',
  'proposals/.gitkeep',
  'acts/.gitkeep',
  'outbox/.gitkeep',
  'quest/.gitkeep',
  'fieldnotes/.gitkeep',
]

function candidates(world: string): string[] {
  const memory = join(world, 'memory')
  const inMemory = existsSync(memory)
    ? readdirSync(memory)
        .filter((name) => !MEMORY_KEPT.has(name))
        .sort()
        .map((name) => `memory/${name}`)
    : []
  return [...inMemory, ...MOVED]
}

/**
 * A path that holds only what the template starts a world with (a fresh file, or a folder of `.gitkeep`s) is not Merge's: it was written by
 * an earlier run, or never used. Leaving it keeps a second run a no-op even for a path the first run had nothing of to archive.
 */
function isFresh(world: string, template: string, rel: string): boolean {
  const here = join(world, rel)
  const there = join(template, rel)
  if (statSync(here).isDirectory()) return readdirSync(here).every((name) => isFresh(world, template, `${rel}/${name}`))
  if (rel === 'mind/state.json' && isStartPointsState(readFileSync(here, 'utf8'))) return true
  return existsSync(there) && statSync(there).isFile() && readFileSync(here).equals(readFileSync(there))
}

/** A state this command wrote with start points and nothing has touched since: only the allowance and its one fresh-start grant. */
function isStartPointsState(text: string): boolean {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>
    const state = MindState.parse(raw)
    return Object.keys(raw).every((k) => k === 'allowance' || k === 'grants') && state.grants?.length === 1 && state.grants[0]!.source === FRESH_START_SOURCE
  } catch {
    return false
  }
}

function timezoneOf(world: string): string {
  const forkling = JSON.parse(readFileSync(join(world, 'forkling.json'), 'utf8')) as { timezone?: unknown }
  return typeof forkling.timezone === 'string' ? forkling.timezone : 'Europe/Stockholm'
}

/** The fresh `mind/state.json` that holds `points` for today (spec v4 5.2: the daily grant comes only when the day changes). */
export function startPointsState(points: number, now: Date, timezone: string, day: string = localDate(timezone, now.getTime())): Pick<MindState, 'allowance' | 'grants'> {
  const state = { allowance: { points, day }, grants: [{ at: now.toISOString(), points, source: FRESH_START_SOURCE }] }
  MindState.parse(state)
  return state
}

/** The most days ahead a `dayOne` may be: the command runs the night before, and a typed-wrong year must not pass. */
const DAY_ONE_AHEAD = 7

function checkedDayOne(dayOne: string, today: string): string {
  const ms = Date.parse(`${dayOne}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayOne) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== dayOne) throw new Error(`day one is a date like 2026-12-16, not "${dayOne}"`)
  const ahead = Math.round((ms - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (ahead < 0 || ahead > DAY_ONE_AHEAD) throw new Error(`day one must be today (${today}) or at most ${DAY_ONE_AHEAD} days ahead, not ${dayOne}`)
  return dayOne
}

const WORKFLOWS = '.github/workflows'
const POWERS_FILE = 'mind/powers.json'
/** No powers: what a v5 life starts with. The schema's own empty value (`Powers`, a list), as `readPowers` reads it. */
const EMPTY_POWERS = '[]\n'

/** A powers file that holds no power: this command's own, or a life that was never granted one. Nothing of the old life is in it. */
function isEmptyPowers(text: string): boolean {
  try {
    return Powers.parse(JSON.parse(text)).length === 0
  } catch {
    return false
  }
}

const HINTS_FILE = 'mind/hints.json'
/** No hints: the schema's own empty value (`Hints`, a list), as `readHints` and the site's quest page read it ("has not sent a hint"). */
const EMPTY_HINTS = '[]\n'

function isEmptyHints(text: string): boolean {
  try {
    return Hints.parse(JSON.parse(text)).length === 0
  } catch {
    return false
  }
}
const REF_LINE = /^([ \t]*FORKLING_REF:[ \t]*)\S+[ \t]*$/m

/** A template workflow's text with `FORKLING_REF` at `ref`. A file with no such line (the heartbeat) comes back as it is. */
export function pinnedWorkflow(text: string, ref: string | null): string {
  return ref === null ? text : text.replace(REF_LINE, `$1${ref}`)
}

function readJsonObject(path: string): Record<string, unknown> {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${path} is not a JSON object`)
  return raw as Record<string, unknown>
}

/** What the start of a v5 life would change in this world, reading only. */
function planV5(world: string, template: string, o: FreshV5Options, powers: boolean, hints: boolean): FreshV5Plan {
  if (o.ref !== undefined && !/^v\d+\.\d+\.\d+$/.test(o.ref)) throw new Error(`the ref is a release tag like v0.20.0, not "${o.ref}"`)
  const ref = o.ref ?? null
  const configPath = join(world, 'mind/config.json')
  const config = existsSync(configPath) ? readJsonObject(configPath) : {}
  // A config the engine would refuse is not switched on: fix it first.
  const on = MindConfig.parse(config).v5.on

  const seedPath = join(world, 'self/seed.md')
  if (!existsSync(seedPath)) throw new Error(`${world} has no self/seed.md: a v5 start adds one sentence to the world's own seed and writes no seed of its own`)
  const before = readFileSync(seedPath, 'utf8')
  const after = withRentSentence(before)

  const copies = ['brain/credits.json', '.gitignore'].filter((rel) => !existsSync(join(world, rel)) && existsSync(join(template, rel)))
  const from = join(template, WORKFLOWS)
  const workflows = (existsSync(from) ? readdirSync(from) : [])
    .filter((name) => name.endsWith('.yml'))
    .sort()
    .filter((name) => {
      const here = join(world, WORKFLOWS, name)
      return !existsSync(here) || readFileSync(here, 'utf8') !== pinnedWorkflow(readFileSync(join(from, name), 'utf8'), ref)
    })
    .map((name) => `${WORKFLOWS}/${name}`)

  const forkling = readJsonObject(join(world, 'forkling.json'))
  const sets: Record<string, string> = {}
  if (o.ownerName !== undefined ? forkling.ownerName !== o.ownerName : forkling.ownerName === undefined) sets.ownerName = o.ownerName ?? 'Roman'
  if (o.tipUrl !== undefined && forkling.tipUrl !== o.tipUrl) sets.tipUrl = o.tipUrl
  if (Object.keys(sets).length > 0) Forkling.parse({ ...forkling, ...sets })
  return { config: !on, seed: after === before ? null : { before, after }, copies, workflows, ref, forkling: sets, powers, hints }
}

const v5Changes = (v: FreshV5Plan | undefined): number => (v ? Number(v.config) + Number(v.seed !== null) + Number(v.powers) + Number(v.hints) + v.copies.length + v.workflows.length + Object.keys(v.forkling).length : 0)

function applyV5(world: string, template: string, v: FreshV5Plan): void {
  if (v.config) {
    const path = join(world, 'mind/config.json')
    const config = existsSync(path) ? readJsonObject(path) : {}
    const old = typeof config.v5 === 'object' && config.v5 !== null ? (config.v5 as Record<string, unknown>) : {}
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify({ ...config, v5: { ...old, on: true } }, null, 2)}\n`)
  }
  if (v.seed) writeFileSync(join(world, 'self/seed.md'), v.seed.after)
  for (const rel of v.copies) {
    mkdirSync(dirname(join(world, rel)), { recursive: true })
    copyFileSync(join(template, rel), join(world, rel))
  }
  if (v.powers) {
    mkdirSync(join(world, 'mind'), { recursive: true })
    writeFileSync(join(world, POWERS_FILE), EMPTY_POWERS)
  }
  if (v.hints) {
    mkdirSync(join(world, 'mind'), { recursive: true })
    writeFileSync(join(world, HINTS_FILE), EMPTY_HINTS)
  }
  for (const rel of v.workflows) {
    mkdirSync(dirname(join(world, rel)), { recursive: true })
    writeFileSync(join(world, rel), pinnedWorkflow(readFileSync(join(template, rel), 'utf8'), v.ref))
  }
}

export function migrateFresh(world: string, template: string, opts: FreshOptions): FreshPlan {
  if (!existsSync(join(world, 'forkling.json'))) throw new Error(`${world} is not a world: it has no forkling.json`)
  const { startPoints } = opts
  if (startPoints !== undefined && !(Number.isInteger(startPoints) && startPoints >= 0 && startPoints <= POINTS_HELD_MAX))
    throw new Error(`start points must be a whole number from 0 to ${POINTS_HELD_MAX}, not ${startPoints}`)
  const now = (opts.now ?? (() => new Date()))()
  const archive = freshArchive(opts.archive ?? 'v1')
  const dayOne = opts.dayOne === undefined ? undefined : checkedDayOne(opts.dayOne, localDate(timezoneOf(world), now.getTime()))

  const moves: Move[] = candidates(world)
    .filter((rel) => existsSync(join(world, rel)) && !existsSync(join(world, archive, rel)) && !isFresh(world, template, rel))
    // Only in a v5 start: an empty powers file is the fresh one, so a second run leaves it. Without `v5` it moves as before.
    .filter((rel) => !(opts.v5 && rel === POWERS_FILE && isEmptyPowers(readFileSync(join(world, rel), 'utf8'))))
    .filter((rel) => !(opts.v5 && rel === HINTS_FILE && isEmptyHints(readFileSync(join(world, rel), 'utf8'))))
    .map((rel) => ({ from: rel, to: `${archive}/${rel}` }))
  const moved = moves.map((m) => m.from)
  const gone = (rel: string) => moved.some((m) => rel === m || rel.startsWith(`${m}/`)) || !existsSync(join(world, rel))
  const writes = START_FROM_TEMPLATE.filter((rel) => gone(rel) && existsSync(join(template, rel)))
  const plan: FreshPlan = { moves, writes, removes: [], applied: opts.apply, archive }
  if (archive !== FRESH_ARCHIVE && moves.length > 0) plan.dayOne = dayOne ?? localDate(timezoneOf(world), now.getTime())
  const freshState = startPoints !== undefined && writes.includes('mind/state.json') ? startPointsState(startPoints, now, timezoneOf(world), dayOne) : null
  if (freshState) {
    plan.startPoints = startPoints
    plan.startDay = freshState.allowance!.day
  }
  if (opts.v5) plan.v5 = planV5(world, template, opts.v5, gone(POWERS_FILE), gone(HINTS_FILE))
  if (!opts.apply) return plan

  for (const { from, to } of moves) {
    mkdirSync(dirname(join(world, to)), { recursive: true })
    renameSync(join(world, from), join(world, to))
  }
  for (const rel of writes) {
    mkdirSync(dirname(join(world, rel)), { recursive: true })
    if (rel === 'mind/state.json' && freshState) writeFileSync(join(world, rel), `${JSON.stringify(freshState, null, 2)}\n`)
    else copyFileSync(join(template, rel), join(world, rel))
  }
  if (plan.v5) applyV5(world, template, plan.v5)
  const sets = { ...(plan.dayOne ? { dayOne: plan.dayOne } : {}), ...plan.v5?.forkling }
  if (Object.keys(sets).length > 0) {
    const path = join(world, 'forkling.json')
    const forkling = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    writeFileSync(path, `${JSON.stringify({ ...forkling, ...sets }, null, 2)}\n`)
  }
  return plan
}

/** What the command prints about the v5 part of a plan. */
function v5PlanLines(v: FreshV5Plan): string[] {
  const lines: string[] = []
  if (v.config) lines.push('  set    mind/config.json v5.on to true (everything else there is kept)')
  if (v.seed) lines.push('  add    self/seed.md gets one sentence, and nothing else in it changes:', `           "${RENT_SENTENCE}"`, '         before:', `           ${v.seed.before.trimEnd()}`, '         after:', `           ${v.seed.after.trimEnd()}`)
  for (const rel of v.copies) lines.push(`  write  ${rel} (${rel === 'brain/credits.json' ? 'empty' : 'the template\'s'}; the world has none)`)
  for (const rel of v.workflows) lines.push(`  write  ${rel} (the template's)`)
  if (v.workflows.length > 0 && v.ref) lines.push(`         FORKLING_REF in the workflows: ${v.ref}`)
  for (const [key, value] of Object.entries(v.forkling)) lines.push(`  set    forkling.json ${key} to ${value}`)
  if (v.powers) lines.push(`  write  ${POWERS_FILE} (an empty list: no powers yet)`)
  if (v.hints) lines.push(`  write  ${HINTS_FILE} (an empty list: no hints yet)`)
  return lines
}

/** What the command prints about a plan. */
export function freshPlanLines(plan: FreshPlan): string[] {
  const lines = [plan.applied ? 'Done. What changed:' : 'Dry run. This is what it would do:']
  for (const m of plan.moves) lines.push(`  move   ${m.from} -> ${m.to}`)
  for (const w of plan.writes)
    lines.push(w === 'mind/state.json' && plan.startPoints !== undefined ? `  write  ${w} (${plan.startPoints} start points for ${plan.startDay})` : `  write  ${w}`)
  if (plan.dayOne) lines.push(`  set    forkling.json dayOne to ${plan.dayOne} (day 1)`)
  if (plan.v5) lines.push(...v5PlanLines(plan.v5))
  if (plan.moves.length + plan.writes.length + v5Changes(plan.v5) === 0) lines.push(`  nothing to do: this world has had its fresh start (${plan.archive}/ is there).`)
  else if (!plan.applied) lines.push('', 'Run again with --apply to do it.')
  return lines
}
