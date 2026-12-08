import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Credits, MindConfig, type Credit, type CreditKind } from '@forkling/schema'
import type { Money } from './budget.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient, type IssueComment } from './issues-types.ts'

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

/**
 * One ledger comment (decided 6.2), read from its first line: `earned 3.50 <where> <note>`, `gift 5.00 <note>` or `spent 4.00 <what>`, in
 * US dollars after fees, with `.` or `,` as the decimal point. Anything else is null.
 */
export function parseLedgerComment(body: string): LedgerEntry | null {
  const first = body.trim().split(/\r?\n/)[0]!.trim()
  const m = LEDGER_LINE.exec(first)
  if (!m) return null
  const kind = m[1]!.toLowerCase() as CreditKind
  const usd = Number(m[2]!.replace(',', '.'))
  if (!(usd > 0) || usd > LEDGER_MAX_USD) return null
  const rest = (m[3] ?? '').trim()
  if (kind === 'earned') {
    if (!rest) return null
    const [where, ...note] = rest.split(/\s+/)
    return { kind, usd, source: where!.slice(0, 60), note: note.join(' ').slice(0, 300) }
  }
  return { kind, usd, source: kind === 'gift' ? 'roman' : 'surplus', note: rest.slice(0, 300) }
}

const replyKey = (c: IssueComment) => `<!-- forkling re:${c.id}@${c.updatedAt} -->`
const dollars = (usd: number) => `$${usd.toFixed(2)}`
const MEANING: Record<CreditKind, string> = {
  earned: 'money Merge earned. It pays the rent first; only what is above $23 this month raises its budget, by at most $20',
  gift: "a gift from Roman. It raises this month's budget and does not count toward the rent",
  spent: "Merge's own surplus, spent. It lowers what is above the rent",
}

function replyText(c: IssueComment, entry: LedgerEntry | null): string {
  const said = entry
    ? `Booked ${entry.kind} ${dollars(entry.usd)}${entry.kind === 'earned' ? ` from ${entry.source}` : ''}, in the month of this comment: ${MEANING[entry.kind]}.`
    : 'I could not read this as a ledger line, so nothing is booked. Write one of: `earned 3.50 <where> <note>`, `gift 5.00 <note>`, `spent 4.00 <what>`.'
  return `${MERGE_WRITES}\n\n${said}\n\n${FORKLING_MARK}\n${replyKey(c)}`
}

/** A comment the server may act on (decided 2.1): by the owner, and not one of its own. */
const fromRoman = (c: IssueComment) => c.authorAssociation === 'OWNER' && !c.body.includes(FORKLING_MARK)

/**
 * The ledger step (decided 6.1 to 6.3), run by the server on its poll. It reads the pinned ledger issue and books one credit per comment
 * of Roman's: an edited comment is read again, a deleted one (or one edited into something unreadable) loses its credit, and the credits
 * written by hand before v5 (those without a `comment`) stay. Every other comment is ignored and never passed on. It writes
 * `brain/credits.json`, of which it is the only writer, when something changed, and answers each comment of Roman's once per version,
 * which it knows from the hidden key in its own answers, so it keeps no state of its own.
 */
export async function syncLedger(o: { issues: IssueClient; dir: string }): Promise<{ changed: boolean; credits: Credit[]; replies: number }> {
  const { number } = await o.issues.pinned('ledger')
  const issue = await o.issues.readIssue(number)
  const ownAnswers = issue.comments.filter((c) => c.body.includes(FORKLING_MARK)).map((c) => c.body)

  const booked: Credit[] = []
  const toAnswer: { c: IssueComment; entry: LedgerEntry | null }[] = []
  for (const c of issue.comments.filter(fromRoman)) {
    const entry = parseLedgerComment(c.body)
    if (entry) booked.push({ at: c.at, usd: entry.usd, source: entry.source, note: entry.note, kind: entry.kind, ...(entry.kind === 'earned' ? { earned: true } : {}), comment: c.id })
    if (!ownAnswers.some((body) => body.includes(replyKey(c)))) toAnswer.push({ c, entry })
  }

  const before = readCredits(o.dir)
  const credits = [...before.filter((c) => c.comment === undefined), ...booked.sort((a, b) => a.at.localeCompare(b.at) || a.comment! - b.comment!)]
  const changed = JSON.stringify(before) !== JSON.stringify(credits)
  if (changed) {
    mkdirSync(join(o.dir, 'brain'), { recursive: true })
    writeFileSync(join(o.dir, CREDITS_PATH), `${JSON.stringify({ credits }, null, 2)}\n`)
  }

  let replies = 0
  for (const { c, entry } of toAnswer.slice(0, LEDGER_REPLIES_PER_SYNC)) {
    await o.issues.comment(number, replyText(c, entry))
    replies++
  }
  return { changed, credits, replies }
}
