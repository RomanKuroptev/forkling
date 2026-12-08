/**
 * How the fact check reads a page in full (decided 3.4.1): the whole cleaned page up to the fetch limit, not the 3,000-token cut.
 * Lane A's fetcher and full-text reader (`readFullText`) fill this; until then tests and the fast-forward pass a fake.
 * A failed read is a plain result, never an exception, so a page that could not be fetched does not use up a check (decided 3.2.1).
 */
export type FullPageRead = { ok: true; text: string; finalUrl: string } | { ok: false; error: string }

export interface FullPageReader {
  readFull(url: string): Promise<FullPageRead>
}

/** A reader over fixed pages, for tests: an address it does not hold is a failed read. */
export function fakePageReader(pages: Readonly<Record<string, string>>, errors: Readonly<Record<string, string>> = {}): FullPageReader & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    async readFull(url) {
      reads.push(url)
      if (errors[url]) return { ok: false, error: errors[url] }
      const text = pages[url]
      return text === undefined ? { ok: false, error: 'could not read: not found' } : { ok: true, text, finalUrl: url }
    },
  }
}
