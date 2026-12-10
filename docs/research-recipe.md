# Research: the order

As of 10 Dec 2026. Read this before research for a slice, a decision or a new kind of page. `CLAUDE.md` points here. The `builtiz-research` skill (`.claude/skills/`) runs this order and holds the table each step fills. The slice's own order, after research, is in `docs/slice-recipe.md`.

Decided 2 Dec 2026, from the growth research (29 Nov to 2 Dec): research that ends in one plan and one batch of questions, not a stream of findings.

1. **Restate the whole job as a checklist.** Every item asked for, in the words it was asked, before any search. Tick each one at the end; an item not done is named as not done, with the reason.
2. **Read our records first.** `docs/PROGRESS.md`, the Decision Register and the Hub, the docs for the area (`docs/architecture.md`, `docs/connectors.md`, `docs/site-guide.md`), and our saved boards. A question already decided is not asked again; a record the research proves wrong is named, with the evidence.
3. **Evidence before opinion.** Each fact has its source: a link, the date read, and what it says. Primary sources first (a network's or vendor's own docs, a live page, a measurement), then studies, then claims, labelled as such. Numbers that are estimates or correlations say so. A page that would not load is named, never filled from memory.
4. **Search for what fits:** skills, libraries and guides on GitHub and the web. Pick by stars, recent maintenance, licence (it must fit AGPL-3.0), reputation and reviews, never at random. Scan a third-party skill with SkillSpector (a dev-only tool, decided 2 Dec) before installing it; until SkillSpector is installed, read every file of the skill, scripts and hooks included, and install none that ships hooks or asks for keys. Use what you find as a reference, never as a rule: our docs win. Record what was used and why, and what was skipped and why.
5. **A facts sheet, then one plan.** The facts sheet holds facts only, with sources and no recommendations. The plan is written from it: what to build, in what order, and the scope change in days against the current order of work ("adds about 3 days", "moves Results after launch").
6. **Fable reviews once.** One review agent on model `fable` (the `advisor` agent), given the facts sheet and the plan, not the conclusions you hope for. Judge each finding; fix what holds up.
7. **Decisions asked once.** Everything only the founder can decide goes in one numbered batch of up to five, in the format `CLAUDE.md` sets (the question and why it needs him; what the research found, with sources; every real option with pros, cons and cost; one recommendation and what would change it; a confidence percentage). Each answer becomes its own Register row before anything is built on it. Options are ranked by what the person gets and loses; build time is stated, never a reason to rank (the founder, 10 Dec).
8. **Hand over.** A note in the session's notes folder that a new session can start from: the decisions, where the evidence is, what is left, and the founder's hands.

What goes on GitHub follows `docs/public-repo.md`: notes about accounts, vendors, prices paid or people stay in the ops records, not in this repo.
