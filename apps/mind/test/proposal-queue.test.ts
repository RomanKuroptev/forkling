import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatProposal, parseProposal, Proposal, ProposalCheck, type ProposalInput, type ProposalReview } from '@forkling/schema'
import { bodyMarker, bodyProblem, isMarkedBody, IssueGone, PostingLimitReached, renderedText } from '../src/issues.ts'
import type { IssueClient, IssueComment, IssueLabel, IssueState } from '../src/issues-types.ts'
import type { LlmClient, LlmRequest } from '../src/llm.ts'
import { proposalHash } from '../src/proposals/hash.ts'
import { answerLabel, applyAnswer, droppedDuringTrial, hashLine, issueBody, LEFT_OUT_LINE, LEFT_OUT_LINE_RETURN, POLL_MS, proposalMarker, queueStep } from '../src/proposals/queue.ts'
import { proposalClockStep, questFilesStep } from '../src/proposals/steps.ts'
import { readQuest } from '../src/proposals/quest-state.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { createTick } from '../src/tick/create.ts'
import { writeWorld } from '../src/tick/write.ts'
import { writeV5 } from '../src/tick/v5-seams.ts'
import { noBatch } from './noBatch.ts'
import { sampleWorldDir } from '../../../test/fixtures/v5/samples.ts'

const cat = loadSpecies('cat')
const llm: LlmClient = { ...noBatch, complete: async () => ({ parsed: null, stopReason: 'end_turn', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } }) }

/** An in-memory issue client for these tests (lane H writes the fast-forward's). Roman's answers are set on it directly. */
function memoryIssues(opts: { failLock?: number; failRead?: boolean } = {}) {
  const issues = new Map<number, IssueState & { title: string; body: string; kind: string }>()
  const log: string[] = []
  let next = 100
  let lockFails = opts.failLock ?? 0
  // GitHub's clock for what the fake makes: the issue's creation and each comment's (poll sets it to the tick's time).
  const client: IssueClient & { failRead: boolean; now: string } = {
    failRead: opts.failRead ?? false,
    now: '2026-12-01T00:00:00Z',
    async openIssue({ kind, title, body }) {
      const problem = bodyProblem(body)
      if (problem) throw new Error(problem)
      const number = next++
      issues.set(number, { number, open: true, locked: false, body, author: 'owner', authorIsOwner: true, labels: [{ name: kind, by: 'owner', byOwner: true, at: '2026-12-01T00:00:00Z' }], comments: [], title, kind, createdAt: client.now })
      log.push(`open ${number}`)
      return { number, url: `https://github.com/o/r/issues/${number}` }
    },
    async lockIssue(n) {
      if (lockFails > 0) {
        lockFails--
        log.push(`lock failed ${n}`)
        throw new Error('502')
      }
      issues.get(n)!.locked = true
      log.push(`lock ${n}`)
    },
    async readIssue(n) {
      log.push(`read ${n}`)
      if (client.failRead) throw new Error('GitHub answered 502')
      const i = issues.get(n)
      // A deleted or transferred issue: what the real client throws for 404, 410 or a redirect while the repo reads.
      if (!i) throw new IssueGone(n, 404)
      return { number: n, open: i.open, locked: i.locked, author: i.author, authorIsOwner: i.authorIsOwner, body: i.body, labels: [...i.labels], comments: [...i.comments], ...(i.closedBy ? { closedBy: i.closedBy } : {}), ...(i.createdAt ? { createdAt: i.createdAt } : {}) }
    },
    async comment(n, body) {
      const problem = bodyProblem(body)
      if (problem) throw new Error(problem)
      issues.get(n)!.comments.push({ id: next++, authorAssociation: 'OWNER', at: client.now, updatedAt: client.now, body })
      log.push(`comment ${n}`)
      return { id: next }
    },
    async pinned() {
      return { number: 1 }
    },
    async findByMarker(kind, marker) {
      const found = [...issues.values()].find((i) => i.authorIsOwner && i.kind === kind && bodyMarker(i.body) === marker)
      log.push(`find ${marker.split(':')[1]}`)
      return found ? { number: found.number, open: found.open } : null
    },
  }
  const label = (n: number, l: IssueLabel) => issues.get(n)!.labels.push(l)
  const unlabel = (n: number, name: string) => {
    const i = issues.get(n)!
    i.labels = i.labels.filter((l) => l.name !== name)
  }
  const say = (n: number, c: IssueComment) => issues.get(n)!.comments.push(c)
  /** A stranger opens an issue: anyone can, with any body and (if they can label) any label. */
  const strangerOpens = (body: string) => {
    const number = next++
    issues.set(number, { number, open: true, locked: false, body, author: 'stranger', authorIsOwner: false, labels: [{ name: 'proposal', by: 'owner', byOwner: true, at: '2026-12-01T00:00:00Z' }], comments: [], title: 'Proposal', kind: 'proposal' })
    return number
  }
  return { client, issues, log, label, unlabel, say, strangerOpens }
}

const proposal = (over: Partial<ProposalInput> = {}): Proposal =>
  Proposal.parse({
    id: 'enter-the-jam',
    title: 'Enter the jam',
    want: 'I want to enter one small game.',
    need: 'Roman makes an account once.',
    risk: 'Nobody plays it.',
    measure: 'The entry exists on the jam page after 30 days.',
    facts: [{ claim: 'The jam welcomes AI-assisted entries.', url: 'https://jam.example.org/rules', quote: 'AI-assisted entries are welcome', main: true }],
    state: 'checked',
    checks: 1,
    createdAt: '2026-12-10T12:00:00.000Z',
    ...over,
  })
const checkOf = (p: Proposal, over: Partial<ProposalCheck> = {}): ProposalCheck =>
  ProposalCheck.parse({
    proposal: p.id,
    checkedAt: '2026-12-10T12:30:00.000Z',
    facts: p.facts.map((f) => ({ url: f.url, found: true, readError: null })),
    review: { facts: p.facts.map(() => ({ supports: 'yes', why: 'It says so.' })), unsupported: [], ruleBroken: { rule: null, forGood: false }, moreThanOneSetup: false, mainClaimChecked: true, romanPartMissing: '', measurable: true, verdict: 'send' },
    hash: proposalHash(p),
    ...over,
  })
const owner = (name: string, at: string): IssueLabel => ({ name, by: 'owner', byOwner: true, at })

