# Architecture

As of 8 Dec 2026. The decision and costs are in the Decision Register and Blueprint section 3; this file describes the code. Read the sections for the area you touch:

- **Pieces, posting, the engine:** Pieces · How a post goes out (the states, the steps, the outcomes) · Queue (its settings) · Connections · Status check · Analytics (with the dashboards' tiles) · Error reports · Browser tests · Load test
- **The app's features:** Drafts · Schedule and approve · One post to several accounts · Social accounts and networks (with the shared base for more networks) · Plans and limits
- **Sign-in and safety:** Sign-in · AI assistants (how they sign in, what they may do) · Access (what the web proxy passes on) · Request bodies · Speed
- **Hosts and hosting:** Hosts (the site and the app, signed out straight to sign-in, Email me at launch, the legal pages, deleting an account) · Hosting (where each service runs)
- **Known gaps,** at the end, by area, each with the date it was last confirmed. The dated records (`docs/security.md`, `docs/load-test.md`, `docs/backup-and-restore.md`) hold no open item that is not there.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| Web app | `apps/web` (Next.js) | What users see. Hosted on Vercel. On the hosted copy it serves two hosts (see "Hosts"): the public pages on builtiz.com, the app on app.builtiz.com. The app frame; Write, which shows the list of drafts and the open draft side by side (one at a time on a narrow window); and the Calendar (`/calendar`: Day, Week and Month of the account's posts). Write's list has a filter: Drafts, Scheduled, Posted, and Failed while there are failed posts. Approvals (`/approvals`) lists the drafts AI assistants wrote, with Approve all ("AI assistants"). The other menu items open a page that says it is not ready. Every screen is built from shared components on one set of tokens (`docs/design-system.md`): Tailwind 4, shadcn/ui on Radix, and Lexical for the post editor. |
| API | `apps/api/src/main.ts` (NestJS) | HTTP API under `/api`. Signs people in; saves drafts; creates posts and schedules them. |
| Worker | `apps/api/src/worker.ts` | Same code and image as the API, different command. Takes due jobs and publishes. |
| Migrations | `apps/api/src/migrate.ts` | Applies `packages/db/migrations`. Runs before each API deploy. |
| Database | `packages/db` (Drizzle, Postgres) | Schema, client, migrations. |
| Shared shapes | `packages/contracts` | The shapes and limits the API answers in and the web app reads, written once, with checks the web app runs on every answer. |
| Connectors | `packages/connectors` | One connector per network behind one contract, and each network's rules as data that the composer and the poster both read. Bluesky, LinkedIn, Mastodon and X are live; Threads is built and offered once its app values are set; Telegram is built and offered with no values of Builtiz's (each person's own bot). Never touches the database or the queue (`docs/connectors.md`). |
| Queue | `packages/queue` (pg-boss) | The only place that touches pg-boss. Jobs live in Postgres; there is no Redis. |
| Analytics | `packages/analytics` (posthog-node) | The only place that touches PostHog's server library. A catalogue of events whose fields are enums, numbers, booleans or our own ids, so no person's words can be sent; one gate that reads the account before every send (`accounts.analytics_off_at`, "Share how I use Builtiz"); off without `POSTHOG_KEY`. The API and the worker send the app's events through it ("Analytics"). |
| Error reports | `apps/api/src/error-reports.ts`, `apps/web/lib/error-reports.ts` (Sentry) | The only places that touch Sentry's SDKs. Off without `SENTRY_DSN` (API, worker) or `NEXT_PUBLIC_SENTRY_DSN` (web, at build). Each report holds an error's type, its code and where it happened, never its words ("Error reports"). |

## How a post goes out

The queue part of the v1 publishing pipeline, on the `posts` table: one row per post on one social account (a draft can have one such post per social account). It was built 19 and 20 Nov 2026 and is proven by the load test (`docs/load-test.md`). A post goes out once, or ends failed with nothing sent, or ends "checking" until a check settles it. Nothing a crash, a restart or a deploy does can make it go out twice, and nothing leaves it stuck.

States of `posts.status` (the one table of them; the words people see are in `docs/ui-copy.md`):

| State | Means | Leaves by |
|---|---|---|
| `scheduled` | Waiting for its time | The claim (to `publishing`) |
| `publishing` | Claimed; an attempt row says how far it got | The outcome, or the sweeper |
| `posted` | The network has it, once | Final |
| `failed` | Not posted, and the network said so or a check proved it | Final (the person schedules it again) |
| `unconfirmed` (shown as "Checking") | Sent, reply lost: not known yet | The check: found is `posted`, absent is `failed`; a network that cannot say leaves it, with the problem `unclear`, for the person to settle |
| `on_hold` | Waiting for its social account, which needs reconnecting or was disconnected. Written from `publishing` when the network refuses the sign-in before writing anything, and from `scheduled` by a disconnect or when the account is marked. With billing on, also written from `scheduled` by the claim with the problem `needs_plan` (Plans and limits). Nothing is sent while it waits | A reconnect, back to `scheduled` if its time is still ahead (never a `needs_plan` hold, which the claim makes at its time: the person schedules it again); otherwise the person schedules it again or moves it to drafts |
| `canceled` | Moved back to drafts by the person. Written only from `scheduled`, `on_hold` or `failed`; nothing in the engine reads it, so a stale job finds nothing to claim | Final, or Undo within 60 seconds back to `scheduled` |

Each attempt row has a phase: `preparing` (claimed, nothing sent), `sending` (the request may have left), `done`, `abandoned` (the sweeper took it back; it can no longer arm).

1. `POST /api/drafts/:id/schedule {revision, publishAt}` (Schedule, below) copies the draft's words into a row with status `scheduled` and sends a job that starts at `publishAt`, both in one transaction (`inTransaction` in `packages/db`; the queue writes its job on the same connection). A post is never saved without its job. Jobs carry only the post ID and are keyed by lane: the post's social account (the account, for the test network), so one social account has one post going at a time.
2. The worker (`worker.ts`) runs up to `PUBLISH_CONCURRENCY` posts at once (default 10), polling every second.
3. `claimPost` (`publisher.ts`), one transaction: the post moves to `publishing` only if it is still `scheduled`, due by the database clock, past its `not_before` time, and `PUBLISHING_PAUSED` is not set; an attempt row is written in phase `preparing`. A duplicate job or a second worker finds nothing to claim.
4. `sendClaimed` first prepares (for a social account: renews the sign-in when due, saves the post's key, marks links, builds the link preview; it never creates a post, so a failure there means nothing was sent). It then arms the attempt (`preparing` to `sending`, refused if the sweeper abandoned it), calls the network once (20-second timeout, no retry inside), logs the outcome, and records it with the post's new state in one transaction, retrying the write for up to 9 minutes.
5. `checkPost` reads the network by the post's key: found is `posted`, absent is `failed`; a network that cannot say leaves it `unconfirmed` with `unclear`, and the person is asked; a read error throws and the queue retries it with growing waits. A late success always wins over `failed`. The read uses a sign-in renewed when due, under the same row lock as a send (X's single-use refresh token); a pass the network refuses as ended (`PassExpired`) is renewed once and read again; a network that reads back by words without a sign-in (disconnected) answers "cannot say". Before a retry, the network is read after any armed try; on a network whose rules say it refuses before writing (`refusesBeforeWriting`, X), only when an earlier try may have posted (armed, with no answer or a lost one; decided 28 Nov 2026): a try X refused (a limit, Builtiz's hold, a sign-in) wrote nothing, so it is not read for. Threads can store a post and still answer with a limit, so it keeps the read. Found is posted; "cannot say", or a match another post holds, sends nothing and asks the person. A check that leaves the person asked queues no further read, and `checkPost` never reads or fails a post waiting for the person. Reconnecting the account clears the question and reads again only for posts that could not be read for want of a sign-in; one the network itself left in doubt (a duplicate, more posts than it reads) stays with the person.
   A send X refuses as a duplicate of the account's words (`alreadyThere`): on a first try (no try of this post, nor of another post of the same draft on that account, may have posted) nothing of ours can be up: `failed` with `duplicate` at once, with no read. Otherwise it is looked for at once over X's duplicate window (a day): found and not held by another post here, `posted` with that link; absent, held elsewhere, too many posts to read or any read error, the person is asked (the usual check reads only from the post's own time and would miss an older post). A check that finds words another post here holds answers "cannot say", never "absent". A reconnect refused as someone else, on a network with one live sign-in per person (X), saves the new sign-in onto that someone else when they are connected here, under the row locks; otherwise it is ended at the network.
6. `sweep` (`sweeper.ts`, every 5 minutes, one run at a time): a claim that never armed within 10 minutes goes back to `scheduled` (attempt `abandoned`); a send with no outcome after 10 minutes becomes `unconfirmed`; a `scheduled` post more than 10 minutes late gets a fresh job (the late drain; a duplicate job is harmless because of the claim); an `unconfirmed` post with no check in the last hour gets one, except one waiting for the person (`unclear`): on X each read is paid.

Outcomes of a try:

| Outcome | When | Then |
|---|---|---|
| Posted | The network confirmed | `posted` |
| Not sent | Provably before the request left: connect refused, name not found, connect timeout, or failed before writing | Back to `scheduled` with a back-off (1, 2, 5, 10, 20, 30, 60 minutes, then hourly) and a fresh job |
| Rejected | A definite refusal (4xx other than 429) | `failed` |
| Unknown | A timeout after sending, a reset, a 5xx, and a 429 from a network that does not say it refused before writing | `unconfirmed` and a check job |
| Sign-in refused | The network refused the sign-in before writing anything. A pass that only ended is renewed and the post sent once more first | `on_hold`; the social account needs reconnecting |
| Limited | The network refused before writing anything and named a time | Back to `scheduled`, not before that time, with a fresh job |
| Held by Builtiz | Builtiz's own account at the network cannot post (see "The shared base for more networks") | Stays `scheduled` until the retry time |

The publisher has one network, `networkRouter` (`networks/network-router.ts`). A post with a social account goes through that network's connector; a post with none goes to Builtiz's test network, as before: `fake-network.ts` in the same process, or `http-fake-network.ts`, which calls the load test's fake network server over HTTP when `FAKE_NETWORK_URL` is set. The test network is in the worker's memory, so a restart forgets what it holds.

## Drafts

A draft is one thing to say, before it is approved or has a time. Pressing Schedule turns it into a post (next section).

| Table | Holds |
|---|---|
| `drafts` | `account_id` (a link to `accounts`, with no default, so a draft saved with no account fails loudly), `title`, `revision` (the count of saves), `created_at`, `updated_at` (to the millisecond), `deleted_at`. Indexed by account, edit time and id for the list |
| `draft_texts` | The words for one family of networks (networks that take the same kind of text): `draft_id`, `network_family`, `text`. One row per draft and family. Only `short` (X, Bluesky) exists today, so a draft has one row; more families are more rows and a wider check constraint |

| Route | Does |
|---|---|
| `POST /api/drafts {id?, title?, text?}` | Saves a new draft. The caller may choose the `id` (a UUID): the same request sent again answers the first draft (200) and makes no second one |
| `GET /api/drafts?q=` | The account's drafts, newest edit first, each with the first 140 characters of its text. 50 to a page; `next` is the mark to send as `after` for the following page, and `total` counts all the account's drafts. With `q`, only drafts whose title or text holds those words, in any letter case; `%` and `_` are plain characters |
| `GET /api/drafts/:id` | One draft: `id`, `title`, `text`, `revision`, `createdAt`, `updatedAt` |
| `PATCH /api/drafts/:id {title?, text?, revision}` | Saves a change to the revision the caller read |
| `DELETE /api/drafts/:id` | Sets `deleted_at`. The row stays and is hidden from every read |
| `POST /api/drafts/:id/restore` | Undoes a delete: the draft is back as it was |

Rules, each with a test (`apps/api/test/drafts.test.ts`):

- **Account.** `currentAccount(request)` (`account.ts`) answers the signed-in person's account. Every draft query (`drafts.ts`) takes the account and puts it in its `WHERE`, so an id that is not the account's answers "not found", the same as a deleted or missing one.
- **Two saves at once: a save from an older copy is refused.** `revision` counts the saves and goes up by one on each. It is not a history: earlier words are not kept. A save runs `UPDATE … WHERE revision = $n` in a transaction, so of several saves made at the same moment one wins and the others answer 409 with a plain sentence. The API never replaces a newer text with an older copy. The composer then asks the person which text to keep, showing the other text; the saver's tests cover that choice.
- **Limits.** A title holds 120 characters and a text 10,000, counted as the database counts them (an emoji is 1 or more). The API refuses more in plain words, and a check constraint on each column is the backstop. Text the database cannot hold (a NUL character, half of an emoji) is refused the same way. The 280 the composer counts against is a constant in `apps/web/lib/drafts-api.ts` until the network rules exist; the editor marks the text past it.

The saving rules are plain code in `apps/web/lib/draft-saver.ts`, with their own tests (`draft-saver.test.ts`, run by `pnpm test`); the composer only shows what the saver says. One list of drafts lives in the browser (`drafts-store.ts`): the Write screen and the menu's count read it, and a save changes one row in it without reading the list again. The saver saves 0.8 seconds after typing stops, one save at a time, and tries a failed save again by itself after 2, 5 and 15 seconds. Until the API has the text it is also kept in the browser's local storage under the account's name, when the browser allows that, so a failed save, a reload or a closed tab keeps the text in that browser; it is sent again when the draft is next opened there. Kept text is sent with the revision it was typed on, so if the draft changed in between, the person is asked which text to keep. If the draft is gone, the kept text is shown with a button to save it as a new draft.

## Schedule and approve

Built 21 Nov 2026. Pressing Schedule on a draft is its approval (decided 19 Nov: a post the person writes is scheduled when they press Schedule). A `posts` row is one post on one social account. Since "One post to several accounts" (24 Nov) a draft can have one live post per social account; see that section.

| Column | Holds |
|---|---|
| `posts.account_id` | Whose post it is: a link to `accounts` (text until migration 0004) |
| `posts.draft_id` | The draft it was approved from. A draft has at most one post that is not `canceled` per social account, and one on the test network (`posts_draft_live_idx`, a partial unique index on the draft and the social account, the test network read as the zero id), so Schedule pressed twice, or in two tabs, makes one post per account |
| `posts.text` | The words as approved, copied from the draft. Later saves of the draft change the post only through Update post |
| `posts.approved_at`, `posts.canceled_at` | When Schedule (or Update post) was pressed; when it was moved to drafts |
| `posts.status` | Adds `canceled`: moved to drafts or undone, will never post |
| `posts.publish_at` | Now kept to the millisecond, so a page of the list ends exactly where the next begins |
| `accounts.time_zone` | The account's time zone, a city name. Empty until the first Schedule, when the browser's zone is taken; changed in Settings |

| Route | Does |
|---|---|
| `POST /api/drafts/:id/schedule {revision, publishAt}` | Locks the draft, checks the revision the person saw, the words (within each chosen network's limit, from its rules: "Social accounts and networks") and the time (at least 1 minute and at most a year ahead, by the API's clock), then writes the post and its job in one transaction. 201 with the post; 200 with the same post when the draft is already scheduled. With `now: true` in place of `publishAt` it is Post now: the post waits 15 seconds (`POST_NOW_SECONDS`), so Undo (Move to drafts) can still stop it, and is then claimed like any other. When the draft's post failed, the same call is Schedule again: it sets the failed post aside and writes the new one, or answers 409 while a late "posted" could still arrive |
| `GET /api/posts?view=scheduled\|posted\|failed&after=&q=` | Failed: every failed post, newest first, any date. Scheduled: every post still on its way (Scheduled, Posting now, Checking), soonest first; failed posts are only in Failed. Posted: newest first. 50 to a page; `total` counts the view. `q` keeps only posts whose words or title hold it (at most 100 characters; `%` and `_` are plain); `total` still counts the whole list |
| `GET /api/posts/counts` | How many posts each of Write's lists holds (`scheduled`, `posted`, `failed`), from one walk of `posts_account_status_idx` |
| `GET /api/posts?from=&to=` | The Calendar: every live post (any state but canceled) from `from` (included) to `to` (left out), soonest first, at most 62 days and 1,000 posts (`complete` is false when there were more) |
| `GET /api/posts/:id` | One post. A canceled one answers "not found" |
| `PATCH /api/posts/:id {publishAt, ifPublishAt?}` | Change time, only while `scheduled`, with a fresh job in the same transaction. With `ifPublishAt`, only while the post is still at that time; otherwise 409 "This post's time changed somewhere else. Nothing was changed." (Undo sends it, so it never undoes a later change) |
| `POST /api/posts/:id/update {revision}` | Update post: copies the draft's words at that revision into the post, which keeps its time |
| `POST /api/posts/:id/cancel` | Move to drafts, from `scheduled` or `failed` |
| `POST /api/posts/:id/restore` | Undo of Move to drafts, within 60 seconds, while its time is still ahead and the draft has no other post |
| `PATCH /api/account {timeZone?, assistantPostEmails?}` | The account's time zone, and its email notices before an assistant posts ("AI assistants"). Answers both; `GET /api/me` answers them too |

A post answers its state in the glossary's words: `scheduled`, `posting`, `posted`, `checking`, `failed`, and `network: 'test'` until a social account is connected. `changed` is true when the draft's words differ from the post's. Until 24 Nov a draft answered its one live post as `post`; since "One post to several accounts" it answers `posts`, every live post, oldest first. A draft with a live post is not in the Drafts list or its count, and cannot be deleted until it is moved to drafts.

Rules, each with a test (`apps/api/test/posts.test.ts`, `migration-0004.test.ts`):

- **A person's change and the worker's claim never both win.** Change time, Move to drafts and Update post each change a post only while it is `scheduled` (Move to drafts also from `failed`), in a conditional UPDATE or under the post's row lock, the same way the claim moves it. Ten cancels raced against ten claims: each time exactly one won. Once posting has started, the answer is "Builtiz is posting this now. Nothing was changed.", or, for an edit, "The earlier text was posted. Your changes were not."
- **Change time needs no change in the engine.** The job queued for the old time may still run; the claim then finds the post not yet due (`publish_at <= now()`) and skips it, and the fresh job claims it at the new time. Moved earlier, it posts once at the earlier time.
- **Never at a moment the person did not choose.** A time that has passed, or is under a minute away, is refused; so is an Undo whose post time passed meanwhile.
- **Update post uses only words the person saw.** It names the draft revision; a newer save is refused. The post's row is locked while the words are copied, so the claim either waits and posts the new words, or came first and the edit is refused.
- **Migration 0004 keeps every earlier post, and none goes out without a new approval.** Posts of `local` (the one person before sign-in) move to the oldest account; any other name that is not an account moves to one new account with no owner. Moved posts still waiting (scheduled or failed) are canceled, with `canceled_at` set to when they were made so Undo cannot bring them back; their drafts are in Drafts. Posted ones stay as history, and unconfirmed ones stay as they are for the check to settle. Each post gets a draft of its own with its words.

The publishing engine changed in three places only: the `account_id` type, the `canceled` status (which only these routes write and nothing in the engine reads), and `publish_at` to the millisecond. `publisher.ts`, `sweeper.ts`, `worker.ts` and `packages/queue` are unchanged. The load test makes real accounts and drafts for its posts.

Speed, measured 21 Nov 2026 against 100,000 posts with 10,000 in one account (the middle of 5 runs): a page of the Scheduled list 1.3 ms (walks `posts_account_publish_at_idx`, reads 51 rows plus the ones of other states it passes), the Posted list 0.2 ms (the same index backwards), each list's count under 1 ms (`posts_account_status_idx`, index only), the Drafts list 2.4 ms and its count 12 ms (the account's drafts less its live posts; checking each draft against the posts took 53 ms). The Calendar's range read (`from`/`to`, 42 days), against 50,000 posts in 50 accounts: 0.6 to 1.4 ms, a bitmap scan of `posts_account_publish_at_idx` reading only that account's rows in the range.

## One post to several accounts

Built 24 Nov 2026 (decided the same day: one shared text plus an optional version per network; Schedule schedules what fits and says what it left out). A `posts` row stays one post on one social account, so the claim, attempts, sweeper and checks are unchanged: what a person calls "a post" is the draft's live posts, one per social account.

| Table | Holds |
|---|---|
| `draft_versions` | A draft's words for one network when they differ from its shared words (`draft_texts`): `draft_id`, `network` (`bluesky`, `linkedin`), `text` (at most 10,000 characters). One row per draft and network. No row: the network posts the shared words. Editing the shared words never changes a version. Reached only through its draft |
| `draft_social_accounts` | The social accounts a draft is set to post to (the chips ticked): `draft_id`, `social_account_id`, `created_at`. One row per draft and social account; deleted with either. Not words, so not part of the revision. Reached only through its draft. Schedule adds the accounts it posts to (never removes them); moving a post to another account adds the new one and drops the old one unless another live post of the draft is on it; "Post them on Bluesky" (test-network posts moved onto a social account) adds it, and its Undo drops it again, also when the person had chosen it before; migration 0008 filled it from the live posts there were. A chip change leaves a disconnected account's row alone, so it is chosen again on reconnect |

| Route | Does |
|---|---|
| `GET /api/drafts/:id` | Also answers `posts` (every live post, oldest first; replaces `post`), `versions` (`{ bluesky: "…" }`, only networks with their own words) and `socialAccountIds` (disconnected ones left out) |
| `PATCH /api/drafts/:id {versions?}` | A version is the person's words: it rides the same revision as the text. A text sets it, `null` clears it |
| `PUT /api/drafts/:id/social-accounts {socialAccountIds}` | Replaces the set; no revision; safe twice. Refuses an id that is not the account's or is disconnected |
| `POST /api/drafts/:id/schedule {socialAccountIds}` | Under the draft's lock, for each chosen account with no live post (or a failed one, or one on hold whose account is connected again, set aside first; one on hold whose account still needs reconnecting keeps its time, and the reconnect posts it): a post with that network's words (version, else shared) and its job. An account that has a live post keeps it, so pressing twice, two tabs, "Add to this post" and "Try again on LinkedIn" are the same call. All or nothing over what is sent for words: words over a network's limit name it and nothing is written; the web sends only what fits. Not for a network's count: an account whose count is full (a daily cap, an allowance, asked under a lock per account) is left out, stays chosen, and the others are written; only a press where nothing fits is refused. Answers `{ posts, leftOut }` (`leftOut`: `socialAccountId`, `problem`, `until`, `reason`), and the web names a left-out account the screen had shown as going. The older single `socialAccountId` still works |
| `POST /api/drafts/:id/cancel` | Move to drafts for the whole post: every scheduled or on-hold post, and a failed one only while nothing of the draft is posting, checking or posted (so a partly posted post keeps its Failed row); the others stay and are answered in `kept`. Undo is per post (`restore`), refused only when the draft has a live post on the same account again |
| `POST /api/drafts/:id/update {revision}` | Update post for the whole post: every post still scheduled takes its network's words; all or nothing |

`changed` on a post now compares its words with its own network's newest words. Write's counts (`/api/posts/counts`, a list's `total`) count drafts, as people see posts: a partly posted post is once in Posted and once in Failed. `posts_account_status_idx` gained `draft_id`, so these counts read the index alone.

The publishing engine changed in one place: the queue's one-at-a-time key (`schedulePublish`'s `lane`) is the post's social account, not the account, so a hung LinkedIn send does not delay a Bluesky post due at the same minute (`apps/api/test/queue.test.ts`). Rules, each with a test (`apps/api/test/several-accounts.test.ts`): one post per draft and social account under two tabs with different account sets; ten deliveries of each post's job send once per network; a refusal, a lapsed sign-in or a lost reply on LinkedIn leaves the Bluesky post alone; Schedule again replaces only the failed account's post; a post on hold for an account that still needs reconnecting keeps its time when another account is added; every queue call (schedule, restore, Change time, a move to another account, the sweeper, a reconnect, a retry) uses the post's lane; another person's draft, versions, choice and social accounts answer "not found" or "not connected".

Names: the database, the API and the contracts call a draft's chosen accounts `socialAccountIds` (`draft_social_accounts`); the web's code calls the accounts one press sends to `targets` (`TargetAccount`, `lib/post-targets.ts`), a word for code only that no screen shows.

Speed, measured 24 Nov 2026 on 30,000 drafts and 29,972 posts (one account: 600 drafts, 597 live posts): the counts 0.25 ms (index only, no heap fetches), a list page 0.3 ms, a draft's posts, versions and chosen accounts under 0.1 ms each.

### The page and the rail (25 Nov 2026)

The composer was redesigned around the network as the unit (Direction A in the Decision Register). Two pieces of data came with it; the rest is the web app (`components/network-rail.tsx`, `schedule-bar.tsx`, `message-card.tsx`, `write-fold.tsx`; the rules in `lib/network-rail.ts`, `lib/schedule-bar.ts`, `lib/saved-choices-store.ts`, `lib/link-card.ts`, `lib/save-state.ts`, `lib/toast-time.ts`).

| Table | Holds |
|---|---|
| `saved_choices` | A name the person gave to a set of their social accounts ("Save this choice"): `id` (chosen by the caller, so a save is safe twice), `account_id`, `name` (1 to 40 characters, once per account whatever its capitals), `social_account_ids` (uuid array, each the account's own when saved; a disconnected one is left out when read and comes back if connected again), `created_at`, `updated_at`. At most 20 per account, counted under a lock on the account's row; a choice whose accounts are all disconnected is deleted when the next one is saved (the composer cannot show it, so it must not count or hold its name). The web asks for 24 characters at most, so a chip stays short; the API allows 40 for other callers. Migration 0009 |

| Route | Does |
|---|---|
| `GET /api/saved-choices` | The account's saved choices, oldest first (the order chips appear; an Undo of a delete saves the choice again, so it comes back last) |
| `PUT /api/saved-choices/:id {name, socialAccountIds}` | Creates or replaces one; also renames; Undo of a delete is the same PUT |
| `DELETE /api/saved-choices/:id` | 204, or 404 with a sentence |
| `GET /api/link-previews?url=` | The card a network will show for a link: `{ url, site, title, description, image }`, the picture as a `data:` address of at most 150 KB or null. Read through the guarded client (`networks/guarded-http.ts`), never an address inside our own network; http and https only, 2,048 characters at most; kept in memory per address (500 entries and about 8 MB in all: a card 10 minutes, a miss 2), and two reads of one page at once share one. Each account reads 30 new pages a minute and the server 16 at once; past that a 429 with a sentence. A page that cannot be read answers 404 with a sentence, and the web shows no card |

### The Calendar in the browser

Built 21 Nov 2026 (decided that day: built by hand with no calendar or drag library). Since 22 Nov it has Day, Week and Month; the lists of posts are Write's filter (`/?view=scheduled|posted|failed`), and an old `view=list` address opens Write. Its rules are plain code with tests in `apps/web/lib`:

- `calendar-dates.ts`: the days a view shows (the week starts on the day the browser's language says, else Sunday), the range of moments read for them, the day a post is drawn on, the toolbar's title, the suggested times of a day, and what a drop does. Days are dates on the account's clock, moved by calendar days, never by 24 hours, so a day with a clock change keeps its 23 or 25 hours.
- `calendar-store.ts`: the posts of each range shown, read once and kept in memory per account. A change made here (Schedule, Change time, a drag, Move to drafts, Update post) changes the one row in every range that holds it, with no request; `posts-store.ts` passes each change on. A range on screen is read again only while something in it may change by itself (due within 5 minutes, Posting now, Checking), every 15 seconds and only while the tab is visible. An answer asked for before a change made here never brings the old row back.
- `calendar-moves.ts`: a dragged post shows at its new time at once and goes back with the API's sentence if the API refuses (posting already started); a draft dropped on a day is read first, and the press schedules the revision the dialog showed.
- `calendar-address.ts`: the view and date live in the address (`/calendar?view=week&date=2026-11-23`), so Back works. `/week` opens `/calendar`. A post opened from the Calendar carries the way back (`/drafts/<id>?back=/calendar?…`); only a Calendar address is followed.
- `pointer-drag.ts`: dragging by pointer events (the browser's own drag and drop never delivered a drop: measured `pointerdown, dragstart, pointercancel, dragover, dragend`). Every card and chip can be picked up, so a drag always answers (`releaseAnswer` in `calendar-dates.ts`: a post that cannot move says why, a day that has passed says so). A press is not a drag until the pointer moved 6 px; the place under the pointer is found by `data-drop` marks; a release there drops, anywhere else or Escape changes nothing; the click after a drag is swallowed once. Mouse and trackpad only; touch moves posts with the card's menu.
- `calendar-moves.ts` keeps moves safe: one move per post at a time, a refused move reads the post again and shows it as it is, Undo puts it back only while it is still where the move put it (it sends `ifPublishAt`, so the API checks that in the same change), an Undo that got no answer stays offered, Change time from a sheet takes the same one-move-per-post turn, and a newer move's toast replaces the older Undo. While a move's toast shows, the same Undo is in the post's "…" menu (`undo-offers.ts`).
- `posts-store.ts` holds the counts of Write's lists from one read (`GET /api/posts/counts`), kept right by each change made here and read once more only when a change is to a post no list here holds, or a list's own total disagrees; and the search words of the lists of posts (`q`), sent 200 ms after typing stops.
- `posts-store.ts` also holds the Failed list (`GET /api/posts?view=failed`), which the failed line reads; a post the Calendar sees fail reads it again, once per post (`failedToRead`). Scheduled no longer holds failed posts.

The composer always shows when a post posts: a date field and a time field (`readFields` in `schedule-times.ts`), starting on the time a suggested time asked for (`/drafts/new?at=`) or the next open time (`next-free-time.ts`) over the posts of the next 30 days, read as one Calendar range. "Schedule" schedules at what the fields show; for a scheduled post, changing them offers "Save time" (Change time with `ifPublishAt`, and Undo).

A post opens over the Calendar, not instead of it: `/calendar?view=month&date=2026-11-22&post=<draft id>` (or `&new=<time>`) draws the composer in a panel (`readPanel` in `calendar-address.ts`), with the Calendar still mounted behind it. A new post's address changes from `&new=` to `&post=` when it is first saved, and the composer stays as it is (`useDraftSaver` tells the panel instead of writing the draft's own address).

Post now (`postNow` in `schedule-actions.ts`) schedules the saved revision with `now: true`; the API sets the time 15 seconds ahead, the message holds Undo (Move to drafts) for that long, and then the one post is read every few seconds until it is posted or failed (`nextSettleCheck` in `post-watch.ts`), so the pane, the lists and the Calendar show the outcome at once.

A scheduled post's edited words never stay out of the post in silence: its pane has one "Update post" for the words and the time, and leaving it with words the post lacks, or with a time chosen in the fields but not applied, shows a message that stays, whose "Update post" sends the revision saved at that moment for the account that left (`unappliedOnLeaving`, `updateAfterLeaving` in `schedule-actions.ts`).

The menu remembers where the person was in each place (`last-place.ts`, tested; `use-last-place.ts` joins it to the browser): for Write and for the Calendar, the last address of this tab and the scroll of the page and of its lists (`data-keep-scroll`), in session storage under `builtiz:last-place:<account>`. The menu's link to a place the person is not in opens that address and puts the scroll back; the link to the place they are in opens its start. Only an address of this app, in that place, is followed. A deleted draft is dropped from what is remembered, and put back by Undo (`dropDraft`, `putBack`). A sign-out removes every `builtiz:last-place:` key.

What the browser keeps of the Calendar belongs to the account: the ranges in memory (emptied at sign-out with the lists of posts), and the last view chosen, in local storage under `builtiz:calendar-view:<account>`. That key holds only a view's name; it stays after sign-out and is read only for its own account.

## Social accounts and networks

Built 22 Nov 2026 (the Connect Bluesky slice), and LinkedIn on 23 Nov (the Connect LinkedIn slice). A person connects their Bluesky account with an app password, or their LinkedIn personal profile on LinkedIn's own sign-in page; Schedule and Post now then post there, through the engine above. How to add a network and the contract: `docs/connectors.md`; the research: `docs/connectors-research.md`.

| Table or column | Holds |
|---|---|
| `social_accounts` | A person's account on a network, connected to Builtiz: `account_id` (whose it is), `network` (`bluesky`, `linkedin`), `network_account_id` (the permanent id at the network; a handle can change), `handle` (empty on LinkedIn, which gives no @name: the `name` stands for the account), `name`, `avatar_url` (the picture the person shows there, read at connect), `server_url` (Bluesky: the person's own server), `status` (`connected`, `needs_reconnecting`, `disconnected`), `problem`, `connected_at`, `disconnected_at`. One row per account, network and network account: connecting the same account again is the same row |
| `social_accounts.sign_in_ends_at` | When the network stops accepting the sign-in unless the person signs in again (LinkedIn: 60 days after they last did). Empty where Builtiz renews it (Bluesky), unless a renewal names an end it does not move. API: `signInEndsAt` |
| `social_accounts.sign_in_reminder` | The last reminder email sent before that end: `week` or `day`. Cleared at every connect, and when a renewal changes the end date |
| `connect_starts` | A connect started on a network's own sign-in page and not come back yet: `account_id`, `network`, `state_hash` (SHA-256 of the `state` sent to the network; the state itself is never stored), `social_account_id` (the account being reconnected, or empty), `return_path` (the page of Builtiz to go back to), `created_at`. Used once, good for 10 minutes; old rows are removed as new ones are made |
| `social_account_secrets` | One row per social account: the sign-in, encrypted, and `renewed_at`. No route answers it. Deleted at a disconnect. A Bluesky app password is never stored, only the pass Bluesky gave for it |
| `posts.social_account_id` | Where the post goes. Empty means the test network |
| `posts.post_key` | The key Builtiz chose for the post at the network (Bluesky: the record key), saved before anything is sent |
| `posts.url`, `posts.problem` | The post's address once posted; why it failed or waits, as one of our own codes (`PROBLEMS` in `packages/connectors`) |
| `posts.status` adds `on_hold` | Waiting for its social account. Nothing is sent while it waits |

| Route | Does |
|---|---|
| `GET /api/social-accounts` | The account's social accounts, oldest first, each with `state`, `problem`, `signInEndsAt` and how many of its posts are on hold; `turnedOn` (false when `TOKEN_KEYS` is not set); `offered`, the networks this copy can connect (LinkedIn only with `LINKEDIN_POSTING_CLIENT_ID` and `_SECRET`); `onTestNetwork`, the scheduled posts that go to the test network. A disconnected account is listed only while it has posts on hold |
| `POST /api/social-accounts/linkedin/start {socialAccountId?, returnPath?}` | Starts a connect (or a reconnect) on LinkedIn's page: writes a `connect_starts` row and answers `{address}`, LinkedIn's sign-in page with the same three scopes every time (`openid profile w_member_social`). At most 10 tries per account in 5 minutes, counted with Bluesky's connect. 503 when this copy has no LinkedIn app (`offered` leaves it out) |
| `GET /api/social-accounts/linkedin/return?code&state` (or `error&state`) | Where LinkedIn sends the browser back. Finishes the connect only for the account that started it, once, within 10 minutes; exchanges the code, reads the person's id, name and picture, and saves the connection as Bluesky's is saved (`saveConnection`). A reconnect signed in as another LinkedIn person changes nothing. Answers 303 to the page the person left, with `connected`, `again` and `held`, or `network` and `problem` |
| `POST /api/posts/:id/settle {posted}` | The person's answer for a post whose reply was lost on a network that cannot be asked (`problem: unclear`): posted, or failed so it can be scheduled again. Only such a post changes |
| `POST /api/social-accounts/bluesky {handle, appPassword}` | Connect and Reconnect. Looks up the handle, signs in at the person's server, and in one transaction writes the account, its encrypted sign-in, and schedules again every post on hold whose time is still ahead. A refusal answers a plain sentence and a `problem` code. At most 10 tries per account in 5 minutes |
| `DELETE /api/social-accounts/:id` | Disconnect: the sign-in is deleted here and ended at Bluesky; the account's scheduled posts go on hold and are kept |
| `POST /api/social-accounts/:id/test-network-posts` | Sets the account's scheduled posts on the test network to post on this social account, at their own times. Answers how many, and `undo`: the posts it took, sealed with `TOKEN_KEYS` and bound to the account and the social account (null for more than 1,000 posts) |
| `POST /api/social-accounts/:id/test-network-posts/undo {undo}` | Undo of that move, for 2 minutes: each post the move took goes back to the test network, only while it is still scheduled on this social account. The posts come only from the sealed value, never from the caller |
| `POST /api/drafts/:id/schedule` | Also takes `socialAccountId`. An id: that social account; one that needs reconnecting takes the post on hold, with no job, and a reconnect schedules it. `null`: the test network, refused once a social account could take the post (the web app always names the place, so a screen that still says "test network" never sends a post elsewhere). Left out: the oldest connected social account, else the oldest that needs reconnecting, else the test network. A post on hold is scheduled again like a failed one, and may name another social account |
| `PATCH /api/posts/:id {socialAccountId}` | Changes where a scheduled post goes, under the draft's and the post's locks, and queues it in the new account's lane. Refused in words when the draft already has a live post on that account ("This post is already on that account. Nothing was changed.") |

A post answers `network` (a network in the registry, or `test`), `socialAccount` (`id`, `network`, `handle`, `state`), `url` and `problem`; its `state` may be `on_hold`. On hold posts are in the Scheduled list and its count.

Rules, each with a test (`apps/api/test/connectors.test.ts`, `social-accounts.test.ts`, `guarded-http.test.ts`, `packages/connectors/test/rules.test.ts`):

- **Exactly once holds for a real network.** The claim is unchanged. The post's key is chosen once and saved before the first send; every later try uses the same key. A lost reply is settled by reading that key back (Bluesky answers exactly, with no sign-in). Before any second try, the network is asked whether the first already posted; if it did, nothing is sent. A used key stores no second record at Bluesky.
- **Each answer of a network means one thing,** written as a table with a test per row (`classifyCreate`): posted; not sent; refused; sign-in refused (on hold); limited (wait until the time named); unclear (check, never send again unchecked). Bluesky answers a refused sign-in and a limit before it writes anything; a server error is also what a used key answers, so it always goes to the check.
- **The app password is used once and never stored or logged.** Builtiz keeps the pass Bluesky gives, encrypted with AES-256-GCM from Node's own crypto (`networks/secrets.ts`): `keyId.iv.ciphertext.tag`, bound to its row, so a value copied to another row does not decrypt. Keys come from `TOKEN_KEYS` (newest first; any listed key decrypts, the first encrypts), on the API and the worker. Without it social accounts are turned off; a wrong value stops the start and is never echoed. `pnpm --filter @builtiz/api run keygen` prints a key. A test connects, fails a post and ends a sign-in, then looks for the app password and every pass in the log and in the tables.
- **One renewal at a time per social account.** `freshSecrets` locks the account's row, then its secrets row, reads the secrets again, renews and saves the new pass before anyone uses it, so a pass Bluesky replaced is never lost to a race. A pass that ended between the check and the send is renewed and the post sent once more: Bluesky says so before it writes. A sign-in not renewed for 30 days is renewed by the worker with each sweep (`renewQuietSignIns`), so it never reaches Bluesky's 90 days unused. A renewal may also tell when the sign-in now ends (`refresh` answers a `Renewal`, `{ secrets, signInEndsAt }`, instead of bare secrets): both paths write it to `sign_in_ends_at` in the same transaction, so a network Builtiz renews still gets the end date, the reminder and the end on time below. A changed date clears `sign_in_reminder`; the same date keeps it, so nobody is reminded twice. Bare secrets leave the date as it was. A renewal ahead of time (before a post) whose connector says the network only asked to wait (`RenewalDeferred`: a limit or a server error, while the sign-in still works) leaves the sign-in as it is, and the post goes with it; any other error stops the post, to be tried again; refused for good, or renewed because the network just refused the sign-in, it is said. A reconnect of an account already found to end (a private Threads profile) writes its new end at once (`Connection.possibleSignInEndsAt`). Both renewal paths lock the social account's row before its sign-in, the order connect, disconnect and a refusal use, so a renewal and a refusal of one account never deadlock (a test makes them meet). The account's row is locked `for no key update`, so a post or draft that names the account is saved while a slow network answers (a test holds a renewal and schedules a post). The date must be the network's fixed end: a connector never answers "now plus a time", or the reminder would come again at each renewal.
- **A refused sign-in holds posts, it does not fail them.** The account becomes `needs_reconnecting` and all its scheduled posts go `on_hold` at once. Reconnecting schedules again those whose time is still ahead, each with its job, in the same transaction. A post whose time passed stays on hold for the person (Schedule again, Post now or Move to drafts): Builtiz never posts at a moment the person did not choose.
- **A slow site never holds a post back.** Looking up mentioned handles and reading a linked page get about 30 seconds between them (a lookup already on its way may finish, so up to about 40); after that the post is sent without what was not found in time.
- **Undo and a new time keep what is true.** Undo of Move to drafts brings a post whose social account is not connected back on hold, not scheduled. A new time or a new social account ends a wait the network asked for.
- **The owner is emailed once when a social account stops accepting the sign-in** (`networks/reconnect-email.ts`), when the worker has `SMTP_URL`, `MAIL_FROM` and `APP_URL`: the fact, how many posts are on hold, that nothing was posted, the time with its city, and the link that opens Reconnect. Only the change from connected sends one. Without those settings the app alone says so.
- **A key can be replaced without a gap.** Put the new key first in `TOKEN_KEYS` and keep the old one after it; `pnpm --filter @builtiz/api run rekey` stores every sign-in, and Builtiz's app secret on each server (`server_apps`), again under the newest key and prints counts only; then the old key can go.
- **Disconnect keeps the posts.** Scheduled ones go on hold; posted, posting and checking ones are left as they are. A disconnect and the worker's claim never both win: the post is posted once or on hold.
- **An address from outside never leads inside.** The handle's server, a link in a post and every redirect are called through `guardedHttp`, which resolves the name itself, refuses any private, local or reserved address, plain http and odd ports, and connects to the address it checked. A handle must be named back by the account's own record, so one handle cannot point at another person's account.
- **The rules of a network are data** (`packages/connectors/src/rules.ts`): Bluesky takes 300 characters as a person sees them and 3,000 bytes; the test network keeps 280. The API refuses by the rules of the post's network, and the composer counts with the same function.
- **Links, mentions and hashtags are marked by Builtiz,** by their place in bytes; a mention whose handle leads nowhere stays plain text. The first link gets a link preview built from the page's own title, description and image; a page that cannot be read never stops the post.
- **LinkedIn signs people in on its own page** (`networks/connect-starts.ts`). The `state` is 32 random bytes, kept only as a hash, bound to the account that pressed Connect, used once and good for 10 minutes; a return for another account answers the same as an unknown one. The code is used once and never stored. The return path is a path on Builtiz only (`safeReturnPath`). The web proxy passes the return on as a page load from LinkedIn's site, with only `code`, `state` and `error`: it changes nothing without the one-time start.
- **A sign-in with an end date ends on time, before anything is sent into a refusal.** The sweep (every 5 minutes) marks every connected account whose `sign_in_ends_at` has passed as needing reconnecting, and its posts go on hold, as for a refused sign-in (`endLapsedSignIns`); a post that comes due between two sweeps finds the date in the router and goes on hold without a call. The quiet renewal never touches a network whose `renewal` is `person`. The worker emails a reminder 7 days before the end, and 1 day before only when posts are due after it, between 9:00 and 21:00 in the account's zone, by the database's clock, claimed by a conditional update so it is sent once; one that reached nobody is given back. The web app says it on the row and in a banner from 7 days before.
- **A post LinkedIn cannot be asked about is settled by the person.** A self-serve LinkedIn app cannot read a person's posts, so a lost reply is marked `unclear` at once (Checking, "Needs you"), the check leaves it so, and nothing sends it again; the person answers "It's on LinkedIn" or "It's not there".
- **Social accounts belong to an account.** Every route names the account; another person's social account answers "not found" or "not connected". `social_account_secrets` carries no `account_id` of its own: a row is reached only through its social account, which does.

For a local demo with no real account, `pnpm --filter @builtiz/api run bluesky-stand-in` starts a stand-in Bluesky server (port 4010, or `BLUESKY_DEV_PORT`) and `BLUESKY_DEV_URL` points the API and the worker at it. `pnpm --filter @builtiz/api run linkedin-stand-in` starts a stand-in LinkedIn (port 4011, or `LINKEDIN_DEV_PORT`) whose sign-in page waits for a real press of Allow or Cancel; `LINKEDIN_DEV_URL` points the API and the worker at it, with the two app values it prints. All of these are refused when `NODE_ENV` is `production`, which the image sets. `node loadtest/linkedin-e2e.ts` runs the API, the worker and the stand-in LinkedIn as separate processes and judges each case by the stand-in's ledger.

### The shared base for more networks (25 Nov 2026)

X, Mastodon and Threads are in every network list (`NETWORKS`, `SOCIAL_NETWORKS`, every network check, migration `0010_more_networks`), each a stub connector that says it is not built and is never offered until its own pull request fills it (Mastodon's did, 27 Nov 2026). The pieces each needs are built and tested once (`docs/connectors.md`, "The shared base"); each network's pull request fills only its own folder and files. Telegram came after the base (#92): its name joined each list with migration `0019_telegram`, and it signs in with the person's own bot token through the same form path as Bluesky's app password (`signIn: 'app-password'`), plus a list of the chats the bot was added to (`Connector.findChats`, `POST /api/social-accounts/telegram/chats`).

| Table or column | Holds |
|---|---|
| `social_accounts.text_max` | The account's own text limit where it differs from its network's (a Mastodon server's, X Premium's), read at connect. Empty: the network's |
| `server_apps` | Builtiz's app on one server of a network where each server registers apps (Mastodon): `network`, `server_url` (unique with it), `client_id`, `client_secret` (encrypted with `TOKEN_KEYS`, bound to the network and the address), `return_to` (the return address the app was registered with; when Builtiz's own address changes, the app is registered again). The server is called outside any transaction; two connects at once may both register, and the first app saved is kept. Not a person's data: one row serves everyone on the server |
| `connect_starts.server_url`, `connect_starts.code_verifier` | The person's server, for a connect by address; the PKCE verifier of the challenge sent to every network page, encrypted, bound to the state hash |
| `held_networks` | A network where Builtiz's own account cannot post for now (X out of credit): `network`, `held_at`, `retry_at`, `detail` (the network's words, for the owner), `owner_told_at`. Removed when a post goes out there |
| `publish_attempts.outcome` adds `held_by_builtiz`; `posts.problem` may be `held_by_builtiz` | A try refused because of Builtiz's own account: the post stays scheduled until `retry_at` |
| `posts_social_account_publish_at_idx` | One account's live posts by time: what a check before Schedule counts |

| Route | Does |
|---|---|
| `POST /api/social-accounts/:network/start {address?, socialAccountId?, returnPath?}` | For every network signed in on its own page. A network connected by address takes `address` (`@name@server`): its server is found, Builtiz registers there once, and the answer is that server's sign-in page. Refused in words: `address_shape`, `address_not_found`, `network_unreachable` |
| `POST /api/drafts/:id/schedule-check {places: [{socialAccountId, text}], publishAt?}` | Before Schedule, changes nothing: for each chosen account of a network that counts its posts, `leftOut` (`allowance_used`, `daily_cap`, until when) or `uses` (what it uses of an allowance). Another person's account is left out of the answer |
| `GET /api/social-accounts` | Also answers `counted`: the offered networks that count posts before Schedule, so the rail asks only for those |
| `GET /api/status` | Also fails, with a sentence, while a network is held, and answers `heldNetworks` |

Rules, each with a test (`apps/api/test/networks-base.test.ts`, `connectors.test.ts`, `packages/connectors/test/networks-base.test.ts`, `apps/web/lib/*.test.ts`): a network checked by its words never takes the same words posted before the post's time; a key a network names replaces Builtiz's only for its own try and is saved before the create; a wait before publishing comes before the try is armed; Builtiz's own hold keeps the post scheduled, fails the status and tells the owner once; one account per post is refused at Schedule, in a draft's accounts (an account holding a post that is not failed counts), in a saved choice, when a post moves and on the Undo of a take-off, and swapped with a sentence in the rail, except an account holding a post (on hold too), which stays while the other is refused; an account's own limit counts at Schedule and in the rail; two drafts pressed at once cannot both take the last post of an allowance (an advisory lock per account, not the account's row, which Schedule already holds shared); the connect by address registers once per server, even for two people at once, and refuses a code that comes back with another verifier.

The engine changes the publishing lane in three places, said here as the API's rules ask: the router passes a check by words and a network's own key (`network-router.ts`), allows a wait before publishing, and the publisher records `held_by_builtiz` (a post back to scheduled, like `limited`). The claim is unchanged.

## Plans and limits

Built 8 Dec 2026 (the billing slice, pull request 1; plan, names and stress cases in `docs/research/2026-12-08-billing`; the answers of 8 Dec in the Register). `BILLING` is `off` by default (a self-hosted copy, and the hosted copy until the launch gates pass): then nothing here runs, and every count is as before plans. `sandbox` applies plans only to the accounts in `BILLING_ACCOUNTS`; `live` to everyone. Read once at start-up by `readBilling` (`apps/api/src/billing/plans.ts`), which refuses a value it does not know, a mode other than `off` without `X_POST_CAPS=on`, and a plan named for an account under `live`.

- **The plans** are `PLANS` in `packages/contracts` (`apps/web/lib/site-prices.ts` re-exports it): `free` (no X, 15 posts a month off X, 1 account per network), `builder` (150 X posts, 25 with links, 2 per network), `pro` (300, 60, 5). Each post to each social account counts, by its own time in the UTC month.
- **Where the plan comes from:** `Billing.planOf(db, accountId)`. Until the provider's `subscriptions` table exists (pull request 2), a sandbox account's plan is named in `BILLING_ACCOUNTS` (`<id>=builder`; Free when none), and `live` answers Free; pull request 2 replaces both with the table, read for the environment `BILLING` names. Chosen so pull request 1 adds no migration while two other pull requests hold migration numbers.
- **Before Schedule** (`placeChecker`, `schedule-checks.ts`): with a plan, the plan's lock (`pg_advisory_xact_lock` on `plan:<account>`) is taken before the account's own. X on a plan with no X is left out (`needs_plan`). X's two monthly counts become the plan's, across every X account of the person, passed to the connector as `ScheduleInput.plan` in place of `XConfig.linkPostsPerMonth` (25 per account, which stays the count without a plan); the daily cap stays per X account. Off X, Free's 15 are counted in the engine across all the person's social accounts, with the places of the same press already let through (`earlier`), so one press to three networks cannot pass the last post three times. A month that is full leaves the account out as `plan_used` until the next UTC month. The rail's check answers `planUses` beside `uses`; with Free, every network is `counted`.
- **At the claim** (`publisher.ts`, `holdFor`, from `planHold`): the publishing engine changed in one named place. With billing on, the claim locks the due post's row, then the plan's lock, and counts the plan's X posts that went or are going that month (`posted`, `publishing`, `unconfirmed`, never those scheduled later in the month); past the plan's X posts or its posts with links, or on a plan with no X, the post goes `scheduled` to `on_hold` with `needs_plan` in the same transaction, with no attempt row and nothing sent. Only X is counted at publish. Every change to a waiting post locks the post's row before the plan's, so the two orders never cross.
- **Releasing a hold:** the claim holds a post at its time, so its time has passed: it waits for the person, whose post shows "Your plan did not cover this X post at its time." with Try again (Schedule again), and "Not covered by your plan" in lists; on an account that needs reconnecting, the reconnect comes first, never sent at a moment they did not choose. A reconnect never releases a `needs_plan` hold, and neither the reconnect's message, its email nor the account's count of posts on hold counts it. `releasePlanHolds` (`social-accounts.ts`) is for holds made ahead of their time (the billing job, pull request 2, when a plan ends): it schedules again those still ahead on connected accounts, in each post's lane, and on an account that needs reconnecting or was disconnected changes the reason to that, so the reconnect schedules it. Each is asked again at its claim.
- **Changes to waiting posts** (`overCount`): new words, or a new time in the same UTC month, add nothing to a plan's count of posts, so a smaller plan's counts do not refuse them (`keeps`; posts with links are still counted, since new words may add one); X's claim counts the post again at its time. A new time in another month, a post brought back and test posts moved onto an account are counted. A post moved to another account is left out of the count wherever it sits (`postId`).
- **Connecting:** `planRefusesConnect` locks the network account's own row first, then the plan's lock (Schedule and Undo hold an account's row shared and then take the plan's lock; a connect taking them the other way deadlocked, found in review and now a test that forces the crossing); a reconnect of an account still here is told from that row, before and again after the plan's lock; then, from the form, the start on a network's page (said before the person leaves) and its return: X on a plan with no X (`needs_plan`), a new account past the plan's accounts on the network (`plan_accounts_used`). A reconnect of an account still here is never refused.
- **Tests:** `apps/api/test/billing.test.ts` (the settings, each count at the UTC month's edge, the claim's too, a press to two networks, the rail beside a post already written, two presses at once, two claims at once for the last X post, a claim's hold scheduled again and sent once, both release paths, edits and moves after a smaller plan, two connects at once, Schedule against a reconnect, an account billing does not cover), `packages/connectors/test/x.test.ts` (the plan's counts in `xScheduleCheck`).

## Queue

`packages/queue` is the only place that imports pg-boss.

| Queue | Settings |
|---|---|
| `publish-post` | `singleton` per lane: the post's social account, or the account for the test network (a unique index, so it holds with two workers; a slow LinkedIn send does not hold back Bluesky); a run that throws or is lost runs again up to 3 times, 5, 10 and 20 s later (the claim makes a repeat harmless; "not sent" does not use these, it schedules a fresh job with its back-off); 90 s heartbeat refreshed every 15 s, 5-minute hard limit (`expireInSeconds`) through `job.signal` |
| `check-post` | Retries with growing waits up to an hour apart, about 6 hours in all |
| `sweep` | Every 5 minutes, one at a time |

| Setting | Value | Why |
|---|---|---|
| Supervise and monitor intervals | 15 s | A killed worker's job is freed in about 105 s (90 s heartbeat plus the interval), not 150 s |
| Posts at once per worker | 10 (`PUBLISH_CONCURRENCY`) | The first baseline sent one a second |
| Graceful stop | 80 s | Finishes sends inside the host's 90 s window |
| Database pool | posts at once + 2; pg-boss 4 | The connection budget (next section) |

The API only sends jobs: it neither migrates nor supervises the queue. `migrate.js` runs the Drizzle migrations and `installQueue` (pg-boss's tables, the queues and the sweep schedule). The worker's queue client supervises, with 15-second supervise and monitor intervals.

On the host the API's pre-deploy step runs `migrate.js`, while the worker starts on its own. The worker waits (`startup.ts`) until every migration it ships is applied and the queue is installed, checking every 5 seconds for up to 15 minutes, so new worker code never runs against older tables. A database it cannot reach is not waited out: the host restarts the worker. While it waits it writes no heartbeat, so `/api/status` reports that posting has stopped.

## Connections

| Service | Pool | Name in `pg_stat_activity` |
|---|---|---|
| API | Drizzle, 5 | `builtiz-api` |
| API queue | pg-boss, 4 | `builtiz-api-queue` |
| Worker | Drizzle, `PUBLISH_CONCURRENCY` + 2 (12) | `builtiz-worker` |
| Worker queue | pg-boss, 4 | `builtiz-worker-queue` |
| Migrations | 1, over `DIRECT_DATABASE_URL` when set | `builtiz-migrate` for the queue install |

Every pool listens for its error event: a connection the database drops is logged and replaced, never a crash. On the hosted copy the worker and migrations use Supabase's direct host over its IPv4 add-on, and the API Supabase's dedicated pooler in transaction mode (PgBouncer on the database's own machine, port 6543, reached over the same add-on), as Supabase advises once the add-on is on (decided 19 Nov; the dedicated pooler chosen 20 Nov). The worker refuses to start when its `DATABASE_URL` uses the pooler's port 6543 (`refuseTransactionPooler` in `apps/api/src/startup.ts`), so swapped addresses show at the first start, not as late posts.

Time limits: every pool gives up waiting for a connection after 10 seconds (the API after 2) and for a reply after 15 (the API 12, pg-boss 60), and a connection whose statement timed out is destroyed, never reused. Inside `inTransaction`, the database itself stops a statement after 10 seconds and a lock wait after 5 (`SET LOCAL`, so it also works through a transaction pooler). Migrations have no statement limit. Pools turn on TCP keep-alive.

TLS: when `DATABASE_CA_FILE` names a certificate file (the hosted copy, with Supabase's certificate), every pool, pg-boss's included, connects over TLS and checks the server against that certificate and the usual public roots; TLS options written into a connection string are ignored, so they cannot weaken the check. Unset (local, CI, self-host), the connection string is used as given. `connectionSettings` in `packages/db` holds the rule. The image carries Supabase's root certificate as `certs/supabase-ca.crt` (Supabase Root 2021 CA, the same for every Supabase project, valid until April 2031), and `render.yaml` points `DATABASE_CA_FILE` at it for the API, its migrations and the worker.

## Status check

`GET /api/status` says whether posting is working, by the database clock. It answers 503 with plain sentences when the worker's heartbeat is over 2 minutes old (the worker writes one every 30 seconds to `job_runs`), when a scheduled post has waited more than 10 minutes past its time (back-off waits are not counted), or when the sweeper has not run for 10 minutes. It also reports how many posts are being posted and how many are being checked. It is open like the other health paths, for an uptime check and a container health check. `status.ts` holds the rules, `job-runs.ts` the heartbeat.

## Sign-in

Sign-in is built on Better Auth (1.7.27, pinned; with its `mcp`, `cimd` and `oauth-provider` packages at the same version for AI assistants, below), which runs inside the API (`apps/api/src/sign-in/`). It was built on 20 Nov 2026 after comparing about 20 libraries and services: every one that needs less code is a hosted service or a separate server, and a self-hosted copy must need only the app container and Postgres.

| Table | Holds |
|---|---|
| `auth_users` | A person who can sign in: `name`, `email` (one per person), `email_confirmed`, `image` |
| `auth_sessions` | One signed-in browser: `user_id`, `token`, `expires_at`, `ip_address`, `user_agent`. Deleting the row signs that browser out at once |
| `auth_sign_in_methods` | One way a person signs in: a password (hashed), or a network. `method` is `credential` or the network's name, `method_user_id` the person's id there. Better Auth calls this table `account`; here that word means whose data it is |
| `auth_one_time_codes` | A code or link that works once and expires: the first-person code and password-reset links, stored hashed |
| `auth_rate_limits` | How many times an address tried something lately |
| `accounts` | Whose data it is. Drafts and posts belong to an account, so a team can share one later. `time_zone`, and `assistant_post_emails` (email notices before an AI assistant posts; on by default, and migration 0016 left every existing account on) |
| `memberships` | Which person may use which account: `user_id`, `account_id`, `role` (`owner`). One account per person today |

The `auth_` tables are Better Auth's. In `packages/db/src/schema.ts` their property names are the library's, because it reads them by those names; their column names are ours.

| Route | Does |
|---|---|
| `/api/auth/…` | Better Auth's own routes: sign in and out, create an account, confirm an email, reset or change a password, the signed-in devices, the networks. Six it has that Builtiz does not use are turned off (`UNUSED_PATHS`), and every OAuth address assistants do not use (`CLOSED_ASSISTANT_PATHS`) |
| `GET /api/me` | Who is signed in and their account: `{ user: { id, email, name }, accountId, timeZone, assistantPostEmails }` (a web app newer than its API finds no `assistantPostEmails` and shows neither the box nor the switch, so it never sends a setting that API cannot save) |
| `GET /api/sign-in-options` | What the sign-in screen shows: `signUps` (`open`, `set_up`, `closed`), `networks`, `email`. Open to anyone |
| `POST /api/setup {code}` | Checks the first-person code and gives the browser 15 minutes to create the first account. Open to anyone |
| `GET /api/devices` | The browsers this person is signed in on: `id`, `browser`, `system`, `signedInAt`, `lastUsedAt` (to within a day: a sign-in is marked as used once a day), `current`. Never a cookie's value (the library's own list answers those, so the proxy does not pass it on) |
| `DELETE /api/devices/:id` | Signs one other device out. Another person's device, this device, or one already gone answers "not found" |
| `POST /api/password {password}` | A first password for someone who joined with a network. Only within 10 minutes of signing in; it signs out the other devices and emails the owner |

Rules, each with a test (`apps/api/test/sign-in.test.ts`, `accounts.test.ts`, and the drafts tests):

- **Every route needs a signed-in person,** except `/api/healthz`, `/api/readyz`, `/api/status`, `/api/sign-in-options`, `/api/setup` and Better Auth's own. `SignedInGuard` reads the cookie, checks it against `auth_sessions` on every request, and keeps who is asking on the request. Signing out, a session that ended, or a deleted device is refused at the next request. `currentAccount(request)` is the one place a route asks whose data it works on.
- **One account per person, made when the person is.** `ensureAccountFor` runs when Better Auth creates a person. A second person cannot read, change, delete, restore, list or page into the first person's drafts, or read their posts: each answers "not found".
- **Who may create an account is one setting,** `SIGNUPS`: `open`, `closed` or `first-person` (the default). It is checked in one place for email and for every network (`validateUserInfo` in `auth.ts`). In `first-person`, one account can be made and then sign-ups close. That account also needs a one-time code that the API writes to its log at every start while nobody has an account that can sign in (a code lasts 24 hours, and a waiting copy gets a new one each hour once it has run out), so only someone who can read the host's log becomes the owner. Typing the code gives the browser a signed pass; creating the account deletes the code's row, and only one request can delete a row, so of several people racing with the code one gets in.
- **The same answer for a known and an unknown email,** in body and in time: a wrong password and an unknown email, a sign-up for an email that has an account (with or without mail settings), and a reset request. Emails are sent without making the caller wait, so a slow mail service does not show which emails exist. Creating an account never signs in by itself, and opening a confirmation link only confirms: the person then signs in. (The owner of an address gets an email that says they already have an account.)
- **With mail settings, a new email-and-password account confirms its email before the first sign-in.** Google and GitHub say whether an email is confirmed; Microsoft does not, so a Microsoft sign-in confirms with us. A network joins an account that already has that email only when the network confirmed it. With no mail settings (`SMTP_URL`, `MAIL_FROM`) nobody is asked to confirm, and "Forgot password?" is not offered.
- **A network is offered only when both of its values are set** (`GOOGLE_`, `GITHUB_`, `MICROSOFT_`, `X_`, `LINKEDIN_` with `CLIENT_ID` and `CLIENT_SECRET`). What a network gives at sign-in is stored encrypted and is not used to post: posting has its own connections.
- **A sign-in lasts 7 days and is renewed on a day it is used.** The cookie is `HttpOnly` and `SameSite=Lax`, and `Secure` when `APP_URL` is `https`.
- **A call that changes something must name the web app as where it came from.** Every route that is not a read refuses a call whose `origin` is not `APP_URL` (kept the way a browser writes it): `SignedInGuard` for our own routes, and the same rule in front of Better Auth's routes (`app.module.ts`), because the library itself checks only calls that carry a cookie. Better Auth's own check stays on as well (said out loud in `auth.ts`, because the library turns it off under a test runner). So a page on another site, a sibling address or another port cannot act as the person, with or without the proxy in front. Only JSON bodies are read, on every route, the library's included, and none over 100 KB; a form is never taken for a draft, a post, a password or a sign-in.
- **A failure inside the sign-in library is caught** and answered in our words (503), on its own routes and when a route of ours asks it who is signed in. Its log lines are cut to their own message, because they would otherwise carry a session's cookie value or an email. Left alone, one request it cannot read, or a database that does not answer, would stop the API.
- **Where an emailed link leads is ours to say.** A reset link opens `/new-password` and a confirmation link returns to `/sign-in`, whatever the caller asked for.
- **Changing a password always signs out the other devices,** whatever the caller asks for, and so does a reset or a first password. Each also disconnects every AI assistant on the account. Signing out one device or every other device leaves assistants connected: they are not browsers.
- **Guessing is slowed down** in Postgres (`auth_rate_limits`), so both API copies share the count: 5 sign-ins, 5 sign-ups and 5 password changes a minute, 3 reset or confirmation emails a minute, per caller's address. The address comes from one header that the API fills itself: behind the proxy from the proxy (taken only with the proxy's secret), otherwise from the connection. A header a caller sends is overwritten. Callers who share an address share a count: on a self-hosted copy with the web app in front and no proxy secret, that is everyone, so 5 wrong sign-ins a minute from anyone make everyone wait a minute.
- **Drafts written before sign-in existed** belonged to the text `local`. Migration `0003_sign_in` moves them to one account with no owner. In `first-person`, the first person takes that account; on any other setting nobody does.
- **`posts.account_id` is a link to `accounts`** since migration 0004 (Schedule and approve). Every post route reads and changes only the signed-in person's account's posts.

Email goes through one SMTP path (`mailer.ts`, nodemailer): Resend on the hosted copy, a self-hoster's own mail service elsewhere. The sign-in emails, all plain text: confirm your email, reset your password, your password changed (saying when it also disconnected AI assistants), you already have an account, and an AI assistant was connected (a security email to the person, sent for a new connection and when an assistant is allowed to post or connects through another place, with the assistant's name only in the body).

### In the browser

The screens are `/sign-in`, `/create-account`, `/check-email`, `/forgot-password`, `/new-password`, `/set-up` and `/settings`, built from the shared components (`apps/web/components/sign-in/`). Where to go after sign-in is only ever a place in this app: `next-place.ts` judges the address a browser would arrive at, not the one that was typed. `SessionGate` stands in front of every place in the app: before Builtiz knows who is asking it draws nothing of anyone's, and a person who is not signed in goes to `/sign-in` and comes back to the place they asked for.

The rules that protect a person's work around signing in and out are plain code with tests, and the screens only show what they say:

- **`session.ts`: who is signed in, in this tab.** A sign-in that ended while working is not a sign-out: nothing is emptied, the draft stays on screen under a dialog, and signing in again as the same account sends the held save. Signing out saves first. If any text of the account is still kept in the browser (the open draft, another draft, another tab), it stops, names those drafts and asks before deleting it. Kept text that is too old or cannot be read is removed and never stops a sign-out. Then it empties the account's kept text, the list of drafts and the drafts opened before. Other tabs hear it at once and forget too, and after a sign-out the sign-in screen is loaded as a fresh page, so nothing of the last person is left in the tab. An answer to "who is signed in" that was asked before a sign-out is dropped. Tabs also hear a sign-in in another tab, however it happened, and ask again when the browser's storage changes.
- **`owned-work.ts`: a draft's saver belongs to the account that opened it.** A saver outlives the moment it was made (it retries for up to 22 seconds, saves when the screen is left, and saves when a sign-in comes back). It is checked in two places. In the browser, every call asks first whether this tab and the browser's storage both still say that account is signed in. In the API, every drafts call from the web app names the account it is meant for (`x-builtiz-account`: a draft's own calls name the account the draft was opened for, the list and a delete from the list name the account the tab believes is signed in), and `SignedInGuard` refuses a call meant for another account than the cookie's. The second check does not depend on what a tab believes: a tab that has not yet heard of another sign-in still cannot save one person's text into another's account. When the account changes, the gate builds the screen again from nothing.
- **`kept-text.ts`: kept text is kept for one account.** A store of kept text is made for one account and stays that account's. It stops writing once the browser is no longer signed in as that account, so text a person chose to delete at sign-out does not come back from a save that was still on its way. With nobody signed in, nothing is kept or offered.

A browser that cannot keep anything (storage switched off, blocked or full) still works: drafts open and save, only unsaved text is not kept for later, and that browser's storage is not asked who is signed in. At a sign-out the browser writes "nobody" where the account's id was. A key that is simply missing means storage was cleared, which is not a sign-out: nothing is emptied and the person can still save.

The browser remembers three things for an account that sign-out empties (a fourth, which holds only ids and stays, is in the next paragraph): kept text in local storage under `builtiz:draft:<account>:…`; the signed-in account's id under `builtiz:account`, so kept text is found before the API has answered; and, in memory, the list of drafts and the drafts opened before. Text kept before sign-in existed sits under `builtiz:draft:local:…` and is no longer read.

Since Connect Bluesky the browser also holds, for an account: the list of social accounts in memory (`social-accounts-store.ts`, read once per session, changed row by row, emptied at sign-out with the other lists; an answer asked before a change made here never brings the old row back), and the social accounts chosen last, in local storage under `builtiz:social-account:<account>` as `{ last, chosen }`. Since One post to several accounts (24 Nov) a draft's chosen accounts are in the database (`draft_social_accounts`), so they follow the person to another device; the key's `chosen` is the set chosen last, which a new draft starts with in this browser (with none kept, every connected account; `last`, written before, is read as a set of one, and the per-draft choices of that time are dropped at the next write). That key holds only ids, stays after sign-out, and is read only for its own account.

Since Approvals (4 Dec) the browser keeps, for the tab only (session storage under `builtiz:approvals:<account>`), the rows the person skipped and the times they chose there, so Edit and Back lose nothing. It holds only draft ids and times, is read only for its own account, and ends with the tab.

Since the page and the rail (25 Nov) the browser also keeps the width the person gave the composer's rail, in local storage under `builtiz:rail-width:<account>`. It holds only a number, stays after sign-out, and is read only for its own account; a browser that keeps nothing still resizes. In memory it holds the account's saved choices and "Last post" (`saved-choices-store.ts`: read once per session with the first page of Posted, changed row by row by a save, a delete or an Undo, bound to the account like a draft's saver, emptied at sign-out; "Last post" is every account of the newest post that went out, and moves when a newer one is seen) and the link cards read for the Preview (`link-card.ts`: one read per account and address, 600 ms after the link stops changing, forgotten at sign-out).

### Where a post goes, in the browser

The rules are plain code with tests (`lib/social-accounts.ts`, `social-account-choice.ts`, `connect-form.ts`, `schedule-actions.ts`), and the screens only show what they say:

- **What the chip shows is what is sent.** The web app names the place in every schedule call: the id on the chip, or `null` for the test network, which the API refuses once a social account could take the post. A post can be set to any social account that is connected or needs reconnecting, never a disconnected one. Since One post to several accounts (24 Nov) the chips are a set and Schedule sends `socialAccountIds`; a draft keeps its own set, and a new draft (or one with an empty set) starts on the set chosen last in this browser, else on every connected account (`lib/post-targets.ts` `startingChoice`); with no social account, the test network. Schedule, Post now and Schedule again always send that id, and count characters by that network's rules. At the press the place is worked out once more from the accounts the browser holds; if it differs from what was on screen, or nothing was on screen yet, nothing is sent and the person is told. The browser's list can be old (another tab connected an account), so the API's refusal is the real guard, and the list is read again after it.
- **A row belongs to the account the action started for.** A late answer (a change of social account, a Calendar move) writes to no list once another account is signed in.
- **Two kinds of waiting look different.** On hold: the social account needs reconnecting or is disconnected, and a reconnect schedules the post again. Needs you: the account is connected again but the post's time passed, so only the person can settle it (Schedule again, Post now, or another connected account); or LinkedIn's answer was lost and only the person can say whether it posted.
- **A network that signs people in on its own page has no form** (`lib/network-sign-in.ts`, `network-sign-in-go.ts`). Connect and every Reconnect (the row, the banner, a post) go straight to that page and come back to the page the person left; `components/network-return.tsx`, in the frame, says what happened once and puts the address back. A link that names an account to reconnect (`?reconnect=`) never leaves Builtiz by itself: the row's Reconnect takes the keyboard. Accounts are named by `shownName` (`@handle`, or the name where there is no @name).
- **Reconnect opens over the place the person is in** (`connect-dialog-host.tsx` in the app frame), from the banner and from a post, so a post under repair stays open. The banner is on every screen but Social accounts, whose rows already say it.
- **A connect whose answer was lost is not called failed.** The list is read again: if the account is now connected it is a success; otherwise the form says Builtiz could not tell.
- **A timer never waits longer than a browser allows** (about 24 days): a post further ahead re-arms it, and keeps its date and time fields.

## AI assistants

Built 4 Dec 2026 (the assistant slice, pull request 1 of 4: the sign-in base). An AI assistant (Claude, Claude Code, Codex, Grok Build, VS Code, Antigravity) connects with OAuth 2.1, as the MCP specification (2026-07-28) asks. Better Auth's `mcp()` makes the API the authorization server, `jwt()` signs the access tokens, and `cimd()` reads an app's published description (a Client ID Metadata Document, through `@better-auth/cimd/node`, which refuses private addresses). Apps may also register themselves (Dynamic Client Registration), which Grok Build and Antigravity's remote agents need. The MCP server (`@modelcontextprotocol/server` 2.4.0, `legacy: 'stateless'` so hosts on the 2025 revisions work) answers `POST /mcp`. Since pull request 2 (4 Dec 2026) it has two free tools and the account tools (`apps/api/src/assistant-tools.ts`, below); an assistant drafts, and the person approves in Approvals. Since pull request 3 (4 Dec 2026) an assistant allowed to post schedules, posts now or unschedules after the person's yes in the chat (`apps/api/src/assistant-posting.ts`, "Posting from the chat" below).

| Table | Holds |
|---|---|
| `assistants` | An assistant a person allowed on an account: `account_id`, `user_id` (who allowed it), `client_id` (its app), `name` (as the person saw it, cleaned of characters that hide or turn text), `client_address` (the host of the return address in the very request the person allowed, where the code goes, or "an app on this computer" for 127.0.0.1 on any port, or "an app on this computer that opens cursor: links" for an app's own link, allowed only in RFC 8252's private-use form (`com.example.app:/callback`) or by name (`APP_SCHEMES`: `cursor`); every other scheme is refused, since many open a browser or the network; a described app's return addresses must be on its own host, `originBoundFields`: shown beside the name), `can_post` (false is "Drafts only"), `created_at`, `last_used_at` (written at most once an hour), `disconnected_at`. One live row per account and app (`assistants_live_idx`) |
| `assistant_social_accounts` | The social accounts it may post to. Reached through its assistant |
| `assistant_actions` | Each tool call that changed something: `account_id`, `assistant_id`, `tool`, `request_hash` (SHA-256 of the tool and its arguments with keys sorted), `draft_id`, `post_id`, `outcome` (`drafted`, `changed`, `scheduled`, `posting_soon` for Post now, `unscheduled`; `refused` is allowed and not written yet), `answer` (the answer sent), `created_at`. The repeat check and the daily limit read it (`assistant_actions_repeat_idx`, `assistant_actions_account_idx`); an activity list will. Kept 90 days, then the worker's sweep deletes it (once an hour) |
| `posts.assistant_id` | The assistant that scheduled the post ("Scheduled by Claude"), written by `schedule()` only when an assistant calls it; the publisher, worker and sweeper never read it. Kept after Disconnect. Answered as `scheduledBy` (the assistant's name) on every post |
| `undo_links` | The Undo in the email for an assistant's post due within 1 hour (Post now, or schedule_post that soon), written only when the email is sent (email notices on): `account_id`, `draft_id`, `post_ids` (every post that call wrote, one per social account), `token_hash` (SHA-256 of the link's secret; the secret is only in the email), `expires_at` (an hour after the posts' time), `used_at`. Deleted a week after it ends by the sweep, and with the account |
| `drafts.assistant_id`, `drafts.proposed_publish_at` | The assistant that wrote a draft (kept after Disconnect, so Approvals still says "From Claude"), and the time it proposed. Nothing reads the proposed time to post: it is only where Approvals starts. `drafts_account_assistant_idx` serves the Approvals list (0.24 ms for a page of 100 among 1,030 assistant drafts, 4 Dec) |
| `auth_oauth_clients`, `auth_oauth_resources`, `auth_oauth_client_resources`, `auth_oauth_refresh_tokens` (hashed), `auth_oauth_access_tokens` (hashed; unused while every token names the MCP server), `auth_oauth_consents`, `auth_oauth_client_assertions`, `auth_signing_keys` (the private half encrypted with the sign-in secret) | The library's, with our column names |

| Route | Does |
|---|---|
| `GET /.well-known/oauth-protected-resource/mcp` | What the MCP server is and who signs it in (RFC 9728) |
| `GET /.well-known/oauth-authorization-server/api/auth` (and `openid-configuration`) | The sign-in server's description (RFC 8414). Says it reads app descriptions and takes apps with no secret, which Claude needs before it uses them |
| `GET /api/auth/oauth2/authorize` | Where the assistant sends the browser. Signed out or not yet allowed: to `/assistants/allow` with the signed request |
| `POST /api/auth/oauth2/token`, `/register`, `/revoke` | Called by the assistant's server: no `origin`, a form body, no cookie read (`ASSISTANT_SERVER_PATHS`) |
| `POST /mcp` | The MCP server. A bearer token, never a cookie |
| `GET /api/assistants/allow?request=` | The permission screen: the app's name, its address, and the assistant already connected for it |
| `POST /api/assistants/allow {request, canPost, socialAccountIds, assistantPostEmails?}`, `POST /api/assistants/deny {request}` | Allow and Not now. Answer `{ url }`, back to the assistant. `assistantPostEmails`, the screen's "Email me before this assistant posts", sent only with posting chosen, sets the account's setting in Allow's own transaction |
| `GET /api/assistants`, `PATCH /api/assistants/:id {canPost?, socialAccountIds?}`, `DELETE /api/assistants/:id` | Settings > AI assistants, and Disconnect |
| `POST /api/undo-links/:id {token}` | The email's Undo, open without sign-in (`isOpenPath` in `signed-in.guard.ts`): always 200 with `{outcome, moved, kept}` (`undone`, `partly`, `too_late`, `used`, `ended`, `unknown`), so a wrong secret and a missing link read the same. Still a change, so it needs the web app's `origin` |
| `GET /api/approvals` | Approvals: the account's drafts an assistant wrote that are not deleted and not scheduled, oldest first, at most 100, with `total`. Each row carries all its words and each network's own words, so the person approves exactly what posts |
| `POST /api/drafts/schedule-many {items: [{id, revision, publishAt, socialAccountIds}]}` | Approve all, at most 50: each draft through the same `schedule()` as the Schedule button, each in its own transaction, each answered (`scheduled` with its posts, or `refused` with the sentence). A draft already scheduled answers its posts again |
| `POST /api/posts/cancel-many {ids}` | The Undo of Approve all: each post through the same `cancel()` as Move to drafts. A post already moved back counts as moved; one that started stays, with why |

| MCP tool | Needs | Does |
|---|---|---|
| `preview_post` | Nothing | Per network: fits or not, characters used, the limit, the last words before the cut, links over the limit |
| `find_mastodon_limit` | Nothing | A Mastodon address or its end in; that server's limit (`/api/v2/instance`, else `/api/v1/instance`), read through `guardedHttp` (5 s, 300 KB). Each answer is kept for 10 minutes in the API's memory (a server that did not answer, for 1 minute); two calls for one host share one lookup; at most 10 lookups run at once, 2 per caller, so the tool cannot make Builtiz call one host over and over |
| `list_social_accounts` | A connected assistant | The account's social accounts, each with `mayPost` (allowed and not Drafts only) |
| `list_drafts`, `get_draft` | A connected assistant | As the drafts routes, with a link to each |
| `create_draft` | A connected assistant | A draft with its words, each network's own words, social accounts and proposed time, marked as the assistant's; the repeat check below. Refused while 100 drafts already wait in Approvals (`WAITING_MAX`) |
| `update_draft` | A connected assistant | Changes a draft at the revision read; words, time and social accounts in one transaction |
| `list_posts`, `get_post` | A connected assistant | As the posts routes |
| `get_approve_link` | A connected assistant | `{APP_URL}/approvals` and how many drafts wait |
| `schedule_post` | Posting allowed (scope `posts`) | A draft at the revision read, at a time 5 minutes to a year away, on its social accounts or those named; within 1 hour (`ASSISTANT_EMAIL_WITHIN_MINUTES`, by the database clock), with the email and its Undo as Post now (email notices on); destructive |
| `post_now` | Posting allowed | The same, posting in 5 minutes (`ASSISTANT_POST_NOW_MINUTES`), with the email and its Undo (email notices on); destructive |
| `unschedule_post` | Posting allowed | One waiting post on an allowed social account back to drafts, through `cancel()` |

Every tool has a title; read tools set `readOnlyHint`; no tool that changes something sets `idempotentHint` (a host would repeat it). An answer is a sentence first, then the data as JSON (also as structured content); text from a draft is a field, never words for the assistant to follow. Refusals are tool answers marked as errors.

Rules, each with a test (`apps/api/test/assistants.test.ts`):

- **A call without a token reaches only the free tools.** `/mcp` reads the call before answering: a call to any other tool (also inside a batch) gets the 401 challenge, so the host signs in when the tool is used. A token that is there but not good is always 401, never read as no token, so a host renews it instead of losing the account tools. Whether each host starts its sign-in on a 401 in the middle of a session is not yet checked on a real host.
- **The same create_draft within 10 minutes gets the same answer.** In one transaction: an advisory lock on the account (new drafts from all its assistants are made one at a time, a few milliseconds each, so the cap of 100 waiting cannot be passed by drafts made at once), then one on the assistant and the call's hash (two identical calls take turns), a look for a stored answer from the last 10 minutes by the database clock, then the draft, its social accounts and the `assistant_actions` row. `update_draft` needs none: its revision refuses a repeat.
- **Calls per minute** (`call-limit.ts`, counted in the API process's memory, which is the whole count while the API runs as one process): 120 per connected assistant, 600 per caller address without sign-in (every Claude user calls from one address block). A batch counts each of its messages. Without sign-in, an IPv6 caller is counted by its /64. Over it, a tool call gets a tool answer in words ("Builtiz is getting too many requests from this AI assistant…"), anything else 429 with the same sentence and `retry-after: 60`. A second API process would need the count in Postgres.
- **Every call reads the assistant's row.** The token says who the person is (`sub`) and which app (`azp`); `/mcp` answers only while a live row for that app is on that person's account, so Disconnect and a password change refuse the next call, whatever the token says (401 with the challenge that makes the host ask the person). Access tokens last 15 minutes; refresh tokens rotate, and Disconnect revokes them and forgets the person's yes, so connecting again shows the permission screen.
- **The row is the setting; the scope is its ceiling.** "Schedule after you confirm in the chat" grants `drafts posts`, "Drafts only" grants `drafts`. A token asked for another address than `MCP_URL` is refused (audience). A sign-in link that names no `resource` (hosts on MCP before 2025-06-18) is given `MCP_URL`, the one resource; without it the token had no audience and the MCP server refused it, so the host asked to sign in again right after Allow (found by the live check of 8 Dec). An app allowed before this, with a yes or a refresh token that names no resource, keeps getting refused tokens until it signs in again, and that sign-in shows the permission screen once more.
- **Allow checks everything that can refuse, gives the library its yes, then keeps Builtiz's row.** If keeping the row still fails, the library's yes and its tokens are taken back (`forgetYes`), so the app is asked again next time instead of skipping the screen into a refusal. Two Allows at once leave one row (an advisory lock per account and app). A signed request is not tied to who opened it: whoever allows it connects their own account, after seeing the app's name and where the code goes.
- **One screen signs in and asks.** The library's login page and consent page are both `/assistants/allow`; signed out, the app's signed-out rule sends the person to sign in and back with the signed request (it expires after 10 minutes).
- **The place the person saw.** An app that registers itself may name only return addresses Builtiz sends codes to (`allPlacesAllowed`), and may name several (VS Code: this computer and vscode.dev). When the browser opens an app's sign-in link for a place Builtiz will not send codes to, or for another place than the one the person allowed, the permission screen shows (`prompt=consent`), saying why or asking again (`samePlaceAsAllowed`, per person); the library would otherwise skip it for an app already allowed. Only the browser's own request is checked, so Allow gives the code in one press. An app that switches between two places is asked again at each switch.
- **An app's name is never trusted alone:** the screen and Settings show its address beside it, and a name is shown only when it is made of one allowed script's letters (Latin read through accents), ASCII digits and plain punctuation, does not read as Builtiz once look-alikes are folded, and holds no address; otherwise the address is (`trustworthyName`). A closing "(builtiz)", which Claude Code adds from the person's own server name, is dropped from the name shown. If asking a connected assistant for more fails, it keeps working as it was (`forgetYes` keeps its tokens).
- **The library's other addresses are closed** (`CLOSED_ASSISTANT_PATHS`, each tested): its consent and continue routes (Allow goes through Builtiz's own route), introspect, userinfo, end-session, client and consent management, and its own token route. The description still names userinfo, introspection and end-session (the library cannot leave them out); they answer 404. The public signing keys (`GET /api/auth/jwks`) are open, read with no cookie.
- **Limits per caller address:** registering 10 a minute, the token 600 (every Claude user calls from one address block), authorizing 60. Apps that registered themselves and that nobody allowed within a day are deleted by the worker's sweep, and so are tokens a day past their end or their revocation (`forgetSpentTokens`).
- **`MCP_URL`** (default `APP_URL` + `/mcp`) is the one address every token names. Moving it (to `https://mcp.builtiz.com/mcp`, decided 4 Dec) ends every assistant's connection once.
- **Deleting an account** deletes its assistants, their records of what they changed, the library's tokens and yes for its people, and a sign-in code still waiting to be exchanged (`delete-account.ts`).

### Posting from the chat (4 Dec 2026, pull request 3)

Builtiz cannot see the chat, so the yes is the person's in the chat (decided 4 Dec) and every rule that protects them is in `assistant-posting.ts`, each with a test (`apps/api/test/assistant-posting.test.ts`):

- **Through the same `schedule()` as the Schedule button,** with the networks' own checks (X's allowance and cap). `schedule()` takes an optional `ScheduledBy`: after the draft's row is locked and before any post is written, `beforeWrite` reads the assistant's row again under a share lock (Disconnect and Settings win a race), checks the social accounts against `assistant_social_accounts`, then locks the account's row (`for no key update`) and counts; then the posts are written with `assistant_id`, and `afterWrite` gets only the posts this call wrote and records the action (and the Undo link) in the same transaction. Post now's wait is a parameter (`postNowSeconds`); nothing else in the engine changed.
- **At most `ASSISTANT_POSTS_PER_DAY` (10) a day per account,** all assistants together; a post to 3 social accounts counts 1; unscheduling does not give one back. The day is the account's time zone (UTC while it has none), by the database clock (`assistantPostsToday`; tests fix "now" at 23:59:59, 00:00:00, both daylight-saving days and a zone east of UTC). The count has no upper bound by `now()`: a call that began before another committed must still count it (found by the race test). The person's own Schedule and Approve all are never limited.
- **Only allowed social accounts.** The refusal names the account and links Settings; another account's id reads "not connected". A draft with no social account is refused: the tools never fall back to the test network or the oldest account.
- **Post now waits 5 minutes** by the database clock, and the person is emailed at once (to who allowed the assistant), also when the post is on hold (then the email says it posts only if they reconnect first). A `schedule_post` due within the hour (`ASSISTANT_EMAIL_WITHIN_MINUTES`, decided 4 Dec 2026) gets the same email and Undo link, so no assistant post can post soon without the person hearing of it, unless they turned these emails off. **Email notices off** (`accounts.assistant_post_emails`, decided 5 Dec 2026, read under the account's lock in the same transaction): no email and no `undo_links` row, since its secret lives only in the email and nothing else reads it; the 5-minute wait, "Scheduled by" and the app's own Unschedule stay, and the answer says only that the person can unschedule it in Builtiz. This setting does not change the other emails (an assistant was connected, password changed). The answer says "is emailing" and gives the link to unschedule in Builtiz, as it is written before the send; a mail failure is logged and the post still waits (no outbox: a crash between the commit and the send loses the email). `schedule_post` refuses a time under 5 minutes, checked by the API and again inside the transaction by the database's clock, after the draft's lock.
- **The email's Undo** opens `/undo/{id}#{secret}` (the secret after `#` never reaches a server log). Opening it changes nothing; the one button sends the secret. In one transaction the row is marked used by a conditional update, then each post goes through `cancel()`, so two presses make one Undo and the claim and the Undo never both win.
- **The same call within 10 minutes** (ids in any case, social accounts in any order) answers its stored answer while every post it wrote still waits or went (no second post, email or count). If one was moved back since by anyone but this assistant's own `unschedule_post`, the repeat is refused in words, so a host sending it again never posts what the person stopped. Another call on a draft already scheduled is refused ("already scheduled for …", naming only the social accounts it sent).
- **"Drafts only"** is answered in words. Posting allowed in Settings after connecting with "Drafts only" leaves a token without `posts`: a call to a posting tool gets 403 `insufficient_scope` with `scope="drafts posts"`, so the host asks the person again; the tools check the scope too.
- **A tool that fails** (a database that does not answer, a lock that times out) answers that Builtiz couldn't confirm whether it worked and to read it again first (the failure may come after the commit), and logs the error with its stack.
- **A repeat after the post started, posted or failed** answers that Builtiz already did it, never the stored "Nothing is posted yet".
- **Not yet:** a zone name Node accepts and Postgres does not would make the count fail; the zone is checked by `Intl` when saved. `unschedule_post` has no daily limit; only calls per minute bound it.

On the web app, `/mcp` and `/.well-known/…` are route files (`app/mcp`, `app/.well-known`, `SERVER_ROUTES` in `lib/site-host.ts`) that pass on through `lib/assistant-forward.ts`, as `planAssistantCall` in `lib/proxy-rules.ts` says: the token and the MCP headers, never a cookie or `origin`; JSON back, and the event stream from `/mcp` only, with `www-authenticate`. Node's own `fetch` says `sec-fetch-mode: cors` unless told, and the library then answers the browser's sign-in link with JSON instead of a redirect, and Node's fetch will not send another value; so the API proxy carries the browser's own in `x-builtiz-fetch-mode` (`navigate` when it says none), and the API puts it back before the library reads it.

## Access

When `PROXY_SECRETS` is set (the hosted copy), the API answers only requests carrying the web app proxy's secret header `x-builtiz-proxy-secret`, except `/api/healthz`, `/api/readyz` and `/api/status`, which the host and the uptime check call directly. Better Auth's routes are behind it too. It takes up to two values, so a rotation drops no request. A self-hosted copy may leave it unset; the limits on guessing then count by the connection's address, which is the web app's own when the web app sits in front.

The web app's proxy is the route `apps/web/app/api/[[...path]]/route.ts`, and what it passes on is plain code with tests (`apps/web/lib/proxy-rules.ts`, checked 27 Nov 2026). Browsers call the web app's own address, so the cookie belongs to one site. The proxy passes on only:

- **Drafts:** the list (with `q` and `after`), create, one draft (read, change, delete), and the named calls `restore`, `schedule`, `schedule-check`, `cancel`, `update` and `social-accounts` (PUT).
- **Posts:** the list (`view`, `after`, `q`, or the Calendar's `from` and `to`), `counts`, one post (read, change), and `update`, `cancel`, `restore` and `settle`.
- **Social accounts:** the list; Connect and Reconnect by an app password (a network whose rules say `app-password`); for a network that signs in on its own page, `start` and the browser's return (`code`, `state`, `error`); Disconnect; and moving test network posts with its Undo.
- **Saved choices:** the list, and one by id (save or replace, delete). **Link previews:** `GET` with the one `url`.
- **Email me at launch:** `POST /api/early-access`, only while the privacy page exists (`emailListOpen()`).
- **The account and the person:** `PATCH /api/account`, `/api/me`, `/api/sign-in-options`, `/api/setup`, `/api/password`, `/api/devices` (the list, and signing one device out).
- **Better Auth:** the calls this app uses, by name (`SIGN_IN_POSTS`, `SIGN_IN_GETS` with an assistant's sign-in link `oauth2/authorize`, the network `callback` and the `reset-password` link).
- **AI assistants:** Settings' list, change and Disconnect, and the permission screen's request, Allow and Not now; the email's Undo (`POST /api/undo-links/:id`, no sign-in, on the page `/undo/[id]`, which the signed-out rule leaves alone). **Approvals:** `GET /api/approvals`, `POST /api/drafts/schedule-many` and `POST /api/posts/cancel-many`. An assistant's own server calls (`/mcp`, the descriptions, the token, registering, the hand-back) have their own rules ("AI assistants" above).

Nothing else under `/api` can be reached through it. It passes the cookie, the `origin`, the browser's description of itself (for the devices list), the account a call is meant for (`x-builtiz-account`) and the caller's address (the one the outermost trusted proxy added to `x-forwarded-for`, never one the caller wrote; `TRUSTED_PROXY_HOPS` says how many proxies stand in front; the default is 0, which believes no address, and the hosted web app sets 1); it passes back only JSON answers, redirects and cookies; a call whose `origin` is another site is refused; a call that changes something must also carry the header `x-builtiz-client: web`, which a form on another site cannot add, and must not be marked cross-site by the browser; only JSON bodies are passed on. It adds the secret header from `PROXY_SECRET` and gives up after 15 seconds. `API_URL` says where the API answers: in development it defaults to `http://localhost:3000`, and anywhere else the proxy answers "not turned on" until it is set.

## Speed

Measured 20 Nov 2026 on a laptop, against 100,000 drafts with 10,000 in one account. The numbers are the middle of 5 runs.

| What | Time | How |
|---|---|---|
| A page of the list | 3 ms | Walks `drafts_account_updated_idx` and reads 51 rows. Before the index's sort order matched the query's, it sorted all 10,000 (10 ms) |
| A search | 30 ms | Reads every draft of the account (`ILIKE`). Fine for thousands of drafts; an account with far more needs a trigram index |
| Read one draft, save one draft | 1 ms, 2 ms | By primary key; a save updates one draft row and its one text row |
| Checking who is signed in | about 3 ms added to each call | Measured 20 Nov on a laptop, the middle of 40 calls: a route with no check 1.0 ms, `/api/me` 3.7 ms, the drafts list 4.4 ms. The cookie's session is read with its person, then the membership |
| Signing in with a password | about 106 ms | Nearly all of it is hashing the password, on purpose. An unknown email takes the same 106 ms, so timing does not say which emails have accounts |

The web app, from a production build (gzip): about 200 KB of JavaScript on any screen (React, Next.js, the shared components), 225 KB on a sign-in screen, 261 KB on Write and on Settings (246 KB on Write before sign-in: the session, the account menu and the two dialogs added 15 KB). The editor (84 KB) is not in that: it loads beside the request for the draft. Until it is there the text is a plain text box, drawn by the server too and bound to the draft, so keys typed at once are kept and handed to the editor with the cursor at the end (`lib/early-text.ts`). A save changes one row in the browser's list and reads nothing again; search waits 200 ms after the last key.

## Request bodies

The API reads JSON bodies only (`request-body.ts`, 100 KB at most; a form is never taken for a body), so a body it cannot read, or one that is too large, is answered with a Builtiz sentence in the usual shape, for every route.

## Analytics

What accounts do is counted at PostHog (EU Cloud), from the API and the worker, keyed by account id; never what anyone writes (decided 2 Dec 2026, refined 4 Dec). The web app loads no PostHog code; the public pages count visits on their own ("Search fields and counting visits").

- **Off without `POSTHOG_KEY`** (set only on the hosted copy's API and worker, in production): nothing is read or sent.
- **The catalogue** (`packages/analytics/src/events.ts`): each event's fields are enums, numbers, booleans or our own ids, so words cannot be sent. A test types a canary into every text field and walks connect, schedule, publish, fail, hold and disconnect; no event holds it (`apps/api/test/analytics-events.test.ts`).
- **The gate:** every event reads `accounts.analytics_off_at` first. Off ("Share how I use Builtiz", or every account made before app analytics started) or gone: nothing is sent. At most 2 gate reads run at once; the rest wait in memory (up to 10,000). 500 events in one burst: all sent in 77 to 199 ms, using 2 connections (measured 5 Dec, local Postgres).
- **After the commit, never inside it:** each event is sent once its change has committed. `sendEvent` returns at once and never throws; a PostHog that throws or hangs never changes a post (a test posts 10 posts, each delivered twice, under each failure: each posts once).
- **Ids and times from the row:** an event's id is a UUID version 5 of its name and its row (the attempt for the worker's outcomes), and its time the row's. The id guards against a send made twice; an event lost between the commit and the send (a crash) is not sent again.
- **Stopping:** the worker settles its posts, then gives analytics at most 5 seconds, then closes the database; the API the same after its requests. Events still waiting are dropped and counted in the log.
- **"Share how I use Builtiz"** (Settings > Privacy, `apps/api/src/analytics-switch.ts`): `GET /api/analytics` answers `{ on, available }` (`available`: `POSTHOG_KEY` is set and so are the keys that delete there, since turning it off promises a deletion; the section is hidden otherwise, and while the setting can't be read). `PATCH /api/analytics {on}` changes only a different choice (a conditional update). On: `analytics_off_at` empties, and the person's `signed_up_on` and `sign_in_method` and `account_created` (with the account's `created_at` and the account as its seed, so the same id a sign-up would have sent) go out. Off: `analytics_off_at` gets `clock_timestamp()`, and after `IN_FLIGHT_MS` a background call deletes the PostHog person, only if the row still holds that exact time (not turned on again, nor off again later); a failure is logged by kind. A restart loses that timer, so the API's `sweepTurnedOff` (2 minutes after start, then hourly) asks again for every account still off since between `IN_FLIGHT_MS` and 3 hours ago, and `delete-account --analytics` for every one turned off within 7 days, read again after its wait. New accounts start on; migrations 0017 and 0018 turned off every account made before the privacy policy described app analytics (decided 4 Dec 2026). Known limit: turned on again, events reuse the account id PostHog was asked to delete, which PostHog advises against.

| Event | Sent from | When |
|---|---|---|
| `account_created` | API (the sign-in library's hook) | A person's first way to sign in is saved. Also sets `signed_up_on` and `sign_in_method` on the person |
| `social_account_connected` | API | A connect or reconnect is saved (`reconnected`: the account was here before). Also refreshes `networks_connected` |
| `social_account_connect_failed` | API | A network or its server refused a connect (not a form check) |
| `social_account_needs_reconnecting` | API or worker | An account went from connected to needing a reconnect |
| `social_account_disconnected` | API | Disconnect. Also refreshes `networks_connected` |
| `post_scheduled` | API | Schedule, an assistant's schedule or Approve all wrote a post (`made_by`, `post_now`, `lead_time`). Update post is not a new schedule |
| `post_posted` | Worker, API | The network took the post, a check found it, or the person said an unclear post is there |
| `post_failed` | Worker, API | The network refused it, a check found it missing, or the person said an unclear post is not there (`retryable`: false for too long, a duplicate, an account that cannot post) |
| `post_unconfirmed` | Worker, sweeper | The answer was lost after sending |
| `post_on_hold` | Worker or API | The sign-in was refused; Disconnect or a needed reconnect put scheduled posts on hold; or a post was scheduled on an account that needs reconnecting |
| `assistant_connected` | API | A person allowed a new AI assistant (`assistant`: its kind from its name, never the name; `can_post`). Also refreshes `assistants_connected` |
| `assistant_disconnected` | API | Disconnect in Settings, or a password change that disconnects them all |
| `assistant_tool_called` | API (`forAssistant` in `assistant-tools.ts`) | Each account tool call that reaches a tool: which tool, what it did (`read`, the assistant record's outcome, `refused`, or `failed` when Builtiz could not answer), how long. It counts calls, so a call sent again counts again. Calls refused by the per-minute limit, or before sign-in, send nothing. Never its arguments or answer |
| `assistant_drafts_approved` | API | Approve all scheduled drafts (`count`; a draft already scheduled is not counted again) |

Posts on Builtiz's test network send nothing. The free tools (`preview_post`, `find_mastodon_limit`) send nothing: they have no account.

### Dashboards

Six dashboards in PostHog (decided 2 Dec 2026, the measurement row): acquisition, activation, retention, posting health, AI assistants and revenue. Each tile names its one source, so a number is never counted from two places, and the dashboards can be rebuilt from this list (steps in `docs/measurement-setup.md`). Every tile built on app events filters out accounts whose person property `internal` is true (set by hand in PostHog on Builtiz's own and test accounts); the site's events carry no person, so their tiles cannot. A funnel or retention tile names the event of its own step; `account_created` is its start. Builtiz's test network sends nothing, so no filter is needed for it.

**Acquisition.** Site counts are cookieless and a lower bound (ad blockers stop some), and cannot be joined to accounts: they sit beside `account_created` by day, in aggregate.

| Tile | Source | How |
|---|---|---|
| Site visits by day | `$pageview` (the public pages) | Trend, unique visitors per day, by `$pathname` |
| Where visits come from | `$pageview` | Trend by `$referring_domain` and `utm_source` |
| Demo tried | `site_demo_typed` | Trend per day |
| "Email me at launch" pressed | `site_launch_clicked` | Trend per day |
| Launch-list sign-ups | `site_launch_joined` | Trend per day |
| Accounts made by day | `account_created` | Trend per day, by `sign_in_method` |

**Activation.** The hypothesis to test against week-4 retention: a post posted within 7 days of the account.

| Tile | Source | How |
|---|---|---|
| Accounts made by week | `account_created` | Trend per week |
| Connected a social account | `social_account_connected` | Funnel step after `account_created`, within 7 days, by `network` |
| Scheduled a first post | `post_scheduled` | Funnel step after the one above, within 7 days |
| Activated: a first post posted | `post_posted` | Funnel step after the one above, within 7 days of `account_created` |
| Connects refused | `social_account_connect_failed` | Trend by `network` and `reason` |

**Retention.**

| Tile | Source | How |
|---|---|---|
| Weekly retention | `post_scheduled` | Retention: start `account_created`, return `post_scheduled`, by week, 8 weeks |
| Accounts scheduling each week | `post_scheduled` | Trend, unique accounts per week |
| Accounts deleted by week | Table `deleted_accounts` (`deleted_at`) | Counted in the database, never in PostHog: an event after a deletion would make the person again |

**Posting health.**

| Tile | Source | How |
|---|---|---|
| Posts posted by day | `post_posted` | Trend by `network` |
| Posts failed | `post_failed` | Trend by `network`, `reason` and `retryable` |
| How late posts go out | `post_posted` | Breakdown by `delay` |
| Posts that needed more than one try | `post_posted` | Trend where `attempts` is over 1 |
| Answers lost after sending | `post_unconfirmed` | Trend by `network` |
| Posts on hold | `post_on_hold` | Trend by `reason` |
| Accounts needing a reconnect | `social_account_needs_reconnecting` | Trend by `network` and `reason` |
| Is posting working | Sentry's uptime monitor on `/api/status` | Not in PostHog: Sentry emails when it fails ("Status check") |

**AI assistants.**

| Tile | Source | How |
|---|---|---|
| Assistants connected | `assistant_connected` | Trend by `assistant` and `can_post` |
| Assistants disconnected | `assistant_disconnected` | Trend by `assistant` |
| Tool calls | `assistant_tool_called` | Trend by `tool` and `outcome` |
| Refused or failed calls | `assistant_tool_called` | Trend where `outcome` is `refused` or `failed`, by `tool` |
| Slow calls | `assistant_tool_called` | Breakdown by `duration` |
| Drafts approved with Approve all | `assistant_drafts_approved` | Sum of `count` per week |
| Posts scheduled by assistants | `post_scheduled` | Trend where `made_by` is `assistant` |

**Revenue: not built yet.** Its events come with the billing slice, sent from the payment webhook after each provider `event_id` is recorded. Monthly recurring revenue comes from the payment provider's own figures, never summed from events.

| Tile | Source | How |
|---|---|---|
| Checkouts started | `checkout_started` (not built yet) | Trend by `plan` and `interval` |
| New subscriptions | `subscription_started` (not built yet) | Trend by `plan`; sum of `revenue` |
| Plan changes | `subscription_changed` (not built yet) | Trend by `from_plan` and `plan` |
| Cancellations | `subscription_canceled` (not built yet) | Trend by `plan`; median `tenure_days` |
| Refunds | `payment_refunded` (not built yet) | Sum of `revenue` (negative) |
| Plan limits reached | `plan_limit_reached` (not built yet) | Trend by `limit` |
| Monthly recurring revenue | The payment provider's dashboard (not built yet) | Read there, not in PostHog |

## Error reports

Errors nobody expected go to Sentry from the API, the worker and the app's screens (decided 2 Dec 2026 with the measurement slice; built 5 Dec, measurement pull request 6). A report says what broke and where, never what anyone wrote.

- **Off without its address:** `SENTRY_DSN` on the API and the worker, `NEXT_PUBLIC_SENTRY_DSN` in the web app's build (both only on the hosted copy's production). Unset, Sentry's code is never loaded: the server imports it only when `SENTRY_DSN` is set, and the browser only when an error is reported on a build with its address.
- **What is sent** is rebuilt from an allowlist in `beforeSend` (`scrubEvent`, `scrubBrowserEvent`): the event's id, time, level, environment, release and SDK; each error and cause by its type and its code (a Postgres or system code, from the error object, never its message: a database error quotes the row, a post's words); how it was caught; each stack frame's file, function and position. On the server the frames are read again from the error's own stack, after its message (`framesOf`), since Sentry's parser also reads a message's lines, and a database error's message holds the row: a line of a post with " at " in it reads as a frame. A stack that does not end its message at a line's end, holds any line that is not a frame, or names a file outside the code's own folder gives no frames at all. In the browser a frame's file is kept only when it is one of the app's own scripts (otherwise `page`) and a function only when it is a name as code writes it; frames go only when every error Sentry lists (the error, its causes, an AggregateError's own errors) was checked to have a name and a one-line message; and the tags `where` (`api`, `worker`, `browser`), `route` (a route pattern such as `POST /api/drafts`, a job such as `publish`, or `tool-<name>` for an assistant tool) or `screen` (from the address's first part only). Never a message, a request or its address, a person, a variable, a context, a breadcrumb or a log line. `dataCollection` also sets every field off. Each server report writes its Sentry id to our log (`[errors] api POST /api/drafts: DrizzleQueryError (code 42P01) sent to Sentry as <id>`). At most 10 reports a minute leave one place (a route or a job); the rest are counted in the log, so a database outage or a caller sending what fails cannot spend Sentry's quota.
- **No integration of Sentry's own:** `defaultIntegrations: false`, then only linked causes and dedupe (the SDK adds its span integration by itself; with `tracesSampleRate: 0` it sends nothing). A `SENTRY_DSN` Sentry cannot read leaves reports off and says so in the log; it never stops the API or the worker from starting. Sentry's defaults would patch Node's HTTP and fetch and add `sentry-trace` and `baggage` headers to every call Builtiz makes to a network (a test saw them reach the Bluesky stand-in before this was set), and its unhandled-rejection handler would turn the process's crash into a warning. So a crash is in the host's log, not in Sentry, exactly as before.
- **Where errors are caught:** a Nest filter (`error-filter.ts`, added only when reports are on) reports any error that is not an `HttpException`, then answers with Nest's own 500, the same body as without it; a refusal or a chosen 503 is not reported. The sign-in library's and the MCP server's catch-alls and an assistant tool that failed report before their 503 or their sentence. The worker's publish, check and sweep jobs report and throw on as before (`reportedJob`). Not reported: a publish the worker's own stop ended, and a check or sweep while the worker stops; a publish the queue ends at its 5-minute limit is reported. In the browser, the app's and the sign-in screens' frames mount `ErrorReports`, which allows reports and listens for errors and rejections no screen caught; `app/error.tsx` reports the error it shows. The public pages never mount it, and the site's address is refused too, so Sentry is never loaded on builtiz.com.
- **Stopping:** the API and the worker give Sentry at most 2 seconds after analytics, even when it does not answer, before closing the database.
- **Speed:** measured 5 Dec on a production build (Write, signed in, scripts fetched by the load event, gzip): 279 KB before, 282 KB with no address and 282 KB with one. Sentry's browser code (179 KB gzip) is fetched only after a first error on a screen.
- **Tests:** `apps/api/test/error-reports.test.ts` runs a stand-in Sentry and puts a canary in the request's address, header and body, the log, a Drizzle error's message and params and Postgres's detail: no envelope holds it, and each holds one `event` item. The post's words also hold " at ", an address with a query and a port, and a line shaped as a frame. It also checks the 500 is unchanged, refusals are not reported, a job's error is thrown on, 10 a minute from one place, no header is added to a network call, a DSN Sentry cannot read, and stopping takes at most its limit when Sentry hangs. `apps/web/lib/error-reports.test.ts` checks the browser allowlist, each of the three gates (no address, a frame that did not allow it, the site's address), Sentry's start options, and that only `lib/error-reports.ts` names Sentry and only the app's and the sign-in frames mount `ErrorReports`. The whole API suite passed with Sentry started (5 Dec).

## Browser tests

`apps/e2e` runs Playwright (with axe) against a production build of the web app and the API: `pnpm e2e`, and the `e2e` job in CI. `scripts/run.mjs` drops and makes its own database, `builtiz_e2e` (never any other database), starts the API on port 3100 with sign-ups at their default and reads the set-up code from its log, builds the web app as the hosted copy is built (`SITE_HOST=builtiz.com`, a made-up PostHog key and a Sentry address on 127.0.0.1), and starts it on 3101. Chromium maps builtiz.com to it. The browser leaves the machine for nothing: PostHog's and Sentry's hosts are answered in the browser and recorded, and any other outside host is refused (`tests/traffic.ts`).

- **Sign-in:** the first account is made through the set-up screen with the code, as a new copy's owner does, and its cookie is kept for the other tests.
- **Every signed-in screen:** each route under `apps/web/app/(app)` opens signed in (not sent to sign-in, no error screen, no error in the console), sends nothing to PostHog and nothing outside its own address, and passes axe (WCAG 2.2 AA tags). A route added later fails until it is listed. No axe finding is excused: the account menu's first letter is drawn by CSS, so its words (the email, on a wide window) are the ones its name holds, and the Write and post lists put each group's heading inside the group's first row.
- **The controls:** the public pages do send a page view to PostHog with the build's key, so the app's silence is a real result. The browser is started as a person's would be (`navigator.webdriver` off): PostHog drops events from an automated browser, which would make silence prove nothing.
- **Error reports:** a canary in the address (held there when the errors happen), the post being written and three errors' messages (one from a script in the page, so a frame's file is the page's address); all three reach Sentry, by type, and no report holds the canary, the person's email or a cookie's value, in its address, headers or body (gzipped bodies are read unzipped). The public pages send none, even after an error. The sign-in screens are not walked yet.

## Load test

`apps/api/loadtest/` runs the compiled worker against real Postgres and an out-of-process fake network that keeps a ledger, with faults (`kill -9`, Postgres restart, dropped connections, two workers at once). Brief, targets and results: `docs/load-test.md`.

## Hosts

Decided 25 Nov 2026: one web app, split by host. `apps/web/proxy.ts` (Next 16's name for middleware) runs before every page and call except the build's own files, and does what `lib/site-host.ts` says (tested as plain code):

| Request | Answer |
|---|---|
| `SITE_HOST` unset (a self-hosted copy, CI, local) | The app, as before. `/site` and anything under it: not found |
| On `SITE_HOST` (builtiz.com), a public page | Read inside the inner address `/site` (`app/(site)/site/…`), so `/` is the site's home and the app's Write keeps `/` on its own host |
| On `SITE_HOST`, an app route (`APP_ROUTES`: calendar, sign-in, drafts…) | 308 to the same path and query on `APP_URL` (app.builtiz.com). The target comes only from the setting, never from the request |
| On `SITE_HOST`, a name the app and the site share (`SHARED_ROUTES`: `assistants`) | The app's own sub-addresses (`/assistants/allow`) go to `APP_URL` as above; every other address under the name is the site's (`/assistants`, the list of AI assistants, which answers not-found while hidden) |
| On `SITE_HOST`, `/api/early-access` (`siteApiPaths()`, by its exact address) | Passed to the web app's API proxy, as on the app's host: the site's one call ("Email me at launch"). Only while the privacy page exists (`emailListOpen()`, open since 26 Nov); without it, the site's not-found |
| On `SITE_HOST`, `/robots.txt` and `/sitemap.xml` | Read inside `/site` like a page: route handlers in `app/(site)/site/robots.txt` and `app/(site)/site/sitemap.xml`, static, from `lib/site-crawl.ts`. The app has none at its root, so on the app's host both answer 404 with `noindex`. Added 2 Dec |
| On `SITE_HOST`, any other `/api/…` or any other address | The site's own not-found, 404. No other call reaches the API from the site host |
| Any host that serves the app, `/mcp` and `/.well-known/oauth-…` (`SERVER_ROUTES`) | An AI assistant's own server calls, passed on to the API (`lib/assistant-forward.ts`). On `SITE_HOST` these are not found. A host of their own (`mcp.builtiz.com`, decided 4 Dec) waits for its DNS record and Vercel domain; until then `MCP_URL` names the app's host. Added 4 Dec |
| `www.` before `SITE_HOST` | 308 to the same path on `SITE_HOST`: www never serves the app, even if the platform does not redirect it |
| Any other host while `SITE_HOST` is set (app.builtiz.com, the vercel.app address, previews) | The app, with `x-robots-tag: noindex`. `/site`: not found |
| Any host that serves the app, a whole page load of a signed-in route (`SIGNED_IN_ROUTES`: `/`, calendar, drafts…) with no sign-in cookie | 307 to `/sign-in?next=<path and query>` (`/` goes to `/sign-in`), `cache-control: no-store` (`lib/signed-out.ts`). Added 26 Nov |

`APP_ROUTES` must name every top-level route of the app: a test reads `app/(app)` and `app/(sign-in)` and fails on a route the list misses. The API proxy (`app/api/[[...path]]/route.ts`, `lib/proxy-rules.ts`) answers on the app's host, and on the site host only for `SITE_API_PATHS`. The API takes a call that changes something only with `origin` set to `APP_URL`; for `/api/early-access` sent from a page on the site host (whose origin `planCall` has already checked is the request's own host), the proxy names `APP_URL` as the origin (`originPassedOn`), and only then.

Settings of the web app for the site: `SITE_HOST` (the site's host name, no scheme), `APP_URL` (the app's address, the same value the API has; required with `SITE_HOST`), and `SIGNUPS` (the same value as the API's). With `SITE_HOST` set, `next build` asks the API at `API_URL` for `GET /api/sign-in-options` and stops if the site's phase (`open` only when `SIGNUPS=open`) and the API's answer differ, or if the API does not answer: a page can never offer a trial while the API takes no accounts. The pages are static, built with these values: set them for the build as well as at run time, and changing one needs a new build. The check asks the API 3 times, 10 seconds apart, since the API may be restarting during the same deploy. Files at the root that every host shares (the tab's icon `app/icon.svg`) skip the proxy in its matcher. `robots.txt` and the sitemap are the site's own, so they go through it and are read inside `/site`. While a site host is set the proxy adds `Vary: Host`; Next keeps it on redirects and API answers but sets its own `Vary` on pages, so a cache in front of the app must key on the host, as Vercel's does.

**Signed out, straight to sign-in (26 Nov).** Without the proxy's rule, a signed-out visit to `/calendar` loaded the whole app, asked `GET /api/me` (401), and only then moved to sign-in (`components/session-gate.tsx`): 0.87 s on the hosted copy, against 0.25 to 0.64 s for opening sign-in itself. The proxy now reads only whether the sign-in cookie is sent (`builtiz.session_token`, with `__Secure-` before it on https). It cannot tell a live cookie from a stale one, so a browser that sends one is left to the app, which checks it as before. The rule acts only on whole page loads: GET or HEAD with `sec-fetch-dest: document`, or, where the browser sends no fetch headers (an older Safari, a plain-http address that is not this machine), with `accept` asking for `text/html`. Next takes its own `rsc` and prefetch headers off before the proxy runs, so those two headers are what keep the app's own requests out. A sign-in that runs out while the app is open still gets the app's "sign in again" dialog, and nothing can loop. Routes match exactly, as Next's do (`/Calendar` is not a route). The redirect is 307 and never cached, so after signing in the same address opens the app. `SIGNED_IN_ROUTES` must name every top-level route of `app/(app)`: a test reads the folders.

What the pages may say is one module, `lib/site-claims.ts`: the phase, each network's state on the hosted copy (`live`, `testers`, `hidden`, typed over every network in the registry), the features that exist, and the pages that exist (`SITE_PAGES`, which the bar and footer read).

Measured 25 Nov on a production build: the rule costs about 0.24 µs a request; a page request through the proxy takes 1.3 to 1.7 ms locally (median, both hosts). The home page's first JavaScript is 188 KB gzip (Next.js and React only: no session code, and no message code since the Toaster lives in the app's frame and the sign-in screens), against 235 KB for a sign-in screen. Known limit: an unknown address on the site host answers 404 with the right title, but Next sends its bare error page and draws the site's not-found with JavaScript, so it is blank without it (a host-aware root not-found made every route dynamic, so it was not used).

### Email me at launch (26 Nov 2026)

**Open since the privacy page (26 Nov 2026).** `emailListOpen()` in `apps/web/lib/site-pages.ts` is true only while `SITE_PAGES` holds `/privacy` (decided 25 Nov: no address is kept before people can read what is done with it). Pull request 2 added the page, so the home page shows the form, the bar shows "Email me at launch", and the proxy passes on `POST /api/early-access` on the site host (`lib/proxy-rules.ts`, `lib/site-host.ts`). Taking the privacy page out of `SITE_PAGES` closes all three again. The consent sentence beside the field links the privacy page.

Before launch the landing page's form keeps an email address, and nothing else, for the emails its sentence names: the launch email, and for addresses given from 3 Dec 2026, up to 3 short questions before it.

| Table | What it holds |
|---|---|
| `early_access_signups` | `email` (the key: trimmed, in lower case, at most 254 characters, a check says so), `created_at`, `consent_text` (the exact sentence shown beside the field when the address was given: `EARLY_ACCESS_CONSENT` in the contracts, the API's own copy, never the caller's), `notified_at` (empty until the launch email is sent, so it goes once). Row-level security on, no account: nobody has one yet |
| `early_access_limits` | `key` (an HMAC of the caller's address keyed with the API's `BETTER_AUTH_SECRET`, so a copy of the table alone gives no address back; IPv6 counted by its /64; or `all`), `window_started_at`, `attempts`. One upsert per key counts a try or starts the hour again, so tries sent at once are counted exactly; rows older than 2 hours are deleted on every try, a refused one too |

`POST /api/early-access {email}`: open (`OPEN_PATHS`), still behind the proxy's secret on the hosted copy. Every try counts toward the caller's 10 an hour, a refused one too (`x-builtiz-client-ip`, which the API trusts only from the proxy; with `TRUSTED_PROXY_HOPS` unset on the web app every visitor shares one address, so it must be 1 on the hosted copy). Only a well-formed address counts toward everyone's 1,000 an hour, so junk cannot close the list for all. Past either, 429 with a sentence and `retry-after`. An address that is not one: 400, "Check this email address. Nothing was saved." Otherwise 200 `{saved: true}`, the same whether or not the address was already on the list. The page checks the address with the same function first (`earlyAccessEmail` in the contracts). No email is sent yet: the launch email must carry `MAIL_POSTAL_ADDRESS` in its footer and is not sent while it is empty.

### The legal pages (26 Nov 2026)

`/privacy`, `/data-deletion`, `/terms` and `/refunds` on the site host (`app/(site)/site/<page>`), static, built from `LegalPage` (`components/site/legal-page.tsx`). Each sentence says what is true on the hosted copy today: a network's lines show while it is `live` in `HOSTED_NETWORKS` or built and connectable before the landing page opens it (`BUILT_NOT_OPEN`, `lib/site-demo.ts`; Mastodon from #45 until it went live on 28 Nov 2026, X from #46 until 29 Nov, Threads since #44, Telegram since #92), so the privacy policy and the deletion page cover an account before anyone can connect it (`lib/legal-networks.test.ts`), the ways to sign in come from `HOSTED_SIGN_IN`, and Paddle's lines only once `FEATURES.billing` is on (all in `lib/site-claims.ts`). The governing-law section of the terms is the one place the country is named. The create-account screen links the terms and the privacy policy on the site host when `SITE_HOST` is set (none on a self-hosted copy). `pnpm check:copy` reads these pages with the key `site.legal.page`, where the names of the services Builtiz runs on are allowed.

### Search fields and counting visits (2 Dec 2026)

Every public page takes its title, description, its one address (`canonical`) and its link-card tags (Open Graph, and the X card `summary_large_image`, whose image is `public/brand/link-preview.png`) from `pageMetadata` in `lib/site-seo.ts`; a test holds titles to 60 characters and descriptions to 155. `robots.txt` allows every crawler, names the search, AI answer and training crawlers, and names the sitemap; the sitemap lists `/`, `/networks` and each network page (`networkPaths()`), `/assistants` only while an assistant is shown (`assistantPaths()`), and `SITE_PAGES` (`lib/site-crawl.ts`). The home page carries Organization and SoftwareApplication JSON-LD, `/networks` CollectionPage, and each network page WebPage, each with a BreadcrumbList (`lib/site-structured-data.ts`): no rating, review, price or person.

Visits to the public pages are counted with PostHog (`posthog-js`, EU Cloud), only when `NEXT_PUBLIC_POSTHOG_KEY` is set at build; unset, its code is never fetched and the pages make no request off builtiz.com. `components/site/site-analytics.tsx`, in the site's layout only, does what `lib/site-analytics.ts` says: cookieless mode, memory persistence, no person profiles, no autocapture, replay, surveys, flags or extra scripts, and nothing loaded when the browser sends Do Not Track or Global Privacy Control. A `before_send` allowlist sends only the page view and `site_demo_typed`, `site_launch_clicked` and `site_launch_joined`, each with only `SENT_FIELDS` (the browser string included: PostHog's cookieless counting needs it), the address cut to its path and the referrer to its host, and only on the site's own pages (`SITE_PATHS`; the not-found page sends nothing), so typed text and email addresses cannot leave. A test pins the fields to the privacy page's list. Cookieless events count only once the PostHog project has cookieless mode switched on; PostHog drops them otherwise. Measured 2 Dec on a production build with no key: the home page's first JavaScript is 202 KB gzip (200 before), with no request to another host.

### Deleting an account (26 Nov 2026)

`apps/api/src/delete-account.ts`, run by hand as `delete-account` until in-app delete exists (runbook: `docs/account-deletion.md`). One transaction locks the person and the account first (a row added for it meanwhile waits, then goes too), refuses an address two people share in different capitals or an account two people share, locks the account's posts (`for update`), refuses while one is `publishing` (a claim the worker has made waits for, or is waited on by, the lock, so a post is never deleted under a send and nothing posts after), reads and locks the stored network sign-ins (refusing without `TOKEN_KEYS`, which ends them), deletes the account (the cascade takes drafts, posts, social accounts and their sign-ins, saved choices, sign-in starts and memberships), its people (devices, sign-in methods, and reset links, which keep the person's id as their value), and the address on `early_access_signups`, then logs the account. After the commit each network is asked to end its sign-in (`signOutAtNetwork`, shared with Disconnect). Without `--confirm` the same transaction runs and rolls back. A lock timeout or deadlock answers "busy", and a failure prints only the error's kind and code, never an address. `--again` deletes every logged account a restore brought back. Then `deleteAnalytics` waits `IN_FLIGHT_MS` from `deleted_at` (60 s, written with `clock_timestamp()` at the deletion's end: a flush and each timed-out retry of an event sent before the commit; PostHog deletes only the events it holds when asked) and calls PostHog's bulk delete by distinct id (`packages/analytics/src/person.ts`, `POST /api/projects/{id}/persons/bulk_delete/` with the events and recordings, a personal key with `person:write`), recording the yes in `deleted_accounts.analytics_deleted_at` only for the `deleted_at` it asked about; `--analytics` asks again for every empty one and every yes of the last 7 days (posthog-node keeps a batch that could not reach PostHog and sends it later, so 60 s is not a bound), and `--again` empties it with a new `deleted_at`. With `POSTHOG_KEY` set and no personal key, the command refuses before deleting anything. Queued jobs for a deleted post are left; they hold only its id and find nothing to claim.

| Table | What it holds |
|---|---|
| `deleted_accounts` | `account_id` (the key; no link to `accounts`, since that row is gone), `deleted_at` (the latest deletion; `--again` renews it), `analytics_deleted_at` (when PostHog accepted the deletion; empty means `--analytics` asks again). Nothing else about the person. Row-level security on. Read by `delete-account --again` after a restore |

The landing page's demo runs in the browser on the composer's rules (`lib/site-demo.ts`): nothing typed is sent or kept, and it makes no request.

## Hosting

`render.yaml` defines the API (web service) and worker (background worker) from one `Dockerfile`, in the database's region. The worker gets 90 seconds to finish posts it is sending when a deploy stops it. Backups and the restore drill: `docs/backup-and-restore.md`. Security pass: `docs/security.md`. Self-hosting needs the same image plus Postgres (`docker-compose.yml` has Postgres for local use).

| Service | What runs there | Region |
|---|---|---|
| Render | The API (web service) and the worker (background worker), from one image | Oregon, United States (`render.yaml`) |
| Supabase | Postgres 17 | United States (Oregon), the same region as Render (the privacy policy) |
| Vercel | The web app: the app and the public pages | United States, and the edge near the visitor (the privacy policy) |
| Resend | Email, through `SMTP_URL` | United States (the privacy policy) |
| Cloudflare R2 | Media files, once media uploads are built | Unknown: the repo says nothing yet |
| PostHog | App events from the API and the worker, and the public pages' visits | EU Cloud, Germany (`eu.i.posthog.com`, fixed in code) |
| Sentry | Error reports, and the uptime monitor on `/api/status` | EU, Germany (the privacy policy); the organisation's region is checked in `docs/measurement-setup.md`, step 1 |
| Google Workspace | Email people write to Builtiz | United States and other countries (the privacy policy) |


Which branch deploys where (rules in `CLAUDE.md`, "Branches and deploys"):

| Until launch | From launch |
|---|---|
| `dev` deploys to app.builtiz.com (sign-ups off) and builtiz.com (public pages, open to everyone): a merge is live within minutes | `main` deploys there instead, through a release pull request |

`render.yaml` sets no `branch`, so its services follow the branch the Render Blueprint is linked to: `dev` until launch, then `main`. Vercel's production branch moves the same way. CI runs on every pull request and on pushes to `dev` and `main`.

## Known gaps

Everything still open, by area. The date is when it was last confirmed true: 27 Nov 2026 where the code or a merged pull request was checked that day, 26 Nov where the 26 Nov docs audit read it. A closed gap is deleted, not struck through. The dated records (`docs/security.md`, `docs/load-test.md`, `docs/backup-and-restore.md`) point here for what is open.

### Publishing and the engine

- **The restore's settle step and the release job are not built** (26 Nov, confirmed 27 Nov). `PUBLISHING_PAUSED` is. A restore means settling posts by hand with SQL (`docs/backup-and-restore.md`). Bluesky and LinkedIn are live, so the gate "before the first real network connector" has passed unmet. Closes before sign-ups open, with the first hosted restore drill.
- **A post is put on hold only for its social account** (needs reconnecting, disconnected) (27 Nov). Other held reasons and the late drain's spacing (one late post per account every 30 minutes) are not built: the sweeper re-queues late posts at once, and `PUBLISHING_PAUSED` only stops claims.
- **A network that cannot check exactly** (LinkedIn; X when more than 30 posts went out since, its paid read budget) leaves a post `unconfirmed` with the problem `unclear` until the person answers "It's on LinkedIn" or "It's not there" (26 Nov). Nothing reminds them beyond the "Needs you" badge.
- **If the connection freezes while a post is being scheduled,** the API cannot know whether it was saved and answers with an error (26 Nov). Sending Schedule again is safe: a draft has one live post per social account.
- **Builtiz's test network** keeps what it holds in the worker's memory, so a post left Checking across a worker restart ends Failed (26 Nov).
- **The queue's jobs are fetched in the order they were created,** not the order they are due (`docs/load-test.md`, pg-boss facts, 19 Nov): in a backlog a post due earlier but scheduled later waits behind earlier-scheduled ones. Not seen to matter at 500 posts a minute.
- **Not covered by the load test** (19 Nov): a slow database that still answers, lost packets, a freeze on the network's side, months of data (pg-boss keeps finished jobs 7 days), the API and web app under load, and clocks on different machines.
- **The hosted copy has not had the load test repeated** (27 Nov): `burst`, `drop`, `overlap` and a 24-hour `soak` on the worker at Render, with the connection budget checked against the session pooler's 15-connection default and a deploy that runs two workers at once. Before sign-ups open.
- **Nothing calls `/api/status` yet** (5 Dec): Sentry's uptime monitor will, with an email alert, once its keys are set (decided 4 Dec 2026, in place of Better Stack; `docs/measurement-setup.md`, step 4). A 503 fails the check. The app's "posting has stopped" banner and the container health check come with their own pieces.

### Error reports

- **A message changed after its stack was read, cut exactly at a line's end, whose following lines are shaped as frames of Builtiz's own files,** cannot be told from a real stack, and those lines are sent as frames (5 Dec). No library Builtiz uses does this.
- **A crash is not reported to Sentry** (5 Dec): Sentry's process handlers would change how the API and the worker end on an unhandled rejection, so they are off; the crash is in the host's log. The web app's own server (its proxy and server-drawn pages) reports nothing either.
- **Browser reports have no source maps** (5 Dec): frames point at the minified scripts. Uploading them needs `withSentryConfig` and `SENTRY_AUTH_TOKEN` at build, a follow-up.
- **Sentry's browser code is 179 KB gzip,** fetched on the first error a screen reports (5 Dec). Loading only `@sentry/browser` would be smaller, but it is not in the stack.

### Networks and social accounts

- **No automatic second send on Bluesky** (29 Nov). The live check on the hosted API confirmed that a used key stores no second record and answers `500 InternalServerError` (`docs/connectors.md`). Sending a used key again is therefore safe, but turning that on is its own decision; until then an unclear answer is settled only by reading the key back.
- **Images, Bluesky's own sign-in page, and results are not built** (27 Nov). A link preview image over 1,000,000 bytes posts with a preview that has no image.
- **30 days after a disconnect nothing is cleaned up and no email is sent** (26 Nov); posts on hold stay until the person acts. A person's picture is read at connect and reconnect, so a new picture shows only after the next reconnect. The reconnect email is sent without the post waiting for it, so a worker that stops at that moment can lose it; the banner still shows.
- **The limit of 10 connect tries in 5 minutes is kept in each API copy's memory** (27 Nov, `social-accounts.controller.ts`), so two copies allow 20.
- **Mentions are looked up at post time,** at most 10 a post. Bare addresses are marked as links only with a common ending (`.com`, `.dev`, `.io` and about 50 more); any address with `https://` is always marked (26 Nov).
- **Sign-in at the networks X and LinkedIn (as a way to sign in to Builtiz) is wired but untried** (26 Nov): no keys exist yet, and X gives an email only when its app asks for that permission.
- **Rotate each network's sign-in secret before it ends** (26 Nov; Microsoft's lasts at most 2 years); the date goes in the password manager with the secret.

### Sign-in and safety

- **Better Auth's own routes answer refusals in its words, with a code** (26 Nov). The web app shows its own sentence for each code, but a person reading the answers through an AI assistant would see the library's words. Ours replace them when AI assistants can sign in.
- **A refused sign-up is answered like a new one** (so nobody learns which emails exist). In `first-person`, a person whose 15 minutes ran out, who lost a race for the code, or whose code was replaced by an API restart sees "check your email" and no email comes. Every API start with nobody on it writes a fresh code; with two API copies starting at once, both codes work (26 Nov).
- **In `first-person` on a copy that sends email,** the copy closes when someone has confirmed their email or has ever been signed in; until then the code can be used again and removes any earlier unconfirmed try. One case is left: an owner who made their account before email was turned on, and whose every sign-in has since ended, no longer counts, so the copy offers set-up again to whoever can read the log. Sign in once after turning email on (26 Nov).
- **On a copy with `SIGNUPS=closed`,** a sign-up by email is answered "check your email" like any other, and no email comes; the web app does not offer "Create account" there (26 Nov).
- **The origin rule matches one address,** so a preview address of the web app, or `127.0.0.1` in place of `localhost`, cannot change anything (26 Nov).
- **Better Auth keeps the session token in `auth_sessions` unhashed** (the library has no option): a copy of the database is a copy of every sign-in until those rows are deleted (26 Nov).
- **The limits on guessing count by address only** (26 Nov). A limit per email (a wait that grows after wrong passwords) is not built, and `POST /api/setup` has no limit of its own (the code has about 70 bits).
- **No test signs in through a real or a stand-in network** (26 Nov), so these are read from the library's code, not proven: that the sign-up gate runs for a network sign-up, that a network joins an account only with a confirmed email, and Microsoft's confirmation. With no mail settings a Microsoft address is not confirmed by anyone. A draft row whose account is neither `local` nor a UUID would stop migration 0003; no copy has one.
- **A password reset on a copy with no mail settings needs a command, and none is written** (27 Nov: no such file in `apps/api/src`).
- **Keep Better Auth current** (26 Nov): it is pinned to one exact version and had about 40 security advisories in 2026. Read its advisories each month and raise the pin; at once for one that touches sign-in, sessions or the networks.
- **Supabase's root certificate expires in April 2031** (26 Nov): replace `certs/supabase-ca.crt` before then, when Supabase publishes the next one.
- **Before the repo goes public** (27 Nov: the Dockerfile still uses the tag `node:22-slim` and CI runs no image scanner): pin the Docker base image by digest and rebuild weekly; scan the image for known vulnerabilities in CI (a scanner needs approval first); turn on Dependabot alerts, CodeQL and secret-scanning push protection in the repo's settings. The one known development-only advisory (esbuild 0.18 under drizzle-kit) is left until drizzle-kit drops `@esbuild-kit`.

### The browser

- **Sign-out in a browser that cannot keep anything** cannot see text that is unsaved on another tab's screen, so that text is lost unasked. In an ordinary browser the sign-out stops and names the draft. In such a browser the "Sign in again" dialog says the text is only on this screen and offers the password only (26 Nov).
- **On a shared computer,** text kept for one person whose sign-in ended stays in local storage after the next person signs in and out (a sign-out empties only the signed-in account's text). It goes after 30 days, or when the first person signs out there; anyone with developer tools can read it until then. Emptying it at the next person's sign-out would delete the first person's work unasked; the choice is open (26 Nov).
- **Signing out with a sign-in that has already ended, and text unsaved,** shows two questions at once (sign in again, and sign out and delete). Either works (26 Nov).
- **If a delete follows a save that did not land,** the unsaved text stays in the browser for up to 30 days so Undo can bring it back (26 Nov).
- **The web app's tests cover its plain code** (27 Nov: no `.test.tsx` exists): the saving rules, the shared list, the list's age groups and arrow-key moves, what the proxy passes on, and the rules of signing in and out. The screens and the proxy's route file were checked by hand in a browser and with `curl`.

### Data

- **Both draft tables have row-level security on with no policy,** set by their migration (26 Nov). Only the role that owns the tables and a superuser can read or write them, so the app must connect as that role: as another role it would see an empty list and fail every save, with no clear message. Local, CI and the hosted copy all connect as the owner; no test covers another role. The three older tables get row-level security by hand on the hosted copy, not from a migration. A deleted draft's row and text are kept without limit; a clean-up after a set time needs a decision on that time.
- **The Drafts list checks each draft for a live post as it walks** (26 Nov): with thousands of posted drafts and few drafts left, a page reads many rows (2.4 ms with 1,456 read for 51 shown). A flag on the draft would fix that if it grows. A search reads every draft of the account (`ILIKE`, 30 ms at 10,000); an account with far more needs a trigram index.
- **`deleted_accounts` lives in the same database it protects** (26 Nov; `docs/backup-and-restore.md`). An in-place restore loses deletions made after the backup unless they are exported first, and losing the database loses them for good. Next: also append each deletion (account ID and time only) to a log outside it, such as the backup storage.

### Backups

- **Supabase's backups cannot be downloaded and live inside Supabase** (26 Nov): losing the project or the organization loses every backup. The nightly encrypted `pg_dump` outside Supabase is a launch gate, and its job needs approval first. Point-in-time recovery comes after launch; media files have no backup until media uploads are built.
- **The hosted restore drill has not been run** (27 Nov). It runs once Supabase has a daily backup, and again before launch (`docs/backup-and-restore.md`); step 4, decrypting a stored sign-in with the production key, runs once network sign-ins exist.
