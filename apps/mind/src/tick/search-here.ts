import type { TickDeps } from './context.ts'

/**
 * Whether a wander can search in this tick (decided 7.10): a search source, and a wander fetcher that reads the open web, so the trip
 * can read what the search finds. The fetcher has the open web when the tick has `web` and, with `v5.on`, `openWeb` (`tick/create.ts`);
 * a test may put `open` in `web` itself. One rule for the three places that must agree: the search line of the system prompt (which
 * also needs `v5.on`), the plan check (which runs only under v5) and the wander step.
 */
export const searchHere = (deps: Pick<TickDeps, 'search' | 'web' | 'openWeb' | 'probe'>, v5: boolean): boolean =>
  // The points probe has no web at all, yet plans as the server's Merge does, which can search (`TickDeps.probe`).
  (deps.probe?.searchHere === true && deps.search !== undefined) ||
  (deps.search !== undefined && deps.web !== undefined && (deps.web.open !== undefined || (v5 && deps.openWeb !== undefined)))
