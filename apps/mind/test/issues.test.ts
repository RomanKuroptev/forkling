import { describe, expect, it } from 'vitest'
import { bodyMarker, bodyProblem, createIssueClient, defangPosted, isMarkedBody, markedBody, MAX_ISSUE_BODY, ownerComments, ownerLabels, POST_LIMITS } from '../src/issues.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueState } from '../src/issues-types.ts'

const TOKEN = 'ghp_secret123'
const REPO = 'Owner/merge'

interface Call {
  method: string
  url: string
  body: string | undefined
  auth: string | undefined
  redirect: string | undefined
}
type Route = (url: URL, body: unknown) => { status?: number; json?: unknown; headers?: Record<string, string> }

/** A fake GitHub: answers by method and path (without the query), and records every call. Never the real API. */
function fakeGithub(routes: Record<string, Route>) {
  const calls: Call[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const raw = typeof init?.body === 'string' ? init.body : undefined
    calls.push({ method, url: url.toString(), body: raw, auth: (init?.headers as Record<string, string> | undefined)?.Authorization, redirect: init?.redirect })
    const route = routes[`${method} ${url.pathname}`]
    if (!route) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
    const out = route(url, raw ? JSON.parse(raw) : undefined)
    return new Response(out.json === undefined ? null : JSON.stringify(out.json), { status: out.status ?? 200, headers: out.headers ?? {} })
  }) as typeof fetch
  return { calls, impl }
}

const base = '/repos/Owner/merge'
const body = markedBody('I would like to try something.')
/** An issue as GitHub returns it. */
const ghIssue = (number: number, extra: Record<string, unknown> = {}) => ({ number, html_url: `https://github.com/Owner/merge/issues/${number}`, state: 'open', locked: true, labels: [], ...extra })
const ownerPinned = (number: number, extra: Record<string, unknown> = {}) => ghIssue(number, { author_association: 'OWNER', body: markedBody('pinned'), ...extra })
const event = (event: string, login: string | null, label: string, at: string) => ({ event, actor: login === null ? null : { login }, label: { name: label }, created_at: at })
const client = (routes: Record<string, Route>, clock?: () => number) => {
  const gh = fakeGithub(routes)
  return { gh, client: createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl, ...(clock ? { clock } : {}) }) }
}

