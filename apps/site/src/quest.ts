import { creditKind, dayNumber, localDateIn, monthMoney, PROPOSAL_LIMITS, type Credit, type Hint, type Power, type Way } from '@forkling/schema'
import { win } from './front.ts'
import { rentLine, rentWindow } from './front5.ts'
import { esc } from './md.ts'
import type { SiteProject } from './projects.ts'
import { proposalRows } from './proposals.ts'
import type { QuestData } from './quest-data.ts'
import { stamp, usd } from './stamps.ts'

/**
 * The quest pages (spec v5 7, decided 10.8 and 10.9; Roman's change 4 of 14 December 2026: the quest page is short, and the map of ways
 * and the hints each have a page of their own):
 *   /quest/         the rent (the front page's own window), the trials, the proposals, the powers, and the way to the three below
 *   /quest/ways/    the map of ways, every row with its verdict
 *   /quest/hints/   the owner's hints and the forkling's answers
 *   /quest/ledger/  what was earned and where from, gifts as one total a month, what the month cost and the cap
 * Files only. Every number is one a file holds or a sum of them, and a file that is missing or does not read is said to be so: nothing
 * is shown as zero or as empty because it could not be read. Everything the forkling, the owner or a web page wrote is escaped.
 */

type Add = (rel: string, input: { title: string; active: string; body: string; shell?: 'window' | 'bare'; css?: string }) => void

export interface QuestPagesInput {
  quest: QuestData
  projects: readonly SiteProject[]
  name: string
  owner: string
  timezone: string
  dayOne: string | undefined
  tipUrl: string | null
  nowMs: number
  add: Add
}

/** Which of the quest's pages this build writes. A page that would only say "nothing yet" is not written; the quest page says it in a line. */
export function questPages(q: QuestData): { quest: true; ledger: true; ways: boolean; hints: boolean } {
  return { quest: true, ledger: true, ways: q.ways.state === 'unreadable' || (q.ways.state === 'ok' && q.ways.data.ways.length > 0), hints: q.hints.state === 'unreadable' || (q.hints.state === 'ok' && q.hints.data.length > 0) }
}

// ---- the lines code writes

export const NO_TRIAL_LINE = 'No trial is running.'
export const noProposalLine = (name: string): string => `${name} has not written a proposal yet.`
export const noWaysLine = (name: string): string => `${name} has not written its map of ways yet.`
export const WAYS_UNREADABLE_LINE = 'The map of ways is there and does not read, so nothing of it is shown.'
export const noPowersLine = (name: string): string => `No powers yet. ${name} can read and search, and nothing more.`
/**
 * The engine's test adapter (`apps/mind/src/acts/fake-adapter.ts`: it proves the frame and sends nothing anywhere). It is never a power
 * on a built site. The engine marks its powers (`test: true` in `mind/powers.json`), and the site skips a marked power. The id is held
 * too, as a second guard for a powers file written before the mark existed; a test reads the engine's file and fails if the two drift.
 */
export const TEST_ADAPTER_ID = 'fake'
/** Whether a power is a test adapter's: by the engine's mark, or by the id. */
export const isTestPower = (p: Pick<Power, 'adapter' | 'test'>): boolean => p.test === true || p.adapter === TEST_ADAPTER_ID
export const POWERS_UNKNOWN_LINE = 'What powers it has is not known: the powers file is missing or does not read.'
export const noHintLine = (owner: string): string => `${owner} has not sent a hint.`
export const HINTS_MISSING_LINE = 'Whether there are hints is not known: the hints file is missing.'
export const HINTS_UNREADABLE_LINE = 'The hints file is there and does not read, so no hint is shown.'
export const PAGE_NOT_READ = 'page not read'
export const NOT_ANSWERED_LINE = (name: string): string => `${name} has not answered this hint yet.`
export const NOT_PASSED_LINE = (name: string): string => `This hint has not been passed on to ${name} yet.`
export const CREDITS_MISSING_LINE = 'What it earned is not known: brain/credits.json is missing.'
export const CREDITS_UNREADABLE_LINE = 'What it earned is not known: brain/credits.json is there and does not read.'
export const BUDGET_MISSING_LINE = 'What this month cost so far is not known: brain/budget.json is missing.'
export const BUDGET_UNREADABLE_LINE = 'What this month cost so far is not known: brain/budget.json is there and does not read.'
export const GIFTS_NOTE = 'Gifts do not count toward the rent.'

