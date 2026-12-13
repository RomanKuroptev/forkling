import type { SouvenirLicence } from '@forkling/schema'
import { isReadable, type Tier } from './allowlist.ts'

/** Spec 6.2: a page offers up to 40 links and 10 images; a record has no links of its own, so code offers up to 8. */
export const MAX_LINKS = 40
export const MAX_IMAGES = 10
export const MAX_RECORD_LINKS = 8

/** A picture on an item. The licence is read by code from the site; null when the code cannot read an allowed one. */
export interface ItemImage {
  url: string
  licence: SouvenirLicence | null
  credit: string | null
}

export interface ItemLink {
  title: string
  url: string
  /** A name made into a Wikipedia address by code, not a link the page had: it may not exist, so it is never kept as a page Merge has seen. */
  guess?: true
}

/** What one read gives the read call: cleaned text (cut to 3,000 tokens), links it may follow, pictures it may look at. */
export interface Item {
  /** The host the item belongs to, as it is listed in `allowlist.ts` (a Hacker News story is `news.ycombinator.com`). */
  source: string
  kind: 'page' | 'record'
  tier: Tier
  url: string
  title: string
  text: string
  links: ItemLink[]
  images: ItemImage[]
  /**
   * The program the item is, when it is code (a dweet, Roman 20 November): such an item is readable when its code is present
   * and non-empty, not by its word count (`readable` in `skip.ts`). Code is text here and never run outside the sandbox unit.
   */
  code?: string
  /** From the open web (the general reader or a search, spec v5): its words, link texts included, are anyone's, and the read prompt wraps them all as data. */
  open?: true
}

/** Only links the code may read (or that `ok` accepts), each once, at most `max`. Anything else is dropped, so the model is never offered it. */
export function capLinks(links: readonly ItemLink[], max = MAX_LINKS, ok: (url: string) => boolean = isReadable): ItemLink[] {
  const seen = new Set<string>()
  const kept: ItemLink[] = []
  for (const link of links) {
    if (kept.length >= max) break
    if (!ok(link.url) || seen.has(link.url)) continue
    seen.add(link.url)
    kept.push(link)
  }
  return kept
}

/**
 * An Imgflip meme format record (`https://imgflip.com/meme/<id>`) with its template picture. The picture is only ever looked at:
 * it has no licence, so it is never kept, and the work check refuses any picture in a meme. From the 30-day ranking
 * (api.imgflip.com) or, once it is on the list, the Top New page (imgflip.com).
 */
export function isMemeTemplate(item: Item): boolean {
  return (item.source === 'api.imgflip.com' || item.source === 'imgflip.com') && /^https:\/\/imgflip\.com\/meme\/\d+$/.test(item.url) && item.images.length > 0
}

/** A link to the Wikipedia page for a topic. A page, not a search: robots.txt disallows the search path. */
export function wikipediaTopicLink(topic: string): ItemLink {
  const t = topic.trim().replace(/\s+/g, ' ').slice(0, 100)
  const title = t.charAt(0).toUpperCase() + t.slice(1)
  return { title: `${title} (Wikipedia)`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/gi, ':')}`, guess: true }
}

/** The licences the code allows (spec 6.3), from the words a site uses. Anything it cannot read is null. */
export function normalizeLicence(name: string | undefined | null): SouvenirLicence | null {
  const n = (name ?? '').trim()
  if (/^cc0\b/i.test(n)) return 'CC0'
  if (/^(public domain|pd\b)/i.test(n)) return 'public domain'
  if (/^cc[ -]by[ -]sa\b/i.test(n)) return 'CC BY-SA'
  if (/^cc[ -]by(?:[ -]\d|$)/i.test(n)) return 'CC BY'
  return null
}
