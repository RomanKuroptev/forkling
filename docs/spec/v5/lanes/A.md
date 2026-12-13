# Lane A: open web

Lane A builds the open web of spec v5 2.1 to 2.3 to the rules of decided section 7 and 3.4 item 1. Everything is behind `v5.on`; while it is off the allowlist path is unchanged.

## Slices

| Slice | Branch | PR | State |
|---|---|---|---|
| 1. The blocklist, the credential rule, tracking parameters | `claude/v5-A-blocklist` | (this PR) | open, for Roman's look |
| 2. The address check, the pinned connection, the shared gaps and robots | `claude/v5-A-address` | | next |
| 3. The general reader, the full-text mode, pictures from any allowed host | `claude/v5-A-reader` | | |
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

## Chosen by lane A

- The credential rule splits a parameter name into parts (on symbols and camelCase steps). A part counts when it is one of token, key, secret, password, passwd, pwd, auth, session, sessid, signature, sig, code or otp, ends with one (`apikey`), or is one with `s`, `id` or `ids` after it. So `keyword` and `author` pass, and `monkey` and `zipcode` are refused.
- A value is a credential when it is a JWT, 32 or more characters of hex or standard base64, or 32 or more of base64url with capitals, small letters and digits all present (so a long lowercase slug passes).
- Prediction markets with real money (polymarket.com, kalshi.com) are in the betting group, after spec v5 5 ("for now" rule 2).

## Needs from other lanes

None yet.

## Blocked

Nothing.
