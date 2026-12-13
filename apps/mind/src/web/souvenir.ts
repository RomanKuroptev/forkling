import { cutsNumber } from '../proposals/match.ts'

/** What a read call may keep from a page (spec 6.3). Images come with W2. */
export type SouvenirClaim =
  | { kind: 'quote'; content: string }
  | { kind: 'fact'; content: string; evidence?: string }

export type SouvenirCheck = { ok: true } | { ok: false; reason: string }

export const MAX_QUOTE = 280
export const MAX_FACT = 200

/** Whitespace collapsed and curly quotes and apostrophes made straight, so a quote matches however the page set it. */
function normal(text: string): string {
  return text.replace(/[“”„‟″]/g, '"').replace(/[‘’‚‛′]/g, "'").replace(/\s+/g, ' ').trim()
}

/**
 * Whether the excerpt is in the source word for word (as written: case, dashes and all), at a place where it cuts no number short
 * (the review of #548): "earn $5" is not on a page that says "earn $5 000", "5 million", "5k", "5-10", "5%" or "$5.50". The number
 * check is the fact check's own (`cutsNumber` in `proposals/match.ts`), read on a copy with every dash as "-" (same length, same
 * places); it only ever refuses a match the plain search found, never adds one.
 */
function inSource(excerpt: string, source: string): boolean {
  const text = normal(source)
  const q = normal(excerpt)
  if (q.length === 0) return false
  const dashed = text.replace(/[‐-―−]/g, '-')
  const qDashed = q.replace(/[‐-―−]/g, '-')
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
    const cut = cutsNumber(dashed, at, qDashed)
    if (!cut.start && !cut.end) return true
  }
  return false
}

/** Code's check, never the model's word: a quote or a fact's evidence must appear word for word in the cleaned text. */
export function checkSouvenir(claim: SouvenirClaim, source: string): SouvenirCheck {
  if (!claim.content.trim()) return { ok: false, reason: 'empty' }
  if (claim.kind === 'quote') {
    if (claim.content.length > MAX_QUOTE) return { ok: false, reason: 'quote over 280 characters' }
    return inSource(claim.content, source) ? { ok: true } : { ok: false, reason: 'quote not found word for word' }
  }
  if (claim.content.length > MAX_FACT) return { ok: false, reason: 'fact over 200 characters' }
  const evidence = claim.evidence?.trim()
  if (!evidence) return { ok: false, reason: 'fact without evidence' }
  if (evidence.length > MAX_QUOTE) return { ok: false, reason: 'evidence over 280 characters' }
  return inSource(evidence, source) ? { ok: true } : { ok: false, reason: 'evidence not found word for word' }
}
