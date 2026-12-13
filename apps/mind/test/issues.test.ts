import { describe, expect, it } from 'vitest'
import { createIssueClient, isMarkedBody, markedBody, MAX_ISSUE_BODY, ownerComments, ownerLabels } from '../src/issues.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueState } from '../src/issues-types.ts'

const TOKEN = 'ghp_secret123'
const REPO = 'Owner/merge'

interface Call {
  method: string
  url: string
  body: string | undefined
  auth: string | undefined
}

/** A fake GitHub: answers by method and path (without the query), and records every call. Never the real API. */
function fakeGithub(routes: Record<string, (url: URL, body: unknown) => { status?: number; json?: unknown }>) {
  const calls: Call[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const raw = typeof init?.body === 'string' ? init.body : undefined
    calls.push({ method, url: url.toString(), body: raw, auth: (init?.headers as Record<string, string> | undefined)?.Authorization })
    const route = routes[`${method} ${url.pathname}`]
    if (!route) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
    const out = route(url, raw ? JSON.parse(raw) : undefined)
    return new Response(out.json === undefined ? null : JSON.stringify(out.json), { status: out.status ?? 200 })
  }) as typeof fetch
  return { calls, impl }
}

const base = '/repos/Owner/merge'
const body = markedBody('I would like to try something.')

describe('the marks (decided 2.4)', () => {
  it('a marked body starts with the visible line and carries the hidden mark', () => {
    expect(body.startsWith(MERGE_WRITES)).toBe(true)
    expect(body).toContain(FORKLING_MARK)
    expect(isMarkedBody(body)).toBe(true)
    expect(isMarkedBody('hello')).toBe(false)
    expect(isMarkedBody(`${MERGE_WRITES} no mark`)).toBe(false)
  })
})

