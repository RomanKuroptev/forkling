import { decodeEntities, tidyText } from './clean.ts'

/**
 * One linear pass over a page's HTML for the general reader (safety review of #523). The per-site readers keep `htmlToText`;
 * a page from any host on the open web goes through this instead, because the regular expressions there can take quadratic
 * time on hostile markup. Every character is looked at a bounded number of times: tags are found with `indexOf`, a raw-text
 * element (`script`, `style`, `textarea`, `title`) is skipped to its end tag with `indexOf` on a lowercase copy, and an
 * element whose text is dropped is skipped by counting its own name only.
 *
 * Dropped, with all they hold: comments, `script`, `style`, `noscript`, `head`, `nav`, `footer`, `svg`, `form`, `button`,
 * `template` (as `htmlToText` drops them), and any element marked hidden: the `hidden` attribute, `aria-hidden="true"`, or an
 * inline style with `display: none` or `visibility: hidden`. Text made invisible another way (no size, the colour of the
 * background, a stylesheet rule) is not caught.
 */

const DROPPED = new Set(['script', 'style', 'noscript', 'head', 'nav', 'footer', 'svg', 'form', 'button', 'template'])
const RAW = new Set(['script', 'style', 'textarea', 'title'])
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'tr', 'table', 'section', 'article', 'blockquote', 'pre', 'dd', 'dt', 'figure', 'figcaption', 'header', 'main'])
const REGIONS = ['article', 'main', 'body'] as const
type Region = (typeof REGIONS)[number]

export interface ScannedLink {
  href: string
  /** The link's text, cleaned. */
  text: string
  /** Where it sits in `parts`, so a region can keep its own links. */
  at: number
}

export interface ScannedImage {
  src: string
  at: number
}

export interface Scan {
  /** Text pieces and breaks in order; `textOf` joins a range of them. */
  parts: string[]
  /** The first `<article>`, `<main>` and `<body>`, as ranges of `parts`. */
  regions: Partial<Record<Region, [number, number]>>
  title: string
  h1: string
  /** `<meta>` contents by `name` or `property`, lowercased; the first one wins. */
  metas: Map<string, string>
  links: ScannedLink[]
  images: ScannedImage[]
}

/** A tag's attributes, read in one pass. Names are lowercased; a name with no value has the value ''. */
export function attributes(inner: string): Map<string, string> {
  const out = new Map<string, string>()
  let i = 0
  const n = inner.length
  const space = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f' || c === '/'
  while (i < n) {
    while (i < n && space(inner[i]!)) i++
    const from = i
    let j = i
    while (j < n && !space(inner[j]!) && inner[j] !== '=') j++
    const name = inner.slice(i, j).toLowerCase()
    i = j
    while (i < n && (inner[i] === ' ' || inner[i] === '\n' || inner[i] === '\t' || inner[i] === '\r')) i++
    let value = ''
    if (inner[i] === '=') {
      i++
      while (i < n && (inner[i] === ' ' || inner[i] === '\n' || inner[i] === '\t' || inner[i] === '\r')) i++
      const q = inner[i]
      if (q === '"' || q === "'") {
        const end = inner.indexOf(q, i + 1)
        value = inner.slice(i + 1, end < 0 ? n : end)
        i = end < 0 ? n : end + 1
      } else {
        let k = i
        while (k < n && !space(inner[k]!) && inner[k] !== '>') k++
        value = inner.slice(i, k)
        i = k
      }
    }
    if (name && !out.has(name)) out.set(name, decodeEntities(value).trim())
    // A stray character that is neither a name nor a value is passed over, so the loop always moves on.
    if (i === from) i++
  }
  return out
}

const isHidden = (a: Map<string, string>): boolean => {
  if (a.has('hidden')) return true
  if ((a.get('aria-hidden') ?? '').toLowerCase() === 'true') return true
  const style = (a.get('style') ?? '').toLowerCase().replace(/\s+/g, '')
  return style.includes('display:none') || style.includes('visibility:hidden')
}

/** The end of a tag that starts at `from` (just after its name): the index of its `>`, outside a quoted value, or -1. */
function tagEnd(html: string, from: number): number {
  let quote: string | null = null
  let last = ''
  for (let i = from; i < html.length; i++) {
    const c = html[i]!
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    // A quote opens a value only right after `=`; an apostrophe inside an unquoted value is just a letter.
    if ((c === '"' || c === "'") && last === '=') quote = c
    else if (c === '>') return i
    if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') last = c
  }
  return -1
}

