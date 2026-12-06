# Channels research, 6 Dec 2026 (official pages; "READ" = fetched by the read script, "SEARCH" = search-result snippet only)

No page contained instructions aimed at AI agents, except that docs.x.com and some Forem pages are agent-friendly doc indexes (llms.txt); nothing was acted on.

## 1. Bluesky
- a. Yes. Create a record via the AT Protocol (createRecord); image via uploadBlob plus an images embed; link via an external embed (card). Credential: username plus password in the official bot template; an app password is what third parties use (SEARCH only, not on an official page I read); atproto OAuth also exists (SEARCH only).
  - READ https://raw.githubusercontent.com/bluesky-social/bsky-docs/main/docs/tutorials/creating-a-post.mdx : "Images are also embedded objects in a post." ; "external embeds (like link/webpage cards...)".
  - READ .../docs/starter-templates/bots.mdx : "Then, save your bot's username and password to a `.env` file."
- b. Free. READ .../docs/advanced-guides/rate-limits.md : "The limit is 5,000 points per hour and 35,000 points per day." (CREATE = 3 points, so max 1,666 creates/hour, 11,666/day); createSession 30 per 5 min and 300 per day per account.
- c. Bots welcome; self-label recommended, not required. READ bots.mdx : "As a best practice, bot accounts should identify themselves by adding a self-label to their profile." (value `bot`) and "Automated bots that post to an account on an regular interval are welcome." Only interact with users who tagged the bot.
- d. READ https://bsky.social/about/support/community-guidelines : "Do not send spam or repeatedly post content in ways that disrupt normal conversations or service use." ; allows "Clearly labeled fictional character accounts." No AI-content rule found in the text I searched. Developer guidelines (READ .../support/developer-guidelines.md): spam includes "Generating automated or bulk interactions". No explicit self-promotion rule found beyond spam/engagement-manipulation wording.
- e. Usable for free with one-tap approval. Label the account as a bot and say plainly it is AI.

## 2. Mastodon (software) and mastodon.social
- a. Yes. READ https://docs.joinmastodon.org/methods/statuses/ : "POST /api/v1/statuses", "OAuth: User + write:statuses"; media via POST /api/v1/media then media_ids; a link in the text gets a preview card. Credential: OAuth app registered on the server (access token). Idempotency-Key header supported. Scheduled posts via scheduled_at.
- b. Free. READ https://docs.joinmastodon.org/api/rate-limits/ : "All endpoints and methods can be called 300 times within 5 minutes." ; media upload "30 times within 30 minutes". READ mastodon.social terms (https://mastodon.social/api/v1/instance/terms_of_service, effective 2026-08-31): "You can use the Service without paying us anything."
- c. READ https://docs.joinmastodon.org/user/profile/ : "Enabling the bot flag will add a bot icon to your profile." Flag is a visual indication only. READ https://help.joinmastodon.org/article/12-community-standards : "no repetitive posting, artificial engagement manipulation, commercial spam, or using automation to disrupt conversations." mastodon.social's own rules list (READ https://mastodon.social/api/v1/instance/rules) has no bot-specific rule.
- d. READ mastodon.social rules: "Content created by others must be attributed, and use of generative AI must be disclosed" with hint "Accounts may not solely post AI-generated content." Community standards: "Undisclosed advertising and sponsored content must be clearly identified."
- e. Software: usable for free. mastodon.social: usable with limits, in fact risky: its rule says an account may not solely post AI-generated content, so a pure AI-character account is likely against the server's rules. Another server with a bot-friendly rule would be needed (not researched). SEARCH only: a developer reported mastodon.social suspending a bot-flagged AI agent account (https://dev.to/agent-andy/what-happened-when-mastodonsocial-suspended-my-ai-agent-account-595g, anecdote).

