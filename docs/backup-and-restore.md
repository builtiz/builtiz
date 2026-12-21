# Backups and restore

As of 19 Dec 2026. What protects the data, how a restore runs without posting anything twice, and the drill that proves it. The design is the v1 architecture's Operations section (approved 19 Nov); this file holds the steps.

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

The drill checks table counts. It cannot check files or tell you which accounts were deleted after the snapshot.

## Rolling back an application release

Keep the migrated database in place. A successful startup against the current schema does not prove the old worker understands current jobs.

- **To pause new live checkout requests**, set `BILLING_CHECKOUT_PAUSED=on` on every API instance and restart them. Drain the old instances and outstanding requests. Check that a Free account can read its plan with checkout unavailable and that existing subscribers can still see their plans. The API rejects checkout starts, retries and replacements before changing any order. Existing provider links and payments in progress can still complete. Keep the provider, billing workers and subscription management running. This does not hide public pricing or stop transactions at Paddle. If rolling back to a version without this guard, block `POST /api/plan/checkout` upstream before the rollback. Restore checkout only after reconciliation by removing the pause or setting it to `off` and restarting every API instance.
- **Before switching versions**, stop new checkout starts and check for pending orders, active plans, incoming provider events and queued billing work. If billing has been in use, keep a compatible webhook handler, worker and account deletion command. Roll forward with a fix if those components cannot stay compatible. Disabling billing can also remove plan limits.
- **Before switching billing environments**, drain pending billing jobs and stop workers for the previous environment before accepting new payments. Check the API and every worker against the intended provider environment. Older workers can permanently refuse a payment from another environment.
- **If `BILLING_EVENT_ENVIRONMENT` fires**, check which environment owns the outstanding receipts. Keep the affected checkout closed. Restore the matching worker and confirm the original event finishes and the right customer has the expected plan. Wrong workers can repeatedly take retries from the shared queue. After four days the sweep stops requeuing the event. Reconcile the original transaction with the provider and use signed redelivery for a still-pending receipt if needed. Never ask the buyer to pay again to recover an order.
- **If a payment was missed**, preserve the checkout reservation, transaction ledger and event history. An older worker can mark a completed transaction as ignored. Repeating the same event ID leaves it ignored. A compatible worker can recover the plan from the matching reservation and ledger by checking the payment and subscription with the provider. Verify the buyer, plan and scheduled posts before closing the incident. If either record is missing, keep checkout on hold and reconcile with the provider. Never ask the customer to pay again to test recovery.
- **Before resuming posting**, check the running API and worker versions. A publishing pause still permits billing work. A completed queue job can leave its post scheduled during a pause. Check the post and delivery attempts before deciding whether any action is needed. Wait for the publishing monitor to report active after old heartbeats expire. A missing monitor, mixed worker reports or an unknown mode leave recovery unverified.

## Before reopening a restored copy

Keep the API and both kinds of workers stopped while you reconcile deletions and check files. Even without traffic the API can send analytics deletion requests after startup. Check both database settings before running any command. The deletion and settlement commands prefer `DIRECT_DATABASE_URL` when set.

1. **Reconcile deletions first.** Compare the snapshot time with a trustworthy record of subsequent account and file deletions. The restored `deleted_accounts` table ends at the snapshot. Finding zero accounts to delete can mean the later records are missing. If the source is unavailable and there is no complete independent record, keep the copy isolated until the gap is resolved.
2. **List only files still needed.** After replaying account deletions, inspect `media` rows with `uploaded_at IS NOT NULL AND deleted_at IS NULL`. Check each `storage_key` and any `small_key` separately. Exclude files deleted since the snapshot. Resolve conflicts with newer deletion records before copying any bytes. Never restore a whole bucket by default.
3. **Verify the bytes.** Read each required object. For a missing original, locate a matching backup and verify the expected byte count before restoring it in one piece. Compare a SHA-256 digest of the source bytes with the bytes read back. Check the restored original against `media.bytes` and `media.etag`, which the publisher checks before sending. A matching transfer hash alone cannot establish that a backup was the right version. Keep unresolved items isolated and record missing or mismatched files.

