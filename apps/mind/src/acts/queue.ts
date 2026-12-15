import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Act, isRunningTrial, localDateIn, MindConfig, sendableOf, type Powers, type Proposal } from '@forkling/schema'
import { bodyOf, bodyProblem, MAX_ISSUE_BODY, type BodyPart } from '../issues.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient, type IssueLabel, type IssueState } from '../issues-types.ts'
import { writeAct, writePowers } from '../tick/write.ts'
import { readPowers, readProposalsChecked, readTools, V5_PATHS } from '../world.ts'
import { adapterKey, AdapterRefused, FRAME_LIMITS, v5OnIn, type Adapter, type Adapters, type OutboxFile } from './adapter.ts'
import { asText } from './draft.ts'
import { hashOf, readOutbox, type OutboxSnapshot } from './hash.ts'
import { datesTrusted, pastBackstop, pastEnd, syncPowersStep, zoneOf } from './powers.ts'

/**
 * The second reader of an act (decided 9.3, call kind `actcheck`, Sonnet, no tools): it reads every act before it goes to Roman's issue,
 * beside the trial it belongs to. Injected: lane B builds the call from its prompt; tests pass a fake. Null means no call was made (no
 * budget for Sonnet, or Merge is asleep), and the act waits; a check never falls back to a weaker model. A reader that throws fails the act.
 */
export type ActReader = (input: {
  act: Act
  adapter: Pick<Adapter, 'id' | 'describe'>
  proposal: Pick<Proposal, 'title' | 'want' | 'need'>
  files: readonly OutboxFile[]
}) => Promise<{ verdict: 'send' | 'return'; why: string } | null>

export interface ActQueueDeps {
  dir: string
  issues: IssueClient
  adapters: Adapters
  reader: ActReader
  nowIso: string
  /**
   * Commits and pushes the world repo with this message (the server's commit) and returns the commit's sha. It throws when the push
   * fails. `sending` is committed through it before the network call (decided 5.4); if it throws, nothing is sent. It also commits the
   * outbox before an issue links to a file in it.
   */
  commit: (message: string) => Promise<{ sha: string }>
  /** The world repo's address, `https://github.com/<owner>/<repo>`, for the permalinks to outbox files too big to show in the issue. */
  repoUrl: string
  /**
   * The login of the world repo's owner. The server posts with the owner's token, so an act issue counts only when its author is this
   * login: anyone can open an issue in a public repo, with any title and body.
   */
  owner: string
  /** Where adapter keys are read from at send time. The server's own environment by default. */
  env?: Readonly<Record<string, string | undefined>>
  /**
   * Lane H's hook (decided 14): called after `sending` is committed and before the adapter is called, so a run can simulate a crash
   * there. Absent in production.
   */
  afterSendingCommitted?: (act: Act) => Promise<void>
}

/** The most tries of the second reader on one act (decided 16.6: one a day, a small total). */
const CHECK_TRIES = 3
/** The most tries to open one act's issue, a day apart like the reader's. */
const OPEN_TRIES = 3
const DAY_MS = 24 * 60 * 60 * 1000

const NEVER_AGAIN = 'the server stopped while sending; it is never sent again'
const MAYBE_SENT = 'the send may have gone out; it is never sent again'

/**
 * At the server's start (decided 5.4): every act found in `sending` becomes `unknown`, because it cannot be known whether it went out.
 * It is never sent again. Returns the ids it changed.
 */
export function recoverActs(dir: string): string[] {
  // One file at a time, so one bad file never keeps the others in `sending` (fourth review of #530).
  const root = join(dir, 'acts')
  const all = existsSync(root) ? readdirSync(root).filter((n) => n.endsWith('.json')).sort().map((n) => readActNow(dir, n.slice(0, -'.json'.length))) : []
  const stuck = all.filter((a): a is Act => a !== null && a.state === 'sending')
  for (const a of stuck) writeAct(dir, { ...a, state: 'unknown', reason: NEVER_AGAIN })
  return stuck.map((a) => a.id)
}

