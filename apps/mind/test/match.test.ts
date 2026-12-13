import { describe, expect, it } from 'vitest'
import { cutsNumber, quoteInHeldLine, quoteOnPage } from '../src/proposals/match.ts'

/**
 * The third check of #545: a quoted number is never cut short. When the quote ends in a digit, the page may not go on with one
 * separator from [.,' ] and a digit, a scale word or suffix, or "%" the quote lacks; when it starts with a number, the page may not
 * have a digit, a digit and a separator, or a minus sign (not a hyphen inside a word) just before it. Refusing is the safe direction.
 */

const NBSP = ' '
const NNBSP = ' '
const THIN = ' '

const cases: [quote: string, page: string, found: boolean][] = [
  // Cut short at the end: thousands, decimals, scale words, percent.
  ['the fee is 5', 'Rules: the fee is 5 000 kr a year.', false],
  ['the fee is 5', `Rules: the fee is 5${NBSP}000 kr a year.`, false],
  ['the fee is 5', `Rules: the fee is 5${NNBSP}000 kr a year.`, false],
  ['the fee is 5', `Rules: the fee is 5${THIN}000 kr a year.`, false],
  ['the fee is 5', "Rules: the fee is 5'000 kr a year.", false],
  ['the fee is 5', 'Rules: the fee is 5’000 kr a year.', false],
  ['entry costs $0', 'Rules: entry costs $0.50 a game.', false],
  ['the prize is $5', 'Rules: the prize is $5,000 in all.', false],
  ['the fee is 1', 'Rules: the fee is 1.5% of sales.', false],
  ['the fee is 1', 'Rules: the fee is 1% of sales.', false],
  ['the fee is 1', 'Rules: the fee is 1 % of sales.', false],
  ['the prize is 5', 'Rules: the prize is 5k for the winner.', false],
  ['the prize is 5', 'Rules: the prize is 5 k for the winner.', false],
  ['the prize is 5', 'Rules: the prize is 5K for the winner.', false],
  ['the prize is 5', 'Rules: the prize is 5 million in all.', false],
  ['the prize is 5', 'Rules: the prize is 5 M in all.', false],
  ['the prize is 5', 'Rules: the prize is 5bn in all.', false],
  ['the prize is 5', 'Rules: the prize is 5 thousand in all.', false],
  ['priset är 5', 'Regler: priset är 5 tusen kronor.', false],
  ['priset är 5', 'Regler: priset är 5 miljoner kronor.', false],
  ['priset är 5', 'Regler: priset är 5 miljarder kronor.', false],
  ['is version 3', 'This is version 3.1 of the rules.', false],
  // Cut short at the start: a digit, a digit and a separator, a minus sign.
  ['.50 per entry', 'The fee is 0.50 per entry.', false],
  ['000 kr is the fee', 'Rules: 15 000 kr is the fee.', false],
  ['000 kr is the fee', 'Rules: 15,000 kr is the fee.', false],
  ['10 points for a win', 'Scores: -10 points for a win.', false],
  ['10 points for a win', 'Scores: −10 points for a win.', false],
  ['3 is out now', 'Rules v3 is out now.', false],
  // What still matches: a quote that ends a sentence or a clause, a number standing on its own.
  ['the prize is $5', 'Rules: the prize is $5. Then we stop.', true],
  ['the prize is $5', 'Rules: the prize is $5, and no more.', true],
  ['the prize is $5', 'Rules: the prize is $5.', true],
  ['the prize is $5', 'Rules: the prize is $5', true],
  ['avgiften är 5', 'Regler: avgiften är 5,- kr per år.', true],
  ['entry costs $0', 'Rules: entry costs $0 for everyone.', true],
  ['entry costs $0.50', 'Rules: entry costs $0.50 a game.', true],
  ['the prize is $5,000', 'Rules: the prize is $5,000 in all.', true],
  ['the fee is 1.5%', 'Rules: the fee is 1.5% of sales.', true],
  ['the fee is 1%', 'Rules: the fee is 1% of sales.', true],
  ['the prize is 5', 'Rules: the prize is 5 more coins.', true],
  ['10 points for a win', 'Scores: 10 points for a win.', true],
  ['10 points for a win', 'Scores: top-10 points for a win.', true],
  // The fourth check: scale words in any form, scale abbreviations, ranges.
  ...['5 mkr', '5 Mkr', '5 tkr', '5 MSEK', '5 mn', '5 mln', '5 Mio.', '5 Millionen', '5 millions', '5 milliards', '5 millioner', '5 thousands', '5 trillion', '5 lakh', '5 crore', '5 t'].map(
    (p): [string, string, boolean] => ['the prize is 5', `Rules: the prize is ${p} in all.`, false],
  ),
  ['the prize is $5', 'Rules: the prize is $5 B in all.', false],
  ['the prize is $5', 'Rules: the prize is $5-10 a week.', false],
  ['the prize is $5', 'Rules: the prize is $5\u2013$10 a week.', false],
  ['the prize is $5', 'Rules: the prize is $5 \u2014 $10 a week.', false],
  ['the prize is 5', 'Rules: the prize is 5 to 10 coins.', false],
  ['10 points for a win', 'Scores: 5-10 points for a win.', false],
  ['10 points for a win', 'Scores: 5 \u2013 10 points for a win.', false],
  ['$10 for a win here', 'Scores: $5-$10 for a win here.', false],
  // A date after a quote that ends in its year is a dash and a digit: refused under the range rule, which is accepted (safe direction).
  ['the jam ends 2026', 'Rules: the jam ends 2026-12-09.', false],
  // Still found: units and words after a number, a dash with no digit after it.
  ...['5 km', '5 kg', '5 kr', '5 minutes', '5 members', '5 months'].map((p): [string, string, boolean] => ['the prize is 5', `Rules: the prize is ${p} away.`, true]),
  ['avgiften är 5', 'Regler: avgiften är 5,- kr per år.', true],
  ['the prize is $5', 'Rules: the prize is $5.- per person.', true],
  ['the prize is 5', 'Rules: the prize is 5 today, not more.', true],
]

