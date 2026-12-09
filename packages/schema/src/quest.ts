import { z } from 'zod'
import { HttpsUrl } from './acts.ts'
import { Timestamp } from './intention.ts'
import { bodyOf, frontMatter, ProposalId } from './proposal.ts'

/**
 * The quest's own files (spec v5 3.6, 3.7, 6.6, decided 4, 7.11, 13.5): the map of ways, field notes, Roman's hints, the day's
 * searches and the weekly audience numbers. The server writes them all.
 */

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

/** One row of the map of ways (decided 4.1). The "allows AI" quote is checked word for word; `found` is null when the page could not be read. */
export const Way = z
  .object({
    kind: z.string().min(1).max(60),
    /** The real place it read, by name. */
    place: z.string().min(1).max(120),
    url: HttpsUrl,
    allowsAi: z.object({ quote: z.string().max(300), found: z.boolean().nullable() }).strict(),
    pay: z.string().min(1).max(100),
    evidenceUrl: HttpsUrl.nullable(),
    romanPart: z.string().min(1).max(140),
    needs: z.string().min(1).max(40),
    verdict: z.enum(['propose', 'not-now', 'no']),
    reason: z.string().min(1).max(140),
  })
  .strict()
export type Way = z.infer<typeof Way>

export const MAX_WAYS = 25

/** `quest/ways.json`: the map, Merge's own, and when it was last written (the map is due when it is older than the latest trial end). */
export const WaysMap = z.object({ writtenAt: Timestamp, ways: z.array(Way).max(MAX_WAYS) }).strict()
export type WaysMap = z.infer<typeof WaysMap>

/** The target of a propose step that revises the map. */
export const PROPOSE_WAYS = 'ways'

export const FIELD_NOTE_WORDS = 150
/** At most this many field notes are published in any 7 days (decided 4.2.5). */
export const MAX_FIELD_NOTES_PER_WEEK = 2

export const FieldNoteState = z.enum(['checking', 'published', 'dropped'])
export type FieldNoteState = z.infer<typeof FieldNoteState>

/**
 * `fieldnotes/<id>.md` (decided 4.2): front matter of one JSON value per line, then the note (at most 150 words). `from` is the
 * quest event it starts from: a proposal id (a trial is one too) or `ways`.
 */
export const FieldNote = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'lowercase words with dashes'),
    title: z.string().min(1).max(60),
    from: ProposalId,
    finding: z.string().min(1).max(200),
    sources: z.array(z.object({ url: HttpsUrl, quote: z.string().min(12).max(300) }).strict()).min(1).max(8),
    state: FieldNoteState,
    writtenAt: Timestamp,
    checkedAt: Timestamp.nullable().default(null),
    body: z.string().min(1).max(1500),
  })
  .strict()
  .superRefine((n, ctx) => {
    if (words(n.body) > FIELD_NOTE_WORDS) ctx.addIssue({ code: 'custom', path: ['body'], message: `a field note is up to ${FIELD_NOTE_WORDS} words` })
  })
export type FieldNote = z.infer<typeof FieldNote>

const NOTE_KEYS = ['id', 'title', 'from', 'finding', 'sources', 'state', 'writtenAt', 'checkedAt'] as const

export function formatFieldNote(n: FieldNote): string {
  return `---\n${NOTE_KEYS.map((k) => `${k}: ${JSON.stringify(n[k])}`).join('\n')}\n---\n${n.body}\n`
}

/** Reads a field note file, or null when it does not fit. */
export function parseFieldNote(text: string): FieldNote | null {
  const header = frontMatter(text)
  if (!header) return null
  const parsed = FieldNote.safeParse({ ...header, body: bodyOf(text).replace(/\n$/, '') })
  return parsed.success ? parsed.data : null
}

/** Decided 4.3: at most 3 hints passed on in any 7 days; an answer is at most 60 words (600 characters) and is due within 72 hours in the plan (decided 15.11). */
export const HINT_LIMITS = { perWeek: 3, answerWords: 60, dueHours: 72, answerChars: 600 } as const

/** One of Roman's hints (decided 4.3). `id` is the GitHub comment id. */
export const Hint = z
  .object({
    id: z.number().int().positive(),
    at: Timestamp,
    text: z.string().min(1).max(500),
    passedAt: Timestamp.nullable().default(null),
    answer: z.string().min(1).max(600).nullable().default(null),
    answeredAt: Timestamp.nullable().default(null),
  })
  .strict()
  .superRefine((h, ctx) => {
    if (h.answer !== null && words(h.answer) > HINT_LIMITS.answerWords) ctx.addIssue({ code: 'custom', path: ['answer'], message: `an answer is up to ${HINT_LIMITS.answerWords} words` })
  })
export type Hint = z.infer<typeof Hint>

/** `mind/hints.json`, written by the server: a list. */
export const Hints = z.array(Hint).max(1000)
export type Hints = z.infer<typeof Hints>

/** The reply target that answers a hint. */
export const hintTarget = (id: number): string => `hint:${id}`
/** The hint id of a reply target, or null when it is not one. */
export function parseHintTarget(target: string): number | null {
  const m = /^hint:(\d{1,18})$/.exec(target.trim())
  return m ? Number(m[1]) : null
}

/** `mind/searches/<date>.json` (decided 7.11): the day's searches and their results, built by code from the tool's result blocks and citations. */
export const SearchResult = z.object({ title: z.string().max(200), url: HttpsUrl, cited: z.string().max(300).nullable() }).strict()
export type SearchResult = z.infer<typeof SearchResult>
export const SearchDay = z
  .object({
    date: z.iso.date(),
    searches: z.array(z.object({ at: Timestamp, query: z.string().min(1).max(200), results: z.array(SearchResult).max(20) }).strict()).max(40),
  })
  .strict()
export type SearchDay = z.infer<typeof SearchDay>

/** `mind/audience.json` (decided 13.5): the weekly numbers, kept ready for the opening. `byMark` counts visitors by link mark. */
export const Audience = z
  .object({
    weeks: z
      .array(
        z
          .object({
            week: z.string().regex(/^\d{4}-W\d{2}$/, 'like 2026-W50'),
            visitors: z.number().int().nonnegative(),
            returning: z.number().int().nonnegative(),
            notes: z.number().int().nonnegative(),
            byMark: z.record(z.string().max(120), z.number().int().nonnegative()).default({}),
          })
          .strict(),
      )
      .max(104)
      .default([]),
  })
  .strict()
export type Audience = z.infer<typeof Audience>
