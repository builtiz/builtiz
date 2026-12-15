# AI assistants on the site: study

As of 10 Dec 2026, the day it was read; notes marked 15 Dec say what was built since. Research phase (`docs/research-recipe.md`, `docs/slice-recipe.md` steps 1 to 4) for three connected pieces of the assistant pages built in #123: the home page, docs, and assistant x network pages. Facts only, with sources and the date read; no recommendations (those are in `plan.md` and `questions.md`). Nothing is built in this phase.

On 10 Dec 2026 the founder said all four connected pieces left unbuilt in #123 can be built now: the home page, docs, assistant x network pages, and the phone row of bar links. The phone row is another session's (the 10 Dec bar decisions). This folder covers the other three, which carry real choices.

## 0. The job, as asked

- [x] **Home:** how the tested assistants show on the home page: where it goes, what it shows (a real capture of an assistant drafting through Builtiz, a strip of the four, or something else) and what it links to.
- [x] **Docs per assistant:** what a docs page for one assistant holds that its public page does not (every tool with its inputs, troubleshooting, scopes and what each permission allows), and where docs live, since no Docs area exists and Docs is a planned bar place.
- [x] **Assistant x network pages:** whether to build them, which pairs, and what makes each truly different, not a doorway page; evidence of what people search, and Google's spam policy.
- [x] Read #123's pages on `dev` and live, and how the network pages are done; reuse what exists.
- [x] Study real examples, each source cited with the date read: Mobbin (integration directories and docs), rival schedulers' and developer tools' assistant and MCP pages, search suggestions for the pairs.
- [x] Advice and review agents on model `fable`.
- [x] Wireframes of each piece on a design canvas like the earlier site plans, two or three real options each, with the site's own parts.
- [x] A research note here, with sources; the wireframes published as a private artifact; one batch of at most 5 questions in the `CLAUDE.md` format.
- [x] After the answers: a Register row each (and one for the 10 Dec go-ahead, recorded 15 Dec), the Task Board card, the hand-over note for the build session.

## 1. What our records already settle

Not asked again (`docs/research-recipe.md`, step 2):

| Fact | Where it is decided |
| --- | --- |
| Docs live at `/docs` and `/docs/{page}` on builtiz.com, with a contents list at the left from 1024 px, "Last checked {date}", TechArticle and BreadcrumbList; one file per page, Markdown or MDX decided in the docs pull request | `docs/site-guide.md` (the map and the Docs template) |
| Docs is the fourth bar place, after Networks, AI assistants and Pricing, once it exists; plain links, no menus | The 10 Dec bar decision (1) and the 9 Dec menu decision (7) |
| On phones the bar's links sit in a row under the bar; a Menu button comes only with a fifth place | The 10 Dec phone decision (2); built by another session |
| Captures show only Builtiz's own screens, never another company's site or app; other companies' steps are dated text checked monthly | The 7 Dec network pages decision (8); the 8 Dec assistant pages decision (5) for the Approvals picture. 15 Dec: the assistant pages show real chats from the walks, in "Try it" (`ChatPicture`): ChatGPT's since 10 Dec, Claude's and Claude Code's since 12 Dec (Register 10 Dec, 10 and 13 Dec, 2) |
| A chat, a terminal or a screen drawn in HTML and shown as if real is on the never-list; so are rows of identical icon cards, and others' logos made into art (a mark appears only small, beside its name) | `docs/design-system.md`, "What Builtiz never looks like" |
| The makers' logos show on builtiz.com only, beside each name, at the risk of either company asking them out; never in Settings | The 10 Dec logo decisions (7 and 8); the 9 Dec Settings decision (17) |
| A home screen for assistants was proposed for "at launch", with the Approvals picture and the command to copy, once an assistant is tested; How it works was cut and nothing else on Home changes until then | The 9 Dec home decision (5) and the 9 Dec site canvas ("skim test": Home keeps at most 5 picture screens; it has 3 today) |
| Assistant x network pages: tested pairs only, starting with Bluesky, Mastodon and Threads, each once that network is live; `/assistants/{assistant}/{network}`; linked only from the two parent pages; the overlap check matters most there | The 2 Dec connector page kit decision (3e); `docs/site-guide.md` |
| Use-case pages: two, by hand, under "Use Builtiz to"; Google's spam policy calls near-identical pages made to rank doorway pages | The 10 Dec use-case decision (3) |
| No page shares more than half its runs of 5 words with another page of any kind | `docs/site-guide.md`, "The page overlap check" (the script is still to build) |
| Assistant pages never promise the yes in the chat; they name what Builtiz enforces (allowed accounts, 10 a day, Unschedule, the emailed Undo) | `apps/web/PRODUCT.md`; `ASSISTANT_CAN` |