describe('a quoted number is never cut short (the third check of #545)', () => {
  it('has at least 30 cases', () => expect(cases.length).toBeGreaterThanOrEqual(30))
  it.each(cases)('%j on %j: %s', (quote, page, found) => {
    expect(quoteOnPage(quote, page)).toBe(found)
  })
})

describe('a number cut at a separator (the fifth review of #548)', () => {
  const page = 'Rules. AI-assisted entries win prizes of up to $5,000 in total for each round.'
  it('refuses a quote that ends on a separator after a digit when the number goes on', () => {
    expect(quoteOnPage('entries win prizes of up to $5,', page)).toBe(false)
    expect(cutsNumber('up to $5,000', 0, 'up to $5,')).toEqual({ start: false, end: true })
    expect(quoteOnPage('entries win prizes of up to $5.', 'entries win prizes of up to $5.000 each')).toBe(false)
    // A real sentence end still matches.
    expect(quoteOnPage('the entry fee costs $5.', 'The entry fee costs $5. Then you wait.')).toBe(true)
  })
  it('refuses a quote that starts with a separator and a digit right after a digit', () => {
    expect(cutsNumber('$5,000 a year', 2, ',000 a year')).toMatchObject({ start: true })
    expect(quoteOnPage(',000 a year for each winner', 'It pays $5,000 a year for each winner.')).toBe(false)
  })
  it('a held line that ends or starts on a separator next to a digit, or in a short scale, is an unsafe edge', () => {
    const held = 'AI-assisted entries win prizes of up to $5,'
    expect(quoteInHeldLine('entries win prizes of up to $5', held)).toBe(false)
    expect(quoteInHeldLine(held, held)).toBe(false)
    expect(quoteInHeldLine('000 a year for each winner', ',000 a year for each winner')).toBe(false)
    for (const line of ['the fund pays out 5k', 'the fund pays out $5m', 'the fund pays out 5 mkr.']) expect(quoteInHeldLine(line, line), line).toBe(false)
    expect(quoteInHeldLine('the fund pays out', 'the fund pays out 5k')).toBe(true)
  })
})
