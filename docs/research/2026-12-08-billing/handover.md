# Billing: hand-over

As of 8 Dec 2026. Research and design for the billing slice (the 8 Dec order of work: billing starts now on the payment provider's sandbox, behind a switch that stays off). No product code yet: the build waits for Chintan's answers to `questions.md`.

- `study.md`: facts only, with sources and dates: Paddle Billing, Dodo Payments (the fallback), and how other products handle pricing, checkout, limits, billing settings, cancel and emails.
- `stress-cases.md`: what can go wrong, what the design does, and the test that guards it.
- `questions.md`: the decisions only Chintan can make, one batch.
- Wireframes: a private design canvas, phone first, sent to the coordinator (three options for `/pricing`, A on desktop, and five app moments).

## 1. What a person can do when it is done

1. **See the plans** on builtiz.com/pricing: Free, Builder and Pro, in their own money, monthly or yearly, what the X limits mean, the price promise, and open answers to the questions people ask. "Start free" goes to sign-up; "Choose Builder" goes to sign-up, then straight to checkout.
2. **Pay in the app**, without leaving it: a sheet with Builtiz's own summary (the plan, the founding-member discount, tax, today's total, what comes next) around the provider's payment form. The plan is on the moment the payment is taken.
3. **See the plan and its use in Settings › Plan:** the next payment, the founding-member discount and when it ends, the month's X posts used, "Change plan", "Pay yearly", the card and receipts (on the provider's own page), and cancel.
4. **Meet a limit before it bites:** under the words (as X's link allowance does today) and in the check before Schedule, with the reason, when there is room again, and a quiet "See Pro". A limit never fails or removes a post the person already scheduled.
5. **Cancel in one question,** with an optional reason that never blocks. The plan runs to the end of the time paid for; nothing is deleted.
6. **Be told once, by email and in the app, when a plan ends,** and which posts wait for a plan.

The provider sends receipts, invoices, refund and payment-failed emails and its legal reminders (`study.md`); Builtiz sends only what the provider does not.

## 2. Data in plain words (names picked from the naming rules)

| Name | What it holds |
| --- | --- |
| `PLANS` (in `packages/contracts`, read by the API, the worker and the web app; `lib/site-prices.ts` re-exports it) | Each plan's limits: `free`, `builder`, `pro`, with `xPostsPerMonth`, `xLinkPostsPerMonth`, `postsPerMonth` (Free's 15 off X; null is no limit), `accountsPerNetwork`. One edit changes the page, the app and the API. The site guide names `lib/site-prices.ts`; the API cannot import from the web app, so the numbers live in `packages/contracts` and the file re-exports them |
| `subscriptions` (table) | One row per provider subscription: `account_id`, `provider` (`paddle` or `dodo`), `provider_subscription_id`, `provider_customer_id`, `plan` (`builder`, `pro`), `billing_interval` (`month`, `year`), `status` (`active`, `past_due`, `paused`, `canceled`), `current_period_ends_at`, `ends_at` (a cancel scheduled for that time; null if none), `founding_discount_ends_at`, `provider_changed_at` (the `occurred_at` of the newest event applied), `created_at`, `updated_at`. At most one row per account that is not `canceled` (a partial unique index) |
| `billing_events` (table) | Each webhook received: `provider`, `event_id` (unique with `provider`), `event_type`, `occurred_at`, `account_id` (null when it matches no account), `outcome` (`applied`, `older`, `unmatched`, `refused`), `received_at`. No payload and no person data are kept |
| The account's plan | Not a column: `planOf(account)` is `free` unless the account has a subscription that is `active` or `past_due`, or `canceled` with `current_period_ends_at` still ahead |
| `BillingProvider` (interface, in the API) | The small interface both providers fit (section 3) |
| `FEATURES.billing` | The switch, false until the provider's written approval and the price talks. While false: no price on any page, no Plan section, no limits beyond today's, and the webhook route answers 404 |
| API routes | `GET /api/plan` (the plan, its use and the next payment), `POST /api/plan/checkout` (opens a checkout for a plan and interval), `POST /api/plan/change`, `POST /api/plan/cancel`, `DELETE /api/plan/cancel` (keep the plan), `POST /api/plan/portal` (a link to the provider's page for the card and receipts), `GET /api/prices` (the prices for a country, for the site's server), `POST /api/billing/webhook/{provider}` |
| Analytics events (`docs/architecture.md`, Revenue) | `checkout_started`, `subscription_started`, `subscription_changed`, `subscription_canceled`, `payment_refunded`, `plan_limit_reached`, sent from the webhook handler after the `billing_events` insert, only when the provider is live |

The 25 Nov tables `country_rules` and `country_plan_limits` are left out: since 2 Dec the limits are the same in every country, and the provider holds the prices for each country. This changes a recorded decision, so it is `questions.md`, question 5.