const nameAt = (lower: string, at: number): string => {
  let j = at
  while (j < lower.length) {
    const c = lower.charCodeAt(j)
    const ok = (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45 || c === 58
    if (!ok) break
    j++
  }
  return lower.slice(at, j)
}

/** Scans a page once. Linear in its length. */
export function scanHtml(html: string): Scan {
  const lower = html.toLowerCase()
  const parts: string[] = []
  const regions: Scan['regions'] = {}
  const open: Partial<Record<Region, { start: number; depth: number }>> = {}
  const metas = new Map<string, string>()
  const links: ScannedLink[] = []
  const images: ScannedImage[] = []
  let title = ''
  let h1 = ''
  let h1Start: number | null = null
  let link: { href: string; start: number } | null = null
  /** The element whose contents are dropped, and how deep in itself the scan is. */
  let drop: { name: string; depth: number } | null = null

  const closeLink = () => {
    if (link) links.push({ href: link.href, text: textOf({ parts }, link.start, parts.length).replace(/\s+/g, ' ').trim(), at: link.start })
    link = null
  }

  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    const textEnd = lt < 0 ? html.length : lt
    if (textEnd > i && !drop) parts.push(html.slice(i, textEnd))
    if (lt < 0) break
    i = lt
    if (lower.startsWith('<!--', i)) {
      const end = lower.indexOf('-->', i + 4)
      i = end < 0 ? html.length : end + 3
      continue
    }
    if (lower[i + 1] === '!' || lower[i + 1] === '?') {
      const end = html.indexOf('>', i)
      i = end < 0 ? html.length : end + 1
      continue
    }
    const closing = lower[i + 1] === '/'
    const name = nameAt(lower, i + (closing ? 2 : 1))
    if (!name) {
      // A `<` that starts no tag is text.
      if (!drop) parts.push('<')
      i++
      continue
    }
    const end = tagEnd(html, i + (closing ? 2 : 1) + name.length)
    if (end < 0) break
    const inner = html.slice(i + (closing ? 2 : 1) + name.length, end)
    i = end + 1

    if (closing) {
      if (drop) {
        if (name === drop.name && --drop.depth === 0) drop = null
        continue
      }
      if (BLOCK.has(name)) parts.push('\n\n')
      if (name === 'a') closeLink()
      if (name === 'h1' && h1Start !== null && !h1) {
        h1 = textOf({ parts }, h1Start, parts.length).replace(/\s+/g, ' ').trim()
        h1Start = null
      }
      for (const r of REGIONS) {
        const o = open[r]
        if (name === r && o && --o.depth === 0) {
          regions[r] = [o.start, parts.length]
          delete open[r]
        }
      }
      continue
    }

    const selfClosing = inner.trimEnd().endsWith('/')
    const attrs = attributes(inner)
    if (name === 'meta') {
      const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase()
      if (key && !metas.has(key) && (!drop || drop.name === 'head')) metas.set(key, attrs.get('content') ?? '')
    }
    if (RAW.has(name) && !selfClosing) {
      // Its contents are text to no one but the title: skipped to the end tag, whatever they hold.
      const close = lower.indexOf(`</${name}`, i)
      const contentEnd = close < 0 ? html.length : close
      if (name === 'title' && !title && (!drop || drop.name === 'head')) title = decodeEntities(html.slice(i, contentEnd)).replace(/\s+/g, ' ').trim()
      if (name === 'textarea' && !drop) parts.push(html.slice(i, contentEnd))
      const after = close < 0 ? -1 : html.indexOf('>', close)
      i = after < 0 ? html.length : after + 1
      continue
    }
    if (drop) {
      if (name === drop.name && !selfClosing && !VOID.has(name)) drop.depth++
      continue
    }
    if (!VOID.has(name) && !selfClosing && (DROPPED.has(name) || isHidden(attrs))) {
      drop = { name, depth: 1 }
      continue
    }
    if (name === 'br') parts.push('\n')
    else if (BLOCK.has(name)) parts.push('\n\n')
    if (name === 'a') {
      closeLink()
      const href = attrs.get('href')
      if (href !== undefined) link = { href, start: parts.length }
    } else if (name === 'img') {
      const src = attrs.get('src')
      if (src) images.push({ src, at: parts.length })
    } else if (name === 'h1' && h1Start === null && !h1) h1Start = parts.length
    for (const r of REGIONS) {
      if (name !== r) continue
      const o = open[r]
      if (o) o.depth++
      else if (!regions[r]) open[r] = { start: parts.length, depth: 1 }
    }
  }
  closeLink()
  for (const r of REGIONS) {
    const o = open[r]
    if (o) regions[r] = [o.start, parts.length]
  }
  return { parts, regions, title, h1, metas, links, images }
}

/** The text of a range of the scan, cleaned as `htmlToText` cleans it. */
export function textOf(scan: Pick<Scan, 'parts'>, from = 0, to = scan.parts.length): string {
  return tidyText(decodeEntities(scan.parts.slice(from, to).join('')))
}
