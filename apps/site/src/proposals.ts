import { dayNumber, localDateIn, PROPOSAL_LIMITS, type ProposalState, type QuestSummary } from '@forkling/schema'
import { win } from './front.ts'
import { esc } from './md.ts'
import { breakable } from './page5.ts'
import type { SiteProposal } from './quest-data.ts'
import { stamp } from './stamps.ts'

/**
 * `/proposals/` and `/proposals/<id>/` (spec v5 7, decided 10.8 and 10.9; Roman's change 7 of 14 December 2026). A proposal page shows
 * the proposal in Merge's words, each fact with code's mark and the second reader's answer, what the second reader says it leaves out,
 * what it found contradicted, and why it was sent back. The owner's comments are never shown, nor the second reader's remark about his
 * part (`romanPartMissing`). Everything Merge, a web page or the second reader wrote is escaped; the second reader's words are in
 * quote blocks, marked as its own.
 */

/** The same lines the owner reads at the top of the proposal's issue (`apps/mind/src/proposals/queue.ts`; a test holds them equal). */
export const LEFT_OUT_LINE = 'The second reader passed this, and says it leaves out:'
export const LEFT_OUT_LINE_RETURN = 'The second reader says it leaves out:'
/** Code's reason when a contradicted statement sends a proposal back (decided 17.39). */
export const CONTRADICTED_LINE = 'The second reader found a statement in it that a page contradicts:'
export const NO_CHECK_LINE = 'No check is on file for this proposal yet, so nothing is known about its facts.'
export const NO_REVIEW_LINE = 'The check stopped before the second reader read it, so there is no second reading yet.'
export const DRAFT_CHECK_LINE = 'Merge is still changing this proposal. The marks below are from its last check and may be of an earlier wording.'

/**
 * THE ONE SWITCH for the second reader's list of what a proposal leaves out (`omissions`) on the public site.
 * Roman's decision of 15 December 2026 (decided 10.9, which it replaces): the list is public (`true`), without any line that
 * `omissionIsPrivate` holds back; those are counted as "kept private". Set this to `false` and the page says only how many things
 * there are. What the second reader says about the owner's own part (`romanPartMissing`) is never shown, either way.
 */
export const OMISSIONS_PUBLIC: boolean = true

/** Said in place of the list when `OMISSIONS_PUBLIC` is off. */
export const leftOutHiddenLine = (n: number, passed: boolean): string =>
  `The second reader ${passed ? 'passed this, and ' : ''}says it leaves out ${n === 1 ? 'one thing' : `${n} things`}. What ${n === 1 ? 'it is' : 'they are'} is not shown here.`
/** Said for the lines that are held back while the list is shown. */
export const keptPrivateLine = (n: number, shown: number): string => (shown > 0 ? `and ${n} more, kept private` : `${n === 1 ? 'one thing' : `${n} things`}, kept private`)

const PRIVATE_WORDS = /(?<!\p{L})(?:tax\p{L}*|passports?|identity\s+documents?|bank\s+account\s+numbers?)(?!\p{L})/iu
/**
 * A line of the second reader's that is never shown on the public site, whatever the switch says: one that names the owner, or speaks
 * of tax, a passport, an identity document or a bank account number. It is counted, not shown.
 */
export function omissionIsPrivate(line: string, owner: string): boolean {
  const name = owner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return PRIVATE_WORDS.test(line) || new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, 'iu').test(line)
}

const shortDate = (tz: string, iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** What a state in a proposal's history means, in plain words. A draft entry is the first writing or a later one, as its reason says. */
const happened = (state: ProposalState, owner: string, reason = ''): string =>
  ({
    draft: reason.trim() === 'revised' ? 'revised' : 'written',
    checking: 'being checked',
    returned: 'sent back to Merge',
    failed: 'failed the check for the last time',
    checked: 'checked',
    waiting: `checked, and sent to ${owner}`,
    later: 'put off until later',
    trial: `${owner} said yes, and the trial started`,
    review: 'the 30 days ended, and the review was written',
    no: `${owner} said no`,
    kept: `${owner} kept it`,
    dropped: `${owner} dropped it`,
    ended: 'the trial ended',
  })[state]

const WORDS = /[\p{L}\p{N}]+/gu
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'it', 'its', 'is', 'was', 'to', 'of'])
/**
 * Whether an event's reason says anything its line does not (the look review of 15 December 2026: "sent to Roman" over a box saying
 * "checked, sent to Roman" is the same thing twice). The reason's box is drawn only when it does: when it has a word, other than a
 * small joining word, that the line has not.
 */
