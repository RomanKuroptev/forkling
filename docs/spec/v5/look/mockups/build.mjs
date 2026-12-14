// Builds the v5 site mockups: HTML from the real sample worlds (test/fixtures/v5), then PNGs at 390 and 1280 px wide.
// Run from the repo root:  node docs/spec/v5/look/mockups/build.mjs
// It reads the samples, writes the .html and .png files beside itself, and fails if a phone page is wider than 390 px.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { desktopPicturePng } from '../../../../../apps/site/src/desktop-picture.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../../../..')
const samples = join(root, 'test/fixtures/v5')
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// ---- reading a sample world
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))
const front = (p) => {
  const t = readFileSync(p, 'utf8')
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t)
  const data = {}
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(': ')
    data[line.slice(0, i)] = JSON.parse(line.slice(i + 2))
  }
  return { ...data, body: m[2].trim() }
}
function load(name) {
  const dir = join(samples, name)
  const w = join(dir, 'world')
  const ls = (d, ext) => (existsSync(join(w, d)) ? readdirSync(join(w, d)).filter((f) => f.endsWith(ext)) : [])
  const proposals = ls('proposals', '.md').map((f) => {
    const p = front(join(w, 'proposals', f))
    const c = join(w, 'proposals', f.replace('.md', '.check.json'))
    return { ...p, check: existsSync(c) ? json(c) : null }
  })
  const projects = {}
  const pdir = existsSync(join(w, 'projects')) ? readdirSync(join(w, 'projects')).filter((d) => existsSync(join(w, 'projects', d, 'project.json'))) : []
  for (const d of pdir) projects[d] = json(join(w, 'projects', d, 'project.json'))
  const journal = ls('journal', '.md').sort().map((f) => {
    const t = readFileSync(join(w, 'journal', f), 'utf8')
    return { date: f.replace('.md', ''), title: /^# (.*)$/m.exec(t)[1], text: t.split('\n').slice(4).join('\n').trim() }
  })
  return {
    name,
    clock: json(join(dir, 'sample.json')).clock,
    now: json(join(dir, 'now.json')),
    forkling: json(join(w, 'forkling.json')),
    goals: json(join(w, 'mind/goals.json')),
    hints: json(join(w, 'mind/hints.json')),
    powers: json(join(w, 'mind/powers.json')),
    credits: json(join(w, 'brain/credits.json')).credits,
    ways: existsSync(join(w, 'quest/ways.json')) ? json(join(w, 'quest/ways.json')) : null,
    proposals,
    projects,
    journal,
    notes: ls('fieldnotes', '.md').map((f) => front(join(w, 'fieldnotes', f))),
  }
}
const dayOf = (s, dayOne) => Math.round((Date.parse(s.slice(0, 10)) - Date.parse(dayOne)) / 864e5) + 1
const shortDate = (s) => new Date(s.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const meter = (earned) => {
  const total = Math.max(earned, 23)
  const a = (Math.min(earned, 23) / total) * 100
  const b = earned > 23 ? ((earned - 23) / total) * 100 : 0
  return `<div class="meter"><span style="width:${Math.max(a, earned ? 3 : 0.6)}%"></span>${b ? `<span class="extra" style="left:${a}%;width:${b}%"></span><em class="mark23" style="left:${a}%"></em>` : ''}</div>`
}
const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2))

