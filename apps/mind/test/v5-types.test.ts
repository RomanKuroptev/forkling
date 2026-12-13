import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { costUsd, SEARCH_USD, type ModelId, type Usage } from '../src/budget.ts'
import { FORKLING_MARK, MERGE_WRITES, type IssueClient } from '../src/issues-types.ts'
import { effortFor, V5_CALL_KINDS, type CallKind, type LlmClient, type LlmRequest } from '../src/llm.ts'

const base = { model: 'claude-haiku-5-5' as const, system: 's', user: 'u', maxTokens: 10, effort: 'low' as const, schema: z.object({}) }

describe('the v5 call kinds and models (decided 9)', () => {
  it('adds the ten kinds, and the Opus jobs think at medium', () => {
    expect([...V5_CALL_KINDS]).toEqual(['search', 'propose', 'factcheck', 'notecheck', 'actcheck', 'trialreview', 'scout', 'fieldnote', 'buildplan', 'buildreview'])
    for (const kind of ['scout', 'propose', 'trialreview', 'buildplan', 'buildreview'] as const) expect(effortFor(kind), kind).toBe('medium')
    expect(effortFor('search')).toBe('low')
  })

  it('prices Opus at $4 in and $20 out a million tokens, and a search at a cent', () => {
    const model: ModelId = 'claude-opus-5-5'
    expect(costUsd(model, { input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0 })).toBeCloseTo(4, 10)
    expect(costUsd(model, { input: 0, cacheRead: 0, cacheWrite: 0, output: 1_000_000 })).toBeCloseTo(20, 10)
    expect(SEARCH_USD).toBe(0.01)
    const usage: Usage = { input: 1, cacheRead: 0, cacheWrite: 0, output: 1, searches: 2 }
    expect(usage.searches).toBe(2)
  })

  it('lets only a search call carry a tool, and only web search (a compile-time rule)', () => {
    const search: LlmRequest<unknown, 'search'> = { ...base, kind: 'search', tools: ['web_search'] }
    // @ts-expect-error: no other kind may carry a tool.
    const propose: LlmRequest<unknown, 'propose'> = { ...base, kind: 'propose', tools: ['web_search'] }
    // @ts-expect-error: a request of any kind may not carry one either.
    const any: LlmRequest = { ...base, kind: 'decide' as CallKind, tools: ['web_search'] }
    // @ts-expect-error: and search carries no other tool.
    const other: LlmRequest<unknown, 'search'> = { ...base, kind: 'search', tools: ['code_execution'] }
    const client = { complete: async () => ({ parsed: null, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, stopReason: null }) } as unknown as LlmClient
    void client.complete({ ...base, kind: 'search', tools: ['web_search'] })
    // @ts-expect-error: through the client too.
    void client.complete({ ...base, kind: 'scout', tools: ['web_search'] })
    expect([search.tools, propose.kind, any.kind, other.kind]).toEqual([['web_search'], 'propose', 'decide', 'search'])
  })
})

describe('the issue client (decided 2, 13.2)', () => {
  it('has exactly these functions, and none that sets a label', () => {
    expectTypeOf<keyof IssueClient>().toEqualTypeOf<'openIssue' | 'lockIssue' | 'readIssue' | 'comment' | 'pinned' | 'findByMarker'>()
    expect(MERGE_WRITES).toBe('Merge (an AI) writes:')
    expect(FORKLING_MARK).toBe('<!-- forkling -->')
  })
})
