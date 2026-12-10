# Lane D: site

## Slices

1. **Mockups** (branch `claude/v5-D-mockups`): static HTML and PNGs in `docs/spec/v5/look/mockups/`. PR open, not merged. Waits for the look reviewer and Roman's yes.
2. Front page, `FrontInput`, `quest.json` (site root; the viewer at `<site>/world/` reads `../quest.json`). Not started.
3. `/quest/`, `/proposals/`, `/fieldnotes/` pages and the tip link. Not started.
4. Logbook words, menu of eight, phone repairs, share picture caption, past lives. Not started.
5. The 390 px width check. Not started.

## Needs from other lanes

- The width check needs a browser in apps/site tests. `ci.yml`'s `check` job runs browser tests with whatever Chrome the runner has and skips them when none is installed; the `browser` job runs only `apps/mind/test/browser`. For the check to run in CI, `ci.yml`'s `browser` job needs one more line: `pnpm vitest run apps/site/test/browser` (coordinator's file).

## Chosen by lane D

- Mockup stamps: DRAFT (dashed), SENT BACK (pink), FAILED THE CHECK (red, dashed), CHECKED (pale cyan), WAITING FOR ROMAN (yellow), LATER (lilac), ON TRIAL (cyan), NO (grey, struck), KEPT (green), DROPPED (grey, dashed), ENDED EARLY (peach).
- The headline stays the sketch's.
