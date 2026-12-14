import { localDate } from '@forkling/sim'
import { isRunningTrial, PROPOSAL_LIMITS, type Proposal, type ProposalCheck, type ProposalReview, type ProposalState } from '@forkling/schema'
import { clampText } from '../decision.ts'
import { bodyMarker, bodyOf, IssueGone, isMarkedBody, ownerComments, ownerLabels, type BodyPart } from '../issues.ts'
import type { IssueClient, IssueState } from '../issues-types.ts'
import type { Tick } from '../tick/context.ts'
import { rememberScored } from '../tick/importance.ts'
import { readProposalCheck } from '../world.ts'
import { checkOutcome } from './check.ts'
import { leftOutLines, omissionLine } from './rules.ts'
import { proposalHash } from './hash.ts'
import { pollDue, questMind } from './quest-mind.ts'
import { questUnreadable } from './quest-state.ts'
import { clockChange, DAY_MS } from './state.ts'
import { questWaits, updateProposal, updateProposalNow } from './steps.ts'

/**
 * The issue queue (spec v5 3.4, 6.4, decided 2, 3.2): a checked proposal goes to Roman as an issue in Merge's own repo, and his labels
 * move it on. Polled every 5 minutes, in code, on the loop's clock (decided 2.7); the last poll is kept in `MindState.quest`. Only the
 * owner's labels and comments count (decided 2.1, 2.2); nobody else's words ever leave the issue client's filter.
 *
 * Safety (the review of #542):
 * - bodies are built by `bodyOf`: code's own lines as text, every piece of model-written text as a code part, shown raw in a fence;
 * - a proposal is sent only when code's own outcome of its check file passes, for the text it holds now (the hash);
 * - an answer counts only on an issue the owner opened, whose newest version of this proposal carries, on its line 3, the hash line
 *   of the text Roman saw (`sentHash`), and only while the proposal still has that hash. A stranger's issue never counts;
 * - the proposal file gets its issue number the moment the issue exists, so a failure after it never opens a second issue;
 * - a failure to read never changes a state: the 7-day clock waits for that proposal alone (the second review of #542), and an issue
 *   that reads as gone (404, 410, a redirect) for 7 days in a row ends its proposal, and any trial's powers with it;
 * - an owner `no` that is on the issue now counts whenever it was set, on every proposal that is not closed.
 */

export const POLL_MS = 5 * 60_000
/** Days after a `later` before the same proposal may be sent again. */
export const LATER_WAIT_DAYS = 14
/** While a 7-day limit is due but its issue was not read, the issue is read again at most this often (on disk, `polls`). */
export const DUE_POLL_MS = 60_000
/** Days an issue must read as gone, in a row, before its proposal ends. */
export const GONE_DAYS = 7
/** Days a waiting proposal's issue may fail to read, for any reason, before the proposal fails. */
export const UNREAD_DAYS = 14
/** And failed reads on at least this many local days of them: a server that was off most of the 14 days never fails a proposal. */
export const UNREAD_MIN_DAYS = 10
const unreadKey = (id: string) => `unread:${id}`
/** The local days with a failed read, counted in `MindState.quest.tries` (`total` is the number of days). */
const unreadDaysKey = (id: string) => `unreaddays:${id}`
/** States after which a proposal's issue is not read again. */
const CLOSED: readonly ProposalState[] = ['no', 'failed', 'dropped', 'ended']
/** The poll entry that holds when an issue first read as gone, in this run of gone reads. */
const goneKey = (id: string) => `gone:${id}`

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

const withState = (p: Proposal, at: string, state: ProposalState, reason: string): Proposal => ({ ...p, state, history: [...p.history, { at, state, reason: clampText(reason, 140) }].slice(-30) })

/** The hidden marker of one version of a proposal: its id and the start of its hash. */
export const proposalMarker = (p: Proposal): string => `proposal:${p.id}:${proposalHash(p).slice(0, 16)}`

/** Which answer wins when several are on the issue: the most careful (decided 3.2; the review of #542). */
const PRECEDENCE: Record<string, string[]> = { waiting: ['no', 'later', 'yes'], review: ['dropped', 'kept'] }

