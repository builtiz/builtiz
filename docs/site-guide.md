# Site guide: the public pages, page by page

In the local preview, finish the practice delivery and choose Copy all versions. Follow the link into Write, paste the text and confirm the draft. A manual copy option covers blocked clipboard access. Sample accounts, delivery results and times stay in the demo. The privacy page describes saved setups and weekly posting times.

As of 31 Dec 2026 (the docs, the self-host page and the changelog, hidden until the first release; local assistant setup preview; the launch post skill’s page, readable pictures and three responsive Calendar views, manual preview and plan estimates, Sign in at every width, the assistant x network pages replaced by answers on the pages that exist, 10 Dec, 17; YouTube's network page in review on 14 Dec; the three assistants added hidden on 14 Dec; one list of pages, the not-open line and the email field's cursor, from the 13 Dec audit's bundle B; the network pages, the four AI assistants tested on 9 Dec with ChatGPT re-checked on 10 Dec, Codex on 11 Dec and Claude Code and Claude on 12 Dec, their pages in one look and the home page's assistants on 13 Dec, the Mastodon limit tool, the pricing page, and how a full audit of the site runs). Read this before you build or change a page on builtiz.com. `CLAUDE.md` points here.

This guide says which pages the site has, what each kind of page holds and in what order, where its words come from, and what tests guard it. How a page looks is in `docs/design-system.md` ("Public pages" and "What Builtiz never looks like") and `apps/web/DESIGN.md`. Its words follow `docs/ui-copy.md` ("Public pages"). What the product is and promises is in `apps/web/PRODUCT.md`. Those files win where they say more; this one does not repeat their tables.

Decided 2 Dec 2026 (the growth research, approved as recommended): search basics and real pages now; search and AI-answer views read-only after launch; ads never. A page exists because a person looks for it and Builtiz can answer truthfully, never to fill a sitemap.

**Copying a request.** The prompt library starts with a Mastodon and X length check that stays in chat. The two save examples each ask for a single unscheduled draft, separate versions and an Approvals link. A request including X needs confirmation of every destination in Builtiz. If clipboard access fails, the page selects the requested text without the surrounding instructions. Keep the text readable and selectable without scripts.

**Assistant requests.** Show how to use a writing sample and turn a delivered post into a follow-up in each assistant guide. Both examples stay in chat. A sample can be included directly without giving the assistant access to the template library. Use the exact saved post when comparing two deliveries. Keep a chat rewrite separate from creating a follow-up draft.

**Sample drafts, 31 Dec 2026 (local preview).** The homepage, directories and eligible guides use the same examples. On assistant examples, copying the default prompt keeps the result in chat. The save option changes only the prompt and asks for a draft without selected accounts. Sending the request is a separate step in the assistant. On an assistant guide the assistant stays fixed. On a network guide the example starts with that destination. Only eligible IDs travel between pages in `?network=` and `?assistant=`. A `#draft-` link opens the matching detailed example. Unknown choices fall back to the available list. Keep paid access visible for X and leave test-only destinations out of this picker. Respect reduced motion and retain the static example and guide links without scripts.

**Recent assistants.** Show “New” for 14 UTC days from an assistant’s first public release. Record the date in `apps/web/lib/assistant-releases.ts` only when the verified guide launches. Retesting a guide leaves its release date alone. The directory, homepage, menus and Settings use the same dates.

**Assistant artwork (local preview).** On the homepage and assistant directory the puffin links to up to four guides with current verification. Keep the names and links outside the image. Leave all other eligible assistants in the directory and link to them below the homepage artwork. If every check expires, keep general setup available and omit the artwork. The directory example lets visitors change the assistant and network together.

**Assistant setup.** Use the same provider choices, shortcuts and fallbacks in each guide and in Settings. Claude opens a prefilled form for the hosted service. ChatGPT opens its plugin page and lets the user paste the copied address. Claude Code can reuse an available connector on the same account. Codex provides a terminal command. Keep the [verification and expiry rules](assistant-recipe.md) in force for every named option. The general guide supports the remote address and six optional JSON formats behind one disclosure. The picker shows one example at a time. Without scripts, the examples remain available as expandable text.

**Public walkthrough, 30 Dec 2026 (local preview).** The home page shows a comparison and an editable demo. Network guides start with a concrete result. Assistant guides start with a sample draft and a direct link to setup. The connection check leads to a second example for two audiences. Keep the directory and individual guide links in the sticky header. Keep the technical load test separate from examples of what happened to a post.

**Public preview journey.** Lead with “One draft. Many networks.” The number of examples is not a product limit. Show network links ahead of optional AI setup. Show two finished posts before asking for input. Keep the public and crew instructions separate. “Preview schedule” opens the selected example. “Write your own” opens the editor. Group supported network and assistant logos by task, label X as paid and link each logo to the relevant guide. Show sample facts beside the editor and mark prewritten examples. The checker and the home page share an explicit same-tab transfer, with separate copy actions. In the schedule preview, review any customized version after the main post changes. Sample results use the chosen networks and a simulated account check. Pricing can open with that pair. Its estimate and billing selection survive reading the refund policy and returning.

**Workspace tour and comparisons.** Link to `/tour` for an eight-step walkthrough of first sign-in, the empty dashboard, connecting accounts, writing, approval, calendar, delivery and the active dashboard. Label simulated delivery. The comparison index at `/compare` links to `/compare/postiz` and `/compare/buffer`. Keep comparison dates, caveats and primary sources together. Check the source before changing a claim.

