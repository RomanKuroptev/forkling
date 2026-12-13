import { openAllowed, stripTracking } from '../blocklist.ts'
import { cutToTokens, tidyText, wordCount } from '../clean.ts'
import { WebError, type Fetcher } from '../fetch.ts'
import { scanHtml, textOf, type Scan } from '../html-scan.ts'
import { capLinks, MAX_IMAGES, MAX_LINKS, type Item, type ItemImage, type ItemLink } from '../item.ts'

/**
 * The general reader (spec v5 2.1 item 5): any HTML page on the open web as text, cut to 3,000 tokens, with the links it may
 * follow and the pictures it may look at. The per-site readers stay where they are better. It never pretends to be a
 * person's browser and runs no script: a page drawn by scripts comes back empty, and that is a failed read said plainly
 * (decided 7.8).
 *
 * The HTML is read with one linear scan (`html-scan.ts`), after it is cut to `MAX_PAGE_CHARS`: a hostile page cannot hold up
 * the mind. Hidden elements are dropped with their text.
 */

const PAGE_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i

/** The most of a page the general reader looks at: 512 KiB of text. */
export const MAX_PAGE_CHARS = 512 * 1024
/** The most of a page the full-text mode looks at: 1 MiB of text. */
export const MAX_FULL_TEXT_CHARS = 1024 * 1024

/** An address on the page as an absolute https URL without its fragment or tracking parameters, or null. */
function absolute(href: string, base: string): string | null {
  if (!href || /^(javascript|mailto|tel|data):/i.test(href.trim())) return null
  try {
    const u = new URL(href, base)
    u.hash = ''
    return u.protocol === 'https:' ? stripTracking(u.toString()) : null
  } catch {
    return null
  }
}

const pathOf = (url: string): string => new URL(url).pathname.slice(0, 200)

/** The page's title: `og:title`, else `<title>`, else its first heading, else its path. */
function titleOf(scan: Scan, url: string): string {
  const t = scan.metas.get('og:title') || scan.title || scan.h1 || pathOf(url)
  return t.replace(/\s+/g, ' ').trim().slice(0, 200)
}

export function generalTitle(html: string, url: string): string {
  return titleOf(scanHtml(html), url)
}

/** The range of the scan that is the page's content: the first `<article>`, else `<main>`, else the `<body>`, else all of it. */
function mainRange(scan: Scan): [number, number] {
  for (const r of ['article', 'main', 'body'] as const) {
    const range = scan.regions[r]
    if (range && textOf(scan, ...range).trim()) return range
  }
  return [0, scan.parts.length]
}

/** The text of the page's content part. */
export function mainPart(html: string): string {
  const scan = scanHtml(html)
  return textOf(scan, ...mainRange(scan))
}

const within = (at: number, [from, to]: [number, number]) => at >= from && at <= to

function linksOf(scan: Scan, base: string, range: [number, number] = [0, scan.parts.length]): ItemLink[] {
  const out: ItemLink[] = []
  const self = absolute(base, base)
  for (const l of scan.links) {
    if (!within(l.at, range)) continue
    const url = absolute(l.href, base)
    if (!url || url === self) continue
    const title = l.text.slice(0, 100)
    if (title) out.push({ title, url })
  }
  return out
}

/** Every link on the page with its text, absolute, without tracking parameters, never the page itself. */
export function pageLinks(html: string, base: string): ItemLink[] {
  return linksOf(scanHtml(html), base)
}

function imagesOf(scan: Scan, base: string, range: [number, number] = [0, scan.parts.length]): ItemImage[] {
  const urls = [scan.metas.get('og:image') ?? '', ...scan.images.filter((i) => within(i.at, range)).map((i) => i.src)]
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

/** The pictures on the page: `og:image` first, then each `<img>`. No licence the code can read, so they are looked at, never kept. */
export function pageImages(html: string, base: string): ItemImage[] {
  return imagesOf(scanHtml(html), base)
}

/** The `charset=` of a Content-Type, if any. */
const charsetOf = (contentType: string): string | null => /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1] ?? null

/** Bytes as text in the page's own charset, or UTF-8 when it names none or one this runtime does not know. */
export function decodePage(bytes: Uint8Array, contentType: string): string {
  const label = charsetOf(contentType)
  if (label) {
    try {
      return new TextDecoder(label).decode(bytes)
    } catch {
      // An unknown label: read as UTF-8.
    }
  }
  return new TextDecoder().decode(bytes)
}

/** Whether bytes with no Content-Type start like an HTML page (after a byte-order mark and whitespace). */
export function looksLikeHtml(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.slice(0, 1024)).replace(/^﻿/, '').trimStart().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<body') || head.startsWith('<!--')
}