/**
 * The answer label Roman set since `since` that applies to a proposal in `state`, or null. `no` beats `yes` whatever the order, and an
 * owner `no` on the issue now counts whenever it was set (the second review of #542): a `no` set while the proposal was later is never
 * hidden by a later `sentAt`.
 */
export function answerLabel(issue: IssueState, state: ProposalState, since: string | null): { name: string; at: string } | null {
  const after = since ? Date.parse(since) : -Infinity
  const wanted = PRECEDENCE[state] ?? []
  const labels = ownerLabels(issue).filter((l) => wanted.includes(l.name) && (l.name === 'no' || Date.parse(l.at) > after))
  for (const name of wanted) {
    const l = labels.filter((x) => x.name === name).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
    if (l) return { name: l.name, at: l.at }
  }
  return null
}

/**
 * Roman's `dropped` on a running trial or a kept one, at any poll (the coordinator's decision for Roman's control): the owner's
 * newest `dropped` set after the proposal was sent and newer than his newest `kept`. Null when there is none.
 */
export function droppedDuringTrial(issue: IssueState, p: Proposal): { name: string; at: string } | null {
  // From Roman's answer that started (or kept) the trial: a dropped from before it, on an earlier round, never ends this one (the
  // queue follow-ups after #542).
  const since = p.answeredAt ?? p.sentAt
  const after = since ? Date.parse(since) : -Infinity
  const newest = (name: string) => ownerLabels(issue).filter((l) => l.name === name && Date.parse(l.at) > after).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  const dropped = newest('dropped')
  const kept = newest('kept')
  return dropped && (!kept || Date.parse(dropped.at) > Date.parse(kept.at)) ? { name: dropped.name, at: dropped.at } : null
}