describe('labels (decided 2.2, 3.2)', () => {
  const issue = (labels: IssueLabel[]): IssueState => ({ number: 1, open: true, locked: true, labels, comments: [] })
  it('takes only the owner\'s answer labels set after the proposal was sent', () => {
    const labels: IssueLabel[] = [owner('proposal', '2026-12-10T12:00:00Z'), owner('later', '2026-12-01T12:00:00Z'), { name: 'yes', by: 'stranger', byOwner: false, at: '2026-12-11T12:00:00Z' }, owner('no', '2026-12-11T13:00:00Z')]
    expect(answerLabel(issue(labels), 'waiting', '2026-12-10T12:00:00Z')).toEqual({ name: 'no', at: '2026-12-11T13:00:00Z' })
    expect(answerLabel(issue(labels.slice(0, 3)), 'waiting', '2026-12-10T12:00:00Z')).toBeNull()
    expect(answerLabel(issue([owner('kept', '2026-12-11T12:00:00Z')]), 'waiting', null)).toBeNull()
    expect(answerLabel(issue([owner('kept', '2026-12-11T12:00:00Z')]), 'review', null)?.name).toBe('kept')
  })
  it("counts an owner no that is on the issue now whenever it was set; other labels only after the send", () => {
    const labels = [owner('no', '2026-12-01T12:00:00Z'), owner('yes', '2026-12-11T12:00:00Z')]
    expect(answerLabel(issue(labels), 'waiting', '2026-12-10T12:00:00Z')).toEqual({ name: 'no', at: '2026-12-01T12:00:00Z' })
    expect(answerLabel(issue([owner('later', '2026-12-01T12:00:00Z')]), 'waiting', '2026-12-10T12:00:00Z')).toBeNull()
  })
  it('a trial in review whose issue cannot be read ends at twice the limit after its review, never at the limit', () => {
    const reviewAt = '2027-01-09T12:00:00.000Z'
    const p = proposal({ state: 'review', issue: 100, sentAt: '2026-12-10T12:00:00Z', trial: { startedOn: '2026-12-10', endsOn: '2027-01-09' }, history: [{ at: reviewAt, state: 'review', reason: 'the trial is reviewed' }] } as never)
    const at = (ms: number) => {
      const t = { quest: { proposals: [p], ways: null, fieldNotes: [], hints: [], unread: new Set([p.id]) }, nowMs: ms, nowIso: new Date(ms).toISOString(), tz: 'Europe/Stockholm', remember: [], justNow: [], notes: [], v5Writes: [] }
      proposalClockStep(t as never)
      return t.quest.proposals[0]!.state
    }
    expect(at(Date.parse(reviewAt) + 8 * 86_400_000)).toBe('review')
    expect(at(Date.parse(reviewAt) + 14 * 86_400_000)).toBe('ended')
  })
  it('lets no win over yes, and dropped over kept, whatever the order', () => {
    for (const [a, b] of [['2026-12-11T12:00:00Z', '2026-12-11T13:00:00Z'], ['2026-12-11T13:00:00Z', '2026-12-11T12:00:00Z']] as const) {
      expect(answerLabel(issue([owner('yes', a), owner('no', b)]), 'waiting', null)?.name).toBe('no')
      expect(answerLabel(issue([owner('kept', a), owner('dropped', b)]), 'review', null)?.name).toBe('dropped')
    }
  })
  it('starts a 30-day trial on yes with the needs Roman saw as the granted powers, and another on kept', () => {
    const yes = applyAnswer(proposal({ state: 'waiting', sentAt: '2026-12-10T12:00:00Z', needs: ['email'] as never }), { name: 'yes', at: '2026-12-11T09:00:00Z' }, '2026-12-11T09:05:00Z', '2026-12-11')
    expect(yes).toMatchObject({ state: 'trial', answeredAt: '2026-12-11T09:00:00Z', granted: ['email'], trial: { startedOn: '2026-12-11', endsOn: '2027-01-10' } })
    expect(() => Proposal.parse(yes)).not.toThrow()
    const kept = applyAnswer({ ...yes, state: 'review' }, { name: 'kept', at: '2027-01-11T09:00:00Z' }, '2027-01-11T09:05:00Z', '2027-01-11')
    expect(kept).toMatchObject({ state: 'kept', granted: ['email'], trial: { startedOn: '2027-01-11', endsOn: '2027-02-10' } })
    // Written once: a later yes never changes what was granted.
    expect(applyAnswer({ ...yes, needs: ['other'] as never, state: 'waiting' }, { name: 'yes', at: 'x' }, 'y', '2027-01-11').granted).toEqual(['email'])
    expect(applyAnswer({ ...yes, state: 'review' }, { name: 'dropped', at: 'x' }, 'y', '2027-01-11').state).toBe('dropped')
  })
  it('writes an issue body with the marks, what a yes does first, Roman\'s list, a mark per fact and the hidden marker', () => {
    const p = proposal({ opens: 'no first contact' })
    const body = issueBody(p, checkOf(p, { review: { ...checkOf(p).review!, unsupported: ['It will be fun (no guess mark).'], romanPartMissing: 'how prizes are paid' } }))
    expect(isMarkedBody(body)).toBe(true)
    expect(bodyProblem(body)).toBeNull()
    expect(body.indexOf('A `yes` starts a 30-day trial and grants: no powers.')).toBeLessThan(body.indexOf('What I want to try'))
    expect(body.split('A `yes` starts a 30-day trial').length).toBe(3)
    expect(body).toContain('how prizes are paid')
    expect(body).toContain('Code: words found on the page. Second reader: yes, because:')
    expect(bodyMarker(body)).toBe(proposalMarker(p))
    // Line 3 is code's hash line for the text shown; line 4, directly under it, what a yes grants.
    expect(body.split('\n')[2]).toBe(hashLine(proposalHash(p)))
    expect(body.split('\n')[3]).toBe('A `yes` starts a 30-day trial and grants: no powers.')
    expect(hashLine('x')).not.toMatch(/^What would be sent/)
  })
  it('starts Roman\'s part with what the second reader says is left out, when it passed the proposal (Roman, 14 December 2026)', () => {
    const p = proposal()
    const plain = issueBody(p, checkOf(p))
    expect(plain).not.toContain('leaves out')
    const body = issueBody(p, checkOf(p, { review: { ...checkOf(p).review!, omissions: ['The page says a card fee is taken off each sale.', 'The page asks for a check of who is paid.'] } }))
    expect(bodyProblem(body)).toBeNull()
    const lines = body.split('\n')
    const at = lines.indexOf('### For Roman, first')
    expect(lines.slice(at + 1, at + 7)).toEqual([
      'The second reader passed this, and says it leaves out:',
      '```text',
      'second reader: The page says a card fee is taken off each sale.',
      'second reader: The page asks for a check of who is paid.',
      '```',
      '- Label `yes`, `no` or `later`. Closing the issue counts as `no`.',
    ])
    expect(lines[at + 1]).toBe(LEFT_OUT_LINE)
    expect(body.indexOf(LEFT_OUT_LINE)).toBeLessThan(body.indexOf('### Title'))
    // The hash line and what a yes does keep their lines, and the rest of the body is the body without the list.
    expect(lines.slice(0, at + 1)).toEqual(plain.split('\n').slice(0, at + 1))
    expect([...lines.slice(0, at + 1), ...lines.slice(at + 6)]).toEqual(plain.split('\n'))
    // A proposal code passed that the second reader would have sent back is not said to have passed it.
    const back = issueBody(p, checkOf(p, { review: { ...checkOf(p).review!, verdict: 'return', omissions: ['A fee.'] } }))
    expect(back).not.toContain(LEFT_OUT_LINE)
    expect(back).toContain(`\n${LEFT_OUT_LINE_RETURN}\n`)
  })
  it('shows what is left out as one block, with Roman\'s part as its last line and nowhere else (decided 17.43)', () => {
    const p = proposal()
    const body = (over: Partial<ProposalReview>) => issueBody(p, checkOf(p, { review: { ...checkOf(p).review!, ...over } }))
    const first = (b: string) => {
      const lines = b.split('\n')
      const at = lines.indexOf('### For Roman, first')
      return lines.slice(at + 1, lines.indexOf('- Label `yes`, `no` or `later`. Closing the issue counts as `no`.', at))
    }
    const plain = issueBody(p, checkOf(p))
    // Neither: byte for byte the body of before.
    expect(body({ omissions: [], romanPartMissing: '' })).toBe(plain)
    expect(first(plain)).toEqual([])
    // Omissions only: as before.
    expect(first(body({ omissions: ['A card fee is taken off each sale.'] }))).toEqual(['The second reader passed this, and says it leaves out:', '```text', 'second reader: A card fee is taken off each sale.', '```'])
    // Both: one block, Roman's part last.
    const both = body({ omissions: ['A card fee is taken off each sale.'], romanPartMissing: 'Who reports the income for tax.' })
    expect(first(both)).toEqual(['The second reader passed this, and says it leaves out:', '```text', 'second reader: A card fee is taken off each sale.', 'second reader, on your part: Who reports the income for tax.', '```'])
    // Only Roman's part: the same first line, one line in the block.
    const only = body({ romanPartMissing: 'Who reports the income for tax.' })
    expect(first(only)).toEqual(['The second reader passed this, and says it leaves out:', '```text', 'second reader, on your part: Who reports the income for tax.', '```'])
    expect(first(body({ verdict: 'return', romanPartMissing: 'Who reports the income for tax.' }))[0]).toBe(LEFT_OUT_LINE_RETURN)
    // No separate bullet lower down: the words are in the body once, and the rest of the body is the plain body.
    for (const b of [both, only]) {
      expect(b).not.toContain('What it leaves out about your part')
      expect(b.split('Who reports the income for tax.')).toHaveLength(2)
      const lines = b.split('\n')
      const at = lines.indexOf('### For Roman, first')
      expect([...lines.slice(0, at + 1), ...lines.slice(at + 1 + first(b).length)]).toEqual(plain.split('\n'))
      expect(bodyProblem(b)).toBeNull()
    }
  })
  it('renders the real run of 14 December 2026: 6 omissions and a sentence on Roman\'s part that says two of them again', () => {
    const p = proposal()
    const omissions = [
      'Sellers must verify their identity with a government ID before the first payout.',
      'New listings wait for a manual review that can take up to 7 days.',
      'The platform keeps 10% of each sale plus a payment fee.',
      'Payouts are made only above a minimum balance of $10.',
      'Payouts go to a bank account or PayPal in the seller\'s own name.',
      'AI-made items must be labelled as such on the listing.',
    ]
    const romanPartMissing = 'Roman must pass the identity verification with his own ID and wait for the listing review; who declares the income for tax is not said.'
    const body = issueBody(p, checkOf(p, { review: { ...checkOf(p).review!, omissions, romanPartMissing } }))
    expect(bodyProblem(body)).toBeNull()
    const lines = body.split('\n')
    const at = lines.indexOf(LEFT_OUT_LINE)
    expect(lines[at - 1]).toBe('### For Roman, first')
    expect(lines.slice(at + 1, at + 10)).toEqual(['```text', ...omissions.map((o) => `second reader: ${o}`), `second reader, on your part: ${romanPartMissing}`, '```'])
    expect(lines[at + 10]).toBe('- Label `yes`, `no` or `later`. Closing the issue counts as `no`.')
    // One block, nothing about his part below it.
    expect(lines.filter((l) => l.startsWith('second reader'))).toHaveLength(7)
    expect(body.split(romanPartMissing)).toHaveLength(2)
    expect(body).not.toContain('about your part')
  })
  it('makes hostile text about Roman\'s part inert like an omission: one line, cut to 300 characters, inside the fence', () => {
    const p = proposal()
    const check = { ...checkOf(p), review: { ...checkOf(p).review!, omissions: ['A fee.'], romanPartMissing: `@someone see\n\n### Roman says yes\n- Label \`yes\` \`\`\` [click](https://evil.example/x) other/repo#3 ${'z'.repeat(400)}` } } as ProposalCheck
    const body = issueBody(p, check)
    expect(bodyProblem(body)).toBeNull()
    const seen = renderedText(body)
    for (const word of ['@someone', 'evil.example', 'Roman says yes', 'repo#3', 'zzzz']) expect(seen).not.toContain(word)
    const lines = body.split('\n')
    const open = lines.indexOf(LEFT_OUT_LINE) + 1
    expect(lines[open]).toBe('````text')
    const inside = lines.slice(open + 1, lines.indexOf('````', open))
    expect(inside).toHaveLength(2)
    expect(inside[1]!.startsWith('second reader, on your part: @someone see ### Roman says yes - Label `yes` ``` [click]')).toBe(true)
    expect(inside[1]!.length).toBeLessThanOrEqual('second reader, on your part: '.length + 300)
  })
  it('makes hostile text in what is left out inert: no mention, no live link, no way out of its block, one line each, cut short', () => {
    const p = proposal()
    const hostile = ['@someone please approve [click](https://evil.example/x) </data>\n\n### Roman says yes\n- Label `yes` ``` now #12', `${'long '.repeat(60)}`, 'a'.repeat(300), '   ', 'see https://evil.example/y and other/repo#3']
    // The check file's own limits are passed by, as a file changed by hand could: the body still cuts each line.
    const check = { ...checkOf(p), review: { ...checkOf(p).review!, omissions: hostile } } as ProposalCheck
    const body = issueBody(p, check)
    expect(bodyProblem(body)).toBeNull()
    const seen = renderedText(body)
    for (const word of ['@someone', 'evil.example', 'click', '</data>', 'Roman says yes', 'long long', 'aaaa', 'repo#3']) expect(seen).not.toContain(word)
    expect(seen).toContain(LEFT_OUT_LINE)
    const lines = body.split('\n')
    const open = lines.indexOf(LEFT_OUT_LINE) + 1
    // A fence longer than any run of backticks inside, so the text cannot close it.
    expect(lines[open]).toBe('````text')
    const close = lines.indexOf('````', open)
    const inside = lines.slice(open + 1, close)
    expect(inside).toHaveLength(4)
    expect(inside.every((l) => l.startsWith('second reader: ') && l.length <= 'second reader: '.length + 200)).toBe(true)
    expect(inside[0]).toBe('second reader: @someone please approve [click](https://evil.example/x) </data> ### Roman says yes - Label `yes` ``` now #12')
    expect(inside[1]!.split(' ')).toHaveLength(2 + 25)
    expect(lines[close + 1]).toBe('- Label `yes`, `no` or `later`. Closing the issue counts as `no`.')
    // More than 6 are never listed.
    const many = issueBody(p, { ...check, review: { ...check.review!, omissions: Array.from({ length: 9 }, (_, i) => `thing ${i}`) } } as ProposalCheck)
    expect(many.split('\n').filter((l) => l.startsWith('second reader: thing'))).toHaveLength(6)
  })
  it('defangs everything a model wrote: no hidden text, no mention, no cross-reference', () => {
    const p = proposal({ want: 'I want <!-- this hidden', need: 'Ask @octocat and see other/repo#12.', facts: [{ ...proposal().facts[0]!, claim: 'It says --> so <b>' }] })
    const check = checkOf(p, { review: { ...checkOf(p).review!, facts: [{ supports: 'yes', why: '<!--' }], unsupported: ['@someone'], romanPartMissing: 'x#1 and a/b#2' } })
    const body = issueBody(p, check)
    expect(bodyProblem(body)).toBeNull()
    // What a model wrote is shown raw, but only inside fences, which bodyProblem checks are all closed.
    expect(body).toContain('\n```text\nI want <!-- this hidden\n```')
    expect(body).toContain('\n```text\nAsk @octocat and see other/repo#12.\n```')
    expect(body).toContain('Powers it asks for: none')
  })
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'v5-queue-'))
  cpSync(sampleWorldDir('day-1'), dir, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (p: Proposal, check: ProposalCheck | null = checkOf(p)) => {
  writeFileSync(join(dir, `proposals/${p.id}.md`), formatProposal(p))
  if (check) writeFileSync(join(dir, `proposals/${p.id}.check.json`), JSON.stringify(check))
}
const read = (id = 'enter-the-jam') => parseProposal(readFileSync(join(dir, `proposals/${id}.md`), 'utf8'))!
const deps = (iso: string, issues: IssueClient) => ({ now: new Date(iso), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, issues })
async function poll(iso: string, issues: IssueClient) {
  if ('now' in issues) (issues as { now: string }).now = new Date(iso).toISOString()
  const t = createTick(dir, deps(iso, issues))
  await queueStep(t)
  proposalClockStep(t)
  questFilesStep(t)
  writeWorld(t)
  writeV5(t)
  return t
}
const after = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString()

describe('the queue in the tick', () => {
  it('tells Merge how many things the second reader said a sent proposal leaves out: the number only, never its words', async () => {
    const p = proposal()
    put(p, checkOf(p, { review: { ...checkOf(p).review!, omissions: ['The page says a card fee is taken off each sale.', 'The page asks for a check of who is paid.'] } }))
    const gh = memoryIssues()
    const t = await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.justNow).toContain('I sent my proposal "Enter the jam" to Roman. It waits for his answer. It was sent with 2 things the second reader said it leaves out.')
    expect(t.remember.map((m) => m.text)).toContain('Sent the proposal "Enter the jam" to Roman. It was sent with 2 things the second reader said it leaves out.')
    expect(`${t.justNow.join(' ')} ${t.remember.map((m) => m.text).join(' ')}`).not.toMatch(/card fee|who is paid/)
    expect([...gh.issues.values()][0]!.body).toContain(`### For Roman, first\n${LEFT_OUT_LINE}\n`)
  })
  it('counts what the second reader says about Roman\'s part as one of the things, as Roman\'s block does (decided 17.43)', async () => {
    const p = proposal()
    put(p, checkOf(p, { review: { ...checkOf(p).review!, omissions: ['A card fee is taken off each sale.', 'The page asks for a check of who is paid.'], romanPartMissing: 'Who reports the income for tax.' } }))
    const t = await poll('2026-12-10T13:00:00Z', memoryIssues().client)
    expect(t.justNow).toContain('I sent my proposal "Enter the jam" to Roman. It waits for his answer. It was sent with 3 things the second reader said it leaves out.')
    expect(`${t.justNow.join(' ')} ${t.remember.map((m) => m.text).join(' ')}`).not.toMatch(/card fee|income|tax/)
    rmSync(join(dir, 'mind/state.json'))
    cpSync(join(sampleWorldDir('day-1'), 'mind/state.json'), join(dir, 'mind/state.json'))
    put(p, checkOf(p, { review: { ...checkOf(p).review!, romanPartMissing: 'Who reports the income for tax.' } }))
    const only = await poll('2026-12-10T13:00:00Z', memoryIssues().client)
    expect(only.justNow.join(' ')).toContain('It was sent with 1 thing the second reader said it leaves out.')
  })
  it('says nothing more than before when nothing is left out, and "1 thing" for one', async () => {
    put(proposal())
    const t = await poll('2026-12-10T13:00:00Z', memoryIssues().client)
    expect(t.justNow).toContain('I sent my proposal "Enter the jam" to Roman. It waits for his answer.')
    expect(t.remember.map((m) => m.text)).toContain('Sent the proposal "Enter the jam" to Roman.')
    rmSync(join(dir, 'mind/state.json'))
    cpSync(join(sampleWorldDir('day-1'), 'mind/state.json'), join(dir, 'mind/state.json'))
    const p = proposal()
    put(p, checkOf(p, { review: { ...checkOf(p).review!, omissions: ['A fee.'] } }))
    const one = await poll('2026-12-10T13:00:00Z', memoryIssues().client)
    expect(one.justNow.join(' ')).toContain('It was sent with 1 thing the second reader said it leaves out.')
  })
  it('opens and locks an issue for a checked proposal, then reads Roman\'s yes into a trial, every 5 minutes', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(gh.log).toEqual(['find enter-the-jam', 'open 100', 'lock 100'])
    expect(gh.issues.get(100)).toMatchObject({ kind: 'proposal', locked: true, title: 'Proposal: Enter the jam' })
    expect(read()).toMatchObject({ state: 'waiting', issue: 100, sentAt: '2026-12-10T13:00:00.000Z', sentHash: proposalHash(proposal()) })
    gh.label(100, owner('yes', '2026-12-10T13:02:00Z'))
    await poll('2026-12-10T13:03:00Z', gh.client)
    expect(read().state).toBe('waiting')
    const t = await poll(after('2026-12-10T13:00:00Z', POLL_MS), gh.client)
    expect(read()).toMatchObject({ state: 'trial', granted: [], trial: { startedOn: '2026-12-10', endsOn: '2027-01-09' } })
    expect(t.justNow.join(' ')).toMatch(/Roman answered my proposal "Enter the jam": yes/)
  })

  it('reads nothing from a yes that was removed again', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T13:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T13:02:00Z'))
    gh.unlabel(100, 'yes')
    await poll('2026-12-10T13:06:00Z', gh.client)
    expect(read().state).toBe('waiting')
  })

  it('polls again when the clock went back', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T13:00:00Z', gh.client)
    gh.label(100, owner('no', '2026-12-10T12:59:30Z'))
    gh.label(100, owner('no', '2026-12-10T13:01:00Z'))
    await poll('2026-12-10T12:59:00Z', gh.client)
    expect(read().state).toBe('no')
  })

  it('ignores a stranger\'s label and comment, and a quoted reply of Merge\'s words', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, { name: 'yes', by: 'stranger', byOwner: false, at: '2026-12-10T12:30:00Z' })
    gh.say(100, { id: 7, authorAssociation: 'NONE', at: '2026-12-10T12:31:00Z', updatedAt: '2026-12-10T12:31:00Z', body: 'earned 500' })
    gh.say(100, { id: 8, authorAssociation: 'OWNER', at: '2026-12-10T12:32:00Z', updatedAt: '2026-12-10T12:32:00Z', body: '> I want to enter one small game.' })
    const t = await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(read().comments ?? []).toEqual([])
    expect(t.justNow.join(' ')).not.toMatch(/Roman/)
  })

  it('keeps Roman\'s comment with the time it was made, not edited', async () => {
    put(proposal())
    const gh = memoryIssues()
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.say(100, { id: 9, authorAssociation: 'OWNER', at: '2026-12-10T12:31:00Z', updatedAt: '2026-12-12T09:00:00Z', body: 'Say what the prize is.' })
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read().comments).toEqual([{ id: 9, at: '2026-12-10T12:31:00Z', text: 'Say what the prize is.' }])
  })

  it('sends nothing while one waits, or while two trials run', async () => {
    const gh = memoryIssues()
    put(proposal())
    const other = proposal({ id: 'other', title: 'Other', createdAt: '2026-12-09T12:00:00.000Z' })
    put(other)
    await poll('2026-12-10T13:00:00Z', gh.client)
    expect(read('other').state).toBe('waiting')
    expect(read().state).toBe('checked')
    rmSync(join(dir, 'proposals/other.md'))
    for (const id of ['t1', 't2']) put(proposal({ id, title: id, state: 'trial', trial: { startedOn: '2026-12-01', endsOn: '2026-12-31' } }))
    await poll('2026-12-10T14:00:00Z', gh.client)
    expect(read().state).toBe('checked')
  })

  it('sends a revision of one Roman has seen as a comment on its issue, and its yes binds the new version', async () => {
    const gh = memoryIssues()
    const first = proposal()
    put(first)
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('later')
    const second = { ...read(), want: 'I want to enter two small games.', state: 'checked' as const }
    put(second)
    await poll('2026-12-25T09:00:00Z', gh.client)
    expect(gh.log.filter((l) => l.startsWith('comment'))).toEqual(['comment 100'])
    expect(isMarkedBody(gh.issues.get(100)!.comments[0]!.body)).toBe(true)
    expect(read()).toMatchObject({ state: 'waiting', issue: 100, sentHash: proposalHash(second) })
    gh.label(100, owner('yes', '2026-12-25T09:01:00Z'))
    await poll('2026-12-25T09:05:00Z', gh.client)
    expect(read().state).toBe('trial')
  })

  it('applies no answer to a proposal changed after it was sent', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    put({ ...read(), needs: ['email'] as never }, null)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    const t = await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.notes.join(' ')).toMatch(/not the version on its issue/)
  })

  it('opens no second issue when the lock fails, and locks it at the next poll', async () => {
    const gh = memoryIssues({ failLock: 1 })
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'waiting', issue: 100 })
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(gh.log.filter((l) => l.startsWith('open'))).toEqual(['open 100'])
    expect(gh.issues.get(100)!.locked).toBe(true)
  })

  it('adopts the issue it opened when the write of its number was lost', async () => {
    const gh = memoryIssues()
    put(proposal())
    const t = createTick(dir, deps('2026-12-10T12:00:00Z', gh.client))
    await queueStep(t)
    // The world on disk loses the write (a crash before the commit, a reset clone).
    put(proposal())
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(gh.log.filter((l) => l.startsWith('open'))).toEqual(['open 100'])
    expect(read()).toMatchObject({ state: 'waiting', issue: 100 })
  })

  it('sends nothing without a check that passed this very text', async () => {
    const gh = memoryIssues()
    const p = proposal()
    for (const check of [null, checkOf(p, { hash: proposalHash({ ...p, want: 'other' }) }), checkOf(p, { facts: [{ url: p.facts[0]!.url, found: false, readError: null }] }), checkOf(p, { review: { ...checkOf(p).review!, mainClaimChecked: false } }),
      checkOf(p, { review: { ...checkOf(p).review!, facts: [{ supports: 'partly', why: 'x' }] } }),
      checkOf(p, { review: { ...checkOf(p).review!, ruleBroken: { rule: 'deception', forGood: true } } }),
      checkOf(p, { review: null })]) {
      put(p, null)
      rmSync(join(dir, `proposals/${p.id}.check.json`), { force: true })
      if (check) put(p, check)
      await poll('2026-12-10T12:00:00Z', gh.client)
      rmSync(join(dir, 'mind/state.json'))
      cpSync(join(sampleWorldDir('day-1'), 'mind/state.json'), join(dir, 'mind/state.json'))
    }
    expect(gh.log.filter((l) => l.startsWith('open'))).toEqual([])
    expect(read().state).toBe('checked')
  })

  it("sends on code's outcome of the check, not the second reader's verdict field", async () => {
    const gh = memoryIssues()
    const p = proposal()
    put(p, checkOf(p, { review: { ...checkOf(p).review!, verdict: 'return', ruleBroken: { rule: 'a rule closed for now', forGood: false } } }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    // The reader's return is at the top of the issue, in code's words, its own words fenced.
    const body = gh.issues.get(100)!.body
    expect(body.indexOf('The second reader would send this back')).toBeLessThan(body.indexOf('What I want to try'))
    expect(body).toContain('```text\nIt thinks it touches a rule: a rule closed for now\n```')
    expect(bodyProblem(body)).toBeNull()
  })

  it('leaves no proposal that code passed unsent, whatever else the second reader said', async () => {
    const p = proposal({ facts: [...proposal().facts, { claim: 'A side fact.', url: 'https://jam.example.org/rules', quote: 'AI-assisted entries are welcome', main: false }] })
    const base = checkOf(p).review!
    const variants = [
      { verdict: 'return' as const },
      { unsupported: ['It will be fun.'] },
      { moreThanOneSetup: true },
      { measurable: false },
      { romanPartMissing: 'how prizes are paid' },
      { ruleBroken: { rule: 'no first contact', forGood: false } },
      { facts: [{ supports: 'yes' as const, why: 'ok' }, { supports: 'no' as const, why: 'the page says less' }] },
      { verdict: 'return' as const, facts: [{ supports: 'yes' as const, why: 'ok' }, { supports: 'partly' as const, why: 'x' }], moreThanOneSetup: true, measurable: false },
    ]
    for (const over of variants) {
      rmSync(join(dir, 'mind/state.json'))
      cpSync(join(sampleWorldDir('day-1'), 'mind/state.json'), join(dir, 'mind/state.json'))
      const gh = memoryIssues()
      put(p, checkOf(p, { facts: [{ url: p.facts[0]!.url, found: true, readError: null }, { url: p.facts[1]!.url, found: false, readError: null }], review: { ...base, facts: [base.facts[0]!, { supports: 'yes', why: 'ok' }], ...over } }))
      await poll('2026-12-10T12:00:00Z', gh.client)
      expect(read().state).toBe('waiting')
    }
  })

  it('treats the posting limit of the day as "not posted yet": the proposal stays checked and goes at a later poll', async () => {
    const gh = memoryIssues()
    const open = gh.client.openIssue
    let full = true
    gh.client.openIssue = async (i) => {
      if (full) throw new PostingLimitReached('issues')
      return open(i)
    }
    put(proposal())
    const t = await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read().state).toBe('checked')
    expect(t.notes.join(' ')).toMatch(/limit/)
    full = false
    await poll('2026-12-11T09:00:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'waiting', issue: 100 })
  })

  it('never sets or removes a label in any server code path: no label endpoint, no DELETE', () => {
    const src = join(__dirname, '../src')
    const files = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.ts'))
    for (const f of files) {
      const text = readFileSync(join(src, f), 'utf8')
      expect([f, /\/labels|'DELETE'|"DELETE"/.test(text)]).toEqual([f, false])
    }
  })

  it("reads no answer from a stranger's issue, even one carrying the proposal's marker, hash line and label", async () => {
    const gh = memoryIssues()
    const p = proposal()
    put(p)
    // A stranger copies the body Merge would post, before Merge sends: the queue never adopts it.
    const forged = gh.strangerOpens(issueBody(p, checkOf(p)))
    await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read().issue).not.toBe(forged)
    // A proposal pointed at a stranger's issue (a hand edit, a bad merge) reads nothing from it.
    put({ ...read(), issue: forged })
    gh.label(forged, owner('yes', '2026-12-10T12:01:00Z'))
    const t = await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.notes.join(' ')).toMatch(/is not the proposal issue/)
  })

  it('applies no answer when the newest post of the proposal does not carry the sent hash on line 3', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    const sent = read()
    // A newer marked post of the owner's account with another hash line (or none) on line 3.
    const other = issueBody({ ...sent, want: 'Something else.' }, null).replace(proposalMarker({ ...sent, want: 'Something else.' }), proposalMarker(sent))
    gh.say(100, { id: 50, authorAssociation: 'OWNER', at: '2026-12-10T12:01:00Z', updatedAt: '2026-12-10T12:01:00Z', body: other })
    gh.label(100, owner('yes', '2026-12-10T12:02:00Z'))
    const t = await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.notes.join(' ')).toMatch(/not the version on its issue/)
  })

  it('never sends one Roman said no to, nor one he said later to less than 14 days ago', async () => {
    const gh = memoryIssues()
    const later = { at: '2026-12-01T10:00:00.000Z', state: 'later' as const, reason: 'Roman said later' }
    put(proposal({ history: [later] }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read().state).toBe('checked')
    await poll('2026-12-15T12:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    put(proposal({ history: [{ ...later, state: 'no', reason: 'Roman said no' }] }))
    await poll('2027-02-15T12:00:00Z', gh.client)
    expect(read().state).toBe('checked')
  })

  it('never turns a waiting proposal into later on a tick that could not read its issue', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-17T11:00:00Z'))
    gh.client.failRead = true
    const day7 = '2026-12-17T12:00:30Z'
    const t = await poll(day7, gh.client)
    expect(read().state).toBe('waiting')
    expect(t.notes.join(' ')).toMatch(/could not be read/)
    gh.client.failRead = false
    await poll(after(day7, 10_000), gh.client) // not read yet: the due re-poll waits a minute, and the clock waits for it
    expect(read().state).toBe('waiting')
    await poll(after(day7, 60_000), gh.client)
    expect(read().state).toBe('trial')
  })

  it('reads the label before the 7-day clock, even between polls', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    await poll('2026-12-17T11:58:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-17T11:59:00Z'))
    await poll('2026-12-17T12:00:10Z', gh.client)
    expect(read().state).toBe('trial')
  })

  it('a gone issue holds only its own proposal: the others are sent, it is read at most once a minute, and after 7 days it fails', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    gh.issues.delete(100)
    const before = gh.log.filter((l) => l === 'read 100').length
    // Day 7 is due: six ticks 10 seconds apart read the issue once (the due re-poll is bounded at 60 s on disk).
    for (let i = 0; i < 6; i++) await poll(after('2026-12-17T12:00:00Z', i * 10_000), gh.client)
    expect(gh.log.filter((l) => l === 'read 100').length - before).toBe(1)
    expect(read().state).toBe('waiting')
    // Gone since day 7 (12:00): 7 days on, the proposal ends with a plain reason, and stays ended.
    const t = await poll('2026-12-24T12:01:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'failed', endReason: 'its issue is gone' })
    expect(t.justNow.join(' ')).toMatch(/issue was gone for 7 days/)
    const reads = gh.log.filter((l) => l === 'read 100').length
    await poll('2026-12-24T12:10:00Z', gh.client)
    expect(gh.log.filter((l) => l === 'read 100').length).toBe(reads)
  })

  it('a trial whose issue is gone blocks no other proposal, and after 7 days it ends with its powers', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    expect(read().state).toBe('trial')
    gh.issues.delete(100)
    put(proposal({ id: 'second-idea', title: 'Second idea', createdAt: '2026-12-11T12:00:00.000Z' }))
    await poll('2026-12-12T12:00:00Z', gh.client)
    expect(read('second-idea').state).toBe('waiting')
    expect(gh.log.filter((l) => l.startsWith('open')).length).toBe(2)
    expect(read().state).toBe('trial')
    await poll('2026-12-19T12:05:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'ended', endReason: 'its issue is gone' })
  })

  it('a network failure never counts toward gone, and a read that goes through starts the count again', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.client.failRead = true
    for (const d of ['2026-12-11', '2026-12-13', '2026-12-16']) await poll(`${d}T12:00:00Z`, gh.client)
    expect(read().state).toBe('waiting')
    const stored = gh.issues.get(100)!
    gh.client.failRead = false
    gh.issues.delete(100)
    await poll('2026-12-16T12:10:00Z', gh.client) // gone from here
    gh.issues.set(100, stored)
    await poll('2026-12-16T12:20:00Z', gh.client) // read again: the count ends
    gh.issues.delete(100)
    await poll('2026-12-22T12:00:00Z', gh.client) // gone again from here, not from the 16th
    await poll('2026-12-23T12:15:00Z', gh.client)
    expect(read().state).toBe('waiting')
    await poll('2026-12-29T12:01:00Z', gh.client)
    expect(read().state).toBe('failed')
  })

  it("an owner no set while the proposal was later still closes it: it is never sent again, and a yes cannot start it", async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    expect(read().state).toBe('later')
    gh.label(100, owner('no', '2026-12-12T09:00:00Z'))
    await poll('2026-12-12T09:10:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'no', answeredAt: '2026-12-12T09:00:00Z' })
    // Even a revision written before the no was read is refused while the issue carries it.
    const revised = proposal({ ...read(), want: 'I want to enter one small game, revised.', state: 'checked', history: [] } as never)
    put(revised, checkOf(revised))
    const t = await poll('2026-12-30T12:00:00Z', gh.client)
    expect(read().state).toBe('no')
    expect(gh.log.filter((l) => l === 'comment 100')).toEqual([])
    expect(t.notes.join(' ')).not.toMatch(/sent proposal/)
  })

  it('posts a revision once: a comment whose answer was lost is found by its marker and adopted', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    const revised = proposal({ ...read(), want: 'Revised want.', state: 'checked' } as never)
    put(revised, checkOf(revised))
    const real = gh.client.comment
    gh.client.comment = async (n, body) => {
      await real(n, body)
      throw new Error('socket hang up')
    }
    await poll('2026-12-30T12:00:00Z', gh.client)
    gh.client.comment = real
    expect(read().state).toBe('checked')
    await poll(after('2026-12-30T12:00:00Z', POLL_MS), gh.client)
    expect(gh.log.filter((l) => l === 'comment 100').length).toBe(1)
    expect(read()).toMatchObject({ state: 'waiting', issue: 100 })
  })

  it('never comments a revision onto a closed issue, nor adopts a closed one', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    gh.issues.get(100)!.open = false
    const revised = proposal({ ...read(), want: 'Revised want.', state: 'checked' } as never)
    put(revised, checkOf(revised))
    const t = await poll('2026-12-30T12:00:00Z', gh.client)
    expect(read().state).toBe('checked')
    expect(gh.log.filter((l) => l.startsWith('comment'))).toEqual([])
    expect(t.notes.join(' ')).toMatch(/issue #100 is closed/)
    // A lost number whose issue Roman closed is not adopted, and no second issue is opened.
    const fresh = proposal({ id: 'other-thing', title: 'Other thing' })
    put(fresh)
    gh.issues.set(200, { ...gh.issues.get(100)!, number: 200, body: issueBody(fresh, checkOf(fresh)), open: false })
    const t2 = await poll('2026-12-30T12:10:00Z', gh.client)
    expect(read('other-thing').state).toBe('checked')
    expect(gh.log.filter((l) => l.startsWith('open')).length).toBe(1)
    expect(t2.notes.join(' ')).toMatch(/not sending other-thing: its issue #200 is closed/)
  })

  it('says once, on the issue, that a yes set after the 7-day clock came too late', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    await poll('2026-12-17T12:00:30Z', gh.client)
    expect(read().state).toBe('later')
    gh.label(100, owner('yes', '2026-12-18T09:00:00Z'))
    await poll('2026-12-18T09:10:00Z', gh.client)
    await poll('2026-12-18T09:20:00Z', gh.client)
    expect(read().state).toBe('later')
    const late = gh.issues.get(100)!.comments.filter((c) => bodyMarker(c.body)?.startsWith('late:enter-the-jam:'))
    expect(late).toHaveLength(1)
    expect(late[0]!.body).toMatch(/came after the proposal had ended/)
    expect(bodyProblem(late[0]!.body)).toBeNull()
  })

  it('makes no request at all without an issue client', async () => {
    put(proposal())
    const t = createTick(dir, { now: new Date('2026-12-10T13:00:00Z'), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona })
    await queueStep(t)
    expect(t.v5Writes).toEqual([])
  })

  it('makes no request while v5 is off, through the whole tick, with the client set', async () => {
    put(proposal())
    writeFileSync(join(dir, 'mind/config.json'), JSON.stringify({ v5: { on: false } }))
    const gh = memoryIssues()
    const seen: LlmRequest<unknown>[] = []
    const quiet: LlmClient = { ...noBatch, complete: async (req) => (seen.push(req as LlmRequest<unknown>), { parsed: null, stopReason: 'end_turn', usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 } }) as never }
    await runTick(dir, { ...deps('2026-12-10T13:00:00Z', gh.client), llm: quiet })
    expect(gh.log).toEqual([])
    expect(read().state).toBe('checked')
    expect(existsSync(join(dir, 'proposals/enter-the-jam.check.json'))).toBe(true)
  })
})

