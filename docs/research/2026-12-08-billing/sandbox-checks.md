# Billing: checks to run on Paddle's sandbox

As of 13 Dec 2026. Three facts about Paddle that its docs do not state and the code depends on, from the exactly-once audit of 13 Dec (lower items 8 and 9). Check 1 is answered (13 Dec); the two refund checks are not run yet: they need one subscription bought in the sandbox. No code changes for them until an answer is recorded here.

## What the docs say (read 13 Dec 2026)

| Question | Answer | Source |
|---|---|---|
| Is a retried delivery signed anew, or does it keep its first `ts`? | The docs do not say. Paddle's own check allows 5 seconds: "The default tolerance between the timestamp and the current time is five seconds." | developer.paddle.com/webhooks/signature-verification |
| How often is a failed delivery retried? | Sandbox: "we make 3 attempts in total, all within about two minutes." Live: "up to 60 attempts in total over about two days." | developer.paddle.com/webhooks/respond-to-webhooks |
| When does a payment carry `billing_period`? | Only renewals are named: "Set automatically by Paddle for subscription renewals". A first checkout payment (`origin` `web`), a proration charge (`subscription_update`) and a one-off charge (`subscription_charge`) are not described. | developer.paddle.com/api-reference/transactions/get-transaction |
| Does a full refund cancel the subscription? | The docs do not say. | developer.paddle.com/api-reference/adjustments/overview |
| Are sandbox refunds approved? | "For sandbox accounts, Paddle automatically approves all refunds every ten minutes." | developer.paddle.com/build/transactions/create-transaction-adjustments |
| Can a delivery's attempts be read? | Yes, `GET /notifications/{id}/logs`: each attempt's time and response code. The signature sent is not shown. | developer.paddle.com/api-reference/notification-logs/list-notification-logs |

## Check 1: a retried delivery's signing time (audit item 9)

**Why:** Builtiz refused a signature whose `ts` was more than 300 seconds from now (60 since this answer) (`SIGNATURE_TOLERANCE_SECONDS`, `apps/api/src/billing/paddle-signature.ts`). If a retry keeps its first `ts`, every live retry after 5 minutes is refused (written for the 300-second window; at 60 seconds, every retry after a minute), and an event that failed once is lost. The sweep's read of Paddle then repairs a stored plan within a day and reports `BILLING_EVENT_MISSED`, but not everything: a first event (no row yet to read) and a refund or chargeback event are not repaired by it.

**How:** a refused delivery's log line says how long before it came it was signed: `[billing] webhook refused: signature mismatch (signed 45 s before it came)`.

1. In the sandbox, add a second webhook destination at the hosted copy's webhook address, for one event type (`customer.created`). Its secret is not one Builtiz holds, so each delivery is refused with 400 and Paddle retries.
2. Create one customer in the sandbox by API.
3. Read the API's log for three "webhook refused: signature mismatch" lines within about two minutes.
4. Delete the destination and archive the customer.

**Reading the answer:** the same few seconds on all three lines means each retry is signed anew: narrow the window toward Paddle's 5 seconds. A number that grows with each retry (about 0, then tens of seconds, then over a minute) means a retry keeps its first `ts`: the window must cover live's two days of retries, or a signature older than the window must be taken when its event id is new (replays are already applied once by event id).

**Answer (13 Dec 2026, in the sandbox): each retry is signed anew.** One `customer.created` was delivered three times to a temporary destination whose secret Builtiz does not hold, and the hosted API's log says for each:

| Delivery | Came at (UTC) | Signed before it came |
|---|---|---|
| First | 22:07:19.745 | 0 s |
| Second | 22:08:02.933 | 0 s |
| Third | 22:08:45.236 | 0 s |

The two retries came about 43 seconds apart, each with a signing time of its own. So a retry is never refused for its age, whatever the window, and the case in "Why" above (every live retry past the window refused) does not happen.

What it means for the code: nothing had to change. The window is narrowed from 300 seconds to 60, which shortens the time a captured delivery could be sent again (replays are already applied once by event id) and keeps room for the API's and Paddle's clocks to differ. A delivery that was slow on its way comes again signed anew, so it costs a retry. A server clock steadily more than 60 seconds from Paddle's refuses every delivery until it is set right (`docs/architecture.md`, Known gaps); two such refusals within an hour are reported (`BILLING_WEBHOOK_CLOCK`). The three deliveries above, each signed 0 seconds before it came, say the two clocks agreed to about a second that evening; nothing more. Not checked: live (the sandbox makes 3 attempts in about two minutes, live up to 60 over about two days; that live signs each anew is taken from the sandbox, not seen).

How it was run: the destination was made and deleted and the customer made and archived through Paddle's API; nothing of the check is left in the sandbox. Paddle refuses a second destination at the same address, so the temporary one had a query string on the end, which the API ignores.

## Check 2: a refunded first payment (audit item 8)

**Why:** a refund ends the plan only when its payment carries a period that is still running (`endsThePlan`, `apps/api/src/billing/billing-job.ts`; `periodEndsAt` in `readTransaction`). If a first checkout payment has no `billing_period`, the commonest refund (within 14 days of the first payment) would not end the plan. The stand-in's payments always carry one (`apps/api/test/paddle-stand-in.ts`).

**How:** needs one sandbox subscription, made by a checkout with Paddle's test card.

1. `GET /transactions/{id}?include=adjustments` for the first payment: record `origin`, whether `billing_period` is set, and `subscription_id`.
2. Refund it in full (`POST /adjustments`, `action: refund`, `type: full`); the sandbox approves within ten minutes.
3. Record: the adjustment events that came, what the job made of each (`billing_events.outcome`), whether Paddle canceled the subscription by itself, and the plan Builtiz reads after.

**Answer:** not run yet.

## Check 3: a refunded proration charge (audit item 8)

**Why:** a full refund of a small proration charge (a plan change mid-period) must not end the whole plan. It would if that payment carries the running period.

**How:** on the same subscription, before check 2's refund.

1. Change Builder to Pro with `proration_billing_mode: prorated_immediately`.
2. Read the proration payment as in check 2: `origin`, `billing_period`, its amount.
3. Refund it in full and record the same four things.

**Answer:** not run yet.

## After the answers

A test first for each answer that needs code: the stand-in models the real first payment and proration payment (with or without a period, with their `origin`), and a retried delivery's `ts`. Then the rule: `readTransaction` reads `origin`, a refund of a `subscription_update` or `subscription_charge` payment never ends the plan, and a first payment without a period is judged by the subscription's own period.