## 2. What exists today (read on `dev` at 21500c4, 10 Dec 2026)

### The public pages #123 built

- `/assistants` lists each tested assistant (logo, name, "Last tested {date}") and answers "Will it post without asking me?". `/assistants/{id}` holds: logo, "Builtiz in {name}", a lead, the test date and the date the maker's help page was read, the Approvals picture, "Connect in {n} steps" (with Copy), "What {name} can do" (`ASSISTANT_CAN`, the same on every page), "Things to ask", "What {name} needs", "How to disconnect", and Questions. Sources: `apps/web/app/(site)/site/assistants/[assistant]/page.tsx`, `apps/web/lib/site-assistants.ts`, `apps/web/lib/site-assistant-pages.ts`. (15 Dec: the pages have been reworked since. The steps you copy and see come first, then "Try it" with the real chat where the walk took one, "Things to ask", and "If something looks different" (Register 13 Dec, 2 and 4). The rows on `/assistants` say "Connect {name} in {n} steps" in place of "Last tested {date}" (13 Dec, 3). `docs/site-guide.md`, "AI assistant", holds the order.)
- A page shows only while its assistant was tested in the last 90 days (`isShown`). Four are shown: Claude, Claude Code, Codex and ChatGPT, all last tested 9 Dec 2026. (15 Dec: each has been walked again since; `lastTested` reads 10 to 12 Dec.)
- The failures seen in testing already sit in each assistant's Questions: Claude's "Couldn't connect" (press Reconnect again), Claude Code's browser not opening (type /mcp again), Codex's "Authorization server response missing required issuer" (update to 0.147 or later). (15 Dec: they moved from Questions to "If something looks different", Register 13 Dec, 4.)
- Network pages (`/networks/{network}`, `apps/web/lib/site-networks.ts`) hold: the steps with a capture, "What a post holds on {network}" (Mastodon's links to the free limit tool), "What Builtiz can do", "What Builtiz does not do", "How to disconnect", Questions, and the other networks. None names an AI assistant.
- Home (`apps/web/app/(site)/site/page.tsx`) has 3 picture screens and no assistant section. (15 Dec: the assistant rows were added on 13 Dec, #141, Register 13 Dec, 3.)

### What a docs page could add that the public page does not show

From `apps/api/src/assistant-tools.ts` (13 tools) and `docs/ui-copy.md` ("AI assistants", "Approvals and the MCP tools"):

| Group | Tools | Needs |
| --- | --- | --- |
| Read without signing in | `preview_post` (counts a post for each network), `find_mastodon_limit` (`address`) | Nothing |
| Drafts | `list_social_accounts`, `list_drafts` (`search`, `after`), `get_draft` (`id`), `create_draft` (`title`, `text`, `versions`, `publishAt`), `update_draft` (`id`, `revision`, and the same words), `list_posts` (`view`, `search`, `after`), `get_post` (`id`), `get_approve_link` | "Drafts only" or more on the Allow screen |
| Posting | `schedule_post` (`draftId`, `revision`, `socialAccountIds`, `publishAt`), `post_now` (`draftId`, `revision`, `socialAccountIds`), `unschedule_post` (`id`) | "Schedule after you confirm in the chat" |

- Limits Builtiz enforces: 10 assistant posts a day for all assistants together; at most 100 drafts waiting; no schedule under 5 minutes away; Post now waits 5 minutes and emails an Undo link; at most a year ahead; lists come 50 at a time.
- Every answer and refusal is a whole sentence already written in `docs/ui-copy.md` (for example "This draft changed after you read it. Nothing was saved. Read it again with get_draft and send the newest revision."). A docs page can quote them as they are.
- The same for every assistant: the tools, the two Allow choices, the limits, the answers. Different per assistant: the steps and the failures seen in testing, both already on the public page.
- Copy rule: the assistant page key `site.assistants.page` allows MCP, server, agent and connector; a docs page needs its own key (`docs/ui-copy.md` has none for `/docs`).

## 3. Mobbin (read 10 Dec 2026)

Through Mobbin's MCP tools (`search_sections` for public pages, `search_screens` on web for in-app screens). 93 captures, in the eight groups below; the full tables and links are in the session notes folder, `research-assistant-site-mobbin.md`. Captures are undated crops, so "not visible" does not mean absent. Mobile web could not be searched.

| Theme | What the captures show |
| --- | --- |
| Sections naming AI assistants or MCP (10 apps: Save.design, Mobbin, Runner, Base, Customer.io, Granola, ReadMe, Linear, Vercel, Shopify Editions) | Assistants as named, selectable items: 4 of 10; logo with name: 2; logos without names: 3; numbered steps in the section: 3; a Copy control for an address, command or prompt: 5; an example prompt: 3; a line on sign-in or keys: 3; a real product capture: 1 (Linear). A dedicated MCP page: 3. None confirmed as a home-page section. |
| Classic integration sections (19 apps) | Icon logos without names 9, wordmarks 5, logo and name 5; one link to the full list 11 of 19; a count in the copy 4; a real product capture 2; 8 sit mid or low on the page, none as the hero. |
| Code sections (10) | Copy control 7; tabs per language, framework or client 8; a docs link 4. |
| Public integration directories (12) | Logo, name and one line per card 6; grouped under headings 5; no search visible. |
| Public integration detail pages (7: Cycle, Linear x2, Dropbox, Airtable, Maze, Zendesk) | Way back to the list 5; logo, name, one line and one button on top 6; a facts panel 5; product captures 4; setup on the page 4; a permissions list 0. |
| In-app integration detail (13) | Permissions listed 2 (GitBook; Claude's Figma connector, per tool, grouped read-only and interactive); setup steps 5. |
| Docs sites (15) | Grouped contents list at the left 11; "On this page" at the right 5; tabs splitting guides from reference 5; search 9; reference with typed inputs 3; an authentication section 7; a limits page 1 (Webflow); troubleshooting or FAQ 5; "last updated" 1; tabs per client in docs: 0 (only on marketing pages). |
| Pair pages (7 public) | Titled "X + Y" 2 (Maze, Airtable); the partner's name alone 5. A page for one AI assistant with one product: none found. Closest: Granola's single connector page, Base's tabs per assistant. |

Searches that found nothing useful: docs for an MCP server with tabs per client; a page presenting a product inside ChatGPT or Claude; a row of "works with AI coding agents" logos (mostly customer logos); docs sections on scopes, errors and troubleshooting (one limits page, the rest menu entries).

## 4. What people search, and Google's rules (read 10 Dec 2026)

Full lists, every seed verbatim, and the failed loads are in the session notes folder, `research-assistant-site-search.md`. Autocomplete shows that people type a phrase, not how many do: no search volumes were obtained (Ahrefs and Similarweb need a sign-in).

### Autocomplete, Google and Bing (107 seeds and 95 variants)

- "post to {network} from {assistant}": 31 of 32 seeds returned nothing on Google. The other variants ("{assistant} post to {network}", "schedule {network} posts with claude") were mostly empty too (63 of 95).
- Questions Google does suggest (Google only; Bing's lists were noisier): "can claude post to linkedin" (and "... for me"), "can claude post to x", "can claude post to discord", "can chatgpt post to linkedin"; and, with no network, "can claude post to social media", "can claude schedule social media posts", "can claude code post on social media", "can chatgpt schedule social media posts". None names Bluesky, Mastodon, Telegram, Threads or Codex.
- Of 28 assistant x network pairs on Google: 7 have posting or scheduling wording (Claude, Claude Code, ChatGPT and Codex with LinkedIn; Claude and ChatGPT with X; Claude with Discord); 10 have only integration wording ("mcp", "connector", "skill", "plugin", "bot"); 11 have neither, among them all 8 Bluesky and Mastodon pairs.
- Distinct relevant Google suggestions by network (posting or scheduling / integration): LinkedIn 13 / 42, X 2 / 38, Telegram 0 / 45, Discord 1 / 38, Threads 0 / 7, Bluesky 0 / 2, Mastodon 0 / 2, "social media" with no network 25 / 25. Bing agrees on LinkedIn (7 / 39) and shows nothing for the Bluesky and Mastodon pairs.

### What ranks (the search tool's order, not Google's results page)

- "{network} mcp server": MCP directories, package registries and code repositories; for X, X's own docs and the news. No scheduler in the first 8 for any network.
- Assistant x network queries (4 queries, 32 results): 11 scheduler or posting-service pages for one assistant and one network, 4 scheduler pages for one network's MCP, 1 page for one assistant (Buffer), 10 Zapier, IFTTT or Composio pages, 6 other.
- Single-pair pages, each opened to confirm: Postiz (`/claude-code/linkedin`, `/claude-cowork/linkedin`, `/codex/linkedin`), OpenTweet (`/how-to/post-to-bluesky-from-claude-code`, `/how-to/post-to-twitter-from-claude-code`), Upload-Post (`/skills/claude-code/bluesky`, `/skills/claude-code/x`), Socialync (`/post-to-linkedin-with-claude`), ClipSpeed (`/agents/claude/bluesky`, marked "coming next"), Metricool (`/schedule-linkedin-posts-chatgpt`), Blotato (blog posts). Postiz does not cover every pair: `/claude-code/bluesky` and `/chatgpt/linkedin` returned 404.

### Google's rules (both pages read 10 Dec 2026)

- [Spam policies for Google web search](https://developers.google.com/search/docs/essentials/spam-policies) (last updated 23 Nov 2026), "Doorway abuse": pages made to rank for specific, similar searches that lead people to in-between pages less useful than where they end up. Its examples include substantially similar pages closer to search results than to a browseable hierarchy. "Scaled content abuse": many pages made mainly to rank rather than to help, by whatever method.
- [Creating helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) (last updated 5 Oct 2026): warning signs include content made mainly to attract search visits, much automation, and readers needing to search again. Good signs: people who would find it useful arriving directly, and first-hand experience of the product.
- Not checked: traffic to any rival page, whether their pair pages are indexed, whether Google has acted on any of them.

## 5. Rival schedulers, developer tools and directories (read 10 Dec 2026)

Each page's HTML was fetched as a browser would fetch it and read as text, headings and links; a few were also opened in a browser. Pair-page counts come from each site's `sitemap.xml`. Full notes, every address and the failed loads are in the session notes folder, `research-assistant-site-rivals.md`.

How overlap was measured there: sentences of four words or more, page chrome included, the share of page A's sentences found word for word in page B. Our own check (`docs/site-guide.md`, "The page overlap check") uses runs of 5 words from each page's `main`, with the bar and footer left out. The two figures are not comparable; the rivals' figures only show how alike their own pages are.

### Social schedulers at a glance

| | Assistants on home | What it shows | A page per assistant | Docs | Tool list with inputs | Pair pages |
| --- | --- | --- | --- | --- | --- | --- |
| [Buffer](https://buffer.com) | Section 6 of 10, "Plan and post from your AI assistant", after "Connect your favorite accounts" | A chat drawn in HTML; "Learn more" (/mcp) and "Read documentation" | 11, plus one MCP page | [developers.buffer.com](https://developers.buffer.com/guides/integrations/mcp.html): a page per client and one reference | 17 tools, a parameter table each | None |
| [Postiz](https://postiz.com) | The hero (8 logos with names), sections 3 and 5 of 11 | 7 tiles, one line and one picture each; the Claude tile's picture is a designed Claude chat | About 23, plus one MCP page | [docs.postiz.com](https://docs.postiz.com/mcp/tools.md): introduction, setup, tools, examples | 20 tools, parameters and returns | 225 sitemap addresses, a grid |
| [OpenTweet](https://opentweet.io) | The whole page | A code snippet with tabs, a drawn chat ("Then you say"), a "Works with" row | 33 | [opentweet.io/docs](https://opentweet.io/docs/mcp) | Names and one line | 22, by hand |
| [Typefully](https://typefully.com) | One card of 9 in section 2 | Chips: MCP, API, OpenClaw, Claude | One page for all | [A help-centre article](https://support.typefully.com/en/articles/13128440-typefully-mcp-server) | None | None |
| [Post Bridge](https://www.post-bridge.com) | A one-line banner in the hero, a bar link, a pricing line | Three logos | 6, plus two pages for all | [post-bridge.com/mcp/docs](https://www.post-bridge.com/mcp/docs) | 16 tools, a key-inputs column | 1 |
| [Hypefury](https://hypefury.com) | None; a pricing line and the footer | | One page for all | None found | 7 tools, no inputs | None |
| [Publer](https://publer.com) | Nothing found in the page text | | Claude, ChatGPT, plus one MCP page | Help centre, not read | Not read | None |
| [Metricool](https://metricool.com) | None; a bar group and the footer | | Claude, ChatGPT | Not read | Names and one line | 6 blog guides |

- **Home:** 4 of 8 give assistants a block in the page body: Buffer one section, Typefully one card in a grid (no link found, not checked visually), and Postiz and OpenTweet, both built around agents, their headline. 3 mention them only small (Post Bridge, Hypefury, Metricool); on Publer's, nothing was found. Where the asking moment is shown, it is drawn: a chat built in HTML (Buffer, OpenTweet) or a designed picture of one (Postiz). No real capture of an assistant was found, though six of Postiz's seven pictures were not opened. Buffer's block links to both its MCP page and its docs.
- **Docs (5 read: Buffer, Typefully, Postiz, OpenTweet, Post Bridge):** setup per client 5 of 5 (Buffer alone gives each client its own docs page; the others use a heading per client on one page); a tool list with inputs 3 (Buffer, Postiz, Post Bridge); limits 1 (Buffer); a troubleshooting section 2 (Typefully, OpenTweet; Post Bridge puts its 6 cases on each assistant's guide); scopes named 1 (Postiz: `mcp:read`, `mcp:write`, not explained); what each permission allows 0 (Buffer states that the connection covers the whole account, with no per-organization scoping); a changelog or "last updated" on the MCP docs 0. Docs sit on a subdomain at Buffer, Postiz and Typefully, on the same domain at OpenTweet and Post Bridge.
- **Pair pages, three kinds:**
  - A grid: Postiz, 225 addresses in its sitemap (9 agents x 25 networks), some of which answer 404 (`/codex/bluesky`). Two pairs share 38% to 44% of sentences (46% to 60% with the names swapped). A pair page shares 9% with its agent's page and 2% with its network's page. What only the pair holds: the network's settings and limits, written as prompts and commands for that agent.
  - Written by hand: OpenTweet, 22 addresses naming one assistant and one network, under `/how-to`, `/answers` and `/mcp`. Two how-tos share 12%: each has its own worked session, "the one gotcha" and how to read the result. Its `/answers` pages are titled as the questions people search (`/answers/can-chatgpt-post-to-linkedin`) and share 38% to 46%.
  - A few guides: Metricool's 6 blog posts; Post Bridge's 1 page.

### Developer tools with MCP servers (7)

[Linear](https://linear.app/docs/mcp), [Resend](https://resend.com), [Stripe](https://docs.stripe.com/mcp), [Supabase](https://supabase.com/docs/guides/ai-tools/mcp), [Notion](https://developers.notion.com/guides/mcp/overview), [Sentry](https://mcp.sentry.dev/) and [Vercel](https://vercel.com/docs/agent-resources/vercel-mcp). Home: 1 of 7 has its own block with the address to copy and links per client (Resend, 6th of 16 blocks); Notion and Sentry name assistants in the hero or a feature block; Linear, Vercel and Stripe give one card, line or sentence; Supabase only customer quotes. Docs: all 7 keep one MCP docs entry with a heading per client; 4 on the same domain. Pages per client: Resend and Linear (4 each). A limits page: Notion only. "Last updated": Vercel only. No client x feature grid found.

### Connector directories: what a listing asks for

- Anthropic ([submission](https://claude.com/docs/connectors/building/submission), [review criteria](https://claude.com/docs/connectors/building/review-criteria), [Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)): a documentation URL is a listing field, public by the publish date ("a blog post or help-center article is sufficient"); the policy asks developers to document how the software works, its purpose, and how users can troubleshoot; at least three working example prompts; a privacy policy URL; a support contact; a test account.
- OpenAI ([submission](https://developers.openai.com/plugins/deploy/submission), [guidelines](https://developers.openai.com/plugins/plugin-guidelines), now titled for plugins): website, support, privacy policy and terms URLs are required; no documentation URL; five positive and three negative test cases; a demo video; a test account that works without codes.

### Integration directories with pair pages

Zapier (`/apps/{a}/integrations/{b}`), n8n (`/integrations/{a}/and/{b}`), Composio (`/toolkits/{toolkit}/framework/{client}`) and Pipedream (`/apps/{a}/integrations/{b}`) all run pair templates. Two pairs on one site share 43% to 81% of sentences. A pair page against its single app's page: Zapier 69%, Composio 46%, Pipedream 29%, n8n 27%. What a pair adds: both apps' actions together, templates that use both, a pair FAQ (Zapier), one client's install commands (Composio). None has every pair: `zapier.com/apps/claude/integrations/bluesky` (Claude's name there is `anthropic-claude`), `n8n.io/integrations/claude/and/bluesky/`, `composio.dev/toolkits/bluesky` and `pipedream.com/apps/claude/integrations/linkedin` returned 404.

## 6. A pair page written from the 2 Dec template

"Post to Bluesky from Claude Code", written line by line as the 2 Dec kit lays a pair page out (title, the Approvals picture, a link to each parent's steps, the network's limits, prompts and questions for the pair), with each line marked by where its fact already lives. This is our own mock-up, not a measurement; the canvas ("Pairs D") shows it line by line:

| Where the line's fact already is | Lines |
| --- | --- |
| The network page (`/networks/bluesky`) | 6 |
| The assistant page, or every pair page | 8 |
| Every Bluesky pair page | 2 |
| Only this pair: its title and its test date | 2 |

Of 18 lines, 2 belong to the pair. The four 9 Dec tests ran the same way on one Bluesky account (a draft scheduled, then unscheduled, nothing posted), so no test found a step, limit or failure that only one pair shows. A pair page written this way leans on its parents' facts. Postiz's template pages share only 9% with their agent page and 2% with their network page, because each carries that network's settings and limits written as commands for that agent; Builtiz's network pages already hold each network's limits. A page written by hand from a test of its own (two of OpenTweet's how-tos share 12%) has a worked session and a gotcha that no other page carries.