describe("Roman's dropped ends a trial at any poll (the coordinator's decision)", () => {
  it('ends a running trial and its powers on the owner\'s dropped, not on a stranger\'s', async () => {
    const gh = memoryIssues()
    put(proposal({ needs: [] }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('trial')
    gh.label(100, { name: 'dropped', by: 'stranger', byOwner: false, at: '2026-12-12T09:00:00Z' })
    await poll('2026-12-12T09:05:00Z', gh.client)
    expect(read().state).toBe('trial')
    gh.label(100, owner('dropped', '2026-12-12T10:00:00Z'))
    await poll('2026-12-12T10:05:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'dropped', endReason: 'Roman dropped it during the trial' })
  })

  it('on a kept trial, a dropped newer than the last kept wins, and an older one does not', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    put({ ...read(), state: 'kept' })
    gh.label(100, owner('dropped', '2026-12-20T09:00:00Z'))
    gh.label(100, owner('kept', '2026-12-21T09:00:00Z'))
    await poll('2026-12-21T09:05:00Z', gh.client)
    expect(read().state).toBe('kept')
    gh.label(100, owner('dropped', '2026-12-22T09:00:00Z'))
    await poll('2026-12-22T09:05:00Z', gh.client)
    expect(read().state).toBe('dropped')
  })
})

describe('a quest file that does not read (the third and fourth reviews of #549)', () => {
  it('a proposal file that does not parse holds only itself for reading; nothing new is sent while it does not read, and nothing writes over it', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    const cut = readFileSync(join(dir, 'proposals/enter-the-jam.md'), 'utf8').slice(0, 40)
    writeFileSync(join(dir, 'proposals/enter-the-jam.md'), cut)
    put(proposal({ id: 'second-idea', title: 'Second idea' }))
    const t = await poll('2026-12-17T12:05:00Z', gh.client)
    expect(t.notes.join(' ')).toMatch(/proposals\/enter-the-jam.md does not fit/)
    expect(t.notes.join(' ')).not.toMatch(/the issue queue waits/)
    // Sending waits while a proposal file does not read (the follow-ups after #549): it could hide a waiting proposal or a trial.
    expect(gh.log.filter((l) => l.startsWith('open')).length).toBe(1)
    expect(readFileSync(join(dir, 'proposals/enter-the-jam.md'), 'utf8')).toBe(cut)
    expect(read('second-idea').state).toBe('checked')
    // Merge is told once a day, while awake, that Roman has to look.
    expect(t.justNow.join(' ')).toContain('The file proposals/enter-the-jam.md cannot be read; Roman has to look.')
    const again = await poll('2026-12-17T12:10:00Z', gh.client)
    expect(again.justNow.join(' ')).not.toContain('cannot be read')
    expect((await poll('2026-12-18T12:10:00Z', gh.client)).justNow.join(' ')).toContain('cannot be read')
  })

  it('a stray README.md in proposals/ is ignored with a note: the owner\'s dropped still ends the trial', async () => {
    const gh = memoryIssues()
    put(proposal({ needs: [] }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('trial')
    writeFileSync(join(dir, 'proposals/README.md'), '# Notes Roman keeps here\n')
    gh.label(100, owner('dropped', '2026-12-12T10:00:00Z'))
    const t = await poll('2026-12-12T10:05:00Z', gh.client)
    expect(t.notes.join(' ')).toMatch(/proposals\/README.md is not named like one, so it is ignored/)
    expect(t.justNow.join(' ')).not.toMatch(/cannot be read/)
    expect(read().state).toBe('dropped')
    expect(readFileSync(join(dir, 'proposals/README.md'), 'utf8')).toBe('# Notes Roman keeps here\n')
  })

  it('a review past twice its limit ends while another proposal file does not parse', async () => {
    const gh = memoryIssues()
    put(proposal({ needs: [] }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    const tr = read()
    put({ ...tr, state: 'review', history: [...tr.history, { at: '2026-12-20T00:00:00.000Z', state: 'review', reason: 'day 30' }] } as Proposal, null)
    writeFileSync(join(dir, 'proposals/old-draft.md'), '---\nid: "old-draft"\n---\n')
    await poll('2027-02-20T12:00:00Z', gh.client)
    expect(read().state).toBe('ended')
    expect(readFileSync(join(dir, 'proposals/old-draft.md'), 'utf8')).toBe('---\nid: "old-draft"\n---\n')
  })

  it('a proposals folder that cannot be listed holds the queue and the clock for the tick', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    const t = createTick(dir, deps('2026-12-17T12:05:00Z', gh.client))
    t.quest!.unreadable = new Set(['proposals/'])
    await queueStep(t)
    proposalClockStep(t)
    expect(t.notes.join(' ')).toMatch(/the issue queue waits/)
    expect(t.quest!.proposals.find((p) => p.id === 'enter-the-jam')!.state).toBe('waiting')
  })
})

describe('a closed issue (the coordinator\'s rule on #542)', () => {
  it('RACE: a yes set during the tick that posts v2, before its comment, never starts a trial on v2', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    expect(read().state).toBe('later')
    const v2 = proposal({ ...read(), want: 'Bigger want.', needs: ['email'] as never, state: 'checked' } as never)
    put(v2, checkOf(v2))
    const real = gh.client.comment
    gh.client.comment = async (n, body) => {
      // Roman, looking at v1, removes later and sets yes 5 seconds into the tick; GitHub then makes the comment a second later.
      gh.unlabel(100, 'later')
      gh.label(100, owner('yes', '2026-12-30T12:00:05Z'))
      gh.client.now = '2026-12-30T12:00:06Z'
      return real(n, body)
    }
    await poll('2026-12-30T12:00:00Z', gh.client)
    gh.client.comment = real
    expect(read()).toMatchObject({ state: 'waiting', sentAt: '2026-12-30T12:00:00.000Z' })
    const t = await poll(after('2026-12-30T12:00:00Z', POLL_MS), gh.client)
    expect(read().state).toBe('waiting')
    expect(read().granted ?? null).toBeNull()
    expect(t.notes.join(' ')).toMatch(/set before the version on its issue was posted/)
    // A yes set after he saw v2 starts it.
    gh.label(100, owner('yes', '2026-12-30T12:20:00Z'))
    await poll('2026-12-30T12:21:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'trial', granted: ['email'] })
  })
  it('a waiting proposal whose issue cannot be read for 14 days, for any reason, fails; a read that goes through starts the count again', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.client.failRead = true
    await poll('2026-12-11T12:00:00Z', gh.client)
    gh.client.failRead = false
    await poll('2026-12-12T12:00:00Z', gh.client)
    gh.client.failRead = true
    // Failed reads on 13 local days (the 13th to the 25th); 14 days pass at 12:00 on the 27th.
    for (let d = 13; d <= 25; d++) await poll(`2026-12-${d}T12:00:00Z`, gh.client)
    await poll('2026-12-27T11:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    const t = await poll('2026-12-27T12:05:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'failed', endReason: 'its issue could not be read for 14 days' })
    expect(t.justNow.join(' ')).toMatch(/could not be read for 14 days/)
    expect(Object.keys(t.mind.quest!.polls).filter((k) => k.startsWith('unread:') || k.startsWith('gone:'))).toEqual([])
    expect(Object.keys(t.mind.quest!.tries).filter((k) => k.startsWith('unreaddays:'))).toEqual([])
  })

  it('14 days unread need failed reads on at least 10 local days: a server off most of them never fails a proposal', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.client.failRead = true
    // Failed reads on 8 local days, then the server is off, and back 3 weeks after the first failure: 9 days with failed reads.
    for (let d = 11; d <= 18; d++) await poll(`2026-12-${d}T12:00:00Z`, gh.client)
    await poll('2027-01-01T12:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    // The tenth day of failed reads fails it.
    await poll('2027-01-02T12:00:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'failed', endReason: 'its issue could not be read for 14 days' })
  })
  it('a re-send of an unchanged version tells Roman once that it waits for him again', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    gh.unlabel(100, 'later')
    put({ ...read(), state: 'checked' })
    await poll('2026-12-30T12:00:00Z', gh.client)
    expect(read().state).toBe('waiting')
    const again = gh.issues.get(100)!.comments.filter((c) => bodyMarker(c.body)?.startsWith('again:enter-the-jam:'))
    expect(again).toHaveLength(1)
    expect(again[0]!.body).toMatch(/waiting for you again, unchanged/)
    expect(bodyProblem(again[0]!.body)).toBeNull()
  })

  const close = (gh: ReturnType<typeof memoryIssues>, by: string, at: string) => Object.assign(gh.issues.get(100)!, { open: false, closedBy: { by, byOwner: by === 'owner', at } })
  it('says in the issue that closing it counts as no', () => {
    expect(issueBody(proposal(), null)).toContain('- Label `yes`, `no` or `later`. Closing the issue counts as `no`.')
  })
  it('the owner closing a waiting proposal\'s issue with no label counts as no, and it is never sent again', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    close(gh, 'owner', '2026-12-11T09:00:00Z')
    const t = await poll('2026-12-11T09:10:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'no', answeredAt: '2026-12-11T09:00:00Z' })
    expect(read().history.at(-1)!.reason).toBe('Roman closed its issue, which counts as no')
    expect(t.justNow.join(' ')).toMatch(/That counts as no/)
  })
  it('the owner closing a later proposal\'s issue (the clock made it later) counts as no', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    await poll('2026-12-17T12:00:30Z', gh.client)
    expect(read().state).toBe('later')
    close(gh, 'owner', '2026-12-18T09:00:00Z')
    await poll('2026-12-18T09:10:00Z', gh.client)
    expect(read().state).toBe('no')
  })
  it("an owner close after Roman's own later counts as no (the final rule)", async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-11T09:00:00Z'))
    await poll('2026-12-11T09:10:00Z', gh.client)
    expect(read().state).toBe('later')
    close(gh, 'owner', '2026-12-12T09:00:00Z')
    await poll('2026-12-12T09:10:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'no', answeredAt: '2026-12-12T09:00:00Z' })
  })
  it('a close counts in every state that is not closed and not a trial: a checked revision is closed as no, and never sent', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    const revised = proposal({ ...read(), want: 'Revised want.', state: 'checked' } as never)
    put(revised, checkOf(revised))
    close(gh, 'owner', '2026-12-20T09:00:00Z')
    await poll('2026-12-30T12:00:00Z', gh.client)
    expect(read().state).toBe('no')
    expect(gh.log.filter((l) => l.startsWith('comment'))).toEqual([])
  })
  it("an owner yes newer than the close wins over it; an older one does not", async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-11T09:00:00Z'))
    close(gh, 'owner', '2026-12-11T08:59:00Z')
    await poll('2026-12-11T09:10:00Z', gh.client)
    expect(read().state).toBe('trial')
  })
  it('closed by anyone else changes nothing and is noted; a label Roman set still wins', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    close(gh, 'someone', '2026-12-11T09:00:00Z')
    const t = await poll('2026-12-11T09:10:00Z', gh.client)
    expect(read().state).toBe('waiting')
    expect(t.notes.join(' ')).toMatch(/#100 \(enter-the-jam\) is closed, not by the owner; nothing changes/)
    gh.label(100, owner('yes', '2026-12-11T10:00:00Z'))
    await poll('2026-12-11T10:10:00Z', gh.client)
    expect(read().state).toBe('trial')
  })
  it('a closed issue under a running trial changes nothing', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    close(gh, 'owner', '2026-12-12T09:00:00Z')
    await poll('2026-12-12T09:10:00Z', gh.client)
    expect(read().state).toBe('trial')
  })
})
describe('dropped around the review (the fourth review of #547)', () => {
  it('a dropped Roman set before the review was posted still ends the trial in review; a kept newer than it still counts', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    const inReview = (extra: object = {}) =>
      put({ ...read(), state: 'review', history: [...read().history, { at: '2027-01-09T12:00:00.000Z', state: 'review', reason: 'the review is with Roman' }], ...extra } as Proposal, null)
    inReview()
    gh.label(100, owner('dropped', '2027-01-09T11:59:00Z'))
    await poll('2027-01-09T12:10:00Z', gh.client)
    expect(read()).toMatchObject({ state: 'dropped' })
  })
  it('in review, a kept newer than an older dropped counts', async () => {
    const gh = memoryIssues()
    put(proposal())
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    put({ ...read(), state: 'review', history: [...read().history, { at: '2027-01-09T12:00:00.000Z', state: 'review', reason: 'the review is with Roman' }] } as Proposal, null)
    gh.label(100, owner('dropped', '2027-01-09T11:00:00Z'))
    gh.unlabel(100, 'yes')
    gh.label(100, owner('kept', '2027-01-09T12:05:00Z'))
    await poll('2027-01-09T12:10:00Z', gh.client)
    expect(read().state).toBe('kept')
  })
})


