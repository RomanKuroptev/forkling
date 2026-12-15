# Operations

How Merge runs in production and what to do when something breaks. No secrets live here: keys are in `/etc/forkling/mind.env` on the server and in GitHub repository secrets.

- [`server.md`](server.md): the server, deploys, rollback, the watchdog, budget and open TODOs.
- [`v5-fresh-start.md`](v5-fresh-start.md): the v5 fresh start, step by step: the release, what Roman clicks, the server's two settings, the labels, a rehearsal, the night itself, the first morning and the way back.
- [`budget-journal.md`](budget-journal.md): what to do when health shows `spend.journal` (`too long`, `unreadable`, `unwritable`) under v5.
- Full first-time setup (creating the server, DNS, keys, cut-over): [`../spec/w3-runbook.md`](../spec/w3-runbook.md). The sandbox: [`../spec/v4/step-3-runbook.md`](../spec/v4/step-3-runbook.md). Works and the work check: [`../spec/w4-runbook.md`](../spec/w4-runbook.md).

## Live links

- 3D world with Merge: https://romankuroptev.github.io/forkling/RomanKuroptev/merge
- Merge's site (diary, notebook, gallery): https://romankuroptev.github.io/merge/
- Server health: https://merge-mind.duckdns.org/health
