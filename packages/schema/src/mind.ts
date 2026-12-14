import { z } from 'zod'
import { Timestamp } from './intention.ts'
import { VerbGroup } from './species.ts'

/** Hard monthly ceiling per forkling in US dollars, the server included (CLAUDE.md, spec 13). Raised from $20 to $23 by Roman on 16 November 2026, with a model cap of $15 for Merge. */
export const TOTAL_CAP_USD = 23
/** What the server is guessed to cost a month (Hetzner CX23 with Swedish VAT) until Roman has the first invoice. */
export const DEFAULT_SERVER_USD = 7.49
/** The model cap is the total cap minus what the server really costs. */
export const modelCapUsd = (serverUsd: number): number => Math.round((TOTAL_CAP_USD - serverUsd) * 100) / 100

/** One designed object (or coded project) a day, and a request that is never answered is given up on after this long. */
export const MAX_BUILDS_PER_DAY = 1
/** Coded Pages projects a week. */
export const MAX_CODE_PER_WEEK = 2
export const BUILD_EXPIRES_HOURS = 72

export const BuildKind = z.enum(['object', 'code'])
export type BuildKind = z.infer<typeof BuildKind>

/** `mind/builds/<id>.json`: what the mind asked the builder for. Its words are the forkling's own and are length-limited. */
export const BuildRequest = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/, 'lowercase words with dashes'),
  kind: BuildKind,
  name: z.string().min(1).max(60),
  /** What it wants it for, in its voice. */
  purpose: z.string().min(1).max(300),
  /** For a coded project: what a visitor does and sees. */
  howItPlays: z.string().max(300).optional(),
  goalRef: z.string().max(40).optional(),
  /** A mechanism that runs a physics sequence, not a plain object. */
  contraption: z.boolean().default(false),
  requestedAt: Timestamp,
})
export type BuildRequest = z.infer<typeof BuildRequest>

/** At most this many eye-cam frames a day: each costs a render and a vision call. */
export const MAX_PHOTOS_PER_DAY = 12

/** One frame the eye cam should take: where the eye is and what it looks at, in world meters. Rendered after the tick. */
export const PhotoShot = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/),
  at: Timestamp,
  eye: z.tuple([z.number(), z.number(), z.number()]),
  look: z.tuple([z.number(), z.number(), z.number()]),
  subjectId: z.string().max(60).optional(),
  /** Asked for with the photograph verb, or something new came into view. */
  why: z.enum(['photograph', 'noticed']),
  goalRef: z.string().max(40).optional(),
  /** Its reason, in its voice. */
  reason: z.string().max(200),
})
export type PhotoShot = z.infer<typeof PhotoShot>

/** `mind/state.json`: what the mind has already seen, so it can tell what is new. */
/** What the thought tick keeps between ticks (spec 2.2, 2.3, 11.3). Absent in a world that has never had one. */
export const ThoughtState = z.object({
  /** When the last thought tick ran, good or not, so the next one is an interval later. */
  lastAt: Timestamp.optional(),
  /** Failed thought ticks in a row. The fifth pauses them for 15 minutes. */
  failures: z.number().int().nonnegative().default(0),
  pausedUntil: Timestamp.optional(),
  /** Replans a thought tick has asked for on `date`: at most 4 a day. */
  replans: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  /** A replan asked for and not yet answered by a decide call. */
  replanRequest: z.object({ reason: z.string().max(140), at: Timestamp }).optional(),
  /** The last 5 thought lines, newest last: "you just thought". */
  recent: z.array(z.string().max(140)).max(5).default([]),
  /** The step and notes the last thought was made for: with no new event and the same step and notes, the next thought tick makes no call (audit 17 Nov). */
  lastInput: z.string().max(400).optional(),
})
export type ThoughtState = z.infer<typeof ThoughtState>

/** The interests at 40 or more when Merge woke on a local date (spec 2.5: found needs 3 days in a row). */
export const WakeSnapshot = z.object({ date: z.iso.date(), topics: z.record(z.string().max(60), z.number()) })
export type WakeSnapshot = z.infer<typeof WakeSnapshot>

