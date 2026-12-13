import { describe, expect, it } from 'vitest'
import { createGithubClient } from '../src/builds/github.ts'
import { commitSession } from '../src/builds/session.ts'
import { commitAndPush, inertCommitText, inertRefs, type GitRunner } from '../src/tick/git.ts'

const CAPTION = 'closes #12 @octocat fixes Owner/merge#3 https://github.com/o/r/issues/4'

/** GitHub's closing keywords before an issue number, an `owner/repo#n` or an issue or pull request link (any case). */
const CLOSING =
  /\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b:?\s+(?:[\w.-]+\/[\w.-]+)?#\d+|\b(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\b:?\s+(?:https?:\/\/)?github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/\d+/i
/** Anything else GitHub turns into a reference or a mention. */
const LIVE = /#\d|@[\p{L}\p{N}]|GH-\d|github\.com\/[\w.-]/iu

const visible = (text: string) => text.replace(/‍/g, '')

describe('inertCommitText: model text in a commit message closes, references and mentions nothing', () => {
  it('breaks every closing pattern, reference and mention in the review caption, and keeps what a reader sees', () => {
    const out = inertCommitText(CAPTION)
    expect(out).not.toMatch(CLOSING)
    expect(out).not.toMatch(LIVE)
    expect(visible(out)).toBe(CAPTION)
  })

  it('breaks the other forms: any case, GH-n, a closing word with a colon', () => {
    for (const text of ['Resolved: #7', 'FIXED GH-9', 'see gh-2', 'close Owner/repo#11', 'fix: github.com/o/r/pull/5']) {
      const out = inertCommitText(text)
      expect(out, text).not.toMatch(CLOSING)
      expect(out, text).not.toMatch(LIVE)
      expect(visible(out), text).toBe(text)
    }
  })

  it('makes one line of printable characters: line breaks and controls are one space, invisible characters dropped', () => {
    expect(inertCommitText('drew the pool\n\nCloses #3\r\n\tagain\u0007')).toBe('drew the pool Closes #‍3 again')
    // A joiner or a bidi override from the model cannot sneak through or be used to hide a reference.
    expect(inertCommitText('fixes #​1 ‮ok')).toBe('fixes #‍1 ok')
  })

  it('leaves text without references unchanged', () => {
    for (const text of ['chore(mind): step 2/5: tend, founded The Lantern Room', 'tick: sync', 'a #hashtag, an email-ish a @ b, C# and 100%']) {
      expect(inertCommitText(text)).toBe(text)
    }
  })
})

describe('inertRefs keeps lines (a pull request body)', () => {
  it('breaks references on every line and keeps the line breaks', () => {
    const out = inertRefs(`Idea: ${CAPTION}\n\nAbout: fixes #2`)
    expect(out).not.toMatch(CLOSING)
    expect(out).not.toMatch(LIVE)
    expect(visible(out)).toBe(`Idea: ${CAPTION}\n\nAbout: fixes #2`)
  })
})

/** A git that records its commands and says the tree is dirty. */
function recordingGit() {
  const calls: string[][] = []
  const run: GitRunner = async (args) => {
    calls.push([...args])
    return { code: args[0] === 'diff' ? 1 : 0, stdout: '' }
  }
  const message = () => calls.find((c) => c[0] === 'commit')![3]!
  return { calls, run, message }
}

describe('every commit the engine makes in a world repo is inert', () => {
  it('a build session commit (builds/session.ts) with a model caption', async () => {
    const git = recordingGit()
    expect(await commitSession(git.run, 'tide-clock', CAPTION)).toBe(true)
    const message = git.message()
    expect(message).not.toMatch(CLOSING)
    expect(message).not.toMatch(LIVE)
    expect(visible(message)).toBe(`project: tide-clock: ${CAPTION.slice(0, 72)}`)
  })

  it('the loop commit (tick/git.ts) whose summary carries model and web text', async () => {
    const git = recordingGit()
    expect(await commitAndPush(git.run, `chore(mind): wrote "${CAPTION}"\nsecond line`)).toBe('pushed')
    const message = git.message()
    expect(message).not.toMatch(CLOSING)
    expect(message).not.toMatch(LIVE)
    expect(message).not.toContain('\n')
    expect(visible(message)).toBe(`chore(mind): wrote "${CAPTION}" second line`)
  })

  it("a work's branch commit, pull request title and body (builds/github.ts), which a squash merge puts on main", async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname.replace('/repos/o/r', '')
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      sent.push({ path, body })
      const answer: Record<string, unknown> = {
        '/git/ref/heads/main': { object: { sha: 'base' } },
        '/git/commits/base': { tree: { sha: 'tree' } },
        '/git/blobs': { sha: 'blob' },
        '/git/trees': { sha: 'new-tree' },
        '/git/commits': { sha: 'new-commit' },
        '/git/refs': { ref: 'refs/heads/work/a' },
        '/pulls': { number: 7, html_url: 'https://github.com/o/r/pull/7' },
      }
      return new Response(JSON.stringify(answer[path] ?? {}), { status: path in answer ? 201 : 404 })
    }) as typeof fetch
    const client = createGithubClient({ token: 't', repo: 'o/r', fetch: fetchImpl })
    await client.openWorkPullRequest({ id: 'a', files: [{ path: 'works/a/index.html', content: 'x' }], title: `Work: ${CAPTION}`, body: `Idea: ${CAPTION}\n\nAbout: fixes #2` })
    const commit = sent.find((s) => s.path === '/git/commits' && 'message' in s.body)!.body.message as string
    const pr = sent.find((s) => s.path === '/pulls')!.body as { title: string; body: string }
    for (const text of [commit, pr.title, pr.body]) {
      expect(text).not.toMatch(CLOSING)
      expect(text).not.toMatch(LIVE)
    }
    expect(visible(pr.title)).toBe(`Work: ${CAPTION}`)
    expect(visible(pr.body)).toBe(`Idea: ${CAPTION}\n\nAbout: fixes #2`)
  })
})
