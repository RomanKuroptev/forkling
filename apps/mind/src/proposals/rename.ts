import { renameSync } from 'node:fs'

/** The waits between tries of a rename that Windows refused for a moment (ms): four retries, then the error is thrown. */
export const RENAME_WAITS_MS: readonly number[] = [20, 40, 80, 160]
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES'])

/** A short synchronous wait (the writes that need it are synchronous). */
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * Renames a temporary file over its target. On Windows another handle (a virus scanner, an indexer) can hold the target for a moment:
 * EPERM, EBUSY or EACCES is tried again after 20, 40, 80 and 160 ms, then thrown. Any other error is thrown at once.
 */
export function renameOver(from: string, to: string, rename: (a: string, b: string) => void = renameSync): void {
  for (let i = 0; ; i++) {
    try {
      rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (i >= RENAME_WAITS_MS.length || !code || !BUSY.has(code)) throw error
      pause(RENAME_WAITS_MS[i]!)
    }
  }
}
