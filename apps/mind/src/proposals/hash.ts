import { createHash } from 'node:crypto'
import type { Proposal } from '@forkling/schema'

/**
 * The hash of a proposal's text (the reviews of #542 and #545): what Roman reads and what the check checked. A check passes only the
 * text it read, and a yes binds only the text Roman saw, needs included.
 */
export function proposalHash(p: Pick<Proposal, 'title' | 'want' | 'need' | 'risk' | 'measure' | 'facts' | 'needs' | 'opens'>): string {
  const canonical = JSON.stringify({
    title: p.title,
    want: p.want,
    need: p.need,
    risk: p.risk,
    measure: p.measure,
    facts: p.facts.map((f) => ({ claim: f.claim, url: f.url, quote: f.quote, main: f.main })),
    needs: [...p.needs],
    opens: p.opens,
  })
  return createHash('sha256').update(canonical).digest('hex')
}
