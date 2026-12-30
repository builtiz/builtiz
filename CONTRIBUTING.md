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

1. Follow "Run it locally" in the [README](README.md). Give tests their own database: they empty the tables they use.
2. Branch from `dev` and open the pull request into `dev`.
3. Run these before you push. CI runs the same, and browser tests as well.

   ```bash
   pnpm lint
   pnpm typecheck
   pnpm build
   pnpm test
   pnpm check:copy
   pnpm check:captures
   pnpm check:pins
   ```

4. Add a test with each change in behavior. For a bug, the test must fail without your fix.
5. Fill in every section of the pull request template.

Rules worth knowing first:

- **A post goes out once, or is marked failed. Never twice.** Any new path to a network needs a test that proves it.
- Words people see follow [docs/ui-copy.md](docs/ui-copy.md).
- Ask in the issue before you add a dependency. Its license must fit AGPL-3.0.
- Do not copy code from other schedulers.
- AI tools are fine to use. Say so in the pull request, and only send code you have read and can explain.

How the parts fit together: [docs/architecture.md](docs/architecture.md). How changes are tested: [docs/testing.md](docs/testing.md).

## Conduct

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).
