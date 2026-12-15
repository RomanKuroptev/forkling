import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MindConfig, type ActResult, type AdapterId, type SendableAct } from '@forkling/schema'

/**
 * An adapter (spec v5 4.1, decided 5): engine code for one kind of action on one service, with limits in code. It is never a model tool.
 * The engine has no adapter of its own in this build; the registry comes in as `TickDeps.adapters`, and only tests and fast-forward runs
 * pass one (the fake, decided 5.9). A real adapter is built when a proposal that needs it has Roman's yes, in its own session (spec 4.3).
 */
export interface AdapterLimits {
  /** Places one act may go to (at most 10, the schema's limit). */
  maxTargets: number
  /** Files one act may carry (at most 20, the schema's limit). */
  maxFiles: number
  /** All the act's files together, in bytes. */
  maxBytes: number
  /** Acts sent through this adapter in one local day. */
  perDay: number
}

/** A file of the outbox as the adapter gets it: its path inside `outbox/<id>/` and its bytes. */
export interface OutboxFile {
  path: string
  bytes: Uint8Array
}

export interface Adapter {
  id: AdapterId
  /** One plain line for Merge and for Roman's issue: what it does, where. */
  describe: string
  limits: AdapterLimits
  /**
   * The environment variable that holds its key, or null when it needs none. The key lives only in the server's environment file:
   * never in a prompt, a log, the repo or an error message (spec v5 4.1.2). The frame reads it at send time with `adapterKey`.
   */
  keyEnv: string | null
  /**
   * Whether it may carry files that are not UTF-8 text (pictures, archives). Without it, a file in another text encoding (UTF-16) is
   * refused, because the honesty check could not read it. Absent means no.
   */
  binaryFiles?: boolean
  /**
   * Set on a test adapter (the fake): one that proves the frame and sends nothing anywhere. Its powers carry the same mark in
   * `mind/powers.json`, so the site never shows one, and the server's own list (`liveAdapters`) refuses it. Absent means a real adapter.
   */
  test?: true
  /** Code's own check of a draft, before it is shown to anyone: null when it may go on, else the reason in plain words. */
  check(act: SendableAct, files: readonly OutboxFile[]): string | null
  /**
   * Sends the act: exactly the hashed fields and the hashed bytes. Only the send step calls it, after the yes and the hash check. Returns
   * one result per place it reached. It throws `AdapterRefused` only when it is sure nothing left (refused before any request); any other
   * throw, a timeout included, means it may have gone out, and the act becomes `unknown`.
   */
  send(act: SendableAct, files: readonly OutboxFile[], key: string | null): Promise<ActResult[]>
}

/** Thrown by an adapter that refused before sending anything: the act fails, and is known not to have gone out. */
export class AdapterRefused extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'AdapterRefused'
  }
}

/** The engine's adapters by id, as `TickDeps.adapters` holds them. */
export type Adapters = Readonly<Record<AdapterId, Adapter>>

/** The ids of the test adapters among these, sorted: what `syncPowers` marks a new power with. */
export const testAdapterIds = (adapters: Readonly<Record<string, Pick<Adapter, 'test'>>>): AdapterId[] =>
  Object.keys(adapters)
    .filter((id) => adapters[id]!.test === true)
    .sort()

/**
 * The adapters of a server that runs live, by id: the only way `serve.ts` gets any. It throws on a test adapter and on an id given
 * twice, so the server does not start with either. A test adapter is passed only by tests and fast-forward runs (decided 5.9), straight
 * into `TickDeps.adapters`, never through here.
 */
export function liveAdapters(list: readonly Adapter[]): Adapters {
  const byId: Record<AdapterId, Adapter> = {}
  for (const adapter of list) {
    if (adapter.test) throw new Error(`"${adapter.id}" is a test adapter: it is for tests and fast-forward runs and never runs in a live server`)
    if (Object.hasOwn(byId, adapter.id)) throw new Error(`the adapter "${adapter.id}" is listed twice`)
    byId[adapter.id] = adapter
  }
  return byId
}

/** The largest act the frame allows, whatever an adapter says. */
export const FRAME_LIMITS: AdapterLimits = { maxTargets: 10, maxFiles: 20, maxBytes: 10_000_000, perDay: 10 }

/** An adapter's key from the environment, read at the moment of sending, or null. Only the variable the adapter names is read. */
export function adapterKey(adapter: Pick<Adapter, 'keyEnv'>, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  if (!adapter.keyEnv) return null
  const key = env[adapter.keyEnv]
  return key && key.length > 0 ? key : null
}

/** Whether a world has `v5.on` in a `mind/config.json` that parses. Acts never move otherwise, whoever calls them (safety review of #527). */
export function v5OnIn(dir: string): boolean {
  const full = join(dir, 'mind/config.json')
  if (!existsSync(full)) return false
  try {
    const parsed = MindConfig.safeParse(JSON.parse(readFileSync(full, 'utf8')))
    return parsed.success && parsed.data.v5.on
  } catch {
    return false
  }
}
