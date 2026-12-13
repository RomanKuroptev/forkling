import { describe, expect, it } from 'vitest'
import { quoteOnPage } from '../src/proposals/match.ts'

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
  // "-" then a digit is not an end separator, so a range or a date after the quote does not refuse it (the rule as written).
  ['the prize is $5', 'Rules: the prize is $5-10 a week.', true],
  ['the date is 2026', 'Rules: the date is 2026-12-09.', true],
]

describe('a quoted number is never cut short (the third check of #545)', () => {
  it('has at least 30 cases', () => expect(cases.length).toBeGreaterThanOrEqual(30))
  it.each(cases)('%j on %j: %s', (quote, page, found) => {
    expect(quoteOnPage(quote, page)).toBe(found)
  })
})
