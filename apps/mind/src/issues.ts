import { z } from 'zod'
import { clampText } from './decision.ts'
import { FORKLING_MARK, MERGE_WRITES, type AnswerLabel, type AuthorAssociation, type IssueClient, type IssueComment, type IssueKind, type IssueLabel, type IssueState } from './issues-types.ts'

/**
 * The one issue client (decided 2, 13.2): the server talks to issues in Merge's own repo only through this, with the GitHub REST API
 * (issues, issue events and issue comments; read in GitHub's REST documentation on 8 December 2026, and its pages on rate limits, on
 * listing and updating issues, and on quoting text). Lane C uses it for the ledger and acts.
 *
 * What it never does:
 * - set a label other than the kind an issue is opened with (`yes`, `no`, `later`, `kept` and `dropped` are Roman's alone);
 * - post text that is not marked (decided 2.4), that could notify a person (`@login`) or cross-reference another repo
 *   (`owner/repo#n`), or that could hide part of itself (`<`, `>` other than the marks);
 * - post more than 10 issues or 40 comments in one local day (Europe/Stockholm);
 * - follow a redirect, or call GitHub again while it has asked to wait (403 or 429 with `retry-after` or a reset time);
 * - put the token anywhere but the `Authorization` header.
 * Everything it reads is checked with Zod; an answer that does not fit throws, which a caller treats as "no answer yet".
 */

/** Labels the client may put on an issue it opens: the kind, or a pinned issue's name. */
type OpenLabel = IssueKind | 'ledger' | 'hints'

const API = 'https://api.github.com'
const MAX_TITLE = 120
/** GitHub takes 65,536 characters in a body; this leaves room. */
export const MAX_ISSUE_BODY = 60_000
const PAGE = 100
/** At most this many pages of events or comments are read (10,000 each), so a runaway issue cannot hold the loop. */
const MAX_PAGES = 100
/** The most the client posts in one local day (the safety review of the issue client). */
export const POST_LIMITS = { issues: 10, comments: 40 } as const
const LIMIT_TZ = 'Europe/Stockholm'
const ANSWER_LABELS: readonly AnswerLabel[] = ['yes', 'no', 'later', 'kept', 'dropped']

const PINNED_TITLE: Record<'ledger' | 'hints', string> = { ledger: "Merge's ledger", hints: 'Hints for Merge' }
const PINNED_BODY: Record<'ledger' | 'hints', string> = {
  ledger: [
    'This is my ledger. Roman books money here, one comment each, in US dollars as received after fees:',
    '',
    '- `earned 3.50 WHERE NOTE`: money I earned',
    '- `gift 5.00 NOTE`: a gift from Roman',
    '- `spent 4.00 WHAT`: my own surplus, spent on something Roman agreed to',
    '',
    'I answer each booked comment with what I booked. Comments by anyone but the owner are ignored.',
  ].join('\n'),
  hints: [
    'Roman writes a hint here when he has one: an idea, a doubt, something he noticed, in a sentence or two.',
    '',
    'A hint is information, not an order. I weigh it and answer each one here within three days: what I checked and what I will do, or why not. Comments by anyone but the owner are ignored.',
  ].join('\n'),
}

export interface IssueClientOptions {
  token: string
  /** `OWNER/NAME` of the forkling's own repo. Its owner is the only person whose labels and comments count. */
  repo: string
  fetch?: typeof fetch
  /** The loop's clock, for the day's post counts and for waiting out a rate limit. `Date.now` when absent. */
  clock?: () => number
}

const ZWJ = '\u200d'

/** Characters that change how text reads without being seen: bidi controls, zero-width characters, line and paragraph separators. */
const isInvisible = (c: number) =>
  (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0x2028 || c === 0x2029 || c === 0xfeff || c === 0x061c || c === 0x180e || c === 0x00ad

/**
 * Shows every invisible character as `<U+XXXX>`, so what Roman reads is what is there (the one helper, shared with lane C's act issues).
 */
export function showInvisible(text: string): string {
  let out = ''
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    out += isInvisible(c) ? `<U+${c.toString(16).toUpperCase().padStart(4, '0')}>` : ch
  }
  return out
}

