# Public on GitHub

Read this before a commit, a push, or a pull request. `CLAUDE.md` points here.

This repo goes public at launch with its full history: every branch, commit, pull request, review comment, issue and CI log. Write all of it so that nothing needs cleaning at launch.

- **Never on GitHub:** secrets or keys; account, billing or vendor-trial details; prices paid; legal notes; personal details about the founder (employer, location, plans, other businesses); user data; links to private documents (claude.ai Projects and artifacts, the Decision Register). Those belong in the Project and the register. The `Co-Authored-By` and `Claude-Session` lines are fine: a session link opens only for its owner.
- **The founder is "the founder":** never by name, in code, docs, research notes, fixtures, commits or pull requests. `pnpm check:copy` fails on the name in any tracked file (`scripts/check-names.mjs`). Swept 8 Dec 2026; history before that still holds it (7 commit messages, and earlier versions of 28 commits' files), read again before launch.
- **Decisions:** name them by date and what they say ("the 18 Nov stack decision: the queue lives in Postgres"), never by a private link.
- **Branch names:** `claude/<topic>` from sessions, otherwise the topic in plain words. No names of people or customers.
- **Commit address:** commits carry GitHub's noreply address (`<id>+<login>@users.noreply.github.com`), never a personal one. Git's own setting on a machine may hold a personal address, so pass the noreply one on each commit (`git -c user.email=<noreply address> commit …`, taking the address from `git log origin/dev -1 --format=%ae`), and check `git log --format='%ae %ce' origin/dev..HEAD` before every push.
- **Commits:** an imperative subject under 72 characters that says what changes ("Claim a post before calling the network"), and a body when the reason is not obvious.
- **Pull requests:** the title follows the commit rule, because it becomes the commit on `dev`. The body follows `.github/pull_request_template.md`: fill every section, delete its comments. Open as a draft; mark ready when CI is green.
- **Review comments and issues:** the same rules. Comment on the code, not the person.
- **CI logs** go public too: never print environment variables, connection strings or tokens.
- **Before launch:** a secret scan of the full history and a read of every commit message, pull request and issue, with what apps added to them: bot comments, commit statuses and deployments. A hosting app can write an account's name into those (Vercel's comments and statuses named its team address until 20 Nov). Fix what it finds before the repo goes public; if something cannot be fixed, the founder decides whether to launch from a fresh repo instead.
