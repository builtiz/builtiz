# Site guide: the public pages, page by page

As of 14 Dec 2026 (YouTube's network page in review on 14 Dec; the three assistants added hidden on 14 Dec; one list of pages, the not-open line and the email field's cursor, from the 13 Dec audit's bundle B; the network pages, the four AI assistants tested on 9 Dec with ChatGPT re-checked on 10 Dec, Codex on 11 Dec and Claude Code and Claude on 12 Dec, their pages in one look and the home page's assistants on 13 Dec, the Mastodon limit tool, the pricing page, and how a full audit of the site runs). Read this before you build or change a page on builtiz.com. `CLAUDE.md` points here.

This guide says which pages the site has, what each kind of page holds and in what order, where its words come from, and what tests guard it. How a page looks is in `docs/design-system.md` ("Public pages" and "What Builtiz never looks like") and `apps/web/DESIGN.md`. Its words follow `docs/ui-copy.md` ("Public pages"). What the product is and promises is in `apps/web/PRODUCT.md`. Those files win where they say more; this one does not repeat their tables.

Decided 2 Dec 2026 (the growth research, approved as recommended): search basics and real pages now; search and AI-answer views read-only after launch; ads never. A page exists because a person looks for it and Builtiz can answer truthfully, never to fill a sitemap.

**Picked 7 Dec 2026** from the site wireframes (the 6 and 7 Dec canvas): the demo holds any number of networks as A3, a summary line first (below, Home); a list page for networks (`/networks`) and one for assistants (`/assistants`); each network page centred on "Connect {network} in {n} steps" with a real capture of Builtiz's own Connect window, retaken by a capture job; the home page keeps the moment chips and the load-test numbers, and each network's line moves to its network page. The app's assistant step ("Which assistant do you use?" in Settings) is decided for after its steps are tested on real assistants.

## The rules every page keeps

1. **True today.** Every claim comes from `apps/web/lib/site-claims.ts` (networks, features, phase) or a list in code named below. A page, a section or a link whose claim is not true is not drawn. Never "coming soon" or a date; the one exception is the demo's "Soon in Builtiz" (`docs/ui-copy.md`).
2. **Decided is not built.** A decision on record (a price, the assistant connection, a new promise) reaches a page only in the pull request that makes it true on the hosted copy.
3. **Hand-written, never stamped.** No pages by the hundred from one template, no generated comparisons, no "best X" lists, no mascots made from other companies' logos. Pages that share a design differ in their facts: limits, steps, captures, questions. A check fails a page that shares more than half its words with another page (below).
4. **One product, one look.** Built only from the shared components and tokens. Nothing from "What Builtiz never looks like".
5. **Previews before code** for a new kind of page (below).

## Friction rules

