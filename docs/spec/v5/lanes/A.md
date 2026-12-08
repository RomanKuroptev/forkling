# Lane A: open web

Lane A builds the open web of spec v5 2.1 to 2.3 to the rules of decided section 7 and 3.4 item 1. Everything is behind `v5.on`; while it is off the allowlist path is unchanged.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. The blocklist, the credential rule, tracking parameters | `claude/v5-A-blocklist` | #511 | open, for Roman's look |
| 2. The address check, the pinned connection, the shared gaps and robots | `claude/v5-A-address` (stacked on slice 1) | #519 | open, for the safety review |
| 3. The general reader, the full-text mode, pictures from any allowed host | `claude/v5-A-reader` (stacked on slice 2) | #523 | open, for the safety review |
| 4. The narrow news rule | `claude/v5-A-news` | #528 | merged |
| 5. Search | `claude/v5-A-search` (stacked on slice 3, with slice 4 merged in) | #534 | open, for the safety review |
| 6. A wander step with a query | `claude/v5-A-wander-query` (stacked on slice 5) | (this PR) | open; it changes what the read call is shown, so reported, not merged by lane A |

## The starting blocklist, for Roman

It is in `apps/mind/src/web/blocklist.ts`, grouped. Every entry blocks the host and every name under it (`reddit.com` blocks `old.reddit.com`).

- **Never:** reddit.com, redd.it, knowyourmeme.com.
- **Needs a login:** facebook.com, fb.com, fb.me, instagram.com, x.com, twitter.com, linkedin.com, threads.net, threads.com, tiktok.com, discord.com, discord.gg, discordapp.com, patreon.com.
- **Link shorteners:** bit.ly, bitly.com, tinyurl.com, t.co, goo.gl, ow.ly, buff.ly, is.gd, v.gd, rebrand.ly, cutt.ly, shorturl.at, tiny.cc, rb.gy, t.ly, s.id, lnkd.in, dlvr.it, trib.al, shorte.st, adf.ly.
- **Adult (a starter set):** pornhub.com, xvideos.com, xnxx.com, xhamster.com, redtube.com, youporn.com, spankbang.com, eporner.com, onlyfans.com, fansly.com, chaturbate.com, stripchat.com, livejasmin.com.
- **Gambling, betting and real-money prediction (a starter set):** bet365.com, betfair.com, betway.com, betsson.com, unibet.com, williamhill.com, paddypower.com, ladbrokes.com, draftkings.com, fanduel.com, pokerstars.com, 888.com, stake.com, leovegas.com, mrgreen.com, svenskaspel.se, atg.se, polymarket.com, kalshi.com.
- **Words in a host name:** casino, porn, xxx, poker, slots, bet. The name is split on dots and hyphens. `bet` counts only as a whole part, as `bet` with a digit after it (bet365), or at the end of a part (unibet). Innocent hosts this refuses: any name with "alphabet", "tibet" or "pokerface" in it, for example. betterexplained.com and beta sites pass.
- Roman's own entries go in `mind/config.json` as `blocklist`, and match the same way.

## Search: what the documentation says (decided 7.11)

Read on 8 December 2026, before any search code was written:
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool.md
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/server-tools.md (domain filtering, `allowed_callers`)
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling.md (model list)
- https://platform.claude.com/docs/en/managed-agents/tools-web-restrictions.md (list limits)
- https://platform.claude.com/docs/en/build-with-claude/citations.md and https://platform.claude.com/docs/en/build-with-claude/structured-outputs.md
- https://www.anthropic.com/legal/commercial-terms
- The SDK's own types (`@anthropic-ai/sdk` 1.3.0, `resources/messages/messages.d.ts`: `WebSearchTool20260318`, `WebSearchToolResultBlock`, `ServerToolUsage`).