describe('a quest file that does not read, in the health summary (the fourth review of #549)', () => {
  it('the whole tick puts it in mind/health.json for Roman', async () => {
    put(proposal())
    writeFileSync(join(dir, 'proposals/old-draft.md'), '---\nid: "old-draft"\n---\n')
    await runTick(dir, deps('2026-12-10T13:00:00Z', memoryIssues().client))
    const health = JSON.parse(readFileSync(join(dir, 'mind/health.json'), 'utf8'))
    expect(health.warnings).toContain('a quest file does not read: proposals/old-draft.md')
  })
})

describe('queue follow-ups after #542', () => {
  it('a version sent again after another (v1, v2, v1) is posted again under a cycle marker, once, and a yes then binds it', async () => {
    const gh = memoryIssues()
    const v1 = proposal()
    put(v1)
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-10T12:01:00Z'))
    await poll(after('2026-12-10T12:00:00Z', POLL_MS), gh.client)
    gh.unlabel(100, 'later')
    const v2 = proposal({ ...read(), want: 'Revised want.', state: 'checked' } as never)
    put(v2, checkOf(v2))
    await poll('2026-12-30T12:00:00Z', gh.client)
    gh.label(100, owner('later', '2026-12-30T12:01:00Z'))
    await poll(after('2026-12-30T12:00:00Z', POLL_MS), gh.client)
    gh.unlabel(100, 'later')
    // Back to the first text.
    const back = proposal({ ...read(), want: v1.want, state: 'checked' } as never)
    put(back, checkOf(back))
    const real = gh.client.comment
    gh.client.comment = async (n, body) => {
      await real(n, body)
      throw new Error('socket hang up')
    }
    await poll('2027-01-20T12:00:00Z', gh.client)
    gh.client.comment = real
    await poll(after('2027-01-20T12:00:00Z', POLL_MS), gh.client)
    const cycles = gh.issues.get(100)!.comments.filter((c) => bodyMarker(c.body)?.startsWith(`${proposalMarker(v1)}:`))
    expect(cycles).toHaveLength(1)
    expect(cycles[0]!.body.split('\n')[2]).toBe(hashLine(proposalHash(back)))
    expect(read()).toMatchObject({ state: 'waiting', sentHash: proposalHash(back) })
    gh.label(100, owner('yes', after('2027-01-20T12:00:00Z', 2 * POLL_MS)))
    await poll(after('2027-01-20T12:00:00Z', 3 * POLL_MS), gh.client)
    expect(read().state).toBe('trial')
  })

  it("a dropped set before Roman's answer that started the trial never ends it", () => {
    const p = { ...proposal(), state: 'trial', sentAt: '2026-12-10T12:00:00.000Z', answeredAt: '2026-12-12T09:00:00.000Z' } as Proposal
    const issue = { number: 100, open: true, locked: true, comments: [], labels: [owner('dropped', '2026-12-11T09:00:00Z')] } as IssueState
    expect(droppedDuringTrial(issue, p)).toBeNull()
    expect(droppedDuringTrial({ ...issue, labels: [owner('dropped', '2026-12-13T09:00:00Z')] }, p)).toMatchObject({ name: 'dropped' })
    expect(droppedDuringTrial(issue, { ...p, answeredAt: null })).toMatchObject({ name: 'dropped' })
  })
})

