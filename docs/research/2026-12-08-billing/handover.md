# Billing: hand-over

As of 8 Dec 2026. Research and design for the billing slice (the 8 Dec order of work: billing starts now on the payment provider's sandbox, behind a switch that stays off). No product code yet: the build waits for the founder's answers to `questions.md`.

- `study.md`: facts only, with sources and dates: Paddle Billing, Dodo Payments (the fallback), and how 12 other products handle pricing, checkout, limits, billing settings, cancel, refunds and emails.
- `stress-cases.md`: what can go wrong, what the design does, and the test that guards it.
- `questions.md`: the decisions only the founder can make, one batch of five.
- Wireframes: a private design canvas, phone first, sent to the coordinator (three options for `/pricing`, A on desktop, and five app moments).
- One independent review (8 Dec) found 20 points; section 7 says what was taken.

## 1. What a person can do when it is done

1. **See the plans** on builtiz.com/pricing: Free, Builder and Pro, in their own money, monthly or yearly, what the X limits mean, the price promise, and open answers to the questions people ask. Before sign-ups open the page says "Plans start when Builtiz opens." and its button is "Email me at launch" (the 25 Nov public pages row); after, "Start free" goes to sign-up and "Choose Builder" to sign-up, then checkout.
2. **Pay in the app** without leaving it: a sheet with Builtiz's own summary (the plan, the founding-member discount, tax, today's total, what comes next) around the provider's payment form.
3. **See the plan and its use in Settings › Plan:** the next payment, the founding-member discount and when it ends, the month's X posts used, "Change plan", "Pay yearly", the card and receipts (on the provider's own page), and cancel.
4. **Meet a limit before it bites:** under the words (as X's link allowance does today) and in the check before Schedule, with the reason, when there is room again, and a quiet "See Pro".
5. **Cancel in one question,** with an optional reason that never blocks. The plan runs to the end of the time paid for; nothing is deleted.
6. **Be told by Builtiz,** in the app and by email, when a payment fails and when a plan ends, and which posts wait for a plan.

The provider sends receipts, invoices, refund emails and its legal reminders (`study.md`, 1.6). Whether it sends a payment-failed email without its paid recovery add-on is not settled in its docs, so Builtiz sends its own.

## 2. Data in plain words (names picked from the naming rules)

| Name | What it holds |
| --- | --- |
| `PLANS` (in `packages/contracts`; `apps/web/lib/site-prices.ts` re-exports it, as the site guide names that file) | Each plan's limits: `free`, `builder`, `pro`, with `xPostsPerMonth`, `xLinkPostsPerMonth`, `postsPerMonth` (Free's 15 off X; null is no limit), `socialAccountsPerNetwork`. One edit changes the page, the app and the API |
| `PlanName` (type) | `'free' \| 'builder' \| 'pro'`. Two local `Plan` interfaces exist (`proxy-rules.ts`, `delete-account.ts`); they keep their names inside their files |
| `subscriptions` (table) | One row per provider subscription: `account_id`, `provider` (`paddle`, `dodo`), `provider_env` (`sandbox`, `live`), `provider_subscription_id`, `provider_customer_id`, `plan` (`builder`, `pro`), `billing_interval` (`month`, `year`), `status` (`active`, `past_due`, `paused`, `canceled`), `current_period_ends_at`, `ends_at` (a cancel scheduled for that time; null if none), `past_due_since`, `founding` (true when the founding discount applies), `founding_ends_at`, `created_at`, `updated_at`. At most one row per account that is not `canceled` (a partial unique index) |
| `billing_events` (table) | Each webhook received: `provider`, `provider_env`, `event_id` (unique with `provider`), `event_type`, `occurred_at`, `account_id` (null when it matches no account), `outcome` (`applied`, `older`, `unmatched`, `refused`), `received_at`. No payload and no person data |
| The account's plan | Not a column: `planOf(account)` is the subscription's plan while it is `active` (a scheduled cancel stays `active` until its date) or `past_due`, for the environment the API runs in; otherwise `free`. `canceled` is always `free`. While `past_due`, X follows the grace in question 4 (`past_due_since`); other networks keep the plan until the provider cancels |
| Posts held for a plan | A new post problem `needs_plan` in `POST_PROBLEMS`: on hold, never failed. Reconnecting an account releases only holds whose problem is about the account (`social-accounts.ts` today releases every `on_hold` post); a plan coming back releases only `needs_plan` holds |
| `BILLING` (API setting) | `off` (default; self-hosted copies and the hosted copy until the gates pass), `sandbox`, or `live`. The API refuses to start when the keys' prefixes do not match it (sandbox keys hold `_sdbx` and client tokens `test_`, `study.md`, 1.1 and 1.8). With `sandbox`, only accounts listed in `BILLING_ACCOUNTS` see plans and limits; everyone else keeps today's behaviour. The webhook route answers 404 only while `off` |
| `FEATURES.billing` | Only what public pages and legal lines may claim. It goes true in the go-live pull request, with `BILLING=live` |
| API routes | `GET /api/plan`, `POST /api/plan/checkout` (makes the provider transaction on the server, with the account id in its custom data; the browser only opens it), `POST /api/plan/change`, `POST /api/plan/cancel`, `DELETE /api/plan/cancel` (keep the plan), `POST /api/plan/portal`, `GET /api/prices?country=XX` (for the site's server), `POST /api/billing/webhook/paddle` (in `OPEN_PATHS`; the provider calls the API's own address, not the web proxy) |
| Analytics (`docs/architecture.md`, Revenue) | `checkout_started` from `POST /api/plan/checkout`; `subscription_started`, `subscription_changed`, `subscription_canceled`, `payment_refunded` from the webhook job after the `billing_events` insert; `plan_limit_reached` from the check before Schedule. Sent only with `BILLING=live`. The architecture's field `interval` becomes `billing_interval`, one name for one idea; `plan_limit_reached` and the person property `plan` join its Revenue list |

