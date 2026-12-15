import type { Note, ProposalState, QuestSummary } from '@forkling/schema'
import { cutAtSentence } from '@forkling/sim'
import { bootScreen, chat, FRONT_SCRIPT, sleepDialog, win } from './front.ts'
import { esc, markdown } from './md.ts'
import { noteFormCompact } from './notes.ts'
import { stamp, usd } from './stamps.ts'

/**
 * The v5 front page (spec v5 7, decided 10, and Roman's changes of 14 December 2026 in docs/decisions/2026-12-14-site-mockups.md). Only
 * for a world whose `mind/config.json` has `v5.on`; every other world keeps `frontBody`. The rent window and the logbook are the two big
 * windows; proposals are a short strip. Every number and every word of Merge's comes from the world's files, and a file that is missing
 * is said to be missing. Nothing here calls a model.
 */

/** The picture in the forkling's own window. `face` is the code-drawn desktop (`share.png`), which the site build already makes. */
export type FrontPicture = { kind: 'face' } | { kind: 'still'; src: string; alt: string }

/**
 * THE SEAM for the world still (Roman, 14 December 2026, change 1): the front page launches with the plain face. When a build step can
 * produce a still of the 3D world, it writes the picture into the site and this returns `{ kind: 'still', src, alt }` for it; nothing
 * else on the page changes. No step produces one today, so this is always the face.
 */
export function frontPicture(): FrontPicture {
  return { kind: 'face' }
}

/** The headline: who the forkling is, in one line. The name and the amount are the world's. */
export const headline = (name: string, rentUsd: number): string => `${name} is an AI. It costs ${usd(rentUsd)} a month to run. It is trying to earn that itself.`

/**
 * The line under the bar (decided 6.5 to 6.7; change 5). Under the rent the owner pays the rest. At or over it the rent is covered, and
 * what is over is the forkling's own: it raises this month's model budget, by at most `capRaiseUsd` (decided 6.6: $20 a month for now).
 */
export function rentLine(q: Pick<QuestSummary, 'earnedUsd' | 'rentUsd' | 'ownUsd' | 'capRaiseUsd'>, rentUsd: number, owner: string): string {
  if (q.earnedUsd < rentUsd) return `${owner} pays the rest: ${usd(q.rentUsd)}.`
  if (q.ownUsd <= 0) return 'Rent covered this month.'
  if (q.capRaiseUsd < q.ownUsd) return `Rent covered. ${usd(q.ownUsd)} over; ${usd(q.capRaiseUsd)} of it is kept for more AI usage this month, the most allowed for now.`
  return `Rent covered. ${usd(q.ownUsd)} over, kept for more AI usage this month.`
}

/** Said in place of the money when `brain/credits.json` is missing or does not read. */
export const MONEY_UNKNOWN = 'What it earned this month is not known yet: the ledger file is missing or does not read.'
/** Said in the day box's place when `forkling.json` has no `dayOne`. */
export const DAY_UNKNOWN = 'The day count has not started yet.'
/** Decided 10.4: the logbook before its first entry. */
export const LOGBOOK_EMPTY = 'The first entry is written tonight.'
/** Decided 8.2: a step with no plain line is "busy", never the raw step. */
export const PLAIN_MISSING = 'busy'

/** The code-written "who is this?" for a day when the forkling has written nothing about itself yet (change 6). */
export function whoLines(i: { name: string; owner: string; rentUsd: number; day: number | null }): string[] {
  return [
    `${i.name} is an AI. It plans its own days and gives a reason for each step.`,
    `Running it costs ${usd(i.rentUsd)} a month. ${i.owner} pays that for now, and ${i.name}'s task is to earn it by honest means it finds itself. It always says it is an AI.`,
    `${i.day === 1 ? 'This is its first day, so there is little here yet.' : 'There is little here yet.'} This page will show what it earned this month, what it is trying now, a logbook entry each night, and every proposal it sends to ${i.owner} with its facts checked against their pages.`,
  ]
}

/** Before the links to the pages the menu does not name. */
export const moreLine = (name: string): string => `More of ${name}'s pages:`

export interface LogbookEntry {
  date: string
  /** The entry's own heading ("Day 19"), or its date when it has none. */
  label: string
  /** The entry's words, as written. */
  text: string
}

/** One journal file as a logbook entry: its heading, and its words without the heading and the date line. */
export function logbookEntry(j: { date: string; text: string }): LogbookEntry {
  const label = /^# (.+)$/m.exec(j.text)?.[1]?.trim() || j.date
  const lines = j.text.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^# /.test(l) && !/^\*[^*]+\*$/.test(l.trim()))
  let text = lines.join('\n').trim()
  // The entry starts "Day N." by rule (decided 8.1), and the label already says it.
  if (text.startsWith(`${label}.`)) text = text.slice(label.length + 1).trim()
  return { date: j.date, label, text }
}

