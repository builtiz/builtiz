# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo builders: one person who has shipped an app, a tool or a side project and now has to tell people about it. They post on the networks builders use (Bluesky, Mastodon, LinkedIn, X, Threads, Telegram), and many already work beside an AI assistant (Claude, Claude Code, Codex, Cursor). Their job is to get one piece of news out on every network without rewriting it by hand for each one, at a time people will see it, and without it posting twice or not at all.

## Product Purpose

Builtiz is the marketing platform for solo builders. Today it lets a person write a post once, see it shaped for each network (length, link card, how it reads there), choose where it goes, and schedule it. It posts each post once or marks it failed and says why. Being built since 4 Dec 2026: the AI assistant connection, so a person drafts and schedules from the assistant they already use, after their yes in the chat. On the app (sign-ups off), an assistant can connect, read, write drafts that the person approves all at once in Approvals, and schedule or post after the person's yes in the chat. Drafting posts in the builder's own voice from what they shipped comes after launch. Success: the builder spends minutes, not an evening, on each announcement, and trusts that what they scheduled went out.

## Positioning

One post, shaped for each network, from one screen made for one person. A scheduler built for agencies and teams sells seats, queues and analytics; Builtiz shows the person how their own words will look on each network before they post, and says plainly what it does today. On the site, Bluesky, Mastodon, LinkedIn and Threads lead and X comes last (decided 2 Dec 2026): X now markets its own "post once, everywhere".

## Operating Context

Writing happens beside the product's own work: after a release, a changelog entry or a fix. The builder writes in the composer, picks networks in the rail beside the words, checks the preview per network, and schedules from the bar at the foot. The Calendar shows what is waiting and what went out.

## Capabilities and Constraints

