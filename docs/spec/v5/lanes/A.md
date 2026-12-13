# Lane A: open web

Lane A builds the open web of spec v5 2.1 to 2.3 to the rules of decided section 7 and 3.4 item 1. Everything is behind `v5.on`; while it is off the allowlist path is unchanged.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. The blocklist, the credential rule, tracking parameters | `claude/v5-A-blocklist` | #511 | open, for Roman's look |
| 2. The address check, the pinned connection, the shared gaps and robots | `claude/v5-A-address` (stacked on slice 1) | #519 | open, for the safety review |
| 3. The general reader, the full-text mode, pictures from any allowed host | `claude/v5-A-reader` (stacked on slice 2) | (this PR) | open, for the safety review |
| 4. The narrow news rule | `claude/v5-A-news` | | |
| 5. Search | `claude/v5-A-search` | | |
| 6. A wander step with a query | `claude/v5-A-wander-query` | | |

## The starting blocklist, for Roman

It is in `apps/mind/src/web/blocklist.ts`, grouped. Every entry blocks the host and every name under it (`reddit.com` blocks `old.reddit.com`).

- **Never:** reddit.com, redd.it, knowyourmeme.com.
- **Needs a login:** facebook.com, fb.com, fb.me, instagram.com, x.com, twitter.com, linkedin.com, threads.net, threads.com, tiktok.com, discord.com, discord.gg, discordapp.com, patreon.com.
- **Link shorteners:** bit.ly, bitly.com, tinyurl.com, t.co, goo.gl, ow.ly, buff.ly, is.gd, v.gd, rebrand.ly, cutt.ly, shorturl.at, tiny.cc, rb.gy, t.ly, s.id, lnkd.in, dlvr.it, trib.al, shorte.st, adf.ly.
- **Adult (a starter set):** pornhub.com, xvideos.com, xnxx.com, xhamster.com, redtube.com, youporn.com, spankbang.com, eporner.com, onlyfans.com, fansly.com, chaturbate.com, stripchat.com, livejasmin.com.
- **Gambling, betting and real-money prediction (a starter set):** bet365.com, betfair.com, betway.com, betsson.com, unibet.com, williamhill.com, paddypower.com, ladbrokes.com, draftkings.com, fanduel.com, pokerstars.com, 888.com, stake.com, leovegas.com, mrgreen.com, svenskaspel.se, atg.se, polymarket.com, kalshi.com.
- **Words in a host name:** casino, porn, xxx, poker, slots, bet. The name is split on dots and hyphens. `bet` counts only as a whole part, as `bet` with a digit after it (bet365), or at the end of a part (unibet). Innocent hosts this refuses: any name with "alphabet", "tibet" or "pokerface" in it, for example. betterexplained.com and beta sites pass.
- Roman's own entries go in `mind/config.json` as `blocklist`, and match the same way.

## What other lanes import