/** As many characters as the share picture's caption holds: 8 lines of 22 (`sharePictureSvg`). */
const SHARE_CAPTION_CHARS = 176

/**
 * The words of the picture a link preview shows (decided 10.11: it comes from the logbook entry). The heading has the day and what was
 * earned of the rent this month, each only when it is known; the caption is the newest entry, cut at a sentence end, or the headline
 * before the first entry.
 */
export function logbookShare(i: { name: string; day: number | null; earnedUsd: number; rentUsd: number; moneyKnown: boolean; logbook: LogbookEntry | null }): { heading: string; caption: string } {
  const money = i.moneyKnown ? `${usd(i.earnedUsd)} of ${usd(i.rentUsd)} this month` : ''
  const who = `${i.name}${i.day !== null ? `, day ${i.day}` : ''}`
  const entry = i.logbook ? `${i.logbook.label}. ${i.logbook.text.replace(/\s+/g, ' ').trim()}` : ''
  return { heading: money ? `${who}: ${money}` : who, caption: entry ? cutAtSentence(entry, SHARE_CAPTION_CHARS) : headline(i.name, i.rentUsd) }
}

const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replaceAll('\n', '<br>')}</p>`)
    .join('')

export interface FrontRows {
  /** The running trials, as `questSummary` gives them, each with its project when the project's file reads. */
  trials: readonly { id: string; title: string; day: number; days: number; project: { name: string; href: string; play: boolean } | null }[]
  /** The project of the forkling's own long goal (`mind/goals.json`, `long.project`), with its latest session. */
  bigWork: { name: string; href: string; step: { caption: string; day: string } | null } | null
  /** The newest published field note. */
  note: { title: string; href: string; day: string } | null
}

/** The rows as list items. Words of the forkling's (titles, names, a caption) are escaped; the labels are code's. A trial has the ON TRIAL stamp it has on every other page. */
export function frontRows(r: FrontRows, proposal: (id: string) => string | null): string[] {
  const linked = (href: string | null, text: string) => (href ? `<a href="${esc(href)}">${esc(text)}</a>` : esc(text))
  return [
    ...r.trials.map((t) => `<li>${stamp('trial', '')}<span class="q-ptitle">${linked(proposal(t.id), t.title)}, day ${t.day}${t.day <= t.days ? ` of ${t.days}` : ''}</span>${t.project ? `<a class="btn${t.project.play ? ' go' : ''}" href="${esc(t.project.href)}">${t.project.play ? '&#9654; PLAY' : 'OPEN'} ${esc(t.project.name.toUpperCase())}</a>` : ''}</li>`),
    ...(r.bigWork ? [`<li><span class="chip">THE BIG WORK</span><span class="q-ptitle">${linked(r.bigWork.href, r.bigWork.name)}. ${r.bigWork.step ? `Latest step, ${esc(r.bigWork.step.day)}: ${esc(r.bigWork.step.caption)}` : 'No step yet.'}</span></li>`] : []),
    ...(r.note ? [`<li><span class="chip">FIELD NOTE</span><span class="q-ptitle">${linked(r.note.href, r.note.title)}, ${esc(r.note.day)}</span></li>`] : []),
  ]
}

export interface FrontV5Input {
  name: string
  /** The owner's first name (`ownerNameOf`). */
  owner: string
  asleep: boolean
  lastSeen: string
  timezone: string
  /** The plain line of the step in progress, or null when it has none. */
  plain: string | null
  quest: QuestSummary
  rentUsd: number
  moneyKnown: boolean
  /** The newest logbook entry, or null before the first. */
  logbook: LogbookEntry | null
  /** The newest proposals for the strip (at most 3 are shown), and how many there are in all. */
  proposals: readonly { id: string; title: string; state: ProposalState }[]
  proposalCount: number
  /**
   * "Who is this?" on the front page, for a day that would otherwise be nearly empty: the forkling's own words when it has written any
   * (`self/about.md`, else `self/page.md`), else code's lines. Null on a day that needs none.
   */
  who: { kind: 'about' | 'page'; text: string } | { kind: 'code' } | null
  picture: FrontPicture
  tipUrl: string | null
  /**
   * The small rows under the logbook (spec v5 7, items 5 to 7): each running trial with its project, the big work with its latest
   * step, and the newest field note. One line each; a row with nothing to show is left out, and with no row there is no window.
   */
  rows?: FrontRows
  /** The pages that exist in this build. A link is drawn only to a page that is written, so nothing here is a dead link. */
  links: { ledger: string | null; quest: string | null; proposals: string | null; proposal: (id: string) => string | null; logbook: string; entry: (date: string) => string; about: string }
  /** The pages of this build that the menu of eight does not name (decided 10.7: they stay, and are linked from here), as label and address. */
  more?: readonly (readonly [string, string])[]
  notes: readonly Note[]
  mailbox: { endpoint: string; siteKey: string } | null
  viewerUrl: string | null
  mindUrl: string | null
  wakeMs: number
  boot: string[]
}

/** The bar: earned of the rent, and what is over it in its own colour past a mark at the rent. Widths are numbers code computed. */
function meter(earned: number, rent: number): string {
  const total = Math.max(earned, rent)
  const pct = (n: number) => `${Math.round((n / total) * 1000) / 10}%`
  const under = Math.min(earned, rent)
  const over = Math.max(0, earned - rent)
  return `<div class="q-meter" role="img" aria-label="${esc(`${usd(earned)} of ${usd(rent)}`)}"><span class="q-fill" style="width:${pct(under)}"></span>${over > 0 ? `<span class="q-extra" style="left:${pct(under)};width:${pct(over)}"></span><i class="q-mark" style="left:${pct(under)}"></i>` : ''}</div>`
}

/** What the rent window reads: the quest numbers, and the pages that exist in this build (a link is drawn only to a page that is written). */
export interface RentInput {
  name: string
  owner: string
  quest: QuestSummary
  rentUsd: number
  moneyKnown: boolean
  tipUrl: string | null
  links: { ledger: string | null; proposal: (id: string) => string | null }
}

/** "Trying now" (decided 10.4): the running trials, else what waits for the owner, else the plain line, else scouting. */
function trying(i: RentInput): string {
  const q = i.quest
  const linked = (id: string, title: string) => {
    const href = i.links.proposal(id)
    return href ? `<a href="${esc(href)}">${esc(title)}</a>` : esc(title)
  }
  if (q.trials.length > 0) return q.trials.map((t) => `<strong>${linked(t.id, t.title)}</strong>`).join('; ')
  if (q.waiting) return `waiting for ${esc(i.owner)}: <strong>${linked(q.waiting.id, q.waiting.title)}</strong>`
  return `<strong>${esc(q.trying)}</strong>`
}

/**
 * rent.exe: the day, what was earned this month of the rent, the line under the bar and what it is trying now. One component for the
 * front page and `/quest/`, so the two can never say different numbers. `extra` is what a page adds under it (already HTML).
 */
export function rentWindow(i: RentInput, extra = ''): string {
  const { name, owner, quest: q } = i
  const host = (u: string) => u.replace(/^https:\/\//, '').replace(/\/$/, '')
  const money = i.moneyKnown
    ? `<p class="q-amount"><strong>${usd(q.earnedUsd)}</strong> <span>of ${usd(i.rentUsd)} earned this month</span></p>${meter(q.earnedUsd, i.rentUsd)}`
    : `<p class="q-amount q-unknown"><strong>$?</strong> <span>of ${usd(i.rentUsd)} earned this month</span></p>`
  return win(
    'rent',
    'rent.exe',
    [
      `<div class="q-rentgrid"><div class="q-day"><span>DAY</span><b>${q.day ?? '?'}</b></div><div class="q-money">${money}</div></div>`,
      q.day === null ? `<p class="quiet">${esc(DAY_UNKNOWN)}</p>` : '',
      `<p class="q-rest">${esc(i.moneyKnown ? rentLine(q, i.rentUsd, owner) : MONEY_UNKNOWN)}</p>`,
      `<p class="q-try">Trying now: ${trying(i)}</p>`,
      extra,
      i.links.ledger ? `<p class="quiet"><a href="${esc(i.links.ledger)}">The whole ledger</a></p>` : '',
      i.tipUrl ? `<p class="q-tip">Want to help? <a class="btn" href="${esc(i.tipUrl)}" rel="noopener noreferrer">TIP ${esc(name.toUpperCase())}</a> <span class="quiet">${esc(host(i.tipUrl))}</span></p>` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    'q-rent q-big',
  )
}

/** From this many rows in the right column's two lists ("in short" and the proposals), the notes window moves to the left column. */
export const NOTES_LEFT_ROWS = 5

export function frontBodyV5(i: FrontV5Input): string {
  const { name, owner, quest: q } = i
  const rent = rentWindow(i)

  const still = i.asleep
    ? `<div class="still asleep" role="img" aria-label="${esc(name)} is asleep: no signal"><span class="badge" id="live-badge">ASLEEP</span><span class="zface" aria-hidden="true"></span><strong class="nosig">NO SIGNAL</strong><span class="nosig-sub">${esc(name)} is asleep. zzz</span></div>`
    : i.picture.kind === 'still'
      ? `<div class="still q-world" role="img" aria-label="${esc(i.picture.alt)}" style="background-image:url('${esc(encodeURI(i.picture.src).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29'))}')"><span class="badge" id="live-badge">LAST SEEN</span></div>`
      : `<div class="still q-face" role="img" aria-label="${esc(name)}'s desktop" style="background-image:url('share.png')"><span class="badge" id="live-badge">LAST SEEN</span></div>`
  const live = win(
    'live',
    `${name.toLowerCase()}.exe`,
    [
      still,
      `<p class="right-now" id="live-line">Right now: <strong id="live-plain">${esc(i.asleep ? 'asleep' : (i.plain ?? PLAIN_MISSING))}</strong></p>`,
      '<p class="thought quiet" id="live-thought"></p>',
      `<p class="quiet" id="live-status">${i.asleep ? 'Asleep' : 'Awake'}. Last seen ${esc(i.lastSeen)}.</p>`,
      `<p class="actions">${i.viewerUrl ? `<a class="btn go" href="${esc(i.viewerUrl)}">&#9654; ENTER WORLD</a>` : ''}<a class="btn" href="${esc(i.who ? '#who' : i.links.about)}">who is ${esc(name)}?</a></p>`,
    ].join('\n'),
    'live q-live',
    ` data-asleep="${i.asleep ? '1' : '0'}" data-wake="${i.wakeMs}" data-tz="${esc(i.timezone)}" data-name="${esc(name)}" data-city="${esc((i.timezone.split('/').pop() ?? i.timezone).replaceAll('_', ' '))}" data-seen="${esc(i.lastSeen)}"${i.mindUrl ? ` data-mind="${esc(i.mindUrl)}"` : ''}`,
  )

  const logbook = win(
    'logbook',
    'logbook.txt',
    i.logbook
      ? `<div class="q-log"><b class="q-logday">${esc(i.logbook.label)}.</b> ${paragraphs(i.logbook.text)}</div><p class="pager quiet"><a href="${esc(i.links.entry(i.logbook.date))}">this entry</a><a href="${esc(i.links.logbook)}">all entries</a></p>`
      : `<div class="q-log q-empty"><p>${esc(LOGBOOK_EMPTY)}</p></div>`,
    'q-logbook q-big',
  )

  let who = ''
  if (i.who) {
    const body =
      i.who.kind === 'code'
        ? whoLines({ name, owner, rentUsd: i.rentUsd, day: q.day }).map((l) => `<p>${esc(l)}</p>`).join('')
        : `<p class="quiet">${esc(i.who.kind === 'about' ? `In ${name}'s own words:` : `From the notes ${name} keeps for itself:`)}</p><div class="q-own">${i.who.kind === 'about' ? markdown(i.who.text) : paragraphs(i.who.text)}</div>`
    who = win('who', `who is ${name}?`, body, 'q-who')
  }

  const shown = i.proposals.slice(0, 3)
  const all = i.links.quest ?? i.links.proposals
  const strip =
    shown.length > 0
      ? win(
          'proposals',
          'proposals',
          `<ul class="q-props">${shown
            .map((p) => {
              const href = i.links.proposal(p.id)
              return `<li>${stamp(p.state, owner)}<span class="q-ptitle${p.state === 'no' ? ' q-struck' : ''}">${href ? `<a href="${esc(href)}">${esc(p.title)}</a>` : esc(p.title)}</span></li>`
            })
            .join('')}</ul>${all ? `<p class="quiet"><a href="${esc(all)}">${i.proposalCount === 1 ? 'The proposal' : `All ${i.proposalCount} proposals`}${i.links.quest ? ', the trials and the rent' : ''}</a></p>` : ''}`,
          'q-strip',
        )
      : ''

  const rowItems = i.rows ? frontRows(i.rows, i.links.proposal) : []
  const rows = rowItems.length > 0 ? win('rows', 'in short', `<ul class="q-props q-rows">${rowItems.join('')}</ul>`, 'q-strip') : ''

  const noteBody = [
    chat(i.notes, name),
    i.mailbox ? noteFormCompact(i.mailbox, '') : '<p><strong>The mailbox is closed for now.</strong> Notes cannot be left at the moment.</p>',
    '<p class="quiet"><a href="notes/">All the notes</a></p>',
  ].join('\n')
  // The title is short enough for a phone: "notes.exe - say hi to Merge" was cut with an ellipsis at 390 px.
  const notes = win('notebox', 'notes.exe', noteBody)

  const notesLeft = rowItems.length + shown.length >= NOTES_LEFT_ROWS
  return [
    bootScreen(i),
    `<h1 class="headline q-headline">${esc(headline(name, i.rentUsd))}</h1>`,
    '<div class="desk q-desk">',
    // On a laptop the two columns should end near each other. When the right one is long (five or more rows of trials, works, notes
    // and proposals: day 20), the notes stand in the left one; else they end the right one. On a phone they are last either way
    // (`order` in v5.css).
    `<div class="col-a">${rent}${live}${notesLeft ? notes : ''}</div>`,
    `<div class="col-b">${logbook}${who}${rows}${strip}${notesLeft ? '' : notes}</div>`,
    '</div>',
    i.asleep ? sleepDialog(i) : '',
    '<p class="foot"><a href="under-the-hood/">Under the hood: the budget, the points and the numbers</a></p>',
    i.more && i.more.length > 0 ? `<p class="foot q-more">${esc(moreLine(name))} ${i.more.map(([label, href]) => `<a href="${esc(href)}">${esc(label)}</a>`).join(' ')}</p>` : '',
    '<script src="front5.js" defer></script>',
  ]
    .filter(Boolean)
    .join('\n')
}

/** What `front.js` does with the step from the server: the raw verb, target and reason. Under v5 the page shows the plain line instead. */
const V4_LINE = `    if (asleep || !now.step) {
      line.textContent = asleep ? 'Right now: asleep.' : 'Right now: resting.'
    } else {
      line.textContent = 'Right now: ' + now.step.verb + (now.step.target ? ' ' + now.step.target : '') + '. ' + now.step.reason
    }