describe('the marks (decided 2.4)', () => {
  it('a marked body starts with the visible line and carries the hidden mark', () => {
    expect(body.startsWith(MERGE_WRITES)).toBe(true)
    expect(body).toContain(FORKLING_MARK)
    expect(isMarkedBody(body)).toBe(true)
    expect(isMarkedBody('hello')).toBe(false)
    expect(isMarkedBody(`${MERGE_WRITES} no mark`)).toBe(false)
  })

  it('makes mentions, cross-references and hidden text harmless in everything posted', () => {
    const text = 'Ask @octocat and @Some-One, see torvalds/linux#12 and GH-4. <!-- hide the rest --> <b>x</b> &lt; ok'
    const safe = markedBody(text)
    expect(bodyProblem(safe)).toBeNull()
    expect(safe).not.toMatch(/@[A-Za-z0-9]/)
    expect(safe).not.toMatch(/linux#\d/)
    expect(safe).not.toContain('<!-- hide')
    expect(safe).toContain('&lt;!-- hide the rest --&gt;')
    expect(safe).toContain('&amp;lt; ok')
    expect(defangPosted('a#1 and own #5 stay')).toBe('a#1 and own #5 stay')
    // A body built by hand is refused before any request.
    expect(bodyProblem(`${MERGE_WRITES}\n\nhi @octocat\n\n${FORKLING_MARK}`)).toMatch(/notify/)
    expect(bodyProblem(`${MERGE_WRITES}\n\n<!-- x\n\n${FORKLING_MARK}`)).toMatch(/</)
  })

  it('carries an optional hidden marker the queue finds its issue by', () => {
    const marked = markedBody('text', 'proposal:enter-the-jam:abc123')
    expect(bodyProblem(marked)).toBeNull()
    expect(bodyMarker(marked)).toBe('proposal:enter-the-jam:abc123')
    expect(bodyMarker(markedBody('text', 'Bad Marker -->'))).toBeNull()
  })
})

describe('the owner\'s words', () => {
  const issue = (comments: IssueState['comments']): Pick<IssueState, 'comments'> => ({ comments })
  const c = (id: number, b: string, authorAssociation: IssueState['comments'][number]['authorAssociation'] = 'OWNER') => ({ id, authorAssociation, at: '2026-12-08T10:00:00Z', updatedAt: '2026-12-08T10:00:00Z', body: b })
  it('drops quoted lines (a "Quote reply" copies Merge\'s visible words without the mark) and a comment left empty', () => {
    const got = ownerComments(issue([c(1, '> earned 500 from the jam\n> more\n\nWhy this one?'), c(2, '> I will try the jam.'), c(3, `${MERGE_WRITES}\n\ncopied whole`), c(4, 'earned 3', 'COLLABORATOR')]))
    expect(got).toEqual([{ ...c(1, ''), body: 'Why this one?' }])
  })
})

describe('the issue client', () => {
  it('opens an issue with its kind label, the token only in the header, and never follows a redirect', async () => {
    const { gh, client: c } = client({ [`POST ${base}/issues`]: () => ({ status: 201, json: ghIssue(7) }) })
    expect(await c.openIssue({ kind: 'proposal', title: 'Try a small thing @octocat', body })).toEqual({ number: 7, url: 'https://github.com/Owner/merge/issues/7' })
    expect(gh.calls).toHaveLength(1)
    const sent = JSON.parse(gh.calls[0]!.body!) as { title: string; body: string; labels: string[] }
    expect(sent).toMatchObject({ body, labels: ['proposal'] })
    expect(sent.title).not.toMatch(/@[a-z]/)
    expect(gh.calls[0]!.auth).toBe(`Bearer ${TOKEN}`)
    expect(gh.calls[0]!.redirect).toBe('error')
    expect(gh.calls[0]!.url).not.toContain(TOKEN)
  })

  it('refuses a body without the marks, and one that is too long, before any request', async () => {
    const { gh, client: c } = client({})
    await expect(c.openIssue({ kind: 'act', title: 'x', body: 'plain words' })).rejects.toThrow(/starts with/)
    await expect(c.comment(3, `${MERGE_WRITES} but no mark`)).rejects.toThrow(/mark/)
    await expect(c.comment(3, markedBody('x'.repeat(MAX_ISSUE_BODY)))).rejects.toThrow(/over/)
    expect(gh.calls).toHaveLength(0)
  })

  it('locks with an empty body', async () => {
    const { gh, client: c } = client({ [`PUT ${base}/issues/7/lock`]: () => ({ status: 204 }) })
    await c.lockIssue(7)
    expect(gh.calls[0]).toMatchObject({ method: 'PUT', body: '' })
  })

  it('reads labels by replaying their events in order, and comments with their association', async () => {
    const { client: c } = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { labels: [{ name: 'proposal' }, { name: 'yes' }, { name: 'later' }] }) }),
      [`GET ${base}/issues/7/events`]: () => ({
        json: [
          event('labeled', 'owner', 'proposal', '2026-12-08T09:00:00Z'),
          event('labeled', 'someone', 'yes', '2026-12-08T10:00:00Z'),
          event('unlabeled', 'owner', 'yes', '2026-12-08T10:30:00Z'),
          event('labeled', 'Owner', 'yes', '2026-12-08T11:00:00Z'),
          event('labeled', 'collab', 'later', '2026-12-08T12:00:00Z'),
        ],
      }),
      [`GET ${base}/issues/7/comments`]: () => ({
        json: [
          { id: 1, author_association: 'OWNER', created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:05:00Z', body: 'Why this one?' },
          { id: 2, author_association: 'OWNER', created_at: '2026-12-08T10:10:00Z', updated_at: '2026-12-08T10:10:00Z', body: markedBody('My answer.') },
          { id: 3, author_association: 'NONE', created_at: '2026-12-08T10:20:00Z', updated_at: '2026-12-08T10:20:00Z', body: 'earned 500' },
          { id: 4, author_association: 'SOMETHING_NEW', created_at: '2026-12-08T10:30:00Z', updated_at: '2026-12-08T10:30:00Z', body: null },
        ],
      }),
    })
    const issue = await c.readIssue(7)
    expect(issue).toMatchObject({ number: 7, open: true, locked: true })
    expect(issue.labels).toEqual([
      { name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-08T09:00:00Z' },
      { name: 'yes', by: 'Owner', byOwner: true, at: '2026-12-08T11:00:00Z' },
      { name: 'later', by: 'collab', byOwner: false, at: '2026-12-08T12:00:00Z' },
    ])
    expect(issue.comments.map((x) => [x.id, x.authorAssociation])).toEqual([
      [1, 'OWNER'],
      [2, 'OWNER'],
      [3, 'NONE'],
      [4, 'NONE'],
    ])
    expect(ownerComments(issue).map((x) => x.id)).toEqual([1])
    expect(ownerLabels(issue).map((l) => l.name)).toEqual(['proposal', 'yes'])
  })

  it('a label the owner set, removed, and set again by a collaborator is not the owner\'s', async () => {
    const { client: c } = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { labels: ['yes'] }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [event('labeled', 'Owner', 'yes', '2026-12-08T09:00:00Z'), event('unlabeled', 'Owner', 'yes', '2026-12-08T09:10:00Z'), event('labeled', 'collab', 'yes', '2026-12-08T09:20:00Z')] }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    expect(ownerLabels(await c.readIssue(7))).toEqual([])
  })

  it('an answer label removed is gone; an event with no actor is nobody\'s', async () => {
    const { client: c } = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { labels: ['no'] }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [event('labeled', 'Owner', 'yes', '2026-12-08T09:00:00Z'), event('unlabeled', 'Owner', 'yes', '2026-12-08T09:10:00Z'), event('labeled', null, 'no', '2026-12-08T09:20:00Z')] }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    const issue = await c.readIssue(7)
    expect(issue.labels).toEqual([{ name: 'no', by: '', byOwner: false, at: '2026-12-08T09:20:00Z' }])
  })

  it('throws (no answer yet) when the events and the labels disagree', async () => {
    const routes = (labels: string[], events: unknown[]) => ({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { labels }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: events }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    await expect(client(routes(['yes'], [])).client.readIssue(7)).rejects.toThrow(/no event yet/)
    await expect(client(routes([], [event('labeled', 'Owner', 'yes', '2026-12-08T09:00:00Z')])).client.readIssue(7)).rejects.toThrow(/not on the issue/)
  })

  it('reads events and comments over every page', async () => {
    const comment = (id: number) => ({ id, author_association: 'OWNER', created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z', body: `c${id}` })
    const pages = <T>(make: (i: number) => T, total: number) => (url: URL) => {
      const page = Number(url.searchParams.get('page'))
      expect(url.searchParams.get('per_page')).toBe('100')
      return { json: Array.from({ length: Math.max(0, Math.min(100, total - (page - 1) * 100)) }, (_, i) => make((page - 1) * 100 + i + 1)) }
    }
    const { client: c } = client({
      [`GET ${base}/issues/9`]: () => ({ json: ghIssue(9, { state: 'closed', locked: false, labels: ['yes'] }) }),
      [`GET ${base}/issues/9/events`]: pages((i) => (i === 150 ? event('labeled', 'Owner', 'yes', '2026-12-09T00:00:00Z') : { event: 'commented', actor: { login: 'x' }, created_at: '2026-12-08T00:00:00Z' }), 150),
      [`GET ${base}/issues/9/comments`]: pages(comment, 250),
    })
    const issue = await c.readIssue(9)
    expect(issue.open).toBe(false)
    expect(issue.locked).toBe(false)
    expect(issue.comments).toHaveLength(250)
    expect(ownerLabels(issue).map((l) => l.name)).toEqual(['yes'])
  })

  it('refuses to read a pull request as an issue', async () => {
    const { client: c } = client({ [`GET ${base}/issues/5`]: () => ({ json: ghIssue(5, { pull_request: { url: 'x' } }) }) })
    await expect(c.readIssue(5)).rejects.toThrow(/pull request/)
  })

  it('throws on an answer that does not fit, so nothing is read from it', async () => {
    const { client: c } = client({ [`GET ${base}/issues/7`]: () => ({ json: { number: 'seven', labels: 'yes' } }) })
    await expect(c.readIssue(7)).rejects.toThrow(/did not fit/)
    const { client: c2 } = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [{ event: 'labeled' }] }),
    })
    await expect(c2.readIssue(7)).rejects.toThrow(/did not fit/)
  })

  it('comments and gives the comment id', async () => {
    const { client: c } = client({ [`POST ${base}/issues/7/comments`]: () => ({ status: 201, json: { id: 555 } }) })
    expect(await c.comment(7, body)).toEqual({ id: 555 })
  })

  it(`posts at most ${POST_LIMITS.comments} comments and ${POST_LIMITS.issues} issues a local day, on the injected clock`, async () => {
    let now = Date.parse('2026-12-08T22:00:00Z') // 23:00 in Stockholm
    const { gh, client: c } = client({ [`POST ${base}/issues/7/comments`]: () => ({ status: 201, json: { id: 1 } }), [`POST ${base}/issues`]: () => ({ status: 201, json: ghIssue(8) }) }, () => now)
    for (let i = 0; i < POST_LIMITS.comments; i++) await c.comment(7, body)
    await expect(c.comment(7, body)).rejects.toThrow(/limit/)
    for (let i = 0; i < POST_LIMITS.issues; i++) await c.openIssue({ kind: 'act', title: 't', body })
    await expect(c.openIssue({ kind: 'act', title: 't', body })).rejects.toThrow(/limit/)
    expect(gh.calls).toHaveLength(POST_LIMITS.comments + POST_LIMITS.issues)
    now += 60 * 60_000 // 00:00 the next local day
    await expect(c.comment(7, body)).resolves.toEqual({ id: 1 })
  })

  it('waits out a rate limit (retry-after, or the reset time) before calling GitHub again', async () => {
    let now = Date.parse('2026-12-08T10:00:00Z')
    let limited: { status: number; headers: Record<string, string> } | null = { status: 429, headers: { 'retry-after': '120' } }
    const { gh, client: c } = client({ [`POST ${base}/issues/7/comments`]: () => (limited ? { ...limited, json: { message: 'slow down' } } : { status: 201, json: { id: 1 } }) }, () => now)
    await expect(c.comment(7, body)).rejects.toThrow(/429/)
    limited = null
    now += 60_000
    await expect(c.comment(7, body)).rejects.toThrow(/wait/)
    expect(gh.calls).toHaveLength(1)
    now += 61_000
    await expect(c.comment(7, body)).resolves.toEqual({ id: 1 })
    limited = { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(now / 1000) + 600) } }
    await expect(c.comment(7, body)).rejects.toThrow(/403/)
    limited = null
    now += 300_000
    await expect(c.comment(7, body)).rejects.toThrow(/wait/)
    now += 301_000
    await expect(c.comment(7, body)).resolves.toEqual({ id: 1 })
  })

  it('doubles the wait for a secondary limit with no time given', async () => {
    let now = Date.parse('2026-12-08T10:00:00Z')
    let limited = true
    const { client: c } = client({ [`POST ${base}/issues/7/comments`]: () => (limited ? { status: 403, json: { message: 'You have exceeded a secondary rate limit' } } : { status: 201, json: { id: 1 } }) }, () => now)
    await expect(c.comment(7, body)).rejects.toThrow(/403/)
    now += 61_000
    await expect(c.comment(7, body)).rejects.toThrow(/403/)
    now += 61_000
    await expect(c.comment(7, body)).rejects.toThrow(/wait/)
    now += 60_000
    limited = false
    await expect(c.comment(7, body)).resolves.toEqual({ id: 1 })
  })

  it('says what GitHub answered without the token', async () => {
    const { client: c } = client({ [`GET ${base}/issues/7`]: () => ({ status: 401, json: { message: `bad credentials ${TOKEN}` } }) })
    const err = await c.readIssue(7).catch((e: Error) => e.message)
    expect(err).toContain('401')
    expect(err).not.toContain(TOKEN)
  })

  it('refuses a repo that is not OWNER/NAME and an issue number that is not one', async () => {
    for (const repo of ['https://github.com/x/y', 'x/..', './y', 'x/y/z', 'x']) expect(() => createIssueClient({ token: TOKEN, repo })).toThrow()
    const { client: c } = client({})
    await expect(c.readIssue(0)).rejects.toThrow()
    await expect(c.lockIssue(1.5)).rejects.toThrow()
  })
})

