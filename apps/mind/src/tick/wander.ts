import type { BudgetCall, InterestSource } from '@forkling/schema'
import { createPrng, fadeInterests, feedTopic, isStrangerStart, recordWakeMood, SPARK_GAIN, updatePhases } from '@forkling/sim'
import { canSpend, costUsd, estimateCallUsd, recordJournaled, SEARCH_USD, type Usage } from '../budget.ts'
import { pickDoors } from '../web/doors.ts'
import { addStats } from '../web/stats.ts'
import { MAX_LOOKS_PER_DAY, performLook } from '../web/look.ts'
import { performRead } from '../web/readcall.ts'
import { rememberSeen, type SeenPage } from '../web/lookup.ts'
import { startKey } from '../web/rails.ts'
import { dweetIdOf, dwitterDweet, dwitterHotLinks, frontPageLinks, githubRisingRepos, githubTopicRepos, imgflipTopLinks, lemmyMorningLinks, readUrl, risingTopicsFor, wikipediaMorningLinks, type Dweet } from '../web/sources/index.ts'
import { renderDweet } from '../builds/dweet-run.ts'
import { plainFailure, type Fetcher } from '../web/fetch.ts'
import { openAllowed } from '../web/blocklist.ts'
import type { Item } from '../web/item.ts'
import { resolveStart, type Start } from '../web/start.ts'
import { narrowNewsWord } from '../web/news-skip.ts'
import { plainSearch, runSearch, SEARCH_INPUT_ESTIMATE, SEARCH_MAX_TOKENS, SEARCH_MAX_USES, SEARCH_FAILED, SEARCH_OFF, searchItem } from '../web/search.ts'
import { MAX_READS_PER_DAY, runTrip } from '../web/trip.ts'
import { creditWait } from './ask.ts'
import type { Tick } from './context.ts'
import { searchHere } from './search-here.ts'
import { ownNotes } from '../prompts/page.ts'
import { startedReadLately } from '../web/reading.ts'
import { rememberScored } from './importance.ts'

const HAIKU = 'claude-haiku-5-5' as const
/** The front pages offer these many links to the morning: few from Wikipedia, spread over its sections, and mixed with the other hosts. */
const WIKIPEDIA_POINTS = 4
const ESOLANG_POINTS = 6
/** Creative-coding repositories on GitHub, the most recently active first (audit 17 Nov). */
const GITHUB_POINTS = 4
const GITHUB_TOPIC = 'creative-coding'
/** And repositories made this week under two topics drawn for the day, the most starred first (rising this week, Roman 20 Nov). */
const RISING_POINTS = 4
/** And the most-captioned meme formats of the last 30 days, the pulse of memes (spec 6.1). */
const MEME_POINTS = 6
/** And the hot dweets: tiny canvas programs (Roman, 20 November). */
const DWEET_POINTS = 4
/** And the hot posts of two Lemmy humour communities, c/memes and c/showerthoughts (feeds, Roman 20 Nov). */
const LEMMY_POINTS = 3

/** The lists dealt out one at a time, in turn, until all are empty. */
export function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const out: T[] = []
  for (let i = 0; out.length < lists.reduce((n, l) => n + l.length, 0); i++) for (const l of lists) if (i < l.length) out.push(l[i]!)
  return out
}

const soft = async <T>(run: () => Promise<T>, note: (why: string) => void): Promise<T | null> => {
  try {
    return await run()
  } catch (error) {
    note((error as Error).message)
    return null
  }
}

/**
 * A new day starts in the interests: what it was into fades a little and an obsession that burnt out ends, once a day. Then
 * the front pages of the sites it may read are looked at, so the morning plan can start a wander from somewhere (and from
 * three doors outside its interests). Reading a front page is the only reading that happens before the plan.
 */