/** What a label does to a proposal (decided 3.2.6 to 3.2.9). `today` is the local date the trial starts on. */
export function applyAnswer(p: Proposal, label: { name: string; at: string }, nowIso: string, today: string): Proposal {
  switch (label.name) {
    case 'yes':
      // The powers granted are the needs Roman saw (the hash matched), written once, in this write, for lane C; never changed after.
      return { ...withState(p, nowIso, 'trial', 'Roman said yes: the trial starts'), answeredAt: label.at, granted: p.granted ?? [...p.needs], trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'no':
      return { ...withState(p, nowIso, 'no', 'Roman said no'), answeredAt: label.at }
    case 'later':
      return { ...withState(p, nowIso, 'later', 'Roman said later'), answeredAt: label.at }
    case 'kept':
      // The review is cleared: a written review on a running trial means one not yet posted (trials.ts).
      return { ...withState(p, nowIso, 'kept', 'Roman kept it: another 30 days'), review: null, trial: { startedOn: today, endsOn: addDays(today, PROPOSAL_LIMITS.trialDays) } }
    case 'dropped':
      return { ...withState(p, nowIso, 'dropped', 'Roman dropped it'), endReason: p.state === 'review' ? 'Roman dropped it after the review' : 'Roman dropped it during the trial' }
    default:
      return p
  }
}

const yesDoes = (p: Proposal) =>
  `A \`yes\` starts a ${PROPOSAL_LIMITS.trialDays}-day trial and grants: ${p.needs.length > 0 ? p.needs.join(', ') : 'no powers'}.`

/**
 * Line 3 of every post of a proposal (the issue body or a revision's comment): the hash of the text it shows. Code writes it; an
 * answer binds only the version whose post carries this line with `sentHash`. Worded unlike lane C's act line on purpose.
 */
export const hashLine = (hash: string): string => `The proposal text has the sha256 \`${hash}\`.`

/** What the second reader would have sent back, in code's words, with its own words as data (a proposal code passed is still sent). */
function readerWouldReturn(review: ProposalReview): string[] {
  const out: string[] = []
  if (review.ruleBroken.rule) out.push(`It thinks it touches a rule: ${review.ruleBroken.rule}`)
  review.facts.forEach((f, i) => f.supports !== 'yes' && out.push(`Fact ${i + 1}: ${f.supports}. ${f.why}`))
  if (!review.mainClaimChecked) out.push('It did not check the main claim.')
  return out
}

/** The first line Roman reads of a proposal the second reader passed while listing what it leaves out (decided 17.40). */
export const LEFT_OUT_LINE = 'The second reader passed this, and says it leaves out:'
/** The same list on a proposal code passed and the second reader would have sent back. */
export const LEFT_OUT_LINE_RETURN = 'The second reader says it leaves out:'

/** What the second reader says a proposal leaves out, each on one line and cut to its limits, whatever the check file holds. */
export const leftOutOf = (review: ProposalReview | null | undefined): string[] =>
  (review?.omissions ?? []).map(omissionLine).filter(Boolean).slice(0, PROPOSAL_LIMITS.omissions)

/** How Roman's issue marks the lines. */
export const LEFT_OUT_MARKS = { omission: 'second reader: ', romanPart: 'second reader, on your part: ' }

/** Said to Merge after a proposal is sent, when the second reader listed things it leaves out: the number only; the words are data. */
export const sentWithLeftOut = (n: number): string => (n > 0 ? ` It was sent with ${n} ${n === 1 ? 'thing' : 'things'} the second reader said it leaves out.` : '')

/**
 * The issue's text. Code's own lines are `fixed` parts (Markdown from code constants, ids, numbers and hashes only); everything a
 * model, a page or the second reader wrote is a `code` part, shown raw in a fence, so it can hide nothing, mention nobody and point
 * nowhere. Line 3 is the hash line; what Roman needs comes first, starting with what a yes does.
 */
export function issueBody(p: Proposal, check: ProposalCheck | null, marker: string = proposalMarker(p)): string {
  const review = check?.review ?? null
  const fixed = (t: string): BodyPart => ({ fixed: t })
  const code = (c: string): BodyPart => ({ code: c })
  // What the second reader says the proposal leaves out comes first (Roman, 14 December 2026): code's line, then its words in a fence,
  // one thing on a line, each marked as the second reader's.
  // What it says nobody says about his part is the block's last line, so he reads each point once (decided 17.43).
  const leftOut = leftOutLines(review, LEFT_OUT_MARKS)
  const top: BodyPart[] = [
    ...(leftOut.length > 0 ? [fixed(review?.verdict === 'send' ? LEFT_OUT_LINE : LEFT_OUT_LINE_RETURN), code(leftOut.join('\n'))] : []),
    fixed('- Label `yes`, `no` or `later`. Closing the issue counts as `no`.'),
  ]
  if (review?.verdict === 'return') {
    const why = readerWouldReturn(review)
    top.push(fixed('- The second reader would send this back. Code checked it and it passed, so it is here. Its reasons:'), code(why.length > 0 ? why.join('\n') : 'It gave none.'))
  }
  if (p.opens) top.push(fixed('- It asks to open a rule that is closed for now:'), code(p.opens))
  if (review?.unsupported.length) top.push(fixed('- Statements no page supports, as the second reader quoted them:'), code(review.unsupported.join('\n')))
  if (review?.moreThanOneSetup) top.push(fixed('- It needs more from you than one setup.'))
  if (review && !review.measurable) top.push(fixed('- Its measure may not be countable.'))
  if (review?.ruleBroken.rule && review.verdict !== 'return') top.push(fixed('- The second reader thinks it touches a rule:'), code(review.ruleBroken.rule))
  check?.facts.forEach((f, i) => f.readError && top.push(fixed(`- Fact ${i + 1} could not be checked:`), code(f.readError)))
  const mark = (i: number): BodyPart[] => {
    const f = check?.facts[i]
    const r = review?.facts[i]
    const found = !f ? 'not checked' : f.readError ? 'page not read' : f.found ? 'words found on the page' : 'words NOT found on the page'
    return [fixed(`Code: ${found}.${r ? ` Second reader: ${r.supports}, because:` : ''}`), ...(r ? [code(r.why)] : [])]
  }
  return bodyOf(
    [
      fixed(hashLine(proposalHash(p))),
      fixed(yesDoes(p)),
      fixed(''),
      fixed('### For Roman, first'),
      ...top,
      fixed(''),
      fixed('### Title'),
      code(p.title),
      fixed('### What I want to try and why'),
      code(p.want),
      fixed('### What I need'),
      code(p.need),
      fixed('### What could go wrong'),
      code(p.risk),
      fixed(`### How we will know after ${PROPOSAL_LIMITS.trialDays} days`),
      code(p.measure),
      fixed(''),
      fixed('### Facts'),
      ...p.facts.flatMap((f, i) => [fixed(`${i + 1}. ${f.main ? '(main claim) ' : ''}The claim, its page and the words quoted from it:`), code(`${f.claim}\n${f.url}\n"${f.quote}"`), ...mark(i)]),
      fixed(''),
      fixed(`Powers it asks for: ${p.needs.length > 0 ? p.needs.join(', ') : 'none'}`),
      fixed(''),
      fixed(`Second reader: ${review ? review.verdict : 'no verdict'}. Checked ${check?.checkedAt.slice(0, 16).replace('T', ' ') ?? 'never'} (UTC).`),
      fixed(''),
      fixed(`Answer with a label: \`yes\`, \`no\` or \`later\`. ${yesDoes(p)} A comment reaches me as information, and I may revise the proposal after it.`),
    ],
    marker,
  )
}

const tell = (t: Tick, text: string) => {
  rememberScored(t, { at: t.nowIso, kind: 'event', text, verb: 'propose' }, 'requestAnswered')
  t.justNow.push(text)
}

/** Why a checked proposal may not be sent now, or null (the reviews of #542 and #545). */
export function whyNotSend(p: Proposal, check: ProposalCheck | null, today: string, tz: string, issue?: IssueState): string | null {
  if (issue && !issue.open) return `its issue #${issue.number} is closed`
  if (issue && ownerLabels(issue).some((l) => l.name === 'no')) return `its issue #${issue.number} carries Roman's no`
  if (!check) return 'it has no check file'
  if (check.hash !== proposalHash(p)) return 'its text changed after the check'
  // Code's own outcome of the check, never the second reader's verdict field (the coordinator's answer on #542).
  const outcome = checkOutcome(p, { facts: check.facts, excerpts: [] }, check.review, true)
  if (outcome.state !== 'checked') return `its check does not pass: ${outcome.reason}`
  if (p.history.some((h) => h.state === 'no')) return 'Roman said no to it'
  const later = p.history.filter((h) => h.state === 'later').at(-1)
  if (later && Date.parse(`${today}T00:00:00Z`) - Date.parse(`${localDate(tz, Date.parse(later.at))}T00:00:00Z`) < LATER_WAIT_DAYS * DAY_MS) return `Roman said later less than ${LATER_WAIT_DAYS} days ago`
  return null
}

/** Sends the checked proposals that may go now (decided 3.2.4, 3.2.5): while none waits and fewer than two trials run, the oldest first. */
async function send(t: Tick, issues: IssueClient): Promise<void> {
  const quest = t.quest!
  // A proposal file that does not read could be a waiting proposal or a running trial, hidden from the counts below: nothing new is
  // sent while one does not read (the rule the propose step keeps; the follow-ups after #549). Answers are still read.
  if (questUnreadable(quest, 'proposals', true)) {
    if (quest.proposals.some((p) => p.state === 'checked')) t.notes.push('issues: nothing new is sent while a proposal file does not read')
    return
  }
  const ordered = [...quest.proposals].filter((p) => p.state === 'checked').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const p of ordered) {
    if (quest.proposals.some((q) => q.state === 'waiting')) return
    if (quest.proposals.filter((q) => isRunningTrial(q.state)).length >= PROPOSAL_LIMITS.trials) return
    if (quest.unread?.has(p.id)) {
      t.notes.push(`issues: not sending ${p.id}: its issue #${p.issue} could not be read this tick`)
      continue
    }
    // A revision goes on the issue Roman has seen: read it first, for his no, whether he closed it, and a comment already posted.
    const onIssue = p.issue === null ? undefined : await issues.readIssue(p.issue)
    let check: ProposalCheck | null = null
    try {
      check = readProposalCheck(t.dir, p.id)
    } catch {
      check = null
    }
    const why = whyNotSend(p, check, t.today, t.tz, onIssue)
    if (why) {
      t.notes.push(`issues: not sending ${p.id}: ${why}`)
      continue
    }
    const body = issueBody(p, check)
    const sentHash = proposalHash(p)
    const waiting = (issue: number) => ({ ...withState(p, t.nowIso, 'waiting', 'checked, sent to Roman'), issue, sentAt: t.nowIso, sentHash, answeredAt: null })
    if (p.issue === null) {
      // An issue opened for this version whose number was lost is adopted, never opened twice; a closed one is never adopted.
      const found = issues.findByMarker ? await issues.findByMarker('proposal', proposalMarker(p)) : null
      if (found && !found.open) {
        t.notes.push(`issues: not sending ${p.id}: its issue #${found.number} is closed`)
        continue
      }
      const issue = found ? found.number : (await issues.openIssue({ kind: 'proposal', title: `Proposal: ${p.title}`, body })).number
      updateProposalNow(t, waiting(issue))
      try {
        await issues.lockIssue(issue)
      } catch (e) {
        t.notes.push(`issues: could not lock #${issue} yet (tried again at the next poll): ${clampText(e instanceof Error ? e.message : String(e), 120)}`)
      }
    } else {
      // A revision of one Roman has seen: the new version goes on the same issue, once (a post whose answer was lost is adopted).
      const marker = proposalMarker(p)
      const newest = newestPost(onIssue!, p.id)?.marker ?? null
      if (!ownMarked(onIssue!, marker)) await issues.comment(p.issue, body)
      else if (newest !== marker && !newest?.startsWith(`${marker}:`)) {
        // A version Roman saw before, sent again after another (v1, v2, then v1): its old post is not the newest, so a yes would bind
        // the newer text. The body is posted again under a cycle marker, which a lost answer to this post adopts (the queue follow-ups).
        const cycle = `${marker}:${p.history.filter((h) => h.state === 'waiting').length + 1}`
        if (!ownMarked(onIssue!, cycle)) await issues.comment(p.issue, issueBody(p, check, cycle))
      } else if (p.sentHash === sentHash) {
        // The same version sent again (after a later): its post is there, so one short line tells Roman it waits for him again. Its
        // marker counts the sends, so a lost answer to this post is adopted, never posted twice.
        const again = `again:${p.id}:${p.history.filter((h) => h.state === 'waiting').length + 1}`
        if (!ownMarked(onIssue!, again)) await issues.comment(p.issue, bodyOf([{ fixed: `This proposal is waiting for you again, unchanged. ${yesDoes(p)}` }], again))
      }
      updateProposalNow(t, waiting(p.issue))
    }
    const leftOut = sentWithLeftOut(leftOutLines(check?.review, LEFT_OUT_MARKS).length)
    t.justNow.push(`I sent my proposal "${clampText(p.title, 60)}" to Roman. It waits for his answer.${leftOut}`)
    t.remember.push({ at: t.nowIso, kind: 'event', text: `Sent the proposal "${clampText(p.title, 60)}" to Roman.${leftOut}`, verb: 'propose' })
    t.parts.push(`sent proposal ${p.id}`)
  }
}