/** GitHub links that leave a cross-reference on the issue, pull request, commit or discussion they point at. */
const GITHUB_REF_URL = /github\.com\/(?=[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:issues|pull|pulls|commit|commits|discussions)\b)/gi

/**
 * Makes text safe to post (the safety reviews of the issue client and the queue):
 * - invisible characters are shown as `<U+XXXX>`;
 * - every `&` is escaped first, so no character reference (`&#x40;`) can bring a mention back;
 * - `<` and `>` become entities, so nothing can open a hidden comment or a tag;
 * - `@login` gets a zero-width joiner after the `@`, so nobody is notified;
 * - `owner/repo#n`, `GH-n` and a GitHub issue, pull request, commit or discussion URL get one, so no cross-reference is left elsewhere;
 * - a line that would open a code fence gets a backslash, so text can never fence what follows it.
 * Letters, digits, spaces, `.`, `:` and backticks are left byte for byte.
 */
export function defangPosted(text: string): string {
  return showInvisible(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/@(?=[A-Za-z0-9])/g, `@${ZWJ}`)
    .replace(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(?=\d)/g, `$1#${ZWJ}`)
    .replace(/\bGH-(?=\d)/gi, (m) => `${m}${ZWJ}`)
    .replace(GITHUB_REF_URL, `github.com/${ZWJ}`)
    .replace(/^( {0,3})(`{3,}|~{3,})/gm, '$1\\$2')
}

/** One piece of a body: `text` is defanged and shown as Markdown; `code` is shown raw in a fenced block it cannot close. */
export type BodyPart = { text: string } | { code: string }

/** A fenced block its content cannot close: a fence longer than the longest backtick run inside, on its own lines. */
function fenced(content: string): string {
  const shown = showInvisible(content)
  const longest = Math.max(0, ...(shown.match(/`+/g) ?? []).map((r) => r.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}text\n${shown}\n${fence}`
}

const MARKER = /^[a-z]+:[a-z0-9:-]{1,80}$/

/**
 * The one way to build a body Merge posts: the visible line, a blank line, the parts one after another (a `text` part's first line is
 * line 3, changed only by the defang), a blank line, the hidden mark, and an optional hidden marker (`proposal:<id>:<hash>`,
 * `re:<comment id>-<epoch ms>`).
 */
export function bodyOf(parts: readonly BodyPart[], marker?: string): string {
  const shown = parts.map((p) => ('code' in p ? fenced(p.code) : defangPosted(p.text)))
  const extra = marker && MARKER.test(marker) ? `\n<!-- forkling ${marker} -->` : ''
  return `${MERGE_WRITES}\n\n${shown.join('\n')}\n\n${FORKLING_MARK}${extra}`
}

/** A body of one text: `bodyOf([{ text }])`. */
export function markedBody(text: string, marker?: string): string {
  return bodyOf([{ text: text.trim() }], marker)
}

/** The hidden markers code may add: the mark, and `<!-- forkling <kind>:<id> -->`. */
const HIDDEN = /<!-- forkling(?: [a-z]+:[a-z0-9:-]{1,80})? -->/g
/** Something that would notify a person or point into another repo. */
const LIVE_MENTION = /@[A-Za-z0-9]|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d|\bGH-\d|github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:issues|pull|pulls|commit|commits|discussions)\b/i

/** True when `body` starts with the visible line and carries the hidden mark (decided 2.4). */
export const isMarkedBody = (body: string): boolean => body.startsWith(MERGE_WRITES) && body.includes(FORKLING_MARK)

/** The hidden marker in a body, or null. */
export function bodyMarker(body: string): string | null {
  return /<!-- forkling ([a-z]+:[a-z0-9:-]{1,80}) -->/.exec(body)?.[1] ?? null
}

/**
 * The text of a body outside its fenced blocks, as CommonMark reads fences: an opening line of 3 or more backticks or tildes (up to 3
 * spaces in), closed by a line of at least as many of the same character. What is inside a fence is inert on GitHub. An unclosed fence
 * is a problem: it would swallow the mark.
 */
function outsideFences(body: string): { text: string; unclosed: boolean } {
  const out: string[] = []
  let fence: { ch: string; n: number } | null = null
  for (const line of body.split('\n')) {
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence.ch}{${fence.n},}[ \\t]*$`)
      if (close.test(line)) fence = null
      continue
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (open && !(open[1]![0] === '`' && open[2]!.includes('`'))) {
      fence = { ch: open[1]![0]!, n: open[1]!.length }
      continue
    }
    out.push(line)
  }
  return { text: out.join('\n'), unclosed: fence !== null }
}

