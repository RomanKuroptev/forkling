import { execSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRICES, planCost, type Prices } from '@forkling/sim'
import type { LlmClient, LlmRequest } from './llm.ts'
import { runTick, type TickDeps } from './tick.ts'

/**
 * The plan probe (points probe, phase 1a, 19 December 2026). Roman asked that a change to how points and costs steer Merge is shown to
 * work before it is built. This takes a world as it was just before a real planning tick, applies one variant, runs the real tick on a
 * copy with only the planning call (`morning` or `decide`) sent to the model, and counts what the plan chose. Every other model call
 * is refused, so a sample costs one or two planning calls. The variants change only files of the copy and the probe-only seams in
 * `TickDeps.probe`; the engine's own behaviour is unchanged.
 */

export interface Variant {
  id: string
  label: string
  /** False: the morning's starting points are emptied, so their list and the daily rule that a trip starts from one are gone. */
  startingPoints: boolean
  /** False: no meme formats are offered to the plan (the sketches block is not shown). */
  memeOffer: boolean
  /** Points a build session needs in hand; the engine's 300 when absent. */
  buildStartPoints?: number
  /** Prices that differ from the world's (all of them, for "nothing costs"). */
  prices?: Partial<Prices>
  /** Points in hand at the moment, instead of the world's. */
  pointsInHand?: number
  /** Phase 2 (19 December): the model of a decide call. */
  decideModel?: 'claude-haiku-5-5' | 'claude-sonnet-5-5'
  /** Wording tried in the prompt: each `from` must be in the system text (or the sample fails); user edits apply where their text is. */
  systemEdits?: readonly TextEdit[]
  userEdits?: readonly TextEdit[]
  /** A decide call is told when its plan still has a proposal to come (`pendingProposalLine`). */
  keepProposalLine?: boolean
  /** At most this many sketches a day, made and planned together. */
  sketchesADay?: number
}

export interface TextEdit {
  from: string
  to: string
}

/** P: the map and a proposal, told apart where the propose verb is described and where the map's waiting rows are said. */
export const PROPOSE_EDITS: { system: TextEdit[]; user: TextEdit[] } = {
  system: [
    {
      from: 'One new or revised proposal a day, one waiting for Roman at a time',
      to: 'The target "ways" only redraws your map: it writes no proposal and sends nothing to Roman. Only a propose step whose target is the title of a proposal makes one; a file you write in a project, or a page you write, is not a proposal. One new or revised proposal a day, one waiting for Roman at a time',
    },
  ],
  user: [
    {
      from: 'and no proposal of yours is with Roman or on its way to him.',
      to: 'and no proposal of yours is with Roman or on its way to him. A propose step whose target is the proposal\'s title writes it; the target "ways" only redraws the map.',
    },
  ],
}

/** T: what a work is for, in the tinker line. It names no way to earn and no subject. */
export const SKETCH_EDITS: TextEdit[] = [
  {
    from: 'Set size to "full" or "sketch".',
    to: 'Set size to "full" or "sketch". What you make is part of your story: a work serves a project of yours, a proposal, or says something about how your rent is going (a joke about it is fine). A toy or a meme that stands on its own is a side thing, not the day\'s work.',
  },
]

/** K: the line a decide call gets when the plan it replaces still has a proposal to come. */
export const pendingProposalLine = (title: string): string =>
  `Your plan still has the proposal "${title}" to come. A new plan leaves it out unless you put it in again.`

/** A Sonnet session with an Opus plan, as phase 1b measures it; until then the estimate of the session probe's brief. */
export const SESSION_ESTIMATE_POINTS = 150

/** The schema's smallest price is 1: "nothing costs" is every price at 1 point, with the most points one can hold. */
const ONE_POINT: Prices = Object.fromEntries(Object.keys(PRICES).map((k) => [k, 1])) as unknown as Prices