const cut = (s: string, n = 140) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

/** Characters that change how text reads without being seen: bidi controls, zero-width characters, line and paragraph separators. */
const isInvisible = (c: number) =>
  (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0x2028 || c === 0x2029 || c === 0xfeff || c === 0x061c || c === 0x180e || c === 0x00ad

/** Shows every invisible character as `<U+XXXX>`, so what Roman reads is what is sent. */
export function showInvisible(text: string): string {
  let out = ''
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    out += isInvisible(c) ? `<U+${c.toString(16).toUpperCase().padStart(4, '0')}>` : ch
  }
  return out
}

const SHOW_CHARS_PER_FILE = 20_000
const SHOW_CHARS_TOTAL = 40_000
/** GitHub takes 65,536 characters in an issue body; past this the act fails rather than show Roman less than what would be sent. */
export const ISSUE_BODY_MAX = MAX_ISSUE_BODY

/** Whether a file is shown in full in the issue: text, up to 20,000 characters, while the issue's 40,000 last. */
function shownInline(files: readonly OutboxFile[]): Set<string> {
  const inline = new Set<string>()
  let shown = 0
  for (const f of files) {
    const text = asText(f.bytes)
    if (text !== null && text.length <= SHOW_CHARS_PER_FILE && shown + text.length <= SHOW_CHARS_TOTAL) {
      inline.add(f.path)
      shown += text.length
    }
  }
  return inline
}

const blobUrl = (repoUrl: string, sha: string, actId: string, path: string) =>
  `${repoUrl.replace(/\/+$/, '')}/blob/${sha}/${[...V5_PATHS.outbox(actId).split('/'), ...path.split('/')].map(encodeURIComponent).join('/')}`

/** The code-written line that ties an issue to one act: the yes counts only on an issue whose body holds it (safety review of #530). */
export const hashLine = (sha256: string) => `What would be sent has the sha256 \`${sha256}\`.`

/** The start of an act issue's title: how an issue opened by a run that stopped before saving its number is found again. */
export const actIssueTitle = (act: Pick<Act, 'id' | 'adapter' | 'proposal'>) => `Act ${act.id}: ${act.adapter} for the trial ${act.proposal}`

/** A code-written line, posted as it is: only for lines with no text from Merge, a page or a person in them. */
const fixed = (line: string): BodyPart => ({ fixed: line })
/** Plain text, defanged by the client. */
const text = (line: string): BodyPart => ({ text: line })
/** Shown raw in a fence it cannot close, with every invisible character as `<U+XXXX>` first. */
const code = (content: string): BodyPart => ({ code: showInvisible(content) })
const blank = fixed('')

/**
 * The act issue's body (spec v5 4.1.5, decided 5.3): exactly what would be sent, and its hash, built from parts by the issue client's
 * `bodyOf`. Code-written lines are `fixed` or `text`; everything Merge, a page or a person wrote is in a `code` part, raw. The hash line is
 * the first part, so it is line 3, where `issueShows` reads it. A file not shown in full is named with its address at the commit that
 * holds it, and Roman is asked to open it before answering.
 */
