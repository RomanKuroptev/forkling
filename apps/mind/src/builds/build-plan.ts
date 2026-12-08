import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BudgetCall, BudgetLedger, Project } from '@forkling/schema'
import { canSpend, costUsd, estimateCallUsd, modelFor, sessionPoints, type ModelId, type Money } from '../budget.ts'
import { buildPlanSystem, buildPlanUser, buildReviewSystem, buildReviewUser, REVIEW_FIXES } from '../prompts/build-plan.ts'
type BuildCallKind = 'buildplan' | 'buildreview'
import { listProjectFiles, resolveProjectPath } from './project-files.ts'
import { PHONE_IMAGE_TOKENS, type SessionModel } from './session.ts'

/**
 * Plan, build, review (spec v5 6.3, decided 8.6) for a project that matters: the big work, or a project with a trial.
 * The plan is written once before the first session; a review follows each session that changed files, and its fixes are in the next
 * session's prompt. Both are calls of their own (Opus, no tools, at most $0.30 each, booked under `buildplan` and `buildreview`);
 * the session's own $1.50 is for the session alone. A call that cannot be afforded or fails is skipped and the session goes on.
 */

export const BUILD_CALL_LIMIT_USD = 0.3
export const PLAN_MAX_TOKENS = 6_000
export const REVIEW_MAX_TOKENS = 4_000
/** The most of the changed files the review reads (decided 8.6): 40,000 tokens, counted as one token to 2 bytes of UTF-8 (base64 data and non-ASCII text can run under 2.3 bytes to a token), and never over 60 KB (the worst case of 80 KB was about 95K tokens, too near the 100K rule). */
export const REVIEW_FILE_TOKENS = 40_000
export const REVIEW_FILE_BYTES = 60_000
/** PLAN.md and REVIEW.md are kept at most this long. */
export const DOC_MAX_CHARS = 16_000
const tokensOfText = (text: string): number => Math.ceil(Buffer.byteLength(text, 'utf8') / 2)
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
  /** The month's credits (or, under v5, the earned money), for the cap and the model: Opus, and Sonnet near the cap (`modelFor`). */
  money?: Money
  /** Merge is in bed: no call is made (decided 8.9). */
  asleep?: () => boolean
}

/** PLAN.md and REVIEW.md are plain files: a symlink in their place is never read, written through or copied. */
export const isPlainFile = (path: string): boolean => {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

const readDoc = (dir: string, file: string): string => {
  try {
    if (!isPlainFile(join(dir, file))) return ''
    return readFileSync(join(dir, file), 'utf8')
  } catch {
    return ''
  }
}
export const readPlan = (dir: string): string => readDoc(dir, PLAN_FILE).slice(0, PLAN_SHOWN_CHARS)

/** The review as the next session is shown it: its first `REVIEW_FIXES` fixes (a line that starts "- " begins one, and the lines after it belong to it), cut in length. */
export function readReview(dir: string): string {
  const out: string[] = []
  let fixes = 0
  for (const line of readDoc(dir, REVIEW_FILE).split('\n')) {
    if (/^\s*-\s/.test(line) && ++fixes > REVIEW_FIXES) break
    out.push(line)
  }
  return out.join('\n').trim().slice(0, REVIEW_SHOWN_CHARS)
}
const writeDoc = (dir: string, file: string, text: string) => {
  // Never write through a link: it is removed and a plain file takes its place.
  if (existsSync(join(dir, file)) && !isPlainFile(join(dir, file))) rmSync(join(dir, file))
  writeFileSync(join(dir, file), `${text.slice(0, DOC_MAX_CHARS).trimEnd()}
`)
}

export type Content = Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }>

/** What a call would cost at most: the whole input at full price (text by UTF-8 bytes) and the output at its limit. */
export function estimateAsk(model: ModelId, system: string, content: Content, maxTokens: number, images: number): number {
  const tokens = tokensOfText(system) + tokensOfText(JSON.stringify(content.filter((c) => c.type === 'text'))) + images * PHONE_IMAGE_TOKENS
  return estimateCallUsd(model, tokens, maxTokens)
}
/** Within the call's $0.30, the month's budget and, when given, the points left. */
const affordable = (d: BuildCallDeps, kind: BuildCallKind, system: string, content: Content, maxTokens: number, images: number, pointsLeft?: number): boolean => {
  const estimate = estimateAsk(modelFor(kind, d.ledger(), d.money), system, content, maxTokens, images)
  return estimate <= BUILD_CALL_LIMIT_USD && canSpend(d.ledger(), estimate, d.money) && (pointsLeft === undefined || sessionPoints(estimate) <= pointsLeft)
}

