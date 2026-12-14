import { MAX_TRIP_READS, Souvenir, type Trail, type TrailPage } from '@forkling/schema'
import { similarity } from '@forkling/sim'
import { WebError } from './fetch.ts'
import { isMemeTemplate, type Item, type ItemLink } from './item.ts'
import type { SeenPage } from './lookup.ts'
import { pageLines } from './page-lines.ts'
import { chosenLink, clampInterest, clampReaction, cleanTopics } from './read.ts'
import type { LookOutcome } from './look.ts'
import type { Kept } from './read.ts'
import type { ReadOutcome } from './readcall.ts'

/** The most reads a day (spec 9.8). A skipped item does not count. */
export const MAX_READS_PER_DAY = 40
export const MAX_SOUVENIRS_PER_TRIP = 3
/** A souvenir this alike to an earlier one, by word 3-grams, is a copy (spec 12.2). */
export const SOUVENIR_SIMILARITY = 0.5
/** A page whose read call scored 3 or less is boring to Merge (spec 6.6). */
const BORING = 3
/** Items skipped before a read, past which a trip gives up looking for one it can read. */
const MAX_SKIPS = 2
/** The skip reason (`web/skip.ts`) of a page that is fine but was read lately: the trip goes on from its links. */
const READ_LATELY = 'read in the last 30 days'
/** The links of each page the trip was shown that are kept as pages Merge has seen. */
const SEEN_PER_PAGE = 12

export interface KnownSouvenir {
  id: string
  url: string
  content: string
}

export interface TripDeps {
  /** A link to an item, through the adapters. Throws a `WebError` when it cannot be read. */
  open(url: string): Promise<Item>
  /** One read call for one item, with the code's judgement of its souvenir. */
  read(item: Item): Promise<ReadOutcome>
  now(): string
  known: { souvenirs: readonly KnownSouvenir[]; readRecently(url: string): boolean }
  /** Reads the day still allows. */
  readsLeft: number
  /** Called after each model call and before the next, so the caller books its cost in time. */
  onRead?(item: Item, outcome: ReadOutcome): void
  /** A look at one of an item's pictures (spec 7.8), given what the read call made of the page. */
  look?(item: Item, picture: number, reaction: string): Promise<LookOutcome>
  /** Looks the day still allows. Missing means none. */
  looksLeft?: number
  onLook?(item: Item, outcome: LookOutcome): void
  /** How a failed read is written in the trail and the notes; `<code>: <message>` by default, plain words on the open web. */
  describeFailure?(error: unknown): string
  /**
   * The news rule on titles (decided 7.7; the open web passes `narrowNewsWord`): the word that drops a page by its title, or null.
   * A dropped page costs no read and no model call, and links whose titles it drops are never offered. Missing, nothing is dropped.
   */
  newsWord?(title: string): string | null
  /**
   * The read call on a search's results (`TripInput.first`), only to choose the first page (decided 7.10). Missing, `read` is
   * used. Its answer's `next` is the only thing taken from it: no page, no souvenir, no look and no topic, and no read is counted.
   */
  choose?(item: Item): Promise<ReadOutcome>
  /** Under v5: each page the general reader read (`Item.open`) keeps a few of its own lines in the trail (`pageLines`), for the scout and propose calls to quote. */
  keepLines?: boolean
}

export interface TripInput {
  id: string
  date: string
  purpose: string
  startKind: 'topic' | 'feed' | 'souvenir'
  startValue: string
  startUrl: string
  /** A search's results as an item (decided 7.10): the read call chooses the first page from its links, as data. */
  first?: Item
}

export interface TopicFeed {
  topic: string
  event: 'page' | 'souvenir'
  souvenirId?: string
  /** The page that gave the topic: the interest's source, so an obsession can say where it began. */
  url: string
  title: string
}

export interface HostStat {
  host: string
  reads: number
  souvenirs: number
  boring: number
  failures: number
}