function issueBody(o: { act: Act; adapter: Adapter; title: string; files: readonly OutboxFile[]; withoutAsking: boolean; sha: string | null; repoUrl: string }): string {
  const { act, adapter, files } = o
  const parts: BodyPart[] = [fixed(hashLine(act.sha256)), blank]
  const texts = act.targets.filter((t) => t.text !== null).length
  parts.push(text(`A yes sends ${files.length} file${files.length === 1 ? '' : 's'}${texts > 0 ? ` and ${texts === 1 ? 'the text' : 'the texts'} below` : ''}${act.link ? ' and the link below' : ''} through the adapter ${adapter.id} to:`))
  parts.push(code(act.targets.map((t) => t.place).join('\n')))
  parts.push(blank, text(`This is an act for my trial ${act.proposal}, titled:`), code(o.title), text('The adapter:'), code(adapter.describe))
  parts.push(blank)
  parts.push(text(o.withoutAsking ? 'The yes for this adapter is switched off in mind/config.json, so this issue is the record: it is sent now.' : 'Label yes to send exactly this, or no. If anything in the outbox changes, this act fails and a new one needs its own yes.'))
  parts.push(blank, fixed('### Places'))
  act.targets.forEach((t, i) => parts.push(blank, fixed(`Place ${i + 1}:`), code(`place: ${t.place}\n\n${t.text ?? '(no text)'}`)))
  parts.push(blank, fixed('### Link'), blank, code(act.link ?? '(none)'))
  parts.push(blank, fixed('### Files'))
  if (files.length === 0) parts.push(blank, text('(none)'))
  const inline = shownInline(files)
  for (const f of files) {
    parts.push(blank, code(`${f.path}\n${f.bytes.length} bytes`))
    if (inline.has(f.path)) parts.push(code(asText(f.bytes)!))
    else parts.push(text('Too big to show here. Open it before you answer; the sha256 above covers it:'), code(blobUrl(o.repoUrl, o.sha ?? '', act.id, f.path)))
  }
  return bodyOf(parts)
}

/** Roman's answer on an act issue: only labels the owner set count (decided 2.2). A `no` wins over a `yes`. Comments never count. */
function answerOf(labels: readonly Pick<IssueLabel, 'name' | 'byOwner'>[]): 'yes' | 'no' | null {
  const owner = labels.filter((l) => l.byOwner).map((l) => l.name)
  return owner.includes('no') ? 'no' : owner.includes('yes') ? 'yes' : null
}

/** What the queue reads of an issue: lane B's `readIssue` adds the author's login and the body as GitHub has them now. */
export type ActIssue = IssueState & { author?: string; body?: string }

/**
 * Whether an issue is this act's own (safety reviews of #530): opened by the owner's login (the server posts with the owner's token),
 * its first line is Merge's, the line right after it is the hash line of this act, and it carries the mark. Only that line is read for
 * the hash, never the rest of the body. `unknown` when the client gives no author or no body: then nothing sends (fail closed).
 */
function issueShows(issue: ActIssue, act: Act, owner: string): 'yes' | 'no' | 'unknown' {
  if (!owner.trim()) return 'unknown'
  if (typeof issue.body !== 'string' || typeof issue.author !== 'string') return 'unknown'
  if (issue.author.toLowerCase() !== owner.toLowerCase()) return 'no'
  const lines = issue.body.replace(/\r\n/g, '\n').split('\n')
  return lines[0] === MERGE_WRITES && lines[1] === '' && lines[2] === hashLine(act.sha256) && issue.body.includes(FORKLING_MARK) ? 'yes' : 'no'
}

function updatePowers(dir: string, act: Act, change: (n: number) => number): void {
  const powers = readPowers(dir)
  const next: Powers = powers.map((p) => (p.adapter === act.adapter && p.proposal === act.proposal && p.state !== 'revoked' ? { ...p, approvalsInARow: change(p.approvalsInARow) } : p))
  if (JSON.stringify(next) !== JSON.stringify(powers)) writePowers(dir, next)
}

/**
 * Granted now: a power held by the act's trial, and the trial's file still running with the adapter in what Roman's yes granted, and
 * not past the backstop by date. `wait` when the trial's file is there but does not parse, or its dates cannot be trusted, and the power
 * is not yet revoked: the act is neither sent, paid for nor failed until the file reads again or `syncPowers` revokes the power (after
 * 7 days unreadable), and then `no`. `blind` (a proposal file that cannot be opened, or a folder that cannot be listed) makes every act
 * wait, on every path: the act queue never knows more trials than the quest does.
 */