The [nightly task](../apps/api/src/media/backup.ts) looks for originals with no `backed_up_at` date. It can report zero missing files even when a previous copy has disappeared. It does not restore objects or copy `small_key` separately. A deleted file's backup becomes eligible for removal seven days after the recorded removal of the original. Its presence is never permission to restore it.

## The drill on the hosted copy

Run once Supabase has made its first daily backup (the day after the project is created), and again before launch. It uses a copy, so the live project is never touched. Who does each step is in brackets.

1. **[Founder]** In the Supabase dashboard, open the project, then **Database**, then **Backups**, then the **Restore to a New Project** tab. Pick the newest backup and click **Restore**. Name the new project `builtiz-restore-drill`. Note the backup's time. The copy is billed by the hour until it is deleted.
2. **[Claude]** Through the Supabase connector, on both projects: the Postgres version, the list of tables, the applied migrations (`drizzle.__drizzle_migrations`), and the row counts of rows created before the backup's time (posts by `created_at`). They must match.
3. **[Claude]** Check the copy has no API, publishing worker or video worker pointed at it. Expect only the connector in `pg_stat_activity`.
4. **[Claude]** Once network sign-ins exist: decrypt one stored sign-in with the production key, from a one-off run on the host, to prove the key and the backup belong together.
5. **[Claude]** Review the deletion records and file inventory above. Use read-only access to the source and isolated storage for any test writes. Block outbound delivery to real services. Run the settle dry run on the copy and compare counts with the copy's posts. Confirmation sends mail. Only test it with an isolated mail sink and the copy's own settings. Record any skipped checks.
6. **[Claude]** Time the restore from step 1 to step 2, and record the date, the backup's time, the time taken and pass or fail in `docs/PROGRESS.md`.
7. **[Founder]** Delete the copy: its **Project Settings**, then **General**, then **Delete project**.

## Payments across a restore

If checkout has ever been open, keep new purchases paused throughout recovery. A payment can complete after the backup, even while Builtiz is offline. If the backup predates both checkout records, the worker can mark a signed completion as ignored. A second delivery of that event can return success and a sweep can report zero failures while the buyer still has Free.

- **Before restoring**, save the original checkout reservations (`sandbox_checkouts`, also used for live orders), transaction ledger (`checkout_transactions`), subscription records and billing event history from the affected interval in protected storage if available. Include orders open at the backup time. Keep environments separate.
- **After restoring, before replaying deletions or starting workers**, compare the restored records with independent Paddle activity from the backup through recovery. Include pending and completed purchases, renewals, cancellations, refunds and disputes. Check changes to older orders too. For a new purchase awaiting activation, match the original Builtiz account, environment, provider transaction, reference, plan and interval across the reservation and ledger. Check the payment, price, customer and subscription at the provider. Match renewals to existing subscriptions separately.
- **If evidence is missing or inconsistent**, keep the API isolated, all workers stopped and checkout closed. Stop before any deletion replay that could cancel the wrong subscription. Escalate immediately for manual reconciliation. Neither pause stops billing jobs or sweeps. A queued completion can activate the account named by a conflicting ledger. Never infer ownership from email or provider custom data, recreate a deleted account, overwrite a newer order or ask the buyer to pay again. Check preserved deletion records before recovering any missing orders from verified originals. Exclude deleted accounts and reconcile their provider obligations separately. Replaying a receipt alone cannot reconstruct ownership.
- **Before reopening**, check provider activity again through the handoff to normal webhook processing. Verify each affected buyer's current plan, any scheduled cancellation, refunds and post holds. Check that a completed first purchase activated once for the right buyer and a repeat sweep leaves the same entitlement. Keep unresolved cases on hold. Restore checkout separately using the [checkout pause procedure](#rolling-back-an-application-release).

## A real restore