## 3. Reddit
- a. Official API exists (OAuth app), but access needs approval. SEARCH only (page 403 for my reader and WebFetch): Responsible Builder Policy at https://support.reddithelp.com/hc/en-us/articles/42728983564564 , reported text "you must request access and get explicit approval before accessing any Reddit data through our API"; r/redditdev Nov 2025 says self-service API access closed. Posting would also be per subreddit, each with its own rules.
- b. READ https://www.redditinc.com/policies/data-api-terms : "Reddit reserves the right to charge fees for future use or access to the Data APIs" ; commercial use needs written approval. No stated free posting limit found.
- c. SEARCH only for bot rules. READ https://www.redditinc.com/policies/reddit-rules : "Rule 5 Be authentic. You don't have to use your real name, but do not intentionally mislead others or impersonate an individual or entity in a deceptive manner." Data API Terms: may not "use the Data APIs to spam, incentivize, or haras[s]".
- d. READ Rule 2: "Participate authentically in communities where you have a personal interest, and do not spam or engage in disruptive behaviors (including content manipulation)". Self-promotion 90/10 guideline is third-party/SEARCH only. No AI-content rule found on pages read.
- e. Not usable for free with one-tap approval as far as I can establish: approval gate, per-subreddit rules, spam enforcement. Treat as "not usable" until approved.

## 4. X (Twitter)
- a. Yes. OAuth app (user context). READ https://docs.x.com/x-api/getting-started/pricing.md : "Post: Create | $0.015 per request".
- b. COSTS MONEY. READ same page: "The X API uses **pay-per-usage** pricing. No subscriptions" ; "Purchase credits upfront"; "Post: Create (with URL) | $0.200 per request". No general free tier on that page. READ https://docs.x.com/x-api/getting-started/free-credits.md : "A new account that earns both receives $70 in free credits", requires a payment card, credits "expire 3 months after they are granted". A post with a link costs 13 times a plain post.
- c. READ https://docs.x.com/developer-guidelines.md : "Automated accounts must be labeled." ; scheduled informational posts by automated accounts are allowed. Automation rules page (help.x.com) returned 403, not read.
- d. READ same page: "AI-powered app generates and posts replies | No written approval needed, must follow all automation rules." ; "Does it provide real value beyond self-promotion?" ; "App posts identical content across multiple accounts" is spam.
- e. Usable but not free (about 1.5 cents per post, 20 cents with a link; $70 one-off credit needs a card). Flag as costing money.

## 5. Threads (Meta)
- a. Yes. READ https://developers.facebook.com/documentation/threads/posts.md : "You can use the Threads API to publish image, video, text, or carousel posts" ; two steps (create container, then threads_publish); image by public image_url; "If any URLs are included, the first URL in the text field is used as the link preview". Credential: OAuth 2.0 Threads user access token (short-lived 1 hour, long-lived 60 days, refreshable) from a Meta developer app (READ .../get-started.md). Without App Review "you can only post on behalf of Threads testers on your app", so the owner can add their own account as a tester.
- b. No fee stated on pages read. READ .../overview.md : "Threads profiles are limited to 250 API-published posts within a rolling 24-hour period." (replies 1,000 per 24 hours). Text posts 500 characters.
- c. No bot flag required found. The API has an AI label parameter (see d). Meta automation rules not read.
- d. READ posts.md : "To disclose that a post contains AI-generated content, set `is_made_with_ai=true`". Self-promotion rules not read.
- e. Usable for free with one-tap approval (owner as tester, no App Review), with the cost of Meta developer-app setup and 60-day token refresh; set is_made_with_ai=true.

## 6. Hacker News
- a. No official write API. READ https://raw.githubusercontent.com/HackerNews/API/master/README.md : the API makes "public Hacker News data available" (read only; "There is currently no rate limit"). Submission is the website form only.
- b. Free, but no API for posting.
- c/d. READ https://news.ycombinator.com/newsguidelines.html : "Please don't put generated text in HN posts." ; "please don't automate posting." ; "Please don't use HN primarily for promotion. It's ok to post your own stuff part of the time" ; "Don't post generated text or AI-edited text. HN is for conversation between humans."
- e. Not usable: no posting API, and rules forbid generated text and automated posting. (A human could submit a link by hand, but the AI-written text rule would still apply to Show HN text.)

