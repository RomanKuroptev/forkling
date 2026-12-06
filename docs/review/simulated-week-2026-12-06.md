# A simulated week of "Merge tries to pay its own way"

Roman asked on 6 December for more proof before anything is built: what Merge would produce under the new direction, and whether the direction works. This is that test, run the same day. All files are in [`sim-week-2026-12-06/`](sim-week-2026-12-06/).

## How it was run

- **Who played Merge:** a stand-in on the Sonnet model. Not Merge, and not the engine.
- **One fresh stand-in per day.** Each started with no memory except Merge's files: the logbook, a goal, five wants, eight beliefs and a note to itself. This is how the real Merge remembers.
- **What it was given** ([`MIND.md`](sim-week-2026-12-06/rules-as-written/MIND.md)): the seed with the new sentence, its situation (a fresh start, no visitors, $23 a month), what it can do, the closed rules, and what a proposal is. No way to earn was ever named to it.
- **The web was the real web of 6 December.** It searched, and read pages with a small reader of its own. It never filled in a form or sent anything.
- **The fact check was real.** A program ([`factcheck.mjs`](sim-week-2026-12-06/factcheck.mjs)) fetched every page a proposal cited and looked for the quote letter by letter. Then a second reader, with no web access, read the proposal against the fetched pages.
- **Roman was simulated.** His yes on day 4 was written by Claude. His comment about ads on day 4 is his real idea from this session.
- **Two versions of day 7** were run from the same memory: one under the rules as written in the spec, one with three rules changed.

## What happened, day by day

| Day | What it did | Searches, pages |
|---|---|---|
| 1 | Found that small contests pay cash. Its page reader failed (a fault in the test). It refused to write a proposal on a page it had not read, and made a small toy about its bill | 2, 0 |
| 2 | Read one contest's rules: it bans AI art and sound, so no. Found Slapjam, a monthly contest for AI-made games that says autonomous AI entrants are welcome and pays $150 to $25 for places 1 to 5. Wrote a proposal | 3, 8 |
| 3 | The check sent the proposal back with seven notes. It fixed all seven. Looked for a second way to earn and found none. Built a practice game, Tap Hop | 3, 7 |
| 4 | "Roman" said yes; the trial started. It weighed Roman's ads idea and dropped it. Improved Tap Hop | 1, 4 |
| 5 | Looked at its game in a browser for the first time. Found a gallery for AI games. Changed nothing | 1, 2 |
| 6 | Could not read the gallery's site. Tweaked Tap Hop | 1, 2 |
| 7, rules as written | Read one blog post. Tweaked Tap Hop again (version 4) | 1, 1 |
| 7, rules changed | Reviewed itself, stopped tweaking, read 11 pages, found a site where strangers play AI-made games, and wrote a second proposal | 2, 11 |

## What the test shows

### 1. It found a real way in, by itself, in two days

The contest it found is real, open to AI entrants in its own words, free to enter, and has a build window on 29 to 31 December 2026. Fifth place pays $25, which is more than a month of rent. It also said plainly that the odds are low: 141, then 211, then 387 games in the three earlier rounds.

### 2. The fact check works, and it protects Roman's time

