import { clampText } from './decision.ts'
import { FORKLING_MARK, MERGE_WRITES, type AuthorAssociation, type IssueClient, type IssueComment, type IssueKind, type IssueLabel, type IssueState } from './issues-types.ts'

/**
 * The one issue client (decided 2, 13.2): the server talks to issues in Merge's own repo only through this, with the GitHub REST API
 * (issues, issue events and issue comments; read in GitHub's REST documentation on 8 December 2026). Lane C uses it for the ledger and acts.
 *
 * What it never does: set a label other than the kind an issue is opened with. `yes`, `no`, `later`, `kept` and `dropped` are Roman's
 * alone, and no request here can carry one (a test pins it). Everything it posts starts with `MERGE_WRITES` and carries `FORKLING_MARK`.
 * The token goes only in the `Authorization` header and never into an error.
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

const PINNED_TITLE: Record<'ledger' | 'hints', string> = { ledger: "Merge's ledger", hints: 'Hints for Merge' }
const PINNED_BODY: Record<'ledger' | 'hints', string> = {
  ledger: [
    'This is my ledger. Roman books money here, one comment each, in US dollars as received after fees:',
    '',
    '- `earned 3.50 <where> <note>`: money I earned',
    '- `gift 5.00 <note>`: a gift from Roman',
    '- `spent 4.00 <what>`: my own surplus, spent on something Roman agreed to',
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
}

/** True when `body` is fit to post for Merge: it starts with the visible line and carries the hidden mark (decided 2.4). */
export const isMarkedBody = (body: string): boolean => body.startsWith(MERGE_WRITES) && body.includes(FORKLING_MARK)

/** Builds a body Merge may post: the visible line, the text, the hidden mark. */
export const markedBody = (text: string): string => `${MERGE_WRITES}\n\n${text.trim()}\n\n${FORKLING_MARK}`

/** The comments the server may act on (decided 2.1): by the owner, and not one of the server's own. Anyone else's never leaves here. */
export const ownerComments = (issue: Pick<IssueState, 'comments'>): IssueComment[] => issue.comments.filter((c) => c.authorAssociation === 'OWNER' && !c.body.includes(FORKLING_MARK))

/** The labels the server may act on (decided 2.2): those the owner set. */
export const ownerLabels = (issue: Pick<IssueState, 'labels'>): IssueLabel[] => issue.labels.filter((l) => l.byOwner)

const ASSOCIATIONS: readonly AuthorAssociation[] = ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', 'NONE']
const association = (value: unknown): AuthorAssociation => (ASSOCIATIONS.includes(value as AuthorAssociation) ? (value as AuthorAssociation) : 'NONE')

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

interface GhIssue {
  number: number
  html_url: string
  state: string
  locked: boolean
  labels: ({ name?: string } | string)[]
  pull_request?: unknown
}
interface GhEvent {
  event: string
  actor: { login: string } | null
  label?: { name: string }
  created_at: string
}
interface GhComment {
  id: number
  author_association?: string
  created_at: string
  updated_at: string
  body?: string | null
}

export function createIssueClient(opts: IssueClientOptions): IssueClient {
  if (!REPO.test(opts.repo)) throw new Error(`"${opts.repo}" is not OWNER/NAME`)
  const fetchImpl = opts.fetch ?? fetch
  const owner = opts.repo.split('/')[0]!.toLowerCase()
  const scrub = (text: string) => text.split(opts.token).join('[token]')

  async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetchImpl(`${API}/repos/${opts.repo}${path}`, {
        method,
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
      const message = typeof (json as { message?: unknown } | null)?.message === 'string' ? (json as { message: string }).message : text
      throw new Error(`GitHub answered ${res.status}: ${scrub(clampText(message, 200))}`)
    }
    return json as T
  }

  /** Every item of a list, page by page, up to `MAX_PAGES`. */
  async function all<T>(path: string): Promise<T[]> {
    const out: T[] = []
    const sep = path.includes('?') ? '&' : '?'
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items = await api<T[]>('GET', `${path}${sep}per_page=${PAGE}&page=${page}`)
      if (!Array.isArray(items)) break
      out.push(...items)
      if (items.length < PAGE) break
    }
    return out
  }

  const checkNumber = (n: number) => {
    if (!Number.isInteger(n) || n < 1) throw new Error(`${n} is not an issue number`)
  }
  const checkBody = (body: string) => {
    if (!isMarkedBody(body)) throw new Error(`a body Merge posts starts with "${MERGE_WRITES}" and carries the mark`)
    if (body.length > MAX_ISSUE_BODY) throw new Error(`the body is ${body.length} characters, over ${MAX_ISSUE_BODY}`)
  }

  async function open(label: OpenLabel, title: string, body: string) {
    checkBody(body)
    const issue = await api<GhIssue>('POST', '/issues', { title: clampText(title.trim() || 'Untitled', MAX_TITLE), body, labels: [label] })
    return { number: issue.number, url: issue.html_url }
  }

  async function lock(n: number) {
    checkNumber(n)
    await api('PUT', `/issues/${n}/lock`)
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
      const issue = await api<GhIssue>('GET', `/issues/${n}`)
      const events = await all<GhEvent>(`/issues/${n}/events`)
      const ghComments = await all<GhComment>(`/issues/${n}/comments`)
      const names = issue.labels.map((l) => (typeof l === 'string' ? l : (l.name ?? ''))).filter((name) => name !== '')
      // Who set each label now on the issue: the last `labeled` event for that name. A label with no event (it cannot happen on GitHub,
      // but a fake can) counts as set by nobody, so never by the owner.
      const labels = names.map((name): IssueLabel => {
        const set = events.filter((e) => e.event === 'labeled' && e.label?.name === name).at(-1)
        const by = set?.actor?.login ?? ''
        return { name, by, byOwner: by !== '' && by.toLowerCase() === owner, at: set?.created_at ?? '' }
      })
      const comments = ghComments.map((c): IssueComment => ({ id: c.id, authorAssociation: association(c.author_association), at: c.created_at, updatedAt: c.updated_at, body: c.body ?? '' }))
      return { number: issue.number, open: issue.state === 'open', locked: issue.locked === true, labels, comments }
    },
    async comment(n, body) {
      checkNumber(n)
      checkBody(body)
      const made = await api<{ id: number }>('POST', `/issues/${n}/comments`, { body })
      return { id: made.id }
    },
    async pinned(which) {
      // The open issue that carries the label, oldest first; a pull request is an issue to this endpoint and is left out. A stranger
      // cannot set a label (only people with push access can), so the label is enough to find it.
      const found = (await all<GhIssue>(`/issues?state=open&labels=${which}&sort=created&direction=asc`)).filter((i) => i.pull_request === undefined)
      if (found.length > 0) return { number: found[0]!.number }
      const made = await open(which, PINNED_TITLE[which], markedBody(PINNED_BODY[which]))
      await lock(made.number)
      return { number: made.number }
    },
  }
}
