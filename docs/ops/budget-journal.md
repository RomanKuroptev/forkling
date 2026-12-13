# The budget journal: what to do when health shows a problem

Under v5 the mind writes each paid model call to `brain/budget-journal.jsonl` the moment it is made, and folds those lines into `brain/budget.json` at the start of the next tick. If the journal cannot be trusted, the mind stops **every** model call (the month counts as spent) until someone looks. Health then shows one of these:

- `spend.journal: "too long"`: more than 1,000 lines piled up because ticks keep failing before they finish.
- `spend.journal: "unreadable"`: a line in the journal is broken, or lines are missing, or `brain/budget.json` itself does not read.
- `spend.journal: "unwritable"`: the mind could not write a line, usually because the disk is full.

Merge spends nothing while this shows, so there is no hurry and nothing is lost by waiting.

**The journal is the server's own file and is never committed.** It is not on GitHub, and git does not track it (the engine leaves it out of every commit). Only `brain/budget.json` is in the repo. If the server's disk is ever lost and Merge's repo is cloned again, the lines that were not yet folded into `brain/budget.json` are gone with it, the same as any change to `brain/budget.json` that was not pushed yet.

**At the fresh start**, if `git ls-files brain/budget-journal.jsonl` in Merge's world prints the file name, untrack it once (the mind stopped):

```bash
git rm --cached brain/budget-journal.jsonl
git commit -m "chore: the budget journal is the server's own file"
git push
```

**Two rules:** stop the server before you touch anything, and never edit anything in `brain/` while the server runs (its own writes and pushes then fail).

## Look first

1. Open health in a browser: https://merge-mind.duckdns.org/health and find `journal` under `spend`.
2. Log in to the server:

   ```bash
   ssh root@5.189.149.243
   ```

3. Stop the mind (it finishes the tick it is in and commits, up to 2 minutes):

   ```bash
   sudo systemctl stop forkling-mind
   ```

4. Then follow the part below for what health showed.

## "too long"

Ticks are failing before they write. The journal itself is fine and holds real spend: **do not delete it**.

1. Look at why ticks fail:

   ```bash
   journalctl -u forkling-mind -n 200 --no-pager
   ```

2. Copy the error lines into Claude Code and ask for a fix. Once a release with the fix is deployed (see [`server.md`](server.md), "Deploy a release"), start the mind:

   ```bash
   sudo systemctl start forkling-mind
   ```

3. The first tick that finishes folds the whole journal in, empties it, and the warning goes away by itself.

## "unwritable"

1. See if the disk is full (look at `Use%` for `/`):

   ```bash
   df -h /
   ```

2. If it is at or near 100%, free space by trimming old system logs:

   ```bash
   sudo journalctl --vacuum-size=200M
   ```

3. Check the files belong to the `forkling` user:

   ```bash
   ls -l /var/lib/forkling/world/brain/
   ```

   If a file there does not show `forkling forkling`, fix it:

   ```bash
   sudo chown -R forkling:forkling /var/lib/forkling/world/brain
   ```

4. Start the mind:

   ```bash
   sudo systemctl start forkling-mind
   ```

5. The warning goes away after the next tick that finishes. If it comes back, use the Claude Code prompt at the end.

## "unreadable"

Something in the journal, or `brain/budget.json`, is broken. Keep a copy, then let Claude Code sort it out.

1. Keep a copy of both files outside the world:

   ```bash
   sudo cp /var/lib/forkling/world/brain/budget-journal.jsonl /root/budget-journal-$(date +%F).jsonl
   sudo cp /var/lib/forkling/world/brain/budget.json /root/budget-$(date +%F).json
   ```

   (A "No such file" message for one of them is fine.)

2. Show what is in them, and copy everything it prints:

   ```bash
   sudo tail -n 20 /var/lib/forkling/world/brain/budget-journal.jsonl; echo; sudo head -c 400 /var/lib/forkling/world/brain/budget.json
   ```

3. Paste it into the Claude Code prompt below. Leave the mind stopped until Claude Code says the files are fixed, then start it:

   ```bash
   sudo systemctl start forkling-mind
   ```

## The Claude Code prompt

Paste this into your Claude Code in the forkling repo, with what the server printed after it:

> Merge's server shows a budget journal problem in health (`spend.journal` is `<too long / unreadable / unwritable>`). I have stopped the mind (`forkling-mind`). Read `docs/ops/budget-journal.md` and the journal code in `apps/mind/src/budget.ts` (`readBudgetJournal`, `foldBudgetJournal`). Below is the end of `brain/budget-journal.jsonl` and the start of `brain/budget.json` from the server. Tell me in simple numbered steps, with commands ready to paste, how to fix the files so no paid call is lost or counted twice: every line with `n` above `journalN` in `budget.json` is real spend that must end up in `spentUsd`. Copies are in `/root/`. Do not tell me to start the mind until the files are right.
>
> (paste here)
