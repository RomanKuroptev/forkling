import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import { anthropicClient, isSearchOff, searchHitsOf, searchParams, SearchOffError, searchUsageOf, WEB_SEARCH_TOOL, type SearchRequest } from '../src/llm.ts'

const request: SearchRequest = {
  kind: 'search',
  tools: ['web_search'],
  model: 'claude-haiku-5-5',
  system: 'run one search',
  user: '<data>pigments</data>',
  blockedDomains: ['reddit.com', 'x.com'],
  maxUses: 1,
  maxTokens: 512,
}

// The shapes below are the ones in the web search tool's documentation (platform.claude.com, web-search-tool, "Response" and "Errors").
const response = [
  { type: 'text', text: "I'll search." },
  { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'natural pigments history' } },
  {
    type: 'web_search_tool_result',
    tool_use_id: 'srvtoolu_1',
    content: [
      { type: 'web_search_result', url: 'https://en.wikipedia.org/wiki/Pigment', title: 'Pigment - Wikipedia', encrypted_content: 'x', page_age: 'April 30, 2025' },
      { type: 'web_search_result', url: 'https://example.org/ochre', title: 'Ochre', encrypted_content: 'y', page_age: null },
    ],
  },
  {
    type: 'text',
    text: 'done',
    citations: [{ type: 'web_search_result_location', url: 'https://en.wikipedia.org/wiki/Pigment', title: 'Pigment', encrypted_index: 'z', cited_text: 'A pigment is a powder used to add color.' }],
  },
]

describe('the search call (lane A, decided 7.11)', () => {
  it('sends web search alone: the 20260318 version, called directly, with max uses and the blocked domains, and no structured output', () => {
    const p = searchParams(request)
    expect(p.tools).toEqual([{ type: WEB_SEARCH_TOOL, name: 'web_search', max_uses: 1, allowed_callers: ['direct'], blocked_domains: ['reddit.com', 'x.com'] }])
    expect(WEB_SEARCH_TOOL).toBe('web_search_20260318')
    expect(p.output_config).toEqual({ effort: 'low' })
    expect(p.thinking).toEqual({ type: 'disabled' })
  })

  it('leaves blocked_domains out when the list is empty (the API refuses an empty list)', () => {
    expect(searchParams({ ...request, blockedDomains: [] }).tools[0]).not.toHaveProperty('blocked_domains')
  })

  it('reads the hits from the result blocks, with the citation that points at each, and the queries the model ran', () => {
    const got = searchHitsOf(response)
    expect(got.queries).toEqual(['natural pigments history'])
    expect(got.errors).toEqual([])
    expect(got.hits).toEqual([
      { url: 'https://en.wikipedia.org/wiki/Pigment', title: 'Pigment - Wikipedia', pageAge: 'April 30, 2025', cited: 'A pigment is a powder used to add color.' },
      { url: 'https://example.org/ochre', title: 'Ochre', pageAge: null, cited: null },
    ])
  })

  it('never takes an address from the model text', () => {
    const got = searchHitsOf([{ type: 'text', text: 'see https://evil.example/' }])
    expect(got.hits).toEqual([])
  })

  it('gives the error code of a result block that is an error (HTTP 200)', () => {
    const got = searchHitsOf([{ type: 'web_search_tool_result', tool_use_id: 's', content: { type: 'web_search_tool_result_error', error_code: 'too_many_requests' } }])
    expect(got).toEqual({ hits: [], errors: ['too_many_requests'], queries: [] })
  })

  it('reads the search count from usage.server_tool_use.web_search_requests', () => {
    expect(searchUsageOf({ input_tokens: 100, output_tokens: 5, server_tool_use: { web_search_requests: 1 } })).toEqual({ input: 100, cacheRead: 0, cacheWrite: 0, output: 5, searches: 1 })
    expect(searchUsageOf({ input_tokens: 100, output_tokens: 5 }).searches).toBe(0)
  })

  it('knows the 400 that says web search is not enabled', () => {
    const off = Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Web search is not enabled for this organization."}}'), { status: 400 })
    expect(isSearchOff(off)).toBe(true)
    expect(isSearchOff(Object.assign(new Error('max_tokens too large'), { status: 400 }))).toBe(false)
    expect(isSearchOff(Object.assign(new Error('web search is not enabled'), { status: 500 }))).toBe(false)
  })

  it('the client turns that 400 into SearchOffError and other answers into hits and usage', async () => {
    const off = Object.assign(new Error('Web search is not enabled for this organization'), { status: 400 })
    const create = vi.fn().mockRejectedValueOnce(off).mockResolvedValueOnce({ content: response, usage: { input_tokens: 900, output_tokens: 3, server_tool_use: { web_search_requests: 1 } }, stop_reason: 'end_turn' })
    const client = anthropicClient({ messages: { create } } as unknown as Anthropic)
    await expect(client.search!(request)).rejects.toBeInstanceOf(SearchOffError)
    const got = await client.search!(request)
    expect(got.hits).toHaveLength(2)
    expect(got.usage.searches).toBe(1)
    expect(create.mock.calls[1]![0].tools[0].type).toBe('web_search_20260318')
  })

  it('never lets the SDK retry a search (each try could be billed)', async () => {
    const create = vi.fn().mockResolvedValue({ content: [], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' })
    await anthropicClient({ messages: { create } } as unknown as Anthropic).search!(request)
    expect(create.mock.calls[0]![1]).toEqual({ maxRetries: 0 })
  })

  it('on a 400 for an invalid blocked domain tries once more without the list, and never takes it for search off', async () => {
    const bad = Object.assign(new Error('400 blocked_domains: invalid domain "x..y"'), { status: 400 })
    const create = vi.fn().mockRejectedValueOnce(bad).mockResolvedValueOnce({ content: response, usage: { input_tokens: 9, output_tokens: 1, server_tool_use: { web_search_requests: 1 } }, stop_reason: 'end_turn' })
    const got = await anthropicClient({ messages: { create } } as unknown as Anthropic).search!(request)
    expect(got.hits).toHaveLength(2)
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[1]![0].tools[0]).not.toHaveProperty('blocked_domains')
    const twice = vi.fn().mockRejectedValue(bad)
    await expect(anthropicClient({ messages: { create: twice } } as unknown as Anthropic).search!(request)).rejects.not.toBeInstanceOf(SearchOffError)
    expect(twice).toHaveBeenCalledTimes(2)
  })

  it('does not retry other errors', async () => {
    const create = vi.fn().mockRejectedValue(Object.assign(new Error('overloaded'), { status: 529 }))
    await expect(anthropicClient({ messages: { create } } as unknown as Anthropic).search!(request)).rejects.toThrow('overloaded')
    expect(create).toHaveBeenCalledTimes(1)
  })
})