- **Try before any sign-up.** The demo and every free tool work with no account, no email and no card, and show their result at once, on the page.
- **No pop-ups, no email walls, no countdowns, no sale banners, no chat widgets.** Nothing covers the page or moves under the reader.
- **No cookie banner.** The site sets no cookies and keeps no person profiles. Page views are counted without cookies with PostHog (in the stack since 18 Nov; decided 2 Dec, the measurement slice): its browser code in cookieless mode with memory-only persistence and person profiles off, autocapture off, no session replay on the site, and an allowlist of the events and fields sent (`lib/site-analytics.ts`; the privacy page names each). It is off until `NEXT_PUBLIC_POSTHOG_KEY` is set at build. Its calls go straight to PostHog's EU host; if they ever go through builtiz.com, their exact address goes into `siteApiPaths` and `lib/proxy-rules.ts`, with tests. A new site event is added to that allowlist and to the privacy page in one pull request. A change that needs a banner is a change to this rule, asked of the founder first.
- **One main button in view** (`data-main`; the bar's button turns quiet). Before launch it is "Email me at launch"; at launch, "Start free".
- **Answers in the page.** Questions and their answers are in the server's HTML, open, with no accordion that hides text until clicked.
- **One page, one job.** A page ends when its job is done. Long pages are cut, not given more sections.

## Speed and accessibility budgets

Measured on a production build in a clean headless browser (`apps/web/CLAUDE.md`, rule 8 and its traps), at 375 and 1280 px. Numbers go in the pull request.

- **Until the tools below run in CI for the public pages,** the pull request measures by hand and reports the numbers. Playwright with axe runs in CI since 5 Dec (`apps/e2e`, measurement pull request 7), on a build with `SITE_HOST` set and the real API on its own database; it walks the app's screens with axe, and on the public pages only checks what they send to PostHog and Sentry. Walking each public page with axe is a list to add there. lychee for links is not added yet.
- **Core Web Vitals "good"** (Google's thresholds, at the 75th percentile once real visits are counted): Largest Contentful Paint 2.5 s or less, Interaction to Next Paint 200 ms or less, Cumulative Layout Shift 0.1 or less. Before real visits exist, measure on a throttled phone profile in the lab.
- **No heavier than the home page.** A new page's first JavaScript is at most the home page's, measured in the same build; a free tool's own code loads after the page.
- **Works without JavaScript** for everything but the tool or the demo itself: the words, the links and the answers are server-drawn.
- **Images:** a page's largest image is sized and has its width and height set; captures are WebP or AVIF; nothing loads from another site.
- **Pictures of the app** (the connect forms and rows of the network pages, and the home page's Calendar, on the sample week of `scripts/site-demo-seed.sql`) are listed in `apps/web/lib/site-captures.json` with the files that draw each screen, and retaken on sample data with `pnpm --filter @builtiz/e2e captures` (`apps/e2e/tests/captures.capture.ts`). A hash of those files, and of the picture written, is kept in a `.json` beside each picture; `pnpm check:captures` (in CI) fails when they changed and the picture was not retaken, or when the picture is not the one its `.json` was written for. `lib/site-captures.test.ts` fails when a file that draws a picture is not listed (a component or a file of `lib` the listed files reach through their imports, and the networks' rules in `packages/connectors`), save the ones it leaves out by name with a reason. The capture job refuses `E2E_SKIP_BUILD` and a build of the API or a package older than its sources, writes again a picture that is not the one it wrote last, and takes the pictures in three groups, each refusing a database the one before would not leave: the connect pictures before the sample week is seeded, the Calendar before the sample assistant is, then Approvals.
- **WCAG 2.1 AA:** axe with Playwright finds no serious or critical issue; one `h1`; headings in order; every control 44 px tall on touch; the 2 px focus ring; nothing carried by colour alone; reduced motion stops all movement.

## The map

Built today: the home page, `/networks`, the network pages, the four legal pages, `/assistants` and the pages of the four assistants tested on 9 Dec (Claude, Claude Code, Codex and ChatGPT; ChatGPT again on 10 Dec, Codex on 11 Dec, Claude Code and Claude on 12 Dec); the nine other assistant pages are built hidden until each is tested (Muse Code, Grok Bot and Grok added 14 Dec). Everything else below is decided (2 Dec, the list pages 7 Dec) and built one pull request at a time.

| Page | Address | State |
| --- | --- | --- |
| Home | `/` | Built; changes below |
| Networks | `/networks` | Built: one row per live network, each to its page, then one per network in review (YouTube since 14 Dec) |
| Network | `/networks/{network}` (`/networks/bluesky`) | Built, one per live network (Bluesky, Mastodon, Discord, LinkedIn, Telegram, X) |
| AI assistants | `/assistants` | Built 8 Dec, shown since the tests of 9 Dec: one row per assistant tested within 90 days |
| AI assistant | `/assistants/{assistant}` (`/assistants/claude-code`) | Built for thirteen assistants (ten on 8 Dec, Muse Code, Grok Bot and Grok on 14 Dec); shown for Claude, Claude Code, Codex and ChatGPT (tested 9 Dec; ChatGPT again 10 Dec, Codex 11 Dec, Claude Code and Claude 12 Dec), the nine others hidden until tested |
| Assistant x network | `/assistants/{assistant}/{network}` | To build, tested pairs only |
| Free tool | `/tools/{tool}`: `/tools/mastodon-character-limit`, then `/tools/post-preview` | Mastodon limit built 9 Dec; post preview to build |
| Comparison | `/compare/{product}` (`/compare/typefully`) | Later, hand-written |
| Pricing | `/pricing` | Built 11 Dec 2026: the plans are shown before they can be paid for |
| Docs | `/docs`, `/docs/{page}` | With the assistant connection and the self-host guide |
| Changelog | `/changelog` | Later |
| Legal | `/privacy`, `/data-deletion`, `/terms`, `/refunds` | Built |

Addresses are lowercase, words joined by hyphens, with the registry's id for a network (`packages/connectors/src/rules.ts`) and the assistant list's id for an assistant. An address never changes once live; if it must, the old one redirects with a 308.

### Navigation

- **Today** (`SiteBar`, `docs/design-system.md`): the mark, then from 768 px the bar's places ("Networks", "AI assistants" while an assistant is shown, and the site's other pages that exist: `barLinks`, `lib/site-map.ts`), a quiet "Sign in", and "Email me at launch". Below 768 px the bar keeps the mark and the button ("Sign in" beside it from 640 px; with no button, "Sign in" alone; always in the footer, as the founder kept it on 10 Dec), and the same places, from the same list and in the same order, sit in a row under it (`nav aria-label="Pages"`) that scrolls away with the page while the bar stays. The links never wrap or shrink: when they do not fit, the row scrolls sideways with no scroll bar, and opens on the place the visitor is in (`revealBy`). Measured 10 Dec: four places fit whole from 360 px and run 28 px too wide at 320, so the fourth place rechecks 320 px. The place the visitor is in is `aria-current` at every width ("page" on its own page, "true" on a page inside it, as a network page is inside Networks; `lib/site-bar.ts`), and underlined in the row; the wide bar shows no mark. Focus follows what is seen: the mark, "Sign in", the button, then the row. At a larger browser font on a phone (under `20rem`: 320 px at the usual 16 px, 400 px at 20 px) the bar tightens its gaps and the mark so the page never scrolls sideways; its breakpoints are in rem so they follow the browser's font size (13 Dec audit). No menu yet (below). "Networks" took the place of How it works on 9 Dec 2026; "AI assistants" joined with the first tested assistants (9 Dec); the phone's row on 10 Dec.
- **The bar's places** (Register 9 Dec, 7 and 11, and 10 Dec, 1): Networks, AI assistants (once one is shown), Pricing (in the bar since 11 Dec), Docs (once it exists), each a plain link to a list page; Free tools join at 3 tools, the GitHub link at launch. Every other new page is reached from the footer and the home page. Below 768 px a row of the bar's links goes under the bar, and a Menu button comes only with a fifth place, beside the row (10 Dec, 2). The row is built. The Menu comes with the fifth place and opens a plain link per place, no dropdown (10 Dec, 1). `barMenu` holds the rule, and its test fails once `barLinks()` reaches five.
- **The footer lists every page that exists,** from data, never typed by hand: Builtiz (Pricing, Changelog, Docs, Sign in), Networks (each live network's page), AI assistants ("All assistants", to `/assistants`, then each shown assistant's page by name, while an assistant is shown: Register 10 Dec, 6), Free tools, Legal, Contact. Each network's and assistant's link starts with its mark, 16 px; the two "All" links have none (Register 10 Dec, 8). A group with no page is not drawn. **One list of pages** (`siteMap()`, `lib/site-map.ts`, 13 Dec audit) feeds the bar (`barLinks`), the footer (`footerGroups`), the sitemap (`sitemapPaths`) and every page's metadata (`pageMetadata`): home, `/networks` and each network page from `networkPages()`, `/assistants` and each shown assistant, then `SITE_PAGES` (`lib/site-pages.ts`, which keeps its three groups and imports nothing). A page listed twice, or one with no search fields, fails the build.
- **Order of networks on the site:** Bluesky, Mastodon, LinkedIn, Threads, then X (decided 2 Dec: X now markets its own "post once, everywhere"). The registry's order (`NETWORKS`: bluesky, linkedin, x, mastodon, threads) is for code. The site reads `SITE_NETWORK_ORDER` in `lib/site-claims.ts` (built with the network pages, which read it, as the footer does), typed over every network, filtered by `HOSTED_NETWORKS`; Threads shows only once it is `live`. `liveNetworks()`, `liveNetworkNames()` and the demo's cards (`demoNetworks` in `lib/site-demo.ts`) switched to it with the home page's network rows (8 Dec), so the headline, the demo and the cards agree; `site-claims.test.ts` and `site-demo.test.ts` pin the site's order.

## Search fields, the same for every page

Each template below fills these. `lib/site-seo.ts` holds the title and description of every page, so a test reads them all; a page reads its metadata from `pageMetadata`.

- **Title:** the page's own words first, then ", Builtiz" (`TITLE_TEMPLATE`, set for the site in `app/(site)/layout.tsx`; the app keeps the same in `app/layout.tsx`, which the pictures' check hashes); about 60 characters at most, where Google's results usually cut a title. A title that names Builtiz already is set whole, so none says Builtiz twice (`setWhole`; the 13 Dec audit found seven). The home page's title is set whole and says "scheduler" ("Builtiz: the post scheduler for solo builders").
- **Description:** one or two sentences, about 155 characters at most (where results usually cut it), true today, from the same claims as the page.
- **Link card:** Open Graph and X card tags; the image is 1200 x 630 with the words in its centre, which crops well on X, LinkedIn, Bluesky and Mastodon (the brand kit's template, `scripts/brand/link-preview.html`). One image for every public page (`public/brand/link-preview.png`, set in `lib/site-seo.ts` `LINK_PREVIEW`); the X card is the large `summary_large_image` kind. A page that needs its own card adds its own image file beside its page.
- **Structured data:** JSON-LD in the first HTML, only for what the page shows.
- **Sitemap and robots:** route handlers inside the site's folder, `app/(site)/site/sitemap.xml/route.ts` and `app/(site)/site/robots.txt/route.ts`, from `lib/site-crawl.ts`, since the site host rewrites every address under `/site` (`lib/site-host.ts`) and a file at the app's root would answer on app.builtiz.com instead. `hostPlan` tests cover `/sitemap.xml` and `/robots.txt` on both hosts; the app's host keeps `noindex`. The sitemap lists every page in the one list (`siteMap()`), and nothing else; a page that is not drawn is not listed. robots.txt allows search and AI bots, training bots too (decided 2 Dec), and names the sitemap. The same goes for `/changelog/rss.xml` and any generated link-card image.
- **Internal links:** named per template; every page is reached from at least one other page and the footer, and links only to pages that exist.
- **One canonical address** per page, on builtiz.com.

## Page templates

Each template lists its purpose, its sections in order, its data, its components, its search fields and its tests. "Exists" names a real file; "to build" is the name the building session uses. Section headings follow `docs/ui-copy.md`: at most 6 words, plain, no banned words.

**Words a page may need that the copy check refuses in the app:** server, Claude, MCP, API and the like. The check gives every site file the key `web` today (`scripts/check-copy.mjs`; only the legal pages have their own, `site.legal.page`). The first pull request that needs one adds keys the way the legal pages have theirs, by folder: `site.tools.page`, `site.assistants.page`, `site.docs.page`, and names each allowed word with its key in the banned block of `docs/ui-copy.md`. A word is allowed only on the pages that need it.

### Home (`/`)

**Purpose:** say what Builtiz does and let a person see it work in the first screen.

**Sections, in order** (today's, with the changes picked on 2 and 7 Dec marked "new"; phone first, checked at 320 and 390 px):
1. Headline, subline, and the live networks named under it, "for Bluesky, Mastodon, LinkedIn and X" (new; from `SITE_NETWORK_ORDER`, never typed). A line on the result for the person (new).
2. The demo, as A3 (new, picked 7 Dec). Over the box, after "Start from a sample:", moment chips that fill it with a sample: a release, a fix, launch day, a milestone. A chip fills the box only when pressed, and "Put my words back" undoes it (`demoBox` in `lib/site-demo.ts`: every set of the visitor's own words a chip or a link replaced is held, an edited sample too, and "Put my other words back" goes through them while words of theirs are in the box); a chip does nothing while code loads, so keys typed early stay. After the box, one summary line in the app's words ("Too long for {n} of {total} networks.", and "Fits on all {total} networks." when nothing is too long; {total} is the demo's networks, 6 on 8 Dec), a note pill for each network that is too long (the first 3, then "{n} more", which opens the list), a folded line "See all {n} networks" with how many it fits on ("Fits on {n}"), and the card of the first network that is too long, else the first network. Pressing a pill or a row shows that network's card. Counts come from `demoNetworks()` and the demo's rules, never typed, so it holds any number of networks; past 12 the opened list has a field to find one. A phone shows one card; from 1024 px up to three, stacked, with their dashed lines. Folds count as fitting; the card and its row say where the post folds. Checked at 375 and 1280 px like every page, and at 320 and 390 px for the phone.
3. Where Builtiz posts (built 8 Dec): one plain row per live network, its name and a link to its network page, and "All networks" to `/networks`. No line per network here: `NETWORK_LINES` moved to the network pages (picked 7 Dec), and `PRODUCT_LINES` stays the home page's own claims.
4. Draft posts from your AI assistant (built 13 Dec, Register 13 Dec, 3): the networks' rows for each assistant shown, its maker's mark, its name and "Connect {name} in {n} steps", the heading of its page, linked to it, and "All assistants" to `/assistants`. Not drawn while none is shown, nor on a copy with no whole address, where the assistant pages are not drawn either.
5. See your whole week (the Calendar capture).
6. It posts once, with the load-test numbers (new): as `apps/web/PRODUCT.md` words them, measured "against a stand-in network": 0 posts sent twice in every scenario, and 500 posts due in one minute, the latest 1.03 seconds after its time (22 Nov 2026). Held as a constant beside `PRODUCT_LINES` with its date; the repeat on the hosted copy is still open, so nothing claims it.
7. The promises.
8. Questions, with "Who is Builtiz not for?" (new).
9. Email me at launch (before launch) or Start free (at launch).

The A3 pull request also changes `apps/web/DESIGN.md` ("The demo" and Layout's first screen), the `Demo` row in `docs/design-system.md` and the Home page row of `docs/ui-copy.md`.

**Data:** every sentence the page shows is in `HOME_WORDS` (13 Dec audit), beside `liveNetworks()`, `PRODUCT_LINES`, `FEATURES`, `networksAnswer`, `soonAnswer` (`lib/site-claims.ts`), where `pnpm check:copy` reads them and `site-claims.test.ts` pins them (the demo's answer stays true while the demo calls no address); the demo's rules (`lib/site-demo.ts`); the load-test numbers as a constant beside `PRODUCT_LINES`, with the date measured; the assistants' rows from `assistantRows` (`lib/site-assistant-pages.ts`), which counts steps as each page's heading does (`connectCount`).

**Components:** `SiteBar`, `Demo`, `PreviewCard`, `EarlyAccessForm`, `LaunchButton`, `AssistantLogo`, `SiteFooter`. Where Builtiz posts and the assistants are drawn as rows (picked 7 Dec), not a row of identical icon cards ("What Builtiz never looks like").

**Search:** title set whole, with "scheduler" in it ("Builtiz: the post scheduler for solo builders"); Organization and WebSite (exists, `lib/site-structured-data.ts`; SoftwareApplication comes with its offers, once plans can be paid for); links to every network page, the two free tools and each assistant page shown (the assistants' section, 13 Dec).

**Tests:** exists: `site-claims.test.ts` (no claim without its line, only live networks), `site-demo.test.ts`, `site-assistants.test.ts` (the assistants' rows: the four shown on 12 Dec, each with its page's heading, none with no whole address or past every test's 90 days). To build: the names under the headline equal the live networks in site order; the summary line's counts equal the notes the demo draws, at 5 networks and at a made-up 40.

### Networks (`/networks`)

**Purpose:** one place that lists where Builtiz posts, for a visitor who wants to check their network before reading more (picked 7 Dec).

**Built 8 Dec 2026** (`app/(site)/site/networks/page.tsx`). **Sections, in order:** `h1` ("Where Builtiz posts"), one sentence (`networksAnswer`); before launch, the not-open line (`ClosedLine`, below); one row per live network in site order, with its name, what Builtiz counts there (`counts` in `NETWORK_PAGES`, with the registry's numbers, never `NETWORK_LINES`, which belongs to the network page) and a link to its page; the question "Which networks are next?" answered with `soonAnswer`, as the home page's questions do; the main button is the bar's. Drawn only while a network page exists (`networkPages()`), so every row has a page to link to.

**Data:** `networkPages()`, the registry's rules, `soonAnswer`. **Search:** title "Networks Builtiz posts to" (it names Builtiz, so it is set whole); CollectionPage and BreadcrumbList; linked from the home page's "All networks" and the footer's Networks group. **Tests:** its rows equal the live networks in site order; every row links to a page that exists.

### Network (`/networks/{network}`)

**Purpose:** answer "can Builtiz post to Bluesky, and how well" for someone who already uses that network. Every scheduler studied has one page per network it supports, and none for a network it does not (14 of 14).

**Built 8 Dec 2026** for Bluesky, Mastodon, LinkedIn and X (`app/(site)/site/networks/[network]/page.tsx`); any other address under `/networks/` answers the site's not-found (`dynamicParams = false`).

**Sections, in order:**
1. `h1` "Connect {network} in {n} steps" (Register, 7 Dec 8; "in 1 step" when there is one), counted from the page's own steps; its line from `NETWORK_LINES` (moved here from the home page, 7 Dec); before launch, "Builtiz is not open to new accounts yet. Leave your email." (`ClosedLine`, `components/site/closed-line.tsx`: the one piece every page with steps draws under its lead, 13 Dec audit); "{Network}'s own labels last checked {date}".
2. The steps a person takes, with the network's own labels quoted exactly (Bluesky's "App passwords"), beside a real capture of Builtiz's own screen for that network, captioned as Builtiz's own screen and without a window frame: the connect form for Bluesky and Mastodon (`ConnectDialog`, `AddressDialog`); for LinkedIn and X, which sign in on their own sites, that network's row of Social accounts, with "{Network}'s own sign-in page opens next." under it (the founder, 8 Dec: option A). Captures are retaken by the job (Playwright on sample data); a pull request that changes a captured screen updates its picture. Pictures are imported in `pictures.ts` beside the page, so their size comes from the file.
3. What a post holds on {network}: its count and limits in plain sentences, what happens over a limit, what a link does, where a long post folds. Numbers come from the registry's rules, never retyped (Mastodon's limit is each account's own, so its page says how Builtiz reads it).
4. What Builtiz can do: the access asked for, said as the app says it before leaving (`beforeLeaving` in the registry) and as the privacy policy says it.
5. What Builtiz does not do on this network (from the connector's known limits: no threads, no images yet).
6. How to disconnect, in Builtiz and in the network's own settings (the same places as the deletion page; a test holds them together).
7. Questions written for this network (at least 4, each true and different).
8. Other networks (links) and "All networks". The main button is the bar's (before launch "Email me at launch").

Not built yet from the 2 Dec template: the demo set to that network (it needs a one-network mode of `Demo`, and its code weighs on the page), and "Start free" with the network chosen, at launch.

**Data:** the registry's rules (`packages/connectors/src/rules.ts`: the count, the limits, `beforeLeaving`); `HOSTED_NETWORKS`, `NETWORK_LINES` and `SITE_NETWORK_ORDER` (`lib/site-claims.ts`); everything else hand-written per network in `lib/site-networks.ts`: `NETWORK_PAGES`, typed over every network, `null` for one with no page yet, with `steps`, `capture`, `captureNote`, `limits`, `access`, `notDone`, `disconnect`, `faq` and `checkedOn`. Other companies' labels are read again every month and `checkedOn` moves with them (Register, 7 Dec 8); `pnpm check:copy` warns in CI once a `checkedOn` is more than 31 days old (UTC).

**Words:** the copy check reads the page and `lib/site-networks.ts` with the key `site.networks.page`, where a network's own label in quotes may hold a word the app never uses (X's "Apps and sessions", Mastodon's "Revoke": `QUOTED_LABELS` in `scripts/check-copy.mjs`).

**Components:** the page's own sections, built from the tokens; `NetworkIcon`; `SiteFooter`.

**Search:** title "{Network} scheduler for builders, Builtiz"; WebPage and BreadcrumbList (home, `/networks`, then the page); in the sitemap and the footer from the one list (`siteMap()`, which reads `networkPages()`); links to the other network pages, and later to the assistant x network pages for that network.

**Tests (`site-networks.test.ts`):** every network that is `live` has a page, and the test fails when one is missing; no page for a network that is not `live`; the site's order; the title counts the steps; the limits come from the registry; the disconnect lines name the deletion page's places; 4 questions or more; every capture is in the job's list and imported; the page overlap check over the pages' words.

### AI assistants (`/assistants`)

**Purpose:** one list of the assistants Builtiz works with, each to its page (picked 7 Dec). While no assistant is shown, the page answers the site's not-found and is in no link, footer or sitemap.

**Built 8 Dec 2026, shown since 9 Dec** (`app/(site)/site/assistants/page.tsx`, words in `ASSISTANTS_WORDS`), when the founder tested Claude, Claude Code, Codex and ChatGPT on the real apps against the hosted copy (Register 9 Dec, 15 and 21). On the site host, `/assistants` is the site's and `/assistants/allow` stays the app's (`SHARED_ROUTES` in `lib/site-host.ts`). **Sections, in order:** `h1` ("Draft posts from your AI assistant"), one sentence on drafting from the assistant a person already uses; one row per shown assistant, its maker's logo (`AssistantLogo`, Register 10 Dec, 7), its name and "Connect {name} in {n} steps", its page's heading (Register 13 Dec, 3; "Last tested {date}" until then, which its page still says), linked to its page; "Will it post without asking me?" answered; the main button is the bar's.

**Data:** `ASSISTANTS` and `shownAssistants()` (`lib/site-assistants.ts`): shown only while `lastTested` is within 90 days (from the test day, counted in UTC: ChatGPT, tested 10 Dec, shown through 9 Mar; Codex, walked 11 Dec, through 10 Mar; Claude Code and Claude, tested 12 Dec, through 11 Mar), read each time the page is drawn. From day 75 `pnpm check:copy` warns on every run (step 7, `testDue`), which CI shows on the run: 15 days to test again before the page goes. **Search:** title "AI assistants that work with Builtiz" (set whole; its fields are in `SITE_SEO`); CollectionPage and BreadcrumbList (`assistantsStructuredData`, `lib/site-structured-data.ts`); in the bar ("AI assistants"), the sitemap and the footer ("AI assistants", "All assistants") only while shown. **Tests (`site-assistants.test.ts`, `site-crawl.test.ts`, `site-networks.test.ts`):** the four shown through 9 Mar 2027 (Codex through 10 Mar, Claude Code and Claude through 11 Mar) and the six others hidden; the 90 days, counted by the calendar; nothing in the sitemap or the bar while none is shown; `site-host.test.ts` for the shared name. Every public page and the sitemap are redrawn (ISR, `revalidate = 86400` in `app/(site)/layout.tsx` and the sitemap's route) on the first visit more than a day after their last drawing; that visit still gets the old page, so a lapsed test's pages, footer link and sitemap lines are gone from the visit after it, with no new build.

### AI assistant (`/assistants/{assistant}`)

**Purpose:** show a person how to connect Builtiz to the assistant they already use, what it can do there and what it cannot.

**Built 8 Dec 2026** for ten assistants, and on 14 Dec for Muse Code, Grok Bot and Grok, each hidden until its walk (`app/(site)/site/assistants/[assistant]/page.tsx`): each page is drawn only while its assistant is shown, so every other address answers the site's not-found (`dynamicParams = false`). Shown since 9 Dec: Claude, Claude Code, Codex and ChatGPT, with their steps as the founder's tests showed them. He re-checked Claude on 10 Dec after the API's sign-in fix (Register 9 Dec, 21): one Allow schedules, so its steps name no second Allow. ChatGPT was re-checked on 10 Dec too (`lastTested` 10 Dec): a first add still shows "Continue to Builtiz", and one Allow with "Schedule after you confirm in the chat" schedules; its page now answers ChatGPT's name clash ("An app with this name already exists"), its "Your Builtiz connection has expired" card (after a Disconnect, or posting turned on for a Drafts-only connection) and its "Uninstall". Since 10 Dec ChatGPT's steps are drawn in the form you copy and see (Register 10 Dec, 9, the founder's yes to its wireframe and connected pieces the same day); Claude Code's steps joined that form on 12 Dec (Register 12 Dec, 1 to 4: commands to run in a terminal, steps in words with no picture of a terminal, Builtiz added for every project): add Builtiz with `--scope user`, sign in with `claude mcp login builtiz`, then Builtiz's Allow screen; its old one-folder add and `/mcp` step are gone. Codex's joined on 12 Dec, from its 11 Dec walk on Codex 0.175 (Register 12 Dec, 1 to 4 and 6): one command, `codex mcp add builtiz --url {address}`, adds Builtiz and opens Builtiz's Allow screen, so its steps are that command and Allow, each with the line Codex prints back; the two lines the command writes to `~/.codex/config.toml` are a question, not a step. Its first question says Codex already has Builtiz for someone who added it in ChatGPT with the same account, as a test showed on 12 Dec (Register 12 Dec, 3). Claude's joined on 12 Dec, from its walk that day on claude.ai on the web, on the Ultra plan (Register 12 Dec, 9): "Plugins", then "Add" and "Add custom connector", with "OAuth" under "Sign-in method" and "Sign in when needed" in "Other options"; nothing signs in at Add, so step 2 asks for the social accounts in a chat and presses "Reconnect" on claude.ai's "Authorization required" card, then Builtiz's Allow. Its 9 Dec "Couldn't connect" and its "Allow additional access to continue" card (after "Drafts only", then scheduling allowed in Settings) are fixes now, not questions. Step 1 names the click that turns on "Sign in when needed", seen on 13 Dec when the founder opened the form again and cancelled it: "…" at the right of "Other options", then its tick box.

**Sections, in order:**
1. Its maker's logo in a tile (`AssistantLogo`), `h1` ("Builtiz in Claude Code"), one sentence on what the person can ask for, "Last tested in {name} on {date}" and the day its maker's help page was read (the steps follow the test). Before launch, one line under the lead, before step 1: "Builtiz is not open to new accounts yet. Leave your email." (`ClosedLine`, the same piece as the network pages, Register 13 Dec, 5, which reverses 12 Dec, 8; never a date; "Leave your email" to the home page's form while its list is open; gone once sign-ups open). The main button is the bar's. On a page whose first step is a command to run in a terminal (`leadCopy`: Claude Code and Codex), the one Copy under the lead is that command ("Step 1 of {n}: run this in your terminal."), and Builtiz's address follows "Try it" ("Adding Builtiz another way? Here is Builtiz's address.") (Register 12 Dec, 7, after Fable's review of #138: the first thing a person copies there is what they run, and a second Copy of the same address crowded a phone); every other page with the steps you copy and see keeps the address under the lead. On every page Approvals sits beside the lead from 1024 px and under it on a phone, the words first for screen readers and the keyboard, so "Connect in {n} steps" and step 1 start in the first screen (Register 13 Dec, 2: every page opens as Codex's did; a chat picture beside Approvals had pushed Claude's steps to about 930 px and ChatGPT's to about 1340). Measured 13 Dec on a production build with the live address and the line before the steps, heading and step 1: at 1280×800 and at 1024×768 Claude 601 and 701 px, Claude Code 625 and 725, Codex 625 and 725, ChatGPT 601 and 701; on a 390 px phone 1206 to 1210 and 1302 to 1306 (about 250 px lower than before the line and the phone capture of Approvals, which is taller so that it can be read). The line takes 40 px; to keep step 1 in the first screen at 1024×768 (it fell to 765 px of 768), "Connect in {n} steps" sits 32 px under the header from 1024 px, not 48, and below 1280 px Approvals takes 45% of the row, not half, so Claude Code's command keeps to two lines (Approvals is then drawn at 65% of its size at 1024, was 72%). Below 1280 px the gap beside Approvals is 32 px, not 40, so "Builtiz in Claude Code" stays on one line at 1024 (on two, its step 1 fell below the first screen).
2. Connect in {n} steps: the assistant's own labels quoted exactly and its commands as its maker writes them, each with Copy; Builtiz's address filled in from `NEXT_PUBLIC_MCP_URL`, else `APP_URL` with `/mcp`, at build. Once an assistant is walked again in the form you copy and see (`connect` in `ASSISTANT_PAGES`; ChatGPT since 10 Dec, Claude Code, Codex and Claude since 12 Dec), each step is a short title, one line and one thing to look at or copy: `path` (where to start, said in words, then the places to open as white labels (15 px, the card's shadow, Register 13 Dec), then the fields to fill, Copy on the address, a download for a file the form takes (ChatGPT's icon, `public/brand/builtiz-icon.png`: without it, a chat shows a broken picture beside Builtiz), and "Leave the rest as it is"), `press` (a button quoted in its line: labels are drawn only for a path, so nothing on the page looks pressable but Copy), `allow` (Builtiz's own Allow screen, a real capture cropped below the choices, `allow-{id}`, so its Allow button is not shown), `command` (a command to run in a terminal, with Copy: Claude Code's two since 12 Dec, and Codex's one, which also signs in), drawn in `CopyText`'s dark box (`kind` `command`, Register 13 Dec, 1), where an address, a settings line and a message to send stay light (`address`, `lines`, `message`, the message in the page's font); any step may add `prints`, the line the terminal prints back, quoted under "You should see:"; a command inside a sentence (a step's line, a fix, a question, and Settings' step words) is written between backticks and drawn in the terminal's type (`wordsWithCode`), and `{address}` in a question's answer is filled too (`faqWith`), as in a question's settings lines, drawn under it with Copy (`lines`, Codex's two); then "Try it": what to send, with Copy, what the assistant shows first (ChatGPT's box has the title of Builtiz's screen, so the page says so and offers "Allow once" only), and Builtiz's answer to a new draft, word for word as the API sends it (`DRAFT_ANSWER`), with the assistant answering in its own words ("Approvals" links to the app's Approvals once Builtiz is open to new accounts, `approvalsHref`), then, where the walk took one, "You should see something like this:" and the real chat (Register 13 Dec, 2), and a link to what to do if it shows something else. Since Register 10 Dec, 10: Builtiz's address with Copy under the lead, for someone who has added an MCP server before (after "Try it" on a terminal assistant's page, 12 Dec, 7); after a step, "You should see:" and what shows next, as the walk saw it (`see`, left out where no walk saw it); after "Things to ask", "If something looks different" (Register 13 Dec, 4): what happens and what to do, side by side from 640 px (`fixes`), each fact there and not also in Questions. That row also lets an assistant page show the assistant's own screens, each a real capture from a walk, dated and retaken at each re-check (`AssistantScreen`, with an alt that says what it shows; taken by hand, not by the capture job). ChatGPT's page has two since 10 Dec, Claude Code's has its chat and Allow screen since 12 Dec (its terminal steps stay words), Codex's its Allow screen only (its walk took no picture of a chat), Claude's its chat and Allow screen since 12 Dec (no picture of its form: the click that turns on its sign-in setting was in a menu the walk did not see): a real chat in "Try it", after the message to send, still dated and at its own size, and on a phone the column's width (`connect.chat`, `chat-{id}`; Register 13 Dec, 2; until then it sat beside Approvals under the lead), and its form with the fields to fill marked in Builtiz's orange, under step 1's fields (a `path` step's `picture`, `form-{id}`). The setup video is deferred. Apart from these, no chat, terminal or screen of another company is drawn (`docs/design-system.md`, "Drawn stand-ins"); network pages keep Register 7 Dec 8. Settings keeps the tested sentences in `lib/site-assistants.ts`; a test holds the page's labels to them.
3. Things to ask (3 to 5, written for this assistant), right after the steps; then "If something looks different" (`fixes`, above), where a page has them (Register 13 Dec, 4).
4. What it can do (`ASSISTANT_CAN`, the same for every assistant): reads, drafts to Approvals, schedules or posts if allowed and only to allowed accounts, at most 10 assistant posts a day, Unschedule. Builtiz tells every assistant to wait for the person's yes in the chat but cannot see the chat, so no page promises that yes (as the terms say); a test bars "only after" in every assistant page and its search fields.
5. What it needs (plan, platform), as its maker states it, after Builtiz's own need, the same on every page (`accountLine`, Register 12 Dec, 7): "You need a Builtiz account."; once open, then "You can connect an AI assistant on every Builtiz plan, Free too." Before launch, "not open yet" is said once, above the steps (item 1), not again here. A fact said here is not said again in Questions (Register 13 Dec, 4): Claude's plans and its team setup, ChatGPT's plans and its phone apps moved here from Questions.
6. How to disconnect, in Builtiz and in the assistant.
7. Questions written for this assistant, at least 3 (4 until 13 Dec: taking out what "What it needs" says left Claude and ChatGPT 3 each, and Claude Code's "Can it schedule without me?" went, as "What it can do" answers it), none answering what "What it can do" or "Try it" says ("Will it post without asking me?", "Can it schedule without me?").
8. Later: networks it was tested with (links to the assistant x network pages).

Picture (8 Dec): Builtiz's own Approvals with a sample draft marked "From {assistant}", beside the header from 1024 px and under it on a phone, kept in `apps/web/site-pictures/assistants/`, outside `public/`, so no plain address serves it (the build still copies each one to `/_next/static/media/` under a hashed name that nothing links to while it is hidden); retaken by the capture job (`approvals-{id}` in `lib/site-captures.json`, `scripts/site-assistant-seed.sql`; the sample assistant is renamed for each picture). Register 7 Dec 8 keeps captures to Builtiz's own screens, so the 2 Dec capture of the assistant drafting is not made. Under 640 px a page with the steps you copy and see draws `approvals-{id}-phone` instead, the same screen taken at 390 px, never wider than its own size (the 13 Dec site audit measured the wide one at 53% of its size on a phone; the phone one draws at 98%), and under 448 px, where the step's column is narrower than they are, the Allow screen and the form leave the step's indent; no picture is drawn past its own size, at any width or browser font size (each cap is the smaller of a rem width and the picture's own: in rem alone, Approvals drew at 125% at a 20 px font, bundle B's review). The walk's own pictures cannot be retaken at a phone's width (Register 12 Dec, 6), so a tap on each opens its file to zoom in, and its caption ends "Open the chat picture to zoom in." (or "form").

**Data:** `lib/site-assistants.ts`: `ASSISTANTS`, one entry per assistant with `id`, `name`, `lastTested` (a date, or null: UNTESTED), `step` (the one Settings shows, with Copy, and a `download` link when it asks for a file: ChatGPT's icon, `/brand/builtiz-icon.png`, which answers on every host), `steps` and `source` (the maker's page and the day read). Showing one is one line: its `lastTested`. Settings > AI assistants asks "Which assistant do you use?" only once an assistant is shown, and offers that assistant's one step with Copy, the rest under "More steps" (`pickerChoices`; Register 7 Dec 6); until then it keeps the address to paste. Settings' server page reads the shown assistants for each visit, by the server's clock in UTC, and hands only those to the browser: the app's code never carries `ASSISTANTS` (`lib/assistant-step.ts` holds the step's shape). The rest of a page's words are in `lib/site-assistant-pages.ts` (`ASSISTANT_PAGES`), which Settings does not load. First six, decided 2 Dec: Claude (with Cowork), Claude Code, Codex, Grok Build, once Cursor (its site said "Cursor is now Grok Build" on 8 Dec; named Grok Build, at `/assistants/grok-build`), VS Code, Antigravity. Added 8 Dec: ChatGPT (a custom connector; its help page says full MCP needs Business, Enterprise or Edu, but the 9 Dec test drafted and scheduled on Plus, so its page names only Plus), Devin Desktop (Windsurf's new name), Gemini CLI (paid users only since 18 Jun 2026) and Zed. Later: OpenClaw, Hermes, Perplexity Computer, the Gemini app (US), and ChatGPT's directory listing. No page where it is not true today.

**Components:** `AssistantLogo` (`components/site/assistant-logo.tsx`), the Approvals capture (imported in `pictures.ts` beside the page), `CopyText` (`components/site/copy-text.tsx`), `SiteFooter`.

**Logos** (Register 10 Dec, 7, shown before asking Anthropic or OpenAI; they come out if either asks): each maker's logo unaltered, Anthropic's two in Claude's colour (simple-icons, CC0), OpenAI's blossom in black from its own file on openai.com/brand (simple-icons dropped OpenAI in 2025 for want of its permission). On builtiz.com only, the footer included, bare and 16 px beside each name as the networks' marks are there (Register 10 Dec, 8); Settings keeps `AssistantMark` (Register 9 Dec, 17). `assistant-logos.test.ts` asks every tested assistant for one.

**Search:** title "Builtiz in {assistant}: draft and schedule posts" (`assistantSeo`, set whole as it names Builtiz; a test holds it to 60); WebPage and BreadcrumbList (home, `/assistants`, then the page; `assistantPageStructuredData`); in the sitemap only while shown; links from `/assistants` and later the docs and its tested networks.

**Tests (`site-assistants.test.ts`):** the four tested on 9 Dec shown, the nine others hidden; what the 9 Dec tests showed (Codex 0.147 or later in the step Settings shows, ChatGPT's Plus plan, its "Continue to Builtiz" card and its own box); what ChatGPT's 10 Dec re-check showed (the name clash, the "expired" card, the "Suspicious Instruction" note, "Uninstall", no "Primary is now connected"); ChatGPT's steps in the form you copy and see (its kinds in order, the labels its tested sentences name, the Allow choice that schedules, Builtiz's draft answer read from the API's file, an `allow-{id}` capture outside `public/` for each page with them, ChatGPT, Claude, Claude Code and Codex so far); Claude Code's 12 Dec walk (its kinds and printed lines, Settings saying the same commands, every-project add, sign-in from the shell and no `/mcp` step, its fixes and Try it); Codex's 11 Dec walk (one command and its two printed lines, Settings saying the same command and the 0.147 note, its fixes and questions, the ChatGPT question claiming only what the test showed, no chat picture); Claude's 12 Dec walk (its kinds, the labels of its form and card in Settings' sentences, "…" in "Other options" then the "Sign in when needed" tick in step 1 (seen on 13 Dec), no form picture, its fixes out of Questions, the Ultra plan and the help page for the rest); commands inside sentences (backticks paired, never round a command to copy, a printed line or a message to send, and no bare `claude mcp …`, `codex mcp …` or `/mcp` left in a terminal assistant's sentences, and between backticks only a command, a file or a settings line; `code-parts.test.ts` for what stays whole); `{address}` written only where it is filled in; the 90 days by the calendar; an untested assistant's step never reaches Settings; every step from its maker's page with a date read; every assistant has its page written (limits, 3 to 5 prompts, 3 questions or more) before it can be shown, and is walked in the steps you copy and see before it is shown (so a command is never drawn light); no sentence of "What it needs" said again in Questions, and no question on posting or scheduling without asking; one step count for a page's heading and its rows on the home page and `/assistants` (`connectCount`); "Approvals" linked only once open (`approvalsHref`); "not open yet" above the steps only before launch and never with a date, and the need alone under "What it needs" then (`closedLine`, `accountLine`); a phone capture of Approvals for each page with the steps you copy and see (`approvals-{id}-phone`); no assistant page shares more than half its runs of 5 words with another assistant page or a network page. Also: no page says "Builtiz asks" or "as well as Builtiz" (Builtiz relies on the yes in the chat); every assistant picture is outside `public/` (hashed copies in `/_next/static/media/` remain); Settings' code imports no list of assistants. A lapsed test is hidden by the daily redrawing above, so no scheduled rebuild is needed.

### Assistant x network (`/assistants/{assistant}/{network}`)

**Purpose:** "post to Bluesky from Claude Code", for a pair Builtiz has tested end to end.

**Sections, in order:** `h1` naming both; the capture of that pair; the connect steps (a link to the assistant page, not a copy); what this network needs (its count and limits from the registry); prompts for this pair; questions for this pair; links to both parent pages.

**Data:** `ASSISTANTS[id].testedNetworks` and the registry. Starts with Bluesky, Mastodon and Threads (decided 2 Dec), each only once that network is `live`.

**Search:** title "Post to {network} from {assistant}, Builtiz"; BreadcrumbList; linked only from its two parent pages.

**Tests:** a pair is drawn only when the assistant is shown, the network is `live`, and the pair is in `testedNetworks`; the overlap check, which matters most here.

### Free tool (`/tools/{tool}`)

**Purpose:** do one small job for free, with no sign-up, better than the pages that rank for it today. Decided 2 Dec: two tools, "see one post on every network" (`/tools/post-preview`, the demo as its own page) and the Mastodon server character-limit lookup (`/tools/mastodon-character-limit`).

**Sections, in order:**
1. `h1` naming the job, one sentence, and the working tool in the first screen at 375 and 1280 px.
2. The result, shown at once on the page, with a worked example filled in before anyone types.
3. How it works and where its numbers come from (each network's own rules; for Mastodon, the server's own answer).
4. Questions (open, in the HTML).
5. One line on Builtiz, with links to the network pages it touches and to the launch form. The tool's own button is the page's main one; past it, the bar's button is (one orange button in view).

**Data:** the registry and `lib/site-demo.ts` for the preview; for the Mastodon lookup, the server's instance information read by the API at `POST /api/tools/mastodon-limit` (20 lookups a minute from one address, 10 servers read at once, a 10-minute memory, only `https` addresses on public hosts, 5 seconds a server in all, only answers shaped like Mastodon's; the same reader as the assistants' `find_mastodon_limit`). What a visitor types goes in the body and is never saved. That address goes into `siteApiPaths` (`lib/site-host.ts`) and `lib/proxy-rules.ts`, with tests, or the site host answers not-found. The list beside the lookup (8 servers, `LISTED_SERVERS` in `apps/api/src/mastodon-limits.ts`) is the table `mastodon_server_limits`: the page reads it from `GET /api/tools/mastodon-limits` when it is drawn (every 10 minutes), and that call starts a refresh at most once a minute, which reads each server about once a day. Only a copy with public pages (`SITE_HOST`) asks, so a self-hosted API never reads these servers. A tool is a `tools` line in `SITE_PAGES`, so the footer and the sitemap list it; its words and rules are in `lib/site-tools.ts`.

**Components:** `Demo`, `PreviewCard`, a field and result card from the shared pieces.

**Search:** title "{Job}, free, Builtiz" ("Mastodon character limit by server"); WebApplication; links from the home page and the matching network pages. The same tools also run as no-sign-in MCP tools on the assistant server (decided 2 Dec).

**Tests:** the tool's rules are plain code in `lib/` with tests; the page works with JavaScript off up to the tool itself; the lookup refuses private addresses (a test).

### Comparison (`/compare/{product}`)

**Purpose:** help a person who knows another scheduler decide honestly. Later, hand-written only, never generated (decided 2 Dec).

**Sections, in order:** `h1` "Builtiz and {product}"; a short summary in plain words; a table of facts that matter to a solo builder, each with the date checked and its source page; what {product} does well, and where it is the better choice; where Builtiz is; questions; the main button. A table where Builtiz wins every row is not honest; neither is ranking Builtiz first on a list.

**Data:** one file per comparison in `lib/site-compare/{product}.ts` (to build), with `checkedOn` dates. A fact older than 90 days is checked again or the page is hidden.

**Search:** title "Builtiz and {product} compared" (set whole); WebPage; linked from the footer only once there are 3 or more.

**Tests:** every fact has a source and a date within 90 days; the overlap check.

### Pricing (`/pricing`)

**Built 11 Dec 2026** (`app/(site)/site/pricing/page.tsx`), before plans can be paid for: `FEATURES.plansShown` is true and `FEATURES.billing` false, so the page shows the plans and says nothing is charged yet. **Purpose:** the plans, their prices in US dollars, what each number counts, and what happens at a limit. A price in the person's own money comes with checkout, from Paddle's price preview on the server.

**Sections, in order:** `h1`; one sentence on what every plan has and where plans differ; the notice (`pricingNotice`: while sign-ups are closed, "Plans start when Builtiz opens." with a link to the email form; once they are open, "Plans cannot be paid for yet."); Monthly or Yearly (`ChoiceOfTwo`); one table of the three plans (`PlanTable`, the free plan first), each cell saying what its number counts; why X has its own limit; the price promise with its condition and the refund; questions (`Questions`, two columns); the email form while the list is open. No button to buy until checkout exists.

**Monthly or Yearly works without JavaScript:** two native radios, and every word that depends on the choice is drawn twice and shown by CSS, so the server's HTML holds both prices and nothing moves when the choice changes.

**Data:** `PLANS` and `PLAN_PRICES_USD` in `packages/contracts`, re-exported by `lib/site-prices.ts`; every sentence and cell comes from `lib/site-pricing.ts`, so the page, the home page's answer, the terms and the API's limits say the same numbers.

**Search:** title "Builtiz pricing: Free, Builder and Pro plans" (set whole; the plans' names from their list, never a price: 13 Dec audit); WebPage and BreadcrumbList (`pricingStructuredData`), with no offers until `FEATURES.billing`, since a price in structured data says it can be bought; linked from the bar, the footer, the home page's last question and the app's sign-in page.

**Tests (`site-pricing.test.ts`):** the page's numbers equal the limits the API enforces; yearly savings are worked out from the prices; the notice for each phase; every sentence 20 words or fewer; an even number of questions; the founding-member line only while `FEATURES.foundingOpen`.

**With three places the row under the bar fits at 320 px** (checked 11 Dec); the fourth place rechecks it.

### Docs (`/docs`, `/docs/{page}`)

**Purpose:** how to do a thing, step by step: connect an assistant, use the command-line tool, self-host.

**Sections, in order:** a contents list at the left from 1024 px; the page's `h1`; steps with the exact labels and commands, each command with a Copy button; what to do when a step fails; "Last checked {date}".

**Data:** one file per page (to build, Markdown or MDX, decided in the docs pull request).

**Search:** title "{Task}, Builtiz" (the same template); TechArticle and BreadcrumbList; linked from the assistant pages and the footer.

**Tests:** every command in a page runs in CI where it can; links checked (lychee).

### Changelog (`/changelog`)

**Purpose:** what changed for a person, newest first, with an RSS feed.

**Sections:** `h1`; entries by date, each with a heading, 1 to 3 sentences in "What a person can do now" words (`docs/PROGRESS.md`'s Done table is the source), and a capture when it shows; no promised cadence.

**Search:** title "Changelog, Builtiz"; each entry has its own anchor; RSS at `/changelog/rss.xml`.

**Tests:** every entry has a date and is a shipped change.

### Legal (`/privacy`, `/data-deletion`, `/terms`, `/refunds`)

Built (`LegalPage`, `docs/design-system.md`). A new network, assistant or data use changes the privacy policy and the deletion page in the same pull request (`legal-networks.test.ts` guards networks). Title "{Page}, Builtiz", or the page's own words whole when they name Builtiz ("Delete your Builtiz data"); no structured data beyond WebPage; linked from the footer.

## The page overlap check

`scripts/check-pages.mjs` (to build, `pnpm check:pages`, run in CI): takes the text a reader sees in each page's `main` (fixed sentences every page of a kind carries included), splits it into runs of 5 words, and fails when more than half of one page's runs also appear in any other page, of any kind, so a pair page cannot copy its assistant page. Only the bar, the footer and the legal pages are left out. It reads the pages from the production build's HTML (`next build` with `SITE_HOST` set, as the budgets above need), or, until that runs in CI, from the same data and fixed sentences the pages draw. The fix is to write the page for its own reader, never to pad it.

## Previews before code

For any public page (decided 2 Dec):

1. **A new kind of page starts with wireframes:** structure only, with real headings and section order, desktop and phone, two or three options, on a Design canvas in a private Artifact that the founder opens on his phone. Options are labelled (Home A, B, C) so he answers in one line.
2. **He picks one.** Then the page is built on a branch with real components, fonts, the demo and sample content.
3. **He sees it before the merge:** full-page screenshots at 375 and 1280 px in a private Artifact, and the preview link. The pull request carries them too: a `## Preview` section with the preview link or the screenshots uploaded to GitHub, and an `## Audits` section with the `site-auditor` agent's UX, design and accessibility counts. CI's `PR description` check fails without them (decided 10 Dec).

A change to an existing page skips the wireframe and keeps step 3.

**A full audit of the site** (all pages, asked for by the founder) is not the `site-auditor`'s job: an agent cannot start agents. The session runs eight `audit-suite` lenses (design, UX, frontend, structural, repo maintainer, production readiness, performance, accessibility), each as its own Fable agent from one shared scope note, and judges their criticals in one master file, as on 13 Dec. On 13 Dec the backend and DX lenses were skipped: the pages are static, production readiness and frontend covered the email form, and nothing in the pages faces developers.

## What else must change

A new thing on the site touches more than one file. Check each line in the same pull request.

**A new network** (or one going live):
- `packages/connectors/src/rules.ts` (the registry), then `HOSTED_NETWORKS` (the build fails without it) and `SITE_NETWORK_ORDER`.
- `NETWORK_LINES` when it stops being `hidden` (a test checks).
- **In review** (`'review'`, YouTube since 14 Dec, Register 14 Dec, YouTube 1A): a network whose platform must see its pages before it approves. Its network page, the legal pages and `/networks` ("In review." before its counts) show it; its page says who reviews it and that only Builtiz's test accounts can connect it (`reviewLine`, `REVIEWED_BY`), and its first question asks whether it can be connected now. The home page, the demo and the footer leave it out, so nobody is told it is open. Going live is the state set to `'live'`.
- `BUILT_NOT_OPEN` in `lib/site-demo.ts` while built and not open.
- The privacy policy and the deletion page (`legal-networks.test.ts`).
- Its network page in `NETWORK_PAGES` once `live` or `review` (the test fails without it), the footer and the sitemap (from data).
- The assistant x network pages tested for it.
- `docs/ui-copy.md` (the "Public pages" table), `README.md`'s status line, `apps/web/PRODUCT.md`, `docs/connectors.md`.

**A new AI assistant:** its entry in `ASSISTANTS` with `lastTested`, a capture and the steps; its tested pairs; the docs page for connecting it; the privacy policy if it brings new data; the footer and the sitemap (from data).

**A new feature:** its `FEATURES` flag set true in the pull request that makes it true; any line in `PRODUCT_LINES`; the home page section or question that names it; `apps/web/PRODUCT.md`, `README.md`; a changelog entry; `docs/ui-copy.md`.

**A new price or limit:** `PLANS` and `PLAN_PRICES_USD` in `packages/contracts` (`lib/site-prices.ts` re-exports them), which the page, the app and the API read; the pricing questions; the terms and refund policy; the structured data's offers; `apps/web/PRODUCT.md`.

**A new page:** a line in `SITE_PAGES` (a list page or one per item goes in `siteMap()`, `lib/site-map.ts`); its title and description in `lib/site-seo.ts`; the bar, the sitemap and the footer follow from the one list; its tests; a row in this guide's map.
