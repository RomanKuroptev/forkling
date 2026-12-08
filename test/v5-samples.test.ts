import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Credits, Forkling, Goals, MindConfig, MindState, NowJson, Place, Project, parseProposal, questSummary, v5FileIssues, type QuestFiles } from '../packages/schema/src/index.ts'
import { SAMPLE_WORLDS, sampleClock, sampleNow, sampleWorldDir } from './fixtures/v5/samples.ts'

const files = (dir: string, prefix = ''): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f), `${prefix}${f}/`) : [`${prefix}${f}`]))

type Schema = { safeParse(v: unknown): { success: true } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }
const JSON_RULES: [RegExp, Schema][] = [
  [/^forkling\.json$/, Forkling],
  [/^mind\/goals\.json$/, Goals],
  [/^mind\/state\.json$/, MindState],
  [/^mind\/config\.json$/, MindConfig],
  [/^brain\/credits\.json$/, Credits],
  [/^places\/[^/]+\.json$/, Place],
  [/^projects\/[^/]+\/project\.json$/, Project],
]

describe('the v5 sample worlds (decided 13.4)', () => {
  it.each(SAMPLE_WORLDS)('%s: every world file fits its schema', (name) => {
    const dir = sampleWorldDir(name)
    const issues: string[] = []
    for (const rel of files(dir)) {
      const text = readFileSync(join(dir, rel), 'utf8')
      issues.push(...v5FileIssues(rel, text))
      const rule = JSON_RULES.find(([test]) => test.test(rel))
      if (rule) {
        const parsed = rule[1].safeParse(JSON.parse(text))
        if (!parsed.success) issues.push(`${rel}: ${parsed.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; ')}`)
      }
    }
    expect(issues).toEqual([])
  })

  it.each(SAMPLE_WORLDS)('%s: now.json fits and its quest is questSummary of the world at the clock', (name) => {
    const now = sampleNow(name)
    expect(NowJson.parse(now)).toEqual(now)
    expect(now.quest).toEqual(questSummary(readSampleFiles(sampleWorldDir(name)), { ms: Date.parse(sampleClock(name)) }))
  })

  it('shows what each day is for', () => {
    const [d1, d7, d20] = SAMPLE_WORLDS.map((n) => sampleNow(n).quest!) as [NonNullable<NowJson['quest']>, NonNullable<NowJson['quest']>, NonNullable<NowJson['quest']>]
    expect(d1).toMatchObject({ day: 1, earnedUsd: 0, trials: [], waiting: null })
    expect(d7.day).toBe(7)
    expect(d7.trials).toHaveLength(1)
    expect(d7.waiting).not.toBeNull()
    expect(d20).toMatchObject({ day: 20, earnedUsd: 31, rentUsd: 0, ownUsd: 8 })
    expect(d20.trials).toHaveLength(2)
    const d20files = files(sampleWorldDir('day-20'))
    expect(d20files.filter((f) => /^proposals\/[^/]+\.md$/.test(f))).toHaveLength(5)
    expect(d20files.filter((f) => f.startsWith('fieldnotes/') && f.endsWith('.md'))).toHaveLength(1)
    const goals = Goals.parse(JSON.parse(readFileSync(join(sampleWorldDir('day-20'), 'mind/goals.json'), 'utf8')))
    expect(goals.long?.project).toBe('tide-atlas')
    expect(JSON.parse(readFileSync(join(sampleWorldDir('day-20'), 'mind/hints.json'), 'utf8')).filter((h: { answer: string | null }) => h.answer)).toHaveLength(2)
    const ways = JSON.parse(readFileSync(join(sampleWorldDir('day-7'), 'quest/ways.json'), 'utf8')) as { ways: { verdict: string }[] }
    expect(ways.ways.some((w) => w.verdict !== 'propose')).toBe(true)
  })
})



/** The files `questSummary` reads, from a world folder. */
function readSampleFiles(dir: string): QuestFiles {
  const json = (rel: string, fallback: unknown) => (existsSync(join(dir, rel)) ? JSON.parse(readFileSync(join(dir, rel), 'utf8')) : fallback)
  const list = (rel: string) => (existsSync(join(dir, rel)) ? readdirSync(join(dir, rel)) : [])
  return {
    forkling: Forkling.parse(json('forkling.json', null)),
    credits: Credits.parse(json('brain/credits.json', {})).credits,
    proposals: list('proposals')
      .filter((f) => f.endsWith('.md'))
      .flatMap((f) => parseProposal(readFileSync(join(dir, 'proposals', f), 'utf8')) ?? []),
    projects: list('projects')
      .filter((id) => existsSync(join(dir, 'projects', id, 'project.json')))
      .map((id) => Project.parse(json(`projects/${id}/project.json`, null))),
    goals: Goals.parse(json('mind/goals.json', {})),
  }
}
