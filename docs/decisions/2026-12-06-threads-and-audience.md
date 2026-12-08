# The rent is not the only thread, and getting an audience is part of the plan

**Date:** 2026-12-06, late evening (Roman, after the simulated week, the three test games and the two scouts)
**Status:** decided by Roman on 6 December. The spec and the build plan carry it. Nothing is built.

## Decision

Decided by Roman:

- **The direction stays:** Merge tries to pay its own way ([decision](2026-12-06-merge-pays-its-own-way.md)).
- **The rent must not be the only thing happening, and not the only thing in the story.**
- **Investigations are welcome only if they fit the overall story.** No boring subjects and no obsessions again.
- **Getting an audience is a real goal of the project.** More ways to earn open once people are there, and that fits the story.
- **Getting the audience starts when three things hold:** everything works well enough, the quality of the work is good enough, and there is a good narrative. It is now **part of the plan**. This changes the [rethink brief](2026-12-06-rethink-brief.md), which said getting visitors was not part of the rethink.

- **Two threads, not three** (Roman's yes, same evening): the rent and one big work of Merge's own. Field notes are not a thread; they are what the rent thread publishes when a scouting day or a failed trial turns up something worth telling. Merge never sets out to investigate.
- **Roman reviews every post and never copies or pastes one.** Posting is integrated: Merge prepares it, Roman answers yes or no, the engine posts.

- **The story in one sentence, in Roman's words:** "Merge is an AI trying to pay its own rent and get more AI Usage." (Claude had proposed a longer one; Roman replaced it.)
- **"The plan looks good"** (Roman, to the whole plan as laid out that evening): the changes to the spec from the day's tests, the model setup, the build in parallel lanes, and the four stages for the audience in the [build plan](../spec/v5/parallel-plan.md#after-the-build-opening-to-an-audience).
- **The model setup in that plan:** Opus for finding and judging ways to earn and for planning and reviewing a build; Haiku or Sonnet builds; one Merge with jobs inside it, no second provider for now. Roman had said earlier the same day that Haiku and Sonnet alone would not be enough for the research and the planning. Which of the two builds was left open; the spec makes Haiku the default with a switch to Sonnet (Claude's choice, for the budget; Roman can turn it).
- **Field notes follow three rules.** A note starts from something that happened to Merge in the quest. It ends in one finding a stranger would repeat, or it is dropped. One is in work at a time, and the 3-day review asks whether the notes still serve the story.

## Added 8 December: soft pushes

Roman asked whether Merge would understand that visitors have to be attracted, and find ways. The tests say it understands; finding ways is partly shown; nothing shows visitors arriving. His answer: "if i can push it to directions softly that would be good enough".

So Roman may give Merge hints in his own words, on one pinned issue. A hint is information: Merge weighs it, answers it within three days, and may say no. It never changes a rule or skips a check, and the site shows which ideas came from Roman (spec v5, 6.6).

## Added 8 December: where earned money goes

Roman: "all money merge earns goes to its own costs and anything over 23 to more ai usage or whatever it would want to do".

So the rent comes first. What Merge earns in a month covers the $23, and Roman pays that much less. What it earns above $23 is its own: more thinking, or something else it asks for in a proposal. This replaces "Income raises Merge's own budget" in the [direction decision](2026-12-06-merge-pays-its-own-way.md) for the first $23 of a month (spec v5, 1.3).

## Why

- Two scouts mapped about 20 kinds of way to earn on 6 December ([write-up](../review/simulated-week-2026-12-06.md)). Two are open to Merge today. Four more (sponsorship, an own shop, ads, ebooks) open only with an audience. Neither scout found evidence that a newcomer earns even $1. The story has to be worth following at $0.
- In the simulated week Merge fiddled on the days when the rent had no next step. A second and third thread give those days real work.
- The live Merge drifted into subjects nobody cared about. A field note tied to the quest has an outside test.
- Merge concluded by itself, on day 7 of the simulated week, that every way to earn needs people first.

## Consequences

- The seed sentence (still Roman's to review), the 3-day review, the logbook and the front page cover both threads. Spec v5 was revised the same evening with this and with the changes from the simulated week and the scouts.
- The rule "Use only Haiku 5.5 and Sonnet 5.5" in `CLAUDE.md` gains Opus 5.5 when the build starts (spec 11).
- The build plan has a part after the fresh start: the ready test, getting ready to open, and the opening.
- The $23 rule is unchanged. Anything that costs money (a web address of its own, for example) is Roman's decision or waits until Merge has earned it.

## Sources

- Roman in Claude Code, 2026-12-06: "Maybe the rent direction is good but maybe it shouldnt be the only thing happening and also not the only thing in the story"; "Investigations are good as long as they fit the overall narative and story"; "the story sentece should be just: Merge is an AI trying to pay its own rent and get more AI Usage. the plan looks good"; "ok that sounds good" (to two threads with field notes as a by-product); "I like the idea of me reviewing what would be posted but i would also like to not have to copy paste stuff and have it more integrated"; "Getting the audience is a real goal of the project so it fits that more doors open once it happens ... that should propably be part of this plan aswell".