describe('the issue client', () => {
  it('opens an issue with its kind label and the token only in the header', async () => {
    const gh = fakeGithub({ [`POST ${base}/issues`]: () => ({ status: 201, json: { number: 7, html_url: 'https://github.com/Owner/merge/issues/7' } }) })
    const client = createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl })
    expect(await client.openIssue({ kind: 'proposal', title: 'Try a small thing', body })).toEqual({ number: 7, url: 'https://github.com/Owner/merge/issues/7' })
    expect(gh.calls).toHaveLength(1)
    expect(JSON.parse(gh.calls[0]!.body!)).toEqual({ title: 'Try a small thing', body, labels: ['proposal'] })
    expect(gh.calls[0]!.auth).toBe(`Bearer ${TOKEN}`)
    expect(gh.calls[0]!.url).not.toContain(TOKEN)
  })

  it('refuses a body without the marks, and one that is too long, before any request', async () => {
    const gh = fakeGithub({})
    const client = createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl })
    await expect(client.openIssue({ kind: 'act', title: 'x', body: 'plain words' })).rejects.toThrow(/starts with/)
    await expect(client.comment(3, `${MERGE_WRITES} but no mark`)).rejects.toThrow(/mark/)
    await expect(client.comment(3, markedBody('x'.repeat(MAX_ISSUE_BODY)))).rejects.toThrow(/over/)
    expect(gh.calls).toHaveLength(0)
  })

  it('locks with an empty body', async () => {
    const gh = fakeGithub({ [`PUT ${base}/issues/7/lock`]: () => ({ status: 204 }) })
    await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).lockIssue(7)
    expect(gh.calls[0]).toMatchObject({ method: 'PUT', body: '' })
  })

  it('reads labels with who set them, and comments with their association', async () => {
    const gh = fakeGithub({
      [`GET ${base}/issues/7`]: () => ({ json: { number: 7, html_url: '', state: 'open', locked: true, labels: [{ name: 'proposal' }, { name: 'yes' }, { name: 'later' }] } }),
      [`GET ${base}/issues/7/events`]: () => ({
        json: [
          { event: 'labeled', actor: { login: 'owner' }, label: { name: 'proposal' }, created_at: '2026-12-08T09:00:00Z' },
          { event: 'labeled', actor: { login: 'someone' }, label: { name: 'yes' }, created_at: '2026-12-08T10:00:00Z' },
          { event: 'unlabeled', actor: { login: 'owner' }, label: { name: 'yes' }, created_at: '2026-12-08T10:30:00Z' },
          { event: 'labeled', actor: { login: 'Owner' }, label: { name: 'yes' }, created_at: '2026-12-08T11:00:00Z' },
          { event: 'labeled', actor: { login: 'collab' }, label: { name: 'later' }, created_at: '2026-12-08T12:00:00Z' },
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
    const issue = await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).readIssue(7)
    expect(issue).toMatchObject({ number: 7, open: true, locked: true })
    expect(issue.labels).toEqual([
      { name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-08T09:00:00Z' },
      { name: 'yes', by: 'Owner', byOwner: true, at: '2026-12-08T11:00:00Z' },
      { name: 'later', by: 'collab', byOwner: false, at: '2026-12-08T12:00:00Z' },
    ])
    expect(issue.comments.map((c) => [c.id, c.authorAssociation])).toEqual([
      [1, 'OWNER'],
      [2, 'OWNER'],
      [3, 'NONE'],
      [4, 'NONE'],
    ])
    expect(issue.comments[0]).toMatchObject({ at: '2026-12-08T10:00:00Z', updatedAt: '2026-12-08T10:05:00Z', body: 'Why this one?' })
    // Only the owner's own words count: not the server's marked answer, not a stranger's comment, not a collaborator's label.
    expect(ownerComments(issue).map((c) => c.id)).toEqual([1])
    expect(ownerLabels(issue).map((l) => l.name)).toEqual(['proposal', 'yes'])
  })

  it('reads every page of a long list', async () => {
    const comment = (id: number) => ({ id, author_association: 'OWNER', created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:00:00Z', body: `c${id}` })
    const gh = fakeGithub({
      [`GET ${base}/issues/9`]: () => ({ json: { number: 9, html_url: '', state: 'closed', locked: false, labels: [] } }),
      [`GET ${base}/issues/9/events`]: () => ({ json: [] }),
      [`GET ${base}/issues/9/comments`]: (url) => {
        const page = Number(url.searchParams.get('page'))
        expect(url.searchParams.get('per_page')).toBe('100')
        return { json: page === 1 ? Array.from({ length: 100 }, (_, i) => comment(i + 1)) : page === 2 ? [comment(101)] : [] }
      },
    })
    const issue = await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).readIssue(9)
    expect(issue.open).toBe(false)
    expect(issue.comments).toHaveLength(101)
  })

  it('comments and gives the comment id', async () => {
    const gh = fakeGithub({ [`POST ${base}/issues/7/comments`]: (_u, b) => ({ status: 201, json: { id: 555, body: (b as { body: string }).body } }) })
    expect(await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).comment(7, body)).toEqual({ id: 555 })
  })

  it('finds the open pinned issue by its label and leaves pull requests out', async () => {
    const gh = fakeGithub({
      [`GET ${base}/issues`]: (url) => {
        expect(url.searchParams.get('labels')).toBe('hints')
        expect(url.searchParams.get('state')).toBe('open')
        return { json: [{ number: 2, pull_request: {}, labels: [], state: 'open', locked: false, html_url: '' }, { number: 4, labels: [], state: 'open', locked: true, html_url: '' }] }
      },
    })
    expect(await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).pinned('hints')).toEqual({ number: 4 })
    expect(gh.calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('opens and locks the pinned issue once when there is none', async () => {
    const gh = fakeGithub({
      [`GET ${base}/issues`]: () => ({ json: [] }),
      [`POST ${base}/issues`]: () => ({ status: 201, json: { number: 11, html_url: 'https://github.com/Owner/merge/issues/11' } }),
      [`PUT ${base}/issues/11/lock`]: () => ({ status: 204 }),
    })
    expect(await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).pinned('ledger')).toEqual({ number: 11 })
    const opened = JSON.parse(gh.calls[1]!.body!) as { labels: string[]; body: string }
    expect(opened.labels).toEqual(['ledger'])
    expect(isMarkedBody(opened.body)).toBe(true)
    expect(opened.body).toContain('earned 3.50')
    expect(gh.calls[2]).toMatchObject({ method: 'PUT' })
  })

  it('says what GitHub answered without the token', async () => {
    const gh = fakeGithub({ [`GET ${base}/issues/7`]: () => ({ status: 403, json: { message: `bad credentials ${TOKEN}` } }) })
    const err = await createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl }).readIssue(7).catch((e: Error) => e.message)
    expect(err).toContain('403')
    expect(err).not.toContain(TOKEN)
  })

  it('refuses a repo that is not OWNER/NAME and an issue number that is not one', async () => {
    expect(() => createIssueClient({ token: TOKEN, repo: 'https://github.com/x/y' })).toThrow()
    const client = createIssueClient({ token: TOKEN, repo: REPO, fetch: fakeGithub({}).impl })
    await expect(client.readIssue(0)).rejects.toThrow()
    await expect(client.lockIssue(1.5)).rejects.toThrow()
  })
})

describe('Roman alone answers (decided 2.2)', () => {
  it('has no function that sets a label', () => {
    const client = createIssueClient({ token: TOKEN, repo: REPO, fetch: fakeGithub({}).impl })
    expect(Object.keys(client).sort()).toEqual(['comment', 'lockIssue', 'openIssue', 'pinned', 'readIssue'])
  })

  it('never sends an answer label, and never calls a label endpoint, whatever it is asked to do', async () => {
    const gh = fakeGithub({
      [`POST ${base}/issues`]: () => ({ status: 201, json: { number: 1, html_url: '' } }),
      [`PUT ${base}/issues/1/lock`]: () => ({ status: 204 }),
      [`POST ${base}/issues/1/comments`]: () => ({ status: 201, json: { id: 1 } }),
      [`GET ${base}/issues`]: () => ({ json: [] }),
      [`GET ${base}/issues/1`]: () => ({ json: { number: 1, html_url: '', state: 'open', locked: true, labels: [] } }),
      [`GET ${base}/issues/1/events`]: () => ({ json: [] }),
      [`GET ${base}/issues/1/comments`]: () => ({ json: [] }),
    })
    const client = createIssueClient({ token: TOKEN, repo: REPO, fetch: gh.impl })
    // An answer label passed as a kind, past the type, is refused by the client itself.
    await expect(client.openIssue({ kind: 'yes' as never, title: 't', body })).rejects.toThrow(/kind/)
    await client.openIssue({ kind: 'proposal', title: 'yes', body: markedBody('yes, later, kept') })
    await client.lockIssue(1)
    await client.comment(1, markedBody('yes'))
    await client.readIssue(1)
    await client.pinned('hints')
    await client.pinned('ledger')
    for (const call of gh.calls) {
      expect(call.url).not.toMatch(/\/labels/)
      const sent = call.body ? (JSON.parse(call.body) as { labels?: string[] }) : {}
      for (const label of sent.labels ?? []) expect(['proposal', 'act', 'ledger', 'hints']).toContain(label)
    }
  })
})