export const VARIANTS: readonly Variant[] = [
  { id: 'A', label: 'today', startingPoints: true, memeOffer: true },
  { id: 'R', label: "Roman's choices only: no starting points, no meme offer", startingPoints: false, memeOffer: false },
  { id: 'B', label: 'R + a session needs only its own estimate in hand', startingPoints: false, memeOffer: false, buildStartPoints: SESSION_ESTIMATE_POINTS },
  { id: 'C', label: 'B + sketches at 100 points', startingPoints: false, memeOffer: false, buildStartPoints: SESSION_ESTIMATE_POINTS, prices: { sketch: 100 } },
  { id: 'D', label: 'R + points do not bind (every price 1, 1500 in hand, no start minimum)', startingPoints: false, memeOffer: false, buildStartPoints: 0, prices: ONE_POINT, pointsInHand: 1500 },
  { id: 'E', label: 'B + three times the points in hand', startingPoints: false, memeOffer: false, buildStartPoints: SESSION_ESTIMATE_POINTS, pointsInHand: 1500 },
]

const R_BASE = { startingPoints: false, memeOffer: false } as const

/** Phase 2's variants (19 December 2026), each on top of R: Roman's choices, which are being built. */
export const PHASE2_VARIANTS: readonly Variant[] = [
  { id: 'R', label: "control: Roman's choices (no starting points, no meme offer)", ...R_BASE },
  { id: 'S', label: 'R + decide calls on Sonnet', ...R_BASE, decideModel: 'claude-sonnet-5-5' },
  { id: 'P', label: 'R + the map and a proposal told apart', ...R_BASE, systemEdits: PROPOSE_EDITS.system, userEdits: PROPOSE_EDITS.user },
  { id: 'T1', label: 'R + what a work is for (wording only)', ...R_BASE, systemEdits: SKETCH_EDITS },
  { id: 'T2', label: 'T1 + at most one sketch a day', ...R_BASE, systemEdits: SKETCH_EDITS, sketchesADay: 1 },
  { id: 'K', label: 'R + a replan is told a proposal is still to come', ...R_BASE, keepProposalLine: true },
  { id: 'ALL', label: 'S + P + T2 + K', ...R_BASE, decideModel: 'claude-sonnet-5-5', systemEdits: [...PROPOSE_EDITS.system, ...SKETCH_EDITS], userEdits: PROPOSE_EDITS.user, sketchesADay: 1, keepProposalLine: true },
]

export const ALL_VARIANTS: readonly Variant[] = [...VARIANTS, ...PHASE2_VARIANTS.filter((v) => !VARIANTS.some((o) => o.id === v.id))]

export interface Moment {
  id: string
  /** The tick's time: the world is taken from the last commit before it, and the tick runs at it. */
  at: string
  label: string
  /** Changes the snapshot after it is taken (a made-up moment from a real one). */
  patch?: (dir: string) => void
}

/** A proposal Merge's own morning plans named in phase 1, put into the plan of the build-result moment, to come after the build. */
export const PENDING_PROPOSAL = 'Try itch.io pay-what-you-want for the glass tower toy'

function withPendingProposal(dir: string): void {
  const path = join(dir, 'mind/goals.json')
  const goals = JSON.parse(readFileSync(path, 'utf8')) as { today: { steps: Record<string, unknown>[] }; now?: { index: number } }
  const at = (goals.now?.index ?? 0) + 1
  goals.today.steps.splice(at, 0, { verb: 'propose', targetId: PENDING_PROPOSAL, reason: 'One way on my map is marked worth a proposal and none is sent yet.', minutes: 40, plain: 'writing a proposal to Roman' })
  writeFileSync(path, JSON.stringify(goals, null, 2))
}

/** Three real planning ticks of Merge's v5 life (tick log of 18 and 19 December 2026). */
export const MOMENTS: readonly Moment[] = [
  { id: 'morning', at: '2026-12-19T06:56:43.956Z', label: 'morning plan, day 3' },
  { id: 'buildResult', at: '2026-12-19T08:08:37.864Z', label: 'decide after a build result, day 3' },
  { id: 'replan', at: '2026-12-18T15:18:06.171Z', label: 'decide to replan after a sketch, day 2' },
  { id: 'pendingProposal', at: '2026-12-19T08:08:37.864Z', label: 'decide after a build result, with a proposal still to come in the plan (made up from day 3)', patch: withPendingProposal },
]

const PLANNING = new Set(['morning', 'decide'])

