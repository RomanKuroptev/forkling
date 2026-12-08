import type { Act, ActResult, AdapterId } from '@forkling/schema'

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
  /** Code's own check of a draft, before it is shown to anyone: null when it may go on, else the reason in plain words. */
  check(act: Act, files: readonly OutboxFile[]): string | null
  /** Sends the act. Only the send step calls it, after the yes and the hash check. Returns one result per place it reached. */
  send(act: Act, files: readonly OutboxFile[], key: string | null): Promise<ActResult[]>
}

/** The engine's adapters by id, as `TickDeps.adapters` holds them. */
export type Adapters = Readonly<Record<AdapterId, Adapter>>

/** The largest act the frame allows, whatever an adapter says. */
export const FRAME_LIMITS: AdapterLimits = { maxTargets: 10, maxFiles: 20, maxBytes: 10_000_000, perDay: 10 }

/** An adapter's key from the environment, read at the moment of sending, or null. Only the variable the adapter names is read. */
export function adapterKey(adapter: Pick<Adapter, 'keyEnv'>, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  if (!adapter.keyEnv) return null
  const key = env[adapter.keyEnv]
  return key && key.length > 0 ? key : null
}
