// The code half of the proposal check: fetch each fact's page and look for the quote word for word.
// usage: node factcheck.mjs <proposal.md> <pagesDir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const [file, pagesDir] = process.argv.slice(2)
mkdirSync(pagesDir, { recursive: true })
const md = readFileSync(file, 'utf8')
const facts = []
let cur = null
for (const raw of md.split(/\r?\n/)) {
  const line = raw.replace(/^[\s\-*\d.]+/, '').replace(/\*\*/g, '')
  const m = /^(claim|page|quote)\s*:\s*(.*)$/i.exec(line)
  if (!m) continue
  const k = m[1].toLowerCase()
  if (k === 'claim') { cur = { claim: m[2].trim() }; facts.push(cur) }
  else if (cur) cur[k] = m[2].trim()
}
const norm = (s) => s.normalize('NFKC').replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/[\u2010-\u2015]/g, '-').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
const out = []
let i = 0
for (const f of facts) {
  i++
  const r = { n: i, claim: f.claim, page: f.page, quote: f.quote, result: '' }
  const q = (f.quote || '').replace(/^["'\u201c]+|["'\u201d]+$/g, '')
  try {
    if (!/^https:\/\//.test(f.page || '')) throw new Error('no https address')
    const res = await fetch(f.page, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'forkling-factcheck/0.1 (read-only)' } })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const t = text(await res.text())
    writeFileSync(`${pagesDir}/${file.split(/[\/]/).pop().replace('.md', '')}-fact-${i}.txt`, `SOURCE: ${f.page}\n\n` + t.replace(/\s+/g, ' ').slice(0, 60000))
    r.result = q.length < 12 ? 'QUOTE TOO SHORT' : norm(t).includes(norm(q)) ? 'FOUND' : 'NOT FOUND ON PAGE'
  } catch (e) { r.result = 'COULD NOT READ PAGE (' + e.message + ')' }
  out.push(r)
}
for (const r of out) console.log(`${r.n}. ${r.result}\n   claim: ${r.claim}\n   page: ${r.page}\n   quote: ${r.quote}\n`)
console.log(`${out.filter((r) => r.result === 'FOUND').length} of ${out.length} quotes found word for word`)
