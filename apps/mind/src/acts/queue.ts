import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { localDateIn, MindConfig, type Act, type Powers } from '@forkling/schema'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient } from '../issues-types.ts'
import { writeAct, writePowers } from '../tick/write.ts'
import { readActs, readPowers, readProposals } from '../world.ts'
import { adapterKey, type Adapter, type Adapters, type OutboxFile } from './adapter.ts'
import { outboxFiles, outboxHash } from './hash.ts'

/**
 * The second reader of an act (decided 9.3, call kind `actcheck`, Sonnet, no tools): it reads every act before it goes to Roman's issue.
 * Injected: lane B builds the call from its prompt; tests pass a fake. Null means the check cannot run now (no budget for Sonnet), and
 * the act waits; a check never falls back to a weaker model.
 */
export type ActReader = (input: { act: Act; adapter: Pick<Adapter, 'id' | 'describe'>; files: readonly OutboxFile[] }) => Promise<{ verdict: 'send' | 'return'; why: string } | null>

export interface ActQueueDeps {
  dir: string
  issues: IssueClient
  adapters: Adapters
  reader: ActReader
  nowIso: string
  /**
   * Commits the world repo with this message (the server's commit). `sending` is committed through it before the network call
   * (decided 5.4); if it throws, nothing is sent.
   */
  commit: (message: string) => Promise<void>
  /** Where adapter keys are read from at send time. The server's own environment by default. */
  env?: Readonly<Record<string, string | undefined>>
  /**
   * Lane H's hook (decided 14): called after `sending` is committed and before the adapter is called, so a run can simulate a crash
   * there. Absent in production.
   */
  afterSendingCommitted?: (act: Act) => Promise<void>
}

const NEVER_AGAIN = 'the server stopped while sending; it is never sent again'

/**
 * At the server's start (decided 5.4): every act found in `sending` becomes `unknown`, because it cannot be known whether it went out.
 * It is never sent again. Returns the ids it changed.
 */
export function recoverActs(dir: string): string[] {
  const stuck = readActs(dir).filter((a) => a.state === 'sending')
  for (const a of stuck) writeAct(dir, { ...a, state: 'unknown', reason: NEVER_AGAIN })
  return stuck.map((a) => a.id)
}

const cut = (s: string, n = 140) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

/** A fenced block that its content cannot close: Merge's words and files are shown as code, so nothing in them is a mention or a link. */
function fenced(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((r) => r.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}text\n${content}\n${fence}`
}

const SHOW_CHARS_PER_FILE = 20_000
const SHOW_CHARS_TOTAL = 40_000

function asText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return null
  }
}

/** The act issue's body (spec v5 4.1.5, decided 5.3): exactly what would be sent, and its hash. Written by code; Merge's parts are fenced. */
function issueBody(act: Act, adapter: Adapter, title: string, files: readonly OutboxFile[], withoutAsking: boolean): string {
  const lines: string[] = [MERGE_WRITES, '']
  lines.push(`This is an act for my trial "${title.replace(/[`*_[\]<>@#]/g, '')}" (\`${act.proposal}\`), through the \`${adapter.id}\` adapter: ${adapter.describe}`)
  lines.push('')
  lines.push(`What would be sent has the sha256 \`${act.sha256}\`.`)
  lines.push(withoutAsking ? 'The yes for this adapter is switched off in `mind/config.json`, so this issue is the record: it is sent now.' : 'Label `yes` to send exactly this, or `no`. If anything in the outbox changes, this act fails and a new one needs its own yes.')
  lines.push('', '### Places')
  act.targets.forEach((t, i) => lines.push('', `Place ${i + 1}:`, fenced(`place: ${t.place}\n\n${t.text ?? '(no text)'}`)))
  lines.push('', '### Link', '', fenced(act.link ?? '(none)'))
  lines.push('', '### Files')
  if (files.length === 0) lines.push('', '(none)')
  let shown = 0
  for (const f of files) {
    const text = asText(f.bytes)
    lines.push('', fenced(`${f.path}\n${f.bytes.length} bytes`))
    if (text !== null && text.length <= SHOW_CHARS_PER_FILE && shown + text.length <= SHOW_CHARS_TOTAL) {
      lines.push(fenced(text))
      shown += text.length
    } else lines.push('(shown by its size only; the sha256 above covers it)')
  }
  lines.push('', FORKLING_MARK)
  return lines.join('\n')
}

const say = (text: string) => `${MERGE_WRITES}\n\n${text}\n\n${FORKLING_MARK}`

/** Roman's answer on an act issue: only labels the owner set count (decided 2.2). A `no` wins over a `yes`. */
function answerOf(labels: readonly { name: string; byOwner: boolean }[]): 'yes' | 'no' | null {
  const owner = labels.filter((l) => l.byOwner).map((l) => l.name)
  return owner.includes('no') ? 'no' : owner.includes('yes') ? 'yes' : null
}

function updatePowers(dir: string, act: Act, change: (n: number) => number): void {
  const powers = readPowers(dir)
  const next: Powers = powers.map((p) => (p.adapter === act.adapter && p.proposal === act.proposal && p.state !== 'revoked' ? { ...p, approvalsInARow: change(p.approvalsInARow) } : p))
  if (JSON.stringify(next) !== JSON.stringify(powers)) writePowers(dir, next)
}

const granted = (dir: string, act: Act) => readPowers(dir).some((p) => p.adapter === act.adapter && p.proposal === act.proposal && p.state !== 'revoked')

