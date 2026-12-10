# AI assistants on the site: questions for the founder

As of 10 Dec 2026. Three questions, one per piece. Each answer becomes its own Register row before anything is built on it. The facts and their sources are in `study.md`, what each answer builds is in `plan.md`, and the wireframes are on the design canvas, one canvas page per question.

## 1. Home: how do the tested assistants show on the home page?

**Why it needs the founder:** it changes the home page, the most-seen page, and two parts of the 9 Dec home decision: it would show now rather than at launch, and without a command to copy.

**Found:**

- 4 of 8 rival schedulers give assistants a block on their home page. Buffer's sits after its networks section and links to both its MCP page and its docs. Postiz and OpenTweet make assistants their headline. Hypefury, Metricool and Post Bridge only mention them small. All were read 10 Dec 2026 (`study.md` §5).
- Every rival that shows the moment of asking draws it: a chat built in HTML (Buffer, OpenTweet) or a designed picture (Postiz). None shows a real capture. Our never-list rules out a drawn chat, and the 7 Dec decision allows captures of Builtiz's own screens only.
- Of 10 sections on Mobbin naming AI assistants, 2 put each logo beside its name and 5 offer something to copy (`study.md` §3).
- Home has 3 picture screens; the 9 Dec skim test caps it at 5.

**Options:**

- **A. One screen: the four assistants as rows, beside the real Approvals picture,** after "Where Builtiz posts", shown while an assistant is tested.
  - Pros: shows what the assistant does in Builtiz, a draft waiting for your yes, with a real picture. One press to each assistant's steps.
  - Cons: one more screen on a phone. The makers' logos reach the most-seen page.
  - Cost: about half a day.
- **B. No new screen:** one line of the four under "Where Builtiz posts", and a question "Can I draft posts from my AI assistant?".
  - Pros: no new picture, and Home stays as short as it is.
  - Cons: nothing shows what the assistant does; a skimmer may miss it.
  - Cost: about 2 hours.
