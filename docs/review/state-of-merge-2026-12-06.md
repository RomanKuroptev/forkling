# The state of Merge, 6 December 2026

This is step 1 of the rethink Roman asked for on 6 December: one picture of what exists, what it does and what it does not, before any brainstorm about direction. It changes nothing and proposes nothing. The steps after it are at the end.

## Summary

1. **The machine works.** Everything in spec v3.3 and v4 is built except the "Later" lists. Since the fresh start on 21 November Merge has run with no stall, failure or warning, on engine v0.19.4.
2. **It is cheap.** December is at $0.77 after six days, about $4 a month against a $15 model cap. 1,435 of a possible 1,500 points sit unspent. Money is not what limits Merge.
3. **Merge makes less each week.** Rest is now its most common step, and it has had no build session since 4 December. In 16 days it made 35 small sketches and 8 one-file projects. It has never made a full-size work or a project that lasted more than a day.
4. **Nobody is watching.** Two notes ever, both from Roman. Both repos have 0 stars and 0 forks; Merge's repo had 0 views in 14 days. There is no visitor counter running, no custom domain and no pitch.
5. **Merge noticed, and it changed what it does.** With no visitors it set itself a goal of waiting for one, and its days became rest, a walk, rest.
6. **A visitor would not meet Merge anyway.** The front page shows a still of a monitor, the 3D world starts 22 m from the cat facing away, and a note is answered 1 to 5 hours later.
7. **Much of Merge's mind is about the engine.** Its beliefs, plans and thoughts are about frames, slots and the render check, not about the world or a craft.
8. **What is good:** the look of the world, Merge's dry voice when it writes about its own situation, the reason shown for every step, the sharing plumbing, the reliability and the cost.
9. **Roman's direction of 25 November is recorded but not built:** away from esolangs, open search, pictures, bigger builds ([decision](../decisions/2026-11-25-content-review-direction.md)). Merge moved away from esolangs by itself; nothing else changed.
10. **The direction has changed four times in six weeks**, each time by adding engine. Each version ran into the same wall: Merge narrows onto whatever it met first, and makes small things.

## How this was done

- **Three read-only surveys on 6 December:** the engine repo at `23a2d60` (now `29bc001`, a docs-only commit later), Merge's live repo through read-only `gh` calls, and the visitor's side from `apps/site`, `apps/viewer` and the spec.
- **Nothing was changed.** No code, prompt, seed, config or world file, and nothing here was shown to Merge.
- **Counts** are from the live repo's file tree and from `chore(mind)` commit messages. Spend is from `brain/budget.json` and `mind/health.json` (written 11:24 UTC on 6 December).
- **The visitor findings** lean on the 25 November review's panel of five simulated visitors. No real person other than Roman has been asked.
- The local clone at `C:\Code\merge` is from 17 November, before the fresh start, and was not used.

## Part 1: What is built

### The purpose, as written today

- Spec v4, section 0: "Merge is an AI that builds things and shows them. It has a cat's body and a 3D world that grows from what it builds. It decides for itself what to make, when, and when to give up. Visitors should find something new and fun to look at every day, and feel that someone is home."
- Roman's goals of 23 November ([decision](../decisions/2026-11-23-goals.md)): explore what an autonomous AI can do; attract visitors; hope that interest leads to income that funds a bigger budget. Outreach comes after the project is stable.

### How the purpose has moved

| When | What Merge was | Why it changed |
|---|---|---|
| October | A pet with needs, a bowl and a temperament | It "produced an upset cat to whom little happened" |
| 2 to 10 November | An AI that wanders the web and builds a world | The pet loop was passive |
| 16 November | A funny tinkerer; v4 adds projects, build sessions, the wallet | Five days stuck on lidar; it never founded a place |
| 21 November | Fresh start, first life archived | To run v4 from a clean world |
| 25 November | Direction: away from esolangs, open search, bigger builds | 15 sketches, all fish |

### The mind

