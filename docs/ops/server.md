# Server and deploy runbook

## The server

| | |
|---|---|
| Provider | Contabo Cloud VPS 4 |
| Name | `merge-mind.duckdns.org` (IP `5.189.149.243`, already public in `STATUS.md`) |
| OS | Ubuntu 24.04.5, x86_64 |
| Price | €6.88 a month incl. VAT (about $7.40) |
| Live since | 2026-11-12 (cut-over from the Actions tick on v0.12.1) |
| Service | systemd unit `forkling-mind` (the mind loop), Caddy in front for HTTPS |
| Users | `forkling` runs the mind, `deploy` runs deploys |
| Engine checkout | `/opt/forkling/engine` |
| World clone | `/var/lib/forkling/world` |
| Keys | `/etc/forkling/mind.env` (never commit it, never paste it into a chat) |

SSH: `ssh root@5.189.149.243` (known_hosts holds the server under its IP, so the DNS name gives "Host key verification failed").

The mind runs here; the visitor's browser is only the body and never calls an LLM.

## Deploy a release

1. In GitHub, `RomanKuroptev/forkling`, **Actions → deploy → Run workflow**, and type the tag (like `v0.19.4`).
2. The workflow logs in as `deploy` and runs `deploy/deploy.sh <tag>`: check out the tag, install from the lockfile, write `FORKLING_REF`, restart `forkling-mind`, wait for `/health`.
3. Check it:

   ```bash
   curl -s https://merge-mind.duckdns.org/health
   ```

**Manual fallback** (if the workflow cannot log in), on the server:

```bash
sudo -u deploy -H bash /opt/forkling/engine/deploy/deploy.sh <tag>
```

Releases also pin the tag in Merge's repo workflows (`mind.yml`, `pages.yml`, `watchdog.yml`, `validate.yml`) and end by dispatching Merge's `pages.yml` and looking at the live world.

## Rollback

- `deploy.sh` prints the tag it replaced and keeps it in `~deploy/previous-tag`. Deploy that tag the same way.
- Stop and start: `sudo systemctl stop forkling-mind` finishes the tick in progress and commits (up to 2 minutes); `sudo systemctl start forkling-mind`.
- Logs: `journalctl -u forkling-mind -f`.
- Back to the Actions tick, or a lost disk: [`../spec/w3-runbook.md`](../spec/w3-runbook.md) section 9.

## Watchdog

`watchdog.yml` in Merge's repo runs every 30 minutes and reads `/health`. It fails (and GitHub emails Roman) when the last thought is more than 20 minutes old while Merge should be awake, when the server does not answer in waking hours, or when `/health` reports the credit empty. It needs the repo variable `MIND_URL=https://merge-mind.duckdns.org` and must be enabled once under Actions.

## Merge's site (GitHub Pages)

- The server dispatches Merge's `pages.yml` after a push that carried something Merge made (at once, then at most every 30 minutes). The `*/30` schedule is the fallback; GitHub often runs it only every 4 to 8 hours.
- **Lesson:** when a Pages deploy glitches, **start a fresh run** (Run workflow), don't use "Re-run jobs".

## Budget

- Model cap **$15** a month (`capUsd` in `brain/budget.json`) plus the server about **$7.40** = about **$22.40** a month. The hard rule is at most $23 including the server (CLAUDE.md).
- Extra money: the effective cap is `capUsd` plus that month's credits in `brain/credits.json`. With `v5.on` off (v4), Roman adds the entries by hand. **Under v5 only the server writes `brain/credits.json`,** from Roman's comments on the ledger issue (`earned 3.50 where note`, `gift 5.00 note`, `spent 4.00 what`; `docs/spec/v5/decided.md` section 6): Roman no longer edits the file, a gift raises the cap, and earned money raises it only above $23 in a month.
- `/health` reports when the Anthropic account's credit is empty (since v0.19.2); the mind then backs off, and the watchdog fails so Roman gets an email.
- Under v5, `/health` `spend.journal` means the budget journal cannot be trusted and every model call has stopped: follow [`budget-journal.md`](budget-journal.md).

## What v5 needs from the server and the accounts

None of this matters while `v5.on` is off. All of it must be true before the v5 fresh start; the steps, in order and ready to paste, are in [`v5-fresh-start.md`](v5-fresh-start.md).

- [ ] **The token: "Issues: Read and write" and "Actions: Read and write"** on `RomanKuroptev/merge` (Roman). Without Issues the server can open no proposal, act, ledger or hints issue (a 403 in the journal); without Actions the site is not rebuilt after a push (the open TODO below).
- [ ] **Web search switched on for the API key's organisation** (Roman): "Allow web search" on https://platform.claude.com/settings/capabilities . When it is off, a search call fails with a 400, books nothing, and Merge is told search is not available.
- [ ] **`FORKLING_PUBLIC_ADDRESSES=<IPv4>,<IPv6>` in `/etc/forkling/mind.env`**: the server's own public addresses (`5.189.149.243` and the address `ip -6 addr show scope global` shows), so the address check can refuse them. Without the line the open web, search and the fact check's page reads stay off and `/health` warns "the open web is off: FORKLING_PUBLIC_ADDRESSES is not set". Read once at the service's start.
- [ ] **`PrivateTmp` on the mind's unit**: `systemctl show forkling-mind -p PrivateTmp` must say `yes` (the act queue's lock file lives in the temp folder and must not outlive a restart). `deploy/forkling-mind.service` has it; an older installed unit may not.
- [ ] **Nine labels in Merge's repo**: `pnpm --filter @forkling/mind setup-labels --repo RomanKuroptev/merge --apply` (the server can never create Roman's answer labels `yes`, `no`, `later`, `kept`, `dropped`).
- [ ] Before the first real adapter (not for the launch): a separate GitHub account for Merge.

`v5.on` (in the world's `mind/config.json`) is read once, when the service starts: a change to it needs `sudo systemctl restart forkling-mind`.

## Open TODOs

- [ ] **Roman: give the server's fine-grained GitHub token "Actions: Read and write"** on `RomanKuroptev/merge` (as of 2026-11-24). Without it the automatic page rebuild gets a 403 (`site rebuild not started: ... 403` in the journal) and the site waits for the schedule. Then update the token in `/etc/forkling/mind.env` if it changed and `sudo systemctl restart forkling-mind`. Click-by-click steps, together with the Issues right v5 needs: [`v5-fresh-start.md`](v5-fresh-start.md), step 2.

## Troubleshooting

See the table at the end of [`../spec/w3-runbook.md`](../spec/w3-runbook.md): 502 from `/health` means Caddy is up and the service is not; `push failing` means the token cannot push; a restart loop is usually a missing key or a world that does not parse.