function readConfigAndZone(dir: string): { withoutAsking: readonly string[]; timezone: string } {
  const read = (rel: string): unknown => {
    try {
      return existsSync(join(dir, rel)) ? JSON.parse(readFileSync(join(dir, rel), 'utf8')) : {}
    } catch {
      return null
    }
  }
  const config = MindConfig.safeParse(read('mind/config.json'))
  const tz = (read('forkling.json') as { timezone?: unknown } | null)?.timezone
  return { withoutAsking: config.success ? config.data.actsWithoutAsking : [], timezone: typeof tz === 'string' && tz ? tz : 'UTC' }
}

/**
 * The act queue (decided 5.2 to 5.4, 5.7), run by the server on its poll, after the intake. For each act:
 * - `sending` found here means a crash before the result was recorded: `unknown`, never sent again.
 * - `drafted`: the second reader reads it. Returned, it fails with the reader's reason. Passed, the act issue is opened and locked, showing
 *   what would be sent and its hash, and the act waits for Roman. For an adapter in `actsWithoutAsking` the issue is the record and the act
 *   is approved at once.
 * - `waiting`: only the owner's labels count. `no` fails it; `yes` approves it.
 * - `approved`: sent only when the power is still granted for its trial, the outbox still has the hash that was shown, and the adapter's
 *   daily limit allows. `sending` is written and committed first; then the adapter sends with its key from the environment; then the
 *   results are recorded and told on the issue. A send that throws fails the act, and its error text is never written anywhere.
 */
export async function runActQueue(d: ActQueueDeps): Promise<{ changed: string[] }> {
  const { dir } = d
  const { withoutAsking, timezone } = readConfigAndZone(dir)
  const changed = new Set<string>()
  const save = (a: Act) => {
    writeAct(dir, a)
    changed.add(a.id)
    return a
  }

  for (let act of readActs(dir)) {
    if (act.state === 'sending') {
      save({ ...act, state: 'unknown', reason: NEVER_AGAIN })
      continue
    }
    if (!['drafted', 'waiting', 'approved'].includes(act.state)) continue
    const adapter = Object.hasOwn(d.adapters, act.adapter) ? d.adapters[act.adapter] : undefined
    if (!adapter) {
      save({ ...act, state: 'failed', reason: cut(`there is no adapter called ${act.adapter}`) })
      continue
    }
    const auto = withoutAsking.includes(act.adapter)

    if (act.state === 'drafted') {
      const files = outboxFiles(dir, act)
      const review = await d.reader({ act, adapter: { id: adapter.id, describe: adapter.describe }, files })
      if (!review) continue
      if (review.verdict === 'return') {
        save({ ...act, state: 'failed', reason: cut(`returned by the second reader: ${review.why}`) })
        continue
      }
      const title = readProposals(dir).find((p) => p.id === act.proposal)?.title ?? act.proposal
      const { number } = await d.issues.openIssue({ kind: 'act', title: `Act ${act.id}: ${act.adapter} for the trial ${act.proposal}`, body: issueBody(act, adapter, title, files, auto) })
      await d.issues.lockIssue(number)
      act = save({ ...act, state: auto ? 'approved' : 'waiting', issue: number })
    }

    if (act.state === 'waiting' && act.issue !== null) {
      const answer = answerOf((await d.issues.readIssue(act.issue)).labels)
      if (answer === 'no') {
        save({ ...act, state: 'failed', reason: 'Roman said no' })
        updatePowers(dir, act, () => 0)
        continue
      }
      if (answer !== 'yes') continue
      act = save({ ...act, state: 'approved' })
    }

    if (act.state !== 'approved') continue
    if (!granted(dir, act)) {
      save({ ...act, state: 'failed', reason: 'the power is no longer granted' })
      if (act.issue !== null) await d.issues.comment(act.issue, say('This act was not sent: its power is no longer granted.'))
      continue
    }
    if (outboxHash(dir, act) !== act.sha256) {
      save({ ...act, state: 'failed', reason: 'the outbox changed after it was shown' })
      updatePowers(dir, act, () => 0)
      if (act.issue !== null) await d.issues.comment(act.issue, say('This act was not sent: its outbox changed after it was shown here. I will draft a new act, which needs its own yes.'))
      continue
    }
    const today = localDateIn(timezone, Date.parse(d.nowIso))
    const sentToday = readActs(dir).filter((a) => a.adapter === act.adapter && a.state === 'sent' && a.results.some((r) => localDateIn(timezone, Date.parse(r.at)) === today)).length
    if (sentToday >= adapter.limits.perDay) continue

    const files = outboxFiles(dir, act)
    act = save({ ...act, state: 'sending' })
    await d.commit(`act: sending ${act.id}`)
    if (d.afterSendingCommitted) await d.afterSendingCommitted(act)
    let results
    try {
      results = await adapter.send(act, files, adapterKey(adapter, d.env ?? process.env))
    } catch {
      save({ ...act, state: 'failed', reason: 'the send failed' })
      if (act.issue !== null) await d.issues.comment(act.issue, say('The send failed. Nothing more is tried for this act.'))
      continue
    }
    save({ ...act, state: 'sent', results: results.slice(0, 10) })
    if (!auto) updatePowers(dir, act, (n) => n + 1)
    if (act.issue !== null) await d.issues.comment(act.issue, say(`Sent.\n\n${fenced(results.map((r) => `${r.place}: ${r.address}`).join('\n') || '(no addresses)')}`))
  }
  return { changed: [...changed] }
}
