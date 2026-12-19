import { z } from 'zod'

/**
 * `mind/config.json` (spec 12.3): the switches that turn a variety nudge from measured into enforced. Only Roman changes it, and a
 * file that is missing or says nothing leaves every switch off. A switch the engine does not know, or a limit that makes no sense,
 * is an error, so that a typo is never read as "off" without anyone noticing.
 */
export const MindConfig = z
  .strictObject({
    variety: z
      .strictObject({
        /** No more than `limit` write steps on one subject in `days` days; a refused step is told why. Subjects are clusters of pages, not names. */
        sameTopicWrites: z
          .strictObject({ on: z.boolean().default(false), limit: z.number().int().min(1).max(10).default(3), days: z.number().int().min(1).max(30).default(7) })
          .prefault({}),
        /** No tinker on the same work more than `limit` times in a row. */
        sameWorkTinker: z.strictObject({ on: z.boolean().default(false), limit: z.number().int().min(1).max(10).default(2) }).prefault({}),
      })
      .prefault({}),
    /** Spec v5: every new behaviour reads this switch. Off, Merge behaves exactly as v0.19.4 (decided 1.1). */
    v5: z.strictObject({ on: z.boolean().default(false) }).prefault({}),
    /** Hosts Roman adds to the code's base blocklist, matched on the host and every parent domain (decided 7.3). */
    blocklist: z.array(z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/, 'a host name in lowercase')).max(200).default([]),
    /** Adapters whose acts no longer wait for Roman's yes (decided 5.7). Code counts the approvals; Roman flips the switch. */
    actsWithoutAsking: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'an adapter id')).max(20).default([]),
    /** The model of build sessions (spec v5 6.5): Sonnet by default (Roman, 19 December 2026: an Opus plan and review, Sonnet turns), Haiku by this switch. */
    builderModel: z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5']).default('claude-sonnet-5-5'),
    /**
     * The model of the morning plan under v5: Sonnet by default (Roman, 14 December 2026, after the test of that day), Haiku by this
     * switch. Read only while `v5.on`. Only the `morning` call; a `decide` call stays on Haiku. Within $1.50 of the effective cap it
     * is Haiku again (`modelFor`).
     */
    plannerModel: z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5']).default('claude-sonnet-5-5'),
  })
  .prefault({})
export type MindConfig = z.infer<typeof MindConfig>
