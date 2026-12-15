import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { BudgetCall as BudgetCallSchema, BudgetLedger, MindConfig, creditKind, earnedCapRaiseUsd, monthMoney, RENT_USD, type BudgetCall, type Credit, type QuestSummary } from '@forkling/schema'
import { localDate } from '@forkling/sim'
import { v5OnIn } from './acts/adapter.ts'
import { treeBusy } from './tree-busy.ts'
import type { V5_CALL_KINDS } from './llm.ts'

export type ModelId = 'claude-haiku-5-5' | 'claude-sonnet-5-5' | 'claude-opus-5-5'

export interface Usage {
  /** Input tokens that were not served from or written to the cache. */
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  /** Web searches the call ran (spec v5 2.2.5), each billed at `SEARCH_USD`. Absent for every other call. */
  searches?: number
}

/** What one web search costs on top of its tokens (spec v5 2.2.5): $10 per 1,000 searches on the list read on 14 December 2026. */
export const SEARCH_USD = 0.01

/**
 * US dollars per million tokens. Haiku's rates hold for prompts up to 100K tokens; above that they jump 5x.
 * Every number here, and `SEARCH_USD`, was checked against the official price list as read on 14 December 2026
 * (platform.claude.com/docs/en/about-claude/pricing): Haiku 5.5 $0.10 in, $0.125 a 5-minute cache write, $0.01 a cache hit, $0.50 out;
 * Sonnet 5.5 $2, $2.50, $0.10, $10; Opus 5.5 $4, $5, $0.20, $20; web search $10 per 1,000 searches. Sonnet's cache read was 0.2 here
 * until that day (the price of the Sonnet before it), so its cache reads were booked at twice their price.
 */
const PRICES: Record<ModelId, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
}

/** Every prompt stays under this, so Haiku never reaches its higher price tier. */
export const MAX_PROMPT_TOKENS = 100_000
/** The ledger lists this many latest calls; `spentUsd` always covers all of them. */
const MAX_LOGGED_CALLS = 500

/** The Batch API charges half. */
const BATCH_DISCOUNT = 0.5

/** What a call cost: its tokens at its model's price (halved in a batch), plus `SEARCH_USD` for each search it ran. */
export function costUsd(model: ModelId, usage: Usage, opts: { batch?: boolean } = {}): number {
  const p = PRICES[model]
  const tokens = (usage.input * p.input + usage.cacheRead * p.cacheRead + usage.cacheWrite * p.cacheWrite + usage.output * p.output) / 1e6
  return (opts.batch ? tokens * BATCH_DISCOUNT : tokens) + (usage.searches ?? 0) * SEARCH_USD
}

/** About four characters to a token. Only a guard and a dry-run figure, since real usage is recorded after the call. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** The most a call can cost, assuming none of the input is cached and the output fills `maxOutput`. */
export function estimateCallUsd(model: ModelId, inputTokens: number, maxOutput: number): number {
  return costUsd(model, { input: inputTokens, cacheRead: 0, cacheWrite: 0, output: maxOutput })
}

/** `YYYY-MM` in the forkling's time zone, which is when its month turns over. */
export function monthOf(timezone: string, ms: number): string {
  return localDate(timezone, ms).slice(0, 7)
}

