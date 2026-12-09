/**
 * The news skip rule (Roman, 20 November 2026): Merge skips news about deaths, violence, war and politics. A rail, like the
 * safety rails of spec 12: code drops such an item before Merge is offered it. It is not a topic list for Merge to follow or
 * avoid in what it reads; it only applies where the web hands over the day's news: the "In the news" box on Wikipedia's Main
 * Page (Bluesky's trending topics, the other place it applied, left the list on 21 November). An ordinary page (a history article, say) is read as it is.
 *
 * Whole words only, any case: "war" and "killed" are caught, "Star Wars" and "award" are not. A phrase of two words matches
 * with any spaces between them.
 */
export const NEWS_SKIP_WORDS: readonly string[] = [
  // deaths
  'death', 'deaths', 'died', 'dies', 'dying', 'obituary', 'funeral', 'killed', 'kill', 'kills', 'killing', 'killings', 'murder', 'murdered', 'murders',
  'suicide', 'fatal', 'fatalities', 'casualties', 'passed away',
  // violence
  'violence', 'violent', 'shooting', 'shootings', 'gunman', 'stabbing', 'stabbed', 'attack', 'attacks', 'attacked', 'assault', 'bomb', 'bombs',
  'bombing', 'bombings', 'explosion', 'terror', 'terrorist', 'terrorists', 'terrorism', 'massacre', 'genocide', 'hostage', 'hostages', 'riot', 'riots',
  'assassination', 'assassinated',
  // war
  'war', 'warfare', 'wartime', 'invasion', 'invaded', 'airstrike', 'airstrikes', 'missile', 'missiles', 'troops', 'soldiers', 'military', 'army',
  'ceasefire', 'drone strike', 'drone strikes', 'shelling',
  // politics
  'politics', 'political', 'politician', 'politicians', 'election', 'elections', 'electoral', 'elected', 'vote', 'votes', 'voting', 'voters',
  'referendum', 'ballot', 'president', 'presidential', 'prime minister', 'minister', 'ministers', 'parliament', 'parliamentary', 'senate', 'senator',
  'congress', 'congressional', 'government', 'governor', 'cabinet', 'impeachment', 'impeached', 'coup', 'protest', 'protests', 'protesters',
  'sanctions', 'tariff', 'tariffs', 'democrat', 'democrats', 'republican', 'republicans', 'trump', 'biden', 'putin', 'supreme court', 'pardon',
  'pardoned', 'detained', 'detention', 'deported', 'deportation', 'immigration', 'eu', 'nato', 'mayor', 'mayoral',
]

/** Whole words of a list, any case; a phrase of two words matches with any spaces between them. */
const wordsPattern = (words: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}])`, 'iu')

const pattern = wordsPattern(NEWS_SKIP_WORDS)

/** The skip word a piece of news has, or null. */
export function newsSkipWord(text: string): string | null {
  const m = pattern.exec(text)
  return m ? m[0].toLowerCase().replace(/\s+/g, ' ') : null
}

/** True when a piece of news is about deaths, violence, war or politics (whole words). */
export const isSkippedNews = (text: string): boolean => newsSkipWord(text) !== null

/**
 * The narrower news rule of the open web (decided 7.7, Roman): for every page title, search result and query other than a
 * news box. Only death, killing, war, named politicians and parties, and elections drop an item. Words such as `government`,
 * `eu`, `vote`, `tax`, `tariff` and `minister` do not, because the quest's own facts (tax, payments, contest voting) need
 * them. The full list above stays for the news boxes. Whole words, any case, as above. The named people and parties are a
 * starter set; a name that is missing is let through.
 */
export const NEWS_NARROW_WORDS: readonly string[] = [
  // death and killing
  'death', 'deaths', 'died', 'killed', 'kill', 'kills', 'killing', 'killings', 'murder', 'murdered', 'murders',
  // war
  'war', 'warfare', 'wartime',
  // elections
  'election', 'elections', 'electoral',
  // named politicians
  'trump', 'biden', 'harris', 'putin', 'zelensky', 'zelenskyy', 'netanyahu', 'xi jinping', 'macron', 'starmer', 'modi', 'erdogan',
  'orban', 'kristersson', 'andersson', 'akesson', 'vance',
  // named parties
  'democrats', 'republicans', 'democratic party', 'republican party', 'gop', 'maga', 'labour party', 'conservative party', 'tories',
  'sweden democrats', 'sverigedemokraterna', 'socialdemokraterna', 'moderaterna', 'afd',
]


const narrowPattern = wordsPattern(NEWS_NARROW_WORDS)

/** The narrow rule's word in a title, a search result or a query, or null. */
export function narrowNewsWord(text: string): string | null {
  const m = narrowPattern.exec(text)
  return m ? m[0].toLowerCase().replace(/\s+/g, ' ') : null
}