/**
 * The newest post of `id` on the issue: the issue body (only when the owner opened it) or a marked comment of the owner's account
 * carrying this proposal's marker. Returns its line 3 (the hash line), or null when there is no such post.
 */
export function postedHashLine(issue: IssueState, id: string): string | null {
  return newestPost(issue, id)?.line ?? null
}

/**
 * The newest post of `id` with GitHub's time of it (the third review of #542): the issue's creation for the body, the comment's
 * creation for a comment; null as the time when GitHub gave none. A `yes` or `kept` counts only when its label event is later.
 */
export function newestPost(issue: IssueState, id: string): { line: string; at: string | null; marker: string } | null {
  const posts = [
    ...(issue.authorIsOwner ? [{ body: issue.body ?? '', at: issue.createdAt ?? null }] : []),
    ...issue.comments.filter((c) => c.authorAssociation === 'OWNER').map((c) => ({ body: c.body, at: c.at as string | null })),
  ]
  let found: { line: string; at: string | null; marker: string } | null = null
  for (const post of posts) {
    const m = isMarkedBody(post.body) ? bodyMarker(post.body) : null
    if (m?.startsWith(`proposal:${id}:`)) found = { line: (post.body.split('\n')[2] ?? '').replace(/\r$/, ''), at: post.at, marker: m }
  }
  return found
}