/** The page's HTML and where it came from after redirects. A response that is not HTML or plain text is refused. */
async function fetchPage(f: Fetcher, url: string, maxChars: number): Promise<{ html: string; url: string; plain: boolean }> {
  const got = await f.bytes(url, { accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' })
  const type = got.contentType.trim()
  if (type ? !PAGE_TYPES.test(type) : !looksLikeHtml(got.bytes)) throw new WebError('not-a-page', `${got.url} is ${type ? type.split(';')[0] : 'of no stated type'}, not a page of text`)
  return { html: decodePage(got.bytes, type).slice(0, maxChars), url: got.url, plain: /^text\/plain/i.test(type) }
}

const empty = (url: string) => new WebError('empty', `${url} came back empty: it may need a browser to show it`)

/** A page whose only words ask for JavaScript (or a browser check) is drawn by scripts: it came back empty (decided 7.8). */
export function onlyAsksForScripts(text: string): boolean {
  return wordCount(text) < 80 && /\b(enable|turn on|activate|requires?|needs?|switch on)\b[^.]{0,40}\bjavascript\b|\bjavascript\b[^.]{0,40}\b(is )?(required|disabled|needed|off)\b|\bchecking your browser\b|\bjust a moment\b/i.test(text)
}

/**
 * A page on the open web as an item. Its links are those the open rule allows (any host not blocked), without tracking
 * parameters, at most 40. A page whose text is empty after cleaning, or only asks for JavaScript, throws `empty`.
 */
export async function generalPage(f: Fetcher, url: string): Promise<Item> {
  const page = await fetchPage(f, url, MAX_PAGE_CHARS)
  const scan = page.plain ? null : scanHtml(page.html)
  const range = scan ? mainRange(scan) : null
  const text = scan && range ? textOf(scan, ...range) : tidyText(page.html)
  if (wordCount(text) === 0 || onlyAsksForScripts(text)) throw empty(page.url)
  const blocklist = f.open?.blocklist ?? []
  return {
    source: new URL(page.url).hostname,
    kind: 'page',
    tier: 'voices',
    url: page.url,
    title: scan ? titleOf(scan, page.url) : pathOf(page.url),
    text: cutToTokens(text),
    // Links and pictures from the content, not the menus; the `og:image` is read from the head.
    links: scan && range ? capLinks(linksOf(scan, page.url, range), MAX_LINKS, (u) => openAllowed(u, blocklist)) : [],
    images: scan && range ? imagesOf(scan, page.url, range) : [],
    open: true,
  }
}

/** A whole page for the fact check (decided 3.4 item 1): its cleaned text with no 3,000-token cut, up to 1 MiB of the page. */
export interface FullText {
  /** Where the text came from, after redirects. */
  url: string
  title: string
  text: string
}

/**
 * The full-text mode (decided 3.4 item 1), for lane B's fact check: the whole cleaned page (up to 1 MiB of it), not cut to
 * 3,000 tokens, so code can look for a quote anywhere on it. **Its text never goes to a model whole:** a model is shown
 * only `quoteWindow(text, quote)`, about 1,500 tokens around the quote. The fetcher decides what may be read, so pass one
 * with `open` set. Throws a `WebError` (see `plainFailure`) when the page cannot be read or comes back empty.
 */
export async function readFullText(f: Fetcher, url: string): Promise<FullText> {
  const page = await fetchPage(f, url, MAX_FULL_TEXT_CHARS)
  const scan = page.plain ? null : scanHtml(page.html)
  // The whole page, not only its main part: a quote may sit anywhere on it.
  const text = scan ? textOf(scan) : tidyText(page.html)
  if (wordCount(text) === 0 || onlyAsksForScripts(text)) throw empty(page.url)
  return { url: page.url, title: scan ? titleOf(scan, page.url) : pathOf(page.url), text }
}

/**
 * About `tokens` tokens of a full text around a quote (for lane B's second reader): the quote's first place in the text (any
 * case, any spacing), with the same room before and after, cut at spaces. Null when the quote is not in the text, or is longer
 * than the window may be. The window is at most `MAX_WINDOW_CHARS`, whatever `tokens` asks for.
 */
/** The longest window `quoteWindow` gives: about 1,500 tokens. */
export const MAX_WINDOW_CHARS = 6_000

export function quoteWindow(text: string, quote: string, tokens = 1500): string | null {
  // Lower case that keeps every index: a character whose lower case is longer (`İ` gives two units) is kept as it is, so
  // the place found in the lowered text is the same place in the text that is sliced.
  const lower = (t: string) => {
    let out = ''
    for (const ch of t) {
      const l = ch.toLowerCase()
      out += l.length === ch.length ? l : ch
    }
    return out
  }
  const flat = text.replace(/\s+/g, ' ')
  const q = lower(quote.replace(/\s+/g, ' ')).trim()
  if (!q || q.length > MAX_WINDOW_CHARS) return null
  const at = lower(flat).indexOf(q)
  if (at < 0) return null
  const room = Math.max(0, Math.min(tokens * 4, MAX_WINDOW_CHARS) - q.length)
  let from = Math.max(0, at - Math.floor(room / 2))
  let to = Math.min(flat.length, at + q.length + Math.ceil(room / 2))
  if (from > 0) from = Math.min(at, flat.indexOf(' ', from) + 1 || from)
  if (to < flat.length) to = Math.max(at + q.length, flat.lastIndexOf(' ', to))
  return `${from > 0 ? '… ' : ''}${flat.slice(from, to).trim()}${to < flat.length ? ' …' : ''}`
}
