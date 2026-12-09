import { z } from 'zod'
import { Timestamp } from './intention.ts'

/** Where the forkling's own words about its life are capped, so a file in the repo never grows without bound. */
export const MAX_ACTIVE_BELIEFS = 30
export const MEMORY_SLOTS = 12

export const StreamKind = z.enum(['step', 'made', 'event', 'thought', 'trigger', 'rejected', 'sleep', 'wake', 'reading', 'reflection', 'note'])
export type StreamKind = z.infer<typeof StreamKind>

/** `YYYY-MM-DD#n`: the local day and the entry's place in it. Reflection cites entries by this id. */
export const StreamId = z.string().regex(/^\d{4}-\d{2}-\d{2}#\d+$/, 'like 2026-11-03#12')

/** One line of `memory/stream/YYYY-MM-DD.jsonl`: something that happened, written by code from sim events. No LLM. */
export const StreamEntry = z.object({
  id: StreamId,
  at: Timestamp,
  kind: StreamKind,
  text: z.string().min(1).max(300),
  verb: z.string().optional(),
  objectId: z.string().optional(),
  goalRef: z.string().optional(),
  /** Beliefs the mind said it was acting on. */
  beliefRefs: z.array(z.string()).optional(),
  /** On a thought entry: the importance (1 to 10) it gave to earlier entries (spec 9.3). Append-only, so earlier lines are never rewritten. */
  scored: z.array(z.object({ id: StreamId, importance: z.number().int().min(1).max(10) })).max(20).optional(),
  /** Set by code at the moment of writing for the events whose importance is fixed (spec 9.3: a build failed 6, landed 5, a note found 4, a souvenir kept 3). The thought tick scores the rest. */
  importance: z.number().int().min(1).max(10).optional(),
  /** On a reflection entry: the stream ids an insight rests on (spec 9.3). */
  cites: z.array(StreamId).max(6).optional(),
  /** An engine line: the code reporting that it could not do what a step asked (a check turned a tend down, a call gave nothing, there was no web). Kept for the log and the site, but left out of what the diary and the reflection are given. */
  engine: z.boolean().optional(),
  /** On a thought entry: how surprising the current step is, 0 to 10. */
  surprise: z.number().int().min(0).max(10).optional(),
  /** On a v5 step entry: the proposal the step serves, so a trial's steps are counted from this field and never from text (lane B). */
  proposal: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
})
export type StreamEntry = z.infer<typeof StreamEntry>

/** One line of `memory/timeline/YYYY-MM-DD.jsonl`, kept for good: a step it started and why. Feeds the "why?" timeline. */
export const TimelineEntry = z.object({
  at: Timestamp,
  verb: z.string(),
  targetId: z.string().optional(),
  reason: z.string().max(200),
  goalRef: z.string().optional(),
  beliefRefs: z.array(z.string()).optional(),
})
export type TimelineEntry = z.infer<typeof TimelineEntry>

export const BeliefStatus = z.enum(['active', 'revised', 'dropped'])

export const Belief = z.object({
  id: z.string().regex(/^b\d+$/, 'like b3'),
  statement: z.string().min(1).max(200),
  /** 0 to 1. Beliefs are allowed to be wrong, so this moves with evidence. */
  confidence: z.number().min(0).max(1),
  /** Stream entries that support it. */
  evidence: z.array(StreamId).max(12),
  formedAt: Timestamp,
  revisedAt: Timestamp.optional(),
  status: BeliefStatus.default('active'),
  history: z.array(z.object({ at: Timestamp, statement: z.string(), confidence: z.number().min(0).max(1), why: z.string().max(200) })).default([]),
})
export type Belief = z.infer<typeof Belief>

/** `memory/beliefs.json`. */
export const Beliefs = z.array(Belief)
export type Beliefs = z.infer<typeof Beliefs>

export const BeliefOp = z.object({
  op: z.enum(['new', 'strengthen', 'weaken', 'revise', 'drop']),
  /** Which belief, for everything but `new`. */
  beliefId: z.string().nullable(),
  /** The wording, for `new` and `revise`. */
  statement: z.string().nullable(),
  confidence: z.number().nullable(),
  evidence: z.array(z.string()),
  why: z.string(),
})
export type BeliefOp = z.infer<typeof BeliefOp>

/** What the bedtime call returns. Structured-output friendly: plain strings, numbers, nulls and arrays. */
export const Reflection = z.object({
  journal: z.object({
    title: z.string(),
    paragraphs: z.array(z.object({ text: z.string(), refs: z.array(z.string()) })),
  }),
  beliefOps: z.array(BeliefOp),
})
export type Reflection = z.infer<typeof Reflection>

/** What the nightly batch returns: long-term memory in a fixed number of slots, so memories compete for space. */
export const MemorySlots = z.object({
  slots: z.array(z.object({ title: z.string(), text: z.string() })),
})
export type MemorySlots = z.infer<typeof MemorySlots>

/** Where an interest came from: a feed item or a page it read. The first source of a topic is its origin. */
export const InterestSource = z.object({
  /** Like `hn:12345` or `wiki:Moon`. */
  id: z.string().min(1).max(80),
  title: z.string().max(200),
  url: z.string().max(300),
  at: Timestamp,
})
export type InterestSource = z.infer<typeof InterestSource>

/** What changed a topic's weight: a page that listed it, a souvenir kept, a visitor note, or a pet-era reading. */
export const INTEREST_EVENTS = ['page', 'souvenir', 'note', 'reading'] as const

/** One change to a topic, and the trail (trip) that caused it, so every change can be traced (spec 3.1, W2). */
export const InterestChange = z.object({
  at: Timestamp,
  change: z.number(),
  event: z.enum(INTEREST_EVENTS),
  /** The trail id, or null when nothing on a trail caused it. */
  trail: z.string().max(60).nullable(),
})
export type InterestChange = z.infer<typeof InterestChange>

export const MAX_INTEREST_HISTORY = 20

export const Topic = z.object({
  /** 0 to 100. Rises when fed, fades daily. */
  weight: z.number().min(0).max(100),
  firstSeen: Timestamp,
  lastFed: Timestamp,
  /** The first is the origin; later ones are the latest few. */
  sources: z.array(InterestSource).max(5).default([]),
  /** The latest changes, oldest first. */
  history: z.array(InterestChange).max(MAX_INTEREST_HISTORY).default([]),
})
export type Topic = z.infer<typeof Topic>

/** An interest that spiked: it biases goals and art until it burns out. */
export const Obsession = z.object({
  topic: z.string().min(1).max(60),
  startedAt: Timestamp,
  origin: InterestSource,
})
export type Obsession = z.infer<typeof Obsession>

const InterestsBase = z.object({
  /** 2 is the 0 to 100 scale. A file without it is pet-era (weights from 0 to 1) and is scaled when read. */
  version: z.literal(2).default(2),
  topics: z.record(z.string(), Topic).default({}),
  current: Obsession.nullable().default(null),
  past: z.array(Obsession.extend({ endedAt: Timestamp })).max(30).default([]),
})

/** `brain/interests.json`: topics with weights that rise when fed and fade daily, and the obsession phases they cause. */
export const Interests = z.preprocess((raw) => {
  if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version === 2) return raw
  const file = raw as { topics?: Record<string, { weight?: unknown }> }
  if (typeof file.topics !== 'object' || file.topics === null) return raw
  const topics = Object.fromEntries(
    Object.entries(file.topics).map(([key, t]) => [key, typeof t?.weight === 'number' ? { ...t, weight: Math.round(t.weight * 100 * 1000) / 1000 } : t]),
  )
  return { ...file, topics }
}, InterestsBase)
export type Interests = z.infer<typeof InterestsBase>

/** What a reading session returns: a note for its notebook and how it moved its interests. */
export const ReadingNote = z.object({
  note: z.object({ title: z.string(), text: z.string() }),
  interests: z.array(
    z.object({
      topic: z.string(),
      /** -1 to 1: how much this fed (or bored) it. */
      delta: z.number(),
      why: z.string(),
      /** The id of the item or page that caused it, as listed in the data. */
      sourceId: z.string().nullable(),
    }),
  ),
})
export type ReadingNote = z.infer<typeof ReadingNote>
