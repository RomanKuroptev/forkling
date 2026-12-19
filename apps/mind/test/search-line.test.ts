import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Decision, DecisionV5, planStepFrom } from '../src/decision.ts'
import { outputFormat, type LlmClient, type LlmRequest } from '../src/llm.ts'
import { buildSystem } from '../src/prompts.ts'
import { WANDER_SEARCH } from '../src/prompts/system.ts'
import { searchHere } from '../src/tick/search-here.ts'
import { createSharedWebState } from '../src/web/fetch.ts'
import type { TickDeps } from '../src/tick/context.ts'
import { DEFAULT_SEED } from '../src/seed.ts'
import { loadSpecies } from '../src/species.ts'
import { runTick } from '../src/tick.ts'
import { SEARCH_QUERY_MAX, SEARCHES_PER_DAY, type SearchSource } from '../src/web/search.ts'
import { noBatch } from './noBatch.ts'
import { waysToEarnIn } from './ways-to-earn.ts'

/**
 * The wander line tells Merge it can search, only where it can (v5 on and a search source in the tick). The first run with real models
 * never searched: the plan schema had `query`, and no prompt said what it was.
 */

const wanderOf = (system: string) => system.split('\n').find((l) => l.startsWith('- wander:'))!
const v4 = buildSystem({ seed: DEFAULT_SEED })
// The v5 system prompt where no search can run: the purpose lines and the propose verb are there (they are pinned in purpose.test.ts).
const v5 = buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [] } })
const searching = buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [] }, search: true })

describe('the wander line where Merge can search (v5)', () => {
  it('is pinned word for word', async () => {
    await expect(wanderOf(searching)).toMatchFileSnapshot('golden/v5-wander-search.txt')
  })
  it('adds only its own text to the v4 line and changes nothing else in the v5 system prompt', () => {
    // Under v5 the line is its own from 19 December 2026: Merge chooses where a trip starts, with no starting points.
    expect(wanderOf(v5)).not.toBe(wanderOf(v4))
    expect(wanderOf(v5)).not.toMatch(/starting point|front page|door/)
    expect(wanderOf(searching)).toBe(wanderOf(v5) + WANDER_SEARCH)
    expect(searching.replace(wanderOf(searching), wanderOf(v5))).toBe(v5)
    expect(searching.length).toBe(v5.length + WANDER_SEARCH.length)
  })
  it('says what the query is, what happens, the limits from the code, and that the public web is open', () => {
    const line = wanderOf(searching)
    expect(line).toContain(`set query to the words to look for (at most ${SEARCH_QUERY_MAX} characters)`)
    expect(line).toContain(`At most ${SEARCHES_PER_DAY} searches a day`)
    expect(line).toMatch(/the trip starts from a page the search found/)
    // Roman's cut, 14 December 2026: the sentence ends at "find out".
    expect(line).toContain(' characters). The target is then what you want to find out. The step searches first, and the trip starts from a page the search found, if one is worth reading.')
    expect(line.slice(wanderOf(v5).length)).not.toMatch(/in your own words|matched with titles/)
    expect(line).toMatch(/joins the pages you have been shown/)
    expect(line).toMatch(/any public site that is not blocked/)
    expect(SEARCH_QUERY_MAX).toBe(200)
    expect(SEARCHES_PER_DAY).toBe(20)
  })
  it('names no way to earn, no site and no topic', () => {
    const added = wanderOf(searching).slice(wanderOf(v4).length)
    expect(waysToEarnIn(added)).toEqual([])
    expect(added).not.toMatch(/https?:|www\.|\.(com|org|net|io)\b/i)
    expect(added).not.toMatch(/rent|money|earn|pay|\$/i)
    expect(added).not.toMatch(/such as|for example|like\b|e\.g\./i)
  })
  it('is the v4 prompt byte for byte with v5 off, and the v5 prompt byte for byte with v5 on where no search can run', () => {
    expect(buildSystem({ seed: DEFAULT_SEED, search: false })).toBe(v4)
    expect(buildSystem({ seed: DEFAULT_SEED, search: undefined })).toBe(v4)
    expect(buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [] }, search: false })).toBe(v5)
    expect(buildSystem({ seed: DEFAULT_SEED, v5: { blocks: [] }, search: undefined })).toBe(v5)
    expect(v4).not.toMatch(/search the web/)
    expect(v5).not.toMatch(/search the web/)
  })
})

describe('the query field of a v5 plan step', () => {
  const stepSchema = (schema: unknown) => JSON.stringify(schema)
  it('carries a description the model sees, only in the v5 answer', () => {
    const v5 = stepSchema(outputFormat(DecisionV5).schema)
    expect(v5).toContain(`A wander's web search: the words to look for, at most ${SEARCH_QUERY_MAX} characters. Null when the step does not search.`)
    expect(stepSchema(outputFormat(Decision).schema)).not.toContain('query')
  })
  it('a real-shaped answer becomes a plan step with its query (the plan rule is tested in packages/sim: mind-plan-v5.test.ts)', () => {
    const answer = { verb: 'wander', target: 'what small web toys people share', reason: 'I want to see what is out there.', minutes: 30, wantId: null, deep: null, size: null, plain: 'searching the web', proposal: null, kind: null, query: ' small web toys people share ' }
    const step = planStepFrom(answer)
    expect(step).toMatchObject({ verb: 'wander', targetId: 'what small web toys people share', query: 'small web toys people share' })
  })
})

