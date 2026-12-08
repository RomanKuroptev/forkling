import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Credits, MindConfig, type Credit } from '@forkling/schema'
import type { Money } from './budget.ts'

export const CREDITS_PATH = 'brain/credits.json'

const readRaw = (dir: string, rel: string): unknown => {
  try {
    return existsSync(join(dir, rel)) ? JSON.parse(readFileSync(join(dir, rel), 'utf8')) : undefined
  } catch {
    return undefined
  }
}

/**
 * The credits in `brain/credits.json` (spec v4 5.3), or none: a missing or unreadable file is an empty list, never a stop. The engine
 * only reads it here; under v5 the server's ledger step is its only writer (decided 6.1).
 */
export function readCredits(dir: string): Credit[] {
  const parsed = Credits.safeParse(readRaw(dir, CREDITS_PATH) ?? null)
  return parsed.success ? parsed.data.credits : []
}

/**
 * The money every guard reads (`Money` in `budget.ts`). With v5 off, or a `mind/config.json` that does not parse, it is the plain list of
 * credits, exactly as in v4. With `v5.on` it carries the world's time zone from `forkling.json` (the schema's default, UTC, when unset).
 */
export function readMoney(dir: string): Money {
  const credits = readCredits(dir)
  const config = MindConfig.safeParse(readRaw(dir, 'mind/config.json') ?? {})
  if (!config.success || !config.data.v5.on) return credits
  const tz = (readRaw(dir, 'forkling.json') as { timezone?: unknown } | undefined)?.timezone
  return { credits, timezone: typeof tz === 'string' && tz.length > 0 ? tz : 'UTC', v5: true }
}
