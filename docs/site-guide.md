# Site guide: the public pages, page by page

As of 7 Dec 2026. Read this before you build or change a page on builtiz.com. `CLAUDE.md` points here.

This guide says which pages the site has, what each kind of page holds and in what order, where its words come from, and what tests guard it. How a page looks is in `docs/design-system.md` ("Public pages" and "What Builtiz never looks like") and `apps/web/DESIGN.md`. Its words follow `docs/ui-copy.md` ("Public pages"). What the product is and promises is in `apps/web/PRODUCT.md`. Those files win where they say more; this one does not repeat their tables.

Decided 2 Dec 2026 (the growth research, approved as recommended): search basics and real pages now; search and AI-answer views read-only after launch; ads never. A page exists because a person looks for it and Builtiz can answer truthfully, never to fill a sitemap.

## The rules every page keeps

1. **True today.** Every claim comes from `apps/web/lib/site-claims.ts` (networks, features, phase) or a list in code named below. A page, a section or a link whose claim is not true is not drawn. Never "coming soon" or a date; the one exception is the demo's "Soon in Builtiz" (`docs/ui-copy.md`).
2. **Decided is not built.** A decision on record (a price, the assistant connection, a new promise) reaches a page only in the pull request that makes it true on the hosted copy.
3. **Hand-written, never stamped.** No pages by the hundred from one template, no generated comparisons, no "best X" lists, no mascots made from other companies' logos. Pages that share a design differ in their facts: limits, steps, captures, questions. A check fails a page that shares more than half its words with another page (below).
4. **One product, one look.** Built only from the shared components and tokens. Nothing from "What Builtiz never looks like".
5. **Previews before code** for a new kind of page (below).

## Friction rules

- **Try before any sign-up.** The demo and every free tool work with no account, no email and no card, and show their result at once, on the page.
- **No pop-ups, no email walls, no countdowns, no sale banners, no chat widgets.** Nothing covers the page or moves under the reader.
- **No cookie banner.** The site sets no cookies and keeps no person profiles. Page views are counted without cookies with PostHog (in the stack since 18 Nov; decided 2 Dec, the measurement slice): its browser code in cookieless mode with memory-only persistence and person profiles off, autocapture off, no session replay on the site, and an allowlist of the events and fields sent (`lib/site-analytics.ts`; the privacy page names each). It is off until `NEXT_PUBLIC_POSTHOG_KEY` is set at build. Its calls go straight to PostHog's EU host; if they ever go through builtiz.com, their exact address goes into `siteApiPaths` and `lib/proxy-rules.ts`, with tests. A new site event is added to that allowlist and to the privacy page in one pull request. A change that needs a banner is a change to this rule, asked of Chintan first.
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
- **Pictures of the app** are listed in `apps/web/lib/site-captures.json` with the files that draw each screen, and retaken on sample data with `pnpm --filter @builtiz/e2e captures` (`apps/e2e/tests/captures.capture.ts`). A hash of those files is kept in a `.json` beside each picture; `pnpm check:captures` (in CI) fails when they changed and the picture was not retaken.
- **WCAG 2.1 AA:** axe with Playwright finds no serious or critical issue; one `h1`; headings in order; every control 44 px tall on touch; the 2 px focus ring; nothing carried by colour alone; reduced motion stops all movement.

## The map

Built today: the home page and the four legal pages. Everything else below is decided (2 Dec) and built one pull request at a time.

| Page | Address | State |
| --- | --- | --- |
| Home | `/` | Built; changes below |
| Network | `/networks/{network}` (`/networks/bluesky`) | To build, one per live network |
| AI assistant | `/assistants/{assistant}` (`/assistants/claude-code`) | To build with the assistant connection slice |
| Assistant x network | `/assistants/{assistant}/{network}` | To build, tested pairs only |
| Free tool | `/tools/{tool}`: `/tools/post-preview`, `/tools/mastodon-character-limit` | To build |
| Comparison | `/compare/{product}` (`/compare/typefully`) | Later, hand-written |
| Pricing | `/pricing` | With billing |
| Docs | `/docs`, `/docs/{page}` | With the assistant connection and the self-host guide |
| Changelog | `/changelog` | Later |
| Legal | `/privacy`, `/data-deletion`, `/terms`, `/refunds` | Built |

