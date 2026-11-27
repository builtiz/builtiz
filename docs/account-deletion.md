# Deleting an account on request

As of 26 Nov 2026. Until in-app delete exists (its own slice), a person asks by email and the `delete-account` command deletes their account by hand. The public promise is on builtiz.com/data-deletion and in the privacy policy: **what came from a network within 24 hours of the request, the rest within 7 days, and an email when it is done.** The command removes both at once, so one run meets both clocks.

## Who runs it, and when

- **Requests arrive at privacy@builtiz.com.** Read it every day: the 24-hour clock starts when the email arrives. Meta may also email deletion requests for a Threads user to the developer inbox; treat those the same way.
- **The founder runs the command**, or a Claude session at the founder's request, from a one-off shell on the API's host (Render, service `builtiz-api`, **Shell**), where the production settings already are. Never from a laptop holding production keys.
- **Log each request** (date received, date done) in the founder's own records, never in the repo: the email thread is the record.

## Confirm it is the person

1. **The request came from the address the account signs in with:** go on.
2. **It came from another address:** reply to the address the person names as theirs, never to the sender: "Builtiz got a request to delete the account for this address. Reply from this address to confirm, and Builtiz deletes it within 7 days." Delete nothing until that address answers. The clocks start at the answer.
3. **Nobody answers from the account's address:** delete nothing, and say so to the sender once.

## Run it

On the host (the image has no pnpm):

```sh
# 1. What it would delete. Changes nothing.
node apps/api/dist/delete-account-command.js --email person@example.com

# 2. Delete.
node apps/api/dist/delete-account-command.js --email person@example.com --confirm
```

On a machine with the repo, `pnpm --filter @builtiz/api delete-account -- --email … [--confirm]` does the same. The command uses `DIRECT_DATABASE_URL` when it is set, else `DATABASE_URL`, and `TOKEN_KEYS` to end each network sign-in.

What it prints, and what to do:

| It says | Meaning | Do |
|---|---|---|
| `Would delete account …` with counts | The dry run | Check the counts look like one person, then run with `--confirm` |
| `Deleted account …` with counts | Done | Reply to the person (below) |
| `No account signs in with this address.` | No account. With a launch-list row, `--confirm` removes it | Reply that Builtiz holds nothing else for that address |
| `A post of this account is being sent, or another change holds its rows. Nothing was deleted.` (exit code 2) | The worker is sending one of their posts, or a schedule or a sign-in refresh held a row past 5 seconds | Run it again in 1 minute |
| `… sign-ins ended at their network: N of M` with N less than M | A network did not answer, or offers no way to end a sign-in (LinkedIn) | Say in the reply where to remove Builtiz on that network |
| `… TOKEN_KEYS is not set here …` | The shell lacks the key that reads the stored sign-ins | Run it on the API's host, where `TOKEN_KEYS` is set |
| `… has more than one person.` | Another person shares the account (not possible today: one person per account) | Nothing was deleted. Decide with the founder |
| `More than one person signs in with this address…` | Two people's addresses differ only in capitals | Nothing was deleted. Find the right one with the founder |
| `Failed: <kind>, code <code>` | The database refused or timed out. Only the error's kind and code are printed, never an address | Run it again; if it fails twice, look at the database's status |

It prints counts by table and the account's id, never an address or any content. It is safe to run twice: the second run finds no account. The dry run takes the same locks and rolls back, so the worker may wait on it for a moment.

**What it deletes, in one transaction:** the account and everything on it (drafts, their texts and each network's words, posts and their tries, social accounts and their stored sign-ins, saved lists, sign-in starts), the people in it with their signed-in devices, sign-in methods and waiting reset links, and the address on the launch list. It then writes the account's id and the time to `deleted_accounts`. After the commit it asks each network to end its sign-in, the same as Disconnect (Bluesky ends the session; LinkedIn offers no way, so the reply tells the person where to remove Builtiz there).

**What it leaves:** posts already on a network, the emails of the request, and the daily backups, which age out within 7 days. Jobs already queued for a deleted post stay in the queue holding only the post's id, and find nothing to post when they run.

## Reply

> Builtiz deleted your account and everything in it on {date}. Posts already on your networks stay there: delete them on each network. To remove Builtiz on LinkedIn too, open LinkedIn's settings, then "Data privacy", then "Permitted services". Backups that held your data are gone within 7 days.

## After a restore from a backup

A backup made before a deletion brings the account back. Re-apply every logged deletion:

```sh
node apps/api/dist/delete-account-command.js --again            # how many came back
node apps/api/dist/delete-account-command.js --again --confirm  # delete them again
```

It deletes every account in `deleted_accounts` that exists again, with its people, and only those. It prints how many came back, were deleted again, were busy, were refused (no `TOKEN_KEYS`, or a shared account) and failed, each account in its own transaction; it exits 1 on any refusal or failure, 2 when only busy ones are left. Do this as step 4 of a real restore (`docs/backup-and-restore.md`), with the rows exported from the damaged database in step 2 added back to `deleted_accounts` first, and **with the worker still suspended** until it reports 0 found: a restored account's scheduled posts would otherwise be posted.

The log holds account ids only, so a request that removed only an address (a launch-list address, or a person with no account yet) is not in it. After a restore, run `--email … --confirm` again for each such request from the last 7 days, taken from the privacy@ inbox.

## Tests

`apps/api/test/delete-account.test.ts`, against real Postgres:

- A second account's rows in every table are counted before and after, and never change.
- A table added to the database fails the test until its rows are accounted for, so the command cannot miss a new table.
- The dry run changes nothing. A post being sent stops the deletion, including a claim caught between its update and its commit. After a deletion the worker finds nothing to claim.
- Running it twice changes nothing more. An address only on the launch list is removed. `--again` deletes only accounts the log names.