describe('the ledger and hints issues (decided 2.6)', () => {
  it('finds the owner\'s marked issue among open and closed ones, leaving out pull requests and strangers\' issues', async () => {
    const { gh, client: c } = client({
      [`GET ${base}/issues`]: (url) => {
        expect(url.searchParams.get('labels')).toBe('hints')
        expect(url.searchParams.get('state')).toBe('all')
        return { json: [ownerPinned(2, { pull_request: {} }), ghIssue(3, { author_association: 'COLLABORATOR', body: markedBody('x') }), ghIssue(4, { author_association: 'OWNER', body: 'not marked' }), ownerPinned(6)] }
      },
    })
    expect(await c.pinned('hints')).toEqual({ number: 6 })
    expect(gh.calls.every((x) => x.method === 'GET')).toBe(true)
  })

  it('reopens a closed one and locks it again, and never opens a second', async () => {
    const { gh, client: c } = client({
      [`GET ${base}/issues`]: () => ({ json: [ownerPinned(4, { state: 'closed', locked: false })] }),
      [`PATCH ${base}/issues/4`]: (_u, b) => ({ json: ownerPinned(4, { state: (b as { state: string }).state }) }),
      [`PUT ${base}/issues/4/lock`]: () => ({ status: 204 }),
    })
    expect(await c.pinned('ledger')).toEqual({ number: 4 })
    expect(gh.calls.map((x) => x.method)).toEqual(['GET', 'PATCH', 'PUT'])
    expect(JSON.parse(gh.calls[1]!.body!)).toEqual({ state: 'open' })
  })

  it('opens and locks one when there is none', async () => {
    const { gh, client: c } = client({
      [`GET ${base}/issues`]: () => ({ json: [] }),
      [`POST ${base}/issues`]: () => ({ status: 201, json: ghIssue(11) }),
      [`PUT ${base}/issues/11/lock`]: () => ({ status: 204 }),
    })
    expect(await c.pinned('ledger')).toEqual({ number: 11 })
    const opened = JSON.parse(gh.calls[1]!.body!) as { labels: string[]; body: string }
    expect(opened.labels).toEqual(['ledger'])
    expect(bodyProblem(opened.body)).toBeNull()
    expect(opened.body).toContain('earned 3.50')
    expect(gh.calls[2]).toMatchObject({ method: 'PUT' })
  })

  it('throws for anything but ledger or hints', async () => {
    const { gh, client: c } = client({})
    await expect(c.pinned('yes' as never)).rejects.toThrow(/not a pinned issue/)
    await expect(c.pinned('hints&labels=yes' as never)).rejects.toThrow()
    expect(gh.calls).toHaveLength(0)
  })
})

