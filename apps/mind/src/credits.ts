import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Credits, MindConfig, type Credit, type CreditKind } from '@forkling/schema'
import type { Money } from './budget.ts'
import { v5OnIn } from './acts/adapter.ts'
import { markedBody, ownerComments } from './issues.ts'
import { FORKLING_MARK, type IssueClient, type IssueComment } from './issues-types.ts'

export const CREDITS_PATH = 'brain/credits.json'

const readRaw = (dir: string, rel: string): unknown => {
  try {
    return existsSync(join(dir, rel)) ? JSON.parse(readFileSync(join(dir, rel), 'utf8')) : undefined
  } catch {
    return undefined
  }
}

/**
 * The credits in `brain/credits.json` (spec v4 5.3), or none: a missing or unreadable file is an empty list, never a stop. The engine
 * only reads it here; under v5 the server's ledger step is its only writer (decided 6.1).
 */
export function readCredits(dir: string): Credit[] {
  const parsed = Credits.safeParse(readRaw(dir, CREDITS_PATH) ?? null)
  return parsed.success ? parsed.data.credits : []
}

/**
 * The money every guard reads (`Money` in `budget.ts`). With v5 off, or a `mind/config.json` that does not parse, it is the plain list of
 * credits, exactly as in v4. With `v5.on` it carries the world's time zone from `forkling.json` (the schema's default, UTC, when unset).
 */
export function readMoney(dir: string): Money {
  const credits = readCredits(dir)
  const config = MindConfig.safeParse(readRaw(dir, 'mind/config.json') ?? {})
  if (!config.success || !config.data.v5.on) return credits
  const tz = (readRaw(dir, 'forkling.json') as { timezone?: unknown } | undefined)?.timezone
  return { credits, timezone: typeof tz === 'string' && tz.length > 0 ? tz : 'UTC', v5: true }
}

/** The largest amount one ledger comment may book. A bigger number is surely a typo, and is answered as unreadable. */
export const LEDGER_MAX_USD = 9999.99
/** The most comments the ledger step answers in one go; the rest are answered on the next poll. */
export const LEDGER_REPLIES_PER_SYNC = 10

export interface LedgerEntry {
  kind: CreditKind
  usd: number
  /** Where earned money came from, `roman` for a gift, `surplus` for spent. */
  source: string
  note: string
}