/** A zero-width joiner the defang put in (after `@`, `#`, `GH-` or `github.com/`); any other invisible character is a problem. */
const ALLOWED_ZWJ = /(?<=@|#|GH-|github\.com\/)\u200d/gi

/**
 * Why a body may not be posted, or null when it may. It checks the body as `bodyOf` builds it: the visible line first and the mark
 * last; outside fenced blocks, nothing that could hide text (`<`, `>` other than the hidden markers), refer to anyone or anything
 * elsewhere, or bring a character back by reference (`&` other than `&amp;`, `&lt;`, `&gt;`), and no invisible character except the
 * defang's own joiners; fenced blocks closed.
 */
export function bodyProblem(body: string): string | null {
  if (!isMarkedBody(body)) return `a body Merge posts starts with "${MERGE_WRITES}" and carries the mark`
  if (body.length > MAX_ISSUE_BODY) return `the body is ${body.length} characters, over ${MAX_ISSUE_BODY}`
  const { text, unclosed } = outsideFences(body)
  if (unclosed) return 'the body has a fenced block that is never closed (build it with bodyOf)'
  const visible = text.replace(HIDDEN, '')
  if (/[<>]/.test(visible)) return 'the body has "<" or ">" outside the marks and fences (build it with bodyOf)'
  if (/&(?!amp;|lt;|gt;)/.test(visible)) return 'the body has a character reference (build it with bodyOf)'
  if (LIVE_MENTION.test(visible)) return 'the body would notify someone or point into another repo (build it with bodyOf)'
  for (const ch of visible.replace(ALLOWED_ZWJ, '')) if (isInvisible(ch.codePointAt(0)!)) return 'the body has an invisible character (build it with bodyOf)'
  return null
}

/**
 * The comments the server may act on (decided 2.1): by the owner, not one of the server's own (the mark, or the visible line), with
 * every quoted line (`>`) taken out, because GitHub's "Quote reply" copies Merge's visible words without the hidden mark. A comment
 * left empty is dropped. Anyone else's never leaves here.
 */
export const ownerComments = (issue: Pick<IssueState, 'comments'>): IssueComment[] =>
  issue.comments
    .filter((c) => c.authorAssociation === 'OWNER' && !c.body.includes(FORKLING_MARK) && !c.body.includes(MERGE_WRITES))
    .map((c) => ({ ...c, body: unquoted(c.body) }))
    .filter((c) => c.body !== '')

/** A comment's own words: every line that starts with `>` (a quote) taken out. */
export const unquoted = (body: string): string =>
  body
    .replace(/\r\n/g, '\n')
    .split('\n')
    // A quote, also one inside a list item (`- > text`, `1. > text`).
    .filter((l) => !/^\s*(?:(?:[-*+]|\d+[.)])\s+)*>/.test(l))
    .join('\n')
    .trim()

/** The labels the server may act on (decided 2.2): those the owner set. */
export const ownerLabels = (issue: Pick<IssueState, 'labels'>): IssueLabel[] => issue.labels.filter((l) => l.byOwner)

const ASSOCIATIONS: readonly AuthorAssociation[] = ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', 'NONE']
const association = (value: unknown): AuthorAssociation => (ASSOCIATIONS.includes(value as AuthorAssociation) ? (value as AuthorAssociation) : 'NONE')

const NAME = /^[A-Za-z0-9_.-]{1,100}$/
const validRepo = (repo: string) => {
  const parts = repo.split('/')
  return parts.length === 2 && parts.every((p) => NAME.test(p) && p !== '.' && p !== '..')
}

