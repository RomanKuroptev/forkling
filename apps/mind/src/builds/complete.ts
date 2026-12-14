import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MindState, type BudgetCall } from '@forkling/schema'
import { livePrices, type Prices } from '@forkling/sim'
import { readMoney } from '../credits.ts'
import { canSpend, guardLedger, costUsd, estimateCallUsd, estimateTokens, MAX_PROMPT_TOKENS, monthOf, readBudgetNow, recordCall } from '../budget.ts'
import { v5OnIn } from '../acts/adapter.ts'
import { cacheFor, effortFor, stopFailure, thinkingFor, type LlmClient, type LlmResult } from '../llm.ts'
import { buildSystem } from '../prompts.ts'
import { DEFAULT_SEED } from '../seed.ts'
import type { Complete } from './tinker.ts'
import type { TickDeps } from '../tick/context.ts'
import { collect, V5_WORKER_BLOCKS } from '../tick/v5-seams.ts'

const readJson = (dir: string, rel: string): unknown => {
  try {
    return existsSync(join(dir, rel)) ? JSON.parse(readFileSync(join(dir, rel), 'utf8')) : null
  } catch {
    return null
  }
}

/** The prices `mind/state.json` holds (set again each Sunday), or none when it is missing or does not read. */
function storedPrices(dir: string): Partial<Prices> | undefined {
  const state = MindState.safeParse(readJson(dir, 'mind/state.json'))
  return state.success ? state.data.prices : undefined
}

/**
 * The model call a build worker's handler makes: the system prompt from the seed, the guards the tick's `ask` has (the prompt
 * size and the month's budget, read once from the ledger), and a list of what each call cost. Nothing is booked here: the worker
 * never writes `brain/budget.json`, so the costs go back in the result for the mind to book (spec 2.2).
 */
export function createWorkerComplete(o: { dir: string; llm: LlmClient; nowMs: number }): { complete: Complete; calls: BudgetCall[]; nowIso: string } {
  const nowIso = new Date(o.nowMs).toISOString()
  const seed = existsSync(join(o.dir, 'self/seed.md')) ? readFileSync(join(o.dir, 'self/seed.md'), 'utf8') : DEFAULT_SEED
  const page = existsSync(join(o.dir, 'self/page.md')) ? readFileSync(join(o.dir, 'self/page.md'), 'utf8') : ''
  // Spec v5: the worker's calls carry the purpose and what stays closed like the tick's, only while the switch is on (decided 1.1), at
  // the prices in force (the tick's `livePrices`; the starting prices when the state does not read). The powers block is left out: the
  // worker knows no adapters and drafts no act, so the block could only say "no power is granted" when one is (the safety review of
  // #597). The search line is left out too: a worker cannot search.
  const v5 = v5OnIn(o.dir)
  const system = buildSystem({ seed, page, ...(v5 ? { prices: livePrices(storedPrices(o.dir)), v5: { blocks: collect(V5_WORKER_BLOCKS, { deps: {} as TickDeps, dir: o.dir }) } } : {}) })
  const timezone = (readJson(o.dir, 'forkling.json') as { timezone?: string } | null)?.timezone ?? 'Europe/Stockholm'
  // The guard reads the effective cap (spec v4 5.3): the ledger here is read-only, so its cap may carry this month's credits. It is
  // brain/budget.json with the budget journal folded in (lane C's rule 8).
  let ledger = guardLedger(readBudgetNow(o.dir, monthOf(timezone, o.nowMs), timezone), readMoney(o.dir))
  const calls: BudgetCall[] = []

  const complete: Complete = async (kind, model, user, schema, maxTokens) => {
    const tokens = estimateTokens(system) + estimateTokens(user)
    if (tokens > MAX_PROMPT_TOKENS || !canSpend(ledger, estimateCallUsd(model, tokens, maxTokens))) return null
    const effort = effortFor(kind)
    const thinking = thinkingFor(model, effort)
    const cache = cacheFor(kind, model, v5)
    const result = await o.llm.complete({ kind, model, system, user, maxTokens, effort, ...(thinking ? { thinking } : {}), ...(cache ? { cache } : {}), schema })
    const call: BudgetCall = { at: nowIso, kind, model, ...result.usage, usd: costUsd(model, result.usage) }
    calls.push(call)
    ledger = recordCall(ledger, call)
    return result
  }
  return { complete, calls, nowIso }
}

/** A worker call's answer, or why there is none: no call made, a refusal, an answer cut off at the output limit, or nothing usable. */
export function unpackResult<T>(result: LlmResult<T> | null): { ok: true; answer: T } | { ok: false; reason: string } {
  if (!result) return { ok: false, reason: 'no call was made (no key, the budget, or a prompt that was too long)' }
  const failure = stopFailure(result.stopReason, result.parsed)
  if (failure === 'refusal') return { ok: false, reason: 'the model refused' }
  if (failure === 'cut_off') return { ok: false, reason: 'the answer was cut off at the output limit' }
  if (!result.parsed) return { ok: false, reason: 'the model gave no usable answer' }
  return { ok: true, answer: result.parsed }
}