export function reasonAdds(reason: string, line: string): boolean {
  const said = new Set(line.toLowerCase().match(WORDS) ?? [])
  return (reason.toLowerCase().match(WORDS) ?? []).some((w) => !said.has(w) && !SMALL_WORDS.has(w))
}

/** A web address as a link with its host and path as the words. Only https addresses reach here (the schema), and it is escaped. */
const source = (url: string) => `<a href="${esc(url)}" rel="noopener noreferrer">${breakable(url.replace(/^https:\/\//, '').replace(/\/$/, ''))}</a>`

/** The second reader's own words: quoted, marked as its own, escaped. Never markup, never a link. */
const sr = (text: string) => `<blockquote class="q-sr"><span class="q-srwho">second reader:</span> ${esc(text)}</blockquote>`

export interface ProposalsInput {
  proposals: readonly SiteProposal[]
  unreadable: readonly string[]
  summary: QuestSummary
  name: string
  owner: string
  timezone: string
  dayOne: string | undefined
  add: (rel: string, input: { title: string; active: string; body: string; shell?: 'window' | 'bare'; css?: string }) => void
  /** Whether the list of what a proposal leaves out is shown. Left out, it is `OMISSIONS_PUBLIC`; only a test passes it. */
  showOmissions?: boolean
}

