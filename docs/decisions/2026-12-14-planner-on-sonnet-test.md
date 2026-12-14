# A test: the morning plan on Sonnet

**Date:** 2026-12-14 (Roman)
**Status:** approved as a test. Built behind a switch that is off by default; nothing changes until Roman sets it in a world.

## Decision

Roman approved a test of running Merge's morning plan on Sonnet 5.5 instead of Haiku 5.5.

## Why

Anthropic's guide to choosing a model puts work that needs judgment on a stronger model. The morning plan is the one call a day that decides what the whole day is for, so it is the cheapest place to try a stronger model: one call a day, not the hundreds of thought ticks.

## How it works

- `mind/config.json` gets `plannerModel`, `'claude-haiku-5-5'` (the default) or `'claude-sonnet-5-5'`. It is read only while `v5.on` is true.
- Only the `morning` call moves. A `decide` call (a new plan later in the day) stays on Haiku.
- The prompt is the same text on either model. The effort stays medium and the output limit stays 6,000 tokens.
- The budget guard estimates and books the call at Sonnet's price. Within $1.50 of the month's effective cap the morning plan is on Haiku again, the same rule as the creative calls and a field note.
- With v5 off, or with v5 on and the default, every request and file is as before.

To switch it on in a world, `mind/config.json` holds:

```json
{ "v5": { "on": true }, "plannerModel": "claude-sonnet-5-5" }
```

## What it costs

A morning call on Haiku in the 7-day test run of 14 December cost about $0.0015. The same tokens on Sonnet cost about 20 times that, so about $0.03 a morning and about $1 a month, before any difference in how much Sonnet thinks. The guard's estimate before the call (nothing cached, a full 6,000-token answer) is about $0.08.

## Not known yet

- Whether the plans are better. That needs a real run with the switch on, read beside one with it off.
- How many output tokens Sonnet uses on this prompt at medium effort. The limit was left at 6,000 because the Sonnet calls measured so far at medium effort stay far under it, but none of them is this prompt. A morning cut off at its limit shows in the tick log as `stop: cut_off`.
