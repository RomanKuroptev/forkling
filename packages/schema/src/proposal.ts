import { z } from 'zod'
import { AdapterId, HttpsUrl } from './acts.ts'
import { Timestamp } from './intention.ts'

/**
 * Proposals (spec v5 3, decided 3). `proposals/<id>.md`: Merge's own words, a list of facts each with the page it comes from and
 * the exact words on that page, and the state code keeps. The server writes it; a pull request may never touch it.
 */

/** Spec v5 3 and decided 3.2: the numbers of the proposal rules. */
export const PROPOSAL_LIMITS = {
  /** A proposal is checked at most this many times (the first and two revisions). */
  checks: 3,
  /** At most this many trials run at once. */
  trials: 2,
  /** A trial lasts this many days, then it is reviewed. */
  trialDays: 30,
  /** A proposal with no label after this many days is treated as `later`; a trial in review with no label then ends. */
  noAnswerDays: 7,
  /** A proposal that became `later` may be sent again, as a revision, after this many days. */
  resendDays: 14,
  /** The four parts together. */
  words: 250,
  facts: 8,
  /** What the second reader may list as left out: at most this many things, each at most this many words and characters. */
  omissions: 6,
  omissionWords: 25,
  omissionChars: 200,
} as const

export const ProposalId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'lowercase words with dashes')
export type ProposalId = z.infer<typeof ProposalId>

/**
 * `draft → checking → returned | checked → waiting → trial → review → kept | dropped | ended`, with the side states `no`, `later` and
 * `failed` (decided 3.2). `checked` is checked and not yet sent (two trials run, decided 3.2.5).
 */
export const ProposalState = z.enum(['draft', 'checking', 'returned', 'checked', 'waiting', 'trial', 'review', 'kept', 'dropped', 'ended', 'no', 'later', 'failed'])
export type ProposalState = z.infer<typeof ProposalState>

/** The states of a trial that is running: it holds one of the two trial slots and its powers. */
export const RUNNING_TRIAL_STATES: readonly ProposalState[] = ['trial', 'review', 'kept']
export const isRunningTrial = (state: ProposalState): boolean => RUNNING_TRIAL_STATES.includes(state)

/** One fact: a claim in Merge's words, the page, the exact words on it (12 to 300 characters), and whether it is the main claim. */
export const Fact = z
  .object({
    claim: z.string().min(1).max(200),
    url: HttpsUrl,
    quote: z.string().min(12).max(300),
    main: z.boolean(),
  })
  .strict()
export type Fact = z.infer<typeof Fact>

/** One line of a proposal's history: a state it reached and why, short. The site shows an earlier version as "sent back: reason". */
export const ProposalHistory = z.object({ at: Timestamp, state: ProposalState, reason: z.string().min(1).max(140) }).strict()
export type ProposalHistory = z.infer<typeof ProposalHistory>

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const Part = z.string().min(1).max(2000)

/** One of Roman's comments, kept on the proposal: the comment id, when it was made, and his words with quoted lines taken out. */
export const ProposalComment = z.object({ id: z.number().int().positive(), at: Timestamp, text: z.string().min(1).max(1000) }).strict()
export type ProposalComment = z.infer<typeof ProposalComment>
/** A SHA-256 in hex. */
export const Sha256 = z.string().regex(/^[a-f0-9]{64}$/)