/** Whether a post of the owner's account on the issue (its body or a comment) carries `marker`. */
function ownMarked(issue: IssueState, marker: string): boolean {
  const posts = [...(issue.authorIsOwner ? [issue.body ?? ''] : []), ...issue.comments.filter((c) => c.authorAssociation === 'OWNER').map((c) => c.body)]
  return posts.some((b) => isMarkedBody(b) && bodyMarker(b) === marker)
}

/** The last history entry, when the 7-day clock (not Roman) made the proposal `later`. */
const laterByClock = (p: Proposal) => {
  const last = p.history.at(-1)
  return p.state === 'later' && last?.state === 'later' && last.reason.startsWith('no answer in') ? last : null
}

/**
 * A `yes` Roman set after the 7-day clock made the proposal `later` does nothing (decided 3.2.7); code says so once, on the issue, with
 * what to do (the second review of #542). One comment per such yes: its marker is looked for before posting.
 */
async function lateYes(t: Tick, issues: IssueClient, p: Proposal, issue: IssueState): Promise<void> {
  const clock = laterByClock(p)
  if (!clock || !issue.open) return
  const yes = ownerLabels(issue).find((l) => l.name === 'yes' && Date.parse(l.at) > Date.parse(clock.at))
  if (!yes) return
  const marker = `late:${p.id}:${Date.parse(yes.at)}`
  if (ownMarked(issue, marker)) return
  await issues.comment(
    issue.number,
    bodyOf(
      [
        {
          fixed: `This \`yes\` came after the proposal had ended. It had no label for ${PROPOSAL_LIMITS.noAnswerDays} days, so it counts as \`later\`, and the \`yes\` starts nothing. I may send it again ${LATER_WAIT_DAYS} days after that. Set \`yes\` again when the new version is here.`,
        },
      ],
      marker,
    ),
  )
  t.notes.push(`issues: told Roman on #${issue.number} that his yes on ${p.id} came after the 7 days`)
}

