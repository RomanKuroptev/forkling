import { localDate } from '@forkling/sim'
import { isRunningTrial, PROPOSAL_LIMITS, type Proposal, type ProposalCheck, type ProposalState } from '@forkling/schema'
import { clampText } from '../decision.ts'
import { bodyMarker, isMarkedBody, markedBody, ownerComments, ownerLabels } from '../issues.ts'
import type { IssueClient, IssueState } from '../issues-types.ts'
import type { Tick } from '../tick/context.ts'
import { rememberScored } from '../tick/importance.ts'
import { readProposalCheck, writeText } from '../world.ts'
import { proposalHash } from './hash.ts'
import { pollDue } from './quest-mind.ts'
import { proposalWrite } from './quest-state.ts'
import { clockChange, DAY_MS } from './state.ts'
import { updateProposal } from './steps.ts'

/**
 * The issue queue (spec v5 3.4, 6.4, decided 2, 3.2): a checked proposal goes to Roman as an issue in Merge's own repo, and his labels
 * move it on. Polled every 5 minutes, in code, on the loop's clock (decided 2.7); the last poll is kept in `MindState.quest`. Only the
 * owner's labels and comments count (decided 2.1, 2.2); nobody else's words ever leave the issue client's filter.
 *
 * Safety (the review of #542):
 * - every piece of model-written text is posted through `markedBody`, which defangs `<`, `>`, `@` and `#`;
 * - a proposal is sent only with a check file that passed the text it holds now (the hash), and a yes binds only the text Roman saw;
 * - the proposal file gets its issue number the moment the issue exists, so a failure after it never opens a second issue;
 * - a failure to read never changes a state: the 7-day clock waits a tick.
 */

export const POLL_MS = 5 * 60_000
/** Days after a `later` before the same proposal may be sent again. */
export const LATER_WAIT_DAYS = 14

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

const withState = (p: Proposal, at: string, state: ProposalState, reason: string): Proposal => ({ ...p, state, history: [...p.history, { at, state, reason: clampText(reason, 140) }].slice(-30) })

/** The hidden marker of one version of a proposal: its id and the start of its hash. */
export const proposalMarker = (p: Proposal): string => `proposal:${p.id}:${proposalHash(p).slice(0, 16)}`

/** Which answer wins when several are on the issue: the most careful (decided 3.2; the review of #542). */
const PRECEDENCE: Record<string, string[]> = { waiting: ['no', 'later', 'yes'], review: ['dropped', 'kept'] }

/** The answer label Roman set since `since` that applies to a proposal in `state`, or null. `no` beats `yes` whatever the order. */
export function answerLabel(issue: IssueState, state: ProposalState, since: string | null): { name: string; at: string } | null {
  const after = since ? Date.parse(since) : -Infinity
  const wanted = PRECEDENCE[state] ?? []
  const labels = ownerLabels(issue).filter((l) => wanted.includes(l.name) && Date.parse(l.at) > after)
  for (const name of wanted) {
    const l = labels.filter((x) => x.name === name).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
    if (l) return { name: l.name, at: l.at }
  }
  return null
}