/** One call with no tools. Null when it is not made (asleep, not affordable), the model failed or it said nothing. A call that fails is booked at its estimate: a cut stream is not free. */
async function ask(d: BuildCallDeps, kind: BuildCallKind, system: string, content: Content, maxTokens: number, images: number, pointsLeft?: number): Promise<{ text: string; usd: number } | null> {
  if (d.asleep?.()) return null
  if (!affordable(d, kind, system, content, maxTokens, images, pointsLeft)) return null
  const model = modelFor(kind, d.ledger(), d.money)
  let answer
  try {
    answer = await d.model.turn({ model, system, messages: [{ role: 'user', content }], tools: [], maxTokens, kind, stream: true })
  } catch {
    const usd = estimateAsk(model, system, content, maxTokens, images)
    d.book({ at: new Date(d.now()).toISOString(), kind, model, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd })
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
  writeDoc(d.dir, PLAN_FILE, r.text)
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
/** The files a session added, changed or deleted. */
export function changedFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): { changed: string[]; deleted: string[] } {
  return { changed: [...after].filter(([path, body]) => before.get(path) !== body).map(([path]) => path), deleted: [...before.keys()].filter((path) => !after.has(path)) }
}

/**
 * The changed files as text, whole files in order until the limit is used (`maxTokens`, counted from UTF-8 bytes, and never over
 * `REVIEW_FILE_BYTES`); the file that crosses it is cut. A file that cannot be read is left out.
 */
export function filesForReview(dir: string, paths: readonly string[], maxTokens = REVIEW_FILE_TOKENS): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = []
  let left = Math.min(maxTokens * 2, REVIEW_FILE_BYTES)
  for (const path of paths) {
    if (left <= 0) break
    const r = resolveProjectPath(dir, path, ['.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.csv'])
    if (!r.ok) continue
    let bytes: Buffer
    try {
      bytes = readFileSync(r.abs)
    } catch {
      continue
    }
    out.push({ path, text: bytes.length <= left ? bytes.toString('utf8') : `${bytes.subarray(0, left).toString('utf8')}\n[cut at the review's limit]` })
    left -= bytes.length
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
export async function writeReview(d: BuildCallDeps, o: { plan: string; changed: readonly string[]; deleted?: readonly string[]; shot: string | null; earlierShot: string | null; sessionNumber: number; pointsLeft?: number }): Promise<number | null> {
  const stale = () => {
    if (existsSync(join(d.dir, REVIEW_FILE))) rmSync(join(d.dir, REVIEW_FILE))
  }
  const pictures = [png(d.dir, o.shot), png(d.dir, o.earlierShot)].filter((p): p is string => p !== null)
  const files = listProjectFiles(d.dir)
  const images = pictures.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data } }))
  // The files are read up to 40,000 tokens, fewer when the whole call would be over its $0.30.
  let content: Content = []
  for (const limit of [REVIEW_FILE_TOKENS, 30_000, 20_000, 10_000, 4_000]) {
    const user = buildReviewUser({ plan: o.plan, files, changed: filesForReview(d.dir, o.changed, limit), deleted: o.deleted ?? [], pictures: pictures.length })
    content = [...images, { type: 'text', text: user }]
    if (affordable(d, 'buildreview', buildReviewSystem(o.plan.trim() !== ''), content, REVIEW_MAX_TOKENS, pictures.length, o.pointsLeft)) break
  }
  const r = await ask(d, 'buildreview', buildReviewSystem(o.plan.trim() !== ''), content, REVIEW_MAX_TOKENS, pictures.length, o.pointsLeft)
  if (!r) return stale(), null
  writeDoc(d.dir, REVIEW_FILE, `# Review after session ${o.sessionNumber}\n\n${r.text}`)
  return sessionPoints(r.usd)
}
