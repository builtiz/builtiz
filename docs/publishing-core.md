# Publishing core: the queue part

As of 19 Nov 2026. The brief for the first slice of the v1 publishing pipeline, built before the full queue load test (decided 19 Nov: build the queue part of the publishing core first, then test it). The design is the v1 architecture's Publishing pipeline section (approved 19 Nov); this slice builds it on today's `posts` table, one network per post. The claim moves to post targets when sign-in and connected accounts exist.

> A dated record. What is true now is in `docs/architecture.md`; what is still open is in its "Known gaps" and on the Task Board.

## What it does

A post goes out once, or ends failed with nothing sent, or ends "checking" until a check settles it. Nothing a crash, a restart or a deploy does can make it go out twice, and nothing leaves it stuck.

## States

| State | Means | Leaves by |
| --- | --- | --- |
| `scheduled` | Waiting for its time | The claim (to `publishing`) |
| `publishing` | Claimed; an attempt row says how far it got | The outcome, or the sweeper |
| `posted` | The network has it, once | Final |
| `failed` | Not posted, and the network said so or a check proved it | Final (a person's retry comes later) |
| `unconfirmed` (shown as "Checking") | Sent, reply lost: we don't know yet | The check: found = `posted`, absent = `failed` |
| `on_hold` | Waiting for its social account, which needs reconnecting or was disconnected (Connect Bluesky, 22 Nov). Written from `publishing` when the network refuses our sign-in before writing anything, and from `scheduled` by a disconnect or when the account is marked. Nothing is sent while it waits | Reconnecting, back to `scheduled` if its time is still ahead; otherwise the person schedules it again or moves it to drafts |
| `canceled` | Moved back to drafts by the person (Schedule and approve, 21 Nov). Written only from `scheduled` or `failed`; nothing here reads it, so a stale job finds nothing to claim | Final, or Undo within 60 s back to `scheduled` |

Each attempt row has a phase: `preparing` (claimed, nothing sent), `sending` (the request may have left), `done`, `abandoned` (the sweeper took it back; it can no longer arm).

## One run

1. **Claim**, one transaction: `scheduled` to `publishing` only if still scheduled, due by the database clock, past its not-before time, and publishing is not paused (`PUBLISHING_PAUSED`); insert an attempt in `preparing`.
2. **Prepare**: nothing for the test network. For a social account: renew the sign-in when due, save the post's key, mark links, build the link preview. It never creates a post, so a failure here is recorded as nothing sent, and the attempt never arms.
3. **Arm**: the attempt moves to `sending`, only if it is still `preparing`.
4. **Send**: one create call, 20-second timeout, no retry inside.
5. **Record** the outcome and the post's state in one transaction, retried for up to 9 minutes if the database blips.

| Outcome | When | Then |
| --- | --- | --- |
| Posted | The network confirmed | `posted` |
| Not sent | Provably before the request left: connect refused, name not found, connect timeout, or failed before writing | Back to `scheduled` with a back-off (1, 2, 5, 10, 20, 30, 60 minutes, then hourly) and a fresh job |
| Rejected | A definite refusal (4xx other than 429) | `failed` |
| Unknown | Timeout after sending, a reset, 5xx, and a 429 from a network that does not say it refused before writing | `unconfirmed` and a check job |
| Sign-in refused (22 Nov) | The network refused our sign-in before writing anything. A pass that only ended is renewed and the post sent once more first | `on_hold`; the social account needs reconnecting |
| Limited (22 Nov) | The network refused before writing anything and named a time (Bluesky's 429) | Back to `scheduled`, not before that time, with a fresh job |

## The sweeper and the check

- **Check** (own queue): reads the fake network by post ID. Found: `posted`. Absent: `failed`. A read that errors retries with growing waits for up to 6 hours. A late success always wins over `failed`.
- **Sweeper** (every 5 minutes, one at a time): `publishing` whose attempt never armed, 10 minutes after the claim: attempt `abandoned`, post back to `scheduled` with a fresh job. `publishing` whose attempt was `sending`, 10 minutes after it left: `unconfirmed` and a check. A `scheduled` post more than 10 minutes past due with no recent re-queue: a fresh job (the late drain; a duplicate job is harmless because of the claim). An `unconfirmed` post with no check queued: a check.

## Queue settings

| Setting | Value | Why |
| --- | --- | --- |
| Retries on publish jobs | 3, after 5, 10 and 20 s | A run that throws or is lost (its worker died, or the database handed out the job after the worker had stopped waiting for the reply) runs again, so its post does not wait for the sweeper. The claim lets only one run reach the network. "Not sent" does not use these: it schedules a fresh job with its back-off. Was 0 until the 20 Nov `freeze` test |
| Heartbeat | 90 s window, refreshed every 15 s | A killed worker frees its job in about 90 s plus the monitor interval |
| Supervise and monitor intervals | 15 s | So detection is about 105 s, not 150 s |
| Hard limit per job | 5 minutes (`expireInSeconds`), enforced through `job.signal` | No run hangs forever |
| Posts at once per worker | 10 (`PUBLISH_CONCURRENCY`) | The baseline sent one at a time |
| One post at a time per social account | `singleton` policy keyed by the post's lane: its social account, or the account for the test network (24 Nov 2026; was the account) | Enforced by a unique index, even with two workers. A slow or hung LinkedIn send no longer holds back a Bluesky post due at the same minute |
| Graceful stop | 80 s | Finishes sends inside the host's 90 s window |
| Database pool | posts at once + 2; pg-boss 4 | The architecture's connection budget |
| Database time limits | 10 s to get a connection (API 2 s); 15 s for a reply (API 12 s, pg-boss 60 s); inside a transaction 5 s for a lock and 10 s for a statement | A frozen database or a dead network path fails at the limit instead of holding a posting slot forever; the connection is then thrown away |

The API only sends jobs: it neither migrates nor supervises the queue. Migrations (`migrate.js`) install pg-boss's schema and create the queues.

## Words people see

None yet: there is no screen. The states map to the glossary words Scheduled, Posting now, Posted, Failed and Checking (`docs/ui-copy.md`).

## Tests (written first)

- Claim: 10 racing deliveries give 1 create; a paused instance claims nothing; a post not yet due is not claimed.
- Each outcome: posted; not sent goes back to scheduled with a not-before time and a fresh job; rejected fails with no retry; unknown becomes unconfirmed with a check queued.
- Check: found becomes posted, absent becomes failed, a read error retries; a late success overrides failed.
- Sweeper: an unarmed claim older than 10 minutes goes back to scheduled and cannot arm afterwards; an armed one becomes unconfirmed; an overdue scheduled post gets a fresh job; a fresh claim is left alone.
- The shared HTTP client: connect refused is "not sent"; a reset after the body was written is "unknown".
- Queue: one active job per lane with two workers; a hung job in one lane does not delay another (24 Nov); a run that fails runs again; the API's queue sends without supervising.

## Connected pieces

No connected pieces: no screen, email, public doc or listing changes. The self-host guide does not exist yet; when it does, it names `PUBLISHING_PAUSED` and `PUBLISH_CONCURRENCY`.
