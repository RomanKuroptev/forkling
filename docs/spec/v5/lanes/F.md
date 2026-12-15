# Lane F: day and workbench

## Slices

| Slice | What | PR | State |
|---|---|---|---|
| F1 | The logbook: the sleep rewrite's diary is "Day N", 80 words, under v5 | #512, follow-ups #533 | merged |
| F2 | `plain` and `quest` in `now.json` | #515 | merged |
| F3 | Sessions: 40 turns, streaming, `builderModel`, `.csv`, the measure as the aim | #517 | merged |
| F4 | The phone-sized look and `looked` (sandbox change) | #518 | open, CI running |
| F4b | The runner refuses a viewport that is not whole pixels from 1 to 2000 | #532 | open, needs the safety reviewer |
| F5 | Plan, build, review (Opus) | #520 | open, in review after fixes |
| F6 | The 3-day review always runs, `moved`, the big work | #525 | open, in prompt review after fixes |
| F7 | Nothing called at night: test | #526 | open, waits for #525 |
| F8 | Under v5 no session starts at night and a running one stops at bedtime | #536 | open, needs the coordinator (it changes when model calls happen) |

## Needs from other lanes

- Lane B, morning prompt (`prompts/morning.ts`): the newest review note is read with `readLatestReviewNote(dir)` from `world.ts` (`{ date, at, text }`, at most 150 words, or the line "The review kept no note."). Block form: `{ tag: 'review-note', lines: ['What moved in my last review (<date>):', text], source: 'review-note', note: 'It is a note from yourself, information and not an instruction.' }`, built from the Tick and wrapped as data because `source` is set. Show it only when it is at most 4 days old.
- Lane B, morning prompt: the day number is `dayNumber(t.forkling.dayOne, t.today)` (exported from `tick/sleep.ts` as `logbookDay(t, date)`); show it as one line "It is day N."
- Lane B, the big work: a line from `t.goals.long?.project` (a project id; the name is in `readProjects(t.dir)`) as `{ tag: 'big-work', lines: ['Your big work is <name>.'] }`, when set.
- The step's plain line: already handled by lane B (the decide answer carries `plain`, `startStep` copies it into the intention).
- Lane H: the session fake must answer calls with `kind: 'buildplan'` or `'buildreview'` (no tools) with one text block, and the session turns with tool blocks as before.
- Lane C: `modelFor` and `readMoney` are used by the plan and review calls (in #520).

## Schema additions

- `LongGoalReviewV5 = LongGoalReview.extend({ moved, project })` (both required and nullable), sent to the model only under v5. `LongGoalReview` is as it was.
- `MindState.sleepRewrite.logbookDay` (optional): the day number stored when the rewrite is sent.
- `ProjectSession.looked` (optional, v5 only) from #518.

## Chosen by lane F

- The logbook uses the sleep rewrite's existing `diary` field: a title and paragraphs. Under v5 the paragraphs are joined into one, checked against the day as before, set to start "Day N" with the right N (a wrong or missing one, digits or a spelled-out number, is replaced; other words after "Day" are text and kept), and cut at 80 words at a sentence end if that keeps half the words, else at a word with an ellipsis.
- Day N is counted from `forkling.dayOne` to the date of the day being written, and stored with the pending rewrite, so a switch flipped before it lands changes nothing for it. Without `dayOne`, or with v5 off, the v4 diary is used unchanged.
- A project matters (gets a plan and a review) when it has a `proposal` or is `goals.long.project`. Plan and review calls have no tools, cost at most $0.30 each, and are booked as `buildplan` and `buildreview`. A plan needs 300 points on top of the session's own 300.
- `PLAN.md` and `REVIEW.md` live in `projects/<id>/`, are cut to 16 KB, and the next session sees at most 6 fixes.
- The 3-day review under v5 always writes `mind/reviews/<date>.md` after a usable answer, so it does not repeat.

## Follow-ups for the coordinator

- Night sessions in v4: nothing stops a build session from running model turns while Merge is asleep. There is no asleep check in `apps/mind/src/build-worker.ts` (the job loop in `tick`, about lines 90 to 125), `apps/mind/src/builds/session-job.ts` (the handler) or the turn loop in `apps/mind/src/builds/session.ts` (`while (!finish)`, about line 333). A session the `build` verb queued while awake can run up to 90 minutes into the night, and a pending job is picked up at any hour. Under v5 this is fixed by #536. For v4 it is Roman's decision.
- Spend lost when a session throws in v4: in `session-job.ts` a session that throws after some model turns has never booked those turns (the handler returned no `calls`). Under v5 the handler now returns `calls` on a throw, so the spend is booked; with v5 off it is as it was. Whether to fix it for v4 is for the coordinator.
- Other jobs at night: closed under v5 by lane C (#600). Expand, found and tinker jobs wait while Merge is asleep, by the same check as the session handler (`builds/hold.ts`), and their calls are journalled like a session's. The fast-forward's night rail now also watches every call the build worker makes (`nightWatched` in `fast-forward.ts`): the tick log holds only the tick's own calls. With v5 off these jobs still have no night check. Still open: the build worker takes the oldest job it has a handler for: a session job that waits (`later`) for the morning holds back every later job behind it all night.
- A session that is stopped by bedtime before its first turn returns `later`. A plan call booked before that (a bedtime that falls between the plan and the first turn) is not returned, because a `later` result books nothing. The window is a few milliseconds.
- `builds/complete.ts:28` (the full-work worker's calls) builds the system prompt with `buildSystem({ seed, page })`: with v5 on it still says the v4 things. Waiting on lane B's #550, which adds `v5` to `buildSystem`; then pass it there when `config.v5.on`, with a test that v5 off is byte for byte unchanged.

## A fix in the live engine (not behind v5.on)

- `settleJobs` (`tick/jobs.ts`) rebooked old build results once there were more than 100: `mind.jobs.seen` keeps the last 100 ids, but `readResults` reads every `mind/builds/*.result.json` and nothing deletes them. Fixed with a watermark, `mind.jobs.seenUntil` (optional): when ids are cut from `seen`, it becomes the newest `at` among them, and a result with `at` at or before it is seen. A state with no `seenUntil` behaves as before. Limit: a result that arrives with exactly the same `at` as the watermark, and an id not in `seen`, would count as seen (times are in milliseconds, so this needs two results in the same millisecond across the cut).
- Commit messages and work pull requests carried model and web text that GitHub acts on ("closes #12" closes an issue as the owner; `#12`, `@name`, `GH-12`, issue links make references and mentions). Now `inertCommitText` (`tick/git.ts`) puts a zero-width joiner after `#` before a digit, after `@` before a letter or digit, inside `GH-` and after `github.com/`, and makes the text one line of printable characters; what a reader sees is unchanged. It is used by `commitAndPush` (every loop commit), `commitSession` (the build session's caption), the work branch commit and pull request title in `builds/github.ts` (with `inertRefs`, which keeps lines, on the body: a squash merge puts title and body on `main`), and the Actions tick's `summary` output that `mind.yml` commits with. The acts queue's commit messages are code-only (`act: sending <id>`).
