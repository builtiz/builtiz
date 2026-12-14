# The database package

This file loads when you work in `packages/db`.

- **Name a table or column for what it holds,** so a person reading the database understands it without the code. Pick the names yourself from these rules and record them in the brief (`docs/slice-recipe.md`, step 2).
- **`pnpm db:generate` after changing `src/schema.ts`;** commit the generated migration. Do not touch another slice's tables.
- **A migration may be made again only before it is merged.** After that, every change is a new migration. Local databases that ran an earlier form must be recreated.
- **A migration's number goes to whichever pull request merges first.** Before generating one, look at the open pull requests for migrations. If another merges first with your number, delete yours, bring `dev` in, and run `pnpm db:generate` again; never edit the journal by hand.
- **An index is not used for sorting unless its order matches the query's.** Drizzle's `.desc()` on an index writes `NULLS LAST`; a plain `ORDER BY … DESC` means `NULLS FIRST`, so write `.desc().nullsFirst()`. Check with `EXPLAIN` on thousands of rows: the query must walk the index and read only the rows it shows.
- **Row-level security with no policy lets only the table's owner in.** New tables turn it on in their migration (`.enableRLS()`); the app must connect as the role that ran the migrations.
- **A time the API answers is kept to the millisecond** (`precision: 3`), so what is read back is exactly what is stored, and paging by it is exact.
- **Every table that holds a person's data carries the account** (`account_id`), and every query names it. The exceptions, on purpose, are rows that belong to one parent row and are reached only through it, so the parent's `account_id` covers them: `social_account_secrets` (through its social account), and `draft_texts`, `draft_versions`, `draft_social_accounts`, `draft_media`, `draft_media_choices`, `draft_media_networks` and `draft_network_details` (through their draft, deleted with it). A query on them runs only after the parent row was read or locked with the account named.
- **The `auth_` tables are the sign-in library's.** Their property names in `src/schema.ts` are the library's own (it reads them by name); their column names are ours. Do not rename a property there without changing the library's settings in `apps/api/src/sign-in/auth.ts`.
- **One Drizzle for every package.** `.pnpmfile.cjs` removes Drizzle's optional link to Kysely, which the sign-in library brings; without it pnpm installs Drizzle twice and the two copies' types do not mix.
- **Inside a read of one table, Drizzle writes a column without its table.** A subquery written with `sql` that compares `${posts.socialAccountId}` to `${socialAccounts.id}` becomes `social_account_id = id`, and `id` is then the inner table's. Write the tables' names by hand there, and test the number it answers (the count of posts on hold answered 0 until a test caught it).
