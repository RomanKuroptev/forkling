import { describe, expect, it } from 'vitest'
import { blockedBy } from '@forkling/mind/src/web/blocklist.ts'
import { checkNeverBlocked, NEVER_HOSTS } from '../src/sources/list.ts'

describe('sources.never-blocked (decided 7.3)', () => {
  it('passes with the engine blocklist', () => {
    expect(checkNeverBlocked((h) => blockedBy(h))).toEqual([])
    expect(NEVER_HOSTS).toEqual(['reddit.com', 'redd.it', 'knowyourmeme.com'])
  })

  it('names each never host the blocklist lets through', () => {
    const f = checkNeverBlocked((h) => (h.endsWith('reddit.com') ? null : 'blocked'))
    expect(f.map((x) => x.fingerprint)).toEqual(['sources.never-blocked|reddit.com', 'sources.never-blocked|www.reddit.com'])
  })
})