// ---- states and stamps (decided 10.10: one per state)
const STAMPS = {
  draft: ['DRAFT', 's-draft', 'Merge is still writing it.'],
  back: ['SENT BACK', 's-back', 'The checker could not find a main quote on its page. Merge may revise it.'],
  failed: ['FAILED THE CHECK', 's-failed', 'Three checks, still not good enough. The id is closed.'],
  checked: ['CHECKED', 's-checked', 'The facts match their pages. It waits for a free place with Roman.'],
  waiting: ['WAITING FOR ROMAN', 's-wait', 'Sent to Roman as an issue. One at a time.'],
  later: ['LATER', 's-later', 'Roman said later, or did not answer in 7 days. Merge may try again after 14.'],
  trial: ['ON TRIAL', 's-trial', 'Roman said yes. 30 days, then a review.'],
  no: ['NO', 's-no', 'Roman said no. The id is closed.'],
  kept: ['KEPT', 's-kept', 'The trial worked and Roman kept it for another 30 days.'],
  dropped: ['DROPPED', 's-dropped', 'The trial ended and Roman dropped it.'],
  ended: ['ENDED EARLY', 's-ended', 'Merge ended its own trial, with a reason.'],
}
const stateKey = { draft: 'draft', checking: 'draft', returned: 'back', failed: 'failed', checked: 'checked', waiting: 'waiting', later: 'later', trial: 'trial', review: 'trial', no: 'no', kept: 'kept', dropped: 'dropped', ended: 'ended' }
const stamp = (k) => `<span class="stamp ${STAMPS[k][1]}">${STAMPS[k][0]}</span>`

