# AI assistants on the site: questions for the founder

As of 10 Dec 2026. **Answered 10 Dec: A, A, B** (the founder: "4: A A B"), recorded as the Register rows 10 Dec, 15, 16 and 17; `plan.md` follows them. Three questions, one per piece, each answered with one letter. Here, "launch" means the day sign-ups open (the week of 1 Feb 2027, Register 10 Dec, 12). Home's assistant rows were built on 13 Dec (Register 13 Dec, 3), after these answers. The facts and their sources are in `study.md`, what each answer builds is in `plan.md`, and the wireframes are on the design canvas, one canvas page per question.

## 1. Home: how, and from when, do the tested assistants show on the home page?

**Why it needs the founder:** it changes the most-seen page, and options A and C change the 9 Dec home decision ("at launch, with the Approvals picture and the command to copy").

**Found:**

- Among 8 rival schedulers (read 10 Dec 2026, `study.md` §5):
  - Buffer, the closest to Builtiz, gives assistants one section after its networks section, linking to its MCP page and its docs.
  - Postiz and OpenTweet are built around agents and make them their headline.
  - Typefully has one card in a grid.
  - Post Bridge, Hypefury and Metricool keep it to a line, the bar or the footer; nothing was found on Publer's.
- Where a rival shows the moment of asking, it is drawn: a chat built in HTML (Buffer, OpenTweet) or a designed picture (Postiz). No real capture was found. Our never-list rules out the drawn chat, and the 7 Dec decision allows only captures of Builtiz's own screens. (15 Dec: the assistant pages show real chats from the walks, in "Try it" (`ChatPicture`): ChatGPT's since 10 Dec, Claude's and Claude Code's since 12 Dec (Register 10 Dec, 10 and 13 Dec, 2).)
- On Mobbin, 5 of 10 sections naming AI assistants offer something to copy, an address, a command or a prompt. None of the 10 could be confirmed as a home-page section (`study.md` §3).
- The address to copy is the same for every assistant, but it opens a sign-in that only works once sign-ups are open.
- Home has 3 picture screens; the 9 Dec skim test caps it at 5 (9 Dec site canvas).

**Options:**

- **A. Now: one screen with the tested assistants as rows, beside the real Approvals picture,** after "Where Builtiz posts"; the address to copy joins it when sign-ups open.
  - Pros: shows now what the assistant does in Builtiz (a draft waiting for your yes), as the assistant and network pages already show their steps before launch.
  - Cons: until launch, it leads to steps no visitor can finish. The makers' logos reach the most-seen page, and they come out if either company asks (10 Dec). The screen disappears if a 90-day test lapses.
  - Cost: about half a day, and about 1 hour at launch.
- **B. At launch, as 9 Dec decided:** the same screen, with the address to copy, from the day sign-ups open.
  - Pros: every press leads somewhere a visitor can use. Nothing on Home changes before launch.
  - Cons: until launch, Home does not say that assistants work with Builtiz.
  - Cost: the same, done at launch.
- **C. Now a line, the screen at launch:** one line of the tested assistants under "Where Builtiz posts" and a question, "Can I draft posts from my AI assistant?"; A's screen at launch.
  - Pros: Home says it now without a new picture.
  - Cons: two changes instead of one, and a skimmer may miss the line.
  - Cost: about 2 hours now, and half a day at launch.
- **D. A real capture of an assistant drafting** (Claude Code in its terminal), then the Approvals picture.
  - Pros: shows the asking moment for real, which no rival was found doing.
  - Cons: reverses 7 Dec. It shows another company's app, and needs a retake each time that app changes. (15 Dec: the assistant pages show real chats from the walks, in "Try it" (`ChatPicture`): ChatGPT's since 10 Dec, Claude's and Claude Code's since 12 Dec (Register 10 Dec, 10 and 13 Dec, 2), so on Home it would no longer be the site's first.)
  - Cost: about 1 day, plus retakes.

