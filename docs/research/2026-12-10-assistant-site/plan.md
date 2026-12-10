# AI assistants on the site: plan

As of 10 Dec 2026. Written from `study.md`; the choices wait on the founder's answers in `questions.md`. The wireframes are on the design canvas (a private artifact, linked from the Register row). This plan assumes the recommended option of each question; a different answer changes the part it names.

## What to build, in order

Three pull requests, each with its own preview shown to the founder before merge (`docs/site-guide.md`, "Previews before code").

### 1. Home section and the network-page sections (about 1 day)

- **Home (Question 1, A):** one new screen after "Where Builtiz posts", before the Calendar, drawn only while `shownAssistants()` is not empty. A heading and one line, one row per shown assistant (`AssistantLogo`, name, "Last tested {date}", a link to its page), "All assistants", and the real Approvals picture the capture job already takes (`approvals-{id}.webp` of the first shown assistant). No command to copy. Home goes from 3 picture screens to 4 (the cap is 5).
  - Write the home section's words for Home. If they repeat `ASSISTANTS_WORDS` and the rows, the overlap check may find more than half of `/assistants` inside Home, since `/assistants` is a short page. Run the check on the pair before choosing the words.
- **Network pages (Question 3, part A):** a section "From your AI assistant" before Questions on each network page that an assistant was tested with in the last 90 days: one line, one row per tested assistant, "All AI assistants". Today that is Bluesky's page only.
- **Assistant pages:** one line in "What {name} needs": the networks it was tested with, each linked, and the date.
- **Data:** add `testedNetworks` to each entry of `ASSISTANTS` (`lib/site-assistants.ts`), each with its own test date; the name is the one `docs/site-guide.md` already uses. The 9 Dec tests fill it with `bluesky` for all four.
- **Tests:** a section only on a network with a tested assistant; none after 90 days; the rows follow `shownAssistants()`; the overlap check over Home, `/assistants` and the network pages.

### 2. Docs (Question 2, A; about 2 days)

- `/docs` (a short index), and three pages:
  - **How it works** (`/docs/assistants`): the connection, the Allow screen's two choices in its own words, what each allows, sign-in and disconnecting, and the limits Builtiz enforces.
  - **Tools** (`/docs/assistants/tools`): the 13 tools, grouped as the Allow screen groups them, each with what it does, what the assistant sends and the choice it needs.
  - **When something fails** (`/docs/assistants/troubleshooting`): Builtiz's own answers from `docs/ui-copy.md`, each with what to do.
- **Facts come from code, never retyped:** the tools' titles and inputs from the MCP server's definitions, the limits from the API's constants. A test fails when a tool has no row. If the web app cannot import them from `apps/api`, move the definitions the two share into `packages/contracts` (a code change the docs pull request names).
- Pages are built from data in TSX, like the other site pages, so no Markdown or MDX library is added (`docs/site-guide.md` left that choice to this pull request).
- Each assistant's page keeps its steps and its own failures, and links to the docs. This changes the Docs template in `docs/site-guide.md`: there, docs were also to hold the connect steps.

### 3. LinkedIn guides (Question 3, part B; about 2 days, after the LinkedIn tests)

- **The tests first, by the founder:** Claude, ChatGPT, Claude Code and Codex, each with LinkedIn, the way the 9 Dec tests ran (a draft, scheduled, then unscheduled; nothing posted). About 15 minutes each. Each test notes what was asked, what the assistant did, the draft's words, LinkedIn's version, and anything seen only on that pair. The prompt goes in the notes folder, as the 10 Dec re-check prompts did.
- **Then one page per tested pair,** written by hand at `/assistants/{assistant}/linkedin`: the searched question answered first, the test date, the Approvals picture of that test's draft with its LinkedIn version (the capture job retakes it), what happened in the test, the one thing the test found, links to both parents' steps, and two or three questions for the pair.
- **The gate, in code and in the site guide:** a pair page exists only when Google suggests the pair or its question, and its own test, within 90 days, found something to tell. No test, no page.
- **Next pairs by search:** Claude and ChatGPT with X, then Claude with Discord. No Bluesky or Mastodon pair page until people search for one.
- This rewrites the assistant x network template in `docs/site-guide.md`, which was a template filled from data, starting with Bluesky, Mastodon and Threads (decided 2 Dec).

## Against the current order of work

`docs/PROGRESS.md` sets the order: billing with the pricing page, then sign-ups, then launch, with public pages run alongside. These three add about 3 days to the public-page track now (pull requests 1 and 2), and about 2 more once the LinkedIn tests are done. Billing's order does not move.

## Connected pieces each answer brings

The founder's 10 Dec go-ahead covers the home page, docs and assistant x network pages. These are the pieces they touch:

| Piece | Home A | Docs A | Pairs B |
| --- | --- | --- | --- |
| Home page | The new screen | | |
| Network pages | | | The new section |
| Assistant pages | | A link to the docs | The tested-networks line; links to their pair pages |
| Bar | | Docs joins it (after Pricing once that ships); the phone row (another session) must fit it at 320 px | |
| Footer, sitemap, structured data | | Docs in the footer's Builtiz group; TechArticle and BreadcrumbList | Pair pages in the sitemap; BreadcrumbList |
| Copy rules | Words checked under Home's rules | A new key `site.docs.page` in `docs/ui-copy.md` and `pnpm check:copy`, where tool names and MCP may be said | Pair pages under `site.assistants.page` |
| Capture job | | | The Approvals picture of each pair's LinkedIn draft |
| `docs/site-guide.md` | Home's sections | The Docs template (steps stay on assistant pages) | The pair template and its gate |
| `apps/web/PRODUCT.md`, `README.md`, `lib/site-claims.ts` | | Say docs exist | |
| Claude's connector directory form | | Its documentation address: `/docs/assistants` | |
| MCP server | No change | No change | No change |

## Risks

- **Search evidence is thin:** autocomplete shows that people type a phrase, not how many do. The search tool's results are not Google's order. Whether rivals' pair pages bring traffic, or are indexed, was not checked.
- **Logos on Home:** the makers' logos move onto the most-seen page. The risk was accepted on 10 Dec: they come out if either company asks.
- **The overlap check is not built as a script yet** (`scripts/check-pages.mjs`); tests check it from data. Pair pages lean on it most.
- **Re-tests:** every shown pair needs a test every 90 days, or it hides itself. Four LinkedIn pairs add four tests a quarter to the founder's hands.
