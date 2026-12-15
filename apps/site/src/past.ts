import { esc } from './md.ts'
import type { V1Save } from './v1.ts'

/**
 * Past lives (decided 10.7: the last of the menu's eight). One page, `/past/`, that lists each earlier life the world keeps: the
 * lives a fresh start put away (`archive/v1/`, `archive/v2/`), and what it wrote before it built a world (`archive/journal/`). Each
 * links to that life's own pages, which are kept as they were. Only for a world with `v5.on`.
 */
export interface PastLife {
  /** `v1`, `v2`: the folder under `archive/`, and the address of its pages. */
  key: string
  save: V1Save
}

export const PAST_ABOUT = (name: string): string => `${name} has started again before. Each earlier life is kept as it was, and the ${name} you meet now does not remember any of it.`
export const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth']

/** "It ran from A to B. N logbook days." for a life with a diary; empty for one with none. `date` writes a day the short v5 way ("2 Nov 2026"). */
function ran(save: V1Save, date: (d: string) => string): string {
  const first = save.journal.at(-1)?.date
  const last = save.journal[0]?.date
  if (!first || !last) return ''
  const n = save.journal.length
  return `${first === last ? `It ran on ${date(first)}.` : `It ran from ${date(first)} to ${date(last)}.`} ${n} logbook ${n === 1 ? 'day' : 'days'}.`
}

export function pastBody(i: { name: string; lives: readonly PastLife[]; archived: number; date: (d: string) => string }): string {
  const rows = [
    ...[...i.lives].reverse().map((l) => `<li><a href="../${esc(l.key)}/">${esc(i.name)} ${esc(l.key)}</a>${ran(l.save, i.date) ? ` <span class="quiet">${esc(ran(l.save, i.date))}</span>` : ''}</li>`),
    ...(i.archived > 0 ? [`<li><a href="../archive/">Before the world</a> <span class="quiet">What it wrote before it started building a world. ${i.archived} ${i.archived === 1 ? 'entry' : 'entries'}.</span></li>`] : []),
  ]
  return ['<h1>Past lives</h1>', `<p class="quiet">${esc(PAST_ABOUT(i.name))}</p>`, `<ul class="q-lives">${rows.join('')}</ul>`].join('\n')
}