/** Days in the month of a local date (`YYYY-MM-DD`). */
export function daysInMonth(date: string): number {
  const [y, m] = date.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/**
 * The money the guards read. With v5 off it is the plain list of credits, as in v4. Under v5 (decided 6) it carries the world's time zone,
 * because a credit counts in the month of its local time, and its kinds count differently.
 */
export interface CapMoney {
  credits: readonly Credit[]
  /** The forkling's IANA time zone (`forkling.json`). */
  timezone: string
  v5: true
}
export type Money = readonly Credit[] | CapMoney

const creditsOf = (money: Money): readonly Credit[] => ('v5' in money ? money.credits : money)

/**
 * The model cap of a month. Every place that reads the cap reads this one: the guard, the pace rule, the fallbacks, the daily points
 * formula and the health file. The check that `capUsd` plus the server stays within $23 reads `capUsd` alone.
 * - Under v5 (decided 6.4 to 6.6): `capUsd` plus the month's gifts, plus what was earned above the $23 rent after what was spent, at most
 *   $20, each credit in the month of its local time. The numbers come from `@forkling/schema`, the same as `questSummary`.
 * - With the plain list (v5 off, or a reader that has not moved to `readMoney`): the same rule, with a credit's month taken from its UTC
 *   time as in v4. Every credit from before v5 has no kind and reads as a gift, so v4's number is unchanged; but credits the ledger step
 *   wrote (earned, spent) can never raise the cap past the $20 guard through a reader that missed the time zone, or after a rollback.
 */
export function effectiveCapUsd(ledger: Pick<BudgetLedger, 'capUsd' | 'month'>, money: Money = [], month: string = ledger.month): number {
  const extra =
    'v5' in money
      ? monthMoney(money.credits, month, money.timezone).giftsUsd + earnedCapRaiseUsd(money.credits, month, money.timezone)
      : money.filter((c) => c.at.slice(0, 7) === month && creditKind(c) === 'gift').reduce((n, c) => n + c.usd, 0) + earnedCapRaiseUsd(money, month, 'UTC')
  return Math.round((ledger.capUsd + extra) * 1e8) / 1e8
}

/** The money half of `questSummary` (decided 10.1): what health shows under v5, from the one source. */
export type QuestMoney = Pick<QuestSummary, 'earnedUsd' | 'rentUsd' | 'ownUsd' | 'giftsUsd' | 'spentUsd' | 'capRaiseUsd'>

/**
 * The quest's money in one month (local, `YYYY-MM`) of the world's time zone: the same formulas as `questSummary`, from the same
 * `monthMoney`, so health, `now.json` and the site never disagree. A test pins it equal to `questSummary` on the sample worlds.
 */
export function questMoney(money: CapMoney, month: string): QuestMoney {
  const m = monthMoney(money.credits, month, money.timezone)
  const cents = (usd: number) => Math.round(usd * 100) / 100
  const own = cents(Math.max(0, m.earnedUsd - RENT_USD - m.spentUsd))
  return { earnedUsd: m.earnedUsd, rentUsd: cents(Math.max(0, RENT_USD - m.earnedUsd)), ownUsd: own, giftsUsd: m.giftsUsd, spentUsd: m.spentUsd, capRaiseUsd: earnedCapRaiseUsd(money.credits, month, money.timezone) }
}

/** What the credits add to this month's cap, in dollars (zero with none). */
export const moneyInUsd = (ledger: Pick<BudgetLedger, 'month'>, money: Money = []): number => effectiveCapUsd({ capUsd: 0, month: ledger.month }, money)

/**
 * The ledger as the guards read it: the same, with `capUsd` replaced by the effective cap. For reading only, by the places that read the
 * ledger from disk to guard a call; never written back, because the file keeps the real `capUsd`.
 */
export const guardLedger = (ledger: BudgetLedger, money: Money = []): BudgetLedger => (creditsOf(money).length === 0 ? ledger : { ...ledger, capUsd: effectiveCapUsd(ledger, money) })

/** The model cap spread evenly over the month, counting the whole of today. */
export function paceUsd(ledger: BudgetLedger, today: string, money: Money = []): number {
  return (effectiveCapUsd(ledger, money) * Number(today.slice(8, 10))) / daysInMonth(today)
}

/** Spend more than this share over the month's pace slows the thought tick and holds tinker and expand (spec 13). */
export const PACE_AHEAD_SHARE = 0.15

export function paceAhead(ledger: BudgetLedger, today: string, money: Money = []): boolean {
  return ledger.spentUsd > paceUsd(ledger, today, money) * (1 + PACE_AHEAD_SHARE) + 1e-9
}

/** Creative calls run on Sonnet until spend is this close to the monthly cap, and then on Haiku, so the end of a month is plainer sketches, not a silent Merge. */
export const CREATIVE_FALLBACK_USD = 1.5

/** The model for a creative call (a sketch, a meme, a rework, a reply): Sonnet, or Haiku when the month is nearly spent. */
export function creativeModel(ledger: Pick<BudgetLedger, 'capUsd' | 'spentUsd' | 'month'>, money: Money = []): ModelId {
  return effectiveCapUsd(ledger, money) - ledger.spentUsd <= CREATIVE_FALLBACK_USD ? 'claude-haiku-5-5' : 'claude-sonnet-5-5'
}

/** The v5 call kinds (decided 9), which `modelFor` places. */
export type V5CallKind = (typeof V5_CALL_KINDS)[number]

const OPUS_KINDS: ReadonlySet<V5CallKind> = new Set(['scout', 'propose', 'trialreview', 'buildplan', 'buildreview'])
const CHECK_KINDS: ReadonlySet<V5CallKind> = new Set(['factcheck', 'notecheck', 'actcheck'])

/**
 * The model of a v5 call (decided 9, spec v5 6.5), with one threshold: `CREATIVE_FALLBACK_USD` from the effective cap.
 * - scout, propose, trialreview, buildplan, buildreview: Opus, and Sonnet near the cap, never lower.
 * - factcheck, notecheck, actcheck: Sonnet always. A check never falls back; when Sonnet cannot be afforded `canSpend` says no and it waits.
 * - fieldnote: Sonnet, and Haiku near the cap.
 * - search: Haiku. (The answer to a hint is a `reply` on Haiku, decided 4.3; its caller names Haiku.)
 * - morning (the day's plan; Roman, 14 December 2026): `config.plannerModel` when the caller passes it (only under v5; Sonnet by
 *   default in the config), and then Sonnet falls back to Haiku near the cap, the same rule as a field note and the creative calls.
 *   Without it, Haiku. A `decide` call is not placed here: it stays on Haiku.
 */
export function modelFor(
  kind: V5CallKind | 'morning',
  ledger: Pick<BudgetLedger, 'capUsd' | 'spentUsd' | 'month'>,
  money: Money = [],
  opts: { plannerModel?: MindConfig['plannerModel'] } = {},
): ModelId {
  const near = effectiveCapUsd(ledger, money) - ledger.spentUsd <= CREATIVE_FALLBACK_USD
  if (kind === 'morning') return opts.plannerModel === 'claude-sonnet-5-5' && !near ? 'claude-sonnet-5-5' : 'claude-haiku-5-5'
  if (OPUS_KINDS.has(kind)) return near ? 'claude-sonnet-5-5' : 'claude-opus-5-5'
  if (CHECK_KINDS.has(kind)) return 'claude-sonnet-5-5'
  if (kind === 'fieldnote') return near ? 'claude-haiku-5-5' : 'claude-sonnet-5-5'
  return 'claude-haiku-5-5'
}

export function canSpend(ledger: BudgetLedger, estimateUsd: number, money: Money = []): boolean {
  // Under v5: a budget journal that cannot be trusted means the month's spend is not known, so it counts as at the cap.
  if (ledger.journalProblem) return false
  return ledger.spentUsd + estimateUsd <= effectiveCapUsd(ledger, money) + 1e-9
}

/** Where a v5 engine appends each paid call the moment it is booked (lane C's budget journal), and the zone its months are in. */
export type BudgetJournal = { dir: string; timezone: string }

/**
 * Two bookers append to one journal in one process: the tick (`recordJournaled`) and a build session in the build worker
 * (`journalSessionCall`). Every append is synchronous, so none can interleave with another, and each takes the number after the
 * last one on the file (the tick folds the session's lines into its ledger first). The one way a number can be taken and not be on
 * the file is an append that failed: its number is kept here, per world folder, and until a budget.json that counts it is on disk
 * (`pruneBudgetJournal`) nobody appends, so a line never follows a lost one. The call itself is still booked by whoever made it:
 * the tick in its ledger, a session at `settleJobs` (its call has no `job` then).
 */
const failedAppend = new Map<string, number>()
/**
 * The highest journal number this process has seen taken, per world folder: by every append (the tick's and a session's, including
 * one that failed), every catch-up and every fold. A session numbers after it too, so a budget.json on disk older than what this
 * process knows (a checkout in the middle of a `git pull --rebase`, the review of #585) can never make it take a number at or below
 * one already counted. Keys are `resolve(dir)`.
 */
const highWater = new Map<string, number>()
const key = (dir: string) => resolve(dir)
const seen = (dir: string, n: number | undefined) => {
  if (n !== undefined && n > (highWater.get(key(dir)) ?? 0)) highWater.set(key(dir), n)
}

/** For tests: forget the failed appends and the high-water marks this process saw. */
export const resetJournalWriters = (): void => {
  failedAppend.clear()
  highWater.clear()
}

/**
 * The tick's ledger brought up to the journal on disk: the lines another booker (a build session) appended since are folded in, in
 * order. After an append that failed, its number is passed (the ledger's journalN moves to it, so it is never taken again) and the
 * ledger is `unwritable`, so the guard allows no further call this tick; a line the failed append may still have left is not folded
 * (its call is booked by whoever made it). A ledger with a journal problem is returned as it is.
 */
export function catchUpJournal(journal: BudgetJournal, ledger: BudgetLedger): BudgetLedger {
  if (ledger.journalProblem) return ledger
  let failed = failedAppend.get(key(journal.dir))
  // A ledger without a problem whose journalN has passed the failed number was read from a budget.json that counts it.
  if (failed !== undefined && (ledger.journalN ?? 0) >= failed) {
    failedAppend.delete(key(journal.dir))
    failed = undefined
  }
  const folded = foldBudgetJournal(journal.dir, ledger, journal.timezone, failed === undefined ? undefined : failed - 1)
  if (failed === undefined || folded.journalProblem) return folded
  const passed: BudgetLedger = { ...folded, journalN: Math.max(folded.journalN ?? 0, failed), journalProblem: 'unwritable' }
  seen(journal.dir, passed.journalN)
  return passed
}

/**
 * A build session's paid call (v5 only), appended to the budget journal the moment it is booked, so a crash mid-session loses
 * nothing: the next tick folds it in. The other build jobs (expand, the fallback found, a full tinker) journal their calls through
 * it too (`builds/complete.ts`), marked with their own job's id. True when the line is on disk; the session then marks the call with its job id, and
 * `settleJobs` does not book it again. False when it was not appended (an append that failed in this process and is not yet
 * counted, a budget.json or journal that cannot be trusted): the call is then booked at settle, as before.
 */
export function journalSessionCall(dir: string, call: BudgetCall): boolean {
  // While git may be rewriting the working tree, the files on disk may be older ones, or about to be reset: nothing is appended.
  if (treeBusy()) return false
  let diskN = 0
  const budgetPath = join(dir, 'brain/budget.json')
  if (existsSync(budgetPath)) {
    try {
      const parsed = BudgetLedger.safeParse(JSON.parse(readFileSync(budgetPath, 'utf8')))
      if (!parsed.success || parsed.data.journalProblem) return false
      diskN = parsed.data.journalN ?? 0
    } catch {
      return false
    }
  }
  const failed = failedAppend.get(key(dir))
  if (failed !== undefined) {
    // Appends go on only once a budget.json on disk counts the failed number.
    if (diskN < failed) return false
    failedAppend.delete(key(dir))
  }
  const { entries, problem } = readBudgetJournal(dir, diskN)
  if (problem) return false
  const n = Math.max(highWater.get(key(dir)) ?? 0, diskN, entries.at(-1)?.n ?? 0) + 1
  seen(dir, n)
  try {
    appendJournalLine(dir, JSON.stringify({ n, call }))
    return true
  } catch {
    failedAppend.set(key(dir), n)
    return false
  }
}

/**
 * Books one call as `recordCall` does. With a journal (v5 only), the call is also appended to `brain/budget-journal.jsonl` as
 * line `journalN + 1` and synced to disk before this returns, so a tick that throws afterwards loses nothing: the next tick
 * folds it back in. A line that cannot be written still books the call, and marks the ledger so the guard allows no further
 * call. Once the ledger carries a `journalProblem` (a failed append in this tick, or a journal the fold could not trust), a
 * call is booked as `recordCall` does and nothing is appended, so a line never follows a lost one. A separate name from `recordCall` on purpose: `calls.reduce(recordCall, …)` passes an index as a third argument.
 */
export function recordJournaled(ledger: BudgetLedger, call: BudgetCall, journal: BudgetJournal | null): BudgetLedger {
  // Once the journal has a problem, later calls are booked in memory only: an append after a failed one would leave a gap.
  if (!journal || ledger.journalProblem) return recordCall(ledger, call)
  // A build session's lines appended since are folded in first, so this line's number follows them (the two bookers above).
  const caught = catchUpJournal(journal, ledger)
  const booked = recordCall(caught, call)
  if (caught.journalProblem) return booked
  const n = (caught.journalN ?? 0) + 1
  seen(journal.dir, n)
  try {
    appendJournalLine(journal.dir, JSON.stringify({ n, call }))
    return { ...booked, journalN: n }
  } catch {
    failedAppend.set(key(journal.dir), n)
    return { ...booked, journalN: n, journalProblem: 'unwritable' }
  }
}

export function recordCall(ledger: BudgetLedger, call: BudgetCall): BudgetLedger {
  const before = ledger.byKind[call.kind] ?? { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 }
  return {
    ...ledger,
    spentUsd: Math.round((ledger.spentUsd + call.usd) * 1e8) / 1e8,
    calls: [...ledger.calls, call].slice(-MAX_LOGGED_CALLS),
    byKind: {
      ...ledger.byKind,
      [call.kind]: {
        calls: before.calls + 1,
        input: before.input + call.input,
        cacheRead: before.cacheRead + call.cacheRead,
        cacheWrite: before.cacheWrite + call.cacheWrite,
        output: before.output + call.output,
        usd: Math.round((before.usd + call.usd) * 1e8) / 1e8,
      },
    },
  }
}

/**
 * A new month starts from zero. The old month is kept as a one-line total. It never goes back: a ledger already in a
 * later month than the clock says (a time zone or a clock running behind) stays as it is.
 */
export function rollLedger(ledger: BudgetLedger, month: string): BudgetLedger {
  if (month <= ledger.month) return ledger
  const unused = ledger.spentUsd === 0 && ledger.calls.length === 0
  return {
    month,
    serverUsd: ledger.serverUsd,
    capUsd: ledger.capUsd,
    spentUsd: 0,
    calls: [],
    byKind: {},
    history: unused ? ledger.history : [...ledger.history, { month: ledger.month, spentUsd: ledger.spentUsd, calls: ledger.calls.length }],
    // The journal's numbering runs across months; a ledger that never had one (v5 off) gets none.
    ...(ledger.journalN !== undefined ? { journalN: ledger.journalN } : {}),
    ...(ledger.journalProblem !== undefined ? { journalProblem: ledger.journalProblem } : {}),
  }
}

/** The budget journal (v5 only): one line `{n, call}` per paid call, appended as it is booked, pruned after budget.json is written. */
export const BUDGET_JOURNAL = 'brain/budget-journal.jsonl'
/** More lines than this means ticks have stopped finishing cleanly, and the guard stops all calls until someone looks. */
export const JOURNAL_MAX_LINES = 1000

const JournalEntry = z.object({ n: z.number().int().positive(), call: BudgetCallSchema }).strict()
type JournalEntry = z.infer<typeof JournalEntry>
type JournalProblem = NonNullable<BudgetLedger['journalProblem']>

/**
 * Writes every byte, or throws. A write to a full disk can return fewer bytes than asked without throwing (Linux writes what
 * fits), so the count is checked and the rest written again; a write that makes no progress throws.
 */
export function writeAllSync(fd: number, data: Buffer, write: (fd: number, buf: Buffer, offset: number, length: number) => number = writeSync): void {
  let done = 0
  while (done < data.length) {
    const wrote = write(fd, data, done, data.length - done)
    if (!(wrote > 0)) throw new Error(`short write: ${done} of ${data.length} bytes`)
    done += wrote
  }
}

/** Appends one line, after cutting off a torn tail a crash mid-append left, then syncs it to disk. Only the mind process calls it. */
function appendJournalLine(dir: string, text: string): void {
  const full = join(dir, BUDGET_JOURNAL)
  // A fresh world has no brain/ until its first budget.json is written, which comes after the tick's first call.
  mkdirSync(dirname(full), { recursive: true })
  if (existsSync(full)) {
    const old = readFileSync(full)
    if (old.length > 0 && old[old.length - 1] !== 0x0a) truncateSync(full, old.lastIndexOf(0x0a) + 1)
  }
  const fd = openSync(full, 'a')
  try {
    // A short write leaves a line with no newline, which every reader skips as torn; the throw marks the ledger `unwritable`.
    writeAllSync(fd, Buffer.from(text + '\n', 'utf8'))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/**
 * The journal's entries above `journalN` (what budget.json already counts), in file order, up to the first line that cannot be
 * trusted. A last piece with no newline is a torn append (the process died mid-write) and is skipped.
 * - An entry at or below `journalN` is already counted: its cost is in budget.json, because every call is booked in memory
 *   with its number before the ledger is written, including a call whose append failed. Gaps and repeats there are ignored;
 *   that is where a lost append's number sits.
 * - Above `journalN` the entries must run `journalN + 1`, `journalN + 2`, … without a gap, a repeat or a step back: a number
 *   missing there is a call whose cost is in no file, so the journal is `unreadable` and nothing from that line on is returned.
 *   So is an entry at or below `journalN` after one above it, and any complete line that is not an entry.
 * More than JOURNAL_MAX_LINES lines make it `too long`. A missing journal is empty.
 */
export function readBudgetJournal(dir: string, journalN = 0): { entries: JournalEntry[]; problem?: JournalProblem } {
  const full = join(dir, BUDGET_JOURNAL)
  if (!existsSync(full)) return { entries: [] }
  let text: string
  try {
    text = readFileSync(full, 'utf8')
  } catch {
    return { entries: [], problem: 'unreadable' }
  }
  const lines = text.split('\n').slice(0, -1) // the last piece is '' or a torn tail
  const entries: JournalEntry[] = []
  for (const l of lines) {
    let parsed: unknown
    try {
      parsed = JSON.parse(l)
    } catch {
      return { entries, problem: 'unreadable' }
    }
    const entry = JournalEntry.safeParse(parsed)
    if (!entry.success) return { entries, problem: 'unreadable' }
    const before = entries.at(-1)
    if (entry.data.n <= journalN) {
      if (before !== undefined) return { entries, problem: 'unreadable' }
      continue
    }
    if (entry.data.n !== (before?.n ?? journalN) + 1) return { entries, problem: 'unreadable' }
    entries.push(entry.data)
  }
  if (lines.length > JOURNAL_MAX_LINES) return { entries, problem: 'too long' }
  return { entries }
}

/**
 * Folds the journal's entries above `ledger.journalN` into the ledger, in order, each once. The month rule: an entry of a
 * later month than the ledger rolls the ledger forward to that month first (the old month goes to history); an entry of an
 * earlier month is booked in the ledger's month, since the money was spent and the closed month cannot take it now. Entries up to `journalN` are already counted and skipped (gaps there are lost appends whose cost budget.json holds);
 * above it they must run `journalN + 1`, `journalN + 2`, … without a gap (see `readBudgetJournal`). A journal that cannot be trusted folds the entries before the first bad one, never moves
 * `journalN` past it, and sets `journalProblem`, which makes `canSpend` say no. Folds whenever the file exists, whatever the
 * config says (with v5 off it never exists). Reads only; never writes.
 */
export function foldBudgetJournal(dir: string, ledger: BudgetLedger, timezone: string, upTo?: number): BudgetLedger {
  const { journalProblem: _old, ...rest } = ledger
  let out: BudgetLedger = rest
  if (!existsSync(join(dir, BUDGET_JOURNAL))) {
    seen(dir, ledger.journalN)
    return ledger.journalProblem === undefined ? ledger : out
  }
  const { entries, problem } = readBudgetJournal(dir, ledger.journalN ?? 0)
  // `upTo` (catchUpJournal): entries above it are left alone, as an append that failed may have left one.
  for (const { n, call } of entries) {
    if (upTo !== undefined && n > upTo) break
    const month = monthOf(timezone, Date.parse(call.at))
    if (month > out.month) out = rollLedger(out, month)
    // An entry of an earlier month is booked in the ledger's month: the money was spent, and the closed month cannot take it now
    // (a call just before midnight whose line was folded only after the new month's first tick).
    out = { ...recordCall(out, call), journalN: n }
  }
  if (out.journalN === undefined) out = { ...out, journalN: 0 }
  seen(dir, out.journalN)
  return problem ? { ...out, journalProblem: problem } : out
}

/**
 * After the tick has written budget.json: drops the journal lines that file already counts, by the journalN on disk (never the
 * one in memory), and deletes the journal when nothing is left. A budget.json without journalN (v5 off) or an untrusted
 * journal leaves the file as it is.
 */
export function pruneBudgetJournal(dir: string): void {
  const full = join(dir, BUDGET_JOURNAL)
  const tmp = `${full}.tmp`
  // A prune that died between writing the copy and the rename left it; the journal itself is still whole.
  rmSync(tmp, { force: true })
  if (!existsSync(full)) return
  const budgetPath = join(dir, 'brain/budget.json')
  let journalN: number | undefined
  try {
    const parsed = BudgetLedger.safeParse(JSON.parse(readFileSync(budgetPath, 'utf8')))
    journalN = parsed.success ? parsed.data.journalN : undefined
  } catch {
    return
  }
  if (journalN === undefined) return
  // A failed append is counted once a budget.json that passes its number is on disk: appends may go on after it.
  const failed = failedAppend.get(key(dir))
  if (failed !== undefined && journalN >= failed) failedAppend.delete(key(dir))
  // Lines missing above what budget.json counts: leave the journal as it is, for Roman to look at (the fold has stopped the guard).
  const { entries: keep, problem } = readBudgetJournal(dir, journalN)
  if (problem === 'unreadable') return
  // budget.json must be on the disk itself before the lines it counts are removed, or a power cut could lose both.
  fsyncFile(budgetPath)
  if (keep.length === 0) {
    rmSync(full, { force: true })
  } else {
    try {
      writeFileSync(tmp, keep.map((e) => JSON.stringify(e) + '\n').join(''))
      fsyncFile(tmp)
      renameSync(tmp, full)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  fsyncDir(join(dir, 'brain'))
}

function fsyncFile(path: string): void {
  const fd = openSync(path, 'r+')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Makes a delete or rename in the folder durable. Windows cannot fsync a folder (EPERM, EISDIR); there it is skipped. */
function fsyncDir(path: string): void {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch (e) {
    if (isCode(e, 'EPERM', 'EISDIR', 'EACCES')) return
    throw e
  }
  try {
    fsyncSync(fd)
  } catch (e) {
    if (!isCode(e, 'EPERM', 'EISDIR', 'EINVAL', 'EBADF')) throw e
  } finally {
    closeSync(fd)
  }
}

const isCode = (e: unknown, ...codes: string[]): boolean => typeof e === 'object' && e !== null && codes.includes(String((e as { code?: unknown }).code))

/**
 * The month's ledger for a guard that runs outside a tick (the server's routes, a build session, a job): budget.json, with the
 * journal folded in whenever its file exists, rolled to `month`. Read-only. With v5 off (no journal file) it is exactly what
 * those guards read before. Under v5 (the config says so, or a journal file is there) a budget.json that exists but cannot be
 * read is not an empty month: the spend is unknown, so the ledger carries `journalProblem: 'unreadable'` and the guard says no.
 */
export function readBudgetNow(dir: string, month: string, timezone: string): BudgetLedger {
  const path = join(dir, 'brain/budget.json')
  let stored: unknown = null
  let torn = false
  if (existsSync(path)) {
    try {
      stored = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      torn = true
    }
  }
  const parsed = BudgetLedger.safeParse(stored)
  if (stored !== null && !parsed.success) torn = true
  if (torn && (v5OnIn(dir) || existsSync(join(dir, BUDGET_JOURNAL)) || configTorn(dir))) return { ...BudgetLedger.parse({ month }), journalProblem: 'unreadable' }
  const ledger = parsed.success ? parsed.data : BudgetLedger.parse({ month })
  return rollLedger(foldBudgetJournal(dir, ledger, timezone), month)
}

/** `mind/config.json` is there but does not read as a config: whether v5 is on cannot be known, so the guard assumes it is. */
function configTorn(dir: string): boolean {
  const full = join(dir, 'mind/config.json')
  if (!existsSync(full)) return false
  try {
    return !MindConfig.safeParse(JSON.parse(readFileSync(full, 'utf8'))).success
  } catch {
    return true
  }
}

/** A build session is metered (spec-v4 3.3, 5.1): 1 point per $0.001 it really spends, taken as it runs. */
export const SESSION_POINTS_PER_USD = 1000
/** The points a session has taken once it has spent `usd` in all. Rounded on the running total, so the points always agree with the ledger. */
export const sessionPoints = (usd: number): number => Math.round(usd * SESSION_POINTS_PER_USD)
