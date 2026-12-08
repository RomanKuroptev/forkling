# Lane F: day and workbench

## Slices

| Slice | What | PR | State |
|---|---|---|---|
| F1 | The logbook: the sleep rewrite's diary is "Day N", 80 words, under v5 | this PR | open, needs the prompt reviewer |
| F2 | `plain` and `quest` in `now.json` | | next |
| F3 | Sessions: 40 turns, streaming, `builderModel`, `.csv`, the measure as the aim | | |
| F4 | The phone-sized look and `looked` (sandbox change) | | needs the safety reviewer |
| F5 | Plan, build, review (Opus) | | needs the safety and prompt reviewers |
| F6 | The 3-day review always runs, `moved`, the big work | | needs the prompt reviewer |
| F7 | Nothing called at night: test | | |

## Needs from other lanes

- Lane B, `tick/write.ts` (where the intention is written, near line 77): copy the step's plain line, `plain: active.plain`, into the `Intention` when the step starts.
- Lane B, decide answer and `prompts/decide.ts`: each step carries `plain` (at most 60 characters). Exact lines come with F6.

## Schema additions

None yet.

## Chosen by lane F

- The logbook uses the sleep rewrite's existing `diary` field: a title and paragraphs. Under v5 the paragraphs are joined into one, checked against the day as before, set to start "Day N" with the right N (a wrong or missing one is corrected, not thrown away), and cut at 80 words at a sentence end if that keeps half the words, else at a word with an ellipsis.
- Day N is counted from `forkling.dayOne` to the date of the day being written. Without `dayOne`, or with v5 off, the v4 diary is used unchanged.