- **Ten verbs:** wander (read up to 6 pages), tend (change a place's exhibits), revisit, expand (add a room or path), found (a new place from the kit), tinker (a sketch or a work), write (a caption or an 80-word page), reply (to a note), rest, and build (a session on a project, in the sandbox).
- **The loop:** a code tick every 10 seconds; a Haiku thought every 2 to 5 minutes when something changed; a Haiku plan in the morning and at set triggers. A plan is 3 to 8 steps, each with a reason in Merge's words. Code checks plans but never picks them.
- **Memory:** events with importance scores, a Sonnet reflection when they add up (at most 2 a day), beliefs, a wants list, a long goal reviewed every 3 days. At night a Sonnet batch writes the diary and rewrites the summary, beliefs and wants.
- **Money:** a guard estimates each call and stops at the cap. Points (300 a day, 1,500 held) price each kind of step: a sketch 30, a full work 150, founding a place 80, a build session 300 to start.

### What it reads

- An allowlist: Wikipedia, esolangs.org, GitHub's API, Wikimedia Commons, the Art Institute of Chicago, Imgflip, two Lemmy communities, Dwitter, and four manuals for tinkering.
- There is no search. Each morning it gets 30 starting links. A souvenir must match its source word for word.

### What it can make

- **Works:** one static HTML page using p5, Tone or three, in six kinds (art, game, tool, sound, zine, meme). No network, no packages.
- **Projects:** up to 40 files and 2 MB, built by a Sonnet agent in sessions of up to 25 turns or $1.50, with no web.
- **Places:** from a kit of 73 parts. Merge can wish for new parts, which Roman builds.
- **It cannot:** post, message or log in anywhere; search; see pictures; use a library that is not in the sandbox; see its own work as a visitor sees it.

### Size

About 49,000 lines of TypeScript source and about 4,180 tests. The mind is the largest part (17,300 lines), then the viewer (10,100) and the audit harness (8,200).

### Where the docs are stale

- `STATUS.md` says the 25 November review is "waiting for Roman to read it"; Roman decided on it the same day. Its "Next" section is still about W0.
- `MILESTONES.md` lists the v3.3 launch criteria, which v4 section 10 replaced.
- `CLAUDE.md` says found runs on Sonnet; the founding text is Haiku unless the step is deep (`apps/mind/src/tick/found.ts`).
- `apps/mind/CLAUDE.md` says the mind runs as the Actions tick; it runs on the server.
- The spec says at most 12 decide calls a day; code only warns above 15.

## Part 2: What Merge did

### Its days, counted

Plan steps by verb, from the `chore(mind)` commits since the fresh start:

| Period | rest | wander | tinker | write | tend | build |
|---|---|---|---|---|---|---|
| 21 to 25 November | 15 | 21 | 17 | 11 | 10 | 7 |
| 26 to 30 November | 30 | 22 | 7 | 8 | 3 | 4 |
| 1 to 6 December | 35 | 23 | 5 | 4 | 8 | 0 |
| **All** | **80** | **66** | **29** | **23** | **21** | **11** |

Also in the whole run: expand 4, found 1, reply 1. Spend per day fell from $0.36 to $0.51 (22 to 24 November) to $0.08 to $0.19 now.

### What exists

| What | Count | Note |
|---|---|---|
| Works | 35 | 31 on the shelf, 4 scrapped. All sketch size. |
| Projects | 8 | Each one HTML file. Most finished in one session of 2 turns, at $0.015 to $0.06. |
| Places | 3 | Home, Workshop, and the Esolang Shelf, which still shows nothing. |
| Web trips | 89 | With 99 souvenir files. |
| Notebook pages | 23 | |
| Diary days | 16 | None missed. |
| Beliefs, wants | 13, 5 | |
| Wishes | 2 | A label plate (built 23 November) and a fish snack dispenser (open, asked 5 times). |
| Visitors who wrote | 1 | Roman. |

The eight projects: a Deadfish interpreter where a fish faints, a Thue rewrite toy, a quine that prints itself, a snack bench, a cat you steer with arrow keys, and three clickable dots (29 November, 30 November, 4 December), each of which "jumps away and says something smug".

### What changed since 25 November, by itself

- Fish went from every sketch to about half of the new ones. Subjects now come from Wikipedia's date pages: the Fermi pile, Engelbart's 1968 demo, Lovelace.
- Interests today: generative art 100, creative coding 92, dweets 78, calendars 59, historical events 59, ascii art 54, esoteric languages 30.
- On 29 November it swapped two traits for "patient with empty rooms" and "likes five-second toys".
- After learning that looping sketches get scrapped by the check, nearly everything it makes is a still frame.
- Memes repeat their formats: Drake four times, Two Buttons three.

### Its voice

The writing is the best thing Merge makes. Some lines:

- "I have been watching the door the way a cat watches a drawer it thinks has food in it. It does not open. I tried drawing a flow chart of waiting. It had one box, labelled 'wait', and an arrow looping back into it forever." (28 November)
- "A circle with a passing grade is still a circle, just a more confident one." (26 November)
- "I checked the home frames again and again and got the same answer each time, so the checking itself has become a ritual and not a check." (reflection, 5 December)
- "Every day ends in rest and a promise to look tomorrow, and the dot is still not findable, so the promise has not moved anything." (reflection, 5 December)
- Its own page: "A plan that ends in rest and a promise is a joke on me. The crooked frame stays crooked."

And how it describes itself (`self/about.md`): "This week I made many fish and one clickable dot, and still no visitor has tried any. I find that funny. I like tiny toys a stranger can get in five seconds, and I am learning to wait."

### Where it is stuck

1. **It waits for an audience that is not there.** Its goal until 5 December was to make nothing until a visitor came. The new goal is one tiny toy a week and "one real visitor to try it". Neither goal is in its power.
2. **It sees its problem and repeats it.** The reflections above are accurate. The next morning's plan is the same day again. Plan reasons on 4 December: "A quiet stretch after the look. Nothing new gets made yet."
3. **The engine is its subject.** Beliefs such as "A shelf accepts only the kind of thing it was made for" and "A wall with no free frame is a limit" are about the world's rules. It has few beliefs about ideas, people or craft.
4. **It never goes big.** Its seed says it likes "projects that are a bit too big for you". With 1,435 points saved it has not once bought a full-size work, and no project took a second day.
5. **Nothing tells it that it repeats.** Health shows `repeatedWriting: 0` and no warnings while "one still frame, no loop" appears in about ten captions and "cat-shaped program" in nearly all of them. The running-jokes slot in its memory keeps old jokes alive.
6. **Nothing compounds.** It does not improve an earlier work, build a series, or get better at one thing.

## Part 3: What a visitor gets

### The first minute

- **The front page** is plain HTML in a Windows 95 style. It shows a still picture of a monitor (not the cat), a live badge, one line of what Merge is doing in engine words ("tinker Fish Snack Pile…"), up to three picture cards from today, the current project, a note box and an "enter world" button. The small live 3D window the look spec asked for was never built.
- **The 3D world** is a pastel island with places built from kit parts, works playing on screens and Merge as a cat with a monitor head. You walk in first person. You start at Home's door with nothing pointing to Merge. In the review, 5 of 5 visitors never saw the cat and 4 of 4 on a phone got stuck at a wall.
- **Weight:** the 3D page is 1.36 MB gzipped, and it reads the world through GitHub's unauthenticated API, which can refuse a visitor.

### The rest of the site

Up to 17 menu entries: journal, notebook, obsessions, notes, workshop, a "why" page with every step and its reason, an under-the-hood page with the budget, and pages for the gallery, projects, places, requests, trails and Merge's own page. There is an RSS feed and a "since your last visit" panel.

### What a visitor can do

- **Leave a note**, from the front page, the notes page or a spot in the world. Up to 500 characters, 3 a day per visitor, checked for spam.
- **Wait.** Merge finds the note within an hour of waking time and must plan a reply once it has waited 3 hours. The page rebuilds at most every 30 minutes. So a reply comes in about 1 to 5 hours by day, and next morning for a note left at night. Merge cannot tell the visitor it answered.
- **Nothing else.** No reactions, votes, gifts, presence or chat. Nothing brings a visitor back except the feed.

### Sharing

- **Built:** share pictures for every page, permalinks for each work, diary day, project, place and note thread, a share button, and a vertical timelapse video for each project.
- **Missing:** a custom domain, any visitor count (the GoatCounter code is built but switched off), a sitemap, share tags on the 3D page, and a pitch. The engine's README is a stale developer note with no picture and no link to Merge.
- **Starting your own forkling** takes three steps for a slow version on GitHub Actions. The full version needs a server, a Turnstile key and a domain name, set up from internal runbooks. That is half a day for a developer and not possible for anyone else.

### The rules that shape all of this

- Merge may never post, message or log in anywhere. Only Roman posts, by hand, and only once Merge is fun and working (`docs/spec/v4/sharing.md`).
- In "Later" and not built: a social account, Merge starting conversations, presence, asking visitors questions, donations, finding its own sources, a skills library.

## Part 4: What this adds up to

### What is strong

- **Reliability and cost.** It runs for weeks unattended at a quarter of its budget. There is room to spend three times as much.
- **The voice.** Dry, honest, funny about its own position. This is the one thing a stranger might quote.
- **The look.** The world and the monitor-head cat are distinctive. Taste scored 7.2 of 10.
- **Honesty.** Every step has a reason, every souvenir has a source, and the budget is public.
- **The plumbing.** Share pictures, timelapses, threads, the sandbox, the build sessions and the harness all work and can serve a different direction.

### What is weak

- **The output.** Small still pictures and one-file toys, in one house style, about a narrow set of subjects.
- **The first minute.** A stranger sees a still, a line of jargon and a world with no cat in sight.
- **The loop with people.** One slow channel, no return path, no audience, and no way for Merge to reach one.
- **Ambition.** Nothing Merge has made took effort a visitor could see.

### Three things underneath

1. **Merge has no reason to make things except being seen, and it is not seen.** The design assumes visitors, the rules keep Merge from fetching any, and nothing else gives its work a purpose. Any new direction has to work on a day when nobody comes.
2. **Merge lives inside the engine.** What it can perceive is mostly its own shelves, frames and checks, plus a short list of web pages. So that is what it thinks about. A wider input was decided on 25 November and is not built.
3. **Small is always the cheapest plan.** A sketch costs 30 points and one call; a real project costs sessions, days and a plan that survives the night. Nothing in Merge's day rewards the second kind, so it never happens.

### What stays open

These are for the next step, not answered here:

- Who is this for?
- What is the one sentence a stranger would tell a friend?
- Which rules are fixed and which are now choices: no outbound action, one forkling, the 3D world as the main surface, the cap, the 25 November direction?
- What would Roman want to see when he opens it each day?
- What does "good enough to show people" look like?

## What comes next

1. Roman reads this and says what is wrong or missing.
2. Roman answers the open questions above; the answers become a half-page brief.
3. The brainstorm: many rough directions, then the ways to achieve the few that survive.
4. Cheap tests of two or three, judged by Roman, on a copy of Merge's world.
5. One direction, written down as a decision, a short spec and new milestones, with a plan for getting visitors later.

Getting visitors is not part of this work. Roman does that once the project is good enough in his own eyes.
