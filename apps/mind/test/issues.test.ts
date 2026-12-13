import { describe, expect, it } from 'vitest'
import { bodyMarker, bodyOf, bodyProblem, createIssueClient, defangPosted, IssueGone, isMarkedBody, localMidnight, markedBody, MAX_ISSUE_BODY, ownerComments, ownerLabels, POST_LIMITS, PostingLimitReached, showInvisible } from '../src/issues.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueState } from '../src/issues-types.ts'

const TOKEN = 'ghp_secret123'
const REPO = 'Owner/merge'

interface Call {
  method: string
  url: string
  body: string | undefined
  auth: string | undefined
  redirect: string | undefined
  signal: boolean
}
type Route = (url: URL, body: unknown) => { status?: number; json?: unknown; headers?: Record<string, string> }

/** A fake GitHub: answers by method and path (without the query), and records every call. Never the real API. */
function fakeGithub(routes: Record<string, Route>) {
  const calls: Call[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const raw = typeof init?.body === 'string' ? init.body : undefined
    calls.push({ method, url: url.toString(), body: raw, auth: (init?.headers as Record<string, string> | undefined)?.Authorization, redirect: init?.redirect, signal: init?.signal instanceof AbortSignal })
    // The day's first post reads today's posts; with no route given, there are none.
    const lists: Record<string, Route> = { [`GET /repos/Owner/merge/issues`]: () => ({ json: [] }), [`GET /repos/Owner/merge/issues/comments`]: () => ({ json: [] }) }
    const route = routes[`${method} ${url.pathname}`] ?? lists[`${method} ${url.pathname}`]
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
const ownerPinned = (number: number, extra: Record<string, unknown> = {}) => ghIssue(number, { author_association: 'OWNER', user: { login: 'Owner' }, body: markedBody('pinned'), ...extra })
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
    const posts = gh.calls.filter((x) => x.method === 'POST')
    expect(posts).toHaveLength(1)
    const sent = JSON.parse(posts[0]!.body!) as { title: string; body: string; labels: string[] }
    expect(sent).toMatchObject({ body, labels: ['proposal'] })
    expect(sent.title).not.toMatch(/@[a-z]/)
    for (const call of gh.calls) {
      expect(call.auth).toBe(`Bearer ${TOKEN}`)
      // 'manual': a redirect is never followed; it arrives as its own status (the second review of #542).
      expect(call.redirect).toBe('manual')
      expect(call.url).not.toContain(TOKEN)
    }
  })

  it('an issue that answers 404, 410 or a redirect while the repo reads is gone; a 5xx, or a repo that does not read, is not', async () => {
    const repo = { [`GET ${base}`]: () => ({ json: { full_name: 'Owner/merge' } }) }
    for (const status of [301, 404, 410]) {
      const { client: c } = client({ ...repo, [`GET ${base}/issues/7`]: () => ({ status, json: { message: 'gone' } }) })
      const e = await c.readIssue(7).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(IssueGone)
      expect(e).toMatchObject({ number: 7, status })
    }
    const { client: c502 } = client({ ...repo, [`GET ${base}/issues/7`]: () => ({ status: 502, json: { message: 'bad gateway' } }) })
    const e502 = await c502.readIssue(7).catch((x: unknown) => x)
    expect(e502).not.toBeInstanceOf(IssueGone)
    expect(String(e502)).toContain('GitHub answered 502')
    // The repo itself answers 404 (a lost token, a renamed repo): a failure to read, never a gone issue.
    const { client: lost } = client({})
    expect(await lost.readIssue(7).catch((x: unknown) => x)).not.toBeInstanceOf(IssueGone)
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

  it('says who closed a closed issue (its newest closed event), compared with the owner like a label', async () => {
    const read = (state: string, events: unknown[]) =>
      client({
        [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { state, labels: [] }) }),
        [`GET ${base}/issues/7/events`]: () => ({ json: events }),
        [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
      }).client.readIssue(7)
    const closed = (login: string, at: string) => ({ event: 'closed', actor: { login }, created_at: at })
    expect((await read('closed', [closed('someone', '2026-12-08T09:00:00Z'), { event: 'reopened', actor: { login: 'someone' }, created_at: '2026-12-08T09:30:00Z' }, closed('OWNER', '2026-12-08T10:00:00Z')])).closedBy).toEqual({ by: 'OWNER', byOwner: true, at: '2026-12-08T10:00:00Z' })
    expect((await read('closed', [closed('Owner', '2026-12-08T09:00:00Z'), closed('someone', '2026-12-08T10:00:00Z')])).closedBy).toMatchObject({ by: 'someone', byOwner: false })
    expect((await read('open', [closed('Owner', '2026-12-08T09:00:00Z')])).closedBy).toBeUndefined()
    // A close made by a commit ("closes #7" in a message the server pushed as the owner's account) is never Roman's, and as the newest
    // close it stands: an older close of Roman's never counts in its place (the queue follow-ups after #542).
    const byCommit = { ...closed('Owner', '2026-12-08T11:00:00Z'), commit_id: 'abc123' }
    expect((await read('closed', [byCommit])).closedBy).toEqual({ by: 'a commit', byOwner: false, at: '2026-12-08T11:00:00Z' })
    expect((await read('closed', [closed('Owner', '2026-12-08T09:00:00Z'), { event: 'reopened', actor: { login: 'Owner' }, created_at: '2026-12-08T09:30:00Z' }, byCommit])).closedBy).toMatchObject({ by: 'a commit', byOwner: false })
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
    await expect(c.comment(7, body)).rejects.toThrow(PostingLimitReached)
    for (let i = 0; i < POST_LIMITS.issues; i++) await c.openIssue({ kind: 'act', title: 't', body })
    await expect(c.openIssue({ kind: 'act', title: 't', body })).rejects.toThrow(PostingLimitReached)
    expect(gh.calls.filter((x) => x.method === 'POST')).toHaveLength(POST_LIMITS.comments + POST_LIMITS.issues)
    // The day's posts were read from GitHub once, on the first post.
    expect(gh.calls.filter((x) => x.method === 'GET')).toHaveLength(2)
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
    expect(gh.calls.filter((x) => x.method === 'POST')).toHaveLength(1)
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
    const opened = JSON.parse(gh.calls.find((x) => x.method === 'POST')!.body!) as { labels: string[]; body: string }
    expect(opened.labels).toEqual(['ledger'])
    expect(bodyProblem(opened.body)).toBeNull()
    expect(opened.body).toContain('earned 3.50')
    expect(gh.calls.at(-1)).toMatchObject({ method: 'PUT' })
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

  it('finds an issue by its exact hidden marker, open or closed, over every page, only one the owner opened with a marked body', async () => {
    const marker = 'proposal:enter-the-jam:abc123'
    const mine = (n: number, extra: Record<string, unknown> = {}) => ghIssue(n, { author_association: 'OWNER', user: { login: 'Owner' }, body: markedBody('it', marker), ...extra })
    const filler = Array.from({ length: 100 }, (_, i) => mine(1000 + i, { body: markedBody('other', `proposal:other${i}:abc123`) }))
    const later = [
      mine(3, { author_association: 'NONE', user: { login: 'stranger' } }),
      mine(4, { user: { login: 'stranger' } }), // a spoofed association with a stranger's login
      mine(5, { body: markedBody('it', `${marker}0`) }), // a longer marker is not this one
      mine(6, { pull_request: {} }),
      mine(7, { state: 'closed' }),
      mine(8),
    ]
    const { gh, client: c } = client({ [`GET ${base}/issues`]: (url) => ({ json: url.searchParams.get('page') === '1' ? filler : later }) })
    expect(await c.findByMarker!('proposal', marker)).toEqual({ number: 7, open: false })
    expect(gh.calls[0]!.url).toContain('state=all')
    // Whatever its labels are now: only the creator narrows the list, and the checks are done here.
    expect(gh.calls[0]!.url).toContain('creator=owner')
    expect(gh.calls[0]!.url).not.toContain('labels=')
    expect(gh.calls.filter((x) => x.method === 'GET')).toHaveLength(2)
    expect(await c.findByMarker!('proposal', 'proposal:none:1')).toBeNull()
    await expect(c.findByMarker!('ledger' as never, marker)).rejects.toThrow(/not an issue kind/)
  })

  it('looks a marker up one at a time, and a read cut short throws, never "not found"', async () => {
    let lists = 0
    const { client: c } = client({ [`GET ${base}/issues`]: () => (lists++, { json: [] }) })
    const [a, b] = await Promise.all([c.findByMarker!('proposal', 'proposal:x:1'), c.findByMarker!('proposal', 'proposal:x:1')])
    expect([a, b, lists]).toEqual([null, null, 1])
    const full = Array.from({ length: 100 }, (_, i) => ghIssue(1 + i))
    const cut = client({ [`GET ${base}/issues`]: () => ({ json: full }) })
    await expect(cut.client.findByMarker!('proposal', 'proposal:x:1')).rejects.toThrow(/not read in part/)
    const failing = client({ [`GET ${base}/issues`]: () => ({ status: 502, json: { message: 'bad gateway' } }) })
    await expect(failing.client.findByMarker!('proposal', 'proposal:x:1')).rejects.toThrow(/502/)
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

describe('the safety review of #554', () => {




  it('accepts the ledger reply key re:<comment id>-<epoch ms>', () => {
    const marked = markedBody('Booked earned $3.50.', 're:123-1765188000000')
    expect(bodyProblem(marked)).toBeNull()
    expect(bodyMarker(marked)).toBe('re:123-1765188000000')
  })

  it("passes lane C's real ledger replies (once lane C exports replyText)", async () => {
    const mod = (await import('../src/credits.ts')) as { replyText?: (c: { id: number; updatedAt: string }, entry: unknown) => string }
    if (!mod.replyText) return
    const c = { id: 123, updatedAt: '2026-12-08T10:00:00Z' }
    expect(bodyProblem(mod.replyText(c, null))).toBeNull()
    expect(bodyProblem(mod.replyText(c, { kind: 'earned', usd: 3.5, source: 'jam', note: 'x' }))).toBeNull()
  })

  it("rebuilds the day's count from GitHub on the first post, and throws PostingLimitReached without posting", async () => {
    const now = Date.parse('2026-12-08T10:00:00Z')
    const today = '2026-12-08T08:00:00Z'
    const mine = (i: number) => ({ ...ghIssue(100 + i), user: { login: 'Owner' }, body, created_at: today })
    const issues = [
      ...Array.from({ length: POST_LIMITS.issues }, (_, i) => mine(i)),
      { ...mine(50), user: { login: 'stranger' } },
      { ...mine(51), created_at: '2026-12-07T20:00:00Z' },
    ]
    const { gh, client: c } = client({ [`GET ${base}/issues`]: () => ({ json: issues }), [`POST ${base}/issues`]: () => ({ status: 201, json: ghIssue(8) }) }, () => now)
    await expect(c.openIssue({ kind: 'act', title: 't', body })).rejects.toThrow(PostingLimitReached)
    expect(gh.calls.filter((x) => x.method === 'POST')).toHaveLength(0)
    expect(localMidnight(now)).toBe(Date.parse('2026-12-07T23:00:00Z'))
    expect(localMidnight(Date.parse('2026-07-01T12:00:00Z'))).toBe(Date.parse('2026-06-30T22:00:00Z'))
  })

  it('gives every request a timeout, and throws rather than read a list in part', async () => {
    const full = () => ({ json: Array.from({ length: 100 }, () => ({ event: 'commented', actor: null, created_at: '2026-12-08T00:00:00Z' })) })
    const { gh, client: c } = client({ [`GET ${base}/issues/9`]: () => ({ json: ghIssue(9) }), [`GET ${base}/issues/9/events`]: full })
    await expect(c.readIssue(9)).rejects.toThrow(/not read in part/)
    expect(gh.calls.every((x) => x.signal)).toBe(true)
  })

  it('reads the author and the body as GitHub has them, and only answer labels must agree', async () => {
    const { client: c } = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { user: { login: 'Owner' }, body: '  raw body\r\n', labels: [] }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [event('labeled', 'Owner', 'proposal', '2026-12-08T09:00:00Z')] }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    // Without GitHub's OWNER association it is not the owner's, whatever the login says.
    expect(await c.readIssue(7)).toMatchObject({ author: 'Owner', authorIsOwner: false, body: '  raw body\r\n' })
    const none = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { user: null, body: null }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [] }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    const read = await none.client.readIssue(7)
    expect(read).not.toHaveProperty('author')
    expect(read).not.toHaveProperty('body')
    expect(read.authorIsOwner).toBe(false)
    const owned = client({
      [`GET ${base}/issues/7`]: () => ({ json: ghIssue(7, { user: { login: 'owner' }, author_association: 'OWNER' }) }),
      [`GET ${base}/issues/7/events`]: () => ({ json: [] }),
      [`GET ${base}/issues/7/comments`]: () => ({ json: [] }),
    })
    expect((await owned.client.readIssue(7)).authorIsOwner).toBe(true)
  })

  it('adopts a pinned issue only when its author is the owner, and opens one at a time', async () => {
    let posts = 0
    const { client: c } = client({
      [`GET ${base}/issues`]: (url) => ({ json: url.searchParams.get('labels') ? [ownerPinned(3, { user: { login: 'someone' } })] : [] }),
      [`POST ${base}/issues`]: () => (posts++, { status: 201, json: ghIssue(12) }),
      [`PUT ${base}/issues/12/lock`]: () => ({ status: 204 }),
    })
    const [a, b] = await Promise.all([c.pinned('hints'), c.pinned('hints')])
    expect(a).toEqual({ number: 12 })
    expect(b).toEqual({ number: 12 })
    expect(posts).toBe(1)
  })

  it('drops quotes inside list items from the owner\'s words', () => {
    const c = (b: string) => ({ id: 1, authorAssociation: 'OWNER' as const, at: 'x', updatedAt: 'x', body: b })
    expect(ownerComments({ comments: [c('- > Merge said this\n1. > and this\n2) > and this\nMine.')] })[0]!.body).toBe('Mine.')
  })
})