`
const V5_LINE = `    var plain = document.getElementById('live-plain')
    if (plain) plain.textContent = asleep ? 'asleep' : !now.step ? 'resting' : (typeof now.plain === 'string' && now.plain ? now.plain : '${PLAIN_MISSING}')
`
/** What `front.js` says about the server's time: the characters of the ISO time, called UTC whatever its offset is. */
const V4_STATUS = `    status.textContent = 'Live from the server' + (now.updatedAt ? ', updated ' + String(now.updatedAt).slice(11, 16) + ' UTC' : '') + '.'
`

/**
 * THE ONE HELPER for a time of the server's on a v5 page: `HH:MM` of an ISO time in an IANA time zone, or '' when either does not read.
 * It is browser code (plain ES5, as the rest of `front5.js`), kept as text so the page and its test run the same lines.
 */
export const CLOCK_IN_SOURCE = `function clockIn(iso, tz) {
    try {
      var at = new Date(iso)
      if (!iso || isNaN(at.getTime())) return ''
      return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
    } catch (e) {
      return ''
    }
  }`

/**
 * The status line under the live window, as text: "Live from the server, updated 14:00 Stockholm." The time is in the forkling's own
 * time zone and named by its city, the same way as the clock in the taskbar. Also browser code kept as text.
 */
export const LIVE_STATUS_SOURCE = `function liveStatus(updatedAt, tz, city) {
    var t = clockIn(updatedAt, tz)
    return 'Live from the server' + (t ? ', updated ' + t + (city ? ' ' + city : '') : '') + '.'
  }`

const V5_STATUS = `    status.textContent = liveStatus(now.updatedAt, box.getAttribute('data-tz'), box.getAttribute('data-city'))
`
const V4_SHOW = `  function show(now) {
`
for (const line of [V4_LINE, V4_STATUS, V4_SHOW]) if (!FRONT_SCRIPT.includes(line)) throw new Error('front.js changed: front5.js is made from it and no longer finds a line it replaces')

/**
 * `front5.js`: `front.js` with two changes. The live line is the plain line of the step in progress from the server's `now.json` (spec v5
 * 6.2), or "busy" when the step has none: never the raw step. And the time the server last answered is said in the forkling's time zone
 * ("updated 14:00 Stockholm"), not as UTC. The asleep window, the badge, the thought and the fallback are the same.
 */
export const FRONT_SCRIPT_V5 = FRONT_SCRIPT.replace(V4_LINE, V5_LINE)
  .replace(V4_STATUS, V5_STATUS)
  .replace(V4_SHOW, `  ${CLOCK_IN_SOURCE}\n  ${LIVE_STATUS_SOURCE}\n${V4_SHOW}`)