/**
 * Spec v5 (lane B): what the proposal steps must remember between ticks and across a restart.
 * - `polls`: when each poll last ran (`queue`, `hints`), on the loop's clock.
 * - `fetches`: the check fetches of one local date (decided 3.4: 15 a day, the map's included).
 * - `tries`: paid calls whose answer was not usable, by key (`factcheck:<id>`, `trialreview:<id>`, ...): the tries on `day`, in all,
 *   and the earliest next try. A failed call is never repeated on the next tick.
 */
export const QuestTry = z.object({ day: z.iso.date(), today: z.number().int().nonnegative(), total: z.number().int().nonnegative(), lastAt: Timestamp, nextAt: Timestamp.nullable().default(null) }).strict()
export type QuestTry = z.infer<typeof QuestTry>
const boundedRecord = <T extends z.ZodType>(value: T, max: number) =>
  z.record(z.string().min(1).max(120), value).refine((r) => Object.keys(r).length <= max, { message: `at most ${max} entries` })
export const QuestMindState = z
  .object({
    polls: boundedRecord(Timestamp, 10).default({}),
    fetches: z.object({ day: z.iso.date(), count: z.number().int().nonnegative() }).strict().nullable().default(null),
    tries: boundedRecord(QuestTry, 200).default({}),
  })
  .strict()
export type QuestMindState = z.infer<typeof QuestMindState>

