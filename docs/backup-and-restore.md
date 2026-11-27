# Backups and restore

As of 26 Nov 2026. What protects the data, how a restore runs without posting anything twice, and the drill that proves it. The design is the v1 architecture's Operations section (approved 19 Nov); this file holds the steps.

## What protects the data

| Layer | What it is | Status |
| --- | --- | --- |
| Supabase daily backups | Physical backups, kept 7 days on the Pro plan. They cannot be downloaded, and they live inside Supabase | From the day the project exists |
| Our own nightly dump | A logical dump (`pg_dump`), encrypted, in storage outside Supabase, so the data survives losing the project | Launch gate. Not needed while only the founder's own data exists; the job that runs it needs approval first |
| Point-in-time recovery | Restore to any second | After launch (decided 19 Nov) |
| Media files | Database backups hold no files; storage keeps its own versions | When media uploads are built |

Target: back up and running within an hour, losing at most a day of data.

## Why a restore must not simply restart the worker

A backup is a moment in the past. Posts that went out after it are back to `scheduled` in the restored copy, and their jobs are back in the queue. A worker started on that copy would post them a second time. So a restore always starts with publishing paused, and every post due since the backup is checked on its network before anything else goes out. A restore also brings back accounts deleted after the backup, so it re-applies those deletions from the `deleted_accounts` log.

## The local drill (runs today)

`scripts/restore-drill.sh` dumps a database, restores it into an empty one and checks that every table has the same number of rows. It prints no connection string.

```sh
createdb restore_drill
SOURCE_URL=postgresql://postgres:postgres@localhost:5432/builtiz \
TARGET_URL=postgresql://postgres:postgres@localhost:5432/restore_drill \
scripts/restore-drill.sh
```

`pg_dump` must be the same major version as the server, or newer: the hosted project runs Postgres 17, so the drill and the nightly dump use `pg_dump` 17 (`postgresql-client-17`). A `pg_dump` 16 refuses a 17 server ("aborting because of server version mismatch"). Results are recorded in `docs/PROGRESS.md`.

## The drill on the hosted copy

Run once Supabase has made its first daily backup (the day after the project is created), and again before launch. It uses a copy, so the live project is never touched. Who does each step is in brackets.

1. **[Founder]** In the Supabase dashboard, open the project, then **Database**, then **Backups**, then the **Restore to a New Project** tab. Pick the newest backup and click **Restore**. Name the new project `builtiz-restore-drill`. Note the backup's time. The copy is billed by the hour until it is deleted.
2. **[Claude]** Through the Supabase connector, on both projects: the Postgres version, the list of tables, the applied migrations (`drizzle.__drizzle_migrations`), and the row counts of rows created before the backup's time (posts by `created_at`). They must match.
3. **[Claude]** Check the copy has no worker or API pointed at it: nothing in `pg_stat_activity` but the connector.
4. **[Claude]** Once network sign-ins exist: decrypt one stored sign-in with the production key, from a one-off run on the host, to prove the key and the backup belong together.
5. **[Claude]** Time the restore from step 1 to step 2, and record the date, the backup's time, the time taken and pass or fail in `docs/PROGRESS.md`.
6. **[Founder]** Delete the copy: its **Project Settings**, then **General**, then **Delete project**.

## A real restore

1. **Stop posting.** Set `PUBLISHING_PAUSED=true` on the worker (`apps/api/src/publisher.ts`).
2. **Save what the backup lacks.** If the damaged database still answers, export `deleted_accounts` rows newer than the backup.
3. **Restore.** Either in place (**Database**, **Backups**, pick a backup, **Restore**; the project is unreachable while it runs) or to a new project, then point `DATABASE_URL` and `DIRECT_DATABASE_URL` on the API and the worker at it.
4. **Re-apply deletions.** Add the rows saved in step 2 to `deleted_accounts`, then run `node apps/api/dist/delete-account-command.js --again --confirm` (`docs/account-deletion.md`). It deletes again every logged account the backup brought back.
5. **Settle posts.** Every post due since the backup's time becomes "checking" and goes through the normal checks with each network; every other scheduled post is held as "publishing paused".
6. **Start the worker** with publishing still paused. Check `/api/status`. Then turn the pause off; the release job re-spaces held posts so a backlog never goes out in one minute.
7. **Record it** in `docs/PROGRESS.md`, with what was lost.

## Gaps found on 19 Nov

| Gap | Effect | When it closes |
| --- | --- | --- |
| The settle step (5) and the release job are not built (`PUBLISHING_PAUSED` is, checked 26 Nov) | A restore means settling posts by hand with SQL. Bluesky and LinkedIn are live, so this gate, set for "before the first real network connector", has passed unmet | Before sign-ups open; on the Task Board with the first hosted restore drill |
| `deleted_accounts` lives in the same database it protects | An in-place restore loses deletions made after the backup unless they are exported first (step 2), and losing the database loses them for good | Open. The `delete-account` command (26 Nov) writes the log inside the database only. Next: also append each deletion (account ID and time only) to a log outside it, such as the backup storage |
| Supabase's backups cannot be downloaded and live inside Supabase | Losing the project or the organization loses every backup | The nightly dump outside Supabase, a launch gate |