## 3. The provider interface

Seven calls, each written for Paddle now and for Dodo only if it is needed:

- `verifyWebhook(rawBody, headers)`: a normalised event (`subscription_changed` with the subscription's state, `payment_refunded`, `other`), or a refusal. Paddle: `Paddle-Signature`, `ts:body`, HMAC-SHA256. Dodo: Standard Webhooks headers.
- `prices(country)`: the formatted price of each plan and interval for a country, for the page's server.
- `checkout(account, plan, interval)`: what the app needs to open the provider's checkout (Paddle: a client token, price id, customer email and `customData`; Dodo: a checkout URL).
- `subscription(id)`: the provider's current state, used to fill the gap when a webhook is slow (`stress-cases.md`, 4).
- `changePlan(id, plan, interval)`: upgrade now with a prorated charge, downgrade at the period's end.
- `cancel(id)` and `keep(id)`: cancel at the period's end, and undo that.
- `portal(customerId)`: a short-lived link to the provider's page for the card and receipts.

Where they differ (`study.md`): Dodo's renewals settle up to days late for UPI and Pix, its retries and dunning emails are off until switched on, and with no grace period a failed renewal goes straight to `on_hold`. The interface maps both to the same four statuses.

**No new npm dependency is proposed.** The signature check is about 20 lines with `node:crypto`, and the provider's API is a few `fetch` calls. Paddle's own docs say to load Paddle.js from its CDN; it loads only on the app's checkout sheet and its default payment link page, never on builtiz.com (question 2).

## 4. Pull requests, in order (after the answers)

Each against `dev`, behind the switch, with tests against a provider stand-in (`testing/paddle-stand-in.ts`, as X has its own) and the reviews of `docs/slice-recipe.md`; security review on 2 and 3.

| # | Pull request | What it holds | About |
| --- | --- | --- | --- |
| 1 | Plans and limits | `PLANS`; `planOf`; the counts before Schedule and again inside the publish claim (Free's 15 a month, accounts per network, X's monthly total beside today's link allowance); the plan into `ScheduleInput`, replacing X's default of 25; on hold with a reason for a post a plan no longer covers; all off while the switch is off and on a self-hosted copy | 1.5 days |
| 2 | Provider and webhooks | `subscriptions`, `billing_events`, the migration; `BillingProvider` and the Paddle adapter; the webhook route with its own raw body; the signature, repeat, order and unknown-price tests; the stand-in; the revenue events | 1.5 days |
| 3 | Checkout and Settings › Plan | The checkout sheet with Paddle.js, the default payment link page, the slow-webhook read, Change plan, Pay yearly, cancel and keep, the portal link, the plan-ended email and notice | 2 days |
| 4 | The pricing page | `/pricing` from the picked wireframe, prices from the API on the server by country, `SoftwareApplication` offers, the sitemap and footer, the questions; the terms' and privacy policy's provider lines and the refund page under the switch; `README.md`, `apps/web/PRODUCT.md`, `docs/ui-copy.md` | 1.5 days |

About 6.5 days, plus review rounds. The switch is turned on in a pull request of its own once the gates pass.

## 5. Connected pieces (for Chintan to approve)

1. **builtiz.com/pricing** (new page) and the bar's "Pricing" link.
2. **The home page:** "Start free" replaces "Email me at launch" only when sign-ups open (a separate switch); its questions gain one on price.
3. **Settings › Plan** in the app, and the composer's line under the words and the check before Schedule.
4. **Limits in the engine:** X's monthly caps per plan, Free's 15 posts, accounts per network. The assistant limit of 10 posts a day stays the same on every plan (the 2 Dec plan row names no other number).
5. **Emails:** the provider's receipts, invoices, refunds and reminders; Builtiz's own "Your plan ended" email.
6. **Legal pages:** the privacy policy (the provider as a processor, what it holds, and Paddle Retain's script on the app's checkout), the terms (the reseller lines already written), the refund page (already written); each under the switch.
7. **Analytics:** the revenue events and the Revenue dashboard.
8. **Search:** the sitemap, the footer, `SoftwareApplication` offers on `/pricing`.
9. **Hosting:** the provider's sandbox keys and webhook secret on Render and Vercel, the default payment link and domain approval in the provider's dashboard (Chintan's hands).
10. **Self-host guide:** a self-hosted copy has no plans and no limits; the guide says so.
11. **The MCP server:** an assistant's schedule answers name a plan limit the same way the app does.

## 6. Chintan's hands

- The provider's written approval (open since November; the gate).
- The sandbox: client token, API key, webhook destination and secret, the default payment link, the three prices (Builder and Pro, monthly and yearly) with country overrides, and the two founding-member discounts (12 monthly periods, 1 yearly period).
- The keys on Render and Vercel, by 1Password item name.