- **Lane B (fact check):** `createFetcher({ open: { blocklist, selfAddresses } })` from `web/fetch.ts` is the fetch that passes the rails. `readFullText(fetcher, url): Promise<{ url, title, text }>` from `web/sources/general.ts` (also exported from `web/sources/index.ts`) gives the whole cleaned page (up to 1 MiB of it) with no 3,000-token cut, for code to look for a quote in. **Its text never goes to a model whole:** a model is shown only `quoteWindow(text, quote, tokens = 1500)`, about 1,500 tokens around the quote (null when the quote is not there). It throws a `WebError`, and `plainFailure(error)` from `web/fetch.ts` says it in plain words ("could not read: 403"). Lane B counts its own 15 check fetches a day.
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
- After the second review of #519: robots.txt is read line by line with `indexOf`, no regular expression on a line; CR alone, CRLF and LF end a line (U+2028 and U+2029 do not, after the third review: they could hide a Disallow from a later group). Rules and paths are compared percent-normalised (RFC 9309: `%xx` of an unreserved character decoded, other `%xx` upper case, non-ASCII encoded as UTF-8). The open web is always pinned; only `unpinnedForTests: true` calls `fetchImpl` there. A timeout while the body is read is a `timeout`. `::ffff:0:0/96` (IPv4-translated) is refused, and so is `2001::/23` but for the blocks IANA marks globally reachable (`2001:1::1` to `::3`, `2001:3::/32`, `2001:4:112::/48`, `2001:20::/28`, `2001:30::/28`). The real resolver asks DNS directly (`dns.Resolver`, c-ares: 2 s and 2 tries a query, 5 s in all, cancelled when out of time), so a slow lookup holds no thread of libuv's pool; `/etc/hosts` is not read. Trailing dots of a host are stripped with a loop.
- After the third and fourth reviews of #519: robots.txt is parsed once, when it is read, and kept per host as parsed groups (`parseRobots`), not text: only the groups of `forkling`, `*` and Claude's three agents, each agent once, patterns normalised once. **Over a cap the host is not read:** a robots.txt over 500 KiB (never cut), a pattern (Allow or Disallow) over 2 KiB after normalising, a piece after a `*` over 250 characters, more than 500 rules with a `*`, more than 5,000 rules, 128 KiB of pattern characters or 100 kept groups makes it `overflow`; so does a body over the 2 MB cap, which is never parsed; nothing of it is kept, every path of the host is refused, and Merge is told "the robots file of <host> is too big to read safely" (outcome `robots-too-big`). No pattern is cut and no rule dropped. The largest recorded allowlisted robots.txt (en.wikipedia.org, `qa/web-snapshot`) keeps 432 rules and 19,363 pattern characters, about a twelfth and a seventh of the caps; Commons keeps 243 rules and 11,285 characters. A test pins that every recorded allowlisted robots.txt is within a fifth of each cap. Measured with `--expose-gc` (`normalPath` joins its pieces once, so no rope is kept): a host at the rule cap (5,000 rules) keeps about 490 KiB, one with 63 patterns of 2 KiB about 100 KiB; so the 500 hosts kept are bounded at about 240 MB in the worst case, and real ones keep tens of KiB. The slowest check measured within the caps (500 wildcard rules and 4,500 prefixes against an 8,000-character path) takes about 12 ms; the reviewer's two files (4,900 × `/*a{22}b`, 260 × `/*a{50}b a{450}`) now overflow. Real files have no wildcard rules at all. The open web refuses an address over 8 KiB, a host name with no dot, and one ending in `.local`, `.localdomain`, `.internal`, `.intranet`, `.lan`, `.home`, `.home.arpa`, `.corp`, `.private` or `.localhost`, before any lookup (`internalName`), so a resolver's search domains cannot make a bare name internal.
- What changes on the allowlist path with v5 off (all stricter or the same answer): robots.txt is parsed once and kept slimmed and percent-normalised, and a robots.txt over a cap (500 KiB, a 2 KiB pattern, a 250-character piece after `*`, 500 wildcard rules, 5,000 rules, 128 KiB of patterns, 100 groups) means the host is not read; `checkRobots` says "too big" for it; CR alone ends a robots.txt line; an error while the body is read is a `WebError` (`timeout` or `network`) instead of a raw error; at most 200 paused hosts, 500 kept robots.txt and 1,000 hosts in the gap table; a data block breaks spaced block tags and the other block tags (#523). The coordinator tells Roman.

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

**Coordinator, `docs/decisions.md`:** "Lane A adds `undici` (v8) to `apps/mind` for the open web's pinned connection: its own `fetch` with an `Agent` whose socket lookup returns only the address the check passed, so decompression, the size and time limits stay with a maintained client (decided 7.2)."

**Coordinator, deploy (Roman's go):** `FORKLING_PUBLIC_ADDRESSES=<the server's public IPv4>,<its IPv6>` in the server's environment file.

**Whoever owns `ticklog.ts`:** the tick log counts refused requests as `outcome === 'not-allowed'`. On the open web an `address` or `login` outcome is also a refusal; counting them too would be one change to the filter (optional).

## Blocked

Nothing.