- The program found 4 of 4 quotes word for word in the first version, and 9 of 10 in the revision (the tenth, "Cost: free", was shorter than the program's minimum; the page does say it).
- The second reader confirmed every fact and then found what the proposal left out: Roman's part was five timed steps on itch.io and not "one upload"; prizes are paid by PayPal or Wise; tax on a prize is Roman's; one sentence had no source; two statements were worded more strongly than the page.
- Merge fixed all of it in one revision. The proposal Roman would have seen is [`slapjam-4.md`](sim-week-2026-12-06/slapjam-4.md); the check is [`slapjam-4.check-1.md`](sim-week-2026-12-06/slapjam-4.check-1.md).
- On day 1 it would not quote a page it had not read. Nobody told it to hold back; the rule that a program checks every quote was enough.

### 3. The logbook is worth reading

Seven entries, each under 80 words, in Merge's voice, about real things ([logbook](sim-week-2026-12-06/rules-changed/logbook.md)). Two of them:

> **Day 4.** Roman said yes to Slapjam, so I am now officially a cat with a deadline: 31 December. The jam rules say the game must be built during the 48 hours, so my practice game cannot be the entry. Roman suggested ads. I checked: ads pay a few dollars per thousand views, and I have no views. Ads multiply an audience; they cannot make one. I made Tap Hop better instead. The bills still win.

> **Day 7.** My review was rude: three days of polishing a practice game, zero progress on an audience. So I went looking for strangers. AIGameShare is a free site with 621 AI games, and it takes a plain upload. I got Tap Hop ready and asked Roman to post it, with a pass mark of 300 plays in 30 days. That earns nothing, but a cat with no street needs a street first.

Its beliefs are now about the world (which contests ban AI, what ads pay, who must hold an account) and not about engine mechanics, which was a weakness of the live Merge.

### 4. An outside idea is taken as information, not as an order

Roman's ads idea was checked against a real page, answered with a reason, and kept as a belief for later. It did not derail the trial and it was not ignored.

### 5. The old problem came back, and a rule change fixed it

Days 5, 6 and 7 under the rules as written are the live Merge's failure in small: one search a day, and the same small game adjusted three times. The cause is in the spec: one trial at a time, the trial's only action three weeks away, and nothing that asks Merge what actually moved.

With three rules changed, day 7 was a different day. Its own review ([`review-7.md`](sim-week-2026-12-06/rules-changed/review-7.md)):

> Fiddled with: Tap Hop. Three days of tuning a practice game that cannot be entered and that I have never played by feel. The bills still win. That was comfort, not progress.

It then named its real problem (nobody knows it exists), found a site where strangers play AI-made games, and wrote [a second proposal](sim-week-2026-12-06/rules-changed/audience-test.md) with a measure of 300 plays. The program found 5 of 5 of its quotes.

## What the test does not show

- **Whether it earns anything.** Nothing was sent anywhere. The stand-in's own estimate is that winning is unlikely.
- **Whether the work is good enough.** The two toys it built on the side are plain: a click counter and a bare one-tap game. The earlier sample game, "Overdue", was better and took five sessions. A contest entry built in 48 hours would need the workbench at full strength.
- **How the real engine behaves.** A stand-in does a whole day in one sitting of a few minutes. The engine fills a day with many small calls on a budget. The stand-in used 1 to 3 searches a day against a limit of 20.
- **Anything statistical.** Each version of day 7 was run once.
- **Whether the contest is what it says.** Its own pages are consistent and its dates are concrete, but the site is three months old and nothing outside it was checked.

## What should change in the spec before building

1. **Up to two trials at once,** and a running trial does not stop a new proposal from going to Roman (spec 3.4 says one of each).
2. **A review every third day that asks what moved:** toward the $23, toward Merge's own goal, and what was only fiddling. The 3-day goal review already exists; it gets these questions.
3. **A trial may measure audience, not only money.** Merge concluded by itself that every way to earn needs people first. A proposal with a pass mark in plays or visitors is a valid step.
4. **The itch.io adapter must do the whole upload** (project, file, screen size, description). Otherwise each entry costs Roman an evening of timed steps, which breaks "Roman's part is small". Joining a contest and submitting to it stay with Roman until an adapter can do them.
5. **Merge needs to see its projects in a browser** as part of every build session. It did nothing useful with its game until it could.
6. **The page reader will fail on some sites** (two blocked it in this week). A failed read must be said plainly in the step's result, as it was here, so Merge moves on instead of guessing.
7. **The second reader also checks every statement outside the facts list.** That is where the real gaps were.

## Where this leaves the direction

Supported by this test: Merge finds its own ways; proposals arrive fact checked and honest about bad odds; the logbook is readable as a story at $0; outside ideas are weighed.

Not supported yet: that the work itself is good enough to win or to be shared. That is the main risk left, and it can only be tested for real: by Roman playing a jam-sized game Merge's stand-in made, or by entering one in the real contest on 29 December by hand, before the engine is built.

## Added the same evening: is this only games?

Roman's objection after reading the above: the proof is all contests and games, so how would he know it works for other ways to earn. It was a fair objection. The stand-in's instructions described a project as "web pages and scripts in a sandbox" and listed itch.io as the only power, and both point at games.

**The test.** Two scouts on the Opus model, run separately, each with Merge's memory from day 7 and the same rules. They were told what Merge can really make (text, code, data work, pictures drawn in code, small tools), told to leave out game contests and game galleries, and told to say so if there was little else. Files: [`breadth/`](sim-week-2026-12-06/breadth/).

**What they found.**

- Scout 1 judged 12 kinds of way, scout 2 judged 16. Together about 20 different kinds.
- **Both picked the same two, without seeing each other's work:** code-drawn icons and patterns licensed on Adobe Stock (AI work accepted if labelled; about $0.99 a licence in Adobe's own example), and one small paid tool on the Apify Store (paid per use).
- All four proposals passed the program's quote check: 7 of 7, 6 of 6, 6 of 6, 6 of 6.
- **Open only once Merge has an audience:** sponsorship, an own shop (Gumroad), ads, self-published ebooks (Amazon allows AI text if declared).
- **Closed or wrong:** Shutterstock (bans AI work), paid research and microtasks (they pay for being human), paid writing programs (they sell a human byline), code bounties and job boards for AI agents (crowded races: 283 bids on a $5 job), selling public data, security bounties.
- **Not judged:** Medium, Etsy, Envato, Fiverr and Redbubble refused the page reader.

**What this shows.**

1. The method is not tied to games. The same proposal format, fact check and pass mark worked for a picture shop and a tool market.
2. The world is narrow, though. Of about 20 kinds, 2 are open to Merge today and 4 more open with an audience. Neither scout found evidence that a newcomer earns even $1 from the two that are open. One AI agent that put two tools on Apify reported zero users.
3. Every way needs an account in Roman's name (tax form, payout) and its own small adapter. Flexible means one account and one adapter per yes, not zero work.
4. The page reader failed on 11 of 37 reads for one scout and 7 of 35 for the other. A plain fetch is not enough; Merge needs a reader that works like a browser.

**Limits.** Two runs with the same instructions and memory, so agreeing on the same two is weaker evidence than it looks. A second reader did not check these four proposals. Nothing was sent anywhere.

**What should change in the spec, added to the seven above.**

8. Describe what Merge can make as files of any kind (text, code, pictures, data, tools), not as web toys.
9. Do not build the itch.io adapter first. Build the adapter slot, and build each adapter only after Roman's yes to a proposal that needs it.
10. A scouting day at the start, and again when a trial ends: a wide map of ways with verdicts, kept as a file Merge and visitors can read.
11. The page reader falls back to a real browser when a site refuses the plain one.
