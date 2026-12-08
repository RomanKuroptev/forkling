import { openAllowed } from '../blocklist.ts'
import { cutToTokens, htmlToText, wordCount } from '../clean.ts'
import { WebError, type Fetcher } from '../fetch.ts'
import { capLinks, MAX_IMAGES, MAX_LINKS, type Item, type ItemImage, type ItemLink } from '../item.ts'

/**
 * The general reader (spec v5 2.1 item 5): any HTML page on the open web as text, cut to 3,000 tokens, with the links it may
 * follow and the pictures it may look at. The per-site readers stay where they are better. It never pretends to be a
 * person's browser and runs no script: a page drawn by scripts comes back empty, and that is a failed read said plainly
 * (decided 7.8).
 */

const PAGE_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i

/** The `content` of a meta tag, by `name` or `property`. */
function meta(html: string, key: string): string | null {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0]
    const named = new RegExp(`\\b(?:name|property)\\s*=\\s*["']${key.replace(/[.:]/g, '\\$&')}["']`, 'i').test(tag)
    if (!named) continue
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag)
    if (content) return (content[1] ?? content[2] ?? '').trim() || null
  }
  return null
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null
}

/** An address on the page as an absolute https URL without its fragment, or null. */
function absolute(href: string, base: string): string | null {
  if (!href || /^(javascript|mailto|tel|data):/i.test(href)) return null
  try {
    const u = new URL(href, base)
    u.hash = ''
    return u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

/** The page's title: `og:title`, else `<title>`, else its first heading, else its path. */
export function generalTitle(html: string, url: string): string {
  const fromTitle = htmlToText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
  const fromHeading = htmlToText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
  const t = (meta(html, 'og:title') ?? '') || fromTitle || fromHeading || new URL(url).pathname
  return t.replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** The part of the page that is its content: the first `<article>`, else `<main>`, else the `<body>`, else all of it. */
export function mainPart(html: string): string {
  for (const tag of ['article', 'main', 'body']) {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*)</${tag}>`, 'i').exec(html)
    if (m && htmlToText(m[1]!).trim()) return m[1]!
  }
  return html
}

/** Every link on the page with its text, absolute, once per address, never the page itself. */
export function pageLinks(html: string, base: string): ItemLink[] {
  const out: ItemLink[] = []
  const self = absolute(base, base)
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const url = absolute(attr(m[1]!, 'href') ?? '', base)
    if (!url || url === self) continue
    const title = htmlToText(m[2]!).replace(/\s+/g, ' ').trim().slice(0, 100)
    if (title) out.push({ title, url })
  }
  return out
}

/** The page's `og:image` meta tag alone, so it can be read beside the main part. */
function ogImageTag(html: string): string {
  const og = meta(html, 'og:image')
  return og ? `<meta property="og:image" content="${og.replace(/"/g, '&quot;')}">` : ''
}

/** The pictures on the page: `og:image` first, then each `<img>`. No licence the code can read, so they are looked at, never kept. */
export function pageImages(html: string, base: string): ItemImage[] {
  const urls: string[] = []
  const og = meta(html, 'og:image')
  if (og) urls.push(og)
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) urls.push(attr(m[0], 'src') ?? '')
  const seen = new Set<string>()
  const out: ItemImage[] = []
  for (const raw of urls) {
    const url = absolute(raw, base)
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push({ url, licence: null, credit: null })
    if (out.length >= MAX_IMAGES) break
  }
  return out
}

/** The page's HTML and where it came from after redirects. A response that is not HTML or plain text is refused. */
async function fetchPage(f: Fetcher, url: string): Promise<{ html: string; url: string; plain: boolean }> {
  const got = await f.bytes(url, { accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' })
  if (got.contentType && !PAGE_TYPES.test(got.contentType)) throw new WebError('not-a-page', `${got.url} is ${got.contentType.split(';')[0]}, not a page of text`)
  return { html: new TextDecoder().decode(got.bytes), url: got.url, plain: /^text\/plain/i.test(got.contentType) }
}

const empty = (url: string) => new WebError('empty', `${url} came back empty: it may need a browser to show it`)

/**
 * A page on the open web as an item. Its links are those the open rule allows (any host not blocked), at most 40. A page
 * whose text is empty after cleaning throws `empty`.
 */
export async function generalPage(f: Fetcher, url: string): Promise<Item> {
  const page = await fetchPage(f, url)
  const main = mainPart(page.html)
  const text = page.plain ? htmlToText(page.html) : htmlToText(main)
  if (wordCount(text) === 0) throw empty(page.url)
  const blocklist = f.open?.blocklist ?? []
  return {
    source: new URL(page.url).hostname,
    kind: 'page',
    tier: 'reference',
    url: page.url,
    title: page.plain ? new URL(page.url).pathname.slice(0, 200) : generalTitle(page.html, page.url),
    text: cutToTokens(text),
    // Links and pictures from the content, not the menus; the `og:image` is read from the head.
    links: page.plain ? [] : capLinks(pageLinks(main, page.url), MAX_LINKS, (u) => openAllowed(u, blocklist)),
    images: page.plain ? [] : pageImages(`${ogImageTag(page.html)}${main}`, page.url),
  }
}

/** A whole page for the fact check (decided 3.4 item 1): its cleaned text with no 3,000-token cut, up to the 2 MB fetch limit. */
export interface FullText {
  /** Where the text came from, after redirects. */
  url: string
  title: string
  text: string
}

/**
 * The full-text mode (decided 3.4 item 1), for lane B's fact check: the whole cleaned page, not cut to 3,000 tokens. The
 * fetcher decides what may be read, so pass one with `open` set. Throws a `WebError` (see `plainFailure`) when the page
 * cannot be read or comes back empty.
 */
export async function readFullText(f: Fetcher, url: string): Promise<FullText> {
  const page = await fetchPage(f, url)
  // The whole page, not only its main part: a quote may sit anywhere on it.
  const text = htmlToText(page.html)
  if (wordCount(text) === 0) throw empty(page.url)
  return { url: page.url, title: page.plain ? new URL(page.url).pathname.slice(0, 200) : generalTitle(page.html, page.url), text }
}
