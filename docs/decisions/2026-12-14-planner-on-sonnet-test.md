# The morning plan is on Sonnet (a test, then kept)

**Date:** 2026-12-14 (Roman)
**Status:** decided. The test ran the same day and Roman chose to keep the morning plan on Sonnet 5.5. It is the default under v5; nothing changes in a world until `v5.on` is set.

## Decision

Under v5 Merge's morning plan runs on Sonnet 5.5 instead of Haiku 5.5. Roman first approved it as a test behind a switch that was off by default; after the test's result (below) he chose to keep it, so the switch now defaults to Sonnet.

## Why

Anthropic's guide to choosing a model puts work that needs judgment on a stronger model. The morning plan is the one call a day that decides what the whole day is for, so it is the cheapest place to use a stronger model: one call a day, not the hundreds of thought ticks.

## The test's result

Two 3-day runs with real models from the same world, one with the morning plan on Haiku and one on Sonnet:

| | Morning plan on Haiku | Morning plan on Sonnet |
|---|---|---|
| Plans turned down by code's plan check | 5 | 2 |
| The proposal | returned by its check twice | passed its check the first time, reached the simulated Roman on day 2, and a trial started on day 3 |
| What the morning calls cost over the run | $0.007 | $0.083 |

That is about $1 a month for the morning plan on Sonnet. It is one run each, so it is a hint and not proof. Roman chose to keep it.

## How it works

- `mind/config.json` has `plannerModel`: `'claude-sonnet-5-5'` (the default) or `'claude-haiku-5-5'`. It is read only while `v5.on` is true. With v5 off the morning request is the Haiku request it always was, whatever the key says.
- Only the `morning` call moves. A `decide` call (a new plan later in the day) stays on Haiku.
- The prompt is the same text on either model. The effort stays medium and the output limit stays 6,000 tokens.
- The budget guard estimates and books the call at Sonnet's price. Within $1.50 of the month's effective cap the morning plan is on Haiku again, the same rule as the creative calls and a field note.

To switch back to Haiku in a world, `mind/config.json` holds:

```json
{ "v5": { "on": true }, "plannerModel": "claude-haiku-5-5" }
```

## What it costs

About $0.03 a morning and about $1 a month, inside the $15 model cap. The guard's estimate before the call (nothing cached, a full 6,000-token answer) is about $0.08.

## Not known yet

- Whether the plans stay better over weeks: the test was one 3-day run on each model.
- How many output tokens Sonnet uses on this prompt at medium effort over a longer time. A morning cut off at its limit shows in the tick log as `stop: cut_off`.

## Sources

- Roman's go for the test and his choice to keep it, both on 14 December 2026.
- The rule: [`docs/spec/v5/decided.md`](../spec/v5/decided.md) section 9.5 and section 17, item 37.