**Recommendation: A.** The assistant pages are already live and open to search. A home screen that leads to them is consistent with the rest of the site, which shows connect steps before sign-ups open. The copy waits for launch, when it works. **What would change it:** if Home should not change before launch, B.

**Confidence: 65%.** No evidence speaks to timing; this is a judgement.

## 2. Docs: one set for every assistant, one per assistant, or none yet?

**Why it needs the founder:** docs become a new place in the bar (decided 10 Dec, once docs exist). Option A also changes the Docs template in `docs/site-guide.md`, which puts the connect steps in docs.

**Found:**

- 5 rival schedulers' docs were read (Buffer, Postiz, OpenTweet, Post Bridge, Typefully), 10 Dec 2026 (`study.md` §5):
  - All 5 give setup per client: 4 on one page with a heading per client, Buffer on a page per client.
  - Postiz splits its docs by topic: introduction, setup, tools, examples.
  - 3 list every tool with its inputs.
  - 1 states its limits; 2 have a troubleshooting section.
  - None lists what each permission level allows. Buffer says the connection covers the whole account; Postiz names two scopes without explaining them.
- 7 developer tools each keep one MCP docs entry with a heading per client.
- Claude's connector directory asks for a documentation address with "clear setup and usage instructions", and says "a blog post or help-center article is sufficient"; its policy adds how it works and how to troubleshoot. Each assistant page already holds the steps, the prompts and the failures seen in its test. ChatGPT's directory asks for website, support, privacy and terms addresses, and no docs address.
- What no public page shows today: the 13 tools and their inputs, what each Allow choice permits, the limits Builtiz enforces, and Builtiz's own answers when something fails (`study.md` §2).

**Options:**

- **A. One set of docs for every assistant:** how it works (what each Allow choice permits, sign-in, the limits), every tool with its inputs, and when something fails, with a link to each assistant's steps. It starts as one page at `/docs/assistants` with a heading per topic, and splits into pages as the command-line tool and the self-host guide join.
  - Pros: each fact lives once, so the overlap check passes. It says what rivals' docs leave out.
  - Cons: the steps stay on each assistant's page, so a person reads two pages.
  - Cost: about 2 days.
- **B. A docs page per assistant, steps included,** as Buffer does.
  - Pros: one page holds everything for one assistant.
  - Cons: the tools and limits repeat on four pages, which fails the overlap check. The steps then repeat the assistant page or move off it.
  - Cost: about 3 days.
- **C. No docs area yet:** one page of tools and limits under `/assistants`.
  - Pros: no new bar place.
  - Cons: the command-line tool's docs have no place next, and troubleshooting stays spread over the assistant pages.
  - Cost: about 1 day.

**Recommendation: A.** It adds what no public page holds today, with each fact in one place. It follows what rivals do for setup by linking each assistant's own steps. **What would change it:** if the founder wants docs to hold the steps too, as `site-guide.md` says now, then A with a heading per assistant that repeats its steps. The overlap check then decides whether those steps leave the assistant pages.

**Confidence: 65%.**

## 3. Assistant x network: pages per pair, or answers on the pages that exist?

**Why it needs the founder:** it replaces the 2 Dec plan (a page for every tested pair from one template, starting with Bluesky, Mastodon and Threads). It also asks for his time: each pair shown needs his test on the real apps, again every 90 days.

**Found (`study.md` §4 to §6):**

- **People search assistants with LinkedIn, not with the networks tested.**
  - Google suggests no Bluesky or Mastodon pairing with a posting or integration word; only bare pairs such as "bluesky claude code".
  - Explicit questions exist for Claude and ChatGPT: "can claude post to linkedin" (and "... for me"), "can chatgpt post to linkedin", "can claude post to x", "can claude post to discord".
  - For Claude Code and Codex there are only "claude code linkedin post" and "codex linkedin automation".
  - With no network named, Google suggests 25 posting phrases, such as "can claude post to social media" and "can claude schedule social media posts", against LinkedIn's 13.
  - On Google, 31 of 32 "post to {network} from {assistant}" phrases returned nothing.
  - Autocomplete shows that people type a phrase, not how many do; no volumes were available.
