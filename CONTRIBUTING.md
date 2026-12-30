# Contributing

Thank you for looking. One person maintains Builtiz, so this page says plainly what helps today.

## What is welcome

- **Bug reports.** [Open an issue](https://github.com/builtiz/builtiz/issues/new/choose) with the steps, what you expected and what happened.
- **Ideas and questions.** Open an issue and describe the problem you have before the solution you want.
- **Self-hosting reports.** Where [the quickstart](docs/self-host.md) stopped working, on which system, and the last lines it printed.
- **Security problems.** Never in an issue. See [SECURITY.md](SECURITY.md).

## Code is by invitation for now

Please open an issue before you write code. Outside code needs a contributor agreement, and that agreement is not ready yet. A pull request that arrives without an invitation may be closed, however good it is. We would rather say so here than waste your evening.

You are free to fork Builtiz and change your copy, under the [AGPL-3.0](LICENSE).

## If you were invited

1. Follow "Run it locally" in the [README](README.md).
2. Branch from `dev`. Commit with your own GitHub noreply address, because every commit here is public. GitHub shows yours under [Settings > Emails](https://github.com/settings/emails). Set it for this repository only:

   ```bash
   git config user.email "<your GitHub noreply address>"
   ```

3. Run these before you push. CI runs the same, and browser tests as well.

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm build
   pnpm check:copy
   pnpm check:captures
   pnpm check:pins
   ```

4. Run the tests on a database made only for them. **They empty the tables they use.** Set `TEST_DATABASE_URL` to that database yourself. This command stops before any test starts if the variable is empty, or is the same as `DATABASE_URL`. It cannot tell whether the database holds data you want, so check the address first.

   ```bash
   [ "${TEST_DATABASE_URL:?Set it to a database made only for tests}" != "${DATABASE_URL:-}" ] && DATABASE_URL="$TEST_DATABASE_URL" pnpm test
   ```

5. Add a test with each change in behavior. For a bug, the test must fail without your fix.
6. Open the pull request into `dev` as a draft, and fill in every section of the template. Mark it ready when CI is green.

Rules worth knowing first:

- **A delivery is confirmed, failed or unconfirmed.** Unconfirmed means the network gave no clear answer, so the post may be there. Never treat it as failed. Before any retry, find out whether the first try was posted: read the network, or ask the person when it cannot say. Any new path to a network needs tests for all three.
- Words people see follow [docs/ui-copy.md](docs/ui-copy.md).
- Ask in the issue before you add a dependency. Its license must fit AGPL-3.0.
- Do not copy code from other schedulers.
- AI tools are fine to use. Say so in the pull request, and only send code you have read and can explain.

How the parts fit together: [docs/architecture.md](docs/architecture.md). How changes are tested: [docs/testing.md](docs/testing.md).

## Conduct

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).