function granted(dir: string, act: Act, today: string): 'yes' | 'no' | 'wait' | 'blind' {
  const { proposals, unreadable, blind } = readProposalsChecked(dir)
  if (blind) return 'blind'
  const proposal = proposals.find((p) => p.id === act.proposal)
  const held = () => readPowers(dir).some((p) => p.adapter === act.adapter && p.proposal === act.proposal && p.state !== 'revoked')
  if ((!proposal && unreadable.includes(act.proposal)) || (proposal && !datesTrusted(proposal, today))) return held() ? 'wait' : 'no'
  if (!proposal || !isRunningTrial(proposal.state) || proposal.state === 'dropped' || proposal.state === 'ended' || !(proposal.granted ?? []).includes(act.adapter)) return 'no'
  if (pastBackstop(proposal, today)) return 'no'
  return held() ? 'yes' : 'no'
}

function readWithoutAsking(dir: string): readonly string[] {
  let raw: unknown = null
  try {
    raw = existsSync(join(dir, 'mind/config.json')) ? JSON.parse(readFileSync(join(dir, 'mind/config.json'), 'utf8')) : {}
  } catch {
    raw = null
  }
  const config = MindConfig.safeParse(raw)
  return config.success ? config.data.actsWithoutAsking : []
}

/** Whether this trial is past its current end (`pastEnd`): then `actsWithoutAsking` does not hold for it, until the review has run. */
function trialPastEnd(dir: string, proposal: string, today: string): boolean {
  const { proposals } = readProposalsChecked(dir)
  const p = proposals.find((x) => x.id === proposal)
  return p ? pastEnd(p, today) : true
}

/**
 * Whether Roman's own yes is needed before an act through `adapter` for `proposal` is sent (decided 5.7, #576): the adapter is not one he
 * switched off in `actsWithoutAsking`, or the trial is past its end day (until its review). The one rule: the queue and the act line
 * Merge is shown (lane B's `actOffer`) both ask it.
 */
export function asksFirstIn(dir: string, today: string): (adapter: string, proposal: string) => boolean {
  const withoutAsking = readWithoutAsking(dir)
  return (adapter, proposal) => !withoutAsking.includes(adapter) || trialPastEnd(dir, proposal, today)
}

