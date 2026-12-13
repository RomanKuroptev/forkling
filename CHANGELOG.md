# Changelog

Engine releases, newest first. Dates are the tag dates in git (UTC); a release may have reached the server a day later. Every release is a git tag on `main`; the release PR number is in brackets. Product decisions behind these releases are in [`docs/decisions/`](docs/decisions/).

## Unreleased

### Fixed
- Build results are no longer booked again once there are more than 100 of them: the settled-jobs check now keeps a time watermark (`mind.jobs.seenUntil`) for the ids it drops from its last-100 list (#561). This fix is in the live engine, not behind `v5.on`.
- Model and web text in commit messages and work pull requests (build-session captions, tick summaries, work titles and ideas) can no longer close issues, mention people or link to issues on GitHub. The text reads the same (#572). Not behind `v5.on`.
- A souvenir's quote must hold whole numbers: "$5" is no longer a quote of a page that says "$5,000" (#573, #548). Not behind `v5.on`.
- Temporary files (`*.tmp`) are never committed to a world (#566). Not behind `v5.on`; Merge's own `mind.yml` gets the change at the fresh start.

### Changed
- Walls have faint seams, so a wall seen close up still reads as a wall; the phone view has a slightly wider lens (#546). Not behind `v5.on`.

## v0.19.4 — 2026-11-23 (#492)
- The server starts Merge's `pages.yml` after it pushes something Merge made, at once and then at most every 30 minutes (#490). Needs "Actions: Read and write" on the server's token (open TODO in [`docs/ops/server.md`](docs/ops/server.md)).
- Merge sits on the front of its chair, clear of the backrest (#491). Its tail still clips the backrest.

## v0.19.3 — 2026-11-23 (#488)
- Merge perches on the chair or stool at its desk and workbench (closes #461).
- Brass label plates under framed pictures: Merge's first tool request, the "tiny label plate".
- Visitor notes indoors lie on the floor.

## v0.19.2 — 2026-11-21 (#483)
- New sources: GitHub rising (#467), Dwitter as a code feed (#470, #477), Lemmy c/memes and c/showerthoughts, skipping NSFW (#472, #476); a meme sees its template picture (#469).
- Dropped: Imgflip Top New (its terms, #475) and Bluesky (Roman, #480).
- Back off on credit and billing errors; the credit state on `/health` and in the watchdog (#481).
- `migrate-fresh` with `--start-points` (#479, #482): Merge's fresh start (old life tagged `merge-v1` in Merge's repo, kept under `archive/v1/`).

## v0.19.1 — 2026-11-20 (#466)
- Fixes from the first live `/qa` run: Merge sees real visits and its work check results (#446), climbable stairs (#457), a clear walk in to Home (#459), Merge steps aside for visitors at night (#464).

## v0.19.0 — 2026-11-20
- Audit harness Phase 1 (QR) fixes (#445): rooms, paths, signs, furniture colours and the Workshop's screens fixed in the world checks; wake before the morning plan (#419); no guessed Wikipedia links (#407).

## v0.18.0 — 2026-11-19 (#256)
- Spec v4 R2: all spec v4 lanes finished and live.

## v0.17.2 — 2026-11-18
- Sandbox socket retry.

## v0.17.1 — 2026-11-18
- Sandbox runner fix.

## v0.17.0 — 2026-11-18 (#236)
- Spec v4 R1: lanes A to C, step 3 code (the sandbox), look L3 to L4, fast-forward fixes; workflows pinned.

## v0.16.0 — 2026-11-17 (#177)
- Fixes from the 2026-11-17 audit; workflows pinned.

## v0.15.0 — 2026-11-16 (#166)
- Make Merge fun: new seed, faster topic changes, reading that reads, creative pieces on Sonnet.

## v0.14.0 — 2026-11-16 (#154)
- Release pins; the unused visitor-event trigger removed from `mind.yml`.

## v0.13.1 — 2026-11-14 (#131)
- Migrated places are not counted as new builds.

## v0.13.0 — 2026-11-14 (#128)
- W5 land and places, W6 slices 1 to 8 (expand and found).

## v0.12.1 — 2026-11-12 (#82)
- W4 patch: the work check's browser runs with its sandbox on; AppArmor profile fixed. First release on the server (cut-over 2026-11-12).

## v0.12.0 — 2026-11-12 (#79)
- W4: the workshop and works.

## v0.11.0 — 2026-11-12 (#63)
- W3: the mind on a server (systemd loop, `/health`, `/now.json`, deploy workflow, watchdog).

## v0.10.0 — 2026-11-12 (#56)
- W2: wandering the allowed web.

## v0.9.0 — 2026-11-11
- W1: the nine verbs, the daily allowance, no pet.

## v0.8.0 — 2026-11-01
- Review fixes: replan, plan owns the body, tick log and health, builder reports, memory and feelings.

## Pet era (v0.4.0 to v0.7.3) — 2026-10-31
- v0.7.0 to v0.7.3: M7 (eye camera, builds, contraptions, code).
- v0.6.0: M6 art. v0.5.0 and v0.5.1: M5, a body that makes things; long goals.
- v0.4.0 to v0.4.2: M4, the mind wakes up; keyless auth; retry a rejected plan.
- See [`docs/milestones-done.md`](docs/milestones-done.md).