const merge = fileURLToPath(new URL('../../../templates/merge', import.meta.url))
const world = fileURLToPath(new URL('../../../templates/forkling-world', import.meta.url))
const cat = loadSpecies('cat')
const NOW = '2026-11-03T09:00:00Z'

let dir: string
const file = (rel: string) => join(dir, rel)
const fresh = () => {
  dir = mkdtempSync(join(tmpdir(), 'search-line-'))
  copyFileSync(join(merge, 'forkling.json'), file('forkling.json'))
  mkdirSync(file('places'))
  mkdirSync(file('mind'))
  copyFileSync(join(world, 'places/home.json'), file('places/home.json'))
  copyFileSync(join(world, 'places/workshop.json'), file('places/workshop.json'))
}
beforeEach(fresh)
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const rest = { thought: 'Quiet.', longGoal: null, dropLongGoal: false, plan: [{ verb: 'rest', target: null, reason: 'Rest.', minutes: 30, wantId: null, deep: null, size: null }], planReason: 'A rest.', stayUpLate: null }
const noSearch: SearchSource = async () => ({ results: [], searches: 0, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 } })

// The open web as the server gives it, with nothing behind it: every fetch (the day's front pages) fails at once, and nothing leaves the test.
const noNetwork = {
  web: { sleep: async () => {}, resolver: async () => ['93.184.215.14'], shared: createSharedWebState(), unpinnedForTests: true, fetchImpl: (async () => new Response('down', { status: 500 })) as typeof fetch },
  openWeb: { selfAddresses: ['203.0.114.7'] },
} satisfies Pick<TickDeps, 'web' | 'openWeb'>

async function systemsOf(options: { v5: boolean; search: boolean; openWeb?: boolean }): Promise<string[]> {
  if (options.v5) writeFileSync(file('mind/config.json'), JSON.stringify({ v5: { on: true } }))
  const seen: string[] = []
  const llm: LlmClient = {
    ...noBatch,
    async complete<T>(req: LlmRequest<T>) {
      seen.push(req.system)
      return { parsed: rest as T, stopReason: 'end_turn', usage: { input: 800, cacheRead: 0, cacheWrite: 0, output: 200 } }
    },
  }
  await runTick(dir, { now: new Date(NOW), llm, pack: cat.pack, behaviors: cat.behaviors, speciesPersona: cat.persona, ...(options.search ? { search: noSearch } : {}), ...(options.openWeb === false ? {} : noNetwork) })
  expect(seen.length).toBeGreaterThan(0)
  return seen
}

describe('the tick tells Merge it can search only where it can', () => {
  it('with v5 on and a search source', async () => {
    for (const system of await systemsOf({ v5: true, search: true })) expect(wanderOf(system)).toBe(wanderOf(searching))
  })
  it('not with a search source and no open web: a search there finds pages the trip could not read, and the wander step says "search is not available here"', async () => {
    for (const system of await systemsOf({ v5: true, search: true, openWeb: false })) expect(wanderOf(system)).toBe(wanderOf(v5))
  })
  it('by one rule, the same for the search line, the plan check and the wander step', () => {
    const search = noSearch
    expect(searchHere({ search, ...noNetwork }, true)).toBe(true)
    // With v5 off the fetcher never gets the open web from the tick.
    expect(searchHere({ search, ...noNetwork }, false)).toBe(false)
    expect(searchHere({ ...noNetwork }, true)).toBe(false)
    expect(searchHere({ search, web: noNetwork.web }, true)).toBe(false)
    expect(searchHere({ search, openWeb: noNetwork.openWeb }, true)).toBe(false)
    // A test may give the fetcher the open web in `web` itself.
    expect(searchHere({ search, web: { ...noNetwork.web, open: { blocklist: [] } } }, true)).toBe(true)
  })
  it('not with v5 on and no search source', async () => {
    for (const system of await systemsOf({ v5: true, search: false })) expect(wanderOf(system)).toBe(wanderOf(v5))
  })
  it('not with v5 off, whatever the tick was given', async () => {
    for (const system of await systemsOf({ v5: false, search: true })) expect(wanderOf(system)).toBe(wanderOf(v4))
  })
  it('with v5 off the whole system prompt is byte for byte the same with a search source and without one', async () => {
    const withSource = await systemsOf({ v5: false, search: true })
    rmSync(dir, { recursive: true, force: true })
    fresh()
    const without = await systemsOf({ v5: false, search: false })
    expect(withSource).toEqual(without)
    for (const system of withSource) expect(system).not.toMatch(/search the web|## Your purpose/)
  })
})