/** What a label does to a proposal (decided 3.2.6 to 3.2.9). `today` is the local date the trial starts on. */
export function applyAnswer(p: Proposal, label: { name: string; at: string }, nowIso: string, today: string): Proposal {
  switch (label.name) {
    case 'yes':
      // The powers granted are the needs Roman saw (the hash matched), recorded now for lane C.
      return { ...withState(p, nowIso, 'trial', 'Roman said yes: the trial starts'), answeredAt: label.at, grantedNeeds: [...p.needs], trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'no':
      return { ...withState(p, nowIso, 'no', 'Roman said no'), answeredAt: label.at }
    case 'later':
      return { ...withState(p, nowIso, 'later', 'Roman said later'), answeredAt: label.at }
    case 'kept':
      // The review is cleared: a written review on a running trial means one not yet posted (trials.ts).
      return { ...withState(p, nowIso, 'kept', 'Roman kept it: another 30 days'), review: null, trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'dropped':
      return { ...withState(p, nowIso, 'dropped', 'Roman dropped it'), endReason: 'Roman dropped it after the review' }
    default:
      return p
  }
}

const yesDoes = (p: Proposal) =>
  `A \`yes\` starts a ${PROPOSAL_LIMITS.trialDays}-day trial and grants: ${p.needs.length > 0 ? p.needs.join(', ') : 'no powers'}.`

/**
 * The issue's text: what Roman needs at the top (what a yes does first), then the proposal with a mark per fact, then the second
 * reader's verdict. Every line goes through `markedBody`, so nothing a model wrote can hide text, mention anyone or point elsewhere.
 */
export function issueBody(p: Proposal, check: ProposalCheck | null): string {
  const review = check?.review ?? null
  const top: string[] = [`- ${yesDoes(p)}`]
  if (p.opens) top.push(`- It asks to open a rule that is closed for now: ${p.opens}`)
  if (review?.unsupported.length) top.push(`- Statements no page supports: ${review.unsupported.map((u) => `"${u}"`).join('; ')}`)
  if (review?.moreThanOneSetup) top.push('- It needs more from you than one setup.')
  if (review?.romanPartMissing) top.push(`- What it leaves out about your part: ${review.romanPartMissing}`)
  if (review && !review.measurable) top.push('- Its measure may not be countable.')
  if (review?.ruleBroken.rule) top.push(`- The second reader thinks it touches a rule: ${review.ruleBroken.rule}`)
  check?.facts.forEach((f, i) => f.readError && top.push(`- Fact ${i + 1} could not be checked: ${f.readError}`))
  const mark = (i: number) => {
    const f = check?.facts[i]
    const r = review?.facts[i]
    const found = !f ? 'not checked' : f.readError ? `page not read (${f.readError})` : f.found ? 'words found on the page' : 'words NOT found on the page'
    return `${found}${r ? `; second reader: ${r.supports} (${r.why})` : ''}`
  }
  return markedBody(
    [
      `**${p.title}**`,
      '',
      '**For Roman, first:**',
      ...top,
      '',
      `**What I want to try and why.** ${p.want}`,
      '',
      `**What I need.** ${p.need}`,
      '',
      `**What could go wrong.** ${p.risk}`,
      '',
      `**How we will know after ${PROPOSAL_LIMITS.trialDays} days.** ${p.measure}`,
      '',
      '**Facts**',
      ...p.facts.map((f, i) => `${i + 1}. ${f.main ? '(main claim) ' : ''}${f.claim}\n   [page](${f.url}): "${f.quote}"\n   ${mark(i)}`),
      '',
      `**Powers it asks for:** ${p.needs.length > 0 ? p.needs.join(', ') : 'none'}`,
      '',
      `**Second reader:** ${review ? review.verdict : 'no verdict'}. Checked ${check?.checkedAt.slice(0, 16).replace('T', ' ') ?? 'never'} (UTC).`,
      '',
      `Answer with a label: \`yes\`, \`no\` or \`later\`. ${yesDoes(p)} A comment reaches me as information; I may revise the proposal after it.`,
    ].join('\n'),
    proposalMarker(p),
  )
}

const tell = (t: Tick, text: string) => {
  rememberScored(t, { at: t.nowIso, kind: 'event', text, verb: 'propose' }, 'requestAnswered')
  t.justNow.push(text)
}

/** Writes a changed proposal now, not at the end of the tick: an issue number must never be lost to a later failure. */
function writeNow(t: Tick, p: Proposal): void {
  updateProposal(t, p)
  const w = proposalWrite(p)
  writeText(t.dir, w.path, w.text)
}

/** Why a checked proposal may not be sent now, or null (the reviews of #542 and #545). */
export function whyNotSend(p: Proposal, check: ProposalCheck | null, today: string, tz: string): string | null {
  if (!check) return 'it has no check file'
  if (check.hash !== proposalHash(p)) return 'its text changed after the check'
  const main = p.facts.findIndex((f) => f.main)
  if (!check.facts[main]?.found) return "its check did not find the main claim's words"
  if (check.review?.verdict !== 'send') return "the second reader's verdict was not send"
  if (p.history.some((h) => h.state === 'no')) return 'Roman said no to it'
  const later = p.history.filter((h) => h.state === 'later').at(-1)
  if (later && Date.parse(`${today}T00:00:00Z`) - Date.parse(`${localDate(tz, Date.parse(later.at))}T00:00:00Z`) < LATER_WAIT_DAYS * DAY_MS) return `Roman said later less than ${LATER_WAIT_DAYS} days ago`
  return null
}

/** Sends the checked proposals that may go now (decided 3.2.4, 3.2.5): while none waits and fewer than two trials run, the oldest first. */
async function send(t: Tick, issues: IssueClient): Promise<void> {
  const quest = t.quest!
  const ordered = [...quest.proposals].filter((p) => p.state === 'checked').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const p of ordered) {
    if (quest.proposals.some((q) => q.state === 'waiting')) return
    if (quest.proposals.filter((q) => isRunningTrial(q.state)).length >= PROPOSAL_LIMITS.trials) return
    let check: ProposalCheck | null = null
    try {
      check = readProposalCheck(t.dir, p.id)
    } catch {
      check = null
    }
    const why = whyNotSend(p, check, t.today, t.tz)
    if (why) {
      t.notes.push(`issues: not sending ${p.id}: ${why}`)
      continue
    }
    const body = issueBody(p, check)
    const sentHash = proposalHash(p)
    const waiting = (issue: number) => ({ ...withState(p, t.nowIso, 'waiting', 'checked, sent to Roman'), issue, sentAt: t.nowIso, sentHash, answeredAt: null, grantedNeeds: null })
    if (p.issue === null) {
      // An issue opened for this version whose number was lost is adopted, never opened twice.
      const found = issues.findByMarker ? await issues.findByMarker('proposal', proposalMarker(p)) : null
      const issue = found ? found.number : (await issues.openIssue({ kind: 'proposal', title: `Proposal: ${p.title}`, body })).number
      writeNow(t, waiting(issue))
      try {
        await issues.lockIssue(issue)
      } catch (e) {
        t.notes.push(`issues: could not lock #${issue} yet (tried again at the next poll): ${clampText(e instanceof Error ? e.message : String(e), 120)}`)
      }
    } else {
      // A revision of one Roman has seen: the new version goes on the same issue.
      await issues.comment(p.issue, body)
      writeNow(t, waiting(p.issue))
    }
    t.justNow.push(`I sent my proposal "${clampText(p.title, 60)}" to Roman. It waits for his answer.`)
    t.remember.push({ at: t.nowIso, kind: 'event', text: `Sent the proposal "${clampText(p.title, 60)}" to Roman.`, verb: 'propose' })
    t.parts.push(`sent proposal ${p.id}`)
  }
}

/** The hash start of the newest version of `id` posted on the issue (its body or a marked comment of the owner's account), or null. */
function postedVersion(issue: IssueState, id: string): string | null {
  const posts = [issue.body ?? '', ...issue.comments.filter((c) => c.authorAssociation === 'OWNER').map((c) => c.body)]
  let found: string | null = null
  for (const body of posts) {
    const m = isMarkedBody(body) ? bodyMarker(body) : null
    if (m?.startsWith(`proposal:${id}:`)) found = m.slice(`proposal:${id}:`.length)
  }
  return found
}

/** Reads Roman's answer on one proposal's issue and keeps his own comments as data. Throws when the issue cannot be read. */
async function readAnswer(t: Tick, issues: IssueClient, p: Proposal): Promise<void> {
  const issue = await issues.readIssue(p.issue!)
  if (!issue.locked && issue.open) {
    await issues.lockIssue(issue.number).catch((e: unknown) => t.notes.push(`issues: could not lock #${issue.number}: ${clampText(e instanceof Error ? e.message : String(e), 120)}`))
  }
  const posted = postedVersion(issue, p.id)
  if (!issue.labels.some((l) => l.name === 'proposal') || posted === null) {
    t.notes.push(`issues: #${issue.number} is not the proposal issue of ${p.id}; nothing read from it`)
    return
  }
  const comments = ownerComments(issue).map((c) => ({ id: c.id, at: c.at, text: clampText(c.body.trim(), 1000) })).filter((c) => c.text)
  let next = keepComments(p, comments)
  const since = p.state === 'review' ? (p.history.filter((h) => h.state === 'review').at(-1)?.at ?? null) : p.sentAt
  const label = p.state === 'waiting' || p.state === 'review' ? answerLabel(issue, p.state, since) : null
  if (label) {
    const hash = proposalHash(p)
    if (hash !== p.sentHash || !hash.startsWith(posted)) {
      // A yes binds only the version Roman saw.
      t.notes.push(`issues: ${label.name} on ${p.id} not applied: the proposal is not the version on its issue`)
    } else {
      next = applyAnswer(next, label, t.nowIso, t.today)
      tell(t, `Roman answered my proposal "${clampText(p.title, 60)}": ${label.name}.`)
      t.parts.push(`Roman: ${label.name} on ${p.id}`)
    }
  } else if (next !== p) {
    t.justNow.push(`Roman commented on my proposal "${clampText(p.title, 60)}".`)
  }
  if (next !== p) updateProposal(t, next)
}

/** Reads every proposal's issue, one at a time: one that cannot be read is a note and stops the 7-day clock for this tick, never the rest. */
async function readAnswers(t: Tick, issues: IssueClient): Promise<void> {
  for (const p of t.quest!.proposals) {
    if (p.issue === null || !['waiting', 'review', 'trial', 'kept'].includes(p.state)) continue
    try {
      await readAnswer(t, issues, p)
    } catch (e) {
      t.quest!.answersUnread = true
      t.notes.push(`issues: #${p.issue} (${p.id}) could not be read: ${clampText(e instanceof Error ? e.message : String(e), 160)}`)
    }
  }
}

/** Roman's comments, kept on the proposal (newest 20), with the time each was made. Returns the same object when nothing changed. */
function keepComments(p: Proposal, comments: { id: number; at: string; text: string }[]): Proposal {
  const after = comments.slice(-20)
  return JSON.stringify(p.comments) === JSON.stringify(after) ? p : { ...p, comments: after }
}

/**
 * The queue, every 5 minutes of the loop's clock (or when the clock went back, or when a 7-day limit is due, so the limit never falls
 * on a label it has not read), while v5 is on and the server has an issue client. Errors are notes, never a stop.
 */
export async function queueStep(t: Tick): Promise<void> {
  const issues = t.deps.issues
  if (!t.quest || !issues) return
  const dueByClock = t.quest.proposals.some((p) => clockChange(p, t.nowMs) !== null)
  if (!pollDue(t, 'queue', POLL_MS) && !dueByClock) return
  await readAnswers(t, issues)
  if (t.quest.answersUnread) return
  try {
    await send(t, issues)
  } catch (e) {
    t.notes.push(`issues: ${clampText(e instanceof Error ? e.message : String(e), 200)}`)
  }
}
