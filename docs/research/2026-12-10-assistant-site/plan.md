# AI assistants on the site: plan

As of 15 Dec 2026 (research read 10 Dec). Decided: on 10 Dec the founder answered the three questions in `questions.md` with A, A and B, recorded as the Register rows 10 Dec, 15 (Home), 16 (Docs) and 17 (assistant and network). Written from `study.md`. The wireframes are on the design canvas, a private artifact whose address is in the build session's hand-over note. The build runs as its own session, the week of 28 Dec (Task Board card Launch 7). Home's assistant rows were built on 13 Dec (#141, Register 13 Dec, 3), after these answers; what is left of Home is below.

## What to build, in order

Two pull requests in the build (Task Board card Launch 7) and a small one after the LinkedIn tests, each with its own preview shown to the founder before merge (`docs/site-guide.md`, "Previews before code").

### 1. The network-page sections, what is left of Home, and the searched questions (about 1 day)

- **Home (10 Dec, 15):** the section after "Where Builtiz posts" is built (13 Dec, #141, Register 13 Dec, 3): one row per shown assistant in the networks' rows (`AssistantLogo`, name, "Connect {name} in {n} steps", a link to its page) and "All assistants". Left from 10 Dec, 15:
  - The address to copy, when sign-ups open (the week of 1 Feb, Register 10 Dec, 12): the Settings address and its Copy join the section (about 1 hour).
  - The real Approvals picture beside the rows (`approvals-{id}.webp` of the first shown assistant, from the capture job). 13 Dec, 3 does not name it, so the build session asks the coordinator whether it still stands before adding it. With it, Home goes from 3 picture screens to 4 (the cap is 5).
  - Any words added to Home are written for Home. If they repeat `ASSISTANTS_WORDS` and the rows, the overlap check may find more than half of `/assistants` inside Home, since `/assistants` is a short page. Run the check on the pair before choosing the words.
- **Network pages (10 Dec, 17):** a section "From your AI assistant" before Questions on each network page that an assistant was tested with in the last 90 days: one line, one row per tested assistant, "All AI assistants". Today that is Bluesky's page only.
- **Assistant pages:** one line in "What {name} needs": the networks it was tested with, each linked, and the date.
- **Data:** add `testedNetworks` to each entry of `ASSISTANTS` (`lib/site-assistants.ts`), each with its own test date; the name is the one `docs/site-guide.md` already uses. Each assistant's latest test fills it: on 15 Dec `lastTested` reads 10 to 12 Dec. The build session confirms which network each of those tests used (the 9 and 10 Dec runs used Bluesky) and takes its date.
- **Tests:** a section only on a network with a tested assistant; none after 90 days; the rows follow `shownAssistants()`; the overlap check over Home, `/assistants` and the network pages.

### 2. Docs (10 Dec, 16; about 2 days)

- `/docs` (a short index, since `/docs` is the bar's address; the plan's own addition) and `/docs/assistants`, one page with a heading per topic and a contents list:
  - **How it works:** the connection, the Allow screen's two choices in its own words, what each permits, sign-in and disconnecting, and the limits Builtiz enforces.
  - **Set up:** one line per tested assistant, linking to its steps on its own page.
  - **Tools:** the 13 tools, grouped as the Allow screen groups them, each with what it does, what the assistant sends and the choice it needs.
  - **When something fails:** Builtiz's own answers from `docs/ui-copy.md`, each with what to do.
  - It splits into pages (`/docs/assistants/tools` and so on) only when the command-line tool or the self-host guide joins, or (the plan's own addition) when the page grows past the site's length rule.
- **Facts come from code, never retyped:** the tools' titles and inputs from the MCP server's definitions, the limits from the API's constants. A test fails when a tool has no row. If the web app cannot import them from `apps/api`, move the definitions the two share into `packages/contracts` (a code change the docs pull request names).
- Pages are built from data in TSX, like the other site pages, so no Markdown or MDX library is added (`docs/site-guide.md` left that choice to this pull request).
- Each assistant's page keeps its steps and its own failures, and links to the docs. This changes the Docs template in `docs/site-guide.md`: there, docs were also to hold the connect steps.

### 3. Searched questions answered on the pages that exist (10 Dec, 17; inside pull request 1's day)

- **In pull request 1, from the latest Bluesky tests:** Claude's and ChatGPT's pages answer "Can Claude post to social media for me?" and "Can ChatGPT post to social media for me?" in their Questions: yes, through Builtiz, with what was tested and when.
- **The LinkedIn tests, by the founder:** Claude and ChatGPT, each with LinkedIn, the way the 9 Dec tests ran (a draft, scheduled, then unscheduled; nothing posted). Each test notes what was asked, what the assistant did, the draft's words, LinkedIn's version, and anything seen only on that pair. The prompt goes in the notes folder, as the 10 Dec re-check prompts did.
- **Then:** LinkedIn's page gets its "From your AI assistant" section, and LinkedIn's page and the two assistant pages answer "Can Claude post to LinkedIn?" and "Can ChatGPT post to LinkedIn?", each with its test date. An answer lapses with its test, after 90 days.
- **No pair pages (10 Dec, 17).** A pair page waits for search volumes (signing in to the Ahrefs connector gives them). If volumes, or a test that finds something only one pair shows, make the case for one, it goes back to the founder as a new question; this research points to a guide written by hand from its own test (`questions.md`, option C), not the 2 Dec template. `docs/site-guide.md`'s assistant x network section says so, in place of the template filled from data, and its other mentions of pair pages (the page list, the network and assistant templates, the new-assistant checklist) follow.

## Against the current order of work

`docs/PROGRESS.md` sets the order: billing with the pricing page, then sign-ups, then launch, with public pages run alongside. This work runs the week of 28 Dec (Task Board card Launch 7). It adds about 3 days to the public-page track: about 1 for the network-page sections, the searched questions and what is left of Home, and about 2 for docs. The LinkedIn answers follow the two LinkedIn tests, within an hour of them. Billing's order does not move.

## Connected pieces each answer brings

The founder's 10 Dec go-ahead covers the home page, docs and assistant x network pages. These are the pieces they touch:

| Piece | Home (10 Dec, 15) | Docs (10 Dec, 16) | Assistant and network (10 Dec, 17) |
| --- | --- | --- | --- |
| Home page | Rows built 13 Dec; left: the address to copy when sign-ups open, and the Approvals picture if it stands | | |
| Network pages | | | The "From your AI assistant" section; on LinkedIn's, the searched questions after its tests |
| Assistant pages | | A link to the docs | The tested-networks line; the searched questions |
| Bar | | Docs takes its place (10 Dec, 1), the fourth after Networks, AI assistants and Pricing; the phone row of the bar's links, built, must fit four at 320 px | |
| Footer, sitemap, structured data | | Docs in the footer's Builtiz group and the sitemap; TechArticle and BreadcrumbList | The new questions in each page's FAQ data, if the page carries it |
| Copy rules | Words checked under Home's rules | A new key `site.docs.page` in `docs/ui-copy.md` and `pnpm check:copy`, where tool names and MCP may be said | Under the keys the pages already have |
| `docs/site-guide.md` | Home's sections | The Docs template (steps stay on assistant pages) | The assistant x network section: answers first, a hand-written guide only when volumes or a test call for one |
| `apps/web/PRODUCT.md`, `README.md`, `lib/site-claims.ts` | | Say docs exist | |
| Claude's connector directory form | | Its documentation address: `/docs/assistants` (or an assistant's own page) | |
| A test prompt for the founder | | | Claude and ChatGPT with LinkedIn |
| MCP server | No change | No change | No change |

## Risks

- **Search evidence is thin:** autocomplete shows that people type a phrase, not how many do. The search tool's results are not Google's order. Whether rivals' pair pages bring traffic, or are indexed, was not checked.
- **Logos on Home:** the makers' logos have been on the most-seen page since 13 Dec (#141, Home's assistant rows); they come out if either company asks.
- **Until sign-ups open, Home's assistant rows (built 13 Dec, #141) lead to steps no visitor can finish**, as the assistant and network pages do.
- **The overlap check is not built as a script yet** (`scripts/check-pages.mjs`); tests check it from data.
- **Re-tests:** every shown answer needs its test every 90 days, or it hides itself. The two LinkedIn answers add two tests a quarter to the founder's hands.
