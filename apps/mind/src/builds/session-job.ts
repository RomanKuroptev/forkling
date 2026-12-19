import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { BudgetLedger, SessionJob, type BudgetCall } from '@forkling/schema'
import type { BuildHandler } from '../build-worker.ts'
import { guardLedger, journalSessionCall, monthOf, readBudgetNow, recordCall, sessionPoints } from '../budget.ts'
import { readMoney } from '../credits.ts'
import { clampText } from '../decision.ts'
import { DEFAULT_SEED } from '../seed.ts'
import type { GitRunner } from '../tick/git.ts'
import { asleepAt, holdUnderV5 } from './hold.ts'
import { createProject, findProject, PROJECTS_DIR, readProject, readProjects } from './projects.ts'
import { makeTimelapse, type TimelapseOptions } from './timelapse.ts'
import type { Sandbox } from './sandbox-run.ts'
import { readMindConfig } from '../tick/variety.ts'
import { treeBusy } from '../tree-busy.ts'
import { changedFiles, isPlainFile, PLAN_FILE, readPlan, readReview, snapshotSrc, writePlan, writeReview } from './build-plan.ts'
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
function ledgerOnDisk(dir: string, month: string, timezone: string): BudgetLedger {
  // For the guard only: brain/budget.json with the budget journal folded in (lane C's rule 8), its cap the effective one, with this
  // month's credits (spec v4 5.3). Never written, so its calls are booked with recordCall, never journalled.
  return guardLedger(readBudgetNow(dir, month, timezone), readMoney(dir))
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

/** The points in hand now, from the mind's own state (the job was written with yesterday's count); the job's own count when that cannot be read. */
function pointsAtPickup(world: string, fallback: number): number {
  try {
    const p = (JSON.parse(readText(world, 'mind/state.json')) as { allowance?: { points?: unknown } }).allowance?.points
    return typeof p === 'number' && Number.isFinite(p) && p >= 0 ? p : fallback
  } catch {
    return fallback
  }
}

export function createSessionHandler(o: SessionHandlerOptions): BuildHandler {
  return async (job, ctx) => {
    const parsed = SessionJob.safeParse(job)
    if (!parsed.success) return { status: 'failed', reason: 'the session request does not fit its schema' }
    if (!o.model) return { status: 'later', reason: 'no model key' }
    const req = parsed.data
    const world = ctx.dir
    // Under v5 no session starts while Merge is in bed (decided 8.9), or while git may be rewriting the world's tree (tree-busy.ts): the
    // job waits (hold.ts, the one rule for every build job). With v5 off, nothing changes.
    const hold = holdUnderV5(world, o.now())
    if (hold) return { status: 'later', reason: hold }

    // The project: one that is building, or a new one, made in the scratch copy beside the others' project.json.
    const { projects } = readProjects(world)
    const found = findProject(projects, req.target)
    if (found && found.status !== 'building') return { status: 'failed', reason: `${found.name} is ${found.status}`, extra: { projectId: found.id, title: found.name } }
    const scratch = mkdtempSync(join(tmpdir(), 'session-'))
    /** Puts a plan that was paid for into the world, even when the session is then refused or fails. */
    const keepPlan = () => {
      if (!planned || !planDir || !planProject) return
      try {
        const to = join(world, PROJECTS_DIR, planProject)
        // A link in place of PLAN.md is never copied or written through.
        if (!isPlainFile(join(planDir, PLAN_FILE))) return
        mkdirSync(to, { recursive: true })
        if (existsSync(join(to, PLAN_FILE)) && !isPlainFile(join(to, PLAN_FILE))) rmSync(join(to, PLAN_FILE))
        cpSync(join(planDir, PLAN_FILE), join(to, PLAN_FILE))
      } catch {
        // the plan is lost; the spend is still booked
      }
    }
    // Declared outside the try, so that what a plan or review cost is returned even if something throws after it.
    const calls: BudgetCall[] = []
    // Also outside the try, for the catch: a plan that was paid for is kept, and under v5 only the spend is returned.
    let v5 = false
    let planned = false
    let planDir: string | null = null
    let planProject: string | null = null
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

      // Read each time, so a switch Roman flips in mind/config.json counts at the next session, without a restart.
      const config = readMindConfig(world).config
      v5 = config.v5.on
      const month = monthOf(o.timezone, o.now())
      // A call journalled as it was booked (v5) is in the ledger on disk already, folded from the journal: only the others are added.
      // Under v5, while git may be rewriting the tree (tree-busy.ts) the files on disk are not read: the last ledger read from disk is
      // used, with every call booked since that read added (marked or not, as none of them is in it).
      // The first read is here, in the same synchronous run as the start's check that git is not busy (no await since).
      let lastRead = { ledger: ledgerOnDisk(world, month, o.timezone), calls: 0 }
      const ledger = () => {
        if (!v5 || !treeBusy()) lastRead = { ledger: ledgerOnDisk(world, month, o.timezone), calls: calls.length }
        const since = lastRead.calls
        return calls.filter((c, i) => c.job === undefined || i >= since).reduce((l, c) => recordCall(l, c), lastRead.ledger)
      }
      // Under v5 each paid call of the session (its turns, the plan, the review) goes to the budget journal the moment it is booked, so
      // a crash mid-session loses nothing; marked with the job's id, it is not booked again when the result is settled.
      const book = (call: BudgetCall) => {
        const marked = { ...call, job: req.id }
        calls.push(v5 && journalSessionCall(world, marked) ? marked : call)
      }
      // Plan, build, review (spec v5 6.3): under v5 for every project (Roman, 19 December 2026; decided 8.6).
      const projDir = join(scratch, PROJECTS_DIR, project.id)
      planDir = projDir
      // A plan is only kept in the world for a project that is already there; a new one has no folder to put it in.
      planProject = found ? project.id : null
      const matters = v5
      // The night rule (decided 8.9): no plan or review call while Merge is in bed.
      const calling = { dir: projDir, model: o.model, ledger, money: readMoney(world), book, now: o.now, asleep: () => asleepAt(world, o.now()) }
      // Under v5 the allowance is read now, at pickup: a job that waited for the morning has the day's count, not the one it was written with.
      const startPoints = v5 ? pointsAtPickup(world, req.pointsInHand) : req.pointsInHand
      let points = startPoints
      // The plan only where the session itself can start (19 December 2026): the plan is part of the session it opens. Its points are
      // taken off what the session may use, and off the session's start minimum too, so a session that could start before its plan
      // still starts after it. (Before, the plan needed 300 points on top of the session's 300, which Merge seldom held, so it never ran.)
      const canStart = (!o.requireSandbox || o.sandbox.sandboxed) && points >= SESSION_LIMITS_V5.startPoints
      let planPoints = 0
      if (matters && canStart && !existsSync(join(projDir, PLAN_FILE))) {
        const spent = await writePlan(calling, project, req.reason)
        planned = spent !== null
        // Whatever the plan call booked is taken off, whether it gave a plan, nothing or failed (a failed call is booked at its estimate).
        const booked = calls.filter((c) => c.kind === 'buildplan').reduce((sum, c) => sum + c.usd, 0)
        planPoints = sessionPoints(booked)
        points = Math.max(0, startPoints - planPoints)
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
        book,
        pointsInHand: points,
        ...(planPoints > 0 ? { limits: { startPoints: Math.max(0, SESSION_LIMITS_V5.startPoints - planPoints) } } : {}),
        now: o.now,
        ...(v5 ? { asleep: () => asleepAt(world, o.now()) } : {}),
        ...(v5 ? { v5: true, modelId: config.builderModel } : {}),
        ...(matters ? { plan: readPlan(projDir), review: readReview(projDir) } : {}),
      })
      if (r.refused) {
        // A plan that was paid for is kept even when the session is then refused.
        keepPlan()
        return { status: 'failed', reason: clampText(r.refused, 300), extra: { projectId: project.id, title: project.name, ...(calls.length > 0 ? { calls } : {}) } }
      }
      // Bedtime before the first turn: nothing was done, so there is no empty session in the record. The job waits for the morning.
      if (v5 && r.stop === 'asleep' && r.turns === 0) {
        keepPlan()
        return { status: 'later', reason: 'asleep' }
      }
      // One review after a session that changed files; its fixes are in the next session's prompt.
      if (matters && before && r.session) {
        const { changed, deleted } = changedFiles(before, snapshotSrc(projDir))
        // The review is paid in points like a session: it is skipped when what is left would not cover its estimate.
        // A review that throws must not cost the session its work: the files are put back below either way.
        if (changed.length + deleted.length > 0) await writeReview(calling, { plan: readPlan(projDir), changed, deleted, shot: r.session.shot, earlierShot, sessionNumber: r.project.sessions.length, pointsLeft: Math.max(0, points - r.points) }).catch(() => null)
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
    } catch (e) {
      keepPlan()
      // Under v5 what was spent before the failure is returned, so the mind books it. With v5 off the path is as it was.
      return { status: 'failed', reason: clampText(e instanceof Error ? e.message : String(e), 300), ...(v5 && calls.length > 0 ? { extra: { calls } } : {}) }
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
