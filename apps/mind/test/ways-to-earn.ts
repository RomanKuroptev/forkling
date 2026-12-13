/**
 * One word list for every test that checks a prompt names no way to earn (decided 4.1; the reviews of #548 and #550). Imported by
 * `purpose.test.ts` and `fieldnotes.test.ts`; a word added here reaches every prompt.
 */
export const WAYS_TO_EARN =
  /\b(?:ads?|advertis\w*|stickers?|bount\w*|entry forms?|tips?|donat\w*|sponsor\w*|contests?|prizes?|gigs?|clients?|sell\w*|sales?|shops?|stores?|market(?:place)?s?|ko-?fi|gumroad|fiverr|upwork|kickstarter|subscri\w*|paywalls?|merch\w*|freelanc\w*|commissions?|patreon|itch|etsy|affiliate\w*)\b/gi

/** The words of the list found in `text`, after taking out each allowed phrase (an exact, reviewed exception). */
export function waysToEarnIn(text: string, allowed: readonly string[] = []): string[] {
  return allowed.reduce((s, p) => s.split(p).join(''), text).match(WAYS_TO_EARN) ?? []
}
