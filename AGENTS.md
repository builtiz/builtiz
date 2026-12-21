# Builtiz guidance for Codex

Builtiz lets people write one draft, tailor it for each social network and
schedule posts. Keep drafts, scheduled posts and confirmed deliveries distinct.

## Start with the current state

- Read the relevant project rules in `CLAUDE.md`. Use the shared engineering
  guidance and recipes. Claude-specific tools and settings apply to Claude.
- Before development, check the working tree, worktrees, current `origin/dev`,
  open PRs, CI and the Now and Next sections of `docs/PROGRESS.md`. Read the
  relevant part of `docs/architecture.md`. Preserve other sessions' work.
- For coordinated launch work, use the owner's private task board when
  available. Record a short goal and owner first. Finish with the result,
  evidence, planned and actual dates, and any remaining dependency.
- In the owner's checkout, consult `reviews/codex-local.md` if present for
  private workflow preferences. Keep that file out of version control.
- Keep updates short. Lead with the user impact. Distinguish a local change,
  a pushed branch, a merge, a deployment and a result verified in production.
  Pick up independent authorized work when another item is blocked.

## Think through the whole customer journey

- For every feature and product decision, start with the customer's goal.
  Proactively explain related needs, tradeoffs and risks the owner may not
  know to ask about. Recommend the smallest complete experience and separate
  launch requirements from later improvements.
- Trace discovery, comparison, permissions, commitment, confirmation and
  ongoing use. Check what happens on failure, retry, return, change, undo,
  cancellation and exit. Tell customers where to find records and get help.
  Consider the effects on existing work, costs, access and privacy.
- Check relevant public, in-app, assistant, email and provider surfaces for
  consistent promises and working handoffs. State who owns each step, what
  was verified and what remains. Scale the review to the decision. Flag
  adjacent work early and keep implementation within the approved scope.
- For checkout, include the amount due, tax, renewal, payment methods,
  activation, payment history, invoices, failed payments, plan changes,
  cancellation, refunds and what happens to scheduled posts.

## Delegate independent work

- Automatically delegate independent, bounded work to the matching Codex role.
  Keep tiny tasks and tightly coupled work with the coordinator. Follow the
  user's current instructions and permissions.
- Use `status_reader` for routine status checks, evidence and test summaries.
- Use `browser_operator` for visual review and scoped browser tasks in Codex's
  built-in browser, using the requested account and existing session.
- Use `implementer` for bounded code, tests, documentation and copy.
- Use `advisor` (GPT-6.3 Astra High) only for consequential decisions or
  independent review that needs its judgment.
- Give each task one owner, a clear scope and a result to report. Avoid
  duplicate reads, checks and overlapping edits. The coordinator makes
  decisions within its authority, integrates results and verifies the outcome.

## Read only what the change needs

| Area | Additional guidance |
| --- | --- |
| Web | `apps/web/AGENTS.md`, `apps/web/CLAUDE.md`, `docs/design-system.md` |
| Public pages | `apps/web/PRODUCT.md`, `apps/web/DESIGN.md`, `docs/site-guide.md` |
| Assistant setup | `docs/assistant-recipe.md` |
| API and workers | `apps/api/CLAUDE.md` |
| Schema and migrations | `packages/db/CLAUDE.md` |
| User-facing text | `docs/ui-copy.md` |
| Parallel development | `docs/parallel-sessions.md` |
| Delivery | `docs/slice-recipe.md`, `docs/public-repo.md` |

## Review from a first-time user's perspective

- Show the outcome before setup. Demonstrate one concrete example in two
  network-specific versions. Keep advanced setup and recovery steps optional.
  Check narrow screens, keyboard access, long labels and empty states.
- Verify capabilities against the current app and provider. Separate public
  support from limited tests and unreleased features. Keep verification dates
  in the evidence. Explain who provides AI and when publishing needs approval.
- Check each network's actual profile fields, counting rules, link options
  and image crop. Treat writing suggestions separately from hard limits.
  Preview the avatar in a small circle and the banner on the actual profile.
- Match links to the connected account. A private channel address does not
  grant access. Avoid guessed destinations, invitation links and private tokens.
- Before any external change, verify the intended account and scope. A draft,
  a preview and a public update are separate actions. Preserve unrelated fields.

## Verify and deliver

- Test regressions at the point that owns the behavior. Use isolated Postgres
  for database tests. Cover retries, stale state and concurrent writes when
  scheduling, billing or account ownership is involved. An uncertain delivery
  needs reconciliation before retrying.
- Run focused checks first. Before pushing, follow the repository checks in
  `docs/public-repo.md` and the current CI workflow. Never mark an unrun check
  as passed. Keep product documentation consistent with the shipped behavior.
- Use a topic branch and a draft PR targeting `dev`. Merges deploy to production.
  Respect required reviews and approvals. Avoid redundant builds. Verify the
  deployed revision and the affected user flow separately.
- Keep personal information, credentials, internal links, customer data and
  private operational notes out of public files, commits, logs and PRs.
