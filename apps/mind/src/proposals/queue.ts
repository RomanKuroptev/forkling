import { isRunningTrial, PROPOSAL_LIMITS, type Proposal, type ProposalCheck, type ProposalState } from '@forkling/schema'
import { clampText } from '../decision.ts'
import { markedBody, ownerComments, ownerLabels } from '../issues.ts'
import type { IssueClient, IssueState } from '../issues-types.ts'
import type { Tick } from '../tick/context.ts'
import { rememberScored } from '../tick/importance.ts'
import { readProposalCheck } from '../world.ts'
import { DAY_MS } from './state.ts'
import { updateProposal } from './steps.ts'

/**
 * The issue queue (spec v5 3.4, 6.4, decided 2, 3.2): a checked proposal goes to Roman as an issue in Merge's own repo, and his labels
 * move it on. Polled every 5 minutes, in code, on the loop's clock (decided 2.7). Only the owner's labels and comments count (decided
 * 2.1, 2.2); nobody else's words ever leave the issue client's filter.
 */

export const POLL_MS = 5 * 60_000

/** When each world was last polled, in this process. A restart polls at once, which is harmless. */
const polled = new Map<string, number>()
export function resetQueuePolls(): void {
  polled.clear()
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

const withState = (p: Proposal, at: string, state: ProposalState, reason: string): Proposal => ({ ...p, state, history: [...p.history, { at, state, reason: clampText(reason, 140) }].slice(-30) })

/** The answer label Roman set since `since` that applies to a proposal in `state`, newest first, or null (decided 3.2, 3.4.2). */
export function answerLabel(issue: IssueState, state: ProposalState, since: string | null): { name: string; at: string } | null {
  const after = since ? Date.parse(since) : -Infinity
  const wanted = state === 'waiting' ? ['yes', 'no', 'later'] : state === 'review' ? ['kept', 'dropped'] : []
  const labels = ownerLabels(issue)
    .filter((l) => wanted.includes(l.name) && Date.parse(l.at) > after)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return labels[0] ? { name: labels[0].name, at: labels[0].at } : null
}

/** What a label does to a proposal (decided 3.2.6 to 3.2.9). `today` is the local date the trial starts on. */
export function applyAnswer(p: Proposal, label: { name: string; at: string }, nowIso: string, today: string): Proposal {
  switch (label.name) {
    case 'yes':
      return { ...withState(p, nowIso, 'trial', 'Roman said yes: the trial starts'), answeredAt: label.at, trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'no':
      return { ...withState(p, nowIso, 'no', 'Roman said no'), answeredAt: label.at }
    case 'later':
      return { ...withState(p, nowIso, 'later', 'Roman said later'), answeredAt: label.at }
    case 'kept':
      return { ...withState(p, nowIso, 'kept', 'Roman kept it: another 30 days'), trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'dropped':
      return { ...withState(p, nowIso, 'dropped', 'Roman dropped it'), endReason: 'Roman dropped it after the review' }
    default:
      return p
  }
}

/** The issue's text: what Roman needs at the top, then the proposal with a mark per fact, then the second reader's verdict. */
export function issueBody(p: Proposal, check: ProposalCheck | null): string {
  const review = check?.review ?? null
  const top: string[] = []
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
      ...(top.length > 0 ? ['**For Roman, first:**', ...top, ''] : []),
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
      ...(p.needs.length > 0 ? ['', `**Powers it asks for:** ${p.needs.join(', ')}`] : []),
      '',
      `**Second reader:** ${review ? review.verdict : 'no verdict'}. Checked ${check?.checkedAt.slice(0, 16).replace('T', ' ') ?? 'never'} (UTC).`,
      '',
      `Answer with a label: \`yes\`, \`no\` or \`later\`. A comment reaches me as information; I may revise the proposal after it.`,
    ].join('\n'),
  )
}

const tell = (t: Tick, text: string) => {
  rememberScored(t, { at: t.nowIso, kind: 'event', text, verb: 'propose' }, 'requestAnswered')
  t.justNow.push(text)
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
    const body = issueBody(p, check)
    let issue = p.issue
    if (issue === null) {
      const opened = await issues.openIssue({ kind: 'proposal', title: `Proposal: ${p.title}`, body })
      issue = opened.number
      await issues.lockIssue(issue)
    } else {
      // A revision of one Roman has seen: the new version goes on the same issue.
      await issues.comment(issue, body)
    }
    updateProposal(t, { ...withState(p, t.nowIso, 'waiting', 'checked, sent to Roman'), issue, sentAt: t.nowIso, answeredAt: null })
    t.justNow.push(`I sent my proposal "${clampText(p.title, 60)}" to Roman. It waits for his answer.`)
    t.remember.push({ at: t.nowIso, kind: 'event', text: `Sent the proposal "${clampText(p.title, 60)}" to Roman.`, verb: 'propose' })
    t.parts.push(`sent proposal ${p.id}`)
  }
}

/** Reads Roman's answers on the issues of proposals that wait or are in review, and keeps his own comments as data. */
async function readAnswers(t: Tick, issues: IssueClient): Promise<void> {
  for (const p of t.quest!.proposals) {
    if (p.issue === null || !['waiting', 'review', 'trial', 'kept'].includes(p.state)) continue
    const issue = await issues.readIssue(p.issue)
    const comments = ownerComments(issue).map((c) => ({ id: c.id, at: c.updatedAt || c.at, text: clampText(c.body.trim(), 1000) })).filter((c) => c.text)
    let next = keepComments(p, comments)
    const since = p.state === 'review' ? (p.history.filter((h) => h.state === 'review').at(-1)?.at ?? null) : p.sentAt
    const label = p.state === 'waiting' || p.state === 'review' ? answerLabel(issue, p.state, since) : null
    if (label) {
      next = applyAnswer(next, label, t.nowIso, t.today)
      tell(t, `Roman answered my proposal "${clampText(p.title, 60)}": ${label.name}.`)
      t.parts.push(`Roman: ${label.name} on ${p.id}`)
    } else if (next !== p) {
      t.justNow.push(`Roman commented on my proposal "${clampText(p.title, 60)}".`)
    }
    if (next !== p) updateProposal(t, next)
  }
}

/**
 * Roman's comments, kept on the proposal (newest 20) once lane S's `Proposal.comments` exists; until then nothing is kept and the
 * proposal is unchanged. Returns the same object when nothing changed.
 */
function keepComments(p: Proposal, comments: { id: number; at: string; text: string }[]): Proposal {
  if (!('comments' in p)) return p
  const before = (p as Proposal & { comments: { id: number; at: string; text: string }[] }).comments
  const after = comments.slice(-20)
  return JSON.stringify(before) === JSON.stringify(after) ? p : ({ ...p, comments: after } as Proposal)
}

/** The queue, every 5 minutes of the loop's clock, while v5 is on and the server has an issue client. Errors are notes, never a stop. */
export async function queueStep(t: Tick): Promise<void> {
  const issues = t.deps.issues
  if (!t.quest || !issues) return
  const last = polled.get(t.dir)
  if (last !== undefined && t.nowMs - last < POLL_MS) return
  polled.set(t.dir, t.nowMs)
  try {
    await readAnswers(t, issues)
    await send(t, issues)
  } catch (e) {
    t.notes.push(`issues: ${clampText(e instanceof Error ? e.message : String(e), 200)}`)
  }
}
