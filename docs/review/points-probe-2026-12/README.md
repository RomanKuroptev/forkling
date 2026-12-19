# Points probe, phase 1 (19 December 2026)

Roman asked that no change to how points and costs steer Merge is built before a test shows it works. This is that test. Nothing in the engine's behaviour or in Merge's repo changed. Spend: **$4.06 of test money** (plan probe $1.87, plus an earlier run of $1.51 thrown away because it had no search; session probes $0.55; smoke tests $0.13).

## How it was tested

- **Plan probe** (`pnpm --filter @forkling/mind probe-plan`, `apps/mind/src/probe-plan.ts`). It takes Merge's world from a clone of its repo, as it was just before three real planning ticks. It runs the real tick code on a copy, with only the planning call sent to the real model: the morning plan on Sonnet, and decide on Haiku, as on the server. Every other call is refused. It counts what the kept plan chose. Six variants, 10 morning and 20 + 20 decide samples each: 300 plans.
  - **A** today; **R** no fixed starting points and no meme offer (Roman's choices); **B** R, and a build session needs only its own estimate in hand (150, not 300); **C** B, with sketches at 100 points; **D** R, with points that do not bind (every price 1, 1,500 in hand, no start minimum); **E** B, with 1,500 points in hand.
  - The variants change only the copy's files and three probe-only fields in `TickDeps.probe`, which the tick and the server never set.
- **Session probe** (`pnpm --filter @forkling/mind probe-session`): real build sessions in the local browser on a new project with the same aim, 3 sessions per arm. The arms are Haiku alone; Sonnet alone; Opus plan + Sonnet turns + Opus review.

**Is the probe right?** Variant A reproduces what live Merge did at the same moments. At the decide after a build result, 94% of plans have a sketch and there is no proposal; 50% are turned down first for "no trip from a starting point" (live: turned down for the same reason). At the replan, plans are turned down for "the same work 2 times in a row" (live: the same). At the morning, the probe's plans propose itch.io in 56%. Live Merge's own thought that morning was "spend 160 points on the itch.io proposal", but its step targeted `ways` (the map), and the probe shows that confusion too (0.44 map redraws per plan).

![What the plans chose](plan-choices.png)

Full tables: [`plan-probe-results.md`](plan-probe-results.md). Session rows: [`session-probe.json`](session-probe.json).

## What it shows

1. **Points and costs are not what drives the memes and sketches.** D, where points do not bind at all, plans like R. At the decide after a build, sketches are 50% (D) against 47% (R), builds 0% in both, and proposals 0% in both. Raising the sketch price (C) or the points in hand (E) cuts sketches from about 50% to 30%. What replaces them is rest, writes and searches, not builds or proposals. Lowering the session's start minimum (B) changes nothing measurable.
2. **The fixed starting points matter most.** R halves the sketches at the decide after a build (94% → 47%), and searches appear (0 → 0.53 per plan). The share of sketches about memes or esolangs falls from 20 of 33 to 13 of 33. It does not fall to zero, because the obsession is now in Merge's own interests and wants.
3. **Who plans matters more than what it costs.** Proposals come only from the morning plan, which runs on Sonnet: 56 to 70% in every variant. The decide calls run on Haiku and replan after every build result and step. Of their 166 kept plans across all variants, 1 has a proposal. So a morning proposal is replaced before its step comes. This is why nothing reaches Roman.
4. **The map and a proposal are confused.** About 0.3 to 0.44 map redraws per morning plan, even though the map was redrawn the day before. Live Merge meant to propose and targeted `ways`.
5. **Sessions are short with every model:** 2 to 5 turns of 40. Haiku: $0.001 to $0.007 per session. Sonnet: $0.006 to $0.046. Opus plan + Sonnet + Opus review: $0.06 to $0.16. With Opus, the plan was a full design (sizes, files, build order), and the review found real faults that the next session fixed ("true 6° lean, floors shatter into 5 shards, test hook removed"). Without a plan, Sonnet wrote "the tip-jar proposal for Roman" into the project, the same confusion as point 4. No arm could play its game, because a session cannot tap.
6. Two more points levers were seen and not tested. The session prompt itself says "a session costs 1 point for each $0.001", which pushes the builder to stop early. And a new proposal's title is often refused for its length (1 to 3 of 10 morning plans).

## What this suggests for phase 2 (for Roman to choose)

- **Not a points change.** The test does not support changing the price table as the fix. B is harmless and could come along with Opus plans, but it moved nothing.
- **Keep Roman's three choices:** no fixed starting points, no meme offer, and Opus plan + review with Sonnet sessions for every project. The probe and the session probe both support them.
- **Test next, before building:** (a) decide on Sonnet, like the morning plan; (b) a clearer propose line, saying that "ways" is only the map and that a file in a project is not a proposal; (c) a decide that keeps a planned proposal unless it gives a reason. Each is one more variant of the same probe, at about $1 to $2 for the three.

## Phase 2 tests (19 December, after Roman's yes)

Roman agreed to phase 2 and added: 47% of plans with a sketch is still too many, and toys and memes are side things. They should tie into the story, the goals or the ways to earn; memes are fine as funny commentary on the story, not as the main thing. Four more variants, each on top of R (Roman's choices), were tested the same way. Spend **$1.51** (tables: [`phase2-results.md`](phase2-results.md)). A made-up fourth moment puts a proposal still to come into the day-3 plan after the build result. The proposal is one Merge's own morning plans named ("Try itch.io pay-what-you-want for the glass tower toy").

| Variant | What changes | What happened |
|---|---|---|
| **P** | The propose line and the map line say that "ways" only redraws the map, and that a file in a project is not a proposal | **Works.** Morning plans: proposal 100% (R: 60%), map redraws 0 (R: 0.4). Haiku decides keep the proposal still to come in 75% (R: 0%) and start one after a build in 25% (R: 0%). |
| **S** | Decide calls on Sonnet, like the morning plan | **Works, but costs 10 times as much** (about $0.025 a decide against $0.0025; at Merge's 10 to 15 decides a day, about $8 to $11 a month). It keeps the proposal still to come in 100% (12 of 18 answers keep the plan as it is). After a sketch it plans a build in 100%, with no sketch. |
| **K** | A decide is told "your plan still has the proposal … to come" | **No effect** on Haiku (0% kept). |
| **T1** | The tinker line says a work serves a project, a proposal or the rent story; a toy or meme on its own is a side thing | **Sketches stay as many** (33 to 67% of plans) **but move to the story:** "Glass tower tip jar mock", "Tip jar button for the glass tower toy, a sketch Roman can look at", "Tip jar stand… that fills toward 23", in place of esolang rent jokes. |
| **T2** | T1 and at most one sketch a day, as a rule | **Breaks planning.** At the replan, where one sketch had already been made, 0 of 12 Haiku plans (and 0 of 6 Sonnet) could be kept: the model keeps putting a sketch in. A cap as a rail leaves Merge on its fallback. |

What it suggests: build **P** (cheap, large effect on proposals) and **T1** (sketches that serve the story). Drop K and T2. **S** is Roman's call because of its cost. A cheaper middle way, not tested: Sonnet only for the decide after a build result or a stepDone that ends a plan. To get fewer sketches, the one lever that cut them in phase 1 was a dearer sketch (C, 100 points: 47% → 30%). T1 + C together has not been tested.