export interface TripResult {
  trail: Trail
  souvenirs: Souvenir[]
  /** Dropped souvenirs and why, so the log can say. */
  dropped: { title: string; reason: string }[]
  /** What each page and souvenir feeds into the interests, in order. */
  feeds: TopicFeed[]
  /** Reads this trip used from the day's allowance: fetches that were tried, not items skipped. */
  reads: number
  /** Looks this trip made at pictures. */
  looks: number
  /** The links the trip was shown on the pages it opened, so Merge can later match a topic to a real title. */
  seen: SeenPage[]
  usd: number
  stats: HostStat[]
  notes: string[]
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'souvenir'

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname
  } catch {
    return 'unknown'
  }
}

const lastSegment = (url: string): string => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? url)
  } catch {
    return url
  }
}

const describe = (error: unknown): string => (error instanceof WebError ? `${error.code}: ${error.message}` : (error as Error).message)

/**
 * A trip (spec 6.2): up to 6 reads, where the read call chooses each next link. A failed fetch counts as a read and the trip
 * goes on from the previous page's other links once; a second failure ends it. A page that cannot be read before any model
 * call (too short, read lately) does not count. Every souvenir passes the rails of spec 12.2 on top of the word-for-word check.
 * Does no writing: it returns the trail, the souvenirs and what they feed, for the tick to write.
 */
