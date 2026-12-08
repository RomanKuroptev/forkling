import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BudgetCall, BudgetLedger, Project } from '@forkling/schema'
import { canSpend, costUsd, estimateCallUsd, estimateTokens, sessionPoints, type ModelId } from '../budget.ts'
import { IMAGE_TOKENS } from '../llm.ts'
import { buildPlanSystem, buildPlanUser, buildReviewSystem, buildReviewUser } from '../prompts/build-plan.ts'
import { modelForBuildCall, type BuildCallKind } from './build-models.ts'
import { listProjectFiles, resolveProjectPath } from './project-files.ts'
import type { SessionModel } from './session.ts'

/**
 * Plan, build, review (spec v5 6.3, decided 8.6) for a project that matters: the big work, or a project with a trial.
 * The plan is written once before the first session; a review follows each session that changed files, and its fixes are in the next
 * session's prompt. Both are calls of their own (Opus, no tools, at most $0.30 each, booked under `buildplan` and `buildreview`);
 * the session's own $1.50 is for the session alone. A call that cannot be afforded or fails is skipped and the session goes on.
 */

export const BUILD_CALL_LIMIT_USD = 0.3
export const PLAN_MAX_TOKENS = 6_000
export const REVIEW_MAX_TOKENS = 4_000
/** The most of the changed files the review reads (decided 8.6). */
export const REVIEW_FILE_TOKENS = 40_000
/** What the next session is shown of the plan and the review, so its prompt stays small. */
export const PLAN_SHOWN_CHARS = 6_000
export const REVIEW_SHOWN_CHARS = 2_500
export const PLAN_FILE = 'PLAN.md'
export const REVIEW_FILE = 'REVIEW.md'

/** A project matters when it is the big work or belongs to a trial (decided 8.6). */
export const mattersProject = (project: Pick<Project, 'id' | 'proposal'>, bigWork: string | null | undefined): boolean => !!project.proposal || (!!bigWork && project.id === bigWork)

export interface BuildCallDeps {
  /** The project's own folder, `projects/<id>`. */
  dir: string
  model: SessionModel
  /** The ledger now, as the guards read it. */
  ledger: () => BudgetLedger
  book: (call: BudgetCall) => void
  now: () => number
}

const readDoc = (dir: string, file: string): string => {
  try {
    return readFileSync(join(dir, file), 'utf8')
  } catch {
    return ''
  }
}
export const readPlan = (dir: string): string => readDoc(dir, PLAN_FILE).slice(0, PLAN_SHOWN_CHARS)
export const readReview = (dir: string): string => readDoc(dir, REVIEW_FILE).slice(0, REVIEW_SHOWN_CHARS)

type Content = Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }>

/** What a call would cost at most: the whole input at full price and the output at its limit. */
function estimateAsk(model: ModelId, system: string, content: Content, maxTokens: number, images: number): number {
  const tokens = estimateTokens(system) + estimateTokens(JSON.stringify(content.filter((c) => c.type === 'text'))) + images * IMAGE_TOKENS
  return estimateCallUsd(model, tokens, maxTokens)
}
const affordable = (d: BuildCallDeps, kind: BuildCallKind, system: string, content: Content, maxTokens: number, images: number): boolean => {
  const estimate = estimateAsk(modelForBuildCall(kind, d.ledger()), system, content, maxTokens, images)
  return estimate <= BUILD_CALL_LIMIT_USD && canSpend(d.ledger(), estimate)
}

/** One call with no tools. Null when it is not made (not affordable), the model failed or it said nothing. */
async function ask(d: BuildCallDeps, kind: BuildCallKind, system: string, content: Content, maxTokens: number, images: number): Promise<{ text: string; usd: number } | null> {
  if (!affordable(d, kind, system, content, maxTokens, images)) return null
  const model = modelForBuildCall(kind, d.ledger())
  let answer
  try {
    answer = await d.model.turn({ model, system, messages: [{ role: 'user', content }], tools: [], maxTokens, kind, stream: true })
  } catch {
    return null
  }
  const usd = costUsd(model, answer.usage)
  d.book({ at: new Date(d.now()).toISOString(), kind, model, ...answer.usage, usd })
  const text = answer.content.flatMap((b) => (b.type === 'text' && typeof (b as { text?: unknown }).text === 'string' ? [(b as { text: string }).text] : [])).join('\n').trim()
  return text ? { text, usd } : null
}

