import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitAndPush, gitRunner, type GitRunner } from '../src/tick/git.ts'

/** A git that answers from a script and remembers what it was asked. */
function fakeGit(answer: (args: readonly string[], n: number) => number) {
  const log: string[][] = []
  const counts = new Map<string, number>()
  const run: GitRunner = async (args) => {
    log.push([...args])
    const key = args.join(' ')
    const n = (counts.get(key) ?? 0) + 1
    counts.set(key, n)
    return { code: answer(args, n), stdout: '' }
  }
  return { log, run, commands: () => log.map((a) => a.join(' ')) }
}

const STAGE = "add -A -- . :(exclude)*.tmp :(exclude)brain/budget-journal.jsonl"
const dirty = (args: readonly string[]) => (args[0] === 'diff' ? 1 : 0)

describe('commitAndPush (spec 2.2: pull with rebase before every push)', () => {
  it('does nothing with a clean tree', async () => {
    const git = fakeGit(() => 0)
    expect(await commitAndPush(git.run, 'chore(mind): sync')).toBe('clean')
    expect(git.commands()).toEqual([STAGE, 'diff --cached --quiet'])
  })

  it('adds, commits, pulls with rebase and then pushes, in that order', async () => {
    const git = fakeGit(dirty)
    expect(await commitAndPush(git.run, 'chore(mind): sync')).toBe('pushed')
    expect(git.commands()).toEqual([STAGE, 'diff --cached --quiet', 'commit -q -m chore(mind): sync', 'pull --rebase', 'push'])
  })

  it('pulls again before each retry of a failed push, and commits only once', async () => {
    const git = fakeGit((args, n) => (args[0] === 'diff' ? 1 : args[0] === 'push' && n < 3 ? 1 : 0))
    expect(await commitAndPush(git.run, 'm')).toBe('pushed')
    const c = git.commands()
    expect(c.filter((x) => x.startsWith('commit'))).toHaveLength(1)
    expect(c.filter((x) => x === 'pull --rebase')).toHaveLength(3)
    expect(c.filter((x) => x === 'push')).toHaveLength(3)
    // Every push is right after a pull.
    c.forEach((x, i) => {
      if (x === 'push') expect(c[i - 1]).toBe('pull --rebase')
    })
  })

  it('gives up after 3 failed pushes, leaving the commit for the next time', async () => {
    const git = fakeGit((args) => (args[0] === 'diff' ? 1 : args[0] === 'push' ? 1 : 0))
    expect(await commitAndPush(git.run, 'm')).toBe('push-failed')
    expect(git.commands().filter((x) => x === 'push')).toHaveLength(3)
  })

  it('backs out of a rebase that fails and counts it as a failed try', async () => {
    const git = fakeGit((args) => (args[0] === 'diff' ? 1 : args[0] === 'pull' ? 1 : 0))
    expect(await commitAndPush(git.run, 'm')).toBe('push-failed')
    const c = git.commands()
    expect(c.filter((x) => x === 'rebase --abort')).toHaveLength(3)
    expect(c).not.toContain('push')
  })

  it('pushes an earlier commit that did not go out even when the tree is clean now', async () => {
    const git = fakeGit(() => 0)
    expect(await commitAndPush(git.run, 'm', { retryPush: true })).toBe('pushed')
    expect(git.commands()).toEqual([STAGE, 'diff --cached --quiet', 'pull --rebase', 'push'])
  })
})

describe('temporary files are never committed to a world', () => {
  it('a .tmp left in brain/ and mind/ is not staged; everything else is, with no .gitignore in the world', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forkling-git-tmp-'))
    try {
      const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
      g('init', '-q')
      g('config', 'user.name', 'test')
      g('config', 'user.email', 'test@example.invalid')
      g('config', 'commit.gpgsign', 'false')
      mkdirSync(join(dir, 'brain'))
      mkdirSync(join(dir, 'mind/hints'), { recursive: true })
      writeFileSync(join(dir, 'brain/budget.json'), '{}\n')
      writeFileSync(join(dir, 'brain/budget-journal.jsonl.tmp'), 'half a prune')
      writeFileSync(join(dir, 'mind/state.json'), '{}\n')
      writeFileSync(join(dir, 'mind/state.json.tmp'), '{')
      writeFileSync(join(dir, 'mind/hints/1.json.tmp'), '{')
      writeFileSync(join(dir, 'forkling.json.tmp'), '{')
      // no remote: the commit is made and the push fails, which is all this needs
      expect(await commitAndPush(gitRunner(dir), 'chore(mind): sync')).toBe('push-failed')
      expect(g('ls-files').trim().split('\n').sort()).toEqual(['brain/budget.json', 'mind/state.json'])
      // a later tick with only a .tmp changed commits nothing
      writeFileSync(join(dir, 'brain/credits.json.tmp'), '{')
      expect(await commitAndPush(gitRunner(dir), 'chore(mind): sync')).toBe('clean')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('the budget journal with lines in it is never committed, with no .gitignore in the world; everything else in brain/ is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'forkling-git-journal-'))
    try {
      const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
      g('init', '-q')
      g('config', 'user.name', 'test')
      g('config', 'user.email', 'test@example.invalid')
      g('config', 'commit.gpgsign', 'false')
      mkdirSync(join(dir, 'brain'))
      const call = { at: '2026-12-10T10:00:00Z', kind: 'decide', model: 'claude-haiku-5-5', input: 1, cacheRead: 0, cacheWrite: 0, output: 1, usd: 0.5 }
      writeFileSync(join(dir, 'brain/budget.json'), '{"journalN":3}\n')
      writeFileSync(join(dir, 'brain/budget-journal.jsonl'), `${JSON.stringify({ n: 4, call })}\n${JSON.stringify({ n: 5, call })}\n`)
      writeFileSync(join(dir, 'brain/credits.json'), '[]\n')
      expect(await commitAndPush(gitRunner(dir), 'chore(mind): sync')).toBe('push-failed')
      expect(g('ls-files').trim().split('\n').sort()).toEqual(['brain/budget.json', 'brain/credits.json'])
      // A tick whose only change is a journal line commits nothing; the file stays on disk as it was.
      writeFileSync(join(dir, 'brain/budget-journal.jsonl'), `${JSON.stringify({ n: 4, call })}\n${JSON.stringify({ n: 5, call })}\n${JSON.stringify({ n: 6, call })}\n`)
      expect(await commitAndPush(gitRunner(dir), 'chore(mind): sync')).toBe('clean')
      expect(readFileSync(join(dir, 'brain/budget-journal.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

