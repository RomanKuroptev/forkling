import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { BudgetLedger, Goals, SessionJob, type BudgetCall } from '@forkling/schema'
import type { BuildHandler } from '../build-worker.ts'
import { guardLedger, monthOf, recordCall, rollLedger } from '../budget.ts'
import { readCredits } from '../credits.ts'
import { clampText } from '../decision.ts'
import { DEFAULT_SEED } from '../seed.ts'
import type { GitRunner } from '../tick/git.ts'
import { createProject, findProject, PROJECTS_DIR, readProject, readProjects } from './projects.ts'
import { makeTimelapse, type TimelapseOptions } from './timelapse.ts'
import type { Sandbox } from './sandbox-run.ts'
import { readMindConfig } from '../tick/variety.ts'
import { changedFiles, mattersProject, PLAN_FILE, readPlan, readReview, snapshotSrc, writePlan, writeReview } from './build-plan.ts'
import { commitSession, runSession, SESSION_LIMITS_V5, type SessionModel } from './session.ts'

/**
 * The build worker's side of a `build` step (spec-v4 3.2, 3.3). The session works on a copy of the project in a scratch folder, so
 * the loop's own commits never catch it half done; when it ends, the project is put back into the world and committed in one
 * commit of `projects/<id>/` and nothing else. A new project is started here, with the step's reason as its first aim.
 */

export interface SessionHandlerOptions {
  /** Null without a key: the job waits (`later`). */
  model: SessionModel | null
  sandbox: Sandbox
  /** On the server: a session runs only in the sandbox unit (spec-v4 step 3). */
  requireSandbox: boolean
  git: GitRunner | null
  now: () => number
  timezone: string
  /** The vertical timelapse (sharing S4), made after each session where ffmpeg is installed; null makes none. */
  timelapse?: { address: (projectId: string) => string } & Omit<TimelapseOptions, 'address'> | null
}

const readText = (dir: string, rel: string) => {
  try {
    return readFileSync(join(dir, rel), 'utf8')
  } catch {
    return ''
  }
}

/** The month's ledger from disk, as the loop keeps it. */
function ledgerOnDisk(dir: string, month: string): BudgetLedger {
  let stored: unknown = null
  try {
    stored = JSON.parse(readFileSync(join(dir, 'brain/budget.json'), 'utf8'))
  } catch {
    // no ledger yet: an empty month
  }
  const parsed = BudgetLedger.safeParse(stored)
  // For the guard only: its cap is the effective one, with this month's credits (spec v4 5.3).
  return guardLedger(rollLedger(parsed.success ? parsed.data : BudgetLedger.parse({ month }), month), readCredits(dir))
}

/** Every file under `dir`, relative to it, with `/`. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/'))
}

/** Puts the project back: every file of the copy, and the files the session deleted are deleted from the world too. One by one. */
function putBack(from: string, to: string): void {
  const kept = new Set(filesUnder(from))
  for (const rel of filesUnder(to)) if (!kept.has(rel)) rmSync(join(to, rel))
  mkdirSync(to, { recursive: true })
  cpSync(from, to, { recursive: true, force: true })
}

/** The big work: `goals.long.project` (decided 8.4), or null. */
function bigWorkOf(world: string): string | null {
  try {
    return Goals.parse(JSON.parse(readText(world, 'mind/goals.json') || '{}')).long?.project ?? null
  } catch {
    return null
  }
}