export async function runTrip(deps: TripDeps, input: TripInput): Promise<TripResult> {
  const pages: TrailPage[] = []
  const souvenirs: Souvenir[] = []
  const dropped: TripResult['dropped'] = []
  const feeds: TopicFeed[] = []
  const stats = new Map<string, HostStat>()
  const notes: string[] = []
  const visited = new Set<string>()
  const attempted = new Set<string>()
  const seen: SeenPage[] = []
  /** Addresses reached by a guessed link: their pages say so, so a missing guess is not taken for a missing page. */
  const guessed = new Set<string>()
  const guessMark = (u: string): { guess?: true } => (guessed.has(u) ? { guess: true } : {})
  const follow = (link: ItemLink | undefined): string | null => {
    if (!link) return null
    if (link.guess) guessed.add(link.url)
    return link.url
  }
  let reads = 0
  let failures = 0
  let skips = 0
  let looks = 0
  let usd = 0

  const stat = (host: string): HostStat => {
    let s = stats.get(host)
    if (!s) stats.set(host, (s = { host, reads: 0, souvenirs: 0, boring: 0, failures: 0 }))
    return s
  }
  const limit = Math.min(MAX_TRIP_READS, deps.readsLeft)
  if (limit <= 0) notes.push('no reads left today')

  /** The links of the last page read that the trip has not tried: where it goes when something fails. */
  let previous: Item | null = null
  const untried = () => previous?.links.filter((l) => !attempted.has(l.url) && !visited.has(l.url) && !deps.known.readRecently(l.url)) ?? []

  let url: string | null = limit > 0 ? input.startUrl : null
  if (input.first && limit > 0) {
    const newsWord = deps.newsWord
    const first: Item = newsWord ? { ...input.first, links: input.first.links.filter((l) => newsWord(l.title) === null) } : input.first
    for (const l of first.links) if (!seen.some((x) => x.url === l.url)) seen.push({ title: l.title.slice(0, 200), url: l.url.slice(0, 500) })
    const outcome = await (deps.choose ?? deps.read)(first)
    usd += outcome.usd
    deps.onRead?.(first, outcome)
    const next = outcome.answer ? chosenLink(outcome.answer, first) : null
    // The results are the previous page: when a chosen result cannot be read, the trip goes on to a result it did not try.
    // When the choose call picks none, or gives no usable answer, the trip ends here with nothing fetched.
    previous = first
    if (!next) notes.push(`the read call chose none of the results for ${first.title}${outcome.note ? ` (${outcome.note})` : ''}`)
    url = next ? follow(next) : null
  }
  while (url !== null && reads < limit) {
    attempted.add(url)
    let item: Item
    try {
      item = await deps.open(url)
    } catch (error) {
      reads++
      failures++
      const reason = (deps.describeFailure ?? describe)(error)
      pages.push({ url: url.slice(0, 500), title: lastSegment(url).slice(0, 200), fetchedAt: deps.now(), failed: reason.slice(0, 200), topics: [], ...guessMark(url) })
      stat(hostOf(url)).reads++
      stat(hostOf(url)).failures++
      notes.push(`could not read ${url}: ${reason}`)
      url = failures >= 2 ? null : follow(untried()[0])
      continue
    }

    // The news rule on the page's title, and on the titles of the links it offers (decided 7.7).
    if (deps.newsWord) {
      const word = deps.newsWord(item.title)
      if (word) {
        skips++
        const why = `news (${word})`
        notes.push(`skipped ${item.title}: ${why}`)
        if (pages.length === 0) pages.push({ url: item.url.slice(0, 500), title: item.title.slice(0, 200), fetchedAt: deps.now(), failed: `skipped: ${why}`.slice(0, 200), topics: [] })
        url = skips >= MAX_SKIPS ? null : follow(untried()[0])
        continue
      }
      const newsWord = deps.newsWord
      item = { ...item, links: item.links.filter((l) => newsWord(l.title) === null) }
    }

    // A guessed link (a name made into an address) is not a page Merge was shown, so a later plan never starts from it.
    for (const l of item.links.filter((x) => !x.guess).slice(0, SEEN_PER_PAGE)) if (!seen.some((x) => x.url === l.url)) seen.push({ title: l.title.slice(0, 200), url: l.url.slice(0, 500) })
    const outcome = await deps.read(item)
    usd += outcome.usd
    deps.onRead?.(item, outcome)

    if (outcome.skipped) {
      skips++
      notes.push(`skipped ${item.title}: ${outcome.skipped}`)
      if (pages.length === 0) pages.push({ url: item.url.slice(0, 500), title: item.title.slice(0, 200), fetchedAt: deps.now(), failed: `skipped: ${outcome.skipped}`.slice(0, 200), topics: [] })
      // A page read lately is still a way in: the trip goes on from its links, not from where it started.
      if (outcome.skipped === READ_LATELY && previous === null) previous = item
      url = skips >= MAX_SKIPS ? null : follow(untried()[0])
      continue
    }

    reads++
    const host = item.source
    stat(host).reads++
    if (!outcome.answer) {
      const why = outcome.note ?? 'no usable answer'
      notes.push(`${item.title}: ${why}`)
      pages.push({ url: item.url.slice(0, 500), title: item.title.slice(0, 200), fetchedAt: deps.now(), failed: why.slice(0, 200), topics: [], ...guessMark(item.url) })
      break
    }

    visited.add(item.url)
    const answer = outcome.answer
    const topics = cleanTopics(answer.topics)
    const interest = clampInterest(answer.interest)
    if (interest <= BORING) stat(host).boring++
    const page: TrailPage = { url: item.url.slice(0, 500), title: item.title.slice(0, 200), fetchedAt: deps.now(), reaction: clampReaction(answer.reaction), topics, interest, ...guessMark(item.url) }

    // Only of a page the general reader read (`generalPage` marks it `open`): its text is the page's own words. A host adapter's item
    // (`sources/`) is put together by code ("Post in c/x on Lemmy: ...", "Score 12, 3 comments."), and a line of code's is not a
    // line a page says, so none is kept to be quoted later (the safety review of #597).
    if (deps.keepLines && item.open === true) {
      const lines = pageLines(item.text)
      if (lines.length > 0) page.lines = lines
    }

    for (const topic of topics) feeds.push({ topic, event: 'page', url: item.url, title: item.title })

    // A look at a picture it asked for, within the day's 20 (spec 7.8). A meme format's template is looked at even when it did not
    // ask: the picture is the format, and a meme is drawn from what Merge saw in it.
    const want = answer.look ?? (isMemeTemplate(item) ? 1 : null)
    if (want !== null && deps.look && Number.isInteger(want) && want >= 1 && want <= item.images.length && looks < (deps.looksLeft ?? 0)) {
      looks++
      const picture = await deps.look(item, want, page.reaction ?? '')
      usd += picture.usd
      deps.onLook?.(item, picture)
      if (picture.text) page.look = picture.text.slice(0, 600)
      else notes.push(`look at ${item.title}: ${picture.note ?? 'nothing seen'}`)
    }

    const kept = outcome.souvenir.kept
    if (outcome.souvenir.dropped) dropped.push({ title: item.title, reason: outcome.souvenir.dropped })
    if (kept) {
      const made = makeSouvenir({ kept, item, topics, date: input.date, now: deps.now(), have: souvenirs, known: deps.known.souvenirs })
      if (made.ok) {
        souvenirs.push(made.souvenir)
        page.souvenirId = made.souvenir.id
        stat(host).souvenirs++
        for (const topic of topics) feeds.push({ topic, event: 'souvenir', souvenirId: made.souvenir.id, url: item.url, title: item.title })
      } else {
        dropped.push({ title: item.title, reason: made.reason })
      }
    }
    pages.push(page)
    previous = item

    const next = chosenLink(answer, item)
    url = next && !visited.has(next.url) && !attempted.has(next.url) ? follow(next) : null
  }

  if (pages.length === 0) pages.push({ url: input.startUrl.slice(0, 500), title: lastSegment(input.startUrl).slice(0, 200), fetchedAt: deps.now(), failed: notes.at(-1)?.slice(0, 200) ?? 'not read', topics: [] })
  for (const d of dropped) notes.push(`souvenir dropped (${d.title}): ${d.reason}`)

  return {
    trail: { id: input.id, date: input.date, purpose: input.purpose.slice(0, 300), start: { kind: input.startKind, value: input.startValue.slice(0, 300) }, pages },
    souvenirs,
    dropped,
    feeds,
    reads,
    looks,
    seen,
    usd,
    stats: [...stats.values()],
    notes,
  }
}

