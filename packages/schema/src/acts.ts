import { z } from 'zod'
import { Timestamp } from './intention.ts'

/**
 * Acts and powers (spec v5 4, decided 5). An act is one outbound action through one adapter: engine code for one kind of action on
 * one service. Merge drafts an act as files (`acts/<id>.json` and `outbox/<id>/`); only code sends it, and only after Roman's yes on
 * its issue, for exactly the outbox that was shown (its sha256). The server writes these files; a pull request may never touch them.
 */

/** The WHATWG URL class, which every runtime here has (the package's lib has no DOM types). */
interface UrlLike {
  protocol: string
  searchParams: { set(name: string, value: string): void }
  toString(): string
}
const Url = (globalThis as unknown as { URL: new (url: string) => UrlLike }).URL

const slug = (max: number) => z.string().regex(new RegExp(`^[a-z0-9][a-z0-9-]{0,${max - 1}}$`), 'lowercase words with dashes')

/** An adapter's id, as the engine names it (`fake` in tests). */
export const AdapterId = slug(40)
export type AdapterId = z.infer<typeof AdapterId>

/** An https address, at most 500 characters. */
export const HttpsUrl = z
  .string()
  .max(500)
  .refine((u) => {
    try {
      return new Url(u).protocol === 'https:'
    } catch {
      return false
    }
  }, 'an https address')
export type HttpsUrl = z.infer<typeof HttpsUrl>

/**
 * `drafted → waiting → approved → sending → sent | failed`. `sending` is committed before the network call; a `sending` found at a
 * restart becomes `unknown` and is never sent again (decided 5.4).
 */
export const ActState = z.enum(['drafted', 'waiting', 'approved', 'sending', 'sent', 'failed', 'unknown'])
export type ActState = z.infer<typeof ActState>

/** One place an act goes to, with the text for that place (null when the act carries no text there). */
export const ActTarget = z.object({ place: z.string().min(1).max(60), text: z.string().max(2000).nullable() }).strict()
export type ActTarget = z.infer<typeof ActTarget>

/** What one send left behind: the place, the address of what was made there, and when. */
export const ActResult = z.object({ place: z.string().min(1).max(60), address: z.string().min(1).max(500), at: Timestamp }).strict()
export type ActResult = z.infer<typeof ActResult>

/** A file of the outbox, relative to `outbox/<id>/`. */
const OutboxFile = z
  .string()
  .min(1)
  .max(200)
  .refine((p) => !p.includes('..') && !p.includes('\\') && !p.startsWith('/'), 'a path inside the outbox')

/** `acts/<id>.json` (decided 5.2). One act may have several targets, so one post can later go to several places. */
export const Act = z
  .object({
    id: slug(60),
    /** The running trial this act belongs to. */
    proposal: slug(48),
    adapter: AdapterId,
    targets: z.array(ActTarget).min(1).max(10),
    /** The files in `outbox/<id>/`. */
    files: z.array(OutboxFile).max(20).default([]),
    link: HttpsUrl.nullable().default(null),
    /** The hash of the outbox as shown on the issue. Code sends only when the outbox still has this hash (decided 5.3). */
    sha256: z.string().regex(/^[a-f0-9]{64}$/, '64 hex characters'),
    state: ActState,
    issue: z.number().int().positive().nullable().default(null),
    results: z.array(ActResult).max(10).default([]),
    /** Why the act was returned or failed, in plain words (lane C): the second reader's reason, a changed outbox, a send error. */
    reason: z.string().max(140).optional(),
    /** When it was set to `sending` (lane C): the adapter's daily limit counts sends by this, whatever became of them. */
    sendingAt: Timestamp.optional(),
    /**
     * The hash the second reader passed (lane C): set before the act issue is opened, so a paid verdict is not thrown away when opening
     * fails, and so an act with an issue but no passed check is known and never sent.
     */
    checkedSha: z.string().regex(/^[a-f0-9]{64}$/, '64 hex characters').optional(),
    /** The second reader's tries (lane C, decided 16.6): written before each paid call, so a call that dies is not retried the same day. */
    checkTries: z.array(Timestamp).max(3).optional(),
    /** Tries to open the act's issue (lane C): written before each, so a lost reply does not open an issue every day for ever. */
    openTries: z.array(Timestamp).max(3).optional(),
  })
  .strict()
export type Act = z.infer<typeof Act>

/** What an adapter is given and what the outbox hash covers: every field of an act except its state and bookkeeping. */
export const SENDABLE_KEYS = ['id', 'proposal', 'adapter', 'targets', 'files', 'link'] as const
export type SendableAct = Pick<Act, (typeof SENDABLE_KEYS)[number]>
export const sendableOf = (a: SendableAct): SendableAct => ({ id: a.id, proposal: a.proposal, adapter: a.adapter, targets: a.targets.map((t) => ({ place: t.place, text: t.text })), files: [...a.files], link: a.link })

export const PowerState = z.enum(['trial', 'kept', 'revoked'])
export type PowerState = z.infer<typeof PowerState>

/** One granted adapter (decided 5.5). `approvalsInARow` is counted by code; Roman flips `actsWithoutAsking` himself. */
export const Power = z
  .object({
    adapter: AdapterId,
    proposal: slug(48),
    grantedAt: Timestamp,
    state: PowerState,
    approvalsInARow: z.number().int().nonnegative().default(0),
    /** When its trial's file was first found unreadable, in a run of unreadable reads; gone once the file reads again. */
    unreadableSince: Timestamp.optional(),
    /**
     * Set when the adapter is one of the engine's test adapters (it proves the frame and sends nothing anywhere): written at the grant,
     * from the adapter's own mark. Absent on every other power, and in a file written before the mark existed.
     */
    test: z.literal(true).optional(),
  })
  .strict()
export type Power = z.infer<typeof Power>

/** `mind/powers.json`, written only by the server: a list. */
export const Powers = z.array(Power).max(100)
export type Powers = z.infer<typeof Powers>

/** The mark on a link an act carries (decided 13.5): `<place>-<act id>`, sent as `?from=`. */
export const linkMark = (place: string, actId: string): string => `${place}-${actId}`

/** `url` with `?from=<place>-<act id>` set, so the visitor counter can count by mark. */
export function withLinkMark(url: string, place: string, actId: string): string {
  const u = new Url(url)
  u.searchParams.set('from', linkMark(place, actId))
  return u.toString()
}
