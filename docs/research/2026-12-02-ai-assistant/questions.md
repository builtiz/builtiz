# AI assistant connection: questions for Chintan

As of 2 Dec 2026. One batch, asked once, through the coordinator. Each answer becomes its own Decision Register row before anything is built on it. Sources are in `study.md`.

## 1. What counts as your yes in the chat?

**Why it needs you.** It decides whether the promise "Builtiz never posts without your yes, in Builtiz or in your assistant" is true on every assistant, and it changes the build by about 1.5 days.

**What the research found.**
- Builtiz cannot see the chat. It sees only tool calls. A model can call "schedule" without asking, or after text in a draft told it to.
- Every host lets the person turn its own "ask before this tool" prompt off ("Always allow"). Claude, ChatGPT, Codex, Grok Build, VS Code and Antigravity all have such a setting.
- Two yeses the model cannot fake exist. Builtiz's own card (MCP Apps) has a button the model cannot press, on Claude web and desktop, ChatGPT, Grok Build, VS Code (experimental) and Antigravity's app. The host's own form (elicitation) works in Claude Code, VS Code and Grok Build.
- Neither exists in Codex or Antigravity's command line. Claude's directory says Community listings get no app entry points; whether the card still shows in a chat is not known until tested.

**Options.**
- **A. Card or form where the host has one; otherwise a Builtiz link.** Where neither exists, the post waits with its time, and the answer gives the one link that approves it on the phone. Pros: the promise is true everywhere, and the model alone never posts. Cons: one extra tap on Codex and the command lines. Cost: about 1.5 days.
- **B. The host's own prompt counts as the yes.** Mark the posting tools "destructive" so hosts ask. Pros: simplest, and what Buffer and Typefully do. Cons: "Always allow" turns it off, so the promise would not be strictly true. The cap, allowed accounts and email Undo still limit harm. Cost: 0.5 days.
- **C. Card where possible, host prompt elsewhere.** Pros: smooth on Claude and ChatGPT. Cons: the promise depends on the person's host setting in Codex, Claude Code and VS Code, where most builders work.

**Recommendation: A.** It is the only option where a model alone never posts, and the extra tap falls on people already in a terminal. What would change it: if testing shows the card does not render for an unlisted connector in Claude, A still holds, but more people see the link.

**Confidence:** 75%.

## 2. Which address do people paste?

**Why it needs you.** People paste it into assistants and it is printed on every page and listing, so it can never change. A new host also needs a DNS record and a Vercel domain, which are your hands.

**What the research found.**
- Postiz uses `mcp.postiz.com`, Buffer `mcp.buffer.com/mcp`, Typefully `mcp.typefully.com/mcp`, and Okara `okara.ai/api/mcp`.
- Assistants' servers call it directly (Claude from one address block). The Vercel bot challenge that answered a cloud server with 403 on 2 Dec must skip it in every option.

**Options.**
- **A. `https://mcp.builtiz.com/mcp`, served by the web app as a third host.** Pros: clear, and it matches others. Later it can point straight at the API with a DNS change and no change for users. Cons: one DNS record, one Vercel domain, one firewall rule. Cost: 15 minutes of your time, half a day of build.
- **B. `https://app.builtiz.com/mcp`.** Pros: no DNS work. Cons: ties the address to the app's host forever, and the address reads as an app page.
- **C. `https://builtiz.com/mcp`.** Pros: shortest. Cons: the public site host gains a server route, against the 25 Nov rule that the site host passes only "Email me at launch" to the API.

**Recommendation: A.** It is the only option that can move later without breaking anyone's connection. What would change it: if you want no new domain before launch, B works, and A can be added later beside it.

**Confidence:** 70%.

## 3. Where do the plugin and the command-line tool live, and under which licence?

**Why it needs you.** Both are public before launch, while this repo stays private until launch. A new public repo and an npm package carry the Builtiz name.

**What the research found.**
- Claude Code installs plugins only from a public GitHub repo with a marketplace file.
- Postiz ships its plugin, CLI and skill in one AGPL repo. Typefully ships two small MIT repos.
- The npm names `builtiz`, `@builtiz/cli` and `builtiz-cli` were all free on 2 Dec.

**Options.**
- **A. A new public repo `builtiz/plugins` (MIT), plus npm `builtiz` for the command-line tool (MIT, built from that repo).** Pros: live before launch. MIT lets others copy the skill's ideas, which spreads Builtiz. Plugins for Codex and Grok Build can join later. Cons: one more public repo to keep tidy. Its history is public from day one, so `docs/public-repo.md` applies from the first commit.
- **B. Both inside this repo (AGPL), installable only from launch.** Pros: one repo. Cons: no plugin until launch. AGPL on a skill file puts off people who would adapt it.
- **C. A public repo under AGPL.** Pros: matches the product. Cons: same put-off as B, with no gain.

**Recommendation: A**, and reserve the npm name now. What would change it: if you want nothing public before launch, B.

**Confidence:** 70%.

## 4. The slice is about 13 days, not 7 to 9

**Why it needs you.** It moves billing and launch.

**What the research found.** The work in `handover.md`, in days with reviews:
- Sign-in for assistants: 2.
- Server and safety net: 2.5.
- The yes (card, form, fallback): 1.5.
- Approve all: 1.5.
- Plugin and skill: 1.
- Command-line tool: 1.
- 6 pages with real captures: 2.
- Records and the last review: 1.

The 2 Dec estimate did not count the sign-in base (Better Auth's provider brings 6 to 9 tables, a permission screen and Settings) or the yes.

**Options.**
- **A. Build it all before billing, in the order of pull requests in the hand-over.** About 13 days. Pros: it launches whole. Cons: billing starts about 4 days later.
- **B. Pull requests 1 to 3 and the plugin first (about 8 days), then billing. Then Approve all, the command-line tool and the pages before launch.** Pros: the core and the safety net ship first, and billing is not delayed. Cons: the command-line tool and the pages wait until about a week before launch.
- **C. Drop the command-line tool to after launch.** Saves 1 day. Cons: the plugin covers Claude Code, but Codex and Grok Build users lose a scripted path. Postiz has one.

**Recommendation: B.** It protects the billing date without cutting anything you approved. What would change it: if launch is set by the assistant slice rather than billing, A.

**Confidence:** 60%.