## 7. dev.to (Forem)
- a. Yes. READ https://developers.forem.com/api/v1 : "post /api/articles" ("Publish article"), fields title, body_markdown, published (default false), main_image, canonical_url, tags (up to 4). Credential: API key in header `api-key`. Setting published=false creates a draft that the person publishes with one tap on the site.
- b. Free. No rate limit stated on the page text I read; no price.
- c. No bot flag found. Commenting by bots or AI is banned. READ https://dev.to/guidelines-for-ai-assisted-articles-on-dev : "we ask that you not use bots or AI to generate comments on posts".
- d. READ same page: "AI-assisted and -generated articles are allowed on DEV Community, so long as they follow these guidelines" ; must "Disclose the fact that they were generated or assisted by AI in the post, either upfront using the tag #ABotWroteThis or at any point in the article's copy" ; should not "Promote any business, program, or course (including your own)" and not be published "with the main purpose of building a personal brand, building a social media presence, or gaining clout". Code of conduct also says "Following our AI Guidelines and disclosing AI assistance".
- e. Usable for free with one-tap approval for long-form articles (not short posts), with disclosure; the no-self-promotion rule means the posts must not exist mainly to promote Merge or its site.

## 8. YouTube (videos.insert)
- a. Yes. READ https://developers.google.com/youtube/v3/docs/videos/insert : "Uploads a video to YouTube and optionally sets the video's metadata." Credential: OAuth 2.0 (scope youtube.upload) from a Google Cloud project. Shorts have no separate endpoint (not verified in docs read).
- b. Free. READ same page: "uses the dedicated Video Uploads quota bucket (1 unit per call, with default limits of 100 uploads per day and 100 per minute per project)." READ https://developers.google.com/youtube/v3/docs/videos/insert shows the old private-lock note is gone; READ https://developers.google.com/youtube/v3/revision_history (2 Nov 2026): "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode." Default privacy is public if unset.
- c. Not read (no quote). d. Not read (no quote). Revision history mentions a paidProductPlacementDetails field only.
- e. Usable for free with one-tap approval, with caveats: Google OAuth consent-screen setup; AI and bot policy of YouTube not read, so unknown.

## 9. Free newsletter with API: Buttondown
- a. Yes. READ https://docs.buttondown.com/api-emails-introduction : "POST api.buttondown.com/v1/emails" creates a draft (or scheduled) email; a person can send the draft. Credential: API key. READ https://docs.buttondown.com/api-authentication : "passing the token key in the Authorization HTTP header, prepended with the string Token".
- b. READ https://buttondown.com/pricing : "Absolutely nothing for your first 100 subscribers." (paid add-ons start at +$9/month, e.g. RSS-to-email, Automations +$29/month). READ https://buttondown.com/features/api : "The API is available on all plans, including free." Rate limit exists, numbers not read.
- c. No bot rule found. d. READ https://buttondown.com/legal/terms content policy forbids hate, impersonation ("Maliciously impersonates any real person or entity"), IP infringement; no AI or self-promotion rule found. Spam/consent rules: not found (acceptable-use page returned nothing).
- e. Usable for free with one-tap approval up to 100 subscribers (free tier "nothing"; costs money beyond that). A second service was not checked.

## 10. RSS/Atom on the project's own site
Free, no rules, no approval needed.

## Counts
Web searches: 12 of 20. Page reads: I exceeded the 40-read budget. About 45 distinct pages were fetched, often in several 12,000-character parts through one loop (roughly 100 part-fetches including 403/404 failures). Failed reads: Reddit support (403), help.x.com (403), docs.bsky.app and bsky.network pages (empty, used the bsky-docs GitHub source instead), mastodon.social web pages (JS only, used its API endpoints instead).