The 25 Nov tables `country_rules` and `country_plan_limits` are not built: since 2 Dec the limits are the same in every country, and the provider holds each country's price. This changes a recorded decision, so the coordinator asks the founder for a yes (questions.md, "Also").

## 3. The provider interface

Normalised so the rest of Builtiz never sees a provider's words. Events are `provider_state` (the subscription's whole state, applied if newer), `refund_approved`, `chargeback`, `ignored`.

- `verifyWebhook(rawBody, headers)`: an event or a refusal. Paddle: `Paddle-Signature` `ts` and one or more `h1`, HMAC-SHA256 of `ts:body`, constant-time, within 60 seconds either way (Paddle signs each retry anew, seen on the sandbox 13 Dec; live unchecked). Dodo: Standard Webhooks.
- `prices(country)`: each plan and interval, formatted, for a country code (never the visitor's IP).
- `startCheckout(account, plan, interval)`: a provider transaction made on the server; the app opens it by id.
- `subscription(id)` and `checkoutResult(transactionId, account)`: the provider's current state, to fill the gap of a slow webhook; the transaction must carry the signed-in account's id.
- `changePlan(id, plan, interval)`, `cancelAtPeriodEnd(id)`, `keep(id)`, `cancelNow(id)`, `portal(customerId)`.

**Plan changes, from Paddle's rules (`study.md`, 1.4):** no change is possible while `past_due` or within 30 minutes of renewal, and a change of interval is immediate. So: an upgrade applies at once with a prorated charge; a downgrade and a switch to yearly apply at once with Paddle's proration credit, and the X count for the month is read against the new plan from that moment. A "downgrade at the period's end" would need our own pending change and a job; it is left for later unless the sandbox shows the credit confuses people.

**Webhook handling:** the route checks the signature over its own raw body (mounted before `readBody()`), inserts `billing_events`, answers 200, and queues the work (the provider wants an answer within 5 seconds). The job reads the subscription's current state from the provider and applies it, so events out of order or with the same `occurred_at` cannot leave an old state. An approved full refund of a payment, or a chargeback, ends the plan at once with `cancelNow`.

**Dodo differs** (`study.md`, 2): renewals settle up to days late for UPI and Pix, retries and dunning emails are off until switched on, and with no grace period a failed renewal goes straight to `on_hold`. Its adapter maps those to the same four statuses.

**No new npm dependency.** The signature check is about 20 lines with `node:crypto`; the API is a few `fetch` calls. Paddle says to load Paddle.js from its CDN; it loads only on the app's checkout sheet and on `app.builtiz.com/pay`.

## 4. Decisions taken as Claude's calls (the founder can change any)

- **The founding discount:** two provider discounts (12 monthly periods; 1 yearly period). "First 200" is counted by Builtiz (`subscriptions.founding`), and the API stops offering the discount at 200 or at 90 days after launch; the pricing page reads that from the API at render time, not from a build constant. A founding member who moves monthly to yearly in year one keeps the discount for the rest of the year (`founding_ends_at`); Builder to Pro keeps it; a refund and a new subscription does not get it again.
- **Tax shown:** prices exclusive of tax, with "Plus tax where it applies." on every card (the 25 Nov row), and the checkout's total says the tax.
- **The country:** from the `x-vercel-ip-country` header on the server render of `/pricing`, cached per country for an hour; if the provider cannot be reached, the page shows the last good prices, or US dollars with "Prices in US dollars".
- **`/pay` works signed out:** Paddle's own emails link there to update a card. It only opens the provider's checkout for the transaction in its address and shows nothing from the account.
- **Retain:** Paddle.js loads it on live with no documented way to turn it off. Builtiz loads Paddle.js only on the two pages above and passes no customer to Retain (`pwCustomer: {}`, which Paddle documents for a visitor not signed in; whether Retain then sends nothing about the person is checked on live), and the privacy policy names it.
- **In-app drafts** (5, 300 and 600 in the 2 Dec plan row) are left out of the plans until in-app AI drafting exists (after launch): a page says only what is true today.
- **Deleting an account** cancels its subscription at the provider at once, before the rows go; the deletion page says so.

## 5. Pull requests, in order (after the answers)

Each against `dev`, behind `BILLING=off`, with tests against a provider stand-in (`testing/paddle-stand-in.ts`, as X has its own) and the reviews of `docs/slice-recipe.md`; security review on 2, 3 and 6.

| # | Pull request | What it holds | About |
| --- | --- | --- | --- |
| 1 | Plans and limits | `PLANS`, `planOf`, `BILLING` and `BILLING_ACCOUNTS`; the counts before Schedule; the X count again at publish under the account's lock, with the load test run again; `needs_plan` and the two release paths; the plan into `ScheduleInput`, replacing X's default of 25; a Free account pressing Connect X is told X needs a plan | 2 days |
| 2 | The pricing page (if question 2 is A) | `/pricing` from the picked wireframe under "Plans start when Builtiz opens.", prices from the API by country, the sitemap and footer (its structured data's offers wait for pull request 6: an offer nobody can buy is not true today); site-guide rule 2 and its test "no price drawn while `FEATURES.billing` is false" change to allow prices under that heading; the terms', privacy policy's and refund page's provider lines; `README.md`, `apps/web/PRODUCT.md`, `docs/ui-copy.md`. Needed before the provider's domain review | 1.5 days |
| 3 | Provider and webhooks | `subscriptions`, `billing_events`, the migration; `BillingProvider` and the Paddle adapter; the webhook route and its job; signature, repeat, order, refund and unknown-price tests; the stand-in; the revenue events | 2 days |
| 4 | Checkout and Settings › Plan | The checkout sheet and `/pay`, the slow-webhook read, change, yearly, cancel and keep, the portal link | 2.5 days |
| 5 | Payment failed and plan ended | Builtiz's notices and emails, the `past_due` rule (question 4), and cancelling at the provider in `delete-account` | 1 day |
| 6 | Go live | Live prices, discounts, webhook destination and domain approval checked; the live API key has the permission to read adjustments (the sweep's read of refunds; without it `BILLING_REFUNDS_NOT_READ`); `BILLING=live` (it refuses to start without a `SENTRY_DSN` Sentry can read, and Sentry's alert on billing's alarms is set up first: `docs/measurement-setup.md`, step 9), `FEATURES.billing` true; offers in `/pricing`'s structured data; the analytics on; Retain's behaviour with `pwCustomer: {}` checked on live; existing accounts with X accounts or extra social accounts at go-live (each starts on Free with its X posts on hold, or on a grace the coordinator agrees with the founder) | 1 day |

About 10 days, plus review rounds. Pull request 6 waits on the launch gates.

### Hosted registration preflight

Keep public signups closed while preparing the release. After building workspace dependencies, run the source check with `node scripts/check-billing-launch.mjs`. Then compare the intended hosted configuration and the release source before opening registration. Fill each option from that service's intended setting for the release. The values shown below are the required settings. Use mode values only and omit credentials and account IDs.

```sh
node scripts/check-billing-launch.mjs --hosted-registration \
  --web-build-signups=open --web-build-billing=off \
  --web-runtime-signups=open --web-runtime-billing=off \
  --api-signups=open --api-billing=free --api-x-post-caps=on \
  --worker-billing=free --worker-x-post-caps=on
```

This command checks the intended settings. Keep registration closed while migrating and deploying both services. With `BILLING=free`, every new account gets monthly Free limits and one connection per supported network. Existing accounts keep their prior access. The API shows Free without opening checkout or loading payment credentials. Keep the X caps on for existing customers who can use X.

Verify the exact serving API and worker revisions, matching `free` status, a fresh account with working limits, and the closed checkout before opening registration. Once Free customers exist, starting either service in `off` or `sandbox` is refused. Close registration to stop new signups. Keep both services on builds that enforce the enrolled plans and retain their records. Older builds cannot read the Free setting or enforce those limits. Do not downgrade them after enrollment. Payments have their own separate go-live checks.

## 6. Connected pieces (for the founder to approve)

1. **builtiz.com/pricing** (new page) and the bar's and footer's "Pricing" link.
2. **The home page:** its button stays "Email me at launch" until sign-ups open; a question on price joins its questions.
3. **The legal pages:** the terms' reseller lines and the refund page's provider line shown before the domain review; the privacy policy names the provider as a processor and its Retain script on the app's checkout; the deletion page says a deletion cancels a plan.
4. **The app:** Settings › Plan, the checkout sheet, `/pay`, the line under the words and the check before Schedule, the Calendar's notice for held posts.
5. **The engine:** X's monthly caps per plan, Free's 15 posts, social accounts per network, `needs_plan` holds. The assistant limit of 10 posts a day stays the same on every plan.
6. **Emails:** the provider's receipts, invoices, refunds and reminders; Builtiz's "Your payment didn't go through" and "Your plan ended".
7. **Analytics:** the revenue events and the Revenue dashboard; the field rename to `billing_interval`.
8. **Search:** the sitemap, the footer, offers on `/pricing`.
9. **Hosting:** the provider's sandbox keys, `BILLING=sandbox` and `BILLING_ACCOUNTS` on Render, the client token on Vercel, the webhook destination at the API's own address, the default payment link (the founder's hands).
10. **Self-host guide:** `BILLING=off` means no plans and no limits.
11. **The MCP server:** an assistant's schedule answers name a plan limit the same way the app does.
12. **Account deletion:** the `delete-account` command cancels the plan first.

## 7. The review, judged

Taken: the domain-review deadlock (question 2 now covers it, and the pricing page moves before checkout); a real switch in the API, not a web constant; plan changes as Paddle allows them; `canceled` is always Free; refunds and chargebacks end a plan through `cancelNow`, from a queued job; `needs_plan` apart from the reconnect hold; one rule for counting at publish (X only, under the lock); `provider_env` and the start-up key check; deletion cancels at the provider; Builtiz counts the founding 200; `past_due` is a question; `/pay` signed out; Retain stated truthfully; the webhook details (server-made transactions, `OPEN_PATHS`, ordering by the provider's current state); the country source and fallback; names (`socialAccountsPerNetwork`, `billing_interval`, `provider_state`); the estimate (10 days, with a go-live pull request).

Changed from the review: the month for counting stays UTC, as X's caps decided on 28 Nov; question 4 asks only about `past_due`. The country tables move to a yes for the coordinator to collect, not a question slot.

## 8. The founder's hands

- The launch gates (detail with the coordinator).
- The sandbox: client token, API key, webhook destination and secret, the default payment link `https://app.builtiz.com/pay`, four prices (Builder and Pro, monthly and yearly) with country overrides, two founding-member discounts. A Claude.ai prompt comes with pull request 3.
- The keys on Render and Vercel, by 1Password item name.
- The domain review, once the pricing and legal pages are live (question 2).