export const MindState = z.object({
  /** Local date of the last morning plan. */
  lastPlanDate: z.iso.date().optional(),
  /** When the step whose effect was last applied began, so a step's effect happens once however many ticks follow it. */
  appliedStepAt: Timestamp.optional(),
  /** When the LLM was last asked, so strong needs don't wake it every tick. */
  lastThinkAt: Timestamp.optional(),
  /** After a plan came back empty or was turned down, no new plan is asked for before this time. */
  replanAfter: Timestamp.optional(),
  /** When a call last failed or gave nothing usable, so the mind is not asked again at every tick. */
  thinkFailedAt: Timestamp.optional(),
  /** The account's credit ran out (Roman, 21 Nov): no model call before `retryAt`; the wait doubles from 10 minutes to at most 2 hours and ends at the first call that goes through. */
  credit: z.object({ since: Timestamp, retryAt: Timestamp, waitMs: z.number().int().positive() }).optional(),
  /** Why the mind chose to stay up late, in its own words. */
  lateNightReason: z.string().max(200).optional(),
  /** Points of the daily allowance (spec 9.8) in hand, and the local date they were last topped up for. */
  allowance: z.object({ points: z.number().min(0), day: z.iso.date() }).optional(),
  /** The prices of the allowance, set again each Sunday from the ledger (audit 17 Nov). Absent until the first reset: the starting prices stand. */
  prices: z
    .object({
      fullWork: z.number().int().min(1),
      expand: z.number().int().min(1),
      expandEarned: z.number().int().min(1).optional(),
      trip: z.number().int().min(1),
      tend: z.number().int().min(1),
      sketch: z.number().int().min(1),
      found: z.number().int().min(1).optional(),
      /** The price before v4 (a found was a request to Roman). Read and ignored. */
      foundRequest: z.number().int().min(1).optional(),
      revisit: z.number().int().min(1),
      caption: z.number().int().min(1).optional(),
      page: z.number().int().min(1).optional(),
      /** The one price of a write before v4 (a caption and a page are priced apart now). Read and ignored. */
      write: z.number().int().min(1).optional(),
      reply: z.number().int().min(0),
      rest: z.number().int().min(0),
      /** Spec v5 3.3.2: a propose step (one Opus call and one check). Absent before v5: the starting price stands. */
      propose: z.number().int().min(1).optional(),
      /** A propose step that revises the map of ways (decided 17). Absent until a Sunday reset moved it: the starting price stands. */
      proposeMap: z.number().int().min(1).optional(),
      /** Decided 4.2: a field note (one Sonnet call that writes and checks it). */
      fieldnote: z.number().int().min(1).optional(),
    })
    .optional(),
  /** The local date the prices were last set, so it is once a Sunday. */
  pricesSetOn: z.iso.date().optional(),
  /** The last 30 grants of points and where each came from (spec v4 5.3): `daily` today. */
  grants: z.array(z.object({ at: Timestamp, points: z.number().min(0), source: z.string().min(1).max(40) })).max(30).optional(),
  /** The daily points the Sunday formula set (spec v4 5.2), and the date. Absent until 7 full days of overhead are on record: the starting 300 stands. */
  dailyPoints: z.object({ value: z.number().int().min(100), setOn: z.iso.date() }).optional(),
  /** The overhead spend of each past local date, read from the ledger the day after while its calls are still there (it keeps only 500). Last 14 days. */
  overheadDays: z.array(z.object({ date: z.iso.date(), usd: z.number().min(0) })).max(14).optional(),
  /** Steps it took recently, newest last, for the anti-fixation check. */
  recent: z.array(z.object({ verb: z.string(), targetId: z.string().optional(), at: Timestamp })).max(20).default([]),
  /**
   * A trip that raised an interest by 15 or more is a spark (spec 2.3): `pending` waits for the next decide call, and at most 2
   * sparks a day wake the mind. `count` is the sparks answered on `date`.
   */
  sparked: z.object({ date: z.iso.date(), count: z.number().int().nonnegative(), pending: z.object({ topic: z.string().max(60), gain: z.number() }).nullable() }).optional(),
  thought: ThoughtState.optional(),
  /**
   * Spec 9.3: the importance added up since the last reflection, when it was, and the reflections made on `date`. `pending` is a
   * reflection that changed the wants or said the plan no longer fits, waiting for a decide call to answer it (spec 2.3, `reflected`);
   * `questions` are the ones it asked itself, shown to the next reflection.
   */
  reflect: z.object({ sum: z.number().nonnegative().default(0), lastAt: Timestamp.nullable().default(null), date: z.string().default(''), today: z.number().int().nonnegative().default(0), pending: z.object({ reason: z.string().max(240) }).nullable().default(null), questions: z.array(z.string().max(140)).max(3).default([]) }).optional(),
  /** The want each open build was asked for (job id to want id), so a failed build counts against it (spec 9.4). Cleared when the result is booked. */
  jobWants: z.record(z.string().max(80), z.string().max(40)).optional(),
  /** When Merge put works away in the last 7 days (spec 9.9: at most 2 a week). */
  retirements: z.array(Timestamp).max(10).optional(),
  /** Results of the build worker the mind has booked (`seen`), and the ones it has not yet answered with a decide call (`pending`, spec 2.3). */
  jobs: z.object({ seen: z.array(z.string().max(80)).max(100).default([]), /** The newest `at` among the results cut from `seen`: a result with `at` at or before it is seen. Absent in a state written before the watermark. */ seenUntil: Timestamp.optional(), pending: z.array(z.object({ id: z.string().max(80), text: z.string().max(300) })).max(10).default([]) }).optional(),
  /** The last 3 wake-day snapshots of the strong interests (spec 2.5), newest last. */
  wakeTop: z.array(WakeSnapshot).max(3).optional(),
  /** The top 5 interests when Merge woke on a local date: a trip that starts from a page matching none of them is a stranger start (audit 17 Nov). */
  wakeFive: z.object({ date: z.iso.date(), topics: z.array(z.string().max(60)).max(5) }).optional(),
  /** The place the last expand was for, so the same place is never expanded twice in a row (spec 2.4). */
  lastExpandedPlace: z.string().max(80).nullable().optional(),
  /** The status the mind last saw on each place request and wish, so a change Roman makes is told once (spec 10.3). */
  requestSeen: z.record(z.string(), z.string()).optional(),
  wishSeen: z.record(z.string(), z.string()).optional(),
  /** The ids of the places the mind has seen, so a place that lands (Roman's build, spec 10.3) is noticed once. */
  placesSeen: z.array(z.string()).optional(),
  /** Roman's words about what he built or answered, as `name | status | note`, for the next decide call to read as data and then forget. */
  fromRoman: z.array(z.object({ id: z.string().max(120), text: z.string().max(700) })).max(8).optional(),
  /** How many times the fallback build has been asked for each place request, and when it may be asked again (spec 10.3). */
  fallbackTries: z.record(z.string(), z.object({ tries: z.number().int().nonnegative(), next: Timestamp })).optional(),
  /** When Merge last wrote a found request, for the 1 a week rail (spec 2.4). */
  founds: z.array(Timestamp).max(10).optional(),
  /** The real visits on the local date `date` (issue #422): people the viewer counted, and the places they walked into, by id. Counts only, no address and no id of a visitor. */
  visits: z.object({ date: z.iso.date(), visitors: z.number().int().nonnegative(), places: z.record(z.string().max(80), z.number().int().nonnegative()) }).optional(),
  /** Sketches made on `date` (spec 9.8: at most 3 a day), counted when one is shelved or scrapped. */
  sketches: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  /** Local date interests last faded, so they fade once a day. */
  interestsFadedOn: z.iso.date().optional(),
  /** Local date of the last sleep rewrite that was sent (or skipped for a day with nothing in it), so it happens once a night (spec 9.4). */
  lastRewriteDate: z.iso.date().optional(),
  /**
   * The sleep rewrite for the day `date`, not yet written (spec 9.4). `id` is its batch on the Batch API; null means the batch
   * is cancelled or failed and the same request is to be run as a normal call once Merge is up. `polledAt` keeps the batch from
   * being asked about more than every 5 minutes; `triedAt` keeps a failed normal call from being repeated within 30 minutes.
   * Until it lands Merge runs on yesterday's summary and wants, and the site says the entry is still being written.
   */
  /** Local date the page last changed, so it changes at most once a day and the prompt cache stays warm (spec 9.7). */
  pageChangedOn: z.iso.date().optional(),
  /** Local date of the last usable weekly review, and when one last gave nothing usable (spec 9.5). */
  /** The notes found and not yet shown to a decide call, and when the `note` trigger last fired: at most once every 30 minutes (spec 2.3, 10.1). */
  notesWaiting: z.array(z.string().max(60)).max(20).optional(),
  lastNoteTriggerAt: Timestamp.optional(),
  /** Spec v4 8: the status of each request file (by date) at the last look, so a change Roman made is one stream event. */
  requestStatuses: z.record(z.string().max(10), z.string().max(10)).optional(),
  /** Spec v4 8: the ids of the tools in `mind/tools.json` Merge has been told about, so a new one is announced once. */
  toolsSeen: z.array(z.string().max(41)).max(40).optional(),
  /** Replies (answers, declines and keeps) made on `date`, for the 5 a day (spec 9.8). */
  replies: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  lastWeeklyDate: z.iso.date().optional(),
  /** The mood at wake on the last 3 mornings, for the spiral warning of the weekly health check (spec 9.6). */
  wakeMoods: z.array(z.object({ date: z.iso.date(), mood: z.number() })).max(3).optional(),
  weeklyTriedAt: Timestamp.optional(),
  /** When the goal-only review (every 3 days) last gave nothing usable, so it is not tried every tick. */
  goalReviewTriedAt: Timestamp.optional(),
  /** Under v5: the tries of the 3-day review on a local date, at most 3 a day, so a cut-off answer cannot be asked for all day. */
  goalReviewTries: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  /** A plan was turned down because its topic is closed for writing and the long goal is on that topic: the goal review runs early, once a day at most (audit 17 Nov). `closed` is how many pages closed it. */
  goalReviewEarly: z.object({ date: z.iso.date(), closed: z.number().int().nonnegative() }).optional(),
  /** The day an early goal review last ran, so it comes at most once a day. */
  goalReviewEarlyOn: z.iso.date().optional(),
  /** Plans turned down in a row, and when the last was: after 2 no replan is asked for until 60 minutes pass (audit 17 Nov). Cleared when a plan is accepted. */
  planRejects: z.object({ count: z.number().int().positive(), lastAt: Timestamp }).optional(),
  sleepRewrite: z.object({ id: z.string().min(1).nullable(), date: z.iso.date(), submittedAt: Timestamp, polledAt: Timestamp.optional(), triedAt: Timestamp.optional(), logbookDay: z.number().int().positive().optional() }).nullable().default(null),
  /** Reading sessions so far on a local date, for the daily limit; and whether the morning skim of the feeds is done. */
  readings: z.object({ date: z.iso.date(), count: z.number().int().nonnegative(), skimmed: z.boolean().default(false) }).optional(),
  /**
   * Web trips so far on a local date (spec 9.8): the reads they used (at most 40 a day), the trips, and where each started,
   * so the trip-start rail can drop a wander that starts where one already did today.
   */
  trips: z.object({ date: z.iso.date(), reads: z.number().int().nonnegative(), trips: z.number().int().nonnegative(), looks: z.number().int().nonnegative().default(0), starts: z.array(z.string().max(300)).max(60) }).optional(),
  /** Trips by day and how many started through a stranger's door, the last 7 days (spec 12.3, 12.6). */
  doorDays: z.array(z.object({ date: z.iso.date(), trips: z.number().int().nonnegative(), strangers: z.number().int().nonnegative() })).max(7).default([]),
  /** The pages Merge was shown links to on trips and front pages, newest last, at most 100: a topic is matched with a real title from here, never invented into an address. */
  seen: z.array(z.object({ title: z.string().max(200), url: z.string().max(500) })).max(100).default([]),
  /** Today's starting points (front-page links and 3 doors), kept for the day so a replan after the morning can still name them. */
  points: z.object({ date: z.iso.date(), list: z.array(z.object({ title: z.string().max(200), url: z.string().max(500), door: z.boolean() })).max(30) }).optional(),
  /** The day the boredom event was last written (spec 12.4 item 8), so it comes at most once a day. */
  boredom: z.object({ date: z.iso.date() }).optional(),
  /** Things made so far on a local date, for the daily limit. */
  arts: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  /** Eye-cam frames taken so far on a local date, for the daily limit, and the shots waiting to be rendered. */
  photos: z.object({ date: z.iso.date(), count: z.number().int().nonnegative(), queue: z.array(PhotoShot).max(MAX_PHOTOS_PER_DAY) }).optional(),
  /** Builds asked for so far on a local date, for the daily limit. */
  builds: z.object({ date: z.iso.date(), count: z.number().int().nonnegative() }).optional(),
  /** Coded projects asked for so far in an ISO week like `2026-W45`, for the weekly limit. */
  codeWeek: z.object({ week: z.string().regex(/^\d{4}-W\d{2}$/), count: z.number().int().nonnegative() }).optional(),
  /** The object build waiting on the builder: it ends when the object turns up in `objects/`, or when the builder says it failed, or after `BUILD_EXPIRES_HOURS`. */
  openBuild: z.object({ id: z.string().min(1), kind: BuildKind, requestedAt: Timestamp }).nullable().default(null),
  /**
   * The coded project waiting on the builder and then on a person. It is separate so that a pull request waiting to be
   * read does not block object builds, and it does not expire while that pull request is open.
   */
  openCode: z.object({ id: z.string().min(1), kind: BuildKind, requestedAt: Timestamp }).nullable().default(null),
  /** Times the body broke off a plan step to look after a need since the mind last decided, for its next prompt. Newest last. */
  brokenOff: z.array(z.object({ step: z.string().max(40), verb: z.string().max(40), need: z.string().max(20), at: Timestamp })).max(30).default([]),
  /** Web hosts paused after a 429 or a 403, with when each pause ends (spec 6.1). Nothing is fetched from one until then. */
  pausedHosts: z.record(z.string(), Timestamp).default({}),
  /** Why the validator last turned a plan down, newest last.*/
  rejections: z.array(z.object({ at: Timestamp, reasons: z.array(z.string()) })).max(10).default([]),
  /** Spec v5, lane B: the quest's own clocks and counts, kept on disk so a restart forgets nothing. Absent while v5 is off. */
  quest: QuestMindState.optional(),
})
export type MindState = z.infer<typeof MindState>

