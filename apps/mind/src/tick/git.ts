import { execFile } from 'node:child_process'
import { whileTreeBusy } from '../tree-busy.ts'

/** Runs one git command in the world repo. Injected, so tests never touch a real repository. */
export type GitRunner = (args: readonly string[]) => Promise<{ code: number; stdout: string }>

/** The real thing: `git` in the world directory. A failing command is a non-zero code, never a throw. */
export function gitRunner(dir: string): GitRunner {
  return (args) =>
    new Promise((resolve) => {
      execFile('git', [...args], { cwd: dir, maxBuffer: 10 * 1024 * 1024 }, (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ code, stdout: String(stdout) })
      })
    })
}

/**
 * What every commit of the world stages: everything, except temporary files and the budget journal. The v5 writers write a `*.tmp`
 * beside a file and rename it over (the budget journal's prune, `mind/state.json`, hints, acts); one a crash left behind is never
 * committed. The budget journal (v5) is the server's own file, never committed, so git never rewrites it (a pull with rebase, an
 * abort); `brain/budget.json` is what the repo keeps. The exclusions are here, not only in the world's `.gitignore`, so a world made
 * before the template had them (Merge's) needs no edit. A world where the journal is already tracked needs one
 * `git rm --cached brain/budget-journal.jsonl` (lane C's gates), or its changes stay unstaged and a pull with rebase refuses.
 */
export const STAGE_ALL = ['add', '-A', '--', '.', ':(exclude)*.tmp', ':(exclude)brain/budget-journal.jsonl'] as const

const ZWJ = '‍'

/**
 * Text GitHub reads in a commit message or a pull request (the title and the body of a squash merge land on `main`) made inert,
 * for anything a model or a page wrote: a zero-width joiner after `#` before a digit, after `@` before a letter or digit, inside
 * `GH-` and after `github.com/`, as the issue client does. So no "closes #12", `owner/repo#3` or issue link closes an issue, and no
 * `#12`, `@name` or `GH-12` makes a reference or a mention. Lines are kept; what a reader sees is unchanged.
 */
export function inertRefs(text: string): string {
  return text
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/github\.com\//gi, (m) => `${m}${ZWJ}`)
    .replace(/#(?=\d)/g, `#${ZWJ}`)
    .replace(/@(?=[\p{L}\p{N}])/gu, `@${ZWJ}`)
    .replace(/(GH)-/gi, `$1${ZWJ}-`)
}

/**
 * `inertRefs` on one line of printable characters: invisible format characters dropped, line breaks, controls and other
 * whitespace runs made one space, the ends trimmed. For a commit message or a pull request title.
 */
export function inertCommitText(text: string): string {
  return inertRefs(
    text
      .replace(/\p{Cf}/gu, '')
      .replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}\s]+/gu, ' ')
      .trim(),
  )
}

export type PushOutcome = 'clean' | 'pushed' | 'push-failed'

/** A push is tried this many times, each after a pull with rebase, before the loop carries on without it (spec 2.2). */
export const MAX_PUSH_TRIES = 3

/**
 * Commits what changed in the world and pushes it. The server and the auto-merged build pull requests both write to
 * `main`, so every push comes right after a pull with rebase; they never touch the same files, so it cannot conflict. A
 * rebase that fails is backed out. After 3 failed tries the commit stays local and the loop goes on from disk; the next
 * call with `retryPush` sends it. The message is passed through `inertCommitText`.
 */
export async function commitAndPush(git: GitRunner, message: string, opts: { retryPush?: boolean } = {}): Promise<PushOutcome> {
  // A pull with rebase checks out other trees and an abort resets this one: held from the first command to the last (tree-busy.ts).
  return whileTreeBusy(() => commitAndPushNow(git, message, opts))
}

async function commitAndPushNow(git: GitRunner, message: string, opts: { retryPush?: boolean }): Promise<PushOutcome> {
  await git(STAGE_ALL)
  const clean = (await git(['diff', '--cached', '--quiet'])).code === 0
  if (clean && !opts.retryPush) return 'clean'
  // The message carries the tick summary, which has place names, titles and searches in it: made inert before git sees it.
  if (!clean && (await git(['commit', '-q', '-m', inertCommitText(message)])).code !== 0) return 'push-failed'
  for (let attempt = 0; attempt < MAX_PUSH_TRIES; attempt++) {
    if ((await git(['pull', '--rebase'])).code !== 0) {
      await git(['rebase', '--abort'])
      continue
    }
    if ((await git(['push'])).code === 0) return 'pushed'
  }
  return 'push-failed'
}
