/**
 * Whether a git operation that can rewrite the world's working tree is running in this process (lane C, the review of #585): a
 * `pull --rebase` checks out the remote's tree, so for a moment `brain/budget.json` and the budget journal on disk are older ones,
 * and a `rebase --abort` resets them. `commitAndPush` holds it from its first git command to its last, wherever it is called from
 * (the loop, the act queue, the start-up and stop commits). While it is held a build session journals nothing and its guard reads
 * no budget file from disk. One world per process, so one flag.
 */
let held = 0

export const treeBusy = (): boolean => held > 0

/** Runs `fn` with the flag held, and always lets it go. */
export async function whileTreeBusy<T>(fn: () => Promise<T>): Promise<T> {
  held++
  try {
    return await fn()
  } finally {
    held--
  }
}