export function createSessionHandler(o: SessionHandlerOptions): BuildHandler {
  return async (job, ctx) => {
    const parsed = SessionJob.safeParse(job)
    if (!parsed.success) return { status: 'failed', reason: 'the session request does not fit its schema' }
    if (!o.model) return { status: 'later', reason: 'no model key' }
    const req = parsed.data
    const world = ctx.dir

    // The project: one that is building, or a new one, made in the scratch copy beside the others' project.json.
    const { projects } = readProjects(world)
    const found = findProject(projects, req.target)
    if (found && found.status !== 'building') return { status: 'failed', reason: `${found.name} is ${found.status}`, extra: { projectId: found.id, title: found.name } }
    const scratch = mkdtempSync(join(tmpdir(), 'session-'))
    try {
      for (const p of projects) {
        const from = join(world, PROJECTS_DIR, p.id)
        if (p.id === found?.id) cpSync(from, join(scratch, PROJECTS_DIR, p.id), { recursive: true })
        else cpSync(join(from, 'project.json'), join(scratch, PROJECTS_DIR, p.id, 'project.json'))
      }
      let project = found
      if (!project) {
        const made = createProject(scratch, { name: req.target, aim: req.reason, now: new Date(ctx.nowMs) })
        if (!made.ok) return { status: 'failed', reason: made.reason }
        project = made.project
      }

      const calls: BudgetCall[] = []
      // Read each time, so a switch Roman flips in mind/config.json counts at the next session, without a restart.
      const config = readMindConfig(world).config
      const v5 = config.v5.on
      const month = monthOf(o.timezone, o.now())
      const ledger = () => calls.reduce(recordCall, ledgerOnDisk(world, month))
      // Plan, build, review (spec v5 6.3): for the big work and for a trial's project.
      const projDir = join(scratch, PROJECTS_DIR, project.id)
      const matters = v5 && mattersProject(project, bigWorkOf(world))
      const calling = { dir: projDir, model: o.model, ledger, book: (call: BudgetCall) => calls.push(call), now: o.now }
      let points = req.pointsInHand
      // The plan only where the session itself can start, so a plan is not paid for and then lost to a refusal.
      const canStart = (!o.requireSandbox || o.sandbox.sandboxed) && points >= SESSION_LIMITS_V5.startPoints
      if (matters && canStart && !existsSync(join(projDir, PLAN_FILE))) {
        const spent = await writePlan(calling, project, req.reason)
        if (spent !== null) points = Math.max(0, points - spent)
      }
      const before = matters ? snapshotSrc(projDir) : null
      const earlierShot = [...project.sessions].reverse().find((s) => s.shot)?.shot ?? null
      const r = await runSession({
        world: scratch,
        project,
        reason: req.reason,
        seed: readText(world, 'self/seed.md') || DEFAULT_SEED,
        page: readText(world, 'self/page.md'),
        model: o.model,
        sandbox: o.sandbox,
        requireSandbox: o.requireSandbox,
        ledger,
        book: (call) => calls.push(call),
        pointsInHand: points,
        now: o.now,
        ...(v5 ? { v5: true, modelId: config.builderModel } : {}),
        ...(matters ? { plan: readPlan(projDir), review: readReview(projDir) } : {}),
      })
      if (r.refused) return { status: 'failed', reason: clampText(r.refused, 300), extra: { projectId: project.id, title: project.name, ...(calls.length > 0 ? { calls } : {}) } }
      // One review after a session that changed files; its fixes are in the next session's prompt.
      if (matters && before && r.session) {
        const changed = changedFiles(before, snapshotSrc(projDir))
        if (changed.length > 0) await writeReview(calling, { plan: readPlan(projDir), changed, shot: r.session.shot, earlierShot, sessionNumber: r.project.sessions.length })
      }

      const target = join(world, PROJECTS_DIR, project.id)
      putBack(join(scratch, PROJECTS_DIR, project.id), target)
      const caption = r.session?.caption ?? 'a session'
      // The timelapse goes in the same commit. A video that cannot be made is skipped quietly: the page then has no link.
      const saved = readProject(world, project.id)
      if (o.timelapse && saved) {
        const { address, ...rest } = o.timelapse
        const video = await makeTimelapse(target, saved, { ...rest, address: address(project.id) })
        if (!video.ok) console.log(`timelapse of ${project.id}: ${video.reason}`)
      }
      if (o.git) await commitSession(o.git, project.id, caption)
      return {
        status: 'done',
        extra: { projectId: project.id, title: project.name, caption, ...(r.told ? { told: clampText(r.told, 300) } : {}), calls },
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
