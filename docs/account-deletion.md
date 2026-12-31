# Deleting an account on request

As of 29 Dec 2026. Until in-app delete exists (its own slice), a person asks by email and the `delete-account` command deletes their account by hand. The public promise is on builtiz.com/data-deletion and in the privacy policy: **what came from a network within 24 hours of the request, the rest within 7 days, and an email when it is done.** The command removes both at once and then emails the person that it is done, so one run meets the whole promise.

Saved template text and account groups are deleted with the account. The assistant’s optional saved-content permission is part of its account-owned connection row and is deleted with it.

## Who runs it, and when

- **Requests arrive at privacy@builtiz.com.** Read it every day: the 24-hour clock starts when the email arrives. Meta may also email deletion requests for a Threads user to the developer inbox; treat those the same way.
- **The founder runs the command**, or a Claude session at the founder's request, from a one-off shell on the API's host (Render, service `builtiz-api`, **Shell**), where the production settings already are. Never from a laptop holding production keys.
- **Log each request** (date received, date done) in the founder's own records, never in the repo: the email thread is the record.

## Confirm it is the person

1. **The request came from the address the account signs in with:** go on.
2. **It came from another address:** reply to the address the person names as theirs, never to the sender: "Builtiz got a request to delete the account for this address. Reply from this address to confirm, and Builtiz deletes it within 7 days." Delete nothing until that address answers. The clocks start at the answer.
3. **Nobody answers from the account's address:** delete nothing, and say so to the sender once.

## Before confirming a request

Apply migration 0052 and verify every API instance, publishing worker and video worker has the pause checks. Drain older processes before the first confirmation. If an older worker could still send, stop it before proceeding. Never roll back to a worker that ignores pending holds.

After verifying ownership, check the dry run and record the request and account identifier privately outside the database. Record the confirmation time and operator outcome there too. The pause begins when the command confirms it has recorded the request. An incoming email alone does not pause posting. A blocked or failed deletion after that point does not release the pause.

Tell the requester that scheduled posts stay paused, a send already in progress may still arrive and the account has not yet been deleted. Keep the original deadline. If a send is uncertain, compare the delivery record with the network and settle it before retrying deletion. Never send again as a test. Escalate missing proof, a pending payment or a renewal immediately to the operator responsible for the request. Check the subscription separately, since a blocked deletion may not have canceled it. Keep the person informed and verify the outcome before promising cancellation or completion.

If the person withdraws the request, stop deletion and verify ownership again. There is no automatic resume or command to clear the pause. Leave it in place until an operator has reviewed each pending delivery with the owner. Do not replay past times or clear a hold as a way to retry deletion.

## Run it

On the host (the image has no pnpm):

```sh
# 1. What it would delete. Changes nothing.
node apps/api/dist/delete-account-command.js --email person@example.com

# 2. Delete.
node apps/api/dist/delete-account-command.js --email person@example.com --confirm
```