export async function morningStep(t: Tick): Promise<void> {
  if (t.thinkKind !== 'morning') return
  const { mind, today, nowIso, notes, deps, fetcher } = t
  if (mind.interestsFadedOn !== today) {
    t.interests = fadeInterests(t.interests)
    mind.interestsFadedOn = today
  }
  t.interests = updatePhases(t.interests, nowIso)
  // What it is into at wake. The same morning twice changes nothing.
  mind.wakeMoods = recordWakeMood(mind.wakeMoods ?? [], today, t.mood)
  mind.wakeFive = { date: today, topics: Object.entries(t.interests.topics).sort((a, b) => b[1].weight - a[1].weight).slice(0, 5).map(([topic]) => topic) }

  // Under v5 Merge chooses where each trip starts (Roman, 19 December 2026): no front pages, no starting points, no doors.
  if (t.config.v5.on) return
  if (deps.dryRun) {
    notes.push('dry run: would look at the front pages')
    return
  }
  if (!fetcher) return
  // Lemmy asks for one request a minute, so its two lists take about two minutes; the other hosts are read meanwhile.
  const [wiki, esolangs, memes, repos, lemmyMemes, showerthoughts] = await Promise.all([
    soft(() => wikipediaMorningLinks(fetcher, WIKIPEDIA_POINTS), (why) => notes.push(`the Wikipedia front page could not be read: ${why}`)),
    soft(() => frontPageLinks(fetcher, 'esolangs.org'), (why) => notes.push(`the Esolang front page could not be read: ${why}`)),
    soft(() => imgflipTopLinks(fetcher, MEME_POINTS), (why) => notes.push(`the Imgflip meme formats could not be read: ${why}`)),
    soft(async () => (await githubTopicRepos(fetcher, GITHUB_TOPIC, GITHUB_POINTS)).map((name) => ({ title: name, url: `https://github.com/${name}` })), (why) => notes.push(`the GitHub creative-coding repositories could not be read: ${why}`)),
    soft(() => lemmyMorningLinks(fetcher, 'memes', LEMMY_POINTS), (why) => notes.push(`Lemmy c/memes could not be read: ${why}`)),
    soft(() => lemmyMorningLinks(fetcher, 'showerthoughts', LEMMY_POINTS), (why) => notes.push(`Lemmy c/showerthoughts could not be read: ${why}`)),
  ])
  const rising = await Promise.all(
    risingTopicsFor(t.forkling.seed, today).map((topic) => soft(() => githubRisingRepos(fetcher, topic, today, RISING_POINTS), (why) => notes.push(`the GitHub repositories rising this week under ${topic} could not be read: ${why}`))),
  )
  const shown = new Set((repos ?? []).slice(0, GITHUB_POINTS).map((r) => r.title))
  const risingLinks = [...new Set(interleave(rising.map((r) => r ?? [])))].filter((name) => !shown.has(name)).slice(0, RISING_POINTS).map((name) => ({ title: name, url: `https://github.com/${name}` }))
  const dweets = await soft(() => dwitterHotLinks(fetcher, DWEET_POINTS), (why) => notes.push(`the hot dweets could not be read: ${why}`))
  // The hosts take turns, so the list does not start with a screenful of Wikipedia.
  const links = interleave([(wiki ?? []).slice(0, WIKIPEDIA_POINTS), (esolangs ?? []).slice(0, ESOLANG_POINTS), (repos ?? []).slice(0, GITHUB_POINTS), risingLinks, memes ?? [], (dweets ?? []).slice(0, DWEET_POINTS), lemmyMemes ?? [], showerthoughts ?? []])
  t.startingPoints = pickDoors(links, t.interests, createPrng((t.forkling.seed ^ Number(today.replaceAll('-', ''))) >>> 0))
  // Kept for the day, so a replan after the morning can still name them, and the links are pages it has now seen.
  mind.points = { date: today, list: t.startingPoints.map((p) => ({ title: p.title.slice(0, 200), url: p.url.slice(0, 500), door: p.door })).slice(0, 30) }
  mind.seen = rememberSeen(mind.seen ?? [], links.map((l) => ({ title: l.title.slice(0, 200), url: l.url.slice(0, 500) })))
  mind.pausedHosts = fetcher.pausedHosts()
}

/** The address of a dweet's run in the sandbox: a picture on the dweet's item that only `dweetRuns` can show. */
const RUN_SUFFIX = '#run'

/**
 * Reading for a trip, with dweets run in the sandbox unit when there is one (Roman, 20 November): a dweet read there gets one
 * picture, its run, which a look may see; the look's fetcher makes the screenshot when asked for it. Without the unit a dweet
 * is text only, and nothing else changes.
 */
export function dweetRuns(fetcher: Fetcher, sandbox: Parameters<typeof renderDweet>[0]): { open: (url: string) => Promise<Item>; fetcher: Fetcher } {
  if (!sandbox || sandbox.sandboxed !== true) return { open: (url) => readUrl(fetcher, url), fetcher }
  const code = new Map<string, string>()
  return {
    async open(url) {
      const id = dweetIdOf(url)
      if (id === null) return readUrl(fetcher, url)
      let d: Dweet | null = null
      const item = await dwitterDweet(fetcher, id, [], (got) => (d = got))
      if (!d) return item
      code.set(`${item.url}${RUN_SUFFIX}`, (d as Dweet).plain)
      return { ...item, images: [{ url: `${item.url}${RUN_SUFFIX}`, licence: null, credit: `a run of ${item.title} in the sandbox` }] }
    },
    fetcher: {
      ...fetcher,
      async bytes(url, opt) {
        const plain = code.get(url)
        if (plain === undefined) return fetcher.bytes(url, opt)
        const png = await renderDweet(sandbox, plain)
        if (!png) throw new Error('the dweet gave no picture in the sandbox')
        return { bytes: new Uint8Array(png), contentType: 'image/png', url }
      },
    },
  }
}