// ---- small pieces

const shortDate = (tz: string, iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))
/** `2026-12` as "December 2026". */
export const monthWords = (month: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00Z`))
const zoneCity = (tz: string) => (tz.split('/').pop() ?? tz).replaceAll('_', ' ')
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** A web address as a link with its host and path as the words. Only https addresses reach here (the schema), and it is escaped. */
const source = (url: string) => `<a href="${esc(url)}" rel="noopener noreferrer">${esc(url.replace(/^https:\/\//, '').replace(/\/$/, ''))}</a>`
const kv = (a: string, html: string) => `<div class="q-kv"><span>${esc(a)}</span><span>${html}</span></div>`
const head = (title: string) => `<h1 class="headline q-headline">${esc(title)}</h1>`
const back = (label: string) => `<p class="foot"><a href="../">${esc(label)}</a></p>`

function when(i: Pick<QuestPagesInput, 'timezone' | 'dayOne'>, iso: string): string {
  const day = i.dayOne ? Math.max(1, dayNumber(i.dayOne, localDateIn(i.timezone, Date.parse(iso)))) : null
  return `${shortDate(i.timezone, iso)}${day !== null ? `, day ${day}` : ''}`
}

// ---- /quest/

const POWER_STAMP: Record<Power['state'], [string, string]> = { trial: ['s-trial', 'ON TRIAL'], kept: ['s-kept', 'KEPT'], revoked: ['s-dropped', 'TAKEN BACK'] }

export function questBody(i: QuestPagesInput): string {
  const { quest, name, owner } = i
  const q = quest.summary
  const ids = new Set(quest.proposals.map((p) => p.proposal.id))
  const proposalHref = (id: string) => (ids.has(id) ? `../proposals/${id}/` : null)
  const titleOf = (id: string) => quest.proposals.find((p) => p.proposal.id === id)?.proposal.title ?? null
  /** What is not here yet, one line each: they stand together in one window at the end, and an empty window is never drawn. */
  const notYet: string[] = []

  const gifts = quest.moneyKnown && q.giftsUsd > 0 ? `<p class="quiet">Gifts this month, in total: ${usd(q.giftsUsd)}. ${esc(GIFTS_NOTE)}</p>` : ''
  const rent = rentWindow({ name, owner, quest: q, rentUsd: quest.rentUsd, moneyKnown: quest.moneyKnown, tipUrl: i.tipUrl, links: { ledger: 'ledger/', proposal: proposalHref } }, gifts)

  // The trials: the title, the measure, day N of 30 and the project (decided 10.2). PLAY only for a project that passed the work check (10.6).
  let trials = ''
  if (q.trials.length === 0) notYet.push(NO_TRIAL_LINE)
  else {
    const rows = q.trials.map((t) => {
      const href = proposalHref(t.id)
      const state = quest.proposals.find((p) => p.proposal.id === t.id)?.proposal.state ?? 'trial'
      const project = t.project ? i.projects.find((p) => p.project.id === t.project) : undefined
      const days = PROPOSAL_LIMITS.trialDays
      return [
        '<div class="q-trial">',
        `<p class="q-ttl">${href ? `<a href="${esc(href)}">${esc(t.title)}</a>` : esc(t.title)}</p>`,
        stamp(state, owner),
        kv('Day', t.day <= days ? `${t.day} of ${days}` : `${t.day}: the ${days} days are over, and it waits for its review`),
        t.project ? kv('Project', project ? `<a href="../projects/${esc(project.project.id)}/">${esc(project.project.name)}</a>` : `${esc(t.project)} <span class="quiet">(its file does not read)</span>`) : '',
        `<h3>How we will know</h3><p>${esc(t.measure)}</p>`,
        `<p class="actions">${project ? `<a class="btn${project.runnable ? ' go' : ''}" href="../projects/${esc(project.project.id)}/">${project.runnable ? '&#9654; PLAY' : 'OPEN'} ${esc(project.project.name.toUpperCase())}</a>` : ''}${href ? `<a class="btn" href="${esc(href)}">the proposal</a>` : ''}</p>`,
        '</div>',
      ]
        .filter(Boolean)
        .join('')
    })
    trials = win('trials', `trials (${q.trials.length} of ${PROPOSAL_LIMITS.trials})`, rows.join(''), 'q-trials')
  }

  let proposals = ''
  const unread = quest.unreadable.length
  // A proposal on trial stands in the trials window above, and is not listed a second time here.
  const onTrial = new Set(q.trials.map((t) => t.id))
  const notOnTrial = quest.proposals.filter((p) => !onTrial.has(p.proposal.id))
  const all = quest.proposals.length
  if (all === 0 && unread === 0) notYet.push(noProposalLine(name))
  else if (notOnTrial.length > 0 || unread > 0) {
    const rows = proposalRows(notOnTrial, { owner, timezone: i.timezone, dayOne: i.dayOne, to: (id) => `../proposals/${id}/` })
    proposals = win(
      'proposals',
      'proposals',
      [
        rows.length > 0 ? `<ul class="q-props q-all">${rows.join('')}</ul>` : '',
        unread > 0 ? `<p class="quiet">${unread === 1 ? 'One proposal file does not read and is not shown.' : `${unread} proposal files do not read and are not shown.`}</p>` : '',
        all > 0 ? `<p class="quiet"><a href="../proposals/">${all === 1 ? 'The proposal' : `All ${all} proposals`}, each with its facts and their marks</a></p>` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      'q-strip',
    )
  }

  let ways = ''
  if (quest.ways.state === 'missing') notYet.push(noWaysLine(name))
  else if (quest.ways.state === 'ok' && quest.ways.data.ways.length === 0) notYet.push(noWaysLine(name))
  else {
    const line =
      quest.ways.state === 'unreadable'
        ? esc(WAYS_UNREADABLE_LINE)
        : (() => {
            const rows = quest.ways.data.ways
            const n = (v: Way['verdict']) => rows.filter((w) => w.verdict === v).length
            return `${esc(name)} has looked at ${count(rows.length, 'way', 'ways')} to earn: ${n('propose')} it wants to propose, ${n('not-now')} not now, ${n('no')} no.`
          })()
    ways = win('ways', 'ways.exe', `<p>${line}</p><p class="quiet"><a href="ways/">The map of ways</a></p>`, 'q-strip')
  }

  let powers = ''
  if (quest.powers.state !== 'ok') notYet.push(POWERS_UNKNOWN_LINE)
  else if (quest.powers.data.every(isTestPower)) notYet.push(noPowersLine(name))
  else {
    const rows = quest.powers.data.filter((p) => !isTestPower(p)).map((p) => {
      const [cls, label] = POWER_STAMP[p.state]
      const title = titleOf(p.proposal)
      const href = proposalHref(p.proposal)
      const forWhat = title ? `“${href ? `<a href="${esc(href)}">${esc(title)}</a>` : esc(title)}”` : esc(p.proposal)
      return `<li><span class="stamp ${cls}">${label}</span><span class="q-ptitle">the “${esc(p.adapter)}” adapter</span><small class="quiet">Granted ${esc(when(i, p.grantedAt))}, for ${forWhat}.</small></li>`
    })
    powers = win('powers', 'powers', `<p class="quiet">A power is one way to act outside its own site. ${esc(owner)} grants it, for one proposal.</p><ul class="q-props q-all">${rows.join('')}</ul>`, 'q-strip')
  }

  let hints = ''
  if (quest.hints.state === 'missing') notYet.push(HINTS_MISSING_LINE)
  else if (quest.hints.state === 'ok' && quest.hints.data.length === 0) notYet.push(noHintLine(owner))
  else {
    const line =
      quest.hints.state === 'unreadable'
        ? esc(HINTS_UNREADABLE_LINE)
        : `${esc(owner)} has sent ${count(quest.hints.data.length, 'hint', 'hints')}. ${esc(name)} has answered ${quest.hints.data.filter((h) => h.answer !== null).length}.`
    hints = win('hints', 'hints and answers', `<p>${line}</p><p class="quiet"><a href="hints/">The hints and the answers</a></p>`, 'q-strip')
  }

  const later = notYet.length > 0 ? win('not-yet', 'not here yet', notYet.map((l) => `<p>${esc(l)}</p>`).join(''), 'q-strip q-notyet') : ''
  return [head('quest.exe'), '<div class="q-stack">', rent, trials, proposals, ways, powers, hints, later, '</div>'].filter(Boolean).join('\n')
}

// ---- /quest/ways/

/** A way's verdict as a stamp, in the look of the proposal stamps: uppercase pixel letters in a box. */
const VERDICT: Record<Way['verdict'], [string, string]> = { propose: ['s-kept', 'WILL PROPOSE'], 'not-now': ['s-later', 'NOT NOW'], no: ['s-no', 'NO'] }

function wayRow(w: Way, owner: string): string {
  const [cls, label] = VERDICT[w.verdict]
  const ai =
    w.allowsAi.found === null
      ? `<span class="mark none">${PAGE_NOT_READ.toUpperCase()}</span> Allows AI: ${PAGE_NOT_READ}.`
      : w.allowsAi.quote.trim() === ''
        ? '<span class="mark none">NO QUOTE</span> Allows AI: it gives no words of the page for this.'
        : w.allowsAi.found
          ? // The mark says whether the words are on the page: once, with no bracket that says it again.
            `<span class="mark ok">FOUND</span> Allows AI: “${esc(w.allowsAi.quote)}”`
          : `<span class="mark bad">NOT FOUND</span> Allows AI: “${esc(w.allowsAi.quote)}”`
  return [
    '<li class="q-fact q-way">',
    `<div class="q-wh"><p><strong>${esc(w.kind)}:</strong> ${esc(w.place)} <span class="quiet">${source(w.url)}</span></p><span class="stamp ${cls}">${label}</span></div>`,
    `<p class="q-ai">${ai}</p>`,
    `<p>Pays: ${esc(w.pay)}${w.evidenceUrl ? ` <span class="quiet">(${source(w.evidenceUrl)})</span>` : ''}</p>`,
    `<p>${esc(owner)}’s part: ${esc(w.romanPart)}</p>`,
    `<p>Needs: ${esc(w.needs)}</p>`,
    `<blockquote class="q-data">${esc(w.reason)}</blockquote>`,
    '</li>',
  ].join('')
}

export function waysBody(i: QuestPagesInput): string {
  const { quest, name } = i
  const body =
    quest.ways.state === 'missing'
      ? `<p>${esc(noWaysLine(name))}</p>`
      : quest.ways.state === 'unreadable'
        ? `<p>${esc(WAYS_UNREADABLE_LINE)}</p>`
        : quest.ways.data.ways.length === 0
          ? `<p>${esc(noWaysLine(name))}</p>`
          : [
              `<p class="quiet">Every way to earn that ${esc(name)} has looked at, with its verdict: the ones it dropped too. The words are ${esc(name)}’s own. Code looked for each “allows AI” quote on its page, word for word.</p>`,
              `<p class="quiet">Written ${esc(when(i, quest.ways.data.writtenAt))}.</p>`,
              `<ul class="q-facts q-ways">${quest.ways.data.ways.map((w) => wayRow(w, i.owner)).join('')}</ul>`,
            ].join('\n')
  return [head('The map of ways'), '<div class="q-stack">', win('ways', 'ways.exe', body, 'q-wayswin'), back('The quest'), '</div>'].join('\n')
}

// ---- /quest/hints/

function hintRow(h: Hint, i: QuestPagesInput): string {
  const answer =
    h.answer !== null
      ? `<p class="q-who quiet">${esc(i.name)}${h.answeredAt ? `, ${esc(when(i, h.answeredAt))}` : ''}</p><blockquote class="q-sr q-answer">${esc(h.answer)}</blockquote>`
      : `<p class="q-who quiet">${esc(h.passedAt === null ? NOT_PASSED_LINE(i.name) : NOT_ANSWERED_LINE(i.name))}</p>`
  return `<li class="q-fact q-hint"><p class="q-who quiet">${esc(i.owner)}, ${esc(when(i, h.at))}</p><blockquote class="q-data">${esc(h.text)}</blockquote>${answer}</li>`
}

export function hintsBody(i: QuestPagesInput): string {
  const { quest, name, owner } = i
  const body =
    quest.hints.state === 'missing'
      ? `<p>${esc(HINTS_MISSING_LINE)}</p>`
      : quest.hints.state === 'unreadable'
        ? `<p>${esc(HINTS_UNREADABLE_LINE)}</p>`
        : quest.hints.data.length === 0
          ? `<p>${esc(noHintLine(owner))}</p>`
          : [
              `<p class="quiet">${esc(owner)} may send ${esc(name)} a hint: something to look at. What ${esc(name)} does with it is its own choice, and it answers each one in its own words.</p>`,
              `<ul class="q-facts q-hints">${[...quest.hints.data].sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id).map((h) => hintRow(h, i)).join('')}</ul>`,
            ].join('\n')
  return [head('Hints and answers'), '<div class="q-stack">', win('hints', 'hints and answers', body, 'q-hintswin'), back('The quest'), '</div>'].join('\n')
}

// ---- /quest/ledger/

const monthOf = (c: Credit, tz: string) => localDateIn(tz, Date.parse(c.at)).slice(0, 7)

export function ledgerBody(i: QuestPagesInput): string {
  const { quest, name, owner } = i
  const tz = i.timezone
  const q = quest.summary
  const month = localDateIn(tz, i.nowMs).slice(0, 7)
  const ids = new Set(quest.proposals.map((p) => p.proposal.id))
  const windows: string[] = []

  if (quest.credits.state !== 'ok') {
    windows.push(win('ledger', 'ledger', `<p>${esc(quest.credits.state === 'missing' ? CREDITS_MISSING_LINE : CREDITS_UNREADABLE_LINE)}</p>`, 'q-ledger'))
  } else {
    const credits = quest.credits.data
    const months = [...new Set([month, ...credits.map((c) => monthOf(c, tz))])].sort().reverse()
    for (const m of months) {
      const money = monthMoney(credits, m, tz)
      const earned = credits.filter((c) => creditKind(c) === 'earned' && monthOf(c, tz) === m).sort((a, b) => b.at.localeCompare(a.at))
      const rows = earned.map((c) => {
        const title = c.proposal && ids.has(c.proposal) ? quest.proposals.find((p) => p.proposal.id === c.proposal)!.proposal.title : null
        // The free note of a credit is never shown (decided 10.9): the amount, where it came from, the day, and the proposal it belongs to.
        return `<li><span class="q-amt">${usd(c.usd)}</span><span class="q-ptitle">from ${esc(c.source)}</span><small class="quiet">${esc(when(i, c.at))}.${title ? ` For “<a href="../../proposals/${esc(c.proposal!)}/">${esc(title)}</a>”.` : ''}</small></li>`
      })
      const now = m === month
      windows.push(
        win(
          `month-${m}`,
          now ? `${monthWords(m)}, so far` : monthWords(m),
          [
            now
              ? `<p class="q-amount"><strong>${usd(money.earnedUsd)}</strong> <span>of ${usd(quest.rentUsd)} earned this month</span></p><p class="q-rest">${esc(rentLine(q, quest.rentUsd, owner))}</p>`
              : `<p class="q-amount"><strong>${usd(money.earnedUsd)}</strong> <span>earned</span></p>`,
            rows.length > 0 ? `<ul class="q-props q-all q-earned">${rows.join('')}</ul>` : `<p class="quiet">Nothing earned${now ? ' yet this month' : ''}.</p>`,
            money.giftsUsd > 0 ? `<p>Gifts${now ? ' this month' : ''}, in total: ${usd(money.giftsUsd)}. <span class="quiet">${esc(GIFTS_NOTE)}</span></p>` : '',
            money.spentUsd > 0 ? `<p>Spent from what it earned over the rent: ${usd(money.spentUsd)}.</p>` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          `q-ledger${now ? ' q-big' : ''}`,
        ),
      )
    }
  }

  // What the month cost so far, and the cap (decided 6.5): the cap the owner set, plus the month's gifts, plus what was earned over the rent.
  let cost: string
  if (quest.budget.state !== 'ok') cost = `<p>${esc(quest.budget.state === 'missing' ? BUDGET_MISSING_LINE : BUDGET_UNREADABLE_LINE)}</p>`
  else {
    const b = quest.budget.data
    const known = quest.credits.state === 'ok'
    const parts = [`${usd(b.capUsd)} set by ${esc(owner)}`, ...(known && q.giftsUsd > 0 ? [`${usd(q.giftsUsd)} of gifts`] : []), ...(known && q.capRaiseUsd > 0 ? [`${usd(q.capRaiseUsd)} it earned over the rent`] : [])]
    const cap = Math.round((b.capUsd + (known ? q.giftsUsd + q.capRaiseUsd : 0)) * 100) / 100
    const past = b.history.filter((h) => /^\d{4}-\d{2}$/.test(h.month) && h.month !== month)
    cost = [
      b.month === month
        ? `<p class="q-amount"><strong>${usd(b.spentUsd)}</strong> <span>of AI usage so far this month</span></p>`
        : `<p>brain/budget.json is still of ${esc(monthWords(b.month))}, so what ${esc(monthWords(month))} cost so far is not known yet.</p>`,
      `<p>The most AI usage it may have this month: ${usd(cap)}${parts.length > 1 ? `. That is ${parts.join(', plus ')}` : `, set by ${esc(owner)}`}.</p>`,
      known ? '' : `<p class="quiet">Gifts and what it earned over the rent add to that, and they are not known.</p>`,
      `<p>The server costs ${usd(b.serverUsd)} a month.</p>`,
      past.length > 0 ? `<ul class="q-props q-all">${[...past].sort((a, c) => c.month.localeCompare(a.month)).map((h) => `<li><span class="q-amt">${usd(h.spentUsd)}</span><span class="q-ptitle">of AI usage in ${esc(monthWords(h.month))}</span></li>`).join('')}</ul>` : '',
    ]
      .filter(Boolean)
      .join('\n')
  }
  windows.push(win('cost', 'what it costs', cost, 'q-ledger'))

  const about = win(
    'about-ledger',
    // A title that fits a phone: "where the numbers come from" was cut with an ellipsis at 390 px.
    'sources',
    [
      `<p class="quiet">What was earned, the gifts and what was spent are the entries of <code>brain/credits.json</code>. ${esc(owner)} writes each one on the ledger issue in ${esc(name)}’s repo, in US dollars as received, and the server books it. An entry counts in the month it was written, ${esc(zoneCity(tz))} time. Gifts are shown as one total a month. The notes on the entries are not shown.</p>`,
      `<p class="quiet">The AI usage, the cap ${esc(owner)} set and the server’s price are from <code>brain/budget.json</code>, which the server keeps as it goes.</p>`,
    ].join('\n'),
    'q-strip',
  )
  return [head('The ledger'), '<div class="q-stack">', ...windows, about, back('The quest'), '</div>'].join('\n')
}

/** Writes `/quest/`, `/quest/ledger/`, and `/quest/ways/` and `/quest/hints/` when there is something for them to show. */
export function renderQuest(i: QuestPagesInput): void {
  const pages = questPages(i.quest)
  const page = (rel: string, title: string, body: string) => i.add(rel, { title, active: 'quest/', shell: 'bare', css: 'v5.css', body })
  page('quest/index.html', 'Quest', questBody(i))
  page('quest/ledger/index.html', 'The ledger', ledgerBody(i))
  if (pages.ways) page('quest/ways/index.html', 'The map of ways', waysBody(i))
  if (pages.hints) page('quest/hints/index.html', 'Hints and answers', hintsBody(i))
}
