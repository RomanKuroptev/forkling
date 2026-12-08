import { NowJson, QuestSummary } from '@forkling/schema'
import { useSyncExternalStore } from 'react'

/** The quest numbers the board shows (spec v5 10.1): from the server's `now.json`, else the site's `quest.json`, else none. */
let current: QuestSummary | null = null
const listeners = new Set<() => void>()

export const questStore = {
  get: (): QuestSummary | null => current,
  set(next: QuestSummary | null): void {
    if (JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    for (const l of listeners) l()
  },
  subscribe(l: () => void): () => void {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

export const useQuest = (): QuestSummary | null => useSyncExternalStore(questStore.subscribe, questStore.get)

/**
 * The quest numbers from the first address that gives some: a `now.json` with a `quest` in it, or a `quest.json`. An address that is
 * down, or whose answer does not fit, is skipped. Null when none gives any: the board then says NO SIGNAL and invents nothing.
 */
export async function readQuest(urls: readonly string[], doFetch: typeof fetch): Promise<QuestSummary | null> {
  for (const url of urls) {
    try {
      const res = await doFetch(url, { cache: 'no-store' })
      if (!res.ok) continue
      const json: unknown = await res.json()
      const fromNow = NowJson.safeParse(json)
      if (fromNow.success && fromNow.data.quest) return fromNow.data.quest
      const direct = QuestSummary.safeParse(json)
      if (direct.success) return direct.data
    } catch {
      // Not there, or not JSON: try the next address.
    }
  }
  return null
}

/** Where the quest numbers are read from, in order: the mind server's `now.json`, then `quest.json` at the site root. */
export function questUrls(o: { mindUrl: string | null; siteRoot: string | null }): string[] {
  return [...(o.mindUrl ? [`${o.mindUrl.replace(/\/+$/, '')}/now.json`] : []), ...(o.siteRoot ? [`${o.siteRoot.replace(/\/+$/, '')}/quest.json`] : [])]
}

/** Reads the quest numbers now and every `intervalMs`. Returns a function that stops it. */
export function startQuestSync(o: { urls: readonly string[]; intervalMs: number; fetch: typeof fetch; onQuest: (q: QuestSummary | null) => void }): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const poll = async () => {
    const q = await readQuest(o.urls, o.fetch)
    if (stopped) return
    o.onQuest(q)
    timer = setTimeout(() => void poll(), o.intervalMs)
  }
  void poll()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