export const BudgetCall = z.object({
  at: Timestamp,
  kind: z.string().min(1),
  model: z.string().min(1),
  input: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  usd: z.number().nonnegative(),
  /** Under v5, the batch a sleep rewrite was collected from: a batch is booked once, even when the tick that booked it died. */
  batch: z.string().min(1).max(200).optional(),
  /** Under v5, the build job a session's call was journalled for as it was booked: `settleJobs` does not book it again. */
  job: z.string().min(1).max(80).optional(),
  /** Under v5, the second call of one step (a proposal's shorter try): the Sunday price adds its cost to the step and does not count it as another. */
  again: z.literal(true).optional(),
})
export type BudgetCall = z.infer<typeof BudgetCall>

/** What one kind of call has cost so far this month: enough to compare the cost table in spec 13 with what really happened. */
export const KindTotals = z.object({
  calls: z.number().int().nonnegative(),
  input: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  usd: z.number().nonnegative(),
})
export type KindTotals = z.infer<typeof KindTotals>

/**
 * `brain/budget.json`: this month's spend. The guard stops all LLM calls once `spentUsd` reaches `capUsd`, the model
 * cap. The model cap and the server's monthly price together never pass $20 (an older file with `capUsd: 10` stays at 10
 * until someone raises it).
 */
