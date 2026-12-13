import { isReadable } from '../allowlist.ts'
import { openUrlProblem } from '../blocklist.ts'
import { WebError, type Fetcher } from '../fetch.ts'
import type { Item } from '../item.ts'
import { commonsFile } from './commons.ts'
import { generalPage } from './general.ts'
import { dweetIdOf, dwitterDweet } from './dwitter.ts'
import { lemmyPost, lemmyPostId } from './lemmy.ts'
import { articWork, githubRepo, imgflipFormat } from './records.ts'
import { esolangPage, wikipediaArticle } from './wikipedia.ts'

export * from './commons.ts'
export * from './dwitter.ts'
export * from './general.ts'
export * from './lemmy.ts'
export * from './mediawiki.ts'
export * from './records.ts'
export * from './wikipedia.ts'

const decode = (segment: string) => decodeURIComponent(segment).replace(/_/g, ' ')

/**
 * Turns a link Merge chose into an item, with the adapter for its host. A URL that is not on the allowlist is refused here,
 * before anything is asked of the network. A host with no adapter is refused rather than guessed at.
 *
 * On the open web (a fetcher with `open`, v5) a URL passes the open rule instead, and one no adapter reads is read by the
 * general reader. The fetcher checks every hop again.
 */
export async function readUrl(f: Fetcher, url: string): Promise<Item> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new WebError('not-allowed', `${url} is not a URL`)
  }
  if (f.open) {
    const problem = openUrlProblem(url, f.open.blocklist)
    if (problem) throw new WebError('not-allowed', `${url} may not be read: ${problem}`)
  } else if (!isReadable(url)) throw new WebError('not-allowed', `${url} is not on the allowlist`)
  return (await adapterItem(f, url, u)) ?? generalPage(f, url)
}

/**
 * The item of the host's own adapter. When no adapter reads the address: null on the open web (the general reader reads it
 * then), and a refusal otherwise.
 */
async function adapterItem(f: Fetcher, url: string, u: URL): Promise<Item | null> {
  const parts = u.pathname.split('/').filter(Boolean)
  const fail = (): null => {
    if (f.open) return null
    throw new WebError('not-allowed', `no adapter reads ${url}`)
  }

  switch (u.hostname) {
    case 'en.wikipedia.org':
      if (parts[0] === 'wiki' && parts[1]) return wikipediaArticle(f, decode(parts.slice(1).join('/')))
      return fail()
    case 'esolangs.org':
      if (parts[0] === 'wiki' && parts[1]) return esolangPage(f, decode(parts.slice(1).join('/')))
      return fail()
    case 'www.artic.edu':
      if (parts[0] === 'artworks' && parts[1] && /^\d+$/.test(parts[1])) return articWork(f, parts[1])
      return fail()
    case 'github.com':
      if (parts.length === 2) return githubRepo(f, `${parts[0]}/${parts[1]}`)
      return fail()
    case 'imgflip.com':
      if (parts.length === 2 && parts[0] === 'meme' && parts[1] && /^\d+$/.test(parts[1])) return imgflipFormat(f, parts[1])
      return fail()
    case 'lemmy.world': {
      const id = lemmyPostId(url)
      if (id !== null && u.search === '') return lemmyPost(f, id)
      return fail()
    }
    case 'commons.wikimedia.org':
      if (parts[0] === 'wiki' && parts[1]?.startsWith('File:')) return commonsFile(f, decode(parts.slice(1).join('/')))
      return fail()
    case 'www.dwitter.net': {
      const id = dweetIdOf(url)
      if (id !== null) return dwitterDweet(f, id)
      return fail()
    }
    default:
      return fail()
  }
}