export const Proposal = z
  .object({
    id: ProposalId,
    title: z.string().min(1).max(60),
    /** What I want to try and why. */
    want: Part,
    /** What I need. */
    need: Part,
    /** What could go wrong and for whom. */
    risk: Part,
    /** How we will know after 30 days: countable by the engine or by a number Roman reports (decided 3.2.11). */
    measure: Part,
    facts: z.array(Fact).min(1).max(PROPOSAL_LIMITS.facts),
    /** Adapter ids it asks for. */
    needs: z.array(AdapterId).max(2).default([]),
    /**
     * The adapters Roman's yes granted (lane C, safety review of #527): the `needs` exactly as they stood when the yes was read. Written once,
     * by the code that reads the yes, and never changed after; powers are granted from this, never from `needs`. Absent before a yes.
     */
    granted: z.array(AdapterId).max(2).optional(),
    /** The for-now rule it asks Roman to open, or null. */
    opens: z.string().min(1).max(140).nullable().default(null),
    state: ProposalState,
    checks: z.number().int().min(0).max(PROPOSAL_LIMITS.checks).default(0),
    issue: z.number().int().positive().nullable().default(null),
    createdAt: Timestamp,
    sentAt: Timestamp.nullable().default(null),
    answeredAt: Timestamp.nullable().default(null),
    trial: z.object({ startedOn: z.iso.date(), endsOn: z.iso.date() }).strict().nullable().default(null),
    /** The day-30 review, in Merge's words. */
    review: z.string().min(1).max(2000).nullable().default(null),
    /** Why the trial ended (Merge's own end, or no label after the review). */
    endReason: z.string().min(1).max(200).nullable().default(null),
    history: z.array(ProposalHistory).max(30).default([]),
    /** Roman's own comments on its issue, newest 20, kept as information (decided 3.2.11). Never shown on the site. */
    comments: z.array(ProposalComment).max(20).optional(),
    /** The hash of the text sent to Roman (`proposalHash`); his answer counts only while the proposal still has it. */
    sentHash: Sha256.optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const n = words([p.want, p.need, p.risk, p.measure].join(' '))
    if (n > PROPOSAL_LIMITS.words) ctx.addIssue({ code: 'custom', path: ['want'], message: `the four parts are up to ${PROPOSAL_LIMITS.words} words together, and these are ${n}` })
    const mains = p.facts.filter((f) => f.main).length
    if (mains !== 1) ctx.addIssue({ code: 'custom', path: ['facts'], message: `exactly one fact is the main claim, and ${mains} are` })
    if (isRunningTrial(p.state) && p.trial === null) ctx.addIssue({ code: 'custom', path: ['trial'], message: `a proposal in ${p.state} has its trial's dates` })
    // A trial is 30 days from its start, and a kept trial starts again on the day it was kept: no file grants a longer one.
    if (p.trial) {
      const days = (Date.parse(`${p.trial.endsOn}T00:00:00Z`) - Date.parse(`${p.trial.startedOn}T00:00:00Z`)) / 86_400_000
      if (!(days >= 0 && days <= PROPOSAL_LIMITS.trialDays)) ctx.addIssue({ code: 'custom', path: ['trial', 'endsOn'], message: `a trial ends 0 to ${PROPOSAL_LIMITS.trialDays} days after it starts` })
    }
  })
export type Proposal = z.infer<typeof Proposal>
export type ProposalInput = z.input<typeof Proposal>

/** What code found for one fact: the page, whether the quote is on it, and why it could not be read (or null). */
export const FactCheck = z.object({ url: HttpsUrl, found: z.boolean(), readError: z.string().min(1).max(200).nullable() }).strict()
export type FactCheck = z.infer<typeof FactCheck>

/** The second reader's answer (decided 3.1). Also the shape of its structured output. */
export const ProposalReview = z
  .object({
    /** One per fact, in the order of the facts. */
    facts: z.array(z.object({ supports: z.enum(['yes', 'partly', 'no']), why: z.string().max(140) }).strict()).max(PROPOSAL_LIMITS.facts),
    /** Statements outside the facts that no page supports and that are not marked "(my guess)". */
    unsupported: z.array(z.string().min(1).max(200)).max(10),
    ruleBroken: z.object({ rule: z.string().min(1).max(140).nullable(), forGood: z.boolean() }).strict(),
    moreThanOneSetup: z.boolean(),
    mainClaimChecked: z.boolean(),
    /** What the proposal leaves out about Roman's part, or empty. */
    romanPartMissing: z.string().max(300),
    /**
     * What the pages say that matters to Roman and the proposal leaves out (a cost, a check of who he is, a limit, a condition), in
     * the second reader's words. Listed for Roman at the top of the issue; never a reason to send a proposal back (Roman, 14 December
     * 2026). Missing in a check written before that day: none.
     */
    omissions: z.array(z.string().min(1).max(PROPOSAL_LIMITS.omissionChars)).max(PROPOSAL_LIMITS.omissions).default([]),
    /** Statements of the proposal that a page contradicts, as the second reader quoted them. One sends the proposal back. */
    contradicted: z.array(z.string().min(1).max(200)).max(6).default([]),
    measurable: z.boolean(),
    verdict: z.enum(['send', 'return']),
  })
  .strict()
