# Harness spend (real model runs)

Budget: $10 a month (D1), separate from Merge's $23. Every real run has its own `--cap`. Add one line per run; stop real runs when the month's total reaches $10.

| Date | Lane | Run | Cap | Spent | Month total |
|---|---|---|---|---|---|
| 2026-11-20 | B | QB.8: real fast-forward on `day-0`, 7 days, 2 seeds side by side, `--sessions --capture-prompts --web-snapshot` | $3.00 ($1.50 a seed) | $2.42 (seed 0 $1.52, stopped at its cap after 5.7 days; seed 1 $0.90) | $2.42 |
| 2026-11-19 | QR | PR #388 3-day check, first wording (`day-0`, 1 seed, snapshot) | $1.00 | $0.42 | $2.84 |
| 2026-11-19 | QR | PR #389 3-day check (`day-0`, 1 seed, snapshot) | $1.00 | $0.46 | $3.30 |
| 2026-11-19 | QR | PR #388 3-day check, reworded (`day-0`, 1 seed, sessions) | $1.00 | $0.33 | $3.63 |
| 2026-11-19 | QR | PR #401 3-day check (`day-0`, 1 seed, sessions) | $1.00 | $0.35 | $3.98 |
| 2026-11-20 | QR | `/qa release` real run on `day-7`, 7 days, 2 seeds, sessions (seed 0 on 8eee38e, seed 1 on fc490a6) | $3.00 ($1.50 a seed) | $1.65 (seed 0 $0.50, seed 1 $1.16) | $5.63 |
| 2026-11-20 | QR | PR #446 3-day check (`day-7`, 1 seed, sessions) | $1.00 | $0.62 | $6.25 |
| 2026-11-20 | QR | Lemmy source trial rerun (#462, closed; Lemmy dropped) | $0.10 | $0.003 | $6.25 |
| 2026-11-20 | sources | Source trials: Dwitter, Imgflip Top New (2 runs, dropped), Lemmy c/memes and c/showerthoughts, Bluesky (2 runs) | $0.10 each | $0.028 | $6.28 |
| 2026-11-20 | sources | 3-day check, first pair (old snapshot: did not reach the new sources), v0.19.1 and main, 1 seed each | $2.00 | $1.07 | $7.35 |
| 2026-11-20 | sources | 3-day check, second pair, stopped on day 3 when the API credit ran out (results not used) | $2.00 | about $0.71 | $8.06 |
| 2026-11-21 | sources | Dwitter code-feed trial rerun with credit (#477) | $0.10 | $0.003 | $8.06 |
| 2026-11-21 | sources | 3-day check on the new snapshot, v0.19.1 ($0.602) and main ($0.639), 1 seed each, sessions | $2.00 | $1.24 | $9.30 |
| 2026-11-21 | fresh start | 1-day real run on a migrated copy of Merge (500 start points), sessions | $0.50 | $0.17 | $9.47 |

## December 2026

The month starts again at $0. Roman approved these runs on 14 December as $4, then about $1 more, then $0.60 (about $5.60 in all), which is under the month's $10.

All seven are v5 fast-forward runs with real models on the recorded web (`--web-recorded`: nothing real is reached, and a recorded search is not billed), run on 14 December 2026 for the v5 build (`STATUS.md`, the build log of 14 December; the faults they found are fixed in #597). The amounts are each run's real bill, in the order they were reported to Roman. The cap of each run was not written down here, except the one `STATUS.md` names.

| Date | Lane | Run | Cap | Spent | Month total |
|---|---|---|---|---|---|
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 1) | within the approval | $0.266 | $0.27 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 2) | within the approval | $0.381 | $0.65 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 3) | within the approval | $0.938 | $1.59 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 4) | within the approval | $1.288 | $2.87 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 5; `--cap 0.6`, held on the run's own count before the cap counted searches) | $0.60 | $0.612 | $3.49 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 6) | within the approval | $0.628 | $4.11 |
| 2026-12-14 | v5 | Fast-forward, real models, recorded web (run 7) | within the approval | $0.549 | $4.66 |
| 2026-12-15 | v5 | Fast-forward, real models, real web, 3 days on a migrated clone of Merge (Roman's go, 15 December; stopped at its cap after 2.6 days; no search source in a real run, so 0 searches and no proposal check) | $1.00 | $1.003 | $5.66 |
| 2026-12-15 | v5 | Fast-forward, real models, real web and live search, 3 days on a migrated clone of Merge (Roman's go, 15 December; 14 searches for $0.168; no page read: the machine's DNS) | $1.00 | $0.933 | $6.60 |
| 2026-12-15 | v5 | Fast-forward, real models, real web and live search, 3 days on a migrated clone of Merge with `--dns 1.1.1.1,8.8.8.8` (Roman's go, 15 December; stopped at its cap after 2.3 days; open-web pages read and quoted on the map of 13 ways; 3 searches for $0.038; no proposal yet, so the second reader did not run) | $1.00 | $1.005 | $7.60 |
| 2026-12-15 | v5 | Fast-forward, the third run's world continued for 2 days from 19 December (Roman's go, 15 December; stopped at its cap after 1.6 days; 3 searches for $0.036; the map grew to 18 ways; Merge redrew its map each day with a `propose ways` step and wrote no proposal, so the second reader did not run) | $0.50 | $0.500 | $8.10 |
| 2026-12-16 | v5 | The proposal's second reader alone, on real Sonnet: two hand-made proposals on a page Merge had quoted, read by the engine's own reader (Roman's go, 16 December, up to $0.25). The honest one: every fact yes, verdict send, 4 omissions listed for Roman. The overclaiming one: main claim no, 2 statements contradicted, verdict return | $0.25 | $0.03 | $8.13 |

December so far: **$8.13** of $10.