**Assistant setup (local preview).** An assistant icon opens the matching verified guide. Always offer the general remote HTTP MCP connection path from the directory. Show the common connection address or a copyable client command, the official help link where applicable, then access choices, the read-only connection check and a first-draft request. Keep sign-in and permission approval with the person. Write Builtiz in prose and accessible labels. Preserve the lowercase wordmark and exact tool names, addresses and commands.

## The rules every page keeps

1. **True today.** Every claim comes from `apps/web/lib/site-claims.ts` (networks, features, phase) or a list in code named below. A page, a section or a link whose claim is not true is not drawn. Mark unavailable networks in the demo "Preview only" without promising an opening date.
2. **Decided is not built.** A decision on record (a price, the assistant connection, a new promise) reaches a page only in the pull request that makes it true on the hosted copy.
3. **Hand-written, never stamped.** No pages by the hundred from one template, no generated comparisons, no "best X" lists, no mascots made from other companies' logos. Pages that share a design differ in their facts: limits, steps, captures, questions. A check fails a page that shares more than half its words with another page (below).
4. **One product, one look.** Built only from the shared components and tokens. Nothing from "What Builtiz never looks like".
5. **Previews before code** for a new kind of page (below).

## Friction rules

- **Try before any sign-up.** The demo and every free tool work with no account, no email and no card, and show their result at once, on the page.
- **No pop-ups, no email walls, no countdowns, no sale banners, no chat widgets.** Nothing covers the page or moves under the reader.
- **No cookie banner.** The site sets no cookies and keeps no person profiles. Page views are counted without cookies with PostHog (in the stack since 18 Nov; decided 2 Dec, the measurement slice): its browser code in cookieless mode with memory-only persistence and person profiles off, autocapture off, no session replay on the site, and an allowlist of the events and fields sent (`lib/site-analytics.ts`; the privacy page names each). It is off until `NEXT_PUBLIC_POSTHOG_KEY` is set at build. Its calls go straight to PostHog's EU host; if they ever go through builtiz.com, their exact address goes into `siteApiPaths` and `lib/proxy-rules.ts`, with tests. A new site event is added to that allowlist and to the privacy page in one pull request. A change that needs a banner is a change to this rule, asked of the founder first.
- **One orange action.** The header keeps “Email me at launch” or “Start free” orange. In-page actions use ink.
- **Answers in the page.** Questions and their answers are in the server's HTML, open, with no accordion that hides text until clicked.
- **One page, one job.** A page ends when its job is done. Long pages are cut, not given more sections.

## Speed and accessibility budgets

Measured on a production build in a clean headless browser (`apps/web/CLAUDE.md`, rule 8 and its traps), at 375 and 1280 px. Numbers go in the pull request.