/** Writes the world as it was just before `at` into `dir`, from a clone's history. Morning: the starting points of that day are copied from the tick's own commit (the probe has no web to read them). */
export function snapshotWorld(repo: string, moment: Moment, dir: string): void {
  const before = new Date(Date.parse(moment.at) - 1000).toISOString()
  const sha = execSync(`git -C "${repo}" rev-list -1 --before=${before} HEAD`, { encoding: 'utf8' }).trim()
  if (!sha) throw new Error(`no commit before ${before}`)
  // A detached worktree of the clone (git archive piped to tar does not work with Windows paths).
  execSync(`git -C "${repo}" worktree add --force --detach "${dir}" ${sha}`, { stdio: ['ignore', 'ignore', 'inherit'] })
  // What the build worker had written to disk by then reaches the repo only in the tick's own commit: its results are taken from there.
  const tickCommit = execSync(`git -C "${repo}" log --format=%H --after=${moment.at} --reverse`, { encoding: 'utf8' }).split('\n').filter(Boolean)[0]
  if (tickCommit) {
    const added = execSync(`git -C "${repo}" diff --name-only --diff-filter=A ${sha} ${tickCommit} -- mind/builds`, { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.result.json'))
    for (const f of added) writeFileSync(join(dir, f), execSync(`git -C "${repo}" show ${tickCommit}:${f}`, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }))
  }
  const day = moment.at.slice(0, 10)
  moment.patch?.(dir)
  const state = JSON.parse(readFileSync(join(dir, 'mind/state.json'), 'utf8')) as { points?: { date: string } }
  if (state.points?.date !== day) {
    const after = execSync(`git -C "${repo}" log --format=%H --after=${moment.at} --reverse`, { encoding: 'utf8' }).split('\n').filter(Boolean)
    for (const c of after.slice(0, 5)) {
      const later = JSON.parse(execSync(`git -C "${repo}" show ${c}:mind/state.json`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) as { points?: { date: string } }
      if (later.points?.date === day) {
        state.points = later.points
        writeFileSync(join(dir, 'mind/state.json'), JSON.stringify(state, null, 2))
        break
      }
    }
  }
}

/** Copies a snapshot and applies a variant's file changes. */
export function prepareWorld(snapshot: string, variant: Variant, dir: string): void {
  cpSync(snapshot, dir, { recursive: true, filter: (src) => !/[\\/](\.git|archive)$/.test(src) })
  const path = join(dir, 'mind/state.json')
  const state = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> & { prices?: Prices; allowance?: { points?: number }; points?: { list?: unknown[] } }
  if (variant.prices) state.prices = { ...(state.prices ?? PRICES), ...variant.prices }
  if (variant.pointsInHand !== undefined) state.allowance = { ...(state.allowance ?? {}), points: variant.pointsInHand }
  if (!variant.startingPoints && state.points) state.points = { ...state.points, list: [] }
  writeFileSync(path, JSON.stringify(state, null, 2))
  // A journal copied from the world is not this sample's spend.
  const journal = join(dir, 'brain/budget-journal.jsonl')
  if (existsSync(journal)) writeFileSync(journal, '')
}

export interface PlanStepSeen {
  verb: string
  targetId?: string | undefined
  size?: string | undefined
  query?: string | undefined
}

export interface Answer {
  kind: string
  model: string
  plan: PlanStepSeen[] | null
  /** The answer fitted its schema. With `plan` null it then means: go on with the plan as it is. */
  parsed: boolean
  usd: number
  /** The prompt as sent; the CLI keeps it for one sample of each pair and drops it from the rest. */
  prompt?: { system: string; user: string }
}

/** The model client of a sample: planning calls go through and are recorded; every other call is refused, so it is not paid for. */
export function planningOnly(real: LlmClient, answers: Answer[], price: (model: string, usage: unknown) => number, edit: (request: LlmRequest) => LlmRequest = (r) => r): LlmClient {
  return {
    ...real,
    async complete(original) {
      if (!PLANNING.has(original.kind)) throw new Error(`probe: only planning calls are made (${original.kind} refused)`)
      const request = edit(original) as typeof original
      const result = await real.complete(request)
      // The model's step names its target `target` (`decision.ts`); the plan the tick keeps calls it `targetId`.
      const parsed = result.parsed as { plan?: { verb: string; target?: string | null; size?: string | null; query?: string | null }[] } | null
      const plan = parsed?.plan?.map((s) => ({ verb: s.verb, targetId: s.target?.trim() || undefined, size: s.size ?? undefined, query: s.query?.trim() || undefined })) ?? null
      answers.push({ kind: request.kind, model: request.model, plan, parsed: result.parsed !== null, usd: price(request.model, result.usage), prompt: { system: request.system, user: request.user } })
      return result
    },
    submitBatch: () => Promise.reject(new Error('probe: no batches')),
  }
}

export interface Sample {
  variant: string
  moment: string
  answers: Answer[]
  /** The reasons a plan was turned down, from the tick's notes. */
  turnedDown: string[]
  /** The plan the tick kept: the last answer's when it passed; the rest of the current plan when the answer was to go on with it; else null. */
  kept: PlanStepSeen[] | null
  /** The answer was to go on with the plan as it is. */
  continued?: boolean
  usd: number
  notes: string[]
}

/** Applies a variant's wording to a request: a system edit that does not match is an error, so a variant never runs unchanged unseen. */
export function editFor(v: Variant, pending: string | null): (r: LlmRequest) => LlmRequest {
  return (r) => {
    let system = r.system
    for (const e of v.systemEdits ?? []) {
      if (!system.includes(e.from)) throw new Error(`probe: the system text has no "${e.from.slice(0, 40)}"`)
      system = system.replace(e.from, e.to)
    }
    let user = r.user
    for (const e of v.userEdits ?? []) user = user.replace(e.from, e.to)
    if (v.keepProposalLine && pending && r.kind === 'decide') user = `${user}\n\n${pendingProposalLine(pending)}`
    return { ...r, system, user }
  }
}

/** The title of a proposal still to come in the world's plan, or null. */
export function pendingProposal(dir: string): string | null {
  const goals = JSON.parse(readFileSync(join(dir, 'mind/goals.json'), 'utf8')) as { today?: { steps?: PlanStepSeen[] }; now?: { index: number } }
  const from = (goals.now?.index ?? -1) + 1
  return (goals.today?.steps ?? []).slice(from).find((s) => s.verb === 'propose' && s.targetId && s.targetId.trim() !== 'ways')?.targetId ?? null
}

/** T2: sketches made today plus those planned may not pass the limit. */
export function sketchLimit(limit: number): NonNullable<NonNullable<TickDeps['probe']>['extraCheck']> {
  return (steps, t) => {
    const made = t.mind.sketches?.date === t.today ? t.mind.sketches.count : 0
    const planned = steps.filter((s) => s.verb === 'tinker' && s.size === 'sketch').length
    return made + planned > limit ? [`at most ${limit} sketch a day, and you have made ${made} today: this plan has ${planned} more`] : []
  }
}

export async function runSample(o: { dir: string; moment: Moment; variant: Variant; llm: LlmClient; price: (model: string, usage: unknown) => number; deps: Omit<TickDeps, 'now' | 'llm'> }): Promise<Sample> {
  const answers: Answer[] = []
  const goalsBefore = readFileSync(join(o.dir, 'mind/goals.json'), 'utf8')
  const pending = pendingProposal(o.dir)
  const result = await runTick(o.dir, {
    ...o.deps,
    now: new Date(o.moment.at),
    llm: planningOnly(o.llm, answers, o.price, editFor(o.variant, pending)),
    sessions: true,
    // Search is offered as on the server, where Merge has it; a search would fail, but a planning tick makes none.
    search: async () => {
      throw new Error('probe: no search')
    },
    probe: {
      searchHere: true,
      ...(o.variant.decideModel ? { decideModel: o.variant.decideModel } : {}),
      ...(o.variant.sketchesADay !== undefined ? { extraCheck: sketchLimit(o.variant.sketchesADay) } : {}), ...(o.variant.buildStartPoints !== undefined ? { buildStartPoints: o.variant.buildStartPoints } : {}), ...(o.variant.memeOffer ? {} : { noMemeOffer: true }) },
  })
  const turnedDown = result.notes.filter((n) => n.startsWith('plan turned down')).map((n) => n.replace(/^plan turned down \(/, '').replace(/\): asking again$/, ''))
  const last = answers.at(-1)?.plan ?? null
  const goalsAfter = readFileSync(join(o.dir, 'mind/goals.json'), 'utf8')
  const lastAnswer = answers.at(-1)
  const continued = lastAnswer !== undefined && lastAnswer.parsed && lastAnswer.plan === null
  const kept = continued ? restOfPlan(goalsAfter) : last && goalsAfter !== goalsBefore && keptPlan(goalsAfter, last) ? last : null
  return { variant: o.variant.id, moment: o.moment.id, answers, turnedDown, kept, ...(continued ? { continued: true } : {}), usd: answers.reduce((s, a) => s + a.usd, 0), notes: result.notes }
}

/** The steps of the plan still to come: the one in progress and after. */
export function restOfPlan(goalsJson: string): PlanStepSeen[] {
  const goals = JSON.parse(goalsJson) as { today?: { steps?: PlanStepSeen[] }; now?: { index: number } }
  return (goals.today?.steps ?? []).slice(Math.max(0, goals.now?.index ?? 0)).map((s) => ({ verb: s.verb, targetId: s.targetId, size: s.size, query: s.query }))
}

/** Whether the goals file now holds this plan (same verbs and targets, in order). */
export function keptPlan(goalsJson: string, plan: readonly PlanStepSeen[]): boolean {
  const steps = (JSON.parse(goalsJson) as { today?: { steps?: PlanStepSeen[] } }).today?.steps ?? []
  return steps.length === plan.length && steps.every((s, i) => s.verb === plan[i]!.verb && (s.targetId ?? null) === (plan[i]!.targetId ?? null))
}

export interface Counts {
  samples: number
  kept: number
  firstTryTurnedDown: number
  /** Per kept plan, averaged. */
  steps: number
  sketches: number
  fullWorks: number
  builds: number
  proposals: number
  maps: number
  wanders: number
  searches: number
  writes: number
  rests: number
  /** Share of kept plans with at least one of each. */
  withBuild: number
  withProposal: number
  withSketch: number
  pointsPlanned: number
  /** Kept plans that still hold the pending proposal (the made-up moment only). */
  keptPending: number
  usd: number
  reasons: Record<string, number>
}

/** What the kept plans chose, for one variant at one moment. `PROPOSE_WAYS` is "ways". */
export function count(samples: readonly Sample[], prices: Prices = PRICES): Counts {
  const c: Counts = { samples: samples.length, kept: 0, firstTryTurnedDown: 0, steps: 0, sketches: 0, fullWorks: 0, builds: 0, proposals: 0, maps: 0, wanders: 0, searches: 0, writes: 0, rests: 0, withBuild: 0, withProposal: 0, withSketch: 0, pointsPlanned: 0, keptPending: 0, usd: 0, reasons: {} }
  for (const s of samples) {
    c.usd += s.usd
    if (s.turnedDown.length > 0) c.firstTryTurnedDown++
    for (const r of s.turnedDown) for (const part of r.split('; ')) {
      const key = part.replace(/^step \d+: /, '').replace(/"[^"]*"/g, '"…"').replace(/\d+/g, 'N').slice(0, 90)
      c.reasons[key] = (c.reasons[key] ?? 0) + 1
    }
    const p = s.kept
    if (!p) continue
    c.kept++
    c.steps += p.length
    const sketches = p.filter((x) => x.verb === 'tinker' && x.size === 'sketch').length
    const builds = p.filter((x) => x.verb === 'build').length
    const proposals = p.filter((x) => x.verb === 'propose' && x.targetId?.trim() !== 'ways').length
    c.sketches += sketches
    c.fullWorks += p.filter((x) => x.verb === 'tinker' && x.size !== 'sketch').length
    c.builds += builds
    c.proposals += proposals
    c.maps += p.filter((x) => x.verb === 'propose' && x.targetId?.trim() === 'ways').length
    c.wanders += p.filter((x) => x.verb === 'wander').length
    c.searches += p.filter((x) => x.verb === 'wander' && !!x.query).length
    c.writes += p.filter((x) => x.verb === 'write').length
    c.rests += p.filter((x) => x.verb === 'rest').length
    if (builds > 0) c.withBuild++
    if (proposals > 0) c.withProposal++
    if (sketches > 0) c.withSketch++
    if (p.some((x) => x.verb === 'propose' && x.targetId?.trim() === PENDING_PROPOSAL)) c.keptPending++
    c.pointsPlanned += planCost(p.map((x) => ({ verb: x.verb as never, ...(x.size ? { size: x.size as never } : {}), ...(x.verb === 'propose' && x.targetId?.trim() === 'ways' ? { map: true } : {}) })), prices)
  }
  return c
}