- Use `HOSTED_NETWORKS` in `lib/site-claims.ts` for posting availability. List only live networks as places people can post. The demo also shows networks in `BUILT_NOT_OPEN` as "Preview only" without promising an opening date. The privacy policy and deletion page cover networks in both `BUILT_NOT_OPEN` and `BUILT_NOT_SHOWN` in `lib/site-demo.ts`. A network in its platform's review (`'review'`, YouTube since 14 Dec 2026, Instagram since 15 Dec 2026) has its network page and its legal lines; the home page and the footer leave it out. The page says the network is not open yet and that Builtiz is getting ready to ask for the review while the review has not been asked for (`REVIEW_NOT_ASKED`: both networks on 15 Dec 2026), and "in review" once it has; either way only Builtiz's test accounts can connect it.
- Before launch, sign-ups are closed; the site offers "Email me at launch" and keeps only the email address.
- Plans, decided 2 Dec 2026, shown on builtiz.com/pricing since 11 Dec 2026 as one table (`lib/site-pricing.ts`; no plan can be paid for until billing is live, and the page says so; prices in US dollars until checkout brings each country's price; the founding-member line stays hidden until launch): Free (no X; 15 posts a month on the other networks; 1 account per network; the assistant connection), Builder $29 a month or $290 a year, Pro $49 a month or $490 a year (Pro was $59 and $590 until 12 Dec 2026). Plans differ by how much you post; on the paid plans, only X has a monthly limit. Each person's month is their own (decided 11 Dec 2026): Free's starts when they create their account, a paid plan's when the plan starts, and when a plan ends their month on Free starts then. About half in India and Brazil. Founding members get 25% off their first 3 months, the same in every country; on yearly, the same value: 7.5% off the first year (decided 14 Dec 2026; it was 40% off the first year, 20% in India and Brazil, from 12 Dec).
- The AI assistant connection, decided 2 Dec 2026, on the app since 4 Dec (connect, drafts, Approvals, and posting from the chat; the Claude Code plugin, published; the assistant pages since 9 Dec; the command-line tool's sign-in on Builtiz's side since 14 Dec, with the tool itself not on npm yet): drafting and posting are separate permissions; Builtiz tells the assistant to ask before scheduling or posting but cannot check the chat. Builtiz enforces the allowed accounts, at most 10 scheduling or posting requests a day, where each accepted request covers one draft and can schedule or post to several accounts, and Post now from an assistant waits 5 minutes; any assistant post due within 1 hour gets an email with Undo, unless the person turns these email notices off (on the permission screen or in Settings, decided 5 Dec 2026); in-app Unschedule stays. In Approvals (finished 15 Dec) the menu counts the drafts that wait; each row shows its files (a video as a video), says what a chosen network still needs before it can post, and has its own Approve and Delete (with Undo); Approve all leaves out a row that is not ready and names it; a TikTok post is scheduled from the post itself. Choose “Drafts only” to keep scheduling in Builtiz. Unschedule is available until posting starts.
- The launch list's sentence (2 Dec 2026): new addresses read "Builtiz emails you when it opens, and may ask you up to 3 short questions before then." Addresses already on the list keep the sentence they agreed to (it is stored with each address).
- Public pages, decided 2 Dec 2026: a page per live network, free tools (six by 29 Dec: character counter, image checker, link length checker, Profile Kit, Mastodon character limit and the launch post skill for Claude), and, in the local preview, a permanent general MCP connection guide and a shared template for verified named assistants (`docs/site-guide.md`). No translation before launch.
- AI drafting is not built. The second headline ("Posts from what you shipped, in your voice.") switches on by a setting once it is.
- The code is AGPL-3.0 and public on GitHub (since 14 Dec 2026).

## Brand Commitments

- Name: Builtiz, everywhere. No personal name on any page.
- The site keeps the app's look, "Airy" (`docs/design-system.md`): same tokens and pieces, with the brand's type (Fredoka headings and buttons, Figtree text; the app keeps Schibsted Grotesk), at marketing scale and with more drama. One product, one look.
- Words follow `docs/ui-copy.md`: plain words, no internal terms, no hype.
- Headline: "Write once, shaped for each network." (decided 25 Nov 2026).

## Evidence on Hand

- The real app: composer, network rail, preview per network, schedule bar, Calendar. Product screens on the site are built from these components with sample posts marked as samples.
- AI assistant setup (local preview) uses one generic remote HTTP MCP guide with browser OAuth sign-in, the copyable Builtiz address, the permission choice and a read-only account-list check. Named guides and the Settings options share one client record with the official help link and required commands. Named claims remain available only while a real client test is within 90 days (`lib/site-assistants.ts`). Claude, Claude Code, Codex and ChatGPT passed on 9 Dec. ChatGPT was checked again on 10 Dec, Codex on 11 Dec and Claude Code and Claude on 12 Dec. Gemini web passed on 1 Jan 2027 for an eligible personal Google account. Thirteen proposals and three older research records remain hidden. The assistant directory and Settings share the same list of eligible clients. The general guide stays available without named entries. No provider setup screenshots are required.
- The landing page's live demo: a visitor types a post and sees it shaped for each network before any sign-up (`lib/site-demo.ts`).
- A list of networks at builtiz.com/networks, and a page per live network at builtiz.com/networks/{network} (8 Dec 2026): "Connect {network} in {n} steps" beside a capture of Builtiz's own screen, what a post holds there, what Builtiz may and may not do, how to disconnect, and questions (`lib/site-networks.ts`).
- The publishing engine's load test (`docs/load-test.md`), run against a stand-in network: 0 posts sent twice in every scenario; 500 posts due in one minute, the latest 1.03 seconds after its time (22 Nov 2026); a 2-hour soak of 5,122 posts held steady. Quote these as measured, with the date and "against a stand-in network"; the repeat on the hosted copy is still open.
- No customers, testimonials, logos, usage numbers or press. None may be invented.

## Product Principles

1. Show the product doing its job; never claim what it does not do yet.
2. Fewest clicks for the person's job.
3. Calm and exact over loud: the words a person writes are the hero.
4. Exactly once: a post posts once or is marked failed, never twice.
5. One product, one look, from the shared components.

## Never

Decided 2 Dec 2026: running ads, influencer outreach, paid reposts, AI video, daily unprompted articles, automatic search "fixes", invented scores, credits, "AI CMO", "autopilot" or "ban-safe" claims, Pinterest, agency seats, and an assistant posting without the person's yes. Instagram and TikTok left this list on 13 Dec 2026: images, video, Instagram, TikTok and YouTube are built before launch (by 15 Dec 2026: images on nine networks, the three networks, and video on YouTube and Instagram only so far; `docs/PROGRESS.md` has what is left), and each opens where its platform allows it (research in `docs/research/2026-12-14-media-and-networks/`).

## Accessibility & Inclusion

WCAG 2.1 AA: text at 4.5 to 1, one keyboard focus pattern, nothing carried by colour alone (`docs/design-system.md`).