/** `acts/<id>.json` as it is on disk this moment, or null. Read synchronously, so nothing can run between it and the next write. */
function readActNow(dir: string, id: string): Act | null {
  try {
    const parsed = Act.safeParse(JSON.parse(readFileSync(join(dir, V5_PATHS.act(id)), 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** When each unreadable act file was last reported, by world and file: once a day, not every poll. */
const badFileReported = new Map<string, string>()

/** One queue at a time in this process (safety review of #530). Only the server's loop runs the queue; this guards against overlap. */
let running = false

/** The lock file for one world, outside the world repo (it is never committed): created with O_EXCL and holding the pid. */
export const queueLockPath = (dir: string) => join(tmpdir(), `forkling-acts-${createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 16)}.lock`)

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Who holds the queue's lock: its pid and how long ago it was taken, for health to show a stuck lock (lane B). */
export interface QueueBusy {
  pid: number | null
  ageSeconds: number | null
}

/** Takes the lock, or says who holds it. A lock left by a dead process is taken over. */
function takeLock(path: string, nowMs: number): true | QueueBusy {
  let holder: QueueBusy = { pid: null, ageSeconds: null }
  for (let tries = 0; tries < 2; tries++) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' })
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const pid = Number(readFileSync(path, 'utf8').trim())
      let age: number | null = null
      try {
        age = Math.max(0, Math.round((nowMs - statSync(path).mtimeMs) / 1000))
      } catch {
        age = null
      }
      holder = { pid: Number.isInteger(pid) && pid > 0 ? pid : null, ageSeconds: age }
      if (holder.pid !== null && alive(holder.pid)) return holder
      rmSync(path, { force: true })
    }
  }
  return holder
}

/** An error that must end the run, not only this act's step: the commit of `sending` and lane H's crash hook. */
class Stop extends Error {
  // A plain field, not a parameter property: node runs this file with its types stripped and refuses those.
  readonly inner: unknown
  constructor(inner: unknown) {
    super('stop')
    this.inner = inner
  }
}

/**
 * The act queue (decided 5.2 to 5.4, 5.7), run by the server's loop on its poll, after the intake. Nothing moves while v5 is off. Powers
 * are synced first. For each act (a failure in one act's step is noted and the next act goes on):
 * - `sending` found here means a crash before the result was recorded: `unknown`, never sent again.
 * - `drafted`: the outbox must still have the act's hash. The second reader reads it beside its trial, once: a passed verdict is saved
 *   (`checkedSha`) before the issue is opened. A reader that throws fails the act. Returned, it fails with the reader's reason. Passed,
 *   the act issue is opened (its number saved at once) and locked; no issue is ever adopted by its title. An act with an issue but no passed check never sends.
 *   For an adapter in `actsWithoutAsking` the issue is the record and the act is approved at once.
 * - `waiting` and `approved`: the issue counts only when the owner's login opened it and the line right after its first holds this act's
 *   hash; with no author or body from the client nothing sends. Only the owner's labels count; `no` fails it, no answer holds it. An issue found unlocked is locked again.
 * - Before sending: the power is still granted (the trial's file still running with the adapter granted), the outbox read once has the
 *   hash that was shown, v5 is still on and the engine's stop on act tools passes, and the day's limits allow (the adapter's, and the
 *   frame's 10 across all adapters). The act file is read again just before `sending` is written and committed; then the adapter is
 *   given the same bytes that were hashed, with its key from the environment. A refusal before sending fails the act; any other throw
 *   makes it `unknown`. Error text is never written anywhere.
 */
export async function runActQueue(d: ActQueueDeps): Promise<{ changed: string[]; problems: string[]; busy?: QueueBusy }> {
  if (!v5OnIn(d.dir)) return { changed: [], problems: [] }
  if (!d.owner.trim()) return { changed: [], problems: ['the act queue has no owner login, so no act issue can be trusted; nothing was done'] }
  if (running) return { changed: [], problems: [], busy: { pid: process.pid, ageSeconds: null } }
  running = true
  const lock = queueLockPath(d.dir)
  let locked = false
  try {
    const took = takeLock(lock, Date.now())
    if (took !== true) return { changed: [], problems: [], busy: took }
    locked = true
    return await runOnce(d)
  } finally {
    if (locked) rmSync(lock, { force: true })
    running = false
  }
}

async function runOnce(d: ActQueueDeps): Promise<{ changed: string[]; problems: string[] }> {
  const { dir } = d
  const timezone = zoneOf(dir)
  // The one "today" of powers, drafts and the queue (`todayIn`): when the zone cannot be known, nothing changes and nothing is sent.
  if (timezone === null) return { changed: [], problems: ['forkling.json does not name a time zone that works, so no act moves this run'] }
  syncPowersStep(dir, d.nowIso, d.adapters)
  const changed = new Set<string>()
  const problems: string[] = []
  const today = localDateIn(timezone, Date.parse(d.nowIso))
  /** Roman's own yes is needed: the adapter is not one he switched off, or the act's trial is past its end (until its review). */
  const asks = asksFirstIn(dir, today)
  const asksFirst = (a: Act) => asks(a.adapter, a.proposal)
  /**
   * Every act file that parses. One that does not is left alone and reported once a day; it never stops the other acts, but while it
   * is there nothing is sent, since the daily count cannot be trusted (fourth review of #530).
   */
  let unreadable = false
  const readActs = (): Act[] => {
    const root = join(dir, 'acts')
    if (!existsSync(root)) return []
    const out: Act[] = []
    for (const name of readdirSync(root).filter((n) => n.endsWith('.json')).sort()) {
      const act = readActNow(dir, name.slice(0, -'.json'.length))
      if (act && `${act.id}.json` === name) out.push(act)
      else {
        unreadable = true
        const key = `${resolve(dir)}|${name}`
        if (badFileReported.get(key) !== today) {
          badFileReported.set(key, today)
          problems.push(`acts/${name}: the file cannot be read as an act`)
        }
      }
    }
    return out
  }
  const save = (a: Act) => {
    writeAct(dir, a)
    changed.add(a.id)
    return a
  }
  /** A comment is the record, not a gate: a failed comment (GitHub down, the daily posting limit) never changes what was done. */
  const tell = async (issue: number | null, message: string | BodyPart[]) => {
    if (issue === null) return
    try {
      await d.issues.comment(issue, bodyOf(typeof message === 'string' ? [text(message)] : message))
    } catch {
      // The act file already holds the outcome.
    }
  }
  /** The outbox read once and checked against the act's hash, or null when it changed or cannot be read safely. */
  const snapshotFor = (a: Act): OutboxSnapshot | null => {
    const read = readOutbox(dir, a)
    return read.ok && hashOf(a, read.snapshot) === a.sha256 ? read.snapshot : null
  }
  const outboxChanged = async (a: Act) => {
    save({ ...a, state: 'failed', reason: 'the outbox changed after it was shown' })
    updatePowers(dir, a, () => 0)
    await tell(a.issue, 'This act was not sent: its outbox changed after it was shown here. I will draft a new act, which needs its own yes.')
  }
  const dayOf = (a: Act) => a.sendingAt ?? a.results[0]?.at
  const usedToday = (adapter: string | null) => {
    const today = localDateIn(timezone, Date.parse(d.nowIso))
    return readActs().filter((a) => (adapter === null || a.adapter === adapter) && ['sending', 'sent', 'unknown'].includes(a.state) && dayOf(a) !== undefined && localDateIn(timezone, Date.parse(dayOf(a)!)) === today).length
  }

  /** The power check of one act; a trial file that cannot be read is noted once a day and the act waits. */
  const powerOf = (a: Act): 'yes' | 'no' | 'wait' => {
    const g = granted(dir, a, today)
    if (g === 'blind') {
      const key = `${resolve(dir)}|proposals/`
      if (badFileReported.get(key) !== today) {
        badFileReported.set(key, today)
        problems.push('proposals/: a file there cannot be opened (or the folder cannot be listed), so every act waits')
      }
      return 'wait'
    }
    if (g === 'wait') {
      const key = `${resolve(dir)}|proposals/${a.proposal}.md|${a.id}`
      if (badFileReported.get(key) !== today) {
        badFileReported.set(key, today)
        problems.push(`${a.id}: proposals/${a.proposal}.md cannot be read, so the act waits`)
      }
    }
    return g
  }

  /** One act's step. Returns nothing; every outcome is in the act file. */
  async function step(start: Act): Promise<void> {
    let act = start
    if (act.state === 'sending') {
      save({ ...act, state: 'unknown', reason: NEVER_AGAIN })
      return
    }
    if (!['drafted', 'waiting', 'approved'].includes(act.state)) return
    const adapter = Object.hasOwn(d.adapters, act.adapter) ? d.adapters[act.adapter] : undefined
    if (!adapter) {
      save({ ...act, state: 'failed', reason: cut(`there is no adapter called ${act.adapter}`) })
      return
    }
    const auto = !asksFirst(act)

    if (act.state === 'drafted') {
      const snapshot = snapshotFor(act)
      if (!snapshot) return outboxChanged(act)
      const proposal = readProposalsChecked(dir).proposals.find((p) => p.id === act.proposal)
      // The power before any paid call and before any issue opens.
      const power = powerOf(act)
      if (power === 'wait') return
      if (power === 'no') {
        save({ ...act, state: 'failed', reason: 'the power is no longer granted' })
        return
      }
      if (act.checkedSha !== act.sha256) {
        // An issue is opened only after a passed check, so an act with an issue and no passed check was not made by this queue.
        if (act.issue !== null) {
          save({ ...act, state: 'failed', reason: 'it has an issue but no passed check' })
          return
        }
        if (!proposal) {
          save({ ...act, state: 'failed', reason: 'its trial is gone' })
          return
        }
        // A paid call is never retried on the next tick (decided 16.6): the try is written first, 24 hours apart and three in all.
        const tries = act.checkTries ?? []
        if (tries.length >= CHECK_TRIES) {
          save({ ...act, state: 'failed', reason: 'the second reader could not read it' })
          return
        }
        const last = tries.length > 0 ? Date.parse(tries[tries.length - 1]!) : Number.NaN
        if (Number.isFinite(last) && Date.parse(d.nowIso) - last < DAY_MS) return
        const before = act
        act = save({ ...act, checkTries: [...tries, d.nowIso] })
        let review: Awaited<ReturnType<ActReader>>
        try {
          review = await d.reader({ act: before, adapter: { id: adapter.id, describe: adapter.describe }, proposal: { title: proposal.title, want: proposal.want, need: proposal.need }, files: snapshot.files })
        } catch {
          save({ ...act, state: 'failed', reason: 'the second reader could not read it' })
          return
        }
        // Null: no call was made (no budget, asleep), so it was not a try.
        if (!review) {
          save(before)
          return
        }
        if (review.verdict !== 'send') {
          save({ ...act, state: 'failed', reason: cut(`returned by the second reader: ${review.why}`) })
          return
        }
        act = save({ ...act, checkedSha: act.sha256 })
      }
      if (act.issue === null) {
        if (!proposal) {
          save({ ...act, state: 'failed', reason: 'its trial is gone' })
          return
        }
        {
          // Like the reader's tries: written first, a day apart and three in all, so a lost reply never opens issues for ever.
          const opened = act.openTries ?? []
          if (opened.length >= OPEN_TRIES) {
            save({ ...act, state: 'failed', reason: 'its issue could not be opened' })
            return
          }
          const lastOpen = opened.length > 0 ? Date.parse(opened[opened.length - 1]!) : Number.NaN
          if (Number.isFinite(lastOpen) && Date.parse(d.nowIso) - lastOpen < DAY_MS) return
          const linked = snapshot.files.some((f) => !shownInline(snapshot.files).has(f.path))
          const sha = linked ? (await d.commit(`act: outbox of ${act.id}`)).sha : null
          const body = issueBody({ act, adapter, title: proposal.title, files: snapshot.files, withoutAsking: auto, sha, repoUrl: d.repoUrl })
          if (body.length > ISSUE_BODY_MAX) {
            save({ ...act, state: 'failed', reason: 'the act is too big to show on one issue' })
            return
          }
          // The client would refuse it on every poll; the act fails once instead.
          if (bodyProblem(body) !== null) {
            save({ ...act, state: 'failed', reason: 'its issue body cannot be posted' })
            return
          }
          act = save({ ...act, openTries: [...opened, d.nowIso] })
          const { number } = await d.issues.openIssue({ kind: 'act', title: actIssueTitle(act), body })
          act = save({ ...act, issue: number })
        }
      }
      await d.issues.lockIssue(act.issue!)
      act = save({ ...act, state: auto ? 'approved' : 'waiting' })
    }

    if (act.issue === null) {
      save({ ...act, state: 'failed', reason: 'it has no issue' })
      return
    }
    if (act.checkedSha !== act.sha256) {
      save({ ...act, state: 'failed', reason: 'it has an issue but no passed check' })
      return
    }
    // One issue belongs to one act. When two acts claim the same issue, something wrote an act by hand, and neither is sent.
    if (readActs().some((a) => a.issue === act.issue && a.id !== act.id)) {
      save({ ...act, state: 'failed', reason: 'its issue belongs to another act' })
      return
    }
    const issue: ActIssue = await d.issues.readIssue(act.issue)
    if (issue.number !== act.issue) return
    const shows = issueShows(issue, act, d.owner)
    if (shows === 'no') {
      save({ ...act, state: 'failed', reason: 'its issue shows another act' })
      return
    }
    if (shows === 'unknown') return
    if (!issue.locked) await d.issues.lockIssue(act.issue)
    const answer = answerOf(issue.labels)
    if (answer === 'no') {
      save({ ...act, state: 'failed', reason: 'Roman said no' })
      updatePowers(dir, act, () => 0)
      return
    }
    const askNow = asksFirst(act)
    if (askNow && answer !== 'yes') return
    if (act.state === 'waiting') {
      // The file again before it is approved: an act changed meanwhile (failed by hand, a new hash) is left as it is now.
      const now = readActNow(dir, act.id)
      if (!now || now.state !== 'waiting' || now.sha256 !== act.sha256 || now.issue !== act.issue) return
      act = save({ ...now, state: 'approved' })
    }
    if (act.state !== 'approved') return

    const power = powerOf(act)
    if (power === 'wait') return
    if (power === 'no') {
      save({ ...act, state: 'failed', reason: 'the power is no longer granted' })
      await tell(act.issue, 'This act was not sent: its power is no longer granted.')
      return
    }
    const snapshot = snapshotFor(act)
    if (!snapshot) return outboxChanged(act)
    if (unreadable) return
    if (usedToday(act.adapter) >= Math.min(adapter.limits.perDay, FRAME_LIMITS.perDay) || usedToday(null) >= FRAME_LIMITS.perDay) return
    // The switch and the engine's stop on act tools, again, right before sending.
    if (!v5OnIn(dir)) return
    try {
      readTools(dir, { adapters: d.adapters })
    } catch {
      return
    }
    // The act file again, synchronously, right before `sending`: only an act still approved with the same hash goes on.
    const now = readActNow(dir, act.id)
    if (!now || now.state !== 'approved' || now.sha256 !== act.sha256 || now.issue !== act.issue || now.checkedSha !== act.sha256) return
    // What is sent is `now`, so `now` itself must hash to the bytes read: an act edited on disk with its sha256 left alone never sends.
    if (hashOf(now, snapshot) !== now.sha256) return outboxChanged(now)
    act = save({ ...now, state: 'sending', sendingAt: d.nowIso })
    try {
      await d.commit(`act: sending ${act.id}`)
      if (d.afterSendingCommitted) await d.afterSendingCommitted(act)
    } catch (e) {
      throw new Stop(e)
    }
    let results
    try {
      results = await adapter.send(sendableOf(act), snapshot.files, adapterKey(adapter, d.env ?? process.env))
    } catch (e) {
      if (e instanceof AdapterRefused) {
        save({ ...act, state: 'failed', reason: 'the adapter refused it before sending' })
        await tell(act.issue, 'The adapter refused this act before sending anything. Nothing more is tried for it.')
      } else {
        save({ ...act, state: 'unknown', reason: MAYBE_SENT })
        await tell(act.issue, 'The send broke off, and it may have gone out. It is never sent again.')
      }
      return
    }
    save({ ...act, state: 'sent', results: results.slice(0, 10) })
    if (askNow) updatePowers(dir, act, (n) => n + 1)
    await tell(act.issue, [text('Sent.'), blank, code(results.map((r) => `${r.place}: ${r.address}`).join('\n') || '(no addresses)')])
  }

  for (const act of readActs()) {
    try {
      await step(act)
    } catch (e) {
      // The commit of `sending` or the crash hook: the run stops, and the act stays `sending` until it is found and made `unknown`.
      if (e instanceof Stop) throw e.inner
      // Any other failure (GitHub down, the daily posting limit) leaves this act where it was; the next poll tries again.
      problems.push(`${act.id}: a step failed and is tried again on the next poll`)
    }
  }
  return { changed: [...changed], problems }
}