- **C. A real capture of an assistant drafting** (Claude Code's terminal), then the Approvals picture.
  - Pros: shows the asking moment for real, which no rival does.
  - Cons: reverses 7 Dec (only Builtiz's own screens). It shows another company's app, which can change, and needs a retake whenever it does.
  - Cost: about 1 day, plus retakes.

**Recommendation: A, now.** It is the 9 Dec "assistant screen" with its picture, shown while an assistant is tested, as the network pages already show their steps before sign-ups open. It has no command to copy: the four have four different steps, and a visitor cannot connect until sign-ups open. **What would change it:** if Home must not change before launch, then A at launch.

**Confidence: 75%.**

## 2. Docs: what do docs hold, and how are they split?

**Why it needs the founder:** docs become a new place in the bar. Their shape also changes the Docs template in `docs/site-guide.md`, where docs were to hold the connect steps.

**Found:**

- 5 rival schedulers' docs were read (Buffer, Postiz, OpenTweet, Post Bridge, Typefully), 10 Dec 2026:
  - All 5 give setup per client. 4 do it on one page with a heading per client; Buffer gives each client its own page.
  - 3 list every tool with its inputs.
  - 1 states its limits; 2 have a troubleshooting section.
  - None says what each permission allows (`study.md` §5).
- 7 developer tools each keep one MCP docs entry (`study.md` §5).
- Claude's connector directory asks for a documentation address. Its policy asks that the docs say how the software works, its purpose, and how to troubleshoot. ChatGPT's directory asks for support, privacy and terms addresses only.
- What the public pages do not show today: the 13 tools and their inputs, what each Allow choice permits, the limits Builtiz enforces, and Builtiz's own answers when something fails. Each assistant's steps and the failures seen in its test are already on its page (`study.md` §2).

**Options:**

- **A. Docs by topic, one set for every assistant:** `/docs/assistants` (how it works), `/docs/assistants/tools`, and `/docs/assistants/troubleshooting`. The steps stay on each assistant's page.
  - Pros: each fact lives once, so the overlap check passes. One address for the directory form. It grows into the command-line tool and the self-host guide.
  - Cons: a person reads two pages, the assistant's for the steps and the docs for the rest.
  - Cost: about 2 days.
- **B. One docs page per assistant,** as Buffer does.
  - Pros: one page holds everything for one assistant.
  - Cons: the tools and limits repeat on four pages, so the overlap check fails. The steps would then repeat the assistant page, or move off it, leaving the assistant page thin.
  - Cost: about 3 days.
- **C. No Docs area yet:** one page of tools and limits under `/assistants`.
  - Pros: no new bar place. About 1 day.
  - Cons: the directory's docs address is a page of the assistants list, troubleshooting stays spread over four assistant pages, and the command-line tool's docs have no place next.

**Recommendation: A.** It holds what rivals' docs hold and what none of them say (what each choice allows, the limits, Builtiz's own answers). Each fact lives in one place, and it gives the directory one address. **What would change it:** if docs must hold the connect steps too, as `site-guide.md` now says, then B with the steps moved off the assistant pages.

**Confidence: 70%.**

## 3. Assistant x network pages: build them, and which?

**Why it needs the founder:** it reverses the 2 Dec plan, which was a page for every tested pair from one template, starting with Bluesky, Mastodon and Threads. It also asks for his time: one test per pair on the real apps, again every 90 days.

**Found:**

- **The tested pairs are the unsearched ones.**
  - Google suggests no phrase pairing an assistant with Bluesky or Mastodon.
  - LinkedIn has 13 posting phrases, among them "can claude post to linkedin", "can chatgpt post to linkedin" and "claude code linkedin post". X has 2 ("can claude post to x"), Discord 1.
  - 31 of 32 "post to {network} from {assistant}" phrases returned nothing (Google and Bing autocomplete, 202 phrases, 10 Dec 2026, `study.md` §4).
  - Autocomplete shows that people type a phrase, not how many do. No volumes were available.
- **Rivals:**
  - Postiz runs 225 template pair pages, with gaps.
  - OpenTweet has 22 written by hand. Each has its own worked session and "the one gotcha", and two of them share 12% of their sentences.
  - Buffer, Typefully, Hypefury and Publer have none (`study.md` §5).
- **Google:** pages made to rank for similar searches, leading people to in-between pages, are "doorway abuse" (spam policies, updated 23 Nov 2026). First-hand use of the product is a good sign (helpful content, updated 5 Oct 2026).
- **Our 2 Dec template:** a pair page written from it holds 2 of 18 lines of its own, its title and its test date. All four 9 Dec tests ran the same way on Bluesky, so none found anything that only one pair shows (`study.md` §6).

**Options:**

- **A. No pair pages.** Each network page gets a section naming the assistants tested with it, and each assistant page names its tested networks.
  - Pros: no doorway risk, and about half a day.
  - Cons: today only Bluesky's page gets the section. The searched questions stay with rivals.
- **B. A, plus a guide written by hand for each pair people search, after its own test:** the four LinkedIn pairs first, then Claude and ChatGPT with X, then Claude with Discord. Each guide answers the searched question and tells its own test: what was asked, what the assistant did, the draft, and the one thing that test found. No test, no page.
  - Pros: answers searches that exist, with first-hand facts no other page carries.
  - Cons: each page needs a test of its own.
  - Cost:
    - Four LinkedIn tests by the founder, about 15 minutes each, then one test per pair every 90 days.
    - About half a day to write each guide.
    - About 2.5 days in all with A.
- **C. The 2 Dec plan:** a page for every tested pair, from one template.
  - Pros: a page titled for each pair, and the least writing.
  - Cons: 2 of 18 lines are its own, and padding them is not allowed. The first pairs are ones nobody searches. It is closest to what Google calls doorway pages.
  - Cost: about 1 day, then one test per pair every 90 days, 24 pairs in time.

**Recommendation: B, in two steps.** A's sections ship with the home section. LinkedIn is the next network the four are tested with, and its four guides follow those tests. Searches exist for LinkedIn, not for the pairs already tested, and a guide written from its own test is what makes a pair page more than its two parents. **What would change it:**

- If the founder has no time for the tests, then A alone.
- If the LinkedIn tests find nothing to tell for a pair, that pair gets no page.

**Confidence: 60%.** The search data shows phrases, not volumes, and no rival's traffic was checked.
