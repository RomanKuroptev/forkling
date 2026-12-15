import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { BudgetLedger, Hints, Interests, MindState, POINTS_HELD_MAX, Powers } from '@forkling/schema'
import { DAILY_POINTS } from '@forkling/sim'
import { SESSION_LIMITS } from '../src/builds/session.ts'
import { FRESH_ARCHIVE, freshPlanLines, migrateFresh } from '../src/migrate-fresh.ts'
import { DEFAULT_SEED, RENT_SENTENCE, withRentSentence } from '../src/seed.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { readMindConfig } from '../src/tick/variety.ts'
import { readHints, readPowers, readWorld } from '../src/world.ts'
import { loadQuest } from '../../site/src/quest-data.ts'
import { syncPowers } from '../src/acts/powers.ts'

const template = fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url))

let world: string
const put = (rel: string, content: string) => {
  const full = join(world, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}
const text = (rel: string) => readFileSync(join(world, rel), 'utf8')

/** Files that must come through byte for byte. */
const KEPT: Record<string, string> = {
  'self/seed.md': 'I am Merge, an AI with a cat body.\n',
  'brain/budget.json': JSON.stringify({ month: '2026-11', spentUsd: 9.87, capUsd: 12 }),
  'brain/credits.json': JSON.stringify({ credits: [] }),
  'mind/config.json': '{}',
  'mind/sources.json': '{}',
  'mind/health.json': '{"ok":true}',
  'mind/ticks/2026-11-20.jsonl': '{"at":"x"}\n',
  'mind/notes-hidden.json': '[]',
  'notes/n-2026-11-16-cd4487.json': '{"id":"n-2026-11-16-cd4487"}',
  'memory/visitors.json': '{}',
  '.github/workflows/mind.yml': 'name: mind',
  'archive/journal/2026-10-31.md': '# The first morning\n\nI looked at the sea.\n',
  'archive/memory/summary.md': 'Pet memory.',
  'archive/mind/goals.json': '{"pet":true}',
}

beforeEach(() => {
  world = mkdtempSync(join(tmpdir(), 'merge-fresh-'))
  const forkling = JSON.parse(readFileSync(join(template, 'forkling.json'), 'utf8')) as Record<string, unknown>
  put('forkling.json', `${JSON.stringify({ ...forkling, name: 'Merge', seed: 20260101, timezone: 'Europe/Stockholm' }, null, 2)}\n`)
  for (const [rel, content] of Object.entries(KEPT)) put(rel, content)
  // Merge's v1 life: memory, goals, wants, points, diary, notebook, souvenirs, trails, works, places, its page, projects and requests.
  put('memory/beliefs.json', '[{"id":"b1","text":"Check the terrain model first."}]')
  put('memory/people.json', '[]')
  put('memory/summary.md', '## Terrain first\nLidar.')
  put('memory/stream/2026-11-20.jsonl', '{"kind":"wake"}\n')
  put('memory/timeline/2026-11-20.jsonl', '{"verb":"wander"}\n')
  put('memory/odd.json', '{}')
  put('brain/interests.json', '{"topics":{"lidar":{}},"current":null,"past":[]}')
  put('mind/goals.json', '{"long":{"text":"lidar"}}')
  put('mind/wants.json', '{"items":[]}')
  put('mind/state.json', JSON.stringify({ lastPlanDate: '2026-11-20', allowance: { points: 411, day: '2026-11-20' }, grants: [{ at: '2026-11-20T05:48:23.565Z', points: 300, source: 'daily' }] }))
  put('mind/builds/a.json', '{}')
  put('journal/.gitkeep', '')
  put('journal/2026-11-19.md', '# A Day of Odd Languages\n\nI read about Thue.\n')
  put('notebook/writing/turing.md', '# Turing Tarpit')
  put('souvenirs/2026-11-13-airborne-lidar.json', '{"id":"2026-11-13-airborne-lidar"}')
  put('trails/2026-11-12-1.json', '{"id":"2026-11-12-1"}')
  put('works/stand-still/meta.json', '{"id":"stand-still"}')
  put('works/stand-still/index.html', '<p>still</p>')
  put('places/home.json', '{"id":"home","changed":true}')
  put('places/workshop.json', '{"id":"workshop","changed":true}')
  put('places/grown-place-10.json', '{"id":"grown-place-10"}')
  put('self/page.md', 'Notes to myself. Check the terrain model.')
  put('self/page-history/2026-11-18T10-00-00Z.md', 'Older notes.')
  put('self/about.md', 'I am a cat who reads about lidar.')
  put('projects/p1/project.json', '{}')
  put('requests/workshop.md', '---\nid: "workshop"\n---\n')
  put('self/requests/r1.md', 'A tool.')
})

describe('migrate-fresh: Merge v1 archived, the mind starts again', () => {
  it('says what it would do on a dry run, and changes nothing', () => {
    const plan = migrateFresh(world, template, { apply: false })
    expect(plan.applied).toBe(false)
    expect(plan.moves).toEqual(expect.arrayContaining([{ from: 'journal', to: 'archive/v1/journal' }, { from: 'memory/beliefs.json', to: 'archive/v1/memory/beliefs.json' }, { from: 'mind/state.json', to: 'archive/v1/mind/state.json' }]))
    expect(plan.writes).toEqual(expect.arrayContaining(['places/home.json', 'mind/state.json', 'memory/beliefs.json']))
    expect(plan.removes).toEqual([])
    expect(existsSync(join(world, FRESH_ARCHIVE))).toBe(false)
    expect(text('journal/2026-11-19.md')).toContain('Thue')
    expect(text('places/home.json')).toContain('changed')
  })

  it('moves the old life to archive/v1 with the same relative paths', () => {
    migrateFresh(world, template, { apply: true })
    const moved = [
      'memory/beliefs.json',
      'memory/people.json',
      'memory/summary.md',
      'memory/stream/2026-11-20.jsonl',
      'memory/timeline/2026-11-20.jsonl',
      'memory/odd.json',
      'brain/interests.json',
      'mind/goals.json',
      'mind/wants.json',
      'mind/state.json',
      'mind/builds/a.json',
      'journal/2026-11-19.md',
      'notebook/writing/turing.md',
      'souvenirs/2026-11-13-airborne-lidar.json',
      'trails/2026-11-12-1.json',
      'works/stand-still/meta.json',
      'places/home.json',
      'places/grown-place-10.json',
      'self/page.md',
      'self/page-history/2026-11-18T10-00-00Z.md',
      'self/about.md',
      'projects/p1/project.json',
      'requests/workshop.md',
      'self/requests/r1.md',
    ]
    for (const rel of moved) expect(existsSync(join(world, 'archive/v1', rel)), rel).toBe(true)
    expect(text('archive/v1/journal/2026-11-19.md')).toContain('Thue')
    expect(text('archive/v1/places/home.json')).toContain('changed')
    for (const rel of ['memory/timeline', 'memory/odd.json', 'mind/wants.json', 'mind/builds', 'works', 'places/grown-place-10.json', 'self/page.md', 'self/page-history', 'self/about.md', 'projects/p1', 'requests/workshop.md', 'self/requests', 'notebook/writing']) {
      expect(existsSync(join(world, rel)), rel).toBe(false)
    }
  })

  it('keeps who it is, its money, its running state, its visitors and the pet-era archive byte for byte', () => {
    migrateFresh(world, template, { apply: true })
    for (const [rel, content] of Object.entries(KEPT)) expect(text(rel), rel).toBe(content)
    expect(BudgetLedger.parse(JSON.parse(text('brain/budget.json'))).spentUsd).toBe(9.87)
    expect(readdirSync(join(world, 'archive')).sort()).toEqual(['journal', 'memory', 'mind', 'v1'])
    expect(readdirSync(join(world, 'archive/journal'))).toEqual(['2026-10-31.md'])
    expect(existsSync(join(world, 'archive/v1/memory/visitors.json'))).toBe(false)
  })

  it('writes the fresh starting files from the template', () => {
    migrateFresh(world, template, { apply: true })
    const same = (rel: string) => expect(text(rel), rel).toBe(readFileSync(join(template, rel), 'utf8'))
    for (const rel of ['places/home.json', 'places/workshop.json', 'memory/beliefs.json', 'memory/people.json', 'memory/summary.md', 'mind/goals.json', 'mind/state.json', 'brain/interests.json']) same(rel)
    for (const dir of ['journal', 'notebook', 'souvenirs', 'trails', 'projects', 'requests', 'memory/stream']) expect(readdirSync(join(world, dir)), dir).toEqual(['.gitkeep'])
    expect(readdirSync(join(world, 'places')).sort()).toEqual(['home.json', 'workshop.json'])
  })

  it('leaves a world the engine reads, with no points in hand so the first waking tick grants the starting amount', () => {
    migrateFresh(world, template, { apply: true })
    const w = readWorld(world, () => '2026-11')
    expect(w.goals).toEqual({})
    expect(w.beliefs).toEqual([])
    expect(w.page).toBe('')
    expect(w.about).toBe('')
    expect(w.budget.spentUsd).toBe(9.87)
    expect(w.mindState.allowance).toBeUndefined()
    expect(w.mindState.grants).toBeUndefined()
    expect(Interests.parse(w.interests).topics).toEqual({})
    expect(MindState.parse(JSON.parse(text('archive/v1/mind/state.json'))).allowance?.points).toBe(411)
  })

  it('does nothing the second time and keeps the archive as it was', () => {
    migrateFresh(world, template, { apply: true })
    put('journal/2026-11-21.md', '# The first new day')
    const again = migrateFresh(world, template, { apply: true })
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
    expect(text('archive/v1/journal/2026-11-19.md')).toContain('Thue')
    expect(existsSync(join(world, 'archive/v1/journal/2026-11-21.md'))).toBe(false)
    expect(text('journal/2026-11-21.md')).toBe('# The first new day')
  })

  it('is a no-op the second time also for paths the first run had nothing of (it wrote them fresh)', () => {
    for (const rel of ['memory/people.json', 'projects', 'requests', 'self/requests']) rmSync(join(world, rel), { recursive: true })
    const first = migrateFresh(world, template, { apply: true })
    expect(first.writes).toEqual(expect.arrayContaining(['memory/people.json', 'projects/.gitkeep', 'requests/.gitkeep']))
    const again = migrateFresh(world, template, { apply: false })
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
  })

  it('refuses a folder that is not a world', () => {
    const empty = mkdtempSync(join(tmpdir(), 'not-a-world-'))
    expect(() => migrateFresh(empty, template, { apply: true })).toThrow(/forkling\.json/)
  })
})

describe('migrate-fresh --start-points: the fresh Merge starts with points in hand (Roman, 21 November)', () => {
  // 10:00 in Stockholm on 21 November; 23:30 UTC on the 20th is already the 21st there.
  const NOW = new Date('2026-11-21T09:00:00Z')
  const fresh = (n: number, now = NOW) => migrateFresh(world, template, { apply: true, startPoints: n, now: () => now })

  it('writes a fresh state holding the points, for today in Stockholm, with one grant saying where they came from', () => {
    const plan = fresh(500)
    expect(plan.startPoints).toBe(500)
    expect(MindState.safeParse(JSON.parse(text('mind/state.json'))).success).toBe(true)
    expect(JSON.parse(text('mind/state.json'))).toEqual({ allowance: { points: 500, day: '2026-11-21' }, grants: [{ at: '2026-11-21T09:00:00.000Z', points: 500, source: 'fresh start' }] })
    const w = readWorld(world, () => '2026-11')
    expect(w.mindState.allowance).toEqual({ points: 500, day: '2026-11-21' })
    expect(MindState.parse(JSON.parse(text('archive/v1/mind/state.json'))).allowance?.points).toBe(411)
  })

  it('takes the day in Stockholm, not in UTC', () => {
    fresh(500, new Date('2026-11-20T23:30:00Z'))
    expect(MindState.parse(JSON.parse(text('mind/state.json'))).allowance?.day).toBe('2026-11-21')
  })

  it('500 is enough for a build session to start (a session needs 300 in hand)', () => {
    fresh(500)
    expect(readWorld(world, () => '2026-11').mindState.allowance!.points).toBeGreaterThanOrEqual(SESSION_LIMITS.startPoints)
  })

  it('a waking tick that day adds no daily grant; the next day adds it as usual', async () => {
    fresh(500)
    const cat = loadSpecies('cat')
    const deps = (at: string) => ({ now: new Date(at), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    await runTick(world, deps('2026-11-21T09:10:00Z'))
    const same = MindState.parse(JSON.parse(text('mind/state.json')))
    expect(same.allowance).toEqual({ points: 500, day: '2026-11-21' })
    expect(same.grants!.map((g) => g.source)).toEqual(['fresh start'])
    await runTick(world, deps('2026-11-22T09:10:00Z'))
    const next = MindState.parse(JSON.parse(text('mind/state.json')))
    expect(next.allowance!.day).toBe('2026-11-22')
    expect(next.allowance!.points).toBe(500 + DAILY_POINTS)
    expect(next.grants!.map((g) => g.source)).toEqual(['fresh start', 'daily'])
  })

  it('says the start points on a dry run and writes nothing', () => {
    const plan = migrateFresh(world, template, { apply: false, startPoints: 500, now: () => NOW })
    expect(plan.startPoints).toBe(500)
    expect(plan.writes).toContain('mind/state.json')
    const lines = freshPlanLines(plan).join('\n')
    expect(lines).toMatch(/^Dry run/)
    expect(lines).toContain('write  mind/state.json (500 start points for 2026-11-21)')
    expect(MindState.parse(JSON.parse(text('mind/state.json'))).allowance?.points).toBe(411)
  })

  it('is a no-op the second time, and keeps the points already given', () => {
    fresh(500)
    const again = fresh(500, new Date('2026-11-22T09:00:00Z'))
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
    expect(again.startPoints).toBeUndefined()
    expect(MindState.parse(JSON.parse(text('mind/state.json'))).allowance).toEqual({ points: 500, day: '2026-11-21' })
  })

  it('is a no-op the second time also when Merge had no state to archive', () => {
    rmSync(join(world, 'mind/state.json'))
    fresh(500)
    const again = fresh(500)
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
  })

  it('without --start-points the fresh state is the template one, as before', () => {
    const plan = migrateFresh(world, template, { apply: true, now: () => NOW })
    expect(plan.startPoints).toBeUndefined()
    expect(text('mind/state.json')).toBe(readFileSync(join(template, 'mind/state.json'), 'utf8'))
  })

  it('refuses points that are not a whole number from 0 to the most that may be held', () => {
    for (const n of [-1, 1.5, POINTS_HELD_MAX + 1, Number.NaN]) expect(() => fresh(n), String(n)).toThrow(/start points/)
    expect(() => fresh(POINTS_HELD_MAX)).not.toThrow()
  })
})

describe('migrate-fresh --archive v2: the second fresh start (spec v5 9)', () => {
  const NOW = () => new Date('2027-01-03T23:30:00Z') // 00:30 on 4 January in Stockholm
  /** The first fresh start, then a life under v5 on top of it. */
  const livedTwice = () => {
    migrateFresh(world, template, { apply: true })
    put('journal/2026-12-20.md', '# Day 11\n\nI scouted jams.\n')
    put('proposals/pocket-jam-entry.md', '---\nid: "pocket-jam-entry"\n---\n')
    put('proposals/pocket-jam-entry.check.json', '{}')
    put('acts/a1.json', '{}')
    put('outbox/a1/post.txt', 'hello')
    put('quest/ways.json', '{"writtenAt":"2026-12-10T10:00:00Z","ways":[]}')
    put('fieldnotes/jams-say-yes.md', '---\nid: "jams-say-yes"\n---\n')
    put('mind/powers.json', '[]')
    put('mind/hints.json', '[]')
    put('mind/searches/2026-12-10.json', '{}')
    put('mind/audience.json', '{"weeks":[]}')
    put('mind/config.json', '{"v5":{"on":true}}')
  }

  it('moves the v5 life to archive/v2, quest included, and leaves archive/v1 and the audience as they were', () => {
    livedTwice()
    const v1Before = text('archive/v1/journal/2026-11-19.md')
    const plan = migrateFresh(world, template, { apply: true, archive: 'v2', now: NOW })
    expect(plan.archive).toBe('archive/v2')
    for (const rel of ['journal/2026-12-20.md', 'proposals/pocket-jam-entry.md', 'proposals/pocket-jam-entry.check.json', 'acts/a1.json', 'outbox/a1/post.txt', 'quest/ways.json', 'fieldnotes/jams-say-yes.md', 'mind/powers.json', 'mind/hints.json', 'mind/searches/2026-12-10.json'])
      expect(existsSync(join(world, 'archive/v2', rel)), rel).toBe(true)
    for (const dir of ['proposals', 'acts', 'outbox', 'quest', 'fieldnotes']) expect(readdirSync(join(world, dir)), dir).toEqual(['.gitkeep'])
    expect(existsSync(join(world, 'mind/powers.json'))).toBe(false)
    expect(text('mind/audience.json')).toBe('{"weeks":[]}')
    expect(text('mind/config.json')).toBe('{"v5":{"on":true}}')
    expect(text('archive/v1/journal/2026-11-19.md')).toBe(v1Before)
    expect(readdirSync(join(world, 'archive')).sort()).toEqual(['journal', 'memory', 'mind', 'v1', 'v2'])
  })

  it('sets day 1 to the world\'s own date, keeping the rest of forkling.json, and says so', () => {
    livedTwice()
    const before = JSON.parse(text('forkling.json')) as Record<string, unknown>
    const plan = migrateFresh(world, template, { apply: true, archive: 'v2', now: NOW })
    expect(plan.dayOne).toBe('2027-01-04')
    expect(JSON.parse(text('forkling.json'))).toEqual({ ...before, dayOne: '2027-01-04' })
    expect(freshPlanLines(plan)).toContain('  set    forkling.json dayOne to 2027-01-04 (day 1)')
  })

  it('on a dry run says the day 1 it would set and writes nothing', () => {
    livedTwice()
    const plan = migrateFresh(world, template, { apply: false, archive: 'v2', now: NOW })
    expect(plan.dayOne).toBe('2027-01-04')
    expect(JSON.parse(text('forkling.json')).dayOne).toBeUndefined()
    expect(existsSync(join(world, 'archive/v2'))).toBe(false)
  })

  it('is a no-op the second time, keeping day 1', () => {
    livedTwice()
    migrateFresh(world, template, { apply: true, archive: 'v2', now: NOW })
    const again = migrateFresh(world, template, { apply: true, archive: 'v2', now: () => new Date('2027-02-01T12:00:00Z') })
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
    expect(again.dayOne).toBeUndefined()
    expect(JSON.parse(text('forkling.json')).dayOne).toBe('2027-01-04')
    expect(freshPlanLines(again)).toContain('  nothing to do: this world has had its fresh start (archive/v2/ is there).')
  })

  it('the first fresh start still writes no day 1', () => {
    const plan = migrateFresh(world, template, { apply: true })
    expect(plan.dayOne).toBeUndefined()
    expect(JSON.parse(text('forkling.json')).dayOne).toBeUndefined()
  })

  it('refuses an archive name that is not v and a number', () => {
    for (const name of ['v0', 'two', '../v2', 'v2/x']) expect(() => migrateFresh(world, template, { apply: false, archive: name }), name).toThrow(/v and a number/)
  })
})

describe('migrate-fresh: the 3-day reviews move with the life', () => {
  it('mind/reviews goes to the archive', () => {
    put('mind/reviews/2026-11-19.md', 'Nothing moved toward the rent.\n')
    const plan = migrateFresh(world, template, { apply: true })
    expect(plan.moves).toContainEqual({ from: 'mind/reviews', to: 'archive/v1/mind/reviews' })
    expect(text('archive/v1/mind/reviews/2026-11-19.md')).toBe('Nothing moved toward the rent.\n')
    expect(existsSync(join(world, 'mind/reviews'))).toBe(false)
    expect(migrateFresh(world, template, { apply: false }).moves).toEqual([])
  })
})

describe('migrate-fresh --day-one: the new life starts on a named day', () => {
  // 23:30 in Stockholm on 15 December: the command runs the night before.
  const NOW = () => new Date('2026-12-15T22:30:00Z')

  it('day 1 and the start points are for that day, whenever the command runs', () => {
    const plan = migrateFresh(world, template, { apply: true, archive: 'v2', startPoints: 600, dayOne: '2026-12-16', now: NOW })
    expect(plan.dayOne).toBe('2026-12-16')
    expect(plan.startDay).toBe('2026-12-16')
    expect(JSON.parse(text('forkling.json')).dayOne).toBe('2026-12-16')
    expect(JSON.parse(text('mind/state.json'))).toEqual({ allowance: { points: 600, day: '2026-12-16' }, grants: [{ at: '2026-12-15T22:30:00.000Z', points: 600, source: 'fresh start' }] })
    expect(freshPlanLines(plan)).toEqual(expect.arrayContaining(['  write  mind/state.json (600 start points for 2026-12-16)', '  set    forkling.json dayOne to 2026-12-16 (day 1)']))
  })

  it('the first awake tick of that day adds no daily grant, and the day after adds it', async () => {
    migrateFresh(world, template, { apply: true, archive: 'v2', startPoints: 600, dayOne: '2026-12-16', now: NOW })
    const cat = loadSpecies('cat')
    const deps = (at: string) => ({ now: new Date(at), llm: null, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    await runTick(world, deps('2026-12-16T09:10:00Z'))
    expect(MindState.parse(JSON.parse(text('mind/state.json'))).allowance).toEqual({ points: 600, day: '2026-12-16' })
    await runTick(world, deps('2026-12-17T09:10:00Z'))
    const next = MindState.parse(JSON.parse(text('mind/state.json')))
    expect(next.allowance).toEqual({ points: 600 + DAILY_POINTS, day: '2026-12-17' })
    expect(next.grants!.map((g) => g.source)).toEqual(['fresh start', 'daily'])
  })

  it('without it the date at run time is used, as before', () => {
    const plan = migrateFresh(world, template, { apply: true, archive: 'v2', startPoints: 600, now: NOW })
    expect(plan.dayOne).toBe('2026-12-15')
    expect(plan.startDay).toBe('2026-12-15')
  })

  it('the first fresh start takes the day for its start points and still writes no day 1', () => {
    const plan = migrateFresh(world, template, { apply: true, startPoints: 500, dayOne: '2026-12-16', now: NOW })
    expect(plan.dayOne).toBeUndefined()
    expect(plan.startDay).toBe('2026-12-16')
    expect(JSON.parse(text('forkling.json')).dayOne).toBeUndefined()
  })

  it('refuses a day that is not a date, is in the past, or is more than 7 days ahead', () => {
    for (const day of ['tomorrow', '2026-12-32', '2026-2-1', '2026-12-14', '2026-12-23', '2027-12-16']) expect(() => migrateFresh(world, template, { apply: false, archive: 'v2', dayOne: day, now: NOW }), day).toThrow(/day one/)
    for (const day of ['2026-12-15', '2026-12-22']) expect(() => migrateFresh(world, template, { apply: false, archive: 'v2', dayOne: day, now: NOW }), day).not.toThrow()
  })
})

describe('migrate-fresh --v5: the start of a v5 life in one run', () => {
  const NOW = () => new Date('2026-12-15T22:30:00Z')
  const SEED = `${DEFAULT_SEED}\n`
  const OLD_MIND_YML = 'name: mind\nenv:\n  FORKLING_REF: v0.19.4\nsteps:\n  - run: git add -A\n'
  const CONFIG = '{\n  "variety": {\n    "sameTopicWrites": { "on": true, "limit": 3, "days": 7 },\n    "sameWorkTinker": { "on": true, "limit": 2 }\n  }\n}\n'
  const OPTS = { archive: 'v2', startPoints: 600, dayOne: '2026-12-16', now: NOW, v5: { ref: 'v0.20.0' } } as const
  const templateWorkflow = (name: string) => readFileSync(join(template, '.github/workflows', name), 'utf8')
  /** Merge as it is before its v5 start: a v4 world with its own seed, config and workflows, and no credits file, .gitignore or labels. */
  const v4Merge = () => {
    put('self/seed.md', SEED)
    put('mind/config.json', CONFIG)
    put('.github/workflows/mind.yml', OLD_MIND_YML)
    rmSync(join(world, 'brain/credits.json'))
  }
  /** Every file of the world with its text, to compare two states. */
  const snapshot = (dir = world, rel = ''): Record<string, string> =>
    Object.assign({}, ...readdirSync(join(dir, rel), { withFileTypes: true }).map((e) => (e.isDirectory() ? snapshot(dir, `${rel}${e.name}/`) : { [`${rel}${e.name}`]: readFileSync(join(dir, rel, e.name), 'utf8') })))

  it('the rent sentence is the approved one, word for word', () => {
    expect(RENT_SENTENCE).toBe(
      'You cost $23 a month to exist, and Roman pays it. You would like to pay your own rent, by any honest means you can find. Anything you earn beyond it is yours: more thinking, or whatever you want to do with it. You find all of this both reasonable and absurd.',
    )
    expect(readFileSync(fileURLToPath(new URL('../../../docs/decisions/2026-12-08-before-the-build.md', import.meta.url)), 'utf8')).toContain(`"${RENT_SENTENCE}"`)
  })

  it('goes into a seed after "…and you find your own limits funny.", changes no other character, and is added once', () => {
    const after = withRentSentence(SEED)
    expect(after).toContain(`and you find your own limits funny. ${RENT_SENTENCE} You like projects that are a bit too big for you`)
    expect(after.replace(` ${RENT_SENTENCE}`, '')).toBe(SEED)
    expect(withRentSentence(after)).toBe(after)
    // A seed without those words gets it at its end, before the last line break.
    expect(withRentSentence('I am Merge, an AI with a cat body.\n')).toBe(`I am Merge, an AI with a cat body. ${RENT_SENTENCE}\n`)
  })

  it('the template seed is the engine seed with the sentence, and nothing else', () => {
    expect(readFileSync(join(template, 'self/seed.md'), 'utf8')).toBe(`${withRentSentence(DEFAULT_SEED)}\n`)
    expect(DEFAULT_SEED).not.toContain('$23')
  })

  it('a dry run says every part, with the seed before and after, and writes nothing', () => {
    v4Merge()
    const before = snapshot()
    const plan = migrateFresh(world, template, { ...OPTS, apply: false })
    expect(snapshot()).toEqual(before)
    expect(plan.v5).toEqual({
      config: true,
      seed: { before: SEED, after: withRentSentence(SEED) },
      copies: ['brain/credits.json', '.gitignore'],
      workflows: ['heartbeat.yml', 'mind.yml', 'pages.yml', 'validate.yml', 'watchdog.yml'].map((n) => `.github/workflows/${n}`),
      ref: 'v0.20.0',
      forkling: { ownerName: 'Roman' },
      powers: true,
      hints: true,
    })
    const lines = freshPlanLines(plan)
    expect(lines[0]).toMatch(/^Dry run/)
    expect(lines).toEqual(
      expect.arrayContaining([
        '  set    forkling.json dayOne to 2026-12-16 (day 1)',
        '  set    mind/config.json v5.on to true (everything else there is kept)',
        `           "${RENT_SENTENCE}"`,
        `           ${SEED.trimEnd()}`,
        `           ${withRentSentence(SEED).trimEnd()}`,
        '  write  brain/credits.json (empty; the world has none)',
        "  write  .gitignore (the template's; the world has none)",
        "  write  .github/workflows/mind.yml (the template's)",
        '         FORKLING_REF in the workflows: v0.20.0',
        '  set    forkling.json ownerName to Roman',
        'Run again with --apply to do it.',
      ]),
    )
  })

  it('switches v5 on and keeps everything else in mind/config.json', () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    expect(JSON.parse(text('mind/config.json'))).toEqual({ ...JSON.parse(CONFIG), v5: { on: true } })
    const { config, problem } = readMindConfig(world)
    expect(problem).toBeNull()
    expect(config.v5.on).toBe(true)
    expect(config.variety.sameTopicWrites).toEqual({ on: true, limit: 3, days: 7 })
  })

  it('writes a config where the world has none, and refuses one the engine would refuse', () => {
    v4Merge()
    rmSync(join(world, 'mind/config.json'))
    migrateFresh(world, template, { ...OPTS, apply: true })
    expect(JSON.parse(text('mind/config.json'))).toEqual({ v5: { on: true } })
    put('mind/config.json', '{"v6":{"on":true}}')
    expect(() => migrateFresh(world, template, { ...OPTS, apply: false })).toThrow()
  })

  it('adds the sentence to the seed and changes nothing else in it', () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    expect(text('self/seed.md')).toBe(withRentSentence(SEED))
    expect(text('self/seed.md').replace(` ${RENT_SENTENCE}`, '')).toBe(SEED)
    expect(readWorld(world, () => '2026-12').seed).toContain(RENT_SENTENCE)
  })

  it('writes an empty credits file and the template .gitignore only where the world has none', () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    expect(JSON.parse(text('brain/credits.json'))).toEqual({ credits: [] })
    expect(text('.gitignore')).toBe(readFileSync(join(template, '.gitignore'), 'utf8'))
    expect(text('.gitignore')).toContain('brain/budget-journal.jsonl')
  })

  it('keeps a credits file and a .gitignore the world already has', () => {
    v4Merge()
    put('brain/credits.json', '{"credits":[{"at":"2026-12-01T10:00:00Z","usd":5,"note":"a gift"}]}')
    put('.gitignore', 'mine\n')
    const plan = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(plan.v5!.copies).toEqual([])
    expect(text('brain/credits.json')).toContain('a gift')
    expect(text('.gitignore')).toBe('mine\n')
  })

  it("replaces the workflows with the template's, pinned to the ref, and nothing else in them differs", () => {
    v4Merge()
    put('.github/workflows/own.yml', 'name: own\n')
    migrateFresh(world, template, { ...OPTS, apply: true })
    for (const name of ['mind.yml', 'pages.yml', 'validate.yml', 'watchdog.yml']) {
      expect(text(`.github/workflows/${name}`), name).toContain('  FORKLING_REF: v0.20.0\n')
      expect(text(`.github/workflows/${name}`).replace('FORKLING_REF: v0.20.0', 'FORKLING_REF: X'), name).toBe(templateWorkflow(name).replace(/FORKLING_REF: \S+/, 'FORKLING_REF: X'))
    }
    expect(text('.github/workflows/heartbeat.yml')).toBe(templateWorkflow('heartbeat.yml'))
    // What Merge's old copy still had: every file staged, temporary ones too, and the pet-era visitor event.
    expect(text('.github/workflows/mind.yml')).not.toMatch(/git add -A\s*$/m)
    expect(text('.github/workflows/mind.yml')).toContain("':(exclude)brain/budget-journal.jsonl'")
    expect(text('.github/workflows/mind.yml')).not.toContain('repository_dispatch')
    // A workflow the template does not have is the world's own and stays.
    expect(text('.github/workflows/own.yml')).toBe('name: own\n')
  })

  it("without a ref the workflows are the template's own, byte for byte", () => {
    v4Merge()
    const plan = migrateFresh(world, template, { ...OPTS, v5: {}, apply: true })
    expect(plan.v5!.ref).toBeNull()
    expect(text('.github/workflows/mind.yml')).toBe(templateWorkflow('mind.yml'))
  })

  it('refuses a ref that is not a release tag', () => {
    v4Merge()
    for (const ref of ['main', '0.20.0', 'v0.20', 'v0.20.0; rm -rf /']) expect(() => migrateFresh(world, template, { ...OPTS, v5: { ref }, apply: false }), ref).toThrow(/release tag/)
  })

  it('sets the owner name to Roman where there is none, a given name where it differs, and a tip link only when one is given', () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    const forkling = JSON.parse(text('forkling.json')) as Record<string, unknown>
    expect(forkling).toMatchObject({ name: 'Merge', seed: 20260101, timezone: 'Europe/Stockholm', dayOne: '2026-12-16', ownerName: 'Roman' })
    expect(forkling.tipUrl).toBeUndefined()
    const named = migrateFresh(world, template, { ...OPTS, v5: { ref: 'v0.20.0', ownerName: 'Ada', tipUrl: 'https://ko-fi.com/example' }, apply: true })
    expect(named.v5!.forkling).toEqual({ ownerName: 'Ada', tipUrl: 'https://ko-fi.com/example' })
    expect(JSON.parse(text('forkling.json'))).toMatchObject({ ownerName: 'Ada', tipUrl: 'https://ko-fi.com/example', dayOne: '2026-12-16' })
    // Without the option a name that is there is kept.
    expect(migrateFresh(world, template, { ...OPTS, apply: false }).v5!.forkling).toEqual({})
  })

  it('refuses an owner name that is not one word of letters and a tip link that is not https', () => {
    v4Merge()
    expect(() => migrateFresh(world, template, { ...OPTS, v5: { ownerName: 'Roman K' }, apply: false })).toThrow()
    expect(() => migrateFresh(world, template, { ...OPTS, v5: { tipUrl: 'http://ko-fi.com/example' }, apply: false })).toThrow()
  })

  it('is a no-op the second time: nothing moves, nothing is written, and no file changes', () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    const after = snapshot()
    const again = migrateFresh(world, template, { ...OPTS, apply: true, now: () => new Date('2026-12-16T09:00:00Z') })
    expect(again.moves).toEqual([])
    expect(again.writes).toEqual([])
    expect(again.dayOne).toBeUndefined()
    expect(again.v5).toEqual({ config: false, seed: null, copies: [], workflows: [], ref: 'v0.20.0', forkling: {}, powers: false, hints: false })
    expect(snapshot()).toEqual(after)
    expect(freshPlanLines(again)).toEqual(['Done. What changed:', '  nothing to do: this world has had its fresh start (archive/v2/ is there).'])
  })

  it('leaves a world the engine reads as a v5 world on day 1, with the start points', async () => {
    v4Merge()
    migrateFresh(world, template, { ...OPTS, apply: true })
    const w = readWorld(world, () => '2026-12')
    expect(readMindConfig(world).config.v5.on).toBe(true)
    expect(w.forkling.dayOne).toBe('2026-12-16')
    expect(w.mindState.allowance).toEqual({ points: 600, day: '2026-12-16' })
    expect(w.budget.spentUsd).toBe(9.87)
    expect(text('archive/v2/journal/2026-11-19.md')).toContain('Thue')
  })

  it('writes mind/powers.json as an empty list the engine reads, where there is none', () => {
    v4Merge()
    const plan = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(plan.v5!.powers).toBe(true)
    expect(freshPlanLines(plan)).toContain('  write  mind/powers.json (an empty list: no powers yet)')
    expect(text('mind/powers.json')).toBe('[]\n')
    expect(Powers.parse(JSON.parse(text('mind/powers.json')))).toEqual([])
    expect(readPowers(world)).toEqual([])
    expect(syncPowers([], readPowers(world), '2026-12-16T09:00:00Z', { unreadable: [], today: '2026-12-16' })).toEqual([])
    expect(existsSync(join(world, 'archive/v2/mind/powers.json'))).toBe(false)
  })

  it('archives the old life\'s powers and starts the new one with none; an empty file is left the second time', () => {
    v4Merge()
    const old = '[{"adapter":"test-post","proposal":"jam","state":"revoked","grantedAt":"2026-12-01T10:00:00Z"}]'
    put('mind/powers.json', old)
    const plan = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(plan.moves).toContainEqual({ from: 'mind/powers.json', to: 'archive/v2/mind/powers.json' })
    expect(text('archive/v2/mind/powers.json')).toBe(old)
    expect(text('mind/powers.json')).toBe('[]\n')
    const again = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(again.moves).toEqual([])
    expect(again.v5!.powers).toBe(false)
  })

  it('writes mind/hints.json as an empty list the engine and the site read as no hints, and leaves it the second time', () => {
    v4Merge()
    put('mind/hints.json', '[{"old":"life"}]')
    const plan = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(plan.v5!.hints).toBe(true)
    expect(freshPlanLines(plan)).toContain('  write  mind/hints.json (an empty list: no hints yet)')
    expect(text('archive/v2/mind/hints.json')).toBe('[{"old":"life"}]')
    expect(text('mind/hints.json')).toBe('[]\n')
    expect(Hints.parse(JSON.parse(text('mind/hints.json')))).toEqual([])
    expect(readHints(world)).toEqual([])
    // The site's quest page: an empty list is "has not sent a hint", a missing file is "not known".
    const w = readWorld(world, () => '2026-12')
    const quest = loadQuest({ world, forkling: w.forkling, projects: [], goals: {}, nowMs: Date.parse('2026-12-16T09:00:00Z') } as unknown as Parameters<typeof loadQuest>[0])
    expect(quest.hints).toEqual({ state: 'ok', data: [] })
    expect(quest.powers).toEqual({ state: 'ok', data: [] })
    const again = migrateFresh(world, template, { ...OPTS, apply: true })
    expect(again.moves).toEqual([])
    expect(again.v5!.hints).toBe(false)
  })

  it('refuses a world with no seed of its own: it writes no seed', () => {
    v4Merge()
    rmSync(join(world, 'self/seed.md'))
    expect(() => migrateFresh(world, template, { ...OPTS, apply: false })).toThrow(/seed/)
  })

  it('without --v5 the plan and what is printed are as before', () => {
    v4Merge()
    const before = snapshot()
    const plan = migrateFresh(world, template, { apply: false, archive: 'v2', startPoints: 600, now: NOW })
    expect(plan.v5).toBeUndefined()
    expect(freshPlanLines(plan).join('\n')).not.toMatch(/v5\.on|seed\.md|credits|gitignore|workflows|ownerName/)
    migrateFresh(world, template, { apply: true, archive: 'v2', startPoints: 600, now: NOW })
    for (const rel of ['self/seed.md', 'mind/config.json', '.github/workflows/mind.yml']) expect(text(rel), rel).toBe(before[rel])
    expect(existsSync(join(world, 'brain/credits.json'))).toBe(false)
    expect(existsSync(join(world, '.gitignore'))).toBe(false)
    expect(JSON.parse(text('forkling.json')).ownerName).toBeUndefined()
    expect(existsSync(join(world, 'mind/powers.json'))).toBe(false)
  })

  it('without --v5 an empty powers file moves with the life, as before', () => {
    put('mind/powers.json', '[]')
    const plan = migrateFresh(world, template, { apply: true, archive: 'v2', now: NOW })
    expect(plan.moves).toContainEqual({ from: 'mind/powers.json', to: 'archive/v2/mind/powers.json' })
  })
})
