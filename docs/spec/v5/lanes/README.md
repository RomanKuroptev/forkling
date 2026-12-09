# The v5 lanes: rules every lane follows

You are one lane of the v5 build of Forkling. Seven lanes work at the same time and do not talk to each other. The coordinator (the Claude Code session that started you) answers questions, settles shared files and is the only one that touches Merge's repo, the server or a deploy.

## Read first, in this order

1. `CLAUDE.md` (root) and the `CLAUDE.md` of every area you touch.
2. [`../decided.md`](../decided.md), all of it. It wins where it is more exact than the spec.
3. [`../spec-v5.md`](../spec-v5.md) and your lane's part of [`../parallel-plan.md`](../parallel-plan.md).
4. [`S.md`](S.md), the section "Contract for the other lanes": every shape, constant, function and sample world you build against. Import these; do not redefine them.
5. The code you own (decided, section 12).

## Your worktree

Work only in your own git worktree, never in `C:/Code/forkling` itself:

```
git -C C:/Code/forkling fetch origin
git -C C:/Code/forkling worktree add C:/Code/forkling/.claude/worktrees/v5-<lane> -b claude/v5-<lane>-<slice> origin/main
cd C:/Code/forkling/.claude/worktrees/v5-<lane> && pnpm install
```

For each later slice, make a new branch from the latest `origin/main` in the same worktree. Remove nothing outside your worktree.

## Rules

1. **Behind the switch.** Everything new is off unless `mind/config.json` has `v5.on` true. With it off, Merge acts exactly as today and every existing test stays green and unchanged, except where a test pins a list you extend.
2. **Only your files.** Decided section 12 says who owns each file. If you need a change in a file you do not own, do not make it: write the exact lines you need under "Needs from other lanes" in your lane file and tell the coordinator in your report. Schema changes after lane S are additive and optional, and go through the coordinator.
3. **Tests first** (Vitest). Small PRs, one working slice each, on branches `claude/v5-<lane>-<slice>`, rebased on `origin/main` before each PR.
4. **Go easy on this computer.** Seven lanes share it. Locally run only the test files you touched (`pnpm vitest run <path>`) and `pnpm typecheck`. Let CI run the whole suite. Never run a watch mode, a dev server or the full `pnpm test` more than once per PR.
5. **Each PR:** push with plain `git push` (not `rtk`), open it with `gh pr create`, wait with `gh pr checks <n> --watch --interval 30` and confirm it exits 0, then merge it yourself with `gh pr merge <n> --squash --delete-branch`. **Never merge on red.** If another lane's merge breaks your rebase, rebase and fix; do not revert their work. End commit messages with a `Co-Authored-By:` line for your model and PR bodies with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
6. **Reviews before merge.** A PR that changes fetching, keys or sending (lanes A and C), prompt text, or what a visitor sees (lanes D and E) is not merged by you. Open it, wait for green, and report it to the coordinator, who starts the reviewer.
7. **Never touch:** the repo `RomanKuroptev/merge`, any server, any deploy, any key or `.env` file, `self/seed.md`, `STATUS.md`, any `CLAUDE.md`, `docs/` outside your lane file. Never call a real outside service or a model API unless your lane's brief says so with a cap.
8. **Read the documentation before using an outside service or library.** Nothing about an API is written from memory. Say in the PR what you read.
9. **Do not guess.** If decided, the spec and lane S's contract leave open something that another lane or a visitor would notice, stop that slice, go on with what you can, and ask the coordinator. A detail nobody else depends on you decide yourself and list under "Chosen by lane <X>".
10. **Your lane file** is `docs/spec/v5/lanes/<lane>.md`: each slice, its PR, merged or not, what is next, what is blocked, what you need from other lanes, what you chose. Update it in every PR. Plain short sentences.
11. Prefer simple over clever. This is a hobby project that should stay easy to change.

## Your first reply

Read everything above, then reply to the coordinator with your plan and stop: your slices in order, the files each touches, what you need from other lanes, and your questions. At most 600 words. You start building when the coordinator answers.