/**
 * A wander step has run its time: a trip (spec 6.2). Up to 6 reads on allowed sites, each a fetch by code and one Haiku call
 * whose answer the code checks. It writes a trail and the souvenirs that passed their checks, moves the interests (each change
 * pointing at the trail), and counts its reads against the day's 40. Never runs in a dry run or without the web and a model.
 */
export async function tripStep(t: Tick): Promise<void> {
  const pending = t.pendingTrip
  if (!pending) return
  const { step } = pending
  const { notes, remember, justNow, nowIso, today, parts } = t
  const skip = (why: string) => {
    notes.push(`wander: ${why}`)
    remember.push({ at: nowIso, kind: 'event', text: `Could not go wandering: ${why}.`, verb: 'wander', engine: true })
    justNow.push(`could not wander: ${why}`)
  }
  if (t.deps.dryRun) {
    notes.push('dry run: would wander')
    return
  }
  const { fetcher } = t
  const llm = t.deps.llm
  if (!fetcher) return skip('there is no way to reach the web this tick')
  if (!llm) return skip('there is no model this tick')
  if (creditWait(t)) return skip('the credit is empty: no model this tick')
  const readsLeft = MAX_READS_PER_DAY - t.trips.reads
  if (readsLeft <= 0) return skip(`the ${MAX_READS_PER_DAY} reads of the day are used`)
  // A topic is matched with the titles of pages it has really seen (no search: robots.txt allows none); nothing is guessed into an address.
  const pool: SeenPage[] = [...(t.mind.seen ?? []), ...t.startingPoints.map((p) => ({ title: p.title, url: p.url }))]
  const target = step.targetId ?? ''
  // On the open web (v5) any address that passes the open rule may start a trip, if Merge was shown it.
  const open = fetcher.open

  /** A model call booked in the ledger and the tick log. A call that never happened is only noted. */
  const book = (kind: 'read' | 'vision' | 'search', usage: Usage | undefined, usd: number, ok: boolean, note: string | undefined) => {
    if (usage) {
      const call: BudgetCall = { at: nowIso, kind, model: HAIKU, input: usage.input, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite, output: usage.output, usd }
      t.budget = recordJournaled(t.budget, call, t.budgetJournal)
      t.calls.push(call)
      t.attempts.push({ kind, model: HAIKU, usd, ok, ...(kind === 'search' && !ok && note ? { error: note.slice(0, 200) } : {}) })
    } else if (note) {
      t.attempts.push({ kind, model: HAIKU, usd: 0, ok: false, error: note.slice(0, 200) })
    }
  }

  // A wander with a query searches first (decided 7.10): the results join what Merge has seen, and the read call chooses the first page from them.
  let first: Item | undefined
  let start: Start
  if (step.query !== undefined) {
    const search = t.deps.search
    if (!searchHere(t.deps, t.config.v5.on) || !search || !open) return skip('search is not available here')
    // No model call while asleep (CLAUDE.md), and a search is one.
    if (t.asleep) return skip('it is night: no search while asleep')
    // The guard sees the most a search can cost: the input its results may be, its output, and every search it may run.
    const estimate = estimateCallUsd(HAIKU, SEARCH_INPUT_ESTIMATE, SEARCH_MAX_TOKENS) + SEARCH_USD * SEARCH_MAX_USES
    if (!canSpend(t.budget, estimate, t.credits)) return skip('the budget has no room for a search')
    // A known visitor's name is never sent to the search engine.
    const visitorNames = Object.values(t.visitors.visitors).map((v) => v.name)
    const found = await runSearch({ dir: t.dir, now: t.nowMs, query: step.query, source: search, blocklist: open.blocklist, visitorNames })
    // Booked with the real `usage.searches` (a failed attempt with its conservative usage, since it may have been billed).
    if (found.kind === 'ok') book('search', found.usage, costUsd(HAIKU, found.usage), true, undefined)
    // "Search is off" is a plain state: told to Merge, booked as nothing, and marked for the health file.
    else if (found.kind === 'off') t.attempts.push({ kind: 'search', model: HAIKU, usd: 0, ok: false, error: SEARCH_OFF })
    else if (found.kind === 'failed') book('search', found.usage, costUsd(HAIKU, found.usage), false, SEARCH_FAILED)
    const said = plainSearch(found)
    notes.push(`wander: ${said}`)
    if (found.kind !== 'ok' || found.results.length === 0) {
      remember.push({ at: nowIso, kind: 'reading', text: `${said.charAt(0).toUpperCase()}${said.slice(1)}, so I read nothing.`, verb: 'wander', goalRef: `today:${pending.index}` })
      justNow.push(`${said}, so read nothing`)
      parts.push(found.kind === 'ok' ? `searched for ${found.query}, read nothing` : 'could not search')
      return
    }
    t.mind.seen = rememberSeen(t.mind.seen ?? [], found.results.map((r) => ({ title: r.title, url: r.url })))
    first = searchItem(found.query, found.results)
    start = { ok: true, kind: 'topic', value: (target.trim() || found.query).slice(0, 300), url: found.results[0]!.url }
  } else {
    start = resolveStart(target, t.wander.souvenirs, pool, t.wander.readBefore, open ? (url) => openAllowed(url, open.blocklist) : undefined)
  }
  if (!start.ok && start.unseen) {
    // A title or address it was never shown: no fetch, no trail, and said as plainly as a trip that read nothing.
    const looked = target.trim().slice(0, 200)
    notes.push(`wander: ${start.reason}, so nothing was fetched`)
    remember.push({ at: nowIso, kind: 'reading', text: `Looked for ${looked}, but I have not seen a page called that, so I read nothing about it.`, verb: 'wander', goalRef: `today:${pending.index}` })
    justNow.push(`looked for ${looked}: have not seen a page called that, so read nothing`)
    parts.push(`looked for ${looked}, read nothing`)
    return
  }
  if (!start.ok) return skip(start.reason)

  const id = `${today}-${t.wander.trailsToday + t.newTrails.length + 1}`
  const dweet = dweetRuns(fetcher, t.deps.dweetSandbox)
  const result = await runTrip(
    {
      open: dweet.open,
      read: (item) =>
        performRead({ llm, fetcher, seed: ownNotes(t.page, t.w.seed), purpose: step.reason, interests: t.interests, mayCall: (usd) => canSpend(t.budget, usd, t.credits), readRecently: t.wander.readRecently }, item),
      now: () => nowIso,
      known: { souvenirs: t.wander.souvenirs, readRecently: t.wander.readRecently },
      readsLeft,
      look: (item, picture, reaction) => performLook({ llm, fetcher: dweet.fetcher, seed: ownNotes(t.page, t.w.seed), mayCall: (usd) => canSpend(t.budget, usd, t.credits) }, item, picture, reaction),
      looksLeft: MAX_LOOKS_PER_DAY - t.trips.looks,
      // Booked at once, so the guard sees the cost before the next call.
      onRead: (_item, outcome) => book('read', outcome.usage, outcome.usd, outcome.answer !== null, outcome.note),
      onLook: (_item, outcome) => book('vision', outcome.usage, outcome.usd, outcome.text !== null, outcome.note),
      // A failed read is said plainly on the open web: "could not read: 403" (spec v5 2.1 item 5b).
      // The narrow news rule on titles (decided 7.7), and the results read only to choose the first page (decided 7.10).
      ...(open ? { describeFailure: plainFailure, newsWord: narrowNewsWord } : {}),
      // Under v5 a read page keeps a few of its own lines in its trail, for the map of ways and a proposal to quote.
      ...(t.config.v5.on ? { keepLines: true } : {}),
      ...(first
        ? {
            choose: (item: Item) =>
              performRead({ llm, fetcher, seed: ownNotes(t.page, t.w.seed), purpose: step.reason, interests: t.interests, mayCall: (usd) => canSpend(t.budget, usd, t.credits) }, item, { choosing: true }),
          }
        : {}),
    },
    { id, date: today, purpose: step.reason, startKind: start.kind, startValue: start.value, startUrl: start.url, ...(first ? { first } : {}) },
  )

  const before = t.interests
  t.newTrails.push(result.trail)
  t.newSouvenirs.push(...result.souvenirs)
  for (const feed of result.feeds) {
    const source: InterestSource = { id: (feed.souvenirId ?? `trail:${id}`).slice(0, 80), title: feed.title.slice(0, 200), url: feed.url.slice(0, 300), at: nowIso }
    t.interests = feedTopic(t.interests, { topic: feed.topic, event: feed.event, trail: id, source, nowIso })
  }
  // The topic a trip raised the most, if by 15 or more, is a spark for the next decide call.
  const gains = [...new Set(result.feeds.map((f) => f.topic))].map((topic) => {
    const key = Object.keys(t.interests.topics).find((k) => k === topic) ?? topic
    return { topic, gain: (t.interests.topics[key]?.weight ?? 0) - (before.topics[key]?.weight ?? 0) }
  })
  const best = gains.sort((a, b) => b.gain - a.gain)[0]
  if (best && best.gain >= SPARK_GAIN && (t.mind.sparked?.date !== today || t.mind.sparked.count < 2)) {
    t.mind.sparked = { date: today, count: t.mind.sparked?.date === today ? t.mind.sparked.count : 0, pending: { topic: best.topic.slice(0, 60), gain: best.gain } }
  }
  t.mind.seen = rememberSeen(t.mind.seen ?? [], result.seen)
  t.mind.trips = { date: today, reads: t.trips.reads + result.reads, trips: t.trips.trips + 1, looks: t.trips.looks + result.looks, starts: [...t.trips.starts, startKey(start.value)].slice(-60) }
  t.trips = t.mind.trips
  // Where the trip started, for the week's share of trips through a stranger's door (spec 12.3): measured, never enforced.
  const topNow = Object.entries(before.topics).sort((a, b) => b[1].weight - a[1].weight).slice(0, 5).map(([topic]) => topic)
  const top = t.mind.wakeFive?.date === today ? t.mind.wakeFive.topics : topNow
  const stranger = isStrangerStart(start, top, t.startingPoints.find((p) => p.url === start.url)?.title)
  const day = t.mind.doorDays?.find((d) => d.date === today)
  t.mind.doorDays = [...(t.mind.doorDays ?? []).filter((d) => d.date !== today), { date: today, trips: (day?.trips ?? 0) + 1, strangers: (day?.strangers ?? 0) + (stranger ? 1 : 0) }].sort((a, b) => a.date.localeCompare(b.date)).slice(-7)
  t.sources = addStats(t.sources, today, result.stats)
  t.mind.pausedHosts = fetcher.pausedHosts()
  for (const _ of result.souvenirs) t.moodEvents.push('souvenirKept')

  notes.push(...result.notes.slice(0, 10))
  // A trip that found no page to read says so in plain words, so nothing written after it can pretend it read something.
  if (startedReadLately(result.trail)) {
    // The 30-day rule (spec 6.6), not a page that would not open: said so, so Merge does not come to believe the site is closed to it.
    remember.push({ at: nowIso, kind: 'reading', text: `Went back to ${start.value}, but I read it lately, and I do not read a page twice in 30 days, so I read nothing new.`, verb: 'wander', goalRef: `today:${pending.index}` })
    justNow.push(`went back to ${start.value}: read it lately, so read nothing new`)
    parts.push(`went back to ${start.value}, read nothing new`)
    return
  }
  if (result.trail.pages.every((p) => p.failed)) {
    const first = result.trail.pages[0]?.failed
    const why = open && first?.startsWith('could not read') ? first : 'the page could not be read'
    remember.push({ at: nowIso, kind: 'reading', text: `Looked for ${start.value} and found nothing to read (${why}), so I read nothing about it.`, verb: 'wander', goalRef: `today:${pending.index}` })
    justNow.push(open ? `looked for ${start.value}: ${why}, so read nothing` : `looked for ${start.value}: found nothing to read, so read nothing`)
    parts.push(`looked for ${start.value}, read nothing`)
    return
  }
  const kept = result.souvenirs.length
  const summary = `${result.trail.pages.length} page${result.trail.pages.length === 1 ? '' : 's'}${kept > 0 ? `, kept ${kept} souvenir${kept === 1 ? '' : 's'}` : ''}`
  remember.push({ at: nowIso, kind: 'reading', text: `Wandered from ${start.value}: ${summary}.`, verb: 'wander', goalRef: `today:${pending.index}` })
  for (const s of result.souvenirs) rememberScored(t, { at: nowIso, kind: 'made', text: `Kept a souvenir from ${s.source.title}: "${s.content}"`, verb: 'wander', goalRef: `today:${pending.index}` }, 'souvenirKept')
  justNow.push(`wandered from ${start.value}: ${summary}`)
  parts.push(`wandered from ${start.value}`)
}
