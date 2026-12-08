import { z } from 'zod'
import { Timestamp } from './intention.ts'
import { Material } from './properties.ts'

/**
 * One step of a plan. `verb` is one of the nine mind verbs (a pet-era file may hold a pack verb, which runs as rest). The target is an object id, a spot kind
 * (`sunbeam`), `visitor`, or a position, never several. A step that makes something names it and the materials.
 */
export const PlanStep = z
  .object({
    verb: z.string().min(1),
    targetId: z.string().min(1).optional(),
    /** `[x, z]` in meters, for wandering to a place that has no object. */
    position: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    /** Materials a making or cooking step uses. Untrusted choice: code checks the forkling has them. */
    materials: z.array(Material).max(4).optional(),
    /** What is being made, in the forkling's words. Untrusted text. */
    makes: z.string().min(1).max(40).optional(),
    /** One sentence in the forkling's voice. */
    reason: z.string().min(1).max(200),
    /** What a read, study or creative step is about, in the forkling's words. Untrusted text. */
    topic: z.string().min(1).max(80).optional(),
    /** The want (`mind/wants.json` id) this step serves. Care steps serve their place instead, and the first days need none. */
    wantId: z.string().min(1).max(40).optional(),
    /** Marks a tend, write, sketch or found request as one to think harder about: a Sonnet call, 30 points. */
    deep: z.boolean().optional(),
    /** A tinker makes a whole work or a sketch. */
    size: z.enum(['full', 'sketch']).optional(),
    /** Beliefs (`memory/beliefs.json` ids) this step follows from, so a change of mind can be traced to a changed choice. */
    because: z.array(z.string().regex(/^b\d+$/)).max(3).optional(),
    minutes: z.number().int().min(1).max(240),
    /** Spec v5 6.2, decided 8.2: what the step is, in up to 60 characters, for the front page ("drawing the title screen"). */
    plain: z.string().min(1).max(60).optional(),
    /** Decided 8.2: the proposal (a running trial, or the one a propose step works on) this step serves. */
    proposal: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
    /** Decided 4.2: a write step that is a field note (Sonnet, 150 words). Its target is the quest event it starts from. */
    kind: z.enum(['fieldnote']).optional(),
    /** Decided 7.10: a wander's search string. Its target stays the question in Merge's plain words. */
    query: z.string().min(1).max(200).optional(),
  })
  .refine((s) => !(s.targetId !== undefined && s.position !== undefined), { message: 'a step has a targetId or a position, not both' })
export type PlanStep = z.infer<typeof PlanStep>

/** `mind/goals.json`: a long goal, today's plan and the step being played. Written by the mind, never chosen by code. */
export const Goals = z.object({
  long: z
    .object({
      text: z.string().min(1).max(300),
      reason: z.string().min(1).max(200),
      setAt: Timestamp,
      reviewedAt: Timestamp,
      /** Decided 8.4: the big work, a project id. */
      project: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).optional(),
    })
    .optional(),
  today: z
    .object({
      /** Local date the plan was made for, `YYYY-MM-DD`. */
      date: z.iso.date(),
      steps: z.array(PlanStep).min(1).max(12),
      reason: z.string().min(1).max(200),
    })
    .optional(),
  now: z
    .object({
      /** Index into `today.steps`. */
      index: z.number().int().nonnegative(),
      startedAt: Timestamp,
      until: Timestamp,
      /** Seconds the body has really spent on the step's verb so far, from the replayed body. Its effect lands only once this is enough. */
      workedSec: z.number().nonnegative().optional(),
      /** The step was given its time again once because the body had not done enough of it. */
      extended: z.boolean().optional(),
    })
    .optional(),
})
export type Goals = z.infer<typeof Goals>