/**
 * An issue the owner closed counts as `no` (the coordinator's final rule on #542): closed by the owner, never by a commit (the client
 * leaves those out), for a proposal that is not closed and not a running trial (waiting, later, draft, checking, returned, checked),
 * unless an owner `yes` is newer than the close. Closed by anyone else it changes nothing and is noted; under a running trial it
 * changes nothing (Roman uses `dropped`). True when it closed the proposal.
 */
function closedAsNo(t: Tick, p: Proposal, issue: IssueState): boolean {
  if (issue.open || CLOSED.includes(p.state) || isRunningTrial(p.state)) return false
  const close = issue.closedBy
  if (!close?.byOwner) {
    t.notes.push(`issues: #${issue.number} (${p.id}) is closed, not by the owner${close ? '' : ' as far as its events say'}; nothing changes`)
    return false
  }
  if (ownerLabels(issue).some((l) => l.name === 'yes' && Date.parse(l.at) > Date.parse(close.at))) return false
  updateProposal(t, { ...withState(p, t.nowIso, 'no', 'Roman closed its issue, which counts as no'), answeredAt: close.at })
  tell(t, `Roman closed the issue of my proposal "${clampText(p.title, 60)}". That counts as no.`)
  t.parts.push(`Roman: closed (no) on ${p.id}`)
  return true
}