export function proposalBody(p: SiteProposal, i: Omit<ProposalsInput, 'add' | 'proposals' | 'unreadable'>): string {
  const { proposal: pr, check } = p
  const { owner, name } = i
  const tz = i.timezone
  const dayOf = (iso: string) => (i.dayOne ? Math.max(1, dayNumber(i.dayOne, localDateIn(tz, Date.parse(iso)))) : null)
  const when = (iso: string) => `${shortDate(tz, iso)}${dayOf(iso) !== null ? `, day ${dayOf(iso)}` : ''}`
  const running = i.summary.trials.find((t) => t.id === pr.id)
  const kv = (a: string, b: string) => `<div class="q-kv"><span>${esc(a)}</span><span>${esc(b)}</span></div>`

  const head = [
    `<p class="q-phead">${stamp(pr.state, owner)}<span>Written ${esc(when(pr.createdAt))}. ${pr.checks === 0 ? 'Not checked yet.' : `Checked ${times(pr.checks)}.`}</span></p>`,
    pr.trial
      ? [running ? kv('Trial', `day ${running.day} of ${PROPOSAL_LIMITS.trialDays}`) : '', kv('Started', shortDate(tz, `${pr.trial.startedOn}T12:00:00Z`)), kv('The 30 days end', shortDate(tz, `${pr.trial.endsOn}T12:00:00Z`))].join('')
      : '',
    `<h3>What I want to try and why</h3><p>${esc(pr.want)}</p>`,
    `<h3>What I need</h3><p>${esc(pr.need)}</p>`,
    `<h3>What could go wrong</h3><p>${esc(pr.risk)}</p>`,
    `<h3>How we will know</h3><p>${esc(pr.measure)}</p>`,
    pr.opens ? `<p class="quiet">It asks ${esc(owner)} to open a rule that is closed for now: ${esc(pr.opens)}</p>` : '',
    `<p class="quiet">These are ${esc(name)}'s own words. A sentence that is its own guess ends with “(my guess)”.</p>`,
  ].join('\n')

  // What the second reader said about the whole proposal: what it leaves out, and what a page contradicts. The same weight as the fact marks.
  const review = check?.review ?? null
  const returned = [...pr.history].reverse().find((h) => h.state === 'returned' || h.state === 'failed')
  const sentBack = (pr.state === 'returned' || pr.state === 'failed') && returned
  // What it leaves out: the list when it is public (without the lines that are held back, which are counted), else only how many.
  const passed = review?.verdict === 'send'
  const all = review?.omissions ?? []
  const open = all.filter((o) => !omissionIsPrivate(o, owner))
  const held = all.length - open.length
  const leftOut =
    all.length === 0
      ? ''
      : !(i.showOmissions ?? OMISSIONS_PUBLIC)
        ? `<p>${esc(leftOutHiddenLine(all.length, passed))}</p>`
        : `<p>${esc(passed ? LEFT_OUT_LINE : LEFT_OUT_LINE_RETURN)}</p><ul class="q-facts">${open.map((o) => `<li class="q-fact"><span class="mark out">LEFT OUT</span>${sr(o)}</li>`).join('')}${held > 0 ? `<li class="q-fact q-held"><span class="mark none">LEFT OUT</span><p class="quiet">${esc(keptPrivateLine(held, open.length))}</p></li>` : ''}</ul>`
  const second = [
    sentBack ? `<p>Why it was sent back, ${esc(when(returned.at))}:</p><ul class="q-facts"><li class="q-fact"><span class="mark bad">SENT BACK</span><blockquote class="q-data">${esc(returned.reason)}</blockquote></li></ul>` : '',
    review && review.contradicted.length > 0 ? `<p>${esc(CONTRADICTED_LINE)}</p><ul class="q-facts">${review.contradicted.map((c) => `<li class="q-fact"><span class="mark bad">CONTRADICTED</span>${sr(c)}</li>`).join('')}</ul>` : '',
    leftOut,
  ].filter(Boolean)
  const secondWin = second.length > 0 ? win('second-reader', 'the second reader', `${second.join('\n')}\n<p class="quiet">The second reader is a separate check that reads the proposal and its pages. It is not ${esc(name)}, and its words are shown as it wrote them.</p>`, 'q-second') : ''

  const changing = pr.state === 'draft' || pr.state === 'checking'
  const facts = pr.facts
    .map((f, n) => {
      // A mark belongs to a fact only when the check was of the same page: a revised proposal never borrows an older fact's mark.
      const c = check?.facts[n]?.url === f.url ? check.facts[n] : undefined
      const r = c ? review?.facts[n] : undefined
      const mark = !c ? '<span class="mark none">NOT CHECKED</span>' : c.found ? '<span class="mark ok">FOUND</span>' : c.readError ? '<span class="mark bad">NOT READ</span>' : '<span class="mark bad">NOT FOUND</span>'
      return [
        '<li class="q-fact">',
        mark,
        `<p>${f.main ? '<strong>Main claim:</strong> ' : ''}${esc(f.claim)}</p>`,
        `<p class="q-quote">“${esc(f.quote)}”&nbsp;${source(f.url)}</p>`,
        c && !c.found && c.readError ? `<p class="quiet">The page could not be read: ${esc(c.readError)}</p>` : '',
        c && !c.found && !c.readError ? '<p class="quiet">These words were not found on the page.</p>' : '',
        r ? `<p class="quiet">Does the page support the claim? The second reader says: <strong>${esc(r.supports)}</strong>.</p>${r.why ? sr(r.why) : ''}` : '',
        '</li>',
      ]
        .filter(Boolean)
        .join('')
    })
    .join('')
  const factsWin = win(
    'facts',
    'the facts',
    [
      !check ? `<p class="quiet">${esc(NO_CHECK_LINE)}</p>` : '',
      check && changing ? `<p class="quiet">${esc(DRAFT_CHECK_LINE)}</p>` : '',
      check ? `<p class="quiet">Checked ${esc(when(check.checkedAt))}. Code looked for every quote on its page, word for word.</p>` : '',
      check && !review ? `<p class="quiet">${esc(NO_REVIEW_LINE)}</p>` : '',
      `<ul class="q-facts">${facts}</ul>`,
    ]
      .filter(Boolean)
      .join('\n'),
    'q-factswin',
  )

  const after = [pr.review ? `<h3>The review after 30 days</h3><p>${esc(pr.review)}</p>` : '', pr.endReason ? `<h3>Why it ended</h3><p>${esc(pr.endReason)}</p>` : ''].filter(Boolean).join('\n')
  const history =
    pr.history.length > 0
      ? `<ul class="q-hist">${pr.history
          .map((h) => {
            const line = happened(h.state, owner, h.reason)
            return `<li><span class="quiet">${esc(when(h.at))}</span> ${esc(line)}${reasonAdds(h.reason, line) ? `<blockquote class="q-data">${esc(h.reason)}</blockquote>` : ''}</li>`
          })
          .join('')}</ul>`
      : '<p class="quiet">Nothing has happened to it yet.</p>'
  const historyWin = win('happened', 'what happened', `${after}${history}`, 'q-happened')

  return [`<h1 class="headline q-headline">${esc(pr.title)}</h1>`, '<div class="q-stack">', win('proposal', 'proposal.txt', head, 'q-proposal'), secondWin, factsWin, historyWin, '<p class="foot"><a href="../">All proposals</a></p>', '</div>'].filter(Boolean).join('\n')
}

