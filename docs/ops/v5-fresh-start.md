# The v5 fresh start: runbook

How Merge goes from the live v4 life (engine v0.19.4, `v5.on` off) to day 1 of v5. Do the steps in order. Each step says who does it:

- **Claude** means a Claude Code session on Roman's PC, in `C:\Code\forkling`, after Roman has said go for that part.
- **Roman** means only Roman can do it. Each of his steps is clicks in a browser or one line to paste.

Nothing here has been run. Nothing in it deletes anything: the old life goes to `archive/v2/` in Merge's repo and stays one click away under the tag `merge-v2`.

**The short version for Roman.** You do four things: two clicks on a GitHub token (step 2), one look at a switch in the Claude Console (step 3), "go" for the server changes and the fresh start (steps 4 and 8), and a look at Merge's repo on the first morning (step 10). Claude does the rest and says what it did.

Words used below: `<day one>` is the date of Merge's first v5 morning, like `2026-12-17`. `<IPv4>` is `5.189.149.243` ([`server.md`](server.md)).

## Before anything: what must be true

- [ ] The pull requests of 15 December are merged and CI on `main` is green (this runbook's own PR, the site's look fixes, the test adapter's mark, the other build jobs in the budget journal, the fast-forward fixtures).
- [ ] `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm qa fast` pass on `main`.
- [ ] Roman has looked at the starting blocklist (`apps/mind/src/web/blocklist.ts`; in plain words in [`../spec/v5/lanes/A.md`](../spec/v5/lanes/A.md)). It was merged without his look. A host he wants added goes in `mind/config.json` as `blocklist`, or in a PR.

## 1. Release v0.20.0 (Claude, Roman's go)

Everything since v0.19.4 ships in one release, v0.20.0. There is no v0.19.5 first ([decision](../decisions/2026-12-15-fresh-start-choices.md)). With `v5.on` off, v0.20.0 behaves as v0.19.4 plus the fixes listed in `CHANGELOG.md`, so Merge's v4 life keeps running on it until step 8.

1. On `main`, clean tree: move the "Unreleased" part of `CHANGELOG.md` under a new heading `## v0.20.0 — <date> (#<release PR>)`, set `FORKLING_REF: v0.20.0` in `templates/forkling-world/.github/workflows/*.yml` (mind, pages, validate, watchdog), update `STATUS.md`. One release PR; merge it when CI is green.
2. Run the checks, then tag and push:

   ```bash
   pnpm typecheck && pnpm test && pnpm build
   git tag v0.20.0 && git push origin v0.20.0
   git ls-remote --tags origin v0.20.0
   ```

3. Deploy it: in GitHub, `RomanKuroptev/forkling`, **Actions → deploy → Run workflow**, tag `v0.20.0` ([`server.md`](server.md), "Deploy a release"). Wait for "up on v0.20.0 (was v0.19.4)".
4. Check:

   ```bash
   curl -s https://merge-mind.duckdns.org/health
   ```

   Expect `up: true`, `sandbox: ok`, no new warning. Merge is still its v4 self.
5. Do **not** pin `FORKLING_REF` in Merge's repo by hand this time: step 8 writes Merge's workflows from the template, pinned to v0.20.0, in the fresh-start commit. Until then Merge's workflows stay on v0.19.4, which is fine (they build the site and validate pull requests; the mind runs on the server).

## 2. The token gets two more rights (Roman)

The server's GitHub token must be able to open issues (proposals, acts, the ledger, hints) and to start the site's rebuild. This is the one token that is in `/etc/forkling/mind.env` on the server.

1. Open https://github.com/settings/personal-access-tokens in a browser (GitHub → your picture, top right → **Settings** → **Developer settings**, at the very bottom left → **Personal access tokens** → **Fine-grained tokens**).
2. Click the token that is for the `merge` repository.
3. Click **Edit** (if GitHub asks for your password or a code, give it).
4. Under **Repository access**, check that only `RomanKuroptev/merge` is selected. Do not change it.
5. Under **Permissions → Repository permissions**, find **Issues** and set it to **Read and write**.
6. In the same list, find **Actions** and set it to **Read and write**.
7. Leave everything else as it is (Contents stays Read and write). Click **Update** at the bottom.
8. The token's text does not change, so nothing has to be copied to the server. If GitHub shows you a new token text anyway, stop and tell Claude: do not paste it into a chat.

Tell Claude "token done".

## 3. Web search is on for the API key's organisation (Roman)

Merge's search uses Anthropic's web search tool. It works unless an administrator switched it off.

1. Open https://platform.claude.com/settings/capabilities and log in with the account that owns Merge's API key.
2. Find **Allow web search**. It must be **on**. If it is off, switch it on.
3. Leave the domain lists empty.

Tell Claude "search is on". If it is off on day 1, nothing breaks: a search books nothing and Merge is told search is not available.

## 4. The server: its own addresses, and PrivateTmp (Claude, Roman's go)

These change the server, so Claude does them only after Roman says go. The mind keeps running; the new line is read at the next start (step 9).

1. Log in and read the server's public IPv6 address:

   ```bash
   ssh root@5.189.149.243
   ip -6 addr show scope global
   ```

   The address is the `inet6` value without the `/64` at its end (it does not start with `fe80`). If there is no such line, the server has no public IPv6: use the IPv4 alone.
2. Add the line to the keys file, without showing the file's other lines (never print this file into a chat):

   ```bash
   grep -c '^FORKLING_PUBLIC_ADDRESSES=' /etc/forkling/mind.env
   ```

   If that prints `0`:

   ```bash
   echo 'FORKLING_PUBLIC_ADDRESSES=5.189.149.243,<IPv6>' >> /etc/forkling/mind.env
   grep '^FORKLING_PUBLIC_ADDRESSES=' /etc/forkling/mind.env
   ```

   Without this line the open web, search and the fact check's page reads stay off under v5, and `/health` warns "the open web is off: FORKLING_PUBLIC_ADDRESSES is not set".

   Then check that the server can look up a public name the way the engine does (it asks the DNS servers directly; a test machine whose only DNS server was a local helper read no page for a whole run on 15 December):

   ```bash
   node -e "new (require('dns').Resolver)({timeout:2000,tries:2}).resolve4('example.com',(e,a)=>console.log(e?'FAILED: '+e.code:'ok'))"
   ```

   It must print `ok`. If it prints `FAILED`, stop here: Merge could search but not read a page. After the start, `/health` says the same with the warning "the open web cannot look up names".
3. Check that the mind has its own temporary folder (the act queue's lock file lives there and must not outlive a restart):

   ```bash
   systemctl show forkling-mind -p PrivateTmp
   ```

   Expect `PrivateTmp=yes`. If it says `no`, the installed unit is older than the one in the repo (`deploy/forkling-mind.service` has `PrivateTmp=true`): install the repo's unit again with `bash /opt/forkling/engine/deploy/setup.sh` (safe to run again; it does not start or stop the service), then `systemctl daemon-reload`, and check again. The change takes effect at the next start (step 9).

## 5. The labels (Claude)

Merge's repo has no labels. The server opens issues with `proposal`, `act`, `ledger` and `hints`, and Roman answers with `yes`, `no`, `later`, `kept` and `dropped`, which the server can never set or create.

```bash
pnpm --filter @forkling/mind setup-labels --repo RomanKuroptev/merge
pnpm --filter @forkling/mind setup-labels --repo RomanKuroptev/merge --apply
pnpm --filter @forkling/mind setup-labels --repo RomanKuroptev/merge
```

The first line lists what is missing (9 of 9 on 15 December), the second creates them, the third must say "has all 9 labels".

## 6. Rehearsal on a throwaway clone (Claude)

No push, no model call, nothing spent. Use a new empty folder outside the repo.

1. Clone Merge and cut the clone loose, so nothing can be pushed from it:

   ```bash
   git clone https://github.com/RomanKuroptev/merge.git C:/Code/merge-rehearsal
   git -C C:/Code/merge-rehearsal remote remove origin
   git -C C:/Code/merge-rehearsal ls-files brain/budget-journal.jsonl
   ```

   The last line must print nothing (the budget journal is not tracked in Merge's repo; checked on 15 December).
2. The dry run. Read every line:

   ```bash
   pnpm --filter @forkling/mind migrate-fresh --world C:/Code/merge-rehearsal --archive v2 --v5 --ref v0.20.0 --start-points 600 --day-one <day one>
   ```

   Expect: the old life's folders moved to `archive/v2/`; the fresh files written; `mind/state.json` with 600 start points for `<day one>`; `dayOne` set; `v5.on` set; the seed before and after, differing by the one approved sentence; `brain/credits.json` and `.gitignore` written; five workflows written, `FORKLING_REF` v0.20.0; `ownerName` Roman; `mind/powers.json` and `mind/hints.json` written as empty lists (the engine writes each only when a power or a hint changes; without them the quest page says "What powers it has is not known" and "Whether there are hints is not known", with them it says there are none yet). No `tipUrl` line.
3. Apply it, and run it once more to see "nothing to do":

   ```bash
   pnpm --filter @forkling/mind migrate-fresh --world C:/Code/merge-rehearsal --archive v2 --v5 --ref v0.20.0 --start-points 600 --day-one <day one> --apply
   pnpm --filter @forkling/mind migrate-fresh --world C:/Code/merge-rehearsal --archive v2 --v5 --ref v0.20.0 --start-points 600 --day-one <day one> --apply
   git -C C:/Code/merge-rehearsal diff -- self/seed.md mind/config.json .github/workflows/mind.yml
   ```

   In the diff: the seed gains only the sentence; the config gains only `v5`; `mind.yml` loses the `repository_dispatch` trigger and its `git add -A` now leaves out `*.tmp` and `brain/budget-journal.jsonl`. The secret and variable names in the workflows are the same as before (`ANTHROPIC_API_KEY`, `MIND_URL`, `GITHUB_TOKEN`).
4. One simulated day with fakes (no key, nothing spent):

   ```bash
   pnpm --filter @forkling/mind fast-forward --world C:/Code/merge-rehearsal --days 1 --start <day one> --dry-run
   ```

   It must wake, plan and write "Day 1" in the logbook. Read the printed summary.
5. Build the site from it and look at the front page:

   ```bash
   pnpm --filter @forkling/site build --world C:/Code/merge-rehearsal --out C:/Code/merge-rehearsal-site --no-viewer
   ```

   Open `C:/Code/merge-rehearsal-site/index.html`: the v5 front page, with "$0 of $23 earned this month" and no tip button (no `tipUrl` is set, and the site shows the button only with one).
6. Delete `C:/Code/merge-rehearsal` and `C:/Code/merge-rehearsal-site`. Tell Roman what the rehearsal showed. **Stop here if anything differed.**

## 7. Pick the night (Roman)

The fresh start runs while Merge sleeps: after 23:00 and before 05:00, Stockholm time. `<day one>` is the date of the morning after. Say "go for the fresh start, day one is `<date>`".

Why at night: the start points are for `<day one>`. If Merge were awake before that date, it would take a daily grant early and another on day one.

## 8. The fresh start (Claude, Roman's go)

If it is past 05:00 Stockholm when you get here, stop and wait for the next night.

1. Stop the mind (it finishes its tick and pushes, up to 2 minutes) and check the server's copy is the same as GitHub's:

   ```bash
   ssh root@5.189.149.243
   systemctl stop forkling-mind
   sudo -u forkling -H git -C /var/lib/forkling/world status --short --branch
   sudo -u forkling -H git -C /var/lib/forkling/world log -1 --format=%H
   ```

   `status` must show no changed file and no "ahead". Note the commit.
2. On Roman's PC, a fresh clone in a new empty folder. Its head must be the commit from step 1. Tag the old life and push the tag:

   ```bash
   git clone https://github.com/RomanKuroptev/merge.git C:/Code/merge-fresh
   git -C C:/Code/merge-fresh log -1 --format=%H
   git -C C:/Code/merge-fresh tag merge-v2
   git -C C:/Code/merge-fresh push origin merge-v2
   git -C C:/Code/merge-fresh ls-files brain/budget-journal.jsonl
   ```

   If the last line prints the file's name (it should not), run `git -C C:/Code/merge-fresh rm --cached brain/budget-journal.jsonl` before step 4.
3. The dry run, in the engine checkout at `v0.20.0`. It must read the same as the rehearsal:

   ```bash
   pnpm --filter @forkling/mind migrate-fresh --world C:/Code/merge-fresh --archive v2 --v5 --ref v0.20.0 --start-points 600 --day-one <day one>
   ```

4. Apply, commit, push, and check the push arrived:

   ```bash
   pnpm --filter @forkling/mind migrate-fresh --world C:/Code/merge-fresh --archive v2 --v5 --ref v0.20.0 --start-points 600 --day-one <day one> --apply
   git -C C:/Code/merge-fresh add -A
   git -C C:/Code/merge-fresh commit -m "fresh start: Merge v2 archived, v5 on"
   git -C C:/Code/merge-fresh push origin main
   git -C C:/Code/merge-fresh ls-remote origin main
   git -C C:/Code/merge-fresh log -1 --format=%H
   ```

   The last two lines must show the same commit. The push is made from the PC, not the server, because it changes workflow files: a token needs GitHub's "Workflows" permission for that, and the server's token should not have it.
5. On the server, take the new commit into the server's copy:

   ```bash
   sudo -u forkling -H git -C /var/lib/forkling/world pull --ff-only
   sudo -u forkling -H git -C /var/lib/forkling/world log -1 --format='%H %s'
   ```

   It must show "fresh start: Merge v2 archived, v5 on".

Not changed by any of this: `brain/budget.json` (the month's spend and the $15 cap stay), `mind/tools.json`, `mind/sources.json`, the tick log, the visitors and their notes, `archive/v1/` and the pet-era archive.

## 9. Start, and check (Claude)

`v5.on` is read once, when the service starts.

1. Start it:

   ```bash
   systemctl start forkling-mind
   systemctl show forkling-mind -p PrivateTmp
   journalctl -u forkling-mind -n 30 --no-pager
   ```

2. Health:

   ```bash
   curl -s https://merge-mind.duckdns.org/health
   ```

   Expect `up: true`, `sandbox: ok`, a `quest` block under `spend`, and none of these warnings: "the open web is off: …", "push failing", "budget journal …".
3. The two pinned issues. Within about 10 minutes of the start the server opens the ledger and the hints issue (it does this asleep too):

   ```bash
   gh issue list --repo RomanKuroptev/merge --state open
   ```

   If neither is there, look for a 403 in `journalctl -u forkling-mind --since "15 min ago" | grep -i issue`: that is the token's Issues right (step 2).
4. Rebuild the site, a fresh run (not "Re-run jobs"):

   ```bash
   gh workflow run pages.yml --repo RomanKuroptev/merge
   gh run list --repo RomanKuroptev/merge --workflow pages.yml --limit 1
   ```

   When it is green, open https://romankuroptev.github.io/merge/ : the v5 front page, day 1 from `<day one>` on.
5. Write what was done in `STATUS.md`, `CHANGELOG.md` (if anything changed) and `docs/spec/v4/lanes/server-log.md`, with the commit ids.

## 10. The first morning (Roman, with Claude)

Merge wakes at about 07:00 Stockholm time (later at a weekend).

- **Roman:** open https://github.com/RomanKuroptev/merge/issues . Two new issues should be there: **"Merge's ledger"** (label `ledger`) and **"Hints for Merge"** (label `hints`). The server opens them within minutes of its start, so they are likely there before Merge wakes. On each, click **Pin issue** in the right-hand column, so they stay at the top. These are where you book money (`earned 3.50 where note`, `gift 5.00 note`) and leave hints.
- **Claude:** `/health` again (no warning, `spend.monthUsd` moving); the tick log shows a morning plan with a plain line on each step; `mind/state.json` has 600 points for `<day one>` and one grant, "fresh start"; the first wander with a search books a `search` call. If no issue opened, the journal says why: `journalctl -u forkling-mind --since today | grep -i issue` (a 403 means the token's Issues right, step 2).
- **In the first three days:** a map of ways (`quest/ways.json`) on day 1, a first proposal issue by about day 3. Roman answers a proposal by adding the label `yes`, `no` or `later` from his phone.
- **Spend:** the model cap is $15 for the month; the fresh start does not reset the month's spend.

## Rollback

From the lightest to the heaviest. Each one starts with `systemctl stop forkling-mind` and ends with `systemctl start forkling-mind` and a look at `/health`.

1. **Switch v5 off, same engine.** With `v5.on` off, v0.20.0 behaves as v0.19.4. In a fresh clone on the PC: set `"v5": { "on": false }` in `mind/config.json`, commit, push, then `git pull --ff-only` in the server's copy (step 8.5). The v5 files stay where they are and are not read. Merge keeps its new, empty memory.
2. **Back to the old engine.** Deploy `v0.19.4` ([`server.md`](server.md), "Rollback"). First, in Merge's repo: take the whole `v5` key out of `mind/config.json` (v0.19.4 does not know it, and would switch every variety rule off with a warning), and set `FORKLING_REF: v0.19.4` in the four workflows. **If `mind/powers.json` has `unreadableSince` on any power, remove that field first:** an engine older than #576 (every release before v0.20.0) cannot read the file with it ([`../spec/v5/lanes/C.md`](../spec/v5/lanes/C.md), "Rollback note").
3. **Undo the fresh start.** The old life is at the tag `merge-v2`. In a fresh clone: `git revert <the fresh-start commit>`, push, pull on the server. Do this only in the first hours: after Merge has lived in the new world, a revert clashes with its new files, and then it is better to copy the wanted folders back out of `archive/v2/` by hand in a new commit. Never force push.

The labels, the token's rights, the server's address line and PrivateTmp do no harm with v5 off and can stay.

## What only Roman can do

1. Step 2: the token's Issues and Actions rights.
2. Step 3: the web search switch in the Claude Console.
3. Say go: for the release (step 1), the server changes (step 4), the night and the fresh start (steps 7 and 8).
4. Step 10: pin the two issues, and from then on answer proposals with a label.
5. Before the first real adapter (not needed for the launch): a separate GitHub account for Merge, and a tip link (`tipUrl`) when he has a tip account.