export type ProposalReview = z.infer<typeof ProposalReview>

/** `proposals/<id>.check.json`: the latest check of a proposal, its fact checks in the order of the facts and the second reader's answer (null when the check stopped before it). */
export const ProposalCheck = z
  .object({
    proposal: ProposalId,
    checkedAt: Timestamp,
    facts: z.array(FactCheck).max(PROPOSAL_LIMITS.facts),
    review: ProposalReview.nullable(),
    /** The hash of the proposal text that was checked (`proposalHash`): the queue sends only a proposal whose text still has it. */
    hash: Sha256.optional(),
  })
  .strict()
export type ProposalCheck = z.infer<typeof ProposalCheck>

const KEYS = ['id', 'title', 'want', 'need', 'risk', 'measure', 'facts', 'needs', 'granted', 'opens', 'state', 'checks', 'issue', 'createdAt', 'sentAt', 'answeredAt', 'trial', 'review', 'endReason', 'history', 'comments', 'sentHash'] as const

/**
 * The file: front matter of one JSON value per line, then the proposal in words for a person reading the repo. The body is made
 * from the front matter and is not read back.
 */
export function formatProposal(p: Proposal): string {
  const lines = KEYS.filter((k) => p[k] !== undefined).map((k) => `${k}: ${JSON.stringify(p[k])}`)
  const facts = p.facts.map((f) => `- ${f.main ? '**Main claim:** ' : ''}${f.claim} ([source](${f.url}): "${f.quote}")`).join('\n')
  const body = `# ${p.title}\n\n**What I want to try and why.** ${p.want}\n\n**What I need.** ${p.need}\n\n**What could go wrong.** ${p.risk}\n\n**How we will know.** ${p.measure}\n\n## Facts\n\n${facts}\n`
  return `---\n${lines.join('\n')}\n---\n${body}`
}

/** The front matter of a `---` file as an object of JSON values (a bare word stays a string), or null when it is not one. */
export function frontMatter(text: string): Record<string, unknown> | null {
  const t = text.replace(/\r\n/g, '\n')
  if (!t.startsWith('---\n')) return null
  const end = t.indexOf('\n---\n', 3)
  if (end < 0) return null
  const header: Record<string, unknown> = {}
  for (const line of t.slice(4, end).split('\n')) {
    const m = /^([A-Za-z]+):\s*(.*)$/.exec(line)
    if (!m) return null
    try {
      header[m[1]!] = JSON.parse(m[2]!.trim())
    } catch {
      header[m[1]!] = m[2]!.trim()
    }
  }
  return header
}

/** The body of a `---` file (after the front matter), or the whole text when it has none. */
export function bodyOf(text: string): string {
  const t = text.replace(/\r\n/g, '\n')
  if (!t.startsWith('---\n')) return t
  const end = t.indexOf('\n---\n', 3)
  return end < 0 ? t : t.slice(end + 5)
}

/** Reads a proposal file, or null when it does not fit. */
export function parseProposal(text: string): Proposal | null {
  const header = frontMatter(text)
  if (!header) return null
  const parsed = Proposal.safeParse(header)
  return parsed.success ? parsed.data : null
}
