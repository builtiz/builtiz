# Backups and restore

As of 15 Dec 2026. What protects the data, how a restore runs without posting anything twice, and the drill that proves it. The design is the v1 architecture's Operations section (approved 19 Nov); this file holds the steps.

## What protects the data

| Layer | What it is | Status |
| --- | --- | --- |
| Supabase daily backups | Physical backups, kept 7 days on the Pro plan. They cannot be downloaded, and they live inside Supabase | From the day the project exists |
| Our own nightly dump | A logical dump (`pg_dump`), encrypted, in storage outside Supabase, so the data survives losing the project | Launch gate. Not needed while only the founder's own data exists; the job that runs it needs approval first |
| Point-in-time recovery | Restore to any second | After launch (decided 19 Nov) |
| Media files | Database backups hold no files, and Cloudflare R2 keeps no versions (versioning is not supported, read 13 Dec 2026: `docs/research/2026-12-14-media-and-networks/1-media-base.md`). With `STORAGE_BACKUP_BUCKET` set, the worker copies every stored image to a second bucket once a night and keeps a deleted image's copy 7 days (`docs/architecture.md`, "Images") | Built 13 Dec; not turned on for the hosted copy yet (the bucket is the founder's to make). A restore of files must write each as one piece, or its posts read the file as changed |

Target: back up and running within an hour, losing at most a day of data.

## Why a restore must not simply restart the worker

A backup is a moment in the past. Posts that went out after it are back to `scheduled` in the restored copy, and their jobs are back in the queue. A worker started on that copy would post them a second time. So a restore always starts with publishing paused, and every post that was due is checked on its network before anything else goes out. What the person changed after the backup is gone too (an edit, a new time, a move to drafts), so posts due in the next 24 hours wait for their yes. A restore also brings back accounts deleted after the backup, so it re-applies those deletions from the `deleted_accounts` log.

A restore in place also takes the key records back to the backup's moment (`token-key:`, `token-keys-said:` and `token-keys-started:` rows in `job_runs`, `docs/architecture.md`). Restart the API and the worker after it, before anyone connects an account: when the newest key in `TOKEN_KEYS` was first used after the backup, a service that kept running saves no sign-in until its start has put that key on record again, and `/api/status` says so for 11 minutes each time a connect, a renewal or a due post meets it.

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
5. **[Claude]** Run the settle step on the copy, first without `--confirm`, then with it ("A real restore", step 5), and check the counts against the copy's posts.
6. **[Claude]** Time the restore from step 1 to step 2, and record the date, the backup's time, the time taken and pass or fail in `docs/PROGRESS.md`.
7. **[Founder]** Delete the copy: its **Project Settings**, then **General**, then **Delete project**.

## A real restore

1. **Stop the worker,** and set `PUBLISHING_PAUSED=on` on it for when it starts again (`apps/api/src/publisher.ts`; `true` pauses too, and any value that is not on, true, off or false stops the worker's start instead of leaving it posting). Stopped, not only paused: a paused worker still sweeps and checks, and would read the restored copy before step 5 settles it.
2. **Save what the backup lacks.** If the damaged database still answers, export `deleted_accounts` rows newer than the backup.
3. **Restore.** Either in place (**Database**, **Backups**, pick a backup, **Restore**; the project is unreachable while it runs) or to a new project, then point `DATABASE_URL` and `DIRECT_DATABASE_URL` on the API and the worker at it.
4. **Re-apply deletions.** Add the rows saved in step 2 to `deleted_accounts`, then run `node apps/api/dist/delete-account-command.js --again --confirm` (`docs/account-deletion.md`). It deletes again every logged account the backup brought back.
5. **Settle posts**, before the worker starts. With the worker's settings, from a one-off run on its host (it needs `SMTP_URL`, `MAIL_FROM` and `APP_URL`, and refuses without them; with `--confirm` it also refuses while a worker reported in the last 2 minutes):
   - `node apps/api/dist/restore-settle-command.js --backup-at <the backup's time, with its zone>` prints what it would do, by network, and changes nothing. Give the exact time of the backup this database was restored from: a later time leaves posts unread, and an earlier one can match an older restore's marks.
   - The same with `--confirm` does it: every post that was due, being sent or being checked goes to be checked on its network; every post due in the next 24 hours goes on hold as "Builtiz paused posting"; later posts keep their times; each person with any of these is emailed the copy's time.
   - It prints counts only. Running it again is safe: once settled, a second `--confirm` changes nothing and emails nobody, and says when the copy was settled. If that time is before this restore, `--backup-at` was too early and nothing is settled: run it with the right time. If it says an email was not sent, run it with `--email` in place of `--confirm`; that emails everyone again, those already told too.
6. **Start the worker** with publishing still paused. The checks run while paused: a post found on its network becomes Posted, one a network cannot vouch for asks the person, and one not found waits on hold for the person. Check `/api/status` (`posts.waitingForALaterTry` is the backlog). Then turn the pause off. Nothing goes out in a burst: a post that missed its time gets a new moment from the sweeper, one per social account every 30 minutes, and one more than 24 hours late is not posted (`docs/architecture.md`, "How a post goes out").
7. **Record it** in `docs/PROGRESS.md`, with what was lost.

## Open gaps

The gaps found on 19 Nov and since are listed in `docs/architecture.md`, "Known gaps" (Publishing and the engine, Data, Backups): what the person settles after a restore, `deleted_accounts` living in the database it protects, the missing off-Supabase dump, and the hosted drill not yet run.