/** One row per proposal: its stamp, its title as a link, the day it was written and how often it was checked. `to` is the address of a proposal's page from the page the rows stand on. */
export function proposalRows(proposals: readonly SiteProposal[], o: { owner: string; timezone: string; dayOne: string | undefined; to: (id: string) => string }): string[] {
  const dayOf = (iso: string) => (o.dayOne ? Math.max(1, dayNumber(o.dayOne, localDateIn(o.timezone, Date.parse(iso)))) : null)
  return proposals.map(({ proposal: p }) => `<li>${stamp(p.state, o.owner)}<span class="q-ptitle${p.state === 'no' ? ' q-struck' : ''}"><a href="${esc(o.to(p.id))}">${esc(p.title)}</a></span><small class="quiet">${dayOf(p.createdAt) !== null ? `Day ${dayOf(p.createdAt)}. ` : ''}${p.checks === 0 ? 'Not checked yet.' : `Checked ${times(p.checks)}.`}</small></li>`)
}

/** Writes `/proposals/` and one page per proposal. Nothing is written for a world with no proposal file. */
export function renderProposals(i: ProposalsInput): void {
  if (i.proposals.length === 0 && i.unreadable.length === 0) return
  const { owner } = i
  const rows = proposalRows(i.proposals, { owner, timezone: i.timezone, dayOne: i.dayOne, to: (id) => `${id}/` })
  const n = i.unreadable.length
  i.add('proposals/index.html', {
    title: 'Proposals',
    active: 'proposals/',
    shell: 'bare',
    css: 'v5.css',
    body: [
      '<h1 class="headline q-headline">Proposals</h1>',
      '<div class="q-stack">',
      win(
        'proposals',
        'proposals',
        [
          `<p class="quiet">Each way to earn that ${esc(i.name)} wants to try is a proposal: what it wants, what it needs, what could go wrong and how we will know. Code checks every quoted fact against its page, a second reader reads it, and then ${esc(owner)} says yes, no or later.</p>`,
          rows.length > 0 ? `<ul class="q-props q-all">${rows.join('')}</ul>` : '<p class="quiet">No proposal that reads yet.</p>',
          n > 0 ? `<p class="quiet">${n === 1 ? 'One proposal file does not read and is not shown.' : `${n} proposal files do not read and are not shown.`}</p>` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        'q-strip',
      ),
      '</div>',
    ].join('\n'),
  })
  for (const p of i.proposals) i.add(`proposals/${p.proposal.id}/index.html`, { title: p.proposal.title, active: 'proposals/', shell: 'bare', css: 'v5.css', body: proposalBody(p, i) })
}