// ---- page pieces
const icon = (kind) => {
  const r = (x, y, w, h, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"/>`
  const sets = {
    world: r(1, 11, 14, 3, '#7fe3d8') + r(7, 4, 2, 7, '#8f5bff') + r(3, 3, 10, 2, '#ff71ce') + r(11, 1, 3, 3, '#fff27a'),
    quest: r(1, 3, 14, 10, '#39ff88') + r(2, 4, 12, 8, '#12042e') + r(7, 5, 2, 6, '#39ff88') + r(6, 6, 4, 1, '#39ff88') + r(6, 9, 4, 1, '#39ff88'),
    log: r(3, 1, 10, 14, '#fff') + r(3, 1, 2, 14, '#ff3fa4') + r(6, 4, 6, 1, '#8c1eff') + r(6, 7, 6, 1, '#8c1eff') + r(6, 10, 4, 1, '#8c1eff'),
    props: r(2, 2, 12, 12, '#fff27a') + r(4, 4, 8, 1, '#1a0b3b') + r(4, 7, 8, 1, '#1a0b3b') + r(9, 10, 4, 3, '#ff3fa4'),
    shop: r(2, 2, 12, 9, '#d8d8ff') + r(3, 3, 10, 7, '#12042e') + r(4, 5, 4, 1, '#39ff88') + r(4, 7, 6, 1, '#39ff88') + r(3, 13, 10, 2, '#d8d8ff'),
    notes: r(2, 2, 12, 9, '#fff') + r(3, 3, 10, 7, '#12042e') + r(4, 5, 6, 1, '#ff71ce') + r(4, 7, 4, 1, '#01cdfe') + r(4, 11, 3, 3, '#fff') + r(5, 10, 1, 1, '#fff'),
    me: r(3, 1, 3, 3, '#8c1eff') + r(10, 1, 3, 3, '#8c1eff') + r(2, 3, 12, 10, '#f4f0ff') + r(3, 4, 10, 8, '#12042e') + r(5, 6, 2, 2, '#39ff88') + r(9, 6, 2, 2, '#39ff88') + r(6, 9, 4, 1, '#39ff88'),
    past: r(3, 3, 10, 2, '#d8d8ff') + r(6, 1, 4, 2, '#d8d8ff') + r(4, 5, 8, 10, '#b48cff'),
  }
  return `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${sets[kind]}</svg>`
}
const MENU = [
  ['world', 'World', 'index.html'],
  ['quest', 'Quest', 'quest-day20.html'],
  ['log', 'Logbook', 'front-day20.html'],
  ['props', 'Proposals', 'proposal-day20.html'],
  ['shop', 'Workshop', 'front-day20.html'],
  ['notes', 'Notes', 'fieldnote-day20.html'],
  ['me', 'Who am I', 'front-day20.html'],
  ['past', 'Past lives', 'front-day20.html'],
]
const win = (title, body, cls = '') => `<section class="win ${cls}"><div class="bar"><span>${esc(title)}</span><i></i><i></i><i></i></div><div class="body">${body}</div></section>`
const clockText = (iso) => iso.slice(11, 16)

function shell({ title, h1, main, clock, menuOpen = false, active = '', bodyClass = '' }) {
  const icons = MENU.map(([k, label, href]) => `<a href="${href}"${active === label ? ' class="on"' : ''}>${icon(k)}${esc(label)}</a>`).join('')
  const menu = MENU.map(([k, label, href]) => `<a href="${href}">${icon(k)}<span>${esc(label)}</span></a>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="mockup.css"></head><body class="${bodyClass}">
<div class="shell"><nav class="icons" aria-label="Desktop">${icons}</nav>
<div class="main">${h1 ? `<h1>${h1}</h1>` : ''}${main}</div></div>
${menuOpen ? `<nav class="startmenu" aria-label="Menu"><div class="smbar">Merge 95</div>${menu}</nav>` : ''}
<footer class="task"><span class="btn start">&#9698; Merge 95</span><span class="sunken t">${esc(active || 'merge.exe')}</span><span class="sunken t clock">${clockText(clock)} Stockholm</span></footer></body></html>`
}

// ---- the money window (decided 6.7 and 10.13)
function rentWindow(s) {
  const q = s.now.quest
  const left = Math.max(0, 23 - q.earnedUsd)
  const pct = Math.min(100, (q.earnedUsd / 23) * 100)
  const own = Math.max(0, q.earnedUsd - 23)
  const trying = q.trials.length ? q.trials.map((t) => esc(t.title)).join('</strong>; <strong>') : q.waiting ? `waiting for Roman: ${esc(q.waiting.title)}` : 'scouting ways to earn'
  const tip = s.forkling.tipUrl ? `<p class="tip wide">Want to help? <a class="btn" href="${esc(s.forkling.tipUrl)}">TIP MERGE</a> <small>${esc(s.forkling.tipUrl.replace('https://', ''))}</small></p>` : ''
  return win('rent.exe', `<div class="rent">
   <div class="day">DAY<b>${q.day}</b></div>
   <div><p class="money">${money(q.earnedUsd)} <small>of $23 earned this month</small></p>
    ${meter(q.earnedUsd)}</div>
   <p class="q wide">Roman pays the rest: ${money(left)}${own ? `. <b class="own">+${money(own)} of its own</b>` : ''}<br><a href="quest-day20.html">The whole ledger</a></p>
   <p class="try wide">Trying now: <strong>${trying}</strong></p>${tip}</div>`, 'o1')
}
const stillBox = (variant) => variant === 'world'
  ? `<div class="still sunken" style="background-image:url(../still.png)"></div><p class="illus">Illustration only: a world still needs a new step in Merge's own workflows and is not produced today. The board's numbers and the row of signs in this still are old sketch data; the row of signs is not built.</p>`
  : `<div class="still sunken" style="background-image:url(share.png)"></div>`
const mergeWindow = (s, variant) => win('merge.exe', `${stillBox(variant)}<p class="now">Right now: <strong>${esc(s.now.plain)}</strong></p><div class="row"><a class="btn go" href="#">&#9654; ENTER WORLD</a><a class="btn" href="#">who is Merge?</a></div>`, 'o2')

function logbookWindow(s) {
  const last = s.journal[s.journal.length - 1]
  if (!last) return win('logbook.txt', `<p class="log quiet">The first entry is written tonight.</p>`, 'o3')
  const n = s.journal.length
  const day = last.title
  const text = last.text.replace(/^Day \d+\.\s*/, '')
  return win('logbook.txt', `<p class="log"><b>${esc(day)}.</b>${esc(text)}</p><p class="pager"><a href="#">&larr; ${esc(s.journal[n - 2]?.title ?? '')}</a><a href="#">all entries</a></p>`.replace('<a href="#">&larr; </a>', '<span></span>'), 'o3')
}

function tile(project, name) {
  const pic = name === 'pocket-toy' ? 'background-image:url(../game.png)' : ''
  return `<div class="shot${pic ? '' : ' nopic'}" style="${pic}">${pic ? '' : `<span>${esc(project?.name ?? name)}<br>no picture yet</span>`}</div>`
}
function trialsWindow(s) {
  const trials = s.now.quest.trials
  if (!trials.length) return ''
  return trials.map((t, i) => {
    const p = s.projects[t.project]
    const done = p?.status === 'done'
    const btn = done ? '&#9654; PLAY' : 'OPEN'
    return win(`TRIAL, day ${t.day} of 30`, `<div class="trial">${tile(p, t.project)}<div class="facts">
      <p class="ttl">${esc(t.title)}</p><p class="kv"><span>Day</span><span>${t.day} of 30</span></p>
      <p class="kv"><span>Project</span><span>${esc(p?.name ?? t.project)}</span></p>
      <h3>How we will know</h3><p>${esc(t.measure)}</p>
      <div class="row"><a class="btn go" href="#">${btn} ${esc((p?.name ?? '').toUpperCase())}</a><a class="btn" href="proposal-day20.html">the proposal</a></div></div></div>`, 'o4')
  }).join('')
}
function bigWorkWindow(s) {
  const id = s.goals.long?.project
  const p = id && s.projects[id]
  if (!p) return ''
  const last = p.sessions[p.sessions.length - 1]
  return win('the big work', `<div class="trial">${tile(p, id)}<div class="facts"><p class="ttl">${esc(p.name)}</p><p>${esc(s.goals.long.text)}</p>
    <h3>Latest step${last ? `, ${shortDate(last.at)}` : ''}</h3><p>${esc(last ? last.caption : 'Not started.')}</p><div class="row"><a class="btn" href="#">OPEN ${esc(p.name.toUpperCase())}</a></div></div></div>`, 'o5')
}
function fromText(s, from) {
  if (from === 'ways') return 'my map of ways to earn'
  const p = s.proposals.find((x) => x.id === from)
  return p ? `my proposal \u201c${p.title}\u201d` : 'a trial'
}
function noteWindow(s) {
  const n = [...s.notes].sort((a, b) => b.writtenAt.localeCompare(a.writtenAt))[0]
  if (!n) return ''
  return win('field note', `<h3 class="nh">${esc(n.title)}</h3><p>${esc(n.finding)}</p><p class="q">From ${esc(fromText(s, n.from))}. ${esc(shortDate(n.writtenAt))}. Sources checked word for word.</p><div class="row"><a class="btn" href="fieldnote-day20.html">READ THE NOTE</a></div>`, 'o6')
}
function proposalState(p) {
  const k = stateKey[p.state]
  return k
}
function proposalLine(s, p) {
  const k = proposalState(p)
  const day = dayOf(p.createdAt, s.forkling.dayOne)
  const found = p.check ? p.check.facts.filter((f) => f.found).length : 0
  const total = p.facts.length
  let line = `Day ${day}. Facts checked: ${found} of ${total}.`
  if (k === 'back') line += ' Sent back: a fact did not hold.'
  if (k === 'later') line += ' No answer in 7 days.'
  if (k === 'trial') line += ` Trial day ${dayOf(s.clock, p.trial.startedOn)} of 30.`
  return `<li>${stamp(k)}<span class="${k === 'no' ? 'no' : ''}">${esc(p.title)}</span><small>${esc(line)}</small></li>`
}
function droppedWays(s) {
  const chips = (rows) => rows.map((w) => `<span class="chip off">${esc(w.place)}: ${esc(w.reason)}</span>`).join('')
  const dropped = (s.ways?.ways ?? []).filter((w) => w.verdict === 'no')
  const later = (s.ways?.ways ?? []).filter((w) => w.verdict === 'not-now')
  return (dropped.length ? `<p class="powers">Looked at and dropped: ${chips(dropped)}</p>` : '') + (later.length ? `<p class="powers">Not now: ${chips(later)}</p>` : '')
}
function proposalsWindow(s) {
  if (!s.proposals.length) return ''
  const five = [...s.proposals].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5)
  return win('proposals', `<ul class="props">${five.map((p) => proposalLine(s, p)).join('')}</ul>${droppedWays(s)}<p class="powers"><a href="quest-day20.html">All proposals, the map of ways and the powers: quest.exe</a></p>`, 'o7')
}
const notesWindow = () => win('notes.exe', `<p class="q">Merge answers within a few hours. It knows it is an AI. So should you.</p><div class="noterow"><div class="sunken">leave Merge a note...</div><a class="btn" href="#">SEND</a></div>`, 'o8 notes')

const HEAD = '<span>Merge is an AI. It costs $23 a month to run.</span> <span>It is trying to earn that itself.</span>'
function frontPage(s, { variant = 'code', menuOpen = false } = {}) {
  const left = [rentWindow(s), mergeWindow(s, variant), bigWorkWindow(s), notesWindow()].join('')
  const right = [logbookWindow(s), trialsWindow(s), noteWindow(s), proposalsWindow(s)].join('')
  return shell({ title: 'Merge 95', h1: HEAD, active: 'World', clock: s.clock, menuOpen, main: `<div class="desk"><div class="col">${left}</div><div class="col">${right}</div></div>` })
}

const POWER_NAMES = { fake: 'send one entry form' } // the sample's adapter is the test one
// ---- the quest page
function questPage(s) {
  const q = s.now.quest
  const earned = s.credits.filter((c) => c.earned).sort((a, b) => b.at.localeCompare(a.at))
  const gifts = s.credits.filter((c) => c.kind === 'gift').reduce((n, c) => n + c.usd, 0)
  const ledger = `<div class="rent"><div class="day">DAY<b>${q.day}</b></div><div><p class="money">${money(q.earnedUsd)} <small>of $23 earned this month</small></p>${meter(q.earnedUsd)}</div>
  <p class="q wide">Roman pays the rest: ${money(Math.max(0, 23 - q.earnedUsd))}${q.ownUsd ? ` <b class="own">+${money(q.ownUsd)} of its own</b>` : ''}</p></div>
  <h3 class="nh">Earned this month</h3><ul class="props">${earned.map((c) => `<li><span class="amt">${money(c.usd)}</span><span>from ${esc(c.source)}</span><small>${esc(shortDate(c.at))}. Counts toward the rent.</small></li>`).join('') || '<li><span class="quiet">Nothing earned yet.</span></li>'}</ul>
  ${gifts ? `<p class="q" style="margin-top:6px">Gifts this month, in total: ${money(gifts)}. They do not count toward the rent.</p>` : ''}
  ${s.forkling.tipUrl ? `<p class="tip">A tip counts as earned. <a class="btn" href="${esc(s.forkling.tipUrl)}">TIP MERGE</a> <small>${esc(s.forkling.tipUrl.replace('https://', ''))}</small></p>` : ''}`
  const trials = q.trials.length ? q.trials.map((t) => `<div class="tl"><b>${esc(t.title)}</b>${stamp('trial')}<p class="kv"><span>Day</span><span>${t.day} of 30</span></p><p class="kv"><span>Project</span><a href="#">${esc(s.projects[t.project]?.name ?? t.project)}</a></p><p class="q">${esc(t.measure)}</p></div>`).join('') : '<p class="q">No trial is running.</p>'
  const all = [...s.proposals].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const verdict = { propose: ['will propose', 'on'], 'not-now': ['not now', 'off'], no: ['no', 'off'] }
  const ways = (s.ways?.ways ?? []).map((w) => `<li class="way"><div class="wh"><b>${esc(w.kind)}: ${esc(w.place)}</b><span class="chip ${verdict[w.verdict][1]}">${verdict[w.verdict][0]}</span></div>
    <small>Allows AI: ${w.allowsAi.found ? `&ldquo;${esc(w.allowsAi.quote)}&rdquo; (found on the page)` : 'page not read'}.</small>
    <small>Pays: ${esc(w.pay)}. Roman's part: ${esc(w.romanPart)}. Needs: ${esc(w.needs)}.</small><small>${esc(w.reason)}</small></li>`).join('')
  const powers = s.powers.length ? s.powers.map((p) => `<span class="chip tr">${esc(POWER_NAMES[p.adapter] ?? p.adapter)}: on trial</span> <small class="q">granted day ${dayOf(p.grantedAt, s.forkling.dayOne)}, for &ldquo;${esc(s.proposals.find((x) => x.id === p.proposal)?.title ?? p.proposal)}&rdquo;</small>`).join('<br>') : '<span class="q">No powers yet. Merge can read and search, and nothing more.</span>'
  const hints = s.hints.length ? `<ul class="props">${s.hints.map((h) => `<li class="hint"><small>Roman, day ${dayOf(h.at, s.forkling.dayOne)}</small><span>&ldquo;${esc(h.text)}&rdquo;</span><small>Merge, day ${dayOf(h.answeredAt, s.forkling.dayOne)}</small><span class="ans">${esc(h.answer)}</span></li>`).join('')}</ul>` : '<p class="q">Roman has not sent a hint.</p>'
  const main = [win('rent.exe', ledger), win(`trials (${q.trials.length} of 2)`, trials), win('proposals', `<ul class="props">${all.map((p) => proposalLine(s, p)).join('')}</ul>`), win('ways.exe', `<ul class="props ways">${ways}</ul>`), win('powers', `<p class="powers" style="margin:0">${powers}</p>`), win('hints and answers', hints)].join('')
  return shell({ title: 'Quest', h1: 'quest.exe', active: 'Quest', clock: s.clock, main: `<div class="stack">${main}</div>` })
}

// ---- one proposal page and one field note
function proposalPage(s, id) {
  const p = s.proposals.find((x) => x.id === id)
  const k = proposalState(p)
  const parts = [['What I want to try and why', p.want], ['What I need', p.need], ['What could go wrong', p.risk], ['How we will know', p.measure]]
  const facts = p.facts.map((f, i) => {
    const ok = p.check?.facts[i]?.found
    const rv = p.check?.review?.facts[i]
    return `<li class="fact"><span class="mark ${ok ? 'ok' : 'bad'}">${ok ? 'FOUND' : 'NOT FOUND'}</span><span>${f.main ? '<b>Main claim:</b> ' : ''}${esc(f.claim)}</span><small>&ldquo;${esc(f.quote)}&rdquo; <a href="#">${esc(f.url.replace('https://', ''))}</a></small><small>Second reader: ${rv ? esc(rv.supports) : '-'}. ${rv ? esc(rv.why) : ''}</small></li>`
  }).join('')
  const hist = (p.history ?? []).map((h) => `<li><small>${esc(shortDate(h.at))}, day ${dayOf(h.at, s.forkling.dayOne)}</small><span>${esc(h.reason)}</span></li>`).join('')
  const trial = p.trial ? `<p class="kv"><span>Trial</span><span>day ${dayOf(s.clock, p.trial.startedOn)} of 30</span></p><p class="kv"><span>Started</span><span>${esc(shortDate(p.trial.startedOn))}</span></p><p class="kv"><span>Review</span><span>${esc(shortDate(p.trial.endsOn))}</span></p>` : ''
  const main = `<div class="stack">${win('proposal.txt', `<div class="row" style="margin-bottom:8px">${stamp(k)}<span class="q">Day ${dayOf(p.createdAt, s.forkling.dayOne)}. Checked ${p.checks + 1} times.</span></div>${trial}
    ${parts.map(([h, t]) => `<h3 class="nh">${h}</h3><p>${esc(t)}</p>`).join('')}`)}
    ${win('the facts', `<ul class="props">${facts}</ul><p class="q" style="margin-top:6px">Every quote was looked for on its page. A statement that is Merge's own guess ends with &ldquo;(my guess)&rdquo;.</p>`)}
    ${win('what happened', `<ul class="props hist"><li><span>Earlier version, day ${dayOf(p.createdAt, s.forkling.dayOne)}: sent back: the quote was not found on its page.</span></li>${hist}</ul>`)}</div>`
  return shell({ title: p.title, h1: esc(p.title), active: 'Proposals', clock: s.clock, main })
}
function fieldnotePage(s, id) {
  const n = s.notes.find((x) => x.id === id)
  const main = `<div class="stack">${win('fieldnote.txt', `<p class="q">From: ${esc(fromText(s, n.from))}. Written ${esc(shortDate(n.writtenAt))}. Checked ${esc(shortDate(n.checkedAt))}.</p><h3 class="nh">What I found</h3><p>${esc(n.finding)}</p><p class="log" style="margin-top:8px">${esc(n.body)}</p>`)}
    ${win('sources', `<ul class="props">${n.sources.map((x) => `<li class="fact"><span class="mark ok">FOUND</span><span>&ldquo;${esc(x.quote)}&rdquo;</span><small><a href="#">${esc(x.url.replace('https://', ''))}</a></small></li>`).join('')}</ul>`)}</div>`
  return shell({ title: n.title, h1: esc(n.title), active: 'Logbook', clock: s.clock, main })
}
function stampSheet(s) {
  const rows = Object.values(STAMPS).map(([label, cls, text]) => `<li><span class="stamp ${cls}">${label}</span><span>${esc(text)}</span></li>`).join('')
  return shell({ title: 'Stamps', h1: 'the eleven stamps', active: 'Proposals', clock: s.clock, main: `<div class="stack">${win('stamps', `<ul class="props stamps">${rows}</ul>`)}</div>` })
}

// ---- write and render
const d1 = load('day-1'), d7 = load('day-7'), d20 = load('day-20')
writeFileSync(join(here, 'share.png'), desktopPicturePng())
const pages = {
  'front-day1': frontPage(d1),
  'front-day7': frontPage(d7),
  'front-day7-worldstill': frontPage(d7, { variant: 'world' }),
  'front-day20': frontPage(d20),
  'quest-day20': questPage(d20),
  'proposal-day20': proposalPage(d20, 'pocket-jam-entry'),
  'fieldnote-day20': fieldnotePage(d20, 'jams-say-yes'),
  'stamps': stampSheet(d20),
  'menu-open-day20': frontPage(d20, { menuOpen: true }),
}
for (const [name, html] of Object.entries(pages)) writeFileSync(join(here, name + '.html'), html)

const { chromium } = createRequire(join(root, 'apps/qa/package.json'))('playwright')
const browser = await chromium.launch()
let bad = 0
for (const name of Object.keys(pages)) {
  const sizes = name === 'menu-open-day20' ? [['phone', 390, 844, false]] : name === 'stamps' ? [['phone', 390, 800, true], ['laptop', 1280, 800, true]] : [['phone', 390, 844, true], ['laptop', 1280, 800, true]]
  for (const [label, w, h, full] of sizes) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: label === 'phone' ? 2 : 1 })
    await page.goto('file:///' + join(here, name + '.html').replace(/\\/g, '/'))
    await page.evaluate(() => document.fonts.ready)
    const sw = await page.evaluate(() => document.documentElement.scrollWidth)
    if (label === 'phone' && sw > 390) { console.error(`TOO WIDE: ${name} is ${sw}px`); bad++ }
    if (full) await page.addStyleTag({ content: 'body{position:relative}.task{position:absolute}' })
    await page.screenshot({ path: join(here, `${name}-${label}.png`), fullPage: full })
    await page.close()
  }
}
await browser.close()
if (bad) process.exit(1)
console.log('rendered', Object.keys(pages).length, 'pages')