const GhLabel = z.union([z.string(), z.object({ name: z.string() }).passthrough()])
const GhIssue = z
  .object({
    number: z.number().int().positive(),
    html_url: z.string(),
    state: z.enum(['open', 'closed']),
    locked: z.boolean(),
    labels: z.array(GhLabel),
    author_association: z.string().optional(),
    user: z.object({ login: z.string() }).passthrough().nullable().optional(),
    body: z.string().nullable().optional(),
    pull_request: z.unknown().optional(),
    created_at: z.string().optional(),
  })
  .passthrough()
type GhIssue = z.infer<typeof GhIssue>
const GhEvent = z
  .object({
    event: z.string(),
    actor: z.object({ login: z.string() }).passthrough().nullable(),
    label: z.object({ name: z.string() }).passthrough().optional(),
    created_at: z.string(),
  })
  .passthrough()
const GhComment = z
  .object({
    id: z.number().int().positive(),
    user: z.object({ login: z.string() }).passthrough().nullable().optional(),
    author_association: z.string().optional(),
    created_at: z.string(),
    updated_at: z.string(),
    body: z.string().nullable().optional(),
  })
  .passthrough()
const GhMade = z.object({ id: z.number().int().positive() }).passthrough()

const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: LIMIT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

/** The start of the local day (Europe/Stockholm) that holds `ms`, in epoch milliseconds. */
export function localMidnight(ms: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: LIMIT_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  )
  const wall = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!)
  const offset = wall - Math.floor(ms / 1000) * 1000
  return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!) - offset
}

/** The day's posting limit is reached: the post was not made. A caller treats it as "not posted yet", never as an answer. */
export class PostingLimitReached extends Error {
  constructor(what: 'issues' | 'comments') {
    super(`the day's limit of ${POST_LIMITS[what]} ${what} is reached`)
    this.name = 'PostingLimitReached'
  }
}

/** Every request gives up after this long, so a hung connection cannot hold the loop. */
const REQUEST_TIMEOUT_MS = 30_000