export const BudgetLedger = z.object({
  /** `YYYY-MM` in the forkling's time zone. */
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'like 2026-11'),
  /** What the server costs a month. Roman sets the real price after the first invoice. */
  serverUsd: z.number().nonnegative().max(TOTAL_CAP_USD).default(DEFAULT_SERVER_USD),
  capUsd: z.number().positive().max(TOTAL_CAP_USD).default(modelCapUsd(DEFAULT_SERVER_USD)),
  spentUsd: z.number().nonnegative().default(0),
  calls: z.array(BudgetCall).default([]),
  /** The month's calls by kind, counted from the first, so the list above being cut to its last 500 loses nothing here. */
  byKind: z.record(z.string(), KindTotals).default({}),
  /** Totals of earlier months, kept after the call list is reset. */
  history: z.array(z.object({ month: z.string(), spentUsd: z.number().nonnegative(), calls: z.number().int().nonnegative() })).default([]),
  /**
   * Under v5 only (lane C): the last entry of `brain/budget-journal.jsonl` folded into this ledger. Every paid call is appended to the
   * journal the moment it is booked, so a tick that throws after a call loses nothing. Never present while v5 is off.
   */
  journalN: z.number().int().nonnegative().optional(),
  /** Under v5 only: why the journal could not be read (`unreadable`, `unwritable`, `too long`). While set, the guard allows no call. */
  journalProblem: z.enum(['unreadable', 'unwritable', 'too long']).optional(),
}).refine((l) => l.capUsd + l.serverUsd <= TOTAL_CAP_USD + 1e-9, { message: 'the model cap plus the server price must stay within $23', path: ['capUsd'] })
export type BudgetLedger = z.infer<typeof BudgetLedger>

/** `brain/skills.json`: practice per verb group. Level only rises with use, and sets how good the things it makes are. */
export const Skills = z.partialRecord(VerbGroup, z.object({ xp: z.number().nonnegative(), level: z.number().int().min(0).max(10) }))
export type Skills = z.infer<typeof Skills>

/**
 * `mind/builds/<id>.result.json`: what the builder reports back. The builder writes only this (and the object or project
 * itself, by pull request); the mind reads it and does its own bookkeeping, so the two never write the same files.
 */
export const BuildResult = z.object({
  id: z.string().min(1),
  kind: BuildKind,
  /**
   * `designed`: an object was drawn up and its pull request is on its way. `pr-open`: a project passed its checks and its
   * pull request waits for a person. `failed`: nothing could be built. `closed`: the pull request was closed without
   * merging. `merged`: it was merged.
   */
  status: z.enum(['designed', 'pr-open', 'failed', 'closed', 'merged']),
  /** Why it failed or was closed. */
  reason: z.string().max(300).optional(),
  /** What the builder spent, for the mind to book once. */
  calls: z.array(BudgetCall).default([]),
  at: Timestamp,
})
export type BuildResult = z.infer<typeof BuildResult>