- **What ranks:** for 4 assistant x network searches, 11 of 32 results were scheduler pages for that one pair, and 10 were Zapier-type pages (the search tool's order, not Google's).
- **Rivals:**
  - Postiz's sitemap lists 225 template pair addresses (9 agents x 25 networks), some of which answer 404. Each page holds that network's settings and limits written as commands for that agent, and shares 9% with its agent page and 2% with its network page.
  - OpenTweet has 22 pair pages: two of its hand-written how-tos share 12% of their sentences, and its `/answers` pages, titled as searched questions, share 38% to 46%.
  - Metricool has 6 blog guides and Post Bridge 1.
  - Buffer, Typefully, Hypefury and Publer have none.
- **Google:**
  - Its spam policies (updated 23 Nov 2026) call pages made to rank for similar searches and funnel people onward "doorway abuse".
  - Its helpful-content page (updated 5 Oct 2026) asks first whether content is made mainly to draw visits from search engines, and counts first-hand use of the product as a good sign.
- **Our 2 Dec template:** in our own mock-up, a pair page written from it holds 2 of 18 lines of its own, its title and test date. Builtiz's network pages already hold each network's limits, the part Postiz writes on its pair pages. The four 9 Dec tests ran the same way on Bluesky.

**Options:**

- **A. No pair pages.** Each network page gets a section naming the assistants tested with it, and each assistant page names its tested networks.
  - Pros: no doorway risk.
  - Cons: only Bluesky's page gets the section today, and the searched questions go unanswered.
  - Cost: about half a day.
- **B. A, plus the searched questions answered on the pages that exist.**
  - Claude's and ChatGPT's pages answer "Can Claude post to social media for me?" now, from the Bluesky test.
  - The founder tests Claude and ChatGPT with LinkedIn. Then LinkedIn's page and theirs answer "Can Claude post to LinkedIn?" and "Can ChatGPT post to LinkedIn?".
  - Pair pages wait until search volumes show the questions are worth a page of their own.
  - Pros: answers the questions people type, with first-hand facts and no new pages.
  - Cons: a question inside a page may rank below a page titled for it.
  - Cost: about 1 day, and two tests by the founder, then again every 90 days.
- **C. A, plus a guide written by hand for each pair with an explicit searched question, after its own test.** Claude and ChatGPT with LinkedIn first, then with X. Each guide answers the question, then tells its own test: what was asked, what the assistant did, the draft, and what the test found. No test, no page.
  - Pros: a page titled for the search, with facts no other page carries.
  - Cons: each guide needs its own test, again every 90 days.
  - Cost: about half a day per guide after the test; about 1.5 days for the LinkedIn pair with A.
- **D. The 2 Dec plan:** a page for every tested pair from the template.
  - Pros: least writing.
  - Cons: our mock-up holds 2 of 18 lines of its own, and padding is not allowed. The first pairs are the unsearched ones. It is closest to Google's doorway examples.
  - Cost: about 1 day, then one test per pair every 90 days.

**Recommendation: B.** The searches exist for Claude and ChatGPT with LinkedIn, and for "social media" with no network. The pages that exist can answer them honestly, once a test backs each answer. Whether a pair earns a page of its own is better judged with volumes than with suggestions. **What would change it:**

- Volumes showing "can claude post to linkedin" is searched often would make it C, for that pair. Signing in to the Ahrefs connector, a few minutes of the founder's, would show them.
- If the LinkedIn tests find something only that pair shows, also C, for that pair.

**Confidence: 65%.** It rests on suggestions, not volumes, and no rival's traffic was checked.