/** Reads Roman's answer on one proposal's issue and keeps his own comments as data. Throws when the issue cannot be read. */
async function readAnswer(t: Tick, issues: IssueClient, p: Proposal): Promise<void> {
  const issue = await issues.readIssue(p.issue!)
  if (!issue.locked && issue.open) {
    await issues.lockIssue(issue.number).catch((e: unknown) => t.notes.push(`issues: could not lock #${issue.number}: ${clampText(e instanceof Error ? e.message : String(e), 120)}`))
  }
  const post = newestPost(issue, p.id)
  const posted = post?.line ?? null
  // Only an issue the owner opened, with the proposal label and a post of this proposal, is read at all: anyone can open an issue.
  if (!issue.authorIsOwner || !issue.labels.some((l) => l.name === 'proposal') || posted === null) {
    t.notes.push(`issues: #${issue.number} is not the proposal issue of ${p.id}; nothing read from it`)
    return
  }
  const comments = ownerComments(issue).map((c) => ({ id: c.id, at: c.at, text: clampText(c.body.trim(), 1000) })).filter((c) => c.text)
  let next = keepComments(p, comments)
  const since = p.state === 'review' ? (p.history.filter((h) => h.state === 'review').at(-1)?.at ?? null) : p.sentAt
  // Waiting and review read their labels; a running trial reads Roman's `dropped` at any poll; every other state reads only an owner
  // `no` (the second review of #542: a no set while the proposal was later, checked or being revised closes it).
  const ownerNo = isRunningTrial(p.state) ? null : (ownerLabels(issue).find((l) => l.name === 'no') ?? null)
  // A close by the owner decides first: it is newer than any yes it does not yield to (closedAsNo).
  if (closedAsNo(t, next, issue)) return
  // In review, a `dropped` set before the review was posted still counts (the fourth review of #547); a `kept` newer than it still wins.
  const label =
    p.state === 'review'
      ? (droppedDuringTrial(issue, p) ?? answerLabel(issue, p.state, since))
      : p.state === 'waiting'
        ? answerLabel(issue, p.state, since)
        : p.state === 'trial' || p.state === 'kept'
          ? droppedDuringTrial(issue, p)
          : ownerNo && { name: ownerNo.name, at: ownerNo.at }
  // A failed notice is a note: it never makes the issue unread.
  if (!label) await lateYes(t, issues, p, issue).catch((e: unknown) => t.notes.push(`issues: could not tell Roman on #${issue.number} that his yes came late: ${clampText(e instanceof Error ? e.message : String(e), 120)}`))
  if (label) {
    const hash = proposalHash(p)
    // A yes or a kept binds only the version Roman saw; ending (`no`, `dropped`) or `later` is taken on any version.
    const binds = label.name === 'yes' || label.name === 'kept'
    if (binds && (!p.sentHash || hash !== p.sentHash || posted !== hashLine(p.sentHash))) {
      // A yes binds only the version Roman saw.
      t.notes.push(`issues: ${label.name} on ${p.id} not applied: the proposal is not the version on its issue`)
    } else if (binds && (!post?.at || !(Date.parse(label.at) > Date.parse(post.at)))) {
      // GitHub's times on both sides, no server clock: a yes set before the post of this version was made was set on another one.
      t.notes.push(`issues: ${label.name} on ${p.id} not applied: it was set before the version on its issue was posted`)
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

/**
 * Reads the issue of every proposal that has one and is not closed, one at a time. One that cannot be read is a note and holds the
 * 7-day clock of that proposal alone for this tick, never the rest (the second review of #542).
 */
async function readAnswers(t: Tick, issues: IssueClient): Promise<void> {
  for (const p of [...t.quest!.proposals]) {
    if (p.issue === null || CLOSED.includes(p.state)) continue
    try {
      await readAnswer(t, issues, p)
      delete questMind(t).polls[goneKey(p.id)]
      delete questMind(t).polls[unreadKey(p.id)]
      delete questMind(t).tries[unreadDaysKey(p.id)]
    } catch (e) {
      ;(t.quest!.unread ??= new Set()).add(p.id)
      t.notes.push(`issues: #${p.issue} (${p.id}) could not be read: ${clampText(e instanceof Error ? e.message : String(e), 160)}`)
      const now = t.quest!.proposals.find((q) => q.id === p.id) ?? p
      if (e instanceof IssueGone) gone(t, now)
      const after = t.quest!.proposals.find((q) => q.id === p.id) ?? p
      if (after.state === 'waiting') unreadable(t, after)
    }
  }
}

/**
 * Counts a read of a gone issue. The first gone read starts the count (a read that goes through ends it; a network failure or a 5xx
 * neither counts nor ends it); after `GONE_DAYS` the proposal ends: `failed`, or `ended` for a running trial, whose powers end with it.
 */
function gone(t: Tick, p: Proposal): void {
  const polls = questMind(t).polls
  const key = goneKey(p.id)
  polls[key] ??= t.nowIso
  if (t.nowMs - Date.parse(polls[key]) < GONE_DAYS * DAY_MS) return
  delete polls[key]
  const reason = 'its issue is gone'
  const state: ProposalState = isRunningTrial(p.state) ? 'ended' : 'failed'
  updateProposalNow(t, { ...withState(p, t.nowIso, state, reason), endReason: reason })
  tell(t, `My proposal "${clampText(p.title, 60)}" ${state === 'ended' ? 'ended, and its powers with it' : 'ended'}: its issue was gone for ${GONE_DAYS} days.`)
  t.parts.push(`proposal ${p.id}: ${state} (${reason})`)
}

/**
 * Counts the days a waiting proposal's issue could not be read, for any reason (the third review of #542: label events that never
 * agree, a network failure, a 5xx). A read that goes through ends the count. After `UNREAD_DAYS` it fails: a waiting proposal holds
 * no powers, so 14 days with no read is an answer. Running trials keep their own rules (gone 7 days; the review at twice the limit).
 */
function unreadable(t: Tick, p: Proposal): void {
  const polls = questMind(t).polls
  const key = unreadKey(p.id)
  polls[key] ??= t.nowIso
  const tries = questMind(t).tries
  const days = tries[unreadDaysKey(p.id)]
  if (days?.day !== t.today) tries[unreadDaysKey(p.id)] = { day: t.today, today: 1, total: (days?.total ?? 0) + 1, lastAt: t.nowIso, nextAt: null }
  if (t.nowMs - Date.parse(polls[key]) < UNREAD_DAYS * DAY_MS || tries[unreadDaysKey(p.id)]!.total < UNREAD_MIN_DAYS) return
  delete polls[key]
  delete tries[unreadDaysKey(p.id)]
  const reason = `its issue could not be read for ${UNREAD_DAYS} days`
  updateProposalNow(t, { ...withState(p, t.nowIso, 'failed', reason), endReason: reason })
  tell(t, `My proposal "${clampText(p.title, 60)}" failed: ${reason}.`)
  t.parts.push(`proposal ${p.id}: failed (${reason})`)
}

/** Forgets the gone and unread counts of proposals that are closed or no longer there, whatever closed them. */
function forgetCounts(t: Tick): void {
  const polls = questMind(t).polls
  const open = new Set(t.quest!.proposals.filter((p) => !CLOSED.includes(p.state)).map((p) => p.id))
  for (const key of Object.keys(polls)) {
    const m = /^(?:gone|unread):(.+)$/.exec(key)
    if (m && !open.has(m[1]!)) delete polls[key]
  }
  const tries = questMind(t).tries
  for (const key of Object.keys(tries)) {
    const m = /^unreaddays:(.+)$/.exec(key)
    if (m && !open.has(m[1]!)) delete tries[key]
  }
}

/** Roman's comments, kept on the proposal (newest 20), with the time each was made. Returns the same object when nothing changed. */
function keepComments(p: Proposal, comments: { id: number; at: string; text: string }[]): Proposal {
  const after = comments.slice(-20)
  return JSON.stringify(p.comments ?? []) === JSON.stringify(after) ? p : { ...p, comments: after }
}

/**
 * The queue, every 5 minutes of the loop's clock (or when the clock went back, or when a 7-day limit is due, so the limit never falls
 * on a label it has not read), while v5 is on and the server has an issue client. Errors are notes, never a stop.
 */
export async function queueStep(t: Tick): Promise<void> {
  const issues = t.deps.issues
  if (!t.quest || !issues || questWaits(t, ['proposals'], 'the issue queue')) return
  const due = t.quest.proposals.filter((p) => p.issue !== null && clockChange(p, t.nowMs) !== null)
  // A due limit reads again before the clock acts, at most once a minute (its own poll entry), so a lost issue is never read every
  // tick. On a tick that does not read, a due proposal counts as unread: the clock acts only on an issue read in the same tick.
  if (pollDue(t, 'queue', POLL_MS)) questMind(t).polls['queue:due'] = t.nowIso
  else if (!(due.length > 0 && pollDue(t, 'queue:due', DUE_POLL_MS))) {
    for (const p of due) (t.quest.unread ??= new Set()).add(p.id)
    return
  }
  await readAnswers(t, issues)
  try {
    await send(t, issues)
  } catch (e) {
    t.notes.push(`issues: ${clampText(e instanceof Error ? e.message : String(e), 200)}`)
  }
  forgetCounts(t)
}