1. **Isolate the database.** Stop the API, publishing worker and any video workers before restoring or changing database connections. Keep them stopped through step 5, including during settings changes. Set `PUBLISHING_PAUSED=on` for the publishing worker's next start. A paused worker still sweeps and checks posts. If billing has been in use, set `BILLING_CHECKOUT_PAUSED=on` for every API instance before restart and follow [payments across a restore](#payments-across-a-restore) starting before step 2.
2. **Save what the backup lacks.** If the damaged database still answers, preserve `deleted_accounts` rows newer than the backup and evidence of individual file deletions, including `media.deleted_at` and `storage_deletions`. Keep these records private. The file removal queue is temporary.
3. **Restore.** Either in place (**Database**, **Backups**, pick a backup, **Restore**; the project is unreachable while it runs) or to a new project, then prepare the database connections for all three services. Verify that `DATABASE_URL` and, where configured, `DIRECT_DATABASE_URL` point to the intended restored database before running any commands.
4. **Re-apply deletions and verify media.** Check [payment ownership](#payments-across-a-restore) first. Follow [the recovery checks above](#before-reopening-a-restored-copy). Bring the saved account deletion records into `deleted_accounts` on the restored database. Run `node apps/api/dist/delete-account-command.js --again` and compare the count with the deleted accounts that reappeared. Only for real recovery, repeat with `--confirm` as described in [account deletion](account-deletion.md). This can affect external services. Check for refusals, busy accounts and failures. If a post is stuck in `publishing` on a deleted account, keep the copy isolated and escalate it for manual reconciliation. The stopped worker cannot finish it.
   - Repeat the dry run to verify that no logged accounts remain. Check external deletion failures separately. A count of zero does not clear them.
   - The command only replays account deletions. Reconcile later individual file deletions in the restored records and references, even when the bytes still exist. Verify all retained files before settlement.
5. **Settle posts**, before the worker starts. Run once on the worker's host. Only `--confirm` and `--email` require `SMTP_URL`, `MAIL_FROM` and `APP_URL`. Confirmation also refuses while a worker reported in the last 2 minutes.
   - `node apps/api/dist/restore-settle-command.js --backup-at <the backup's time, with its zone>` prints what it would do, by network, and changes nothing. Give the exact time of the backup this database was restored from: a later time leaves posts unread, and an earlier one can match an older restore's marks.
   - Add `--confirm` to queue checks for eligible due and in-flight posts. Posts already marked unclear stay with the person for manual review. Eligible posts due within 24 hours go on hold as "Builtiz paused posting". Later posts keep their times. Ordinary due and hold checks exclude test posts without a social account. The command emails affected people the backup time.
   - It prints counts only. Running it again is safe: once settled, a second `--confirm` changes nothing and emails nobody, and says when the copy was settled. If that time is before this restore, `--backup-at` was too early and nothing is settled: run it with the right time. If it says an email was not sent, run it with `--email` in place of `--confirm`; that emails everyone again, those already told too.
6. **Restart with posting paused.** Do not start services with unresolved ownership or billing record conflicts. Start the API without public access. Start the publishing worker with publishing still paused. It checks posts against their networks. A match becomes Posted. Posts the network cannot confirm need manual review. A missing post goes on hold.
   - Compare `/api/status` with the settlement counts. Check the oldest wait, posts being sent and posts being checked. Only scheduled posts at least ten minutes late with a retry time still in the future count toward `posts.waitingForALaterTry`. Check that all old workers have stopped. A backup may contain recent heartbeats. Wait for the restored worker to report after startup and for old reports to expire (120 seconds plus up to 10 seconds of caching). Expect `postingService.mode` to be `paused` and the separate `/api/status/publishing` check to return 503. Investigate any other problems before continuing.
   - A stopped video worker can trigger a warning. Once the records and files agree, restart any video workers and recheck status. Resolve discrepancies before reopening API access and turning the publishing pause off. Keep checkout paused until the separate payment checks pass. Verify the publishing worker restarted with the new setting. After the paused report expires, require HTTP 200 and mode `active` from `/api/status/publishing` on the API host. If reports stay mixed, check for another worker before resuming traffic. The sweeper spaces missed posts by 30 minutes per social account and skips posts more than 24 hours late ([publishing rules](architecture.md)).
7. **Record it** in `docs/PROGRESS.md`. Report recovery time, the data gap and counts of unresolved payments, deletions or missing files. Keep identifiers, object keys, addresses and credentials out of the report.

## Open gaps

The gaps found on 19 Nov and since are listed in `docs/architecture.md`, "Known gaps" (Publishing and the engine, Data, Backups): what the person settles after a restore, `deleted_accounts` living in the database it protects, the missing off-Supabase dump, and the hosted drill not yet run.