type Made = { ok: true; souvenir: Souvenir } | { ok: false; reason: string }

/** A kept souvenir as a file, after the rails of spec 12.2: one a page, no near copies, 3 a trip. */
function makeSouvenir(a: { kept: Kept; item: Item; topics: string[]; date: string; now: string; have: readonly Souvenir[]; known: readonly KnownSouvenir[] }): Made {
  const { kept, item, have, known } = a
  if (have.length >= MAX_SOUVENIRS_PER_TRIP) return { ok: false, reason: `at most ${MAX_SOUVENIRS_PER_TRIP} souvenirs a trip` }
  const earlier = [...known.map((k) => ({ url: k.url, content: k.content, id: k.id })), ...have.map((s) => ({ url: s.source.url, content: s.content, id: s.id }))]
  if (earlier.some((e) => e.url === item.url)) return { ok: false, reason: 'same source as an earlier souvenir' }
  if (kept.kind === 'image') {
    if (earlier.some((e) => e.content === kept.content)) return { ok: false, reason: 'the same picture as an earlier souvenir' }
  } else if (earlier.some((e) => similarity(e.content, kept.content) > SOUVENIR_SIMILARITY)) return { ok: false, reason: 'a near copy of an earlier souvenir' }

  const taken = new Set(earlier.map((e) => e.id))
  const base = `${a.date}-${slug(item.title)}`
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`

  const common = { id, why: kept.why.slice(0, 300), topics: a.topics, source: { url: item.url.slice(0, 500), title: item.title.slice(0, 200), fetchedAt: a.now }, licence: null, placedIn: null }
  const shape =
    kept.kind === 'image'
      ? { ...common, kind: 'image', content: kept.content, licence: kept.licence, credit: kept.credit }
      : kept.kind === 'fact'
        ? { ...common, kind: 'fact', content: kept.content, evidence: kept.evidence }
        : { ...common, kind: 'quote', content: kept.content }
  const parsed = Souvenir.safeParse(shape)
  return parsed.success ? { ok: true, souvenir: parsed.data } : { ok: false, reason: 'it did not fit the souvenir format' }
}