On a machine with the repo, `pnpm --filter @builtiz/api delete-account -- --email … [--confirm]` does the same. The command uses `DIRECT_DATABASE_URL` when it is set, else `DATABASE_URL`, `TOKEN_KEYS` to end each network sign-in, the billing settings to end a paid plan at Paddle first (`BILLING`, `X_POST_CAPS`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRETS` and the four `PADDLE_PRICE_*`, as on the API's host), and, where `POSTHOG_KEY` is set, `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID` to delete what PostHog holds.

**PostHog.** After the account is deleted, the command waits about a minute, so an event sent just before the deletion has reached PostHog (PostHog deletes only the events it holds when asked), then asks PostHog to delete the account's person, its events and any recordings, and prints how long it waited. If PostHog could not be reached for a while, an event can arrive later still, so **the next day, run `--analytics --confirm`** (below): it asks PostHog again for every deletion PostHog accepted in the past 7 days. PostHog deletes the person within minutes and the events at a quiet time (weekends); copies in its backups expire within 30 days. The dry run never asks PostHog anything.

What it prints, and what to do:

| It says | Meaning | Do |
|---|---|---|
| `Would delete account …` with counts | The dry run | Check the counts look like one person, then run with `--confirm` |
| `Deleted account …` with counts, then `Emailed the person that it is done.` | Done | Nothing more to send |
| `The person was NOT emailed (…not all set here)` | The account is deleted, but this shell has no `SMTP_URL`, `MAIL_FROM` and `APP_URL` | Reply to the person by hand (below) |
| `The person was NOT emailed.` (exit code 1) | The account is deleted, but the mail service did not take the email | Reply to the person by hand (below) |
| `No account signs in with this address.` | No account. With a launch-list row, `--confirm` removes it | Reply that Builtiz holds nothing else for that address |
| `Publishing is paused for this account.` | The request is recorded, even if a later step fails | Keep the hold until deletion finishes |
| `The deletion request could not be recorded.` | The account lock was busy and a pause is unconfirmed | Verify the request again and retry promptly |
| `A post of this account is still being sent or checked…` (exit code 2) | Work is in flight, uncertain or locked | Check the delivery and any upcoming renewal before retrying |
| `… sign-ins ended at their network: N of M` with N less than M | A network did not answer, or offers no way to end a sign-in (LinkedIn) | On the hosted copy the email links to the steps for each network. When the reply is by hand, say where to remove Builtiz on that network |
| `… TOKEN_KEYS is not set here …` | The shell lacks the key that reads the stored sign-ins | Run it on the API's host, where `TOKEN_KEYS` is set |
| `… a video upload still open in storage, and storage is not set up here …` (exit code 1) | The person was sending a video, and this shell has no storage settings to stop the parts already sent (a deletion stops them before it commits, so they never wait for storage's own 7 days) | Nothing was deleted. Run it on the API's host, where `STORAGE_*` is set |
| `Storage is half set up here: <names> … not set.` (exit code 1) | Some `STORAGE_*` settings are here and others are not | Nothing was deleted. Run it on the API's host, or set the settings it names |
| `--again`: `Refused (video upload open, no storage here): N` (exit code 1) | A restored account has a video upload still open in storage, and this shell has no storage settings | Nothing was deleted for those accounts. Run `--again --confirm` on the API's host, where `STORAGE_*` is set |
| `… billing is not set up here …` (exit code 1) | The command cannot check the subscription in the required environment | Run on the API host with the settings the command lists. Escalate promptly if access is missing. The deletion deadline still applies. |
| `… checkout on Paddle's sandbox (or live) that could not be closed safely …` (exit code 1) | A payment may still be in progress or missing its local record | Match the transaction to the account and checkout ledger. Keep the reservation until the provider confirms cancellation or the worker records the completed subscription. Escalate missing or conflicting evidence. |
| `… Nothing was deleted …` with an unverified subscription (exit code 1) | Builtiz could not verify ownership or confirm the subscription has ended | Check the provider environment, subscription ID and customer ID against the account's records. If any are missing or differ, stop and reconcile before canceling anything. If they match, verify the current payment and cancellation status before retrying the command. |
| `… has more than one person.` | Another person shares the account (not possible today: one person per account) | Nothing was deleted. Decide with the founder |
| `More than one person signs in with this address…` | Two people's addresses differ only in capitals | Nothing was deleted. Find the right one with the founder |
| `PostHog: deleted for 1 of 1 deleted accounts, after waiting 60 seconds…` | PostHog accepted the deletion | Nothing more: the API asks again hourly for 7 days |
| `PostHog: deleted for N of M accounts turned off in "Share how I use Builtiz".` | `--analytics` also asked about accounts turned off in Settings that wait for PostHog's yes, or got it in the last 7 days | Nothing more. Accounts migration 0018 turned off (made between migrations 0017 and 0018) are listed until PostHog says yes, then for a week: if `POSTHOG_KEY` was set in that time, events may have been sent for them. Accounts migration 0017 turned off are never listed: nothing was ever sent for them (where 0017 and 0018 ran in one migration run, 0018 changed no account, so none is missed) |
| `PostHog: no account waits for it.` | Nothing to ask | Nothing more |
| `PostHog: would ask about N deleted accounts it has not accepted, again about M…, and about K accounts turned off in "Share how I use Builtiz" that wait for its yes or got it this week.` | The `--analytics` dry run | Add `--confirm` |
| `PostHog: not deleted for N (<reason>)` (exit code 1) | The account is deleted here, but PostHog did not accept, or did not answer; `deleted again meanwhile` means a restore and `--again` deleted it again while it waited | Run `--analytics --confirm` later (below) until it says deleted |
| `PostHog: not set up here (no POSTHOG_KEY)…` | This shell does not send analytics (a self-hosted copy, or the wrong shell) | On the hosted copy, run `--analytics --confirm` on the API's host |
| `POSTHOG_KEY is set here, but POSTHOG_PERSONAL_API_KEY … is not` | The shell has the key that sends events, not the one that deletes them | Nothing was deleted. Run it on the API's host, where both are set |
| `Failed: <kind>, code <code>` | The database refused or timed out. Only the error's kind and code are printed, never an address | Run it again; if it fails twice, look at the database's status |

It prints counts by table and the account's id, never an address or any content. It is safe to run twice: the second run finds no account. The dry run takes the same locks and rolls back, so the worker may wait on it for a moment.

**What it deletes, in one transaction:** the account and everything on it (drafts, their texts and each network's words, posts and their tries, social accounts and their stored sign-ins, saved lists, sign-in starts), the people in it with their signed-in devices, sign-in methods and waiting reset links, and the address on the launch list. It then writes the account's id and the time to `deleted_accounts`. After the commit it asks each network to end its sign-in, the same as Disconnect (Bluesky ends the session; LinkedIn offers no way, so the email links to how to remove Builtiz there).

Then, where analytics is on, it asks PostHog to delete the account's person, events and recordings, and records PostHog's yes in `deleted_accounts.analytics_deleted_at`.

**What it leaves:** posts already on a network, the emails of the request, the daily backups, which age out within 7 days, and copies in PostHog's backups, which expire within 30 days. Jobs already queued for a deleted post stay in the queue holding only the post's id, and find nothing to post when they run.

## Reply

The command sends the email itself (`apps/api/src/account-deleted-email.ts`) to the address given with `--email`, in small letters. `--again` emails nobody: they were told the first time. A request that removed only a launch-list address gets no email either. In those cases, and when the command says the person was not emailed, reply by hand:

> Builtiz deleted your account and everything in it on {date}. Posts already on your networks stay there: delete them on each network. To remove Builtiz on LinkedIn too, open LinkedIn's settings, then "Data privacy", then "Permitted services". Backups that held your data are gone within 7 days, and copies in PostHog's backups within 30 days.

## When PostHog did not accept a deletion

```sh
node apps/api/dist/delete-account-command.js --analytics            # how many deleted accounts PostHog would be asked about
node apps/api/dist/delete-account-command.js --analytics --confirm  # ask PostHog again for all of them
```

The API asks PostHog again by itself, every hour, as this command does: for every deleted account whose `analytics_deleted_at` is empty, every one PostHog accepted within the last 7 days (an event can reach PostHog after its yes), and every account turned off in "Share how I use Builtiz" whose `accounts.analytics_deleted_at` is empty or within the last 7 days. A deletion still not accepted a day later is logged and reported to Sentry as `AnalyticsDeletionOverdue`. Run the command when that report comes, when a deletion printed `PostHog: not deleted`, or when the API has been down: it asks the same accounts at once, at most 1,000 in one call, and exits 1 while any is still refused. Asking twice does no harm.

## After a restore from a backup

A backup made before a deletion brings the account back. Re-apply every logged deletion:

```sh
node apps/api/dist/delete-account-command.js --again            # how many came back
node apps/api/dist/delete-account-command.js --again --confirm  # delete them again
```

It deletes every account in `deleted_accounts` that exists again, with its people, and only those, then asks PostHog again for each, since a restored account may have sent events since the backup. It prints how many came back, were deleted again, were busy, were refused (no `TOKEN_KEYS`) and failed, each account in its own transaction; it exits 1 on any refusal or failure, 2 when only busy ones are left. Do this as step 4 of a real restore (`docs/backup-and-restore.md`), with the rows exported from the damaged database in step 2 added back to `deleted_accounts` first, and **with the worker still suspended** until it reports 0 found: a restored account's scheduled posts would otherwise be posted.

The log holds account ids only, so a request that removed only an address (a launch-list address, or a person with no account yet) is not in it. After a restore, run `--email … --confirm` again for each such request from the last 7 days, taken from the privacy@ inbox.

## Tests

`apps/api/test/delete-account.test.ts`, against real Postgres:

- A second account's rows in every table are counted before and after, and never change.
- A table added to the database fails the test until its rows are accounted for, so the command cannot miss a new table.
- The dry run changes nothing. A post being sent stops the deletion, including a claim caught between its update and its commit. After a deletion the worker finds nothing to claim.
- What PostHog holds (against a stand-in PostHog): one call with the account's id, its events and recordings; a refusal leaves `analytics_deleted_at` empty and `--analytics` asks again; the dry run asks nothing; a missing personal key refuses before deleting anything; an event sent just before the deletion reaches PostHog before the delete, and one sent after is dropped; `--analytics` asks again for 7 days after a yes, keeping its time; a deletion repeated while one waits is not marked by the earlier ask; the wait after `--again` counts from the new deletion.
- Running it twice changes nothing more. An address only on the launch list is removed. `--again` deletes only accounts the log names.