Addresses are lowercase, words joined by hyphens, with the registry's id for a network (`packages/connectors/src/rules.ts`) and the assistant list's id for an assistant. An address never changes once live; if it must, the old one redirects with a 308.

### Navigation

- **Today** (`SiteBar`, `docs/design-system.md`): the mark, "How it works", the pages that exist, a quiet "Sign in", and "Email me at launch". No menu at any width.
- **With the new pages,** the bar and the footer change shape. The options are wireframed (Menu and footer A, B, C) and Chintan picks one before any code. Until then the bar stays as it is, and each new page is reached from the footer and the home page.
- **The footer lists every page that exists,** from data, never typed by hand: Builtiz (How it works, Pricing, Changelog, Docs, Sign in), Networks (each live network's page), AI assistants (each shown assistant page), Free tools, Legal, Contact. A group with no page is not drawn. `SITE_PAGES` (`lib/site-pages.ts`) keeps its two groups and imports nothing; `SiteFooter` adds the Networks, AI assistants and Free tools groups from `NETWORK_PAGES`, `ASSISTANTS` and `SITE_TOOLS` (`lib/site-tools.ts`, to build).
- **Order of networks on the site:** Bluesky, Mastodon, LinkedIn, Threads, then X (decided 2 Dec: X now markets its own "post once, everywhere"). The registry's order (`NETWORKS`: bluesky, linkedin, x, mastodon, threads) is for code. The site reads `SITE_NETWORK_ORDER` in `lib/site-claims.ts` (to build), typed over every network, filtered by `HOSTED_NETWORKS`; Threads shows only once it is `live`. `liveNetworks()`, `liveNetworkNames()` and the demo's cards (`demoNetworks` in `lib/site-demo.ts`) all switch to it in the same pull request, so the headline, the demo and the cards agree; the test in `site-claims.test.ts` that pins the registry's order changes with them.

## Search fields, the same for every page

Each template below fills these. `lib/site-seo.ts` holds the title and description of every page, so a test reads them all; a page reads its metadata from `pageMetadata`.

- **Title:** the page's own words first, then ", Builtiz" (the template in `app/layout.tsx`, `'%s, Builtiz'`); about 60 characters at most, where Google's results usually cut a title. The home page's title is set whole and says "scheduler" ("Builtiz: the post scheduler for solo builders").
- **Description:** one or two sentences, about 155 characters at most (where results usually cut it), true today, from the same claims as the page.
- **Link card:** Open Graph and X card tags; the image is 1200 x 630 with the words in its centre, which crops well on X, LinkedIn, Bluesky and Mastodon (the brand kit's template, `scripts/brand/link-preview.html`). One image for every public page (`public/brand/link-preview.png`, set in `lib/site-seo.ts` `LINK_PREVIEW`); the X card is the large `summary_large_image` kind. A page that needs its own card adds its own image file beside its page.
- **Structured data:** JSON-LD in the first HTML, only for what the page shows.
- **Sitemap and robots:** route handlers inside the site's folder, `app/(site)/site/sitemap.xml/route.ts` and `app/(site)/site/robots.txt/route.ts`, from `lib/site-crawl.ts`, since the site host rewrites every address under `/site` (`lib/site-host.ts`) and a file at the app's root would answer on app.builtiz.com instead. `hostPlan` tests cover `/sitemap.xml` and `/robots.txt` on both hosts; the app's host keeps `noindex`. The sitemap lists every page in `SITE_PAGES` and the lists below, and nothing else; a page that is not drawn is not listed. robots.txt allows search and AI bots, training bots too (decided 2 Dec), and names the sitemap. The same goes for `/changelog/rss.xml` and any generated link-card image.
- **Internal links:** named per template; every page is reached from at least one other page and the footer, and links only to pages that exist.
- **One canonical address** per page, on builtiz.com.

## Page templates

Each template lists its purpose, its sections in order, its data, its components, its search fields and its tests. "Exists" names a real file; "to build" is the name the building session uses. Section headings follow `docs/ui-copy.md`: at most 6 words, plain, no banned words.

**Words a page may need that the copy check refuses in the app:** server, Claude, MCP, API and the like. The check gives every site file the key `web` today (`scripts/check-copy.mjs`; only the legal pages have their own, `site.legal.page`). The first pull request that needs one adds keys the way the legal pages have theirs, by folder: `site.tools.page`, `site.assistants.page`, `site.docs.page`, and names each allowed word with its key in the banned block of `docs/ui-copy.md`. A word is allowed only on the pages that need it.

### Home (`/`)

**Purpose:** say what Builtiz does and let a person see it work in the first screen.

**Sections, in order** (today's, with the 2 Dec changes marked "new"; the wireframes Home A, B, C settle the final order):
1. Headline, subline, and the live networks named under it, "for Bluesky, Mastodon, LinkedIn and X" (new; from `SITE_NETWORK_ORDER`, never typed). A line on the result for the person (new).
2. The demo, with moment chips that fill it with a sample: a release, a fix, launch day, a milestone (new, to build). A chip fills the box only when pressed, and "Put my words back" (exists) undoes it; it never overwrites while code loads, so keys typed early stay. The `Demo` row in `docs/design-system.md` changes in that pull request (today `Demo` takes only `intro`).
3. How it works.
4. Where Builtiz posts (new): a card per live network with its line (`NETWORK_LINES`, exists) and a link to its network page.
5. See your whole week (the Calendar capture).
6. It posts once, with the load-test numbers (new; from `docs/load-test.md`, the measured numbers only).
7. The promises.
8. Questions, with "Who is Builtiz not for?" (new).
9. Email me at launch (before launch) or Start free (at launch).

**Data:** `liveNetworks()`, `NETWORK_LINES`, `PRODUCT_LINES`, `FEATURES`, `networksAnswer`, `soonAnswer` (`lib/site-claims.ts`); the demo's rules (`lib/site-demo.ts`); the load-test numbers as a constant beside `PRODUCT_LINES`, with the date measured.

**Components:** `SiteBar`, `Demo`, `PreviewCard`, `EarlyAccessForm`, `LaunchButton`, `SiteFooter`; a `NetworkCard` (to build, added to `docs/design-system.md`). It is not a row of identical icon cards ("What Builtiz never looks like"): no icon, each holds a different checkable fact and a link to a page; if a wireframe without cards is picked, the same data is drawn as rows.

**Search:** title set whole, with "scheduler" in it ("Builtiz: the post scheduler for solo builders"); Organization and SoftwareApplication (exists, `lib/site-structured-data.ts`); links to every network page, the two free tools and, once shown, the assistant pages.

**Tests:** exists: `site-claims.test.ts` (no claim without its line, only live networks), `site-demo.test.ts`. To build: the names under the headline equal the live networks in site order.

### Network (`/networks/{network}`)

**Purpose:** answer "can Builtiz post to Bluesky, and how well" for someone who already uses that network. Every scheduler studied has one page per network it supports, and none for a network it does not (14 of 14).

**Sections, in order:**
1. `h1` with the network's name and the job ("Schedule Bluesky posts"), one sentence on what Builtiz does there, the main button (at launch, "Start free" opens sign-up with this network chosen), and "Last checked {date}".
2. The demo set to that network: type a post, see that network's card and count.
3. What Builtiz knows about this network: its own count and limits in plain sentences, what happens over a limit, what a link does, where a long post folds. Numbers come from the registry's rules, never retyped (Mastodon's limit is each server's own, so its page says how Builtiz reads it and links to the lookup tool).
4. How to connect: the steps a person takes, with the network's own labels quoted exactly (Bluesky's "App passwords"), and what access Builtiz asks for.
5. What Builtiz does not do on this network (from the connector's known limits: no threads, no images yet).
6. How to disconnect, from Builtiz and from the network's own settings.
7. Questions written for this network (at least 4, each true and different).
8. Other networks (links) and the closing button.

**Data:** the registry's rules (`packages/connectors/src/rules.ts`, exists: the count and the limits); `HOSTED_NETWORKS` and `NETWORK_LINES` (exists); everything else hand-written per network in `lib/site-networks.ts` (to build: `NETWORK_PAGES`, typed over every network, `null` for one with no page yet; fields `title`, `steps`, `access`, `notDone`, `disconnect`, `faq`, `checkedOn`). The registry has no fields for access, steps or what Builtiz does not do, so those are written here, per network.

**Components:** `Demo` or `PreviewCard` for one network, `Prose` for the steps, `SiteFooter`.

**Search:** title "{Network} scheduler for builders, Builtiz"; WebPage and BreadcrumbList; links from the home page's cards and the footer, and to the assistant x network pages for that network.

**Tests (to build, `site-networks.test.ts`):** every network that is `live` has a page, and the test fails when one is missing (decided 2 Dec); no page for a network that is not `live`; the page's limits come from the registry.

### AI assistant (`/assistants/{assistant}`)

**Purpose:** show a person how to connect Builtiz to the assistant they already use, what it can do there and what it cannot.

**Sections, in order:**
1. `h1` ("Builtiz in Claude Code"), one sentence on what the person can ask for, the main button.
2. A real capture of the assistant drafting a post with Builtiz (from a demo account: scripted for coding tools, a Claude.ai prompt for chat apps), with a caption naming it as a sample.
3. Connect in {n} steps: the address to copy, the assistant's own labels quoted exactly.
4. What it can do and what it cannot: drafts, schedules only after the person's yes in the chat, posts only to the accounts allowed for that assistant, at most 10 assistant posts a day (decided 2 Dec; drawn only once the connection is live).
5. Prompts to try (3 to 5, written for this assistant).
6. Limits of this assistant (plan needed, platform, what its host does not support).
7. How to disconnect.
8. Questions written for this assistant, "Will it post without asking me?" first, with "Last tested {date}".
9. Networks it was tested with (links to the assistant x network pages).

**Data:** `lib/site-assistants.ts` (to build): `ASSISTANTS`, one entry per assistant with `id`, `name`, `state` (`shown`, `hidden`), `lastTested` (a date), `steps`, `limits`, `prompts`, `faq`, `capture`, `testedNetworks`. First six, decided 2 Dec: Claude (with Cowork), Claude Code, Codex, Cursor (its own site now names it differently; confirm the name on the day), VS Code, Antigravity. Next six: OpenClaw, Hermes, Perplexity Computer, the Gemini app (US), Devin Desktop, ChatGPT (after its directory approves). No page where it is not true today.

**Components:** `PreviewCard`-sized capture, `Prose`, a copy-address piece (to build), `SiteFooter`.

**Search:** title "Builtiz in {assistant}: draft and schedule posts, Builtiz" (shortened to fit 60); WebPage, BreadcrumbList and HowTo-shaped steps in the HTML; links from the footer, the docs and its tested networks.

**Tests (to build, `site-assistants.test.ts`):** a page is drawn only while `lastTested` is within 90 days (decided 2 Dec). The site is static, so the check runs at build: a scheduled rebuild once a day (a GitHub Actions schedule calling a Vercel deploy hook; a connected piece, approved with that pull request) hides a page whose test has lapsed. A hidden page's address answers the site's not-found (404), not a redirect, since it comes back once tested again; every shown assistant has steps, a capture, at least 3 prompts and 4 questions; the page overlap check below.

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
5. One line on Builtiz, with the main button, and links to the network pages it touches.

**Data:** the registry and `lib/site-demo.ts` for the preview; for the Mastodon lookup, the server's instance information read by the API at `/api/tools/mastodon-limit` (rate-limited, only `https` addresses on public hosts, a timeout; the same address rules as connecting a Mastodon account). That address goes into `siteApiPaths` (`lib/site-host.ts`) and `lib/proxy-rules.ts`, with tests, or the site host answers not-found. `SITE_TOOLS` (`lib/site-tools.ts`, to build) lists the tools for the footer and the sitemap.

**Components:** `Demo`, `PreviewCard`, a field and result card from the shared pieces.

**Search:** title "{Job}, free, Builtiz" ("Mastodon character limit by server"); WebApplication; links from the home page and the matching network pages. The same tools also run as no-sign-in MCP tools on the assistant server (decided 2 Dec).

**Tests:** the tool's rules are plain code in `lib/` with tests; the page works with JavaScript off up to the tool itself; the lookup refuses private addresses (a test).

### Comparison (`/compare/{product}`)

**Purpose:** help a person who knows another scheduler decide honestly. Later, hand-written only, never generated (decided 2 Dec).

**Sections, in order:** `h1` "Builtiz and {product}"; a short summary in plain words; a table of facts that matter to a solo builder, each with the date checked and its source page; what {product} does well, and where it is the better choice; where Builtiz is; questions; the main button. A table where Builtiz wins every row is not honest; neither is ranking Builtiz first on a list.

**Data:** one file per comparison in `lib/site-compare/{product}.ts` (to build), with `checkedOn` dates. A fact older than 90 days is checked again or the page is hidden.

**Search:** title "Builtiz and {product} compared, Builtiz"; WebPage; linked from the footer only once there are 3 or more.

**Tests:** every fact has a source and a date within 90 days; the overlap check.

### Pricing (`/pricing`)

**Purpose:** the plans, the price in the person's money, and what happens at a limit. Built with billing, from Paddle's price preview on the server.

**Sections, in order:** `h1`; Monthly or yearly (`ChoiceOfTwo`); the plan cards (`PlanCard`), the free plan first; what each plan's X limits mean in plain words; the price promise; questions (`Questions`); the main button.

**Data:** `lib/site-prices.ts` (to build) with the plan limits, read by the page, the app's limits and the questions, so the numbers are the same everywhere; `FEATURES.billing` true.

**Search:** title "Pricing, Builtiz"; SoftwareApplication with offers; linked from the bar and the footer.

**Tests:** the page's numbers equal the limits the API enforces; no price drawn while `FEATURES.billing` is false; the founding-member line only while `FEATURES.foundingOpen`.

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

Built (`LegalPage`, `docs/design-system.md`). A new network, assistant or data use changes the privacy policy and the deletion page in the same pull request (`legal-networks.test.ts` guards networks). Title "{Page}, Builtiz"; no structured data beyond WebPage; linked from the footer.

## The page overlap check

`scripts/check-pages.mjs` (to build, `pnpm check:pages`, run in CI): takes the text a reader sees in each page's `main` (fixed sentences every page of a kind carries included), splits it into runs of 5 words, and fails when more than half of one page's runs also appear in any other page, of any kind, so a pair page cannot copy its assistant page. Only the bar, the footer and the legal pages are left out. It reads the pages from the production build's HTML (`next build` with `SITE_HOST` set, as the budgets above need), or, until that runs in CI, from the same data and fixed sentences the pages draw. The fix is to write the page for its own reader, never to pad it.

## Previews before code

For any public page (decided 2 Dec):

1. **A new kind of page starts with wireframes:** structure only, with real headings and section order, desktop and phone, two or three options, on a Design canvas in a private Artifact that Chintan opens on his phone. Options are labelled (Home A, B, C) so he answers in one line.
2. **He picks one.** Then the page is built on a branch with real components, fonts, the demo and sample content.
3. **He sees it before the merge:** full-page screenshots at 375 and 1280 px in a private Artifact, and the preview link.

A change to an existing page skips the wireframe and keeps step 3.

## What else must change

A new thing on the site touches more than one file. Check each line in the same pull request.

**A new network** (or one going live):
- `packages/connectors/src/rules.ts` (the registry), then `HOSTED_NETWORKS` (the build fails without it) and `SITE_NETWORK_ORDER`.
- `NETWORK_LINES` when it stops being `hidden` (a test checks).
- `BUILT_NOT_OPEN` in `lib/site-demo.ts` while built and not open.
- The privacy policy and the deletion page (`legal-networks.test.ts`).
- Its network page in `NETWORK_PAGES` once `live` (the test fails without it), the footer and the sitemap (from data).
- The assistant x network pages tested for it.
- `docs/ui-copy.md` (the "Public pages" table), `README.md`'s status line, `apps/web/PRODUCT.md`, `docs/connectors.md`.

**A new AI assistant:** its entry in `ASSISTANTS` with `lastTested`, a capture and the steps; its tested pairs; the docs page for connecting it; the privacy policy if it brings new data; the footer and the sitemap (from data).

**A new feature:** its `FEATURES` flag set true in the pull request that makes it true; any line in `PRODUCT_LINES`; the home page section or question that names it; `apps/web/PRODUCT.md`, `README.md`; a changelog entry; `docs/ui-copy.md`.

**A new price or limit:** `lib/site-prices.ts`, which the page, the app and the API read; the pricing questions; the terms and refund policy; the structured data's offers; `apps/web/PRODUCT.md`.

**A new page:** a line in `SITE_PAGES`; its title and description in `lib/site-seo.ts`; the sitemap and the footer (from data); its tests; a row in this guide's map.