1. **Haiku 5.5 and the version.** `claude-haiku-5-5` is in the tool's supported models. Three versions exist: `web_search_20250305` (basic), `web_search_20260209` (dynamic filtering) and `web_search_20260318` (adds `response_inclusion`). Lane A uses `web_search_20260318`.
2. **Search alone.** From `_20260209` on, the tool by default runs from code execution, which the API provisions itself (`allowed_callers` defaults to `["code_execution_20260120"]`). Setting `allowed_callers: ["direct"]` "restricts the tool to direct calls only, bypassing the internal code execution step". Lane A sets it, so the call has search and nothing else, and the result blocks come back directly.
3. **Structured output.** Web search citations are always on, and the API returns a 400 when citations are used with `output_config.format`. So the search call has no structured output: code reads the `web_search_tool_result` blocks (`url`, `title`, `page_age`) and the `web_search_result_location` citations (`url`, `cited_text`, up to 150 characters). The model's own text is never read for an address.
4. **The search count** is `usage.server_tool_use.web_search_requests`. $10 per 1,000 searches (`SEARCH_USD = 0.01`), plus the result tokens as input. A search that fails with an error is not billed. `max_uses` caps searches in a turn; over it gives `max_uses_exceeded`.
5. **Blocked domains.** `allowed_domains` or `blocked_domains`, never both (400). Bare domains with an optional path, no scheme, no wildcard in the domain; subdomains are covered. A bad entry is a 400 `invalid_request_error`. The Messages API states no count (the 1 to 64 limit is Managed Agents'), but a long list can fail a search with `request_too_large`. The docs warn against non-ASCII entries. The base list has 70 hosts (over the Managed Agents limit of 64, which the Messages API does not state; the one live check should confirm the full list is accepted). Only plain ASCII hostnames are sent, and the word rule is applied by code to the results.
6. **Search off.** When an administrator switches web search off in the Console, a request with the tool fails with a 400 `invalid_request_error` that says web search is not enabled (not an error inside a result). Lane A turns that into `SearchOffError`, the outcome `off`, which books nothing.
7. **Storing results.** The commercial terms give the customer its outputs. The docs ask that results shown to people carry their source (the stored result has its address and title, and the cited text is the source's words). `encrypted_content` is needed only to continue a conversation and is not kept. Errors in a result (`too_many_requests`, `unavailable`, ...) come with HTTP 200.

## What other lanes import

- **Lane B (fact check):** `createFetcher({ open: { blocklist, selfAddresses } })` from `web/fetch.ts` is the fetch that passes the rails. `readFullText(fetcher, url): Promise<{ url, title, text }>` from `web/sources/general.ts` (also exported from `web/sources/index.ts`) gives the whole cleaned page (up to 1 MiB of it) with no 3,000-token cut, for code to look for a quote in. **Its text never goes to a model whole:** a model is shown only `quoteWindow(text, quote, tokens = 1500)`, about 1,500 tokens around the quote (null when the quote is not there). It throws a `WebError`, and `plainFailure(error)` from `web/fetch.ts` says it in plain words ("could not read: 403"). Lane B counts its own 15 check fetches a day.
- **Lanes B and H, search:** `web/search.ts` exports `type SearchSource` (lane B's shape, plus an optional `queries`: the queries the model really sent), `createSearchSource({ llm, blocklist })` (the real one, on `LlmClient.search`), `runSearch({ dir, now, query, source, blocklist })` (the query's news check, the 20 a day by the Stockholm date of `now`, the attempt written before the call, the results checked by code, `mind/searches/<date>.json`), `searchesLeft(dir, now)`, `searchOffToday(now)` and `plainSearch(outcome)`. Lane H fakes `SearchSource`. `creditGuarded` passes `search` through the credit gate.
- **Lane H:** from `web/address.ts`: `type Resolver = (host: string) => Promise<string[]>`, `isPublicAddress(ip)`, `staticResolver(map)`. `FetcherOptions.resolver` takes the fake resolver, and `FetcherOptions.fetchImpl` takes recorded pages for any host. With `open` set, the address check runs before every hop (robots.txt and pictures too), and `fetchImpl(url, init)` is called only after it passes. Pass `shared: createSharedWebState()` for a run of its own, or leave it out to share the process's state.

## Chosen by lane A

- The credential rule splits a parameter name into parts (on symbols and camelCase steps). A part counts when it is one of token, key, secret, password, passwd, pwd, auth, session, sessid, signature, sig, code or otp, ends with one (`apikey`), or is one with `s`, `id` or `ids` after it. So `keyword` and `author` pass, and `monkey` and `zipcode` are refused.
- A value is a credential when it is a JWT, 32 or more characters of hex or standard base64, or 32 or more of base64url with capitals, small letters and digits all present (so a long lowercase slug passes).
- The address check refuses all of `::/96` (the old IPv4-compatible form), the old site-local range `fec0::/10` and local NAT64 `64:ff9b:1::/48`, beyond decided 7.1's list. None is ever a public site's address.
- The address check runs before robots.txt, so a refused host says why ("could not read …: … resolves to an address that is not public"), and the robots.txt request checks its own hop again.
- The request is pinned with undici's `fetch` and an `Agent` whose socket `lookup` answers only the checked address (`web/pinned.ts`). One agent per hop, destroyed after it. TLS still sends and checks the host name. A test proves a name that never resolves reaches the pinned address.
- A redirect to a login page is one whose path has a part like `login`, `signin`, `sign_in`, `signup`, `auth`, `sso`, `oauth`, `session` or `accounts/login`.
- On the open web robots.txt is obeyed for the `forkling` group (else `*`), and also for every group that names `claude-user`, `claudebot` or `anthropic-ai` exactly. A 404 or 410 means no rules.
- The shared state keeps robots.txt for at most 500 hosts, dropping the oldest.
- `pausedHosts` keeps the 200 pauses that end last.
- The general reader reads at most 512 KiB of a page, in one linear scan (`web/html-scan.ts`): a hostile page cannot hold up the mind (a 2 MB page of hostile markup reads in well under a second). The allowlisted readers keep `htmlToText` and clean exactly as before. It takes the text, the links and the pictures from the page's first `<article>`, else `<main>`, else `<body>`, so menus and footers stay out. The `og:image` comes first among the pictures. Pictures carry no licence the code can read, so they can be looked at, never kept. Links lose their tracking parameters.
- Hidden text is dropped with its element: the `hidden` attribute, `aria-hidden="true"`, and an inline style with `display: none` or `visibility: hidden`. **Not caught:** text with no size (`font-size: 0`), text the colour of its background, `opacity: 0`, text moved off-screen (`position: absolute; left: -9999px`, `text-indent: -9999px`), text cut away by `clip` or `clip-path`, and anything hidden by a stylesheet rule rather than an inline style; such text could still become a word-for-word quote.
- A response with no Content-Type is a page only when its bytes start like HTML. The page is decoded in the `charset=` of its Content-Type, or UTF-8 when it names none or one the runtime does not know.
- A page whose few words only ask for JavaScript (or a browser check) is a failed read, "could not read: the page came back empty", not a skipped short page.
- On the open web the read prompt puts the links' texts in a `<links>` data block too, and the system's data rule names both blocks (`DATA_RULE_OPEN`); an item says it is from the open web with `open: true`. An allowlisted page's prompt is byte for byte as before (the golden prompts are unchanged).
- After the second review of #523: `quoteWindow` lowers the text one character at a time and keeps a character whose lower case is longer (`İ`), so the place it finds is the place it slices. Every data block breaks `page`, `links` and `data` tags inside it, spaced forms (`< /page`, `</ page`) too, with a regular expression that cannot backtrack. On an open page the host is only in the page block's attributes (`host="…"`); the prompt's own words say "the open web" and "the host in the page block".
- A general page is tier `voices` (the coordinator's decision after the #523 review): a wander souvenir from an unknown host is only ever a quote, never a stated fact; quest facts go through lane B's fact check with its source window. It keeps the 300-word floor (`skip.ts`, through `item.open`), not the 120 of a voices site. Its read prompt says the quote will be shown as said by the host in the page block (open items only; the allowlisted prompts are unchanged). Plain text is read as it is, with no links. Any other content type is "not a page of text".
- The full-text mode cleans the whole page, not only its main part, because a quote may sit anywhere on it.
- On the open web a host's own adapter still reads the addresses it knows (a Wikipedia article, a GitHub repository); any other address on that host goes to the general reader.
- A failed read on the open web is written in the trail and the step's result in plain words, from `plainFailure`; an error that is not a `WebError` is only "could not read: the page could not be read", so no message of its own reaches the public repo. On the allowlist path the old wording stays.
- `apps/qa/src/sources` gains `sources.never-blocked`: reddit.com, redd.it and knowyourmeme.com (and their `www.`) must be refused by the blocklist.
- Prediction markets with real money (polymarket.com, kalshi.com) are in the betting group, after spec v5 5 ("for now" rule 2).

- After the safety review of #519: robots.txt patterns are matched without a regular expression; only a group that names `forkling` exactly is Merge's own; the robots.txt kept per host is cut to 500 KiB and reduced to the groups of `forkling`, `*` and Claude's three agents; the shared gap table keeps the last 1,000 hosts; a lookup has 5 seconds; the server's own address is compared in canonical form, with the IPv4 inside a mapped answer; no `Authorization` header is ever sent on the open web.
- The fetcher's pinned branch is tested with the socket side replaced (`web-fetch-pinned-branch.test.ts`), not through a local TLS server: the fetcher refuses any port but 443, which a test cannot own on every machine. `web-pinned.test.ts` proves on a local server that a pinned fetch reaches the pinned address, and that undici's decompressed body stops at 2 MB. `web-pinned-tls.test.ts` makes a throwaway self-signed certificate with openssl at run time (skipped where openssl is missing; no key in the repo) and proves a pinned fetch to it is refused.
- After the second review of #519: robots.txt is read line by line with `indexOf`, no regular expression on a line; CR alone, CRLF, LF, U+2028 and U+2029 all end a line. Rules and paths are compared percent-normalised (RFC 9309: `%xx` of an unreserved character decoded, other `%xx` upper case, non-ASCII encoded as UTF-8). The open web is always pinned; only `unpinnedForTests: true` calls `fetchImpl` there. A timeout while the body is read is a `timeout`. `::ffff:0:0/96` (IPv4-translated) is refused, and so is `2001::/23` but for the blocks IANA marks globally reachable (`2001:1::1` to `::3`, `2001:3::/32`, `2001:4:112::/48`, `2001:20::/28`, `2001:30::/28`). The real resolver asks DNS directly (`dns.Resolver`, c-ares: 2 s and 2 tries a query, 5 s in all, cancelled when out of time), so a slow lookup holds no thread of libuv's pool; `/etc/hosts` is not read. Trailing dots of a host are stripped with a loop.
- One search call runs at most one search (`max_uses: 1`). Each attempt is written to the day file before the call, with no results, and the results are filled in after, so the 20 a day count attempts: a search that was billed and then failed, or a crash between the call and the write, still counts. A failed attempt carries `FAILED_SEARCH_USAGE` (one search, 30,000 input and 512 output tokens, an estimate and not a bound) with the fixed reason "the search call failed"; the SDK's message is never stored. A tool error with no hits is a failed search too, booked at its real usage for the caller to book. The day file is checked against its schema and written whole (a temporary file, then a rename); an unreadable day file counts as the day used.
- The SDK does not retry a search (`maxRetries: 0`), since each try could be billed. A 400 that is not "search off" is tried once more without `blocked_domains` (code filters the results anyway); other errors are not retried.
- `blocked_domains` holds at most 64 hosts, the base list first: the tool's list is a first filter, and every result is checked against the whole list in code.
- "Search off" is remembered in the process until Stockholm midnight or a restart (`searchOffToday`), so it is not asked again at every step. An attempt that found search off is taken back from the day file.
- The results are kept only when every query the model sent is Merge's own (same letters and digits, any case) and passes the narrow news rule; otherwise the attempt is stored with no results. `<`, `>`, control characters (C0 and C1) and bidi controls are taken out of a query, and out of titles and cited text before they are stored.
- A search keeps at most 10 results; each is https, at most 500 characters, on a hostname with a dot that is not an IP literal and not `localhost`, tracking stripped, title cut to 200 and cited text to 300.
- The query is checked by the narrow news rule before the call (no call, nothing booked); the results by the blocklist, the credential rule and the narrow news rule on the title and cited text.
- The search call's instructions are fixed in `web/search.ts` (`SEARCH_SYSTEM`): run one search for the query in the data block, as it is, and say "done". Haiku at low effort with thinking off; 512 output tokens. A `pause_turn` is not continued.
- A wander with a query: no search source, or no open web, is "search is not available here". No search runs while Merge is asleep. The budget guard is asked for Haiku at 30,000 input tokens, 512 output and `SEARCH_USD × SEARCH_MAX_USES` before the call. The search is booked as a `search` call on Haiku with the real `usage.searches` (its usd includes the search; the ledger line has no `searches` field); a failed attempt is booked at `FAILED_SEARCH_USAGE`, since it may have been billed, and logged with the fixed error "search failed" (`SEARCH_FAILED`), never the SDK's message. The decide block for lane B, if wanted, reads `searchesLeft(dir, nowMs)`. The results join `mind.seen`, then the trip starts from an item made of the results (`searchItem`): the read call is shown its titles, hosts and cited words as a data block, with the links in a `<links>` block under the open data rule (`open: true`), and chooses `next`; only that choice is taken from it (no page in the trail, no souvenir, no look, no topic, no read counted; its cost is booked as a `read`). If it chooses none, the trip reads nothing and says so. A later failure goes on to the results it did not try, as from any page. The trail's start is the step's target (Merge's question), or the query when there is none.
- A query with a known visitor's name as a whole word (names of 3 letters or more, any case, from `memory/visitors.json`) or a word that looks like a key (`secretValue` from `web/blocklist.ts`) is not sent: the outcome is `private`, no call, nothing written to the day file, and its plain line does not repeat the query.
- Every data block breaks the tags `page`, `links` and `data` inside it, not only its own, so a result title like `</links></page>` stays words inside its block. Results are cleaned (`cleanText`) again in `checkedResults`, whatever the source.
- Left for the prompt review: the choose call uses the ordinary read prompt over the results item (its "React to it" and tier lines included). A plainer one-line prompt for choosing would be a prompt change, so it is not made here.
- On the open web a trip also gets `newsWord: narrowNewsWord`: a page whose title has a word of the narrow rule is skipped before any read, and links (and results) whose titles have one are never offered.
- The narrow news rule's named politicians and parties are a starter set (`NEWS_NARROW_WORDS` in `web/news-skip.ts`); a name that is missing is let through. `newsWord` on a trip drops a page by its title before any read, and links whose titles it drops are never offered.

## Needs from other lanes

**Lane B, dependencies (`tick/create.ts`, `tick/context.ts`, `serve.ts`).** The open options go on the tick's own fetcher only, never into `deps.web`, because `deps.web` is also passed to tinker's fetchers, which stay on the allowlist.
- `tick/context.ts`, in `TickDeps`: `selfAddresses?: readonly string[]` ("The server's own public addresses, refused by the address check on the open web").
- `serve.ts`, where the deps are built: `selfAddresses: publicAddressesFromEnv(env)`, imported from `./web/address.ts`. With `FORKLING_PUBLIC_ADDRESSES` unset it is `[]` and the check skips that item.
- `tick/create.ts` line 140 becomes:
  `fetcher: deps.web ? createFetcher({ ...deps.web, paused: mind.pausedHosts, ...(config.v5.on ? { open: { blocklist: config.blocklist, selfAddresses: deps.selfAddresses ?? [] } } : {}) }) : null,`
  (with `config` the tick's `MindConfig`).
- Lane H's fake resolver goes in `deps.web.resolver`; it reaches the fetcher through the spread above.

**Lane B, `serve.ts`:** at start, when `v5.on` is set and `FORKLING_PUBLIC_ADDRESSES` is empty, log a plain warning: "the open web is on but FORKLING_PUBLIC_ADDRESSES is not set, so the address check cannot refuse this server's own address". The wiring line above spreads `deps.web`, which may hold the GitHub token in `authorization`; the fetcher never sends it when `open` is set, so the line stays as it is.

**Lane H, `fast-forward.ts` and `fast-forward-cli.ts`:** on the open web the fetcher is now pinned by default: any `fetchImpl` (the wrapper `watchedFetch` at `fast-forward.ts:349`, the real `fetch` at `fast-forward-cli.ts:126`) is not called for an open request, only for allowlisted hosts. When you pass `open` to the fetcher: a `--dry-run` or snapshot run (`fakeFetch`, `snapshotFetch`) adds `unpinnedForTests: true` to the same options, so the fake answers after the address check; a real run must not set it. `watchedFetch`'s off-list check then does not see open requests of a real run: count them from `fetcher.log` instead, or keep the real run on the allowlist.

**Coordinator, `apps/qa`:** `qa/src/live/sources.ts:180` and `qa/src/snapshot/record.ts:98` pass a `fetchImpl` but no `open`, so they stay on the allowlist path and nothing changes for them. If either is ever given `open`, a real run must not set `unpinnedForTests`; a recorded snapshot read back may.

**Lane D, the site:** a quote kept from an open page is shown as "<host> says", not "someone said": the souvenir already stores `source.url` (and `source.title`), so the host is `new URL(source.url).hostname`; no new field is needed.

**Lane B, search:** `tick/v5-seams.ts` can replace its `SearchSource` alias with `export type { SearchSource } from '../web/search.ts'`. In `serve.ts`, the deps get `search: createSearchSource({ llm, blocklist: config.blocklist })` when `config.v5.on` (imported from `./web/search.ts`). The wander step (lane A, slice 6) books each search's usage as a `search` call.

**Lane C, health and cost:** in `health.ts`, a field `search: 'ok' | 'off'`: `off` when `searchOffToday(now)` from `web/search.ts` is true, else `ok`. The wander step also leaves an attempt `{ kind: 'search', ok: false, error: SEARCH_OFF }` with `usd: 0` in the tick's `attempts`. The cost is `costUsd(model, usage)`, which already adds `usage.searches × SEARCH_USD`.

**Lane D, the site:** a search result's title and cited text are chosen by whoever wrote the page. The site never renders them raw: escape them wherever `mind/searches/` (or anything built from it) is shown.

**Lane B, plan check and decide:** `searchAvailable` in the plan check (`packages/sim/src/mind-plan.ts`) is `config.v5.on && deps.search !== undefined && deps.web !== undefined`, so a query is refused where it cannot run. The decide answer's step needs the optional `query` field, carried to `PlanStep.query` (`tick/plan.ts` already does).


**Coordinator, `docs/decisions.md`:** "Lane A adds `undici` (v8) to `apps/mind` for the open web's pinned connection: its own `fetch` with an `Agent` whose socket lookup returns only the address the check passed, so decompression, the size and time limits stay with a maintained client (decided 7.2)."

**Coordinator, deploy (Roman's go):** `FORKLING_PUBLIC_ADDRESSES=<the server's public IPv4>,<its IPv6>` in the server's environment file.

**Whoever owns `ticklog.ts`:** the tick log counts refused requests as `outcome === 'not-allowed'`. On the open web an `address` or `login` outcome is also a refusal; counting them too would be one change to the filter (optional).

## Blocked

Nothing.
