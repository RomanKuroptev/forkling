import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import Anthropic from '@anthropic-ai/sdk'
import { createSandbox } from './builds/sandbox-run.ts'
import { anthropicSessionModel } from './builds/session.ts'
import { createSessionHandler } from './builds/session-job.ts'
import { hasCredentials } from './credentials.ts'
import { projectIdFor } from '@forkling/schema'

/**
 * The session probe (points probe, phase 1b, 19 December 2026): real build sessions on a copy of one project of a world, in arms that
 * differ only in what the engine already reads from the world's files: `builderModel` in `mind/config.json`, and whether the project
 * is the big work (`goals.long.project`, which is what gives it the Opus plan and review today). Each arm runs in its own copy of the
 * world, outside it; the world given is never written. No engine code is changed for it. Prints and writes one JSON summary.
 */

const USAGE = `usage: pnpm --filter @forkling/mind probe-session --world <world copy> --project <id> --out <dir> [--sessions 2] [--arms haiku,opusplan]
  --world     a world repo to copy (never written)
  --project   the id of a project in projects/
  --out       where each arm's world copy and the summary go
  --sessions  sessions per arm (default 2)
  --new       instead of an existing project, start a new one with this name in every arm (with --aim, its first aim)
  --arms      haiku (Haiku turns, no plan or review), opusplan (Opus plan and review, Sonnet turns), sonnet (Sonnet turns, no plan)`

type Arm = 'haiku' | 'sonnet' | 'opusplan'
const ARMS: Record<Arm, { builderModel: 'claude-haiku-5-5' | 'claude-sonnet-5-5'; matters: boolean }> = {
  haiku: { builderModel: 'claude-haiku-5-5', matters: false },
  sonnet: { builderModel: 'claude-sonnet-5-5', matters: false },
  opusplan: { builderModel: 'claude-sonnet-5-5', matters: true },
}
/** Enough points that the arm is not stopped by the allowance: the probe measures what a session costs, not whether it may start. */
const PROBE_POINTS = 1500

const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      world: { type: 'string' },
      project: { type: 'string' },
      out: { type: 'string' },
      sessions: { type: 'string', default: '2' },
      arms: { type: 'string', default: 'haiku,opusplan' },
      new: { type: 'string' },
      aim: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help || !values.world || (!values.project && !values.new) || !values.out) {
    console.log(USAGE)
    return
  }
  if (!hasCredentials(process.env)) throw new Error('no model key: the session probe makes real calls')
  const base = resolve(process.env.INIT_CWD ?? process.cwd(), values.world)
  const out = resolve(process.env.INIT_CWD ?? process.cwd(), values.out)
  let projectId = values.project ?? ''
  const sessions = Number(values.sessions)
  const arms = values.arms.split(',').map((a) => a.trim()) as Arm[]
  for (const a of arms) if (!(a in ARMS)) throw new Error(`unknown arm ${a}`)
  if (values.project && !existsSync(join(base, 'projects', values.project, 'project.json'))) throw new Error(`no project ${values.project} in ${base}`)

  const model = anthropicSessionModel(new Anthropic())
  const sandbox = createSandbox()
  const summary: Record<string, unknown>[] = []
  // Daytime in Stockholm on the clock the sessions see, so the night rule does not stop them; the minutes run on from there.
  const startMs = Date.parse('2026-12-19T10:00:00Z')
  const realStart = Date.now()
  const now = () => startMs + (Date.now() - realStart)
  try {
    for (const arm of arms) {
      const dir = join(out, arm)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(out, { recursive: true })
      cpSync(base, dir, { recursive: true, filter: (src) => !src.includes(`${join(base, '.git')}`) })
      const config = readJson(join(dir, 'mind/config.json'))
      writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ ...config, builderModel: ARMS[arm].builderModel }, null, 2))
      const goals = readJson(join(dir, 'mind/goals.json')) as { long?: Record<string, unknown> }
      if (goals.long) {
        delete goals.long.project
      }
      writeFileSync(join(dir, 'mind/goals.json'), JSON.stringify(goals, null, 2))
      const state = readJson(join(dir, 'mind/state.json')) as { allowance?: Record<string, unknown> }
      state.allowance = { ...(state.allowance ?? {}), points: PROBE_POINTS }
      writeFileSync(join(dir, 'mind/state.json'), JSON.stringify(state, null, 2))
      // A journal from the copied world is not this arm's spend.
      rmSync(join(dir, 'brain/budget-journal.jsonl'), { force: true })

      if (values.new) projectId = projectIdFor(values.new, readdirSync(join(dir, 'projects')))
      if (ARMS[arm].matters && goals.long) {
        goals.long.project = projectId
        writeFileSync(join(dir, 'mind/goals.json'), JSON.stringify(goals, null, 2))
      }
      const handler = createSessionHandler({ model, sandbox, requireSandbox: false, git: null, now, timezone: 'Europe/Stockholm', timelapse: null })
      const reasonOf = (): string => (values.new ? (values.aim ?? values.new) : ((readJson(join(dir, 'projects', projectId, 'project.json')) as { aim?: string }).aim ?? 'Go on with the project.'))
      for (let i = 0; i < sessions; i++) {
        const requestedAt = new Date(now()).toISOString()
        const job = {
          id: `session-probe-${arm}-${i + 1}`,
          kind: 'session',
          requestedAt,
          target: i === 0 && values.new ? values.new : projectId,
          reason: (i === 0 ? reasonOf() : 'Go on with the project by its plan and aim.').slice(0, 200),
          pointsInHand: PROBE_POINTS,
        }
        const t0 = Date.now()
        const r = await handler(job, { dir, nowMs: now() })
        const calls = ((r as { extra?: { calls?: { kind: string; model: string; usd: number; output: number }[] } }).extra?.calls ?? [])
        const byKind: Record<string, { n: number; usd: number; output: number; model: string }> = {}
        for (const c of calls) {
          const k = `${c.kind}`
          byKind[k] = byKind[k] ?? { n: 0, usd: 0, output: 0, model: c.model }
          byKind[k].n++
          byKind[k].usd += c.usd
          byKind[k].output += c.output
        }
        const saved = readJson(join(dir, 'projects', projectId, 'project.json')) as { sessions?: { caption: string; turns: number; usd: number; shot?: string }[] }
        const last = saved.sessions?.at(-1)
        const row = {
          arm,
          session: i + 1,
          status: r.status,
          reason: (r as { reason?: string }).reason ?? null,
          seconds: Math.round((Date.now() - t0) / 1000),
          usd: Number(calls.reduce((s, c) => s + c.usd, 0).toFixed(4)),
          byKind,
          turns: last?.turns ?? null,
          caption: last?.caption ?? null,
          shot: last?.shot ? join(dir, 'projects', projectId, last.shot) : null,
          plan: existsSync(join(dir, 'projects', projectId, 'PLAN.md')),
          review: existsSync(join(dir, 'projects', projectId, 'REVIEW.md')),
          srcBytes: readdirSync(join(dir, 'projects', projectId, 'src')).reduce((s, f) => s + readFileSync(join(dir, 'projects', projectId, 'src', f)).length, 0),
        }
        console.log(JSON.stringify(row))
        summary.push(row)
      }
    }
  } finally {
    await sandbox.close().catch(() => undefined)
  }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`summary: ${join(out, 'summary.json')}`)
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