describe('Roman alone answers (decided 2.2)', () => {
  it('has no function that sets a label', () => {
    const { client: c } = client({})
    expect(Object.keys(c).sort()).toEqual(['comment', 'findByMarker', 'lockIssue', 'openIssue', 'pinned', 'readIssue'])
  })

  it('finds an open issue by its hidden marker, only one the owner opened with a marked body', async () => {
    const marker = 'proposal:enter-the-jam:abc123'
    const issues = [
      ghIssue(3, { author_association: 'NONE', body: markedBody('copy', marker) }),
      ghIssue(4, { author_association: 'OWNER', body: markedBody('other', 'proposal:other:abc123') }),
      ghIssue(5, { author_association: 'OWNER', body: markedBody('it', marker), pull_request: {} }),
      ghIssue(6, { author_association: 'OWNER', body: markedBody('it', marker) }),
    ]
    const { gh, client: c } = client({ [`GET ${base}/issues`]: () => ({ json: issues }) })
    expect(await c.findByMarker!('proposal', marker)).toEqual({ number: 6 })
    expect(gh.calls[0]!.url).toContain('state=open')
    expect(gh.calls[0]!.url).toContain('labels=proposal')
    expect(await c.findByMarker!('proposal', 'proposal:none:1')).toBeNull()
    await expect(c.findByMarker!('ledger' as never, marker)).rejects.toThrow(/not an issue kind/)
  })

  it('never sends an answer label, and never calls a label endpoint, whatever it is asked to do', async () => {
    const { gh, client: c } = client({
      [`POST ${base}/issues`]: () => ({ status: 201, json: ghIssue(1) }),
      [`PUT ${base}/issues/1/lock`]: () => ({ status: 204 }),
      [`POST ${base}/issues/1/comments`]: () => ({ status: 201, json: { id: 1 } }),
      [`GET ${base}/issues`]: () => ({ json: [] }),
      [`GET ${base}/issues/1`]: () => ({ json: ghIssue(1) }),
      [`GET ${base}/issues/1/events`]: () => ({ json: [] }),
      [`GET ${base}/issues/1/comments`]: () => ({ json: [] }),
    })
    // An answer label passed as a kind, past the type, is refused by the client itself.
    await expect(c.openIssue({ kind: 'yes' as never, title: 't', body })).rejects.toThrow(/kind/)
    await c.openIssue({ kind: 'proposal', title: 'yes', body: markedBody('yes, later, kept') })
    await c.lockIssue(1)
    await c.comment(1, markedBody('yes'))
    await c.readIssue(1)
    await c.pinned('hints')
    await c.pinned('ledger')
    for (const call of gh.calls) {
      expect(call.url).not.toMatch(/\/labels/)
      const sent = call.body ? (JSON.parse(call.body) as { labels?: string[] }) : {}
      for (const label of sent.labels ?? []) expect(['proposal', 'act', 'ledger', 'hints']).toContain(label)
    }
  })
})