export function createIssueClient(opts: IssueClientOptions): IssueClient {
  if (!validRepo(opts.repo)) throw new Error(`"${opts.repo}" is not OWNER/NAME`)
  const fetchImpl = opts.fetch ?? fetch
  const clock = opts.clock ?? Date.now
  const owner = opts.repo.split('/')[0]!.toLowerCase()
  const scrub = (text: string) => text.split(opts.token).join('[token]')
  /** Until when GitHub asked to wait (ms), or 0. */
  let waitUntil = 0
  /** Rate limits in a row with no time given: the wait doubles from a minute, up to an hour (GitHub's REST docs). */
  let strikes = 0
  /**
   * The day's posts. On the first post of each local day the count is rebuilt from GitHub (the owner's marked issues and comments
   * made since local midnight), so a restart forgets nothing; after that each post is counted before its request.
   */
  const posted = { day: '', issues: 0, comments: 0 }
  const isOwner = (login: string | undefined | null) => !!login && login.toLowerCase() === owner
  async function spend(what: 'issues' | 'comments'): Promise<void> {
    const now = clock()
    if (now < waitUntil) throw new Error(`GitHub asked to wait until ${new Date(waitUntil).toISOString()}`)
    const day = localDay(now)
    if (posted.day !== day) {
      const since = localMidnight(now)
      const sinceIso = new Date(since).toISOString()
      const made = (at: string | undefined) => !!at && Date.parse(at) >= since
      const issues = (await all(`/issues?state=all&sort=created&direction=desc&since=${encodeURIComponent(sinceIso)}`, GhIssue)).filter(
        (i) => i.pull_request === undefined && made(i.created_at) && isOwner(i.user?.login) && isMarkedBody(i.body ?? ''),
      ).length
      const comments = (await all(`/issues/comments?since=${encodeURIComponent(sinceIso)}`, GhComment)).filter(
        (c) => made(c.created_at) && isOwner(c.user?.login) && isMarkedBody(c.body ?? ''),
      ).length
      Object.assign(posted, { day, issues, comments })
    }
    if (posted[what] >= POST_LIMITS[what]) throw new PostingLimitReached(what)
    posted[what]++
  }

  async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const now = clock()
    if (now < waitUntil) throw new Error(`GitHub asked to wait until ${new Date(waitUntil).toISOString()}`)
    let res: Response
    try {
      res = await fetchImpl(`${API}/repos/${opts.repo}${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${opts.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'forkling-mind',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        // A lock with no reason must send an empty body (Content-Length 0), as the documentation asks.
        ...(body === undefined ? (method === 'PUT' ? { body: '' } : {}) : { body: JSON.stringify(body) }),
      })
    } catch (e) {
      throw new Error(`GitHub could not be reached: ${scrub(e instanceof Error ? e.message : String(e))}`)
    }
    const text = await res.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    if (!res.ok) {
      // Rate limits (GitHub's REST docs): 403 or 429; `retry-after` in seconds, else `x-ratelimit-reset` in UTC epoch seconds when
      // nothing remains; a secondary limit with neither means at least a minute.
      if (res.status === 403 || res.status === 429) {
        const retry = Number(res.headers.get('retry-after'))
        const reset = Number(res.headers.get('x-ratelimit-reset'))
        const remaining = res.headers.get('x-ratelimit-remaining')
        if (Number.isFinite(retry) && retry > 0) waitUntil = now + retry * 1000
        else if (remaining === '0' && Number.isFinite(reset) && reset > 0) waitUntil = Math.max(now, reset * 1000)
        else if (res.status === 429 || /rate limit/i.test(text)) {
          waitUntil = now + Math.min(60 * 60_000, 60_000 * 2 ** strikes)
          strikes++
        }
      }
      const message = typeof (json as { message?: unknown } | null)?.message === 'string' ? (json as { message: string }).message : text
      throw new Error(`GitHub answered ${res.status}: ${scrub(clampText(message, 200))}`)
    }
    strikes = 0
    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new Error(`GitHub's answer to ${method} ${path.split('?')[0]} did not fit: ${clampText(parsed.error.issues[0]?.message ?? 'unknown', 120)}`)
    return parsed.data
  }

  /** Every item of a list, page by page. Past `MAX_PAGES` it throws: a list read in part is never taken as the whole. */
  async function all<T>(path: string, item: z.ZodType<T>): Promise<T[]> {
    const out: T[] = []
    const sep = path.includes('?') ? '&' : '?'
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items = await api('GET', `${path}${sep}per_page=${PAGE}&page=${page}`, z.array(item))
      out.push(...items)
      if (items.length < PAGE) return out
    }
    throw new Error(`${path.split('?')[0]} has more than ${MAX_PAGES * PAGE} items; it is not read in part`)
  }

  const checkNumber = (n: number) => {
    if (!Number.isInteger(n) || n < 1) throw new Error(`${n} is not an issue number`)
  }
  const checkBody = (body: string) => {
    const problem = bodyProblem(body)
    if (problem) throw new Error(problem)
  }

  async function open(label: OpenLabel, title: string, body: string) {
    checkBody(body)
    const safeTitle = clampText(defangPosted(title.trim()) || 'Untitled', MAX_TITLE)
    await spend('issues')
    const issue = await api('POST', '/issues', GhIssue, { title: safeTitle, body, labels: [label] })
    return { number: issue.number, url: issue.html_url }
  }

  const pinning = new Map<'ledger' | 'hints', Promise<{ number: number }>>()

  async function lock(n: number) {
    checkNumber(n)
    await api('PUT', `/issues/${n}/lock`, z.unknown())
  }

  return {
    openIssue: async ({ kind, title, body }) => {
      // The type allows only the kinds; this holds at run time too, so an answer label can never ride in as a kind.
      if (kind !== 'proposal' && kind !== 'act') throw new Error(`"${String(kind)}" is not an issue kind`)
      return open(kind, title, body)
    },
    lockIssue: lock,
    async readIssue(n) {
      checkNumber(n)
      const issue = await api('GET', `/issues/${n}`, GhIssue)
      if (issue.pull_request !== undefined) throw new Error(`#${n} is a pull request, not an issue`)
      const events = await all(`/issues/${n}/events`, GhEvent)
      const ghComments = await all(`/issues/${n}/comments`, GhComment)
      const names = issue.labels.map((l) => (typeof l === 'string' ? l : l.name)).filter((name) => name !== '')
      // Who set each label: replay `labeled` and `unlabeled` in order. The label stands as the last `labeled` left it.
      const replay = new Map<string, { by: string; at: string }>()
      for (const e of [...events].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
        const name = e.label?.name
        if (!name) continue
        if (e.event === 'labeled') replay.set(name, { by: e.actor?.login ?? '', at: e.created_at })
        else if (e.event === 'unlabeled') replay.delete(name)
      }
      // The replay must agree with the issue's own list: every replayed label is on it, and every answer label on it was replayed.
      // Otherwise the events are not complete yet, and nothing is read as an answer.
      for (const name of replay.keys()) if (ANSWER_LABELS.includes(name as AnswerLabel) && !names.includes(name)) throw new Error(`#${n}: the label "${name}" is in the events but not on the issue`)
      for (const name of names) if (ANSWER_LABELS.includes(name as AnswerLabel) && !replay.has(name)) throw new Error(`#${n}: the label "${name}" has no event yet`)
      const labels = names.map((name): IssueLabel => {
        const set = replay.get(name)
        const by = set?.by ?? ''
        return { name, by, byOwner: by !== '' && by.toLowerCase() === owner, at: set?.at ?? '' }
      })
      const comments = ghComments.map((c): IssueComment => ({ id: c.id, authorAssociation: association(c.author_association), at: c.created_at, updatedAt: c.updated_at, body: c.body ?? '' }))
      // The author's login and the body exactly as GitHub gives them now (undefined when missing): lane C's acts and the queue check both.
      return {
        number: issue.number,
        open: issue.state === 'open',
        locked: issue.locked,
        ...(issue.user?.login ? { author: issue.user.login } : {}),
        authorIsOwner: isOwner(issue.user?.login) && issue.author_association === 'OWNER',
        ...(typeof issue.body === 'string' ? { body: issue.body } : {}),
        labels,
        comments,
      }
    },
    async comment(n, body) {
      checkNumber(n)
      checkBody(body)
      await spend('comments')
      const made = await api('POST', `/issues/${n}/comments`, GhMade, { body })
      return { id: made.id }
    },
    async findByMarker(kind, marker) {
      if (kind !== 'proposal' && kind !== 'act') throw new Error(`"${String(kind)}" is not an issue kind`)
      const found = (await all(`/issues?state=all&labels=${encodeURIComponent(kind)}&sort=created&direction=asc`, GhIssue)).find(
        (i: GhIssue) =>
          i.pull_request === undefined && i.author_association === 'OWNER' && isOwner(i.user?.login) && isMarkedBody(i.body ?? '') && bodyMarker(i.body ?? '') === marker,
      )
      return found ? { number: found.number, open: found.state === 'open' } : null
    },
    pinned(which) {
      if (which !== 'ledger' && which !== 'hints') return Promise.reject(new Error(`"${String(which)}" is not a pinned issue`))
      // One lookup at a time per pinned issue, so two callers can never both open one.
      const running = pinning.get(which)
      if (running) return running
      const p = findPinned(which).finally(() => pinning.delete(which))
      pinning.set(which, p)
      return p
    },
  }

  async function findPinned(which: 'ledger' | 'hints'): Promise<{ number: number }> {
    {
      // Every issue with the label, open or closed, oldest first (decided 2.6). Adopted only when the owner opened it and its body is
      // marked: a closed ledger read as "no ledger" would zero the booked money, so a second one is never opened while one exists.
      const found = (await all(`/issues?state=all&labels=${encodeURIComponent(which)}&sort=created&direction=asc`, GhIssue)).filter(
        (i: GhIssue) => i.pull_request === undefined && i.author_association === 'OWNER' && isOwner(i.user?.login) && isMarkedBody(i.body ?? ''),
      )
      const issue = found[0]
      if (issue) {
        if (issue.state === 'closed') await api('PATCH', `/issues/${issue.number}`, GhIssue, { state: 'open' })
        if (!issue.locked) await lock(issue.number)
        return { number: issue.number }
      }
      const made = await open(which, PINNED_TITLE[which], markedBody(PINNED_BODY[which]))
      await lock(made.number)
      return { number: made.number }
    }
  }
}