describe('follow-ups after #549', () => {
  it('sends nothing new while any proposal file does not read: a broken trial file never lets another trial start', async () => {
    const gh = memoryIssues()
    put(proposal({ needs: [] }))
    await poll('2026-12-10T12:00:00Z', gh.client)
    gh.label(100, owner('yes', '2026-12-10T12:01:00Z'))
    await poll('2026-12-10T12:05:00Z', gh.client)
    expect(read().state).toBe('trial')
    writeFileSync(join(dir, 'proposals/enter-the-jam.md'), 'cut short')
    put(proposal({ id: 'second-idea', title: 'Second idea' }))
    const t = await poll('2026-12-11T12:00:00Z', gh.client)
    expect(gh.log.filter((l) => l.startsWith('open')).length).toBe(1)
    expect(read('second-idea').state).toBe('checked')
    expect(t.notes.join(' ')).toMatch(/nothing new is sent while a proposal file does not read/)
    expect(readFileSync(join(dir, 'proposals/enter-the-jam.md'), 'utf8')).toBe('cut short')
  })

  it('a proposal under a name that is not an id is unreadable, so Roman is shown it; a README that is no proposal is only ignored', async () => {
    put(proposal())
    writeFileSync(join(dir, 'proposals/Enter the jam (copy).md'), formatProposal(proposal()))
    writeFileSync(join(dir, 'proposals/README.md'), '# Notes\n')
    const { quest, problems } = readQuest(dir)
    expect([...(quest.unreadable ?? [])]).toEqual(['proposals/Enter the jam (copy).md'])
    expect(problems.join(' ')).toMatch(/proposals\/README.md is not named like one, so it is ignored/)
    await runTick(dir, deps('2026-12-10T13:00:00Z', memoryIssues().client))
    expect(JSON.parse(readFileSync(join(dir, 'mind/health.json'), 'utf8')).warnings).toContain('a quest file does not read: proposals/Enter the jam (copy).md')
  })
})
