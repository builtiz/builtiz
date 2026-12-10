---
name: builtiz-research
description: Research before a Builtiz slice, a decision for the founder, a new kind of public page, the site's structure, pricing, or a choice of tool. Runs docs/research-recipe.md, and each step leaves a table (records read, evidence, references) before any plan or question. Use whenever the work ends in options, a recommendation or questions for the founder.
---

# Research for Builtiz

The order is `docs/research-recipe.md`. This skill is that order, with the table each step must fill. Write the tables in the session's notes folder. The founder sees the facts sheet and the plan only after step 6.

## 1. The job as a checklist

List every item asked for, in the founder's words. Tick each one at the end. An item not done is named, with the reason.

## 2. Records read, before any search

| Record | Read on | What it says that bears on the question |
|---|---|---|
| `docs/PROGRESS.md`: Now, Next, Open decisions | | |
| Decision Register: the newest rows, and every row on this topic | | |
| The area's docs: `docs/site-guide.md`, `docs/architecture.md`, `docs/connectors.md`… | | |
| Open pull requests that touch the area (`builtiz-start`, step 2) | | |

A question a Register row already decides is not asked again. Build on the row, or name the evidence that it is wrong. If the Register cannot be opened, write that in the table.

## 3. Evidence

| Fact | Source (link) | Date read | Kind: primary, study or claim |
|---|---|---|---|

- Primary sources come first.
- An estimate or a correlation says so.
- A page that would not load is named, never filled from memory.
- Say what HTML cannot show, such as a phone layout or a menu drawn by JavaScript.

## 4. References: skills, libraries, guides

| Name | Link | Stars | Licence | Last commit | Used for, or skipped because |
|---|---|---|---|---|---|

- Pick by stars, recent upkeep, licence (it must fit AGPL-3.0) and reputation.
- Read every file of a third-party skill before using it, until SkillSpector is installed.
- Install none that ships hooks or asks for keys.
- A reference is never a rule: our docs win.

## 5. Facts sheet, then one plan

Judge each option by what the person using Builtiz, or the visitor, gets and loses. Build time is stated, but it never ranks an option (the founder, 10 Dec 2026). Each option card holds:

- what the person gets;
- what the person loses;
- the evidence;
- what happens today, at launch and later.

The plan says what changes in the current order of work.

End with one line:

**Scope:** what this research covers, and what it leaves out on purpose.

## 6. Fable reviews once

Start the `advisor` agent with the facts sheet and the plan, not your conclusions. Judge each finding and fix what holds up. Say which findings you rejected, and why.

## 7. Questions, asked once

Up to five, numbered, in the `CLAUDE.md` format. Each answer becomes its own Register row before anything is built on it.

## 8. Hand over

Leave a note a new session can start from:

- the decisions;
- where the evidence is;
- what is left;
- what needs the founder's hands.