/**
 * Writes `PLAN.md` from Merge's own words only: the name, the aim, the measure and the step's reason. Returns the points it cost, or
 * null when no plan was written (nothing is booked then).
 */
export async function writePlan(d: BuildCallDeps, project: Pick<Project, 'name' | 'aim'> & { measure?: string | null | undefined }, reason: string): Promise<number | null> {
  const user = buildPlanUser({ name: project.name, aim: project.aim, measure: project.measure, reason })
  const r = await ask(d, 'buildplan', buildPlanSystem(), [{ type: 'text', text: user }], PLAN_MAX_TOKENS, 0)
  if (!r) return null
  writeFileSync(join(d.dir, PLAN_FILE), `${r.text}\n`)
  return sessionPoints(r.usd)
}

/** The src/ files and what they hold, to tell afterwards which a session changed. */
export function snapshotSrc(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of listProjectFiles(dir)) {
    const r = resolveProjectPath(dir, f.path, ['.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.csv'])
    if (r.ok) out.set(r.rel, readFileSync(r.abs).toString('base64'))
  }
  return out
}
export const changedFiles = (before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] => [...after].filter(([path, body]) => before.get(path) !== body).map(([path]) => path)

/** The changed files as text, whole files in order until `maxTokens` is used; the file that crosses the limit is cut. */
export function filesForReview(dir: string, paths: readonly string[], maxTokens = REVIEW_FILE_TOKENS): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = []
  let left = maxTokens
  for (const path of paths) {
    if (left <= 0) break
    const r = resolveProjectPath(dir, path, ['.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.csv'])
    if (!r.ok) continue
    const text = readFileSync(r.abs, 'utf8')
    const tokens = estimateTokens(text)
    out.push({ path, text: tokens <= left ? text : `${text.slice(0, left * 4)}\n[cut at the review's limit]` })
    left -= tokens
  }
  return out
}

const png = (dir: string, rel: string | null | undefined) => {
  if (!rel) return null
  try {
    return readFileSync(join(dir, rel)).toString('base64')
  } catch {
    return null
  }
}

/**
 * After a session that changed files: one review call, written to `REVIEW.md`. The pictures are the page after this session and the
 * one before it, when there is one. When no review can be made, an older REVIEW.md is removed, since its fixes were the last session's.
 * Returns the points it cost.
 */
export async function writeReview(d: BuildCallDeps, o: { plan: string; changed: readonly string[]; shot: string | null; earlierShot: string | null; sessionNumber: number }): Promise<number | null> {
  const stale = () => {
    if (existsSync(join(d.dir, REVIEW_FILE))) rmSync(join(d.dir, REVIEW_FILE))
  }
  const pictures = [png(d.dir, o.shot), png(d.dir, o.earlierShot)].filter((p): p is string => p !== null)
  const files = listProjectFiles(d.dir)
  const images = pictures.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data } }))
  // The files are read up to 40,000 tokens, fewer when the whole call would be over its $0.30.
  let content: Content = []
  for (const limit of [REVIEW_FILE_TOKENS, 30_000, 20_000, 10_000, 4_000]) {
    const user = buildReviewUser({ plan: o.plan, files, changed: filesForReview(d.dir, o.changed, limit), pictures: pictures.length })
    content = [...images, { type: 'text', text: user }]
    if (affordable(d, 'buildreview', buildReviewSystem(), content, REVIEW_MAX_TOKENS, pictures.length)) break
  }
  const r = await ask(d, 'buildreview', buildReviewSystem(), content, REVIEW_MAX_TOKENS, pictures.length)
  if (!r) return stale(), null
  writeFileSync(join(d.dir, REVIEW_FILE), `# Review after session ${o.sessionNumber}\n\n${r.text}\n`)
  return sessionPoints(r.usd)
}