- **Until the tools below run in CI for the public pages,** the pull request measures by hand and reports the numbers. Playwright with axe runs in CI since 5 Dec (`apps/e2e`, measurement pull request 7), on a build with `SITE_HOST` set and the real API on its own database; it walks the app's screens with axe, and on the public pages only checks what they send to PostHog and Sentry. Walking each public page with axe is a list to add there. lychee for links is not added yet.
- **Core Web Vitals "good"** (Google's thresholds, at the 75th percentile once real visits are counted): Largest Contentful Paint 2.5 s or less, Interaction to Next Paint 200 ms or less, Cumulative Layout Shift 0.1 or less. Before real visits exist, measure on a throttled phone profile in the lab.
- **No heavier than the home page.** A new page's first JavaScript is at most the home page's, measured in the same build; a free tool's own code loads after the page.
- **Works without JavaScript** for everything but the tool or the demo itself: the words, the links and the answers are server-drawn.
- **Images:** a page's largest image is sized and has its width and height set; captures are WebP or AVIF; nothing loads from another site.
- **Pictures of the app** (network setup and approval cards plus six full screens for the tour and homepage, on the sample week of `scripts/site-demo-seed.sql`) are listed in `apps/web/lib/site-captures.json` with the files that draw each screen, and retaken on sample data with `pnpm --filter @builtiz/e2e captures` (`apps/e2e/tests/captures.capture.ts`). A hash of those files, and of the picture written, is kept in a `.json` beside each picture; `pnpm check:captures` (in CI) fails when they changed and the picture was not retaken, or when the picture is not the one its `.json` was written for. `lib/site-captures.test.ts` fails when a file that draws a picture is not listed (a component or a file of `lib` the listed files reach through their imports, and the networks' rules in `packages/connectors`), save the ones it leaves out by name with a reason. The capture job refuses `E2E_SKIP_BUILD` and a build of the API or a package older than its sources, writes again a picture that is not the one it wrote last, and takes the pictures in three groups, each refusing a database the one before would not leave: the connect pictures before the sample week is seeded, the full screens before the sample assistant is, then Approvals. A cropped card ends at the card edge on all four sides: the job turns the card's shadow off, cuts on whole pixels and fails on an edge that is not solid, as a leftover row of shadow shows as a hairline once the picture is enlarged. `lib/site-captures.test.ts` also fails on a listed picture no page draws, so remove a picture from the list when its last page drops it.
- **WCAG 2.1 AA:** axe with Playwright finds no serious or critical issue; one `h1`; headings in order; every control 44 px tall on touch; the 2 px focus outline; nothing carried by colour alone; reduced motion stops all movement.

## The map

The assistant directory and Settings use the same verification dates. The January 1 verification adds Gemini to Claude, Claude Code, Codex and ChatGPT. The January 2 verifications add Mistral Vibe Work on the web and OpenCode in the terminal. Gemini setup starts on the web. The connected app can appear as Google in Builtiz. Scheduling and unscheduling can each require a separate approval.

| Page | Address | State |
| --- | --- | --- |
| Home | `/` | Built; changes below |
| Networks | `/networks` | All supported networks, then a separate preview section |
| Network | `/networks/{network}` (`/networks/bluesky`) | Guides for supported networks and clearly marked previews for restricted networks |
| AI assistants | `/assistants` | General connection instructions and cards for assistants tested within 90 days |
| AI assistant | `/assistants/{assistant}` (`/assistants/gemini`) | Show only clients verified in the last 90 days. A product rename, a setup guide or a tool list alone does not establish support. |
| Assistant x network | `/assistants/{assistant}/{network}` | Not built: replaced by answers on the pages that exist (Register 10 Dec, 17) |
| Free tool | `/tools/{tool}` (`/tools/mastodon-character-limit`) | Six: character counter, image checker, link length checker, Profile Kit, Mastodon lookup and the launch post skill. The bar's Free tools menu lists them all |
| Comparison | `/compare/{product}` (`/compare/typefully`) | Later, hand-written |
| Pricing | `/pricing` | Built 11 Dec 2026: the plans are shown before they can be paid for |
| Docs | `/docs`, `/docs/self-host` | Built 31 Dec 2026, hidden until a release is published (`PUBLISHED_RELEASE`, `lib/site-pages.ts`) |
| Changelog | `/changelog`, `/changelog/rss.xml` | Built 31 Dec 2026, hidden until a release is published |
| Legal | `/privacy`, `/data-deletion`, `/terms`, `/refunds` | Built |

Addresses are lowercase, words joined by hyphens, with the registry's id for a network (`packages/connectors/src/rules.ts`) and the assistant list's id for an assistant. An address never changes once live; if it must, the old one redirects with a 308.

### Navigation

- **Header** (`SiteBar`). The wordmark leads home. Sign in and the main action stay visible while scrolling. The action leads to the launch form before registration opens and the account form afterwards. On small phones the launch label shortens to “Email me”.
- **Primary links.** At 64rem and above, Networks, AI assistants and Free tools open separate lists. Pricing is a direct link. Smaller screens use one Menu with the same destinations, Home and Pricing. A mouse hover opens a list after 140 ms. Allow 240 ms to cross into the panel. A click keeps it open. Escape returns focus to the trigger. Keep tap and keyboard controls available.
- **Footer.** One row of pages (the tour, the comparison, post examples, the editor), then support and the four policies. Once a release is published, Docs and Changelog join the row, and a line says that Builtiz is open source and links to “Run your own copy”. Docs is in the Product menu too, not a sixth place in the bar. **One list of pages** (`siteMap()`, `lib/site-map.ts`, 13 Dec audit) feeds the bar (`barLinks`), the footer (`footerGroups`), the sitemap (`sitemapPaths`) and every page's metadata (`pageMetadata`): home, `/networks` and each network page from `networkPages()`, `/assistants` and each shown assistant, then `SITE_PAGES` (`lib/site-pages.ts`, which keeps its groups and the published release, and imports nothing). A page listed twice, or one with no search fields, fails the build.
- **Order of networks on the site:** Bluesky, Mastodon, LinkedIn, Threads, then X (decided 2 Dec: X now markets its own "post once, everywhere"). The registry's order (`NETWORKS`: bluesky, linkedin, x, mastodon, threads) is for code. The site reads `SITE_NETWORK_ORDER` in `lib/site-claims.ts` (built with the network pages, which read it, as the footer does), typed over every network, filtered by `HOSTED_NETWORKS`; Threads shows only once it is `live`. `liveNetworks()`, `liveNetworkNames()` and the demo's cards (`demoNetworks` in `lib/site-demo.ts`) switched to it with the home page's network rows (8 Dec), so the headline, the demo and the cards agree; `site-claims.test.ts` and `site-demo.test.ts` pin the site's order.

## Search fields, the same for every page

Each template below fills these. `lib/site-seo.ts` holds the title and description of every page, so a test reads them all; a page reads its metadata from `pageMetadata`.

- **Title.** Lead with the page topic and avoid repeating Builtiz. The homepage title describes scheduling social posts for multiple accounts.
- **Description:** one or two sentences, about 155 characters at most (where results usually cut it), true today, from the same claims as the page.
- **Link card.** Serve matching Open Graph and X images at 1200 × 630. The home page, pricing, tools, directories and guides have dedicated images. Policy pages reuse the home image. See `scripts/brand/render-share-cards.mjs`.
- **Structured data:** JSON-LD in the first HTML, only for what the page shows.
- **Sitemap and robots:** route handlers inside the site's folder, `app/(site)/site/sitemap.xml/route.ts` and `app/(site)/site/robots.txt/route.ts`, from `lib/site-crawl.ts`, since the site host rewrites every address under `/site` (`lib/site-host.ts`) and a file at the app's root would answer on app.builtiz.com instead. `hostPlan` tests cover `/sitemap.xml` and `/robots.txt` on both hosts; the app's host keeps `noindex`. The sitemap lists every page in the one list (`siteMap()`), and nothing else; a page that is not drawn is not listed. robots.txt allows search and AI bots, training bots too (decided 2 Dec), and names the sitemap. The same goes for `/changelog/rss.xml` and any generated link-card image.
- **Internal links:** named per template; every page is reached from at least one other page and the footer, and links only to pages that exist.
- **One canonical address** per page, on builtiz.com.

## Page templates

Each template lists its purpose, its sections in order, its data, its components, its search fields and its tests. "Exists" names a real file; "to build" is the name the building session uses. Section headings follow `docs/ui-copy.md`: at most 6 words, plain, no banned words.

**Words a page may need that the copy check refuses in the app:** server, Claude, MCP, API and the like. The check gives every site file the key `web` today (`scripts/check-copy.mjs`; only the legal pages have their own, `site.legal.page`). The first pull request that needs one adds keys the way the legal pages have theirs, by folder: `site.tools.page`, `site.assistants.page`, `site.docs.page`, and names each allowed word with its key in the banned block of `docs/ui-copy.md`. A word is allowed only on the pages that need it.

### Home (`/`)

**Purpose:** show what Builtiz does and give people a way to write, try a schedule or explore a network from the first screen.

**Example links.** Compare two posts in Free tools opens the manual editor at `/#write`. Switching back to the editor on the home page keeps what the visitor typed. The ChatGPT, Claude, Claude Code and Codex guides can open the matching Bluesky and Discord photo walk comparison. Only show a sample audience beside the original version. Changing the shared text applies it to both destinations. The schedule is an example in one time zone.

**Assistant access.** A new connection starts with Drafts only. Check the full account name and network before selecting any scheduling destinations. A reconnect that requests posting shows the saved choice and available accounts. A sign-in that only requests drafts skips the account list. Explain that the person can still review and schedule drafts in Builtiz.

**Sections, in order**
1. Lead with writing and scheduling. The illustrated network links select an account type in the network explorer. **Write your own** opens the editor. The AI example shows a sample request and two versions of the same update.
2. Let visitors compare two destinations, edit each version without AI and review a simulated schedule. Show the preview-only restriction beside destinations that cannot be scheduled. The sample meeting place can be changed and restored. Keep edits when switching modes. Only sample identifiers travel between routes. No account, saved draft or real delivery is involved.
3. Let visitors choose an assistant and a network, preview the wording and open either guide with the other choice preserved. Offer the assistant directory and direct links to the verified guides. Then show the illustrated capabilities and let visitors select an account type for the matching guide or editor preview.
4. Show the calendar and a delivery example. Use the same full Calendar views as the tour. Show the actual phone layout under 40rem (390 × 844), tablet from 40rem (768 × 1024) and desktop from 64rem (1280 × 850). Capture each at twice its CSS size. The tour also lets visitors change a sample post’s time and undo it without touching a real schedule. Distinguish a confirmed result from one that needs checking before retrying.
5. List account types and limits, explain how one update counts across several accounts and link to network setup and pricing.
6. Answer questions about availability, networks, assistant access, the demo and pricing.
7. Show the launch form only while registration is closed and the email list is open. The confirmation belongs to the address submitted.

**Data:** Keep page copy in `HOME_WORDS` and sample drafts in `lib/site-story-drafts.ts`. Other sources include `liveNetworks()`, `PRODUCT_LINES`, `FEATURES`, `networksAnswer`, `soonAnswer` (`lib/site-claims.ts`), where `pnpm check:copy` reads them and `site-claims.test.ts` pins them (the demo's answer stays true while the demo calls no address); the demo's rules (`lib/site-demo.ts`); the load-test numbers as a constant beside `PRODUCT_LINES`, with the date measured; the assistants' rows from `assistantRows` (`lib/site-assistant-pages.ts`), with general setup available independently of named guides.

**Components.** Home and the assistant guides share `StoryHeroArt`, `Capabilities`, `NetworkExplorer` and `PublishingJourney`. The homepage keeps the editable demo, Calendar, guide links and launch form. The public examples never send a post or schedule a delivery.

**Search:** title set whole, with "scheduler" in it ("Builtiz: the post scheduler for solo builders"); Organization and WebSite (exists, `lib/site-structured-data.ts`; SoftwareApplication comes with its offers, once plans can be paid for); links to every network page, the two free tools and each assistant page shown (the assistants' section, 13 Dec).

**Tests:** exists: `site-claims.test.ts` (no claim without its line, only live networks), `site-demo.test.ts`, `site-assistants.test.ts` (the assistant rows only for current verified guides and with a complete address). To build: the names under the headline equal the live networks in site order; the summary line's counts equal the notes the demo draws, at 5 networks and at a made-up 40.

### Connected demo (`/tour#demo`)

Start with one fictional update or continue from the home editor in the same tab. Keep private text out of links. Let the visitor choose supported networks, edit each version, preview a time and simulate scheduling. Preserve edits when going back. Require a fresh review of tailored text when the source changes. Distinguish a scheduled item from a confirmed delivery. Show how to check an uncertain result before trying again. No account, provider call or real scheduling is required.

### Networks (`/networks`)

Combine account, format and plan filters. Show confirmed formats only, provide a way to clear the filters when nothing matches, and keep restricted destinations in a separate section. The initial lists and setup links must work without scripts.

**Try a network.** A mark in the illustration selects the matching example. Keep the selected network in the URL, show the account type and limits, and offer direct links to write a post or open setup. Without scripts the choices link to the guides. Only supported destinations appear in this picker.

**Purpose.** Help a visitor check whether Builtiz can post to their account. The introduction explains how one draft can have different wording on each network. The prelaunch notice reflects the sign-up setting.

**Layout.** Show every supported network in site order with its mark, destination and setup length. Identify the paid plan requirement for X. Give restricted networks a separate preview section without step counts. The directory has a CollectionPage, an ItemList of supported networks only and a breadcrumb. Link to the assistant example only when the example is available.

### Network (`/networks/{network}`)

Use the opening card to demonstrate a decision, such as how a photo changes a caption limit. Provide a native choice, a visible result and a sample label. Follow it with an illustrated summary, two versions of a fictional business update and a link to edit both texts. Use a public version as the original. Pass only the example identifier in the address. Keep any existing edits when a link opens in the same checker. Follow setup with a sample that distinguishes a draft, a scheduled post and each confirmed or uncertain delivery. For previews, omit the publishing walkthrough, assistant request and checker handoff.

**Purpose.** Explain which account works, what access setup requires and how to connect. Hidden networks return the site's not-found page.

1. Use the same illustrated header as the assistant guides. Put account requirements first. On supported pages, show the step count, the prelaunch notice or a direct link to Social accounts once sign-ups open. Keep the monthly label checks internal.
2. Show the network-specific example and any limits on image posts. Pair numbered actions and short instructions with an expandable capture of the actual Builtiz screen. Load it early only when shown beside the steps. For restricted pages, show the test-account restriction up front and keep the setup preview closed until requested. Include the full review status in the questions.
3. Highlight the character limit and the network's counting rule. Link to the free tool where available.
4. Keep additional limits, access, unsupported features, troubleshooting and disconnection instructions in native disclosures. Keep the YouTube data policy link visible.
5. Link to other supported networks and All networks.

**Data:** the registry's rules (`packages/connectors/src/rules.ts`: the count, the limits, `beforeLeaving`); `HOSTED_NETWORKS`, `NETWORK_LINES` and `SITE_NETWORK_ORDER` (`lib/site-claims.ts`); everything else hand-written per network in `lib/site-networks.ts`: `NETWORK_PAGES`, typed over every network, `null` for one with no page yet, with `steps`, `capture`, `captureNote`, `limits`, `access`, `notDone`, `disconnect`, `faq` and `checkedOn`. Other companies' labels are read again every month and `checkedOn` moves with them (Register, 7 Dec 8); `pnpm check:copy` warns in CI once a `checkedOn` is more than 31 days old (UTC).

**Words:** the copy check reads the page and `lib/site-networks.ts` with the key `site.networks.page`, where a network's own label in quotes may hold a word the app never uses (X's "Apps and sessions", Mastodon's "Revoke": `QUOTED_LABELS` in `scripts/check-copy.mjs`).

**Components.** Networks use `GuideIntro`, `GuideCard`, `GuideImage` and `HelpRow`. Screenshots open larger in place, and link to the full image without JavaScript (`GuideImage` in `docs/design-system.md`). Assistant setup uses selectable text and shared instructions. Keep the step titles distinct and preserve the exact labels from each network.

**Search and tests.** Supported pages describe scheduling. Restricted pages state availability in the title and description. Include both kinds in the sitemap. Test visible and hidden states, both sign-up modes, the order, step counts, registry limits, access and disconnection instructions, capture imports and structured data.

### AI assistants (`/assistants`)

**Purpose (local preview).** One permanent connection guide whenever the site is configured with its app address, including when no named assistant is verified or a search has no match. An unnamed client must support remote HTTP MCP and OAuth sign-in in a browser. Explain that compatibility can vary. Named guides remain limited to clients verified with Builtiz.

**Discovery.** Link to the general guide from the header, footer and home. Link directly to fresh named guides. Use the same public entries in structured data and the sitemap.

**Layout.** Show the verified guides first, followed by a network-specific sample, the general setup address and the connection check. Keep a direct link to the general setup next to the named guides. Search locally by name when the list is long, ignoring case, spaces and hyphens. Keep all guide links and the generic path in the initial HTML. Do not show untested client names as supported integrations. Explain the difference between previewing without an account and signing in, and between draft and scheduling access. Link Approvals only when signup is open.

**Data:** `ASSISTANTS` and `shownAssistants()` (`lib/site-assistants.ts`). Named entries show only while `lastTested` falls within 90 days, counted in UTC. From day 75 `pnpm check:copy` warns to test again. Do not renew dates without real verification. The generic guide stays in the bar, sitemap and footer independently of these dates. `assistantsStructuredData` in `lib/site-structured-data.ts` describes the directory. Every public page and the sitemap are redrawn on the first visit more than a day after their last rendering (ISR, `revalidate = 86400`).

### AI assistant (`/assistants/{assistant}`)

**Purpose.** Help a person connect a verified assistant to Builtiz, with the provider's own documentation for its setup.

**Scaling discovery.** Show every eligible guide in the desktop menu and in the corresponding mobile category. Keep the current page marked and link directly to each directory. Back takes people to the mobile categories. Search is optional and includes supported aliases. The homepage uses compact links as the catalog grows. With more than eight related guides, a switcher opens the full grid above the example. Previews stay separate from supported networks. Above eight items, the assistant directory offers search and filters for chat, work apps and coding, Settings offers a searchable picker, and the network catalog adds name search to its filters. Without scripts the directories retain all their links.

**Named guides.** Claude, Claude Code, Codex and ChatGPT passed real client tests (ChatGPT re-checked on 10 Dec, Codex on 11 Dec, Claude Code and Claude on 12 Dec). Gemini web passed on 1 January 2027 for a personal Google account with History on. Mistral Vibe Work on the web passed on 2 January 2027. Mistral can show the connection as mistral-mcp-client. OpenCode passed on 2 January 2027 and uses a separate terminal authentication command with a tool-capable model. Both guides use the sign-in-required address and offer a cancellation check in Builtiz. Use the guide’s current language, age and location requirements. Clients without a complete check, including Perplexity, remain private. Grok Build uses Cursor’s protocol, so it has one guide. Gemini web and Google Antigravity have separate setup steps, eligibility and verification dates. A search for Gemini CLI matches Antigravity only when its guide is visible. Only fresh named guides are published. A missing or expired name does not grant a compatibility claim.

**Shared connection guide (local preview).** Use `AssistantStory` for both the directory and each verified guide. Start with an example suited to each assistant and shortcuts to setup and other assistants. The guide shows one invitation, newsletter tip, release announcement or fix across the available networks. The general guide works without a named client. Below the example, show copyable requests for saved templates, media, account groups, schedule conflicts and delivery checks. Keep the existing template, media and group links usable without scripts. Keep each provider’s own instructions as the source for its changing interfaces. The example prompts, illustrated features, delivery walkthrough, permission comparison, MCP explanation and common questions are shared. Link to `/pricing` for plan limits. Keep the full pricing table there.

1. State what Builtiz can do, the need for a Builtiz account, current signup availability and any verified client-specific prerequisites. Put the configured address or command and Copy beside the first action. Link directly to the provider's official setup guide. Add only the exceptions required for Builtiz, such as sign-in through a chat or an extra terminal login command.
2. Explain the permission choices at Builtiz authorization, including Drafts only for new connections and the current posting choice when the client requests it. A drafts-only sign-in keeps existing posting settings for other sign-ins. Choosing Allow again resets access to saved templates and groups. Explain that reading saved templates and account groups requires separate permission under Settings › AI assistants. Use the shared account-list question as a read-only check. An authenticated empty list is a valid answer.
3. Give one copyable first-draft request asking to save without scheduling or posting. Show sample network versions where both are available, label them as examples and say where the real draft appears. Link to the matching network guides.
4. Keep recovery, permission changes and disconnection guidance common. Link the provider for its current menus, settings and installation instructions. Keep dated client observations internal. No screenshot of a provider's setup, chat or Builtiz consent screen is required.

**Data:** One record in `lib/site-assistants.ts` contains the assistant ID, name, `lastTested`, `source.url` and `source.readOn`, its first action (`step`) and remaining client-specific actions (`steps`). Use `{address}` as the placeholder for the server address in copyable commands and other fields. The public guide and `pickerChoices` in Settings read the same setup data. The Settings server page supplies just the currently verified entries. The browser need not load the entire registry. Copyable address, consent and the connection check stay available when no verified names remain.

**Components.** Shared text instructions and `CopyText`, with `AssistantLogo` for currently verified named guides. The maker's logo appears unaltered beside its name. Settings uses `AssistantMark` for a connected app. The site retains screenshots of Builtiz's own workflows where they teach a task.

**Search.** Keep each verified guide's title and description in `assistantSeo`. Use WebPage and BreadcrumbList in `assistantPageStructuredData`. The sitemap includes only fresh named guides plus the general directory.

**Tests.** Cover the configured address, command substitutions and official help links, authorization choices, read-only connection check, first-draft prompt, both signup states and the 90-day visibility gate. Exercise the generic directory and Settings when all named guides have expired or search finds none. Review phone and desktop widths and keyboard access. The real client check remains required before a named guide is exposed (see `docs/assistant-recipe.md`).

### Assistant x network (`/assistants/{assistant}/{network}`)

**Replaced (Register 10 Dec, 17):** no pair pages for now. From the build (Task Board card Launch 7), each network page will name the assistants tested with it, each assistant page will list its tested networks, and searched questions such as "Can Claude post to LinkedIn?" will be answered on those pages from a real test. A pair page waits for search volumes. The build session rewrites this section and the mentions of pair pages elsewhere in this file; the plan is in `docs/research/2026-12-10-assistant-site/plan.md`. The template below is kept only until then.

**Purpose:** "post to Bluesky from Claude Code", for a pair Builtiz has tested end to end.

**Sections, in order:** `h1` naming both; the capture of that pair; the connect steps (a link to the assistant page, not a copy); what this network needs (its count and limits from the registry); prompts for this pair; questions for this pair; links to both parent pages.

**Data:** `ASSISTANTS[id].testedNetworks` and the registry. Starts with Bluesky, Mastodon and Threads (decided 2 Dec), each only once that network is `live`.

**Search:** title "Post to {network} from {assistant}, Builtiz"; BreadcrumbList; linked only from its two parent pages.

**Tests:** a pair is drawn only when the assistant is shown, the network is `live`, and the pair is in `testedNetworks`; the overlap check, which matters most here.

### Publishing examples (`/use-cases`)

Show one selected example at a time. Preserve direct links and access without JavaScript. Show the same news to two audiences. Include the actual posts and explain what to keep private. Link to both network guides. “Edit these posts” sends only the public example ID to the character counter. A new network always starts with the public version. Keep member and responder instructions in the team version. Link to examples from the relevant guide or directory. Avoid repeating these links in the top bar.

### Character counter (`/tools/social-post-checker`)

Visitors can compare two networks, change either version, restore an edit and copy their work without an account. The table uses the same default limits as the editor. Make exceptions clear, including different Mastodon servers and X accounts. Checking is free even where scheduling requires a paid plan. Keep draft text in this tab’s memory and out of links, history state, analytics and persistent storage. Back from a guide restores edits for up to four recent checker entries when the browser supports it. A fresh visit starts clean.

### Link and image checks

The link checker (`/tools/social-link-checker`) counts the combined message and URL with the editor rules for four networks. It does not fetch the destination or guarantee a preview. Check the message and the link field for common private link parameters before enabling copy.

The image checker (`/tools/social-image-checker`) checks a local JPEG or PNG and its description against five sets of editor limits. It does not send the image anywhere or promise that a provider will accept it. Open related guides in a clearly labelled new tab to preserve the selected file.

Both tools and the character counter have a visible explanation, a matching web application description and a breadcrumb. The example list comes from the same six scenarios as the visible posts. Keep page titles, the sitemap, the share images and internal links in sync.

### Profile Kit (`/tools/social-media-bio-generator`)

The free page works without a Builtiz account. Reach it from Home, Free tools, network guides, the assistant directory or Social accounts on the hosted copy. Write and edit profile text for ten destinations. LinkedIn uses the personal headline, Discord uses a channel topic, and Telegram uses a channel description. The kit shows field-specific limits where known and points to the account editor when limits vary. A separate copy action helps with website fields where offered.

Preview profile shows the selected name and bio. Choose a picture to preview the round crop and download a square image. Banner crops are separate. Text and pictures stay in the browser. Save kit exports the brief, choices, edits, tone and language as JSON. Download pictures separately. Confirming Open kit or Start over replaces the text and choices and clears the selected picture.

The browser builds suggestions from complete phrases and sentences. Use the optional prompt or download a writing skill to ask your own assistant for rewrites or translations. Copy the finished text and update the profile on the network.

Regenerate the three text-only skill downloads (two here, one on the launch post skill's page) with `python3 apps/web/scripts/build-bio-skill.py` after editing a skill. Add `--check` to verify them. Keep each ZIP limited to the matching folder and its SKILL.md.

### Launch post skill (`/tools/claude-launch-post-skill`)

A free skill for Claude that writes a different launch post for Bluesky, X and LinkedIn, and a follow-up for a week later (decided 29 Dec). The page shows what it writes first, then how to add it. The instructions can also be read, or copied into another assistant.

The sample is a real Builtiz launch, and its posts are the skill's own answer, unedited (`apps/web/lib/site-launch-skill.ts`). After changing the skill, run it on the same facts in a fresh chat, replace all four posts, then run the script above: it also writes the text the copy button uses. If a post reads badly, fix the skill, never the post. The skill does not write Show HN posts, because Hacker News asks people not to post generated text.

Check the steps for adding a skill against Claude's own screens before a launch that sends people here. On 29 Dec 2026 the "Plugins" steps were walked in Claude: it took the ZIP and used the skill. The "Customize" steps come from Claude's help pages and are not walked.

### Free tool (`/tools/{tool}`)

**Purpose:** do one small job for free, with no sign-up, better than the pages that rank for it today. Decided 2 Dec: two tools, "see one post on every network" (`/tools/post-preview`, the demo as its own page) and the Mastodon server character-limit lookup (`/tools/mastodon-character-limit`).

**Sections, in order:**
1. `h1` naming the job, one sentence, and the working tool in the first screen at 375 and 1280 px.
2. The result, shown at once on the page, with a worked example filled in before anyone types.
3. How it works and where its numbers come from (each network's own rules; for Mastodon, the server's own answer).
4. Questions (open, in the HTML).
5. One line on Builtiz, with links to the network pages it touches and to the launch form. The tool uses an ink button when the header already has the orange action.

**Data:** the registry and `lib/site-demo.ts` for the preview; for the Mastodon lookup, the server's instance information read by the API at `POST /api/tools/mastodon-limit` (20 lookups a minute from one address, 10 servers read at once, a 10-minute memory, only `https` addresses on public hosts, 5 seconds a server in all, only answers shaped like Mastodon's; the same reader as the assistants' `find_mastodon_limit`). What a visitor types goes in the body and is never saved. That address goes into `siteApiPaths` (`lib/site-host.ts`) and `lib/proxy-rules.ts`, with tests, or the site host answers not-found. The list beside the lookup (8 servers, `LISTED_SERVERS` in `apps/api/src/mastodon-limits.ts`) is the table `mastodon_server_limits`: the page reads it from `GET /api/tools/mastodon-limits` when it is drawn (every 10 minutes), and that call starts a refresh at most once a minute, which reads each server about once a day. Only a copy with public pages (`SITE_HOST`) asks, so a self-hosted API never reads these servers. A tool is a `tools` line in `SITE_PAGES`, so the footer and the sitemap list it; its words and rules are in `lib/site-tools.ts`.

After checking a server, visitors can copy their Mastodon text into a separate Bluesky version. Compare counts locally using each network's rules. Hiding the second version keeps its edits until the page closes or reloads. A failed lookup identifies the last successful server and its limit. Only the server name goes to the lookup.

**Components:** `Demo`, `PreviewCard`, a field and result card from the shared pieces.

**Search:** title "{Job}, free, Builtiz" ("Mastodon character limit by server"); WebApplication; links from the home page and the matching network pages. The same tools also run as no-sign-in MCP tools on the assistant server (decided 2 Dec).

**Tests:** the tool's rules are plain code in `lib/` with tests; the page works with JavaScript off up to the tool itself; the lookup refuses private addresses (a test).

### Comparisons (`/compare`, `/compare/buffer`, `/compare/postiz`)

Help visitors compare hosted schedulers in one table. Keep direct links between views, the sample schedule and the plan estimator available before the table. Lead with who each product suits and where an alternative fits better. Distinguish monthly post allowances from simultaneous scheduled posts, account limits and time-limited trials.

Maintain the shared rows, official source links and date in `components/site/competitor-comparison.tsx`. Recheck competitor facts within 90 days or remove stale claims. Read Builtiz availability, limits and prices from the shared product definitions. “Differences only” compares the visible products. Retain column names while scrolling and include text for every icon. The example links to the same network pair in the estimator.

On assistant and network guides, show sibling guides with the current choice marked. Preserve the visitor’s sample selections and the return link across changes.

**Tests:** every fact has a source and a date within 90 days; the overlap check.

### Pricing (`/pricing`)

Let a buyer load a fictional posting pattern into the real calculator. Use plan limits to decide the fit, including both X allowances. Keep the buyer in control of the billing period and explain when sales are closed.

**First actions.** Offer a shortcut to the plan estimator when it is ready and a direct jump to the price comparison at all times. Keep the three prices visible together on a phone. Below the table, explain post counts, account types, assistant requests and X separately.

**Built 11 Dec 2026** (`app/(site)/site/pricing/page.tsx`), before plans can be paid for: `FEATURES.plansShown` is true and `FEATURES.billing` false, so the page shows the plans and says nothing is charged yet. **Purpose:** the plans, their prices in US dollars, what each number counts, and what happens at a limit. A price in the person's own money comes with checkout, from Paddle's price preview on the server.

**Sections.** Show registration and paid plan availability once. Put plan fit, accounts and limits in the comparison, with one example below. Put Monthly and Yearly above one comparison table. Keep plan labels visible as visitors scroll. Let visitors estimate usage by accounts and updates, with X limits shown separately. Show the total outside X, accounts per network, the X total and the allowance for X posts with links or images. A post with both counts once toward that allowance and once toward the total. Show the first-week limit separately and link the paid plan requirement to the X guide. Name the supported Free networks and explain AI fees. Summarize the shared assistant request limit in two sentences. When assistant pages are shown, explain counting, resets and unscheduling in a question, with the same details in the terms. Keep refunds visible beside expandable questions. Show the launch form only when registration is closed and the email list is open.

**Monthly or Yearly works without JavaScript:** two native radios, and every word that depends on the choice is drawn twice and shown by CSS, so the server's HTML holds both prices and nothing moves when the choice changes.

The home page gives the free allowance and the lowest paid price for X. While checkout is closed, the answer also says paid plans are unavailable, even when people can create a free account.

**Data:** `PLANS` and `PLAN_PRICES_USD` in `packages/contracts`, re-exported by `lib/site-prices.ts`; every sentence and cell comes from `lib/site-pricing.ts`, so the page, the home page's answer, the terms and the API's limits say the same numbers.

**Search:** title "Builtiz pricing: Free, Builder and Pro plans" (set whole; the plans' names from their list, never a price: 13 Dec audit); WebPage and BreadcrumbList (`pricingStructuredData`), with no offers until `FEATURES.billing`, since a price in structured data says it can be bought; linked from the bar, the footer, the home page's last question and the app's sign-in page.

**Tests (`site-pricing.test.ts`):** the page's numbers equal the limits the API enforces; yearly savings are worked out from the prices; the notice for each phase; every sentence 20 words or fewer; both registration states and the shared X allowance for links and images; the founding-member line only while `FEATURES.foundingOpen`.

**With three places the row under the bar fits at 320 px** (checked 11 Dec); the fourth place rechecks it.

### Docs (`/docs`, `/docs/{page}`)

**Purpose:** how to do a thing, step by step. `/docs` lists the guides, and links to `/networks`, `/assistants` and `/support` for what those pages already teach. `/docs/self-host` is the short way to a running copy. Settings, backups, restores and updates open the full guide on GitHub at the release's tag, since a shortened restore could post twice.

**Sections, in order:** a contents list at the left from 1024 px, one closed line above the text on a narrower screen; the page's `h1`; steps with the exact labels and commands, each command with a Copy button; what to do when a step fails; "Last checked {date}".

**Data:** one typed file per page (`lib/self-host-page.ts`), drawn by `DocsPage` and `DocsBlocks`; no Markdown library.

**One switch:** `PUBLISHED_RELEASE` in `lib/site-pages.ts`, the newest release anyone can download and its day. While it is null, `/docs`, `/docs/self-host`, `/changelog` and the feed answer not found, and no menu, footer line, home link or sitemap line names them. Setting it is the last step of a release (`docs/releases/README.md`).

**Search:** title "{Task}, Builtiz" (the same template); TechArticle and BreadcrumbList; linked from the Product menu, the footer and, before launch, the home page.

**Tests:** `self-host-page.test.ts` fails when a command on the page is not in the guide's section of the same name, or when that section changed since the page was last read against it (`readFrom`). CI's `self-host` job runs the guide's way of starting a copy. `release-pages.test.ts` draws every page with the switch off and on.

### Changelog (`/changelog`)

**Purpose:** what changed for a person, newest first, with an RSS feed.

**Sections:** `h1`; entries by date, each with a heading, 1 to 3 sentences in "What a person can do now" words (`lib/site-changelog.ts`; only what is merged and open to people, on the day it was merged), and a capture when it shows; no promised cadence.

**Search:** title "Changelog, Builtiz"; each entry has its own anchor; RSS at `/changelog/rss.xml`.

**Tests (`site-changelog.test.ts`):** every entry has a real day, its own anchor and links that exist; none names a network that is not open.

### Support (`/support`)

Put the support address beside the introduction. Give people shortcuts to posting help, cancellation and data requests alongside the guides for connecting assistants and social accounts. Explain how to check an uncertain delivery before retrying and what to leave out of an email.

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

**A new AI assistant:** its entry in `ASSISTANTS` with `lastTested` and verified text steps; its tested pairs; the docs page for connecting it; the privacy policy if it brings new data; the footer and the sitemap (from data).

**A new feature:** its `FEATURES` flag set true in the pull request that makes it true; any line in `PRODUCT_LINES`; the home page section or question that names it; `apps/web/PRODUCT.md`, `README.md`; a changelog entry; `docs/ui-copy.md`.

**A new price or limit:** `PLANS` and `PLAN_PRICES_USD` in `packages/contracts` (`lib/site-prices.ts` re-exports them), which the page, the app and the API read; the pricing questions; the terms and refund policy; the structured data's offers; `apps/web/PRODUCT.md`.

**A new page:** a line in `SITE_PAGES` (a list page or one per item goes in `siteMap()`, `lib/site-map.ts`); its title and description in `lib/site-seo.ts`; the bar, the sitemap and the footer follow from the one list; its tests; a row in this guide's map.