const LEDGER_LINE = /^(earned|gift|spent)\s+\$?(\d{1,4}(?:[.,]\d{1,2})?)(?:\s+(.*))?$/i
/** A line anywhere that looks like a ledger line, quoted or fenced or not. A second one makes the whole comment unreadable. */
const LOOKS_LIKE_A_LINE = /^[\s>`*_-]*(earned|gift|spent)\s+\$?\d/i

/**
 * One ledger comment (decided 6.2), read from its first line: `earned 3.50 <where> <note>`, `gift 5.00 <note>` or `spent 4.00 <what>`, in
 * US dollars after fees, with `.` or `,` as the decimal point. Anything else is null: a first line that is quoted or fenced, an `earned`
 * line whose where does not start with a letter or digit, and a comment with a second ledger line anywhere in it (nothing is booked then,
 * rather than one line silently dropped).
 */
export function parseLedgerComment(body: string): LedgerEntry | null {
  const [first, ...rest] = body.trim().split(/\r?\n/).map((l) => l.trim())
  if (rest.some((l) => LOOKS_LIKE_A_LINE.test(l))) return null
  const m = LEDGER_LINE.exec(first ?? '')
  if (!m) return null
  const kind = m[1]!.toLowerCase() as CreditKind
  const usd = Number(m[2]!.replace(',', '.'))
  if (!(usd > 0) || usd > LEDGER_MAX_USD) return null
  const tail = (m[3] ?? '').trim()
  if (kind === 'earned') {
    const [where, ...note] = tail.split(/\s+/)
    if (!where || !/^[\p{L}\p{N}]/u.test(where)) return null
    return { kind, usd, source: where.slice(0, 60), note: note.join(' ').slice(0, 300) }
  }
  return { kind, usd, source: kind === 'gift' ? 'roman' : 'surplus', note: tail.slice(0, 300) }
}

/**
 * The hidden key on an answer: which comment, in which version (its edit time in epoch milliseconds). Only lower-case letters, digits,
 * `:` and `-`, as the issue client's check on posted bodies allows (lane B, #554).
 */
export const replyKey = (c: Pick<IssueComment, 'id' | 'updatedAt'>) => `<!-- forkling re:${c.id}-${Date.parse(c.updatedAt)} -->`
/** The key's first form (`re:<id>@<updatedAt>`), still read so an answer posted with it is not posted again. */
const oldReplyKey = (c: Pick<IssueComment, 'id' | 'updatedAt'>) => `<!-- forkling re:${c.id}@${c.updatedAt} -->`
const dollars = (usd: number) => `$${usd.toFixed(2)}`
const MEANING: Record<CreditKind, string> = {
  earned: 'money Merge earned. It pays the rent first; only what is above $23 this month raises its budget, by at most $20',
  gift: "a gift from Roman. It raises this month's budget and does not count toward the rent",
  spent: "Merge's own surplus, spent. It lowers what is above the rent",
}

/**
 * The answer to one ledger comment, as posted: built through the issue client's `markedBody` (the visible line, the text made safe, the
 * mark), then the reply key. Exported so lane B can test real answers against its check on posted bodies.
 */
export function replyText(c: Pick<IssueComment, 'id' | 'updatedAt'>, entry: LedgerEntry | null): string {
  const said = entry
    ? `Booked ${entry.kind} ${dollars(entry.usd)}${entry.kind === 'earned' ? ` from ${entry.source}` : ''}, in the month of this comment: ${MEANING[entry.kind]}.`
    : 'I could not read this as a ledger line, so nothing is booked. Write one of: `earned 3.50 WHERE NOTE`, `gift 5.00 NOTE`, `spent 4.00 WHAT`.'
  return `${markedBody(said)}\n${replyKey(c)}`
}

/** One of the server's own answers: posted with the owner's token, and marked. Nobody else's comment can carry a reply key that counts. */
const ownAnswer = (c: IssueComment) => c.authorAssociation === 'OWNER' && c.body.includes(FORKLING_MARK)

/** `brain/credits.json` for the one writer: missing is empty; a file that cannot be read stops the step, so it is never overwritten. */
function readCreditsStrict(dir: string): Credit[] {
  const full = join(dir, CREDITS_PATH)
  if (!existsSync(full)) return []
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(full, 'utf8'))
  } catch {
    throw new Error(`${CREDITS_PATH} is not valid JSON, so the ledger step leaves it as it is`)
  }
  const parsed = Credits.safeParse(raw)
  if (!parsed.success) throw new Error(`${CREDITS_PATH} does not fit its shape, so the ledger step leaves it as it is`)
  return parsed.data.credits
}

/** Written whole or not at all: a temporary file renamed over the old one. */
function writeCreditsAtomic(dir: string, credits: Credit[]): void {
  const checked = Credits.parse({ credits })
  const full = join(dir, CREDITS_PATH)
  mkdirSync(join(dir, 'brain'), { recursive: true })
  const tmp = `${full}.tmp`
  let done = false
  try {
    writeFileSync(tmp, `${JSON.stringify(checked, null, 2)}\n`)
    renameSync(tmp, full)
    done = true
  } finally {
    if (!done) rmSync(tmp, { force: true })
  }
}

/**
 * The ledger step (decided 6.1 to 6.3), run by the server on its poll, only under v5. It reads the pinned ledger issue and books one
 * credit per comment of Roman's, with the comment's id and the issue's number: an edited comment is read again, and a comment deleted
 * from that same issue (his only one included), or edited into something unreadable, loses its credit. Credits written by hand before
 * v5 (those without a `comment`) stay, and so do credits booked on another issue (a closed or replaced ledger issue). Every other
 * comment is ignored and never passed on. It writes `brain/credits.json`, of which it is the only writer, when something changed, and
 * answers each comment of Roman's once per version, which it knows from the hidden key in its own answers, so it keeps no state of its
 * own. A credits file it cannot read stops it before anything is written.
 */
export async function syncLedger(o: { issues: IssueClient; dir: string }): Promise<{ changed: boolean; credits: Credit[]; replies: number }> {
  // The switch itself, not the money's shape (`readMoney` gives the v5 shape exactly when the same config parses with `v5.on`).
  if (!v5OnIn(o.dir)) return { changed: false, credits: readCredits(o.dir), replies: 0 }
  const before = readCreditsStrict(o.dir)
  const { number } = await o.issues.pinned('ledger')
  const issue = await o.issues.readIssue(number)
  // The issue client's one reader of Roman's comments: the owner's, not the server's own, with quoted lines taken out (lane B).
  const roman = ownerComments(issue)
  const answered = issue.comments.filter(ownAnswer).map((c) => c.body)

  const booked: Credit[] = []
  const toAnswer: { c: IssueComment; entry: LedgerEntry | null }[] = []
  for (const c of roman) {
    const entry = parseLedgerComment(c.body)
    if (entry) booked.push({ at: c.at, usd: entry.usd, source: entry.source, note: entry.note, kind: entry.kind, ...(entry.kind === 'earned' ? { earned: true } : {}), comment: c.id, issue: number })
    if (!answered.some((body) => body.includes(replyKey(c)) || body.includes(oldReplyKey(c)))) toAnswer.push({ c, entry })
  }

  // A booked credit without an issue number was booked on this issue (before the field existed, in this build only).
  const elsewhere = (c: Credit) => c.comment === undefined || (c.issue !== undefined && c.issue !== number)
  const credits = [...before.filter(elsewhere), ...booked.sort((a, b) => a.at.localeCompare(b.at) || a.comment! - b.comment!)]
  const changed = JSON.stringify(before) !== JSON.stringify(credits)
  // The credits are written before any answer, so an answer that fails halfway never books twice; the next poll answers the rest.
  if (changed) writeCreditsAtomic(o.dir, credits)

  let replies = 0
  for (const { c, entry } of toAnswer.slice(0, LEDGER_REPLIES_PER_SYNC)) {
    await o.issues.comment(number, replyText(c, entry))
    replies++
  }
  return { changed, credits, replies }
}
