# Checkout: brief

As of 13 Dec 2026. The research phase of the Checkout slice (`docs/slice-recipe.md`, steps 1 to 4): a person picks Builder or Pro, monthly or yearly, pays inside app.builtiz.com through Paddle, then changes, cancels, resumes or comes back. Facts with sources are in `facts.md`; how five products do it, screens first, in `study.md`; what can go wrong in `stress-cases.md`; the five decisions only the founder can make in `questions.md`. No code is written until those are answered and recorded in the Register.

It finishes billing pull requests 4 and 5 of the 8 Dec plan (`docs/research/2026-12-08-billing/handover.md`, section 5) and sets up 6 (go live). Built already and not changed here: plans and limits, the webhook and its job, the sweep's read of Paddle, plan holds, alarms, deletion ending a plan.

## 1. What a person can do when it is done

1. **Choose a plan in three clicks from anywhere it matters:** "See plans" on a limit message, "Choose a plan" in Settings › Plan, or "Choose Builder" on builtiz.com/pricing (after sign-up, which lands on the same sheet). The sheet picks the plan and Monthly or Yearly, shows Builtiz's summary beside Paddle's payment form, and pays without leaving the app. Today: impossible.
2. **See it working at once:** "You're on Builder." when Paddle confirms, or "Setting up your plan…" with words after 15 seconds; posts held for the plan go back to waiting, and the sheet says how many.
3. **See and manage the plan in Settings › Plan:** the plan and its price, the next payment and its date, the founding discount and when it ends, this month's X posts used, the last three invoices (PDF), Change plan, Pay yearly, Update card, Cancel.
4. **Change plan with the money said first:** "Due now $X · Next payment $Y on <date>", from Paddle's own preview, before Confirm. An upgrade is immediate; a downgrade waits for the period's end (question 2) and lists what changes then.
5. **Cancel in one question,** with an optional reason that never blocks; the plan runs to its date; "Keep my plan" undoes it until then. Resume after a pause from failed payments. Come back with a new checkout, keeping the founding price for what is left of the first year.
6. **Be told** in the app and by email when a payment fails, and before anything stops (question 3).

## 2. The journey, counted

| Job | Clicks today | Clicks in the design |
|---|---|---|
| Free person hits the X limit and pays for Builder monthly | impossible | 3: "See plans" on the message → "Choose Builder" (Monthly preset to what they last saw) → Paddle's "Pay" (card typed in Paddle's frame) |
| Visitor on builtiz.com/pricing pays for Pro yearly | impossible | sign-up, then 2: the sheet opens on Pro, Yearly → Pay |
| Builder monthly moves to yearly | impossible | 3: Settings › Plan → Pay yearly → Confirm (with "Due now") |
| Pro moves down to Builder | impossible | 3: Change plan → Builder → Confirm (applies on <date>) |
| Update an expired card | impossible | 2: the notice's Update card → Paddle's card page |
| Cancel, then undo | impossible | 2, then 1: Cancel → Cancel plan; later Keep my plan |

## 3. Screens, states and words (draft, for the copy pass)

All from the shared components in `docs/design-system.md`; the sheet is a `Sheet` (`max-w-sheet`, a sheet from the bottom on a phone), one orange button per view.

- **The checkout sheet** (`CheckoutSheet`). Left on a wide window, top on a phone: the plan (Builder or Pro), Monthly | Yearly ("2 months free"), what it covers (from `PLANS`: 150 X posts a month, 25 with links, 2 accounts on each network), and Builtiz's summary drawn from Paddle's checkout events: "Due today $17.40 (incl. $0 tax)", "Founding price: 40% off until Dec 13, 2027", "Then $29 a month from Jan 13, 2027". Right, or under it: Paddle's inline frame (A.1.1), with its footer kept visible (450 px). Paddle's inline rules list what the page must show (A.1.1: recurrence and renewal total, what is bought, subtotal, tax and total, the frame's footer, our refund link if it differs from Paddle's): the summary holds each, with "Refunds: a full refund within 14 days" linked. States: loading ("Loading the payment form…"), failed to load (case 12), paying (Paddle's), setting up (case 3), done ("You're on Builder. 3 posts on hold will post at their time." with Close), an account that already has a plan (never opens: Change plan instead).
- **`/pay`** (signed out too): opens a transaction from Paddle's emails (update a card, pay a failed renewal). It shows nothing from the account; a completed transaction says "This payment is done." (case 8).
- **Settings › Plan** (a section of Settings, as AI assistants is). Rows: "Builder · $29 a month · Next payment $29 on Jan 13, 2027" (or "Ends on Jan 13, 2027" with Keep my plan; "Paused because the payment didn't go through" with Resume; "Changes to Builder on Jan 13, 2027" with Keep Pro), "Founding price: 40% off until Dec 13, 2027", "X posts this month: 12 of 150 · the count starts again Mon, Dec 14, 9:30 AM", "Card: Visa ending 4242 · Update card", "Invoices" (three, each a PDF link; "All invoices" opens Paddle's portal), then Change plan, Pay yearly (on monthly), and Cancel plan (a quiet red link at the foot). On Free: "Free · 15 posts a month on networks other than X" and Choose a plan.
- **Change plan dialog:** Builder | Pro and Monthly | Yearly; under the choice, Paddle's preview: "Due now $X" (or "No charge now; the change applies on <date>") and "Next payment $Y on <date>"; for a downgrade, a before-and-after table (X posts a month 300 → 150; accounts on each network 5 → 2) and "4 posts scheduled after Jan 13 are past what Builder covers. They wait for a plan; nothing is deleted." (Buffer's table, study 2; never Postiz's silent stop, study 1). Confirm says the change ("Change to Builder on Jan 13").
- **Cancel dialog:** "Cancel your plan? You keep Pro until Jan 13, 2027 and pay nothing more. Then you are on Free: X posts wait for a plan, and 15 posts a month on other networks still post." An optional "Why are you leaving?" (one line, never required). Buttons "Keep my plan" (quiet) and "Cancel plan" (red).
- **The payment notice:** a `Notice` at the top of every app screen while `past_due`: "Your payment didn't go through. Update your card to keep your plan." Update card. After 7 days it adds "X posts wait until it's paid." (built rule).

## 4. Data in plain words (names picked from the naming rules)

| Name | What it holds |
|---|---|
| `checkouts` (new table) | One row per checkout Builtiz's server made at Paddle: `id`, `account_id`, `provider`, `provider_env`, `provider_transaction_id` (`txn_…`, unique), `provider_customer_id`, `plan`, `billing_interval`, `discount` (`founding`, `founding_local`, `price_talk` or null: which Builtiz discount the transaction carries), `country_code` (the country the discount was picked for), `status` (`open`, `completed`, `canceled`), `provider_subscription_id` (filled once completed), `created_at`, `completed_at`. The proof that a subscription belongs to an account on live (`checkoutAccountOf`), the reuse of an open checkout (case 1), the founding count of open checkouts (case 7) and the sweep's read of unknown payments (case 4). No card or address data |
| `subscriptions.next_plan`, `subscriptions.next_billing_interval` (new columns) | A downgrade or a move to monthly the person chose, applied at `current_period_ends_at` by the worker (question 2, B). Empty when none. Cleared by a cancel, by Keep, and when Paddle's state already shows another plan |
| `subscriptions.payment_method` (new column) | `card`, `paypal`, `apple_pay`, `google_pay`, `upi`, `pix` or `other`, from the last payment: UPI and Pix change how an upgrade is billed (case 20) and Settings names the card. Not the card's number; the last four come from Paddle on read |
| `subscriptions.cancel_reason` | Not added: the optional reason is sent as a revenue event's property (`subscription_canceled`, `reason`), never stored with the account |
| `HALF_PRICE_COUNTRIES` (in `packages/contracts`) | `['IN', 'BR']`: where the founding discount is 20%, as the pricing page and checkout read it |
| `FOUNDING_LIMIT`, `FOUNDING_UNTIL` (setting) | 200 founding members (constant), and the end of the 90 days, an ISO time set at launch on Render (empty: not open; `FEATURES.foundingOpen` follows it on the site) |
| Paddle settings (API) | `PADDLE_CLIENT_TOKEN` (web, `test_` or `live_`, checked against `BILLING`); the four prices exist; discounts become four: `PADDLE_FOUNDING_DISCOUNT_MONTH` and `_YEAR` (40%; today 20% in the sandbox catalog), new `PADDLE_FOUNDING_LOCAL_DISCOUNT_MONTH` and `_YEAR` (20%), each `enabled_for_checkout: false` so only Builtiz applies them (A.5.2) |
| API routes | `GET /api/plan` (the plan, next payment, discount, `next_plan`, X use, card, last three invoices); `POST /api/plan/checkout` (`{ plan, billingInterval }` → `{ checkoutId, transactionId }`); `GET /api/plan/checkout/:checkoutId` (`open`, `setting_up`, `done` with the plan; reads Paddle while the webhook is late); `POST /api/plan/change/preview` and `POST /api/plan/change` (`{ plan, billingInterval }`); `POST /api/plan/cancel`, `DELETE /api/plan/cancel` (keep); `DELETE /api/plan/change` (keep the current plan: clears `next_plan`); `POST /api/plan/resume`; `POST /api/plan/portal` (`{ to: 'card' \| 'invoices' \| 'overview' }` → a fresh portal session link, never stored, B.4.2); `GET /api/plan/invoices/:transactionId` (redirects to Paddle's PDF link, valid an hour, B.7.5) |
| Revenue events | `checkout_started` (from `POST /api/plan/checkout`), `checkout_completed` (from the first read or event that finds it completed), and the built four; `plan_change_scheduled` for a stored downgrade. Only with `BILLING=live`, no amounts |
| `BillingProvider` additions | `customer(email)` (create, or the 409's existing id), `startCheckout(...)` (address, then a `ready` transaction with `custom_data` `{ account_id, checkout_id }`, A.3.1), `transaction(id)` gains `status` and `subscriptionId` (it exists), `previewChange`, `changePlan`, `cancelAtPeriodEnd`, `keep`, `resume`, `portal(customerId, to)`, `invoices(customerId)`, `invoicePdf(transactionId)` |

`CHECKOUT_READY` becomes true in the last pull request; `BILLING=live` still waits for the go-live pull request and the launch gates.

## 5. Claude's calls (the founder can change any)

- **Inline checkout in Builtiz's sheet, not Paddle's overlay** (keeps the 8 Dec design). Inline lets Builtiz say the founding discount's end, what the plan covers and what happens to held posts beside the form, in Builtiz's own look; Paddle's overlay shows only Paddle's summary (A.1.1). Cost: Builtiz must draw the totals from Paddle's events and meet the inline rules (A.1.1), about half a day more than the overlay. Plausible uses the overlay with no trouble (study 3), so this is a choice of look and words, not of safety.
- **The server makes every transaction** (customer, address with the country Builtiz knows, discount, `custom_data`), and the browser opens it by id. The person cannot set price, discount or account from the browser except by Paddle's own discount field, which is hidden (`showAddDiscounts: false`) and whose discounts are `enabled_for_checkout: false`.
- **`allowDiscountRemoval: false`** so a founding member cannot remove their own discount by a stray click (A.1.3).
- **No new npm dependency.** `@paddle/paddle-js` (Apache-2.0) only injects the same CDN script (A.2.1, observed), so a script tag loaded on the two pages is the same code with nothing added. Paddle UI's React components (shadcn, A.1.2 and B.9) fit the web app's base, but their licence is not stated (A.10, item 9): used as a reference for the summary's layout, not copied, until it is.
- **Invoices in Settings,** the last three with PDF links (Plausible and Buffer show them on the plan page, study 3 and 2), and "All invoices" through Paddle's portal.
- **Cancel and card in Builtiz's own screens; Paddle's portal for card entry and the full invoice list only.** Paddle's portal cannot be turned off and offers cancel (B.4.5), so the founder keeps its cancellation flow to one plain step (his hands).
- **Pay yearly offered on monthly plans** as its own button, since it is the change people make most (Plausible's "Change billing interval", study 3).
- **The optional cancel reason** goes to analytics only, never stored with the account.
- **UPI and Pix stay on** where Paddle offers them (they are why India and Brazil can pay at all, Register 2 Dec, 7 named Dodo for them); an upgrade for those payers bills from the next payment (case 20).
- **Paddle's checkout recovery emails** do not apply: they cover only transactions a checkout made, not ones Builtiz's server made (A.3.5). Nothing to turn off.

## 6. Sandbox checks first (before code that depends on them)

Each answer is written into `facts.md` before the code that reads it, as `docs/research/2026-12-08-billing/sandbox-checks.md` did. Run by Claude through Paddle's sandbox API and a checkout in the in-app browser with Paddle's test cards, once the founder has made the sandbox catalog changes (his hands, section 9).

1. With a `ready` transaction carrying an IN `address_id` and `allowLogout: false`: can the country be changed in the frame; does the discount stay; which event fires and does it carry the country (A.10, 1 to 3, 11).
2. Does `updateCheckout` work on a checkout opened by `transactionId`; does a server `PATCH` of the discount show in an open checkout (A.10, 4 and 12).
3. A completed transaction opened again: what Paddle shows (A.10, 5).
4. A downgrade with `prorated_next_billing_period` and with `do_not_bill`: do the items change now or at renewal (B.11, U1).
5. Monthly to yearly: where the new period starts (B.11, U3).
6. The 8 Dec sandbox checks 2 and 3: a refunded first payment and a refunded proration charge.
7. Webhook timing after payment: how long until `subscription.created` lands (A.10, 6), measured on 5 checkouts.

## 7. Pull requests, in order (after the answers)

| # | Pull request | Holds | About |
|---|---|---|---|
| 1 | Sandbox checks | The seven checks, answers in `facts.md`, the stand-in brought to match | 0.5 day |
| 2 | Checkout | `checkouts`, the routes for checkout and its read, the founding count and country pick (question 1), the sheet, `/pay`, the setting-up state, the sweep's read of open checkouts, browser tests (happy path, declined card, late webhook) | 2.5 days |
| 3 | Settings › Plan | `GET /api/plan`, the section, change with preview, `next_plan` and the worker's apply (question 2), cancel, keep, resume, portal links, invoices, browser tests (upgrade, downgrade, cancel and keep) | 2.5 days |
| 4 | Payment failed and the words around plans | The notice, Builtiz's emails (question 3), the pricing page's buttons and tax words (question 4), the price-talk offer (question 5), the legal lines, `CHECKOUT_READY` true | 1.5 days |

About 7 days plus review rounds, against 3.5 days for pull requests 4 and 5 in the 8 Dec plan: the additions are the late-webhook read and sweep (closing a Known gap), the founding count and country pick, downgrades at the period's end, invoices, resume, and the sandbox checks. Go-live (8 Dec pull request 6) is unchanged, about 1 day, and waits on Paddle's written approval and the 10 price talks (Register 8 Dec, 4). Checkout is first in the order of work (Register 13 Dec, 44), alongside the image slices, which touch none of these files except `docs/PROGRESS.md`.

## 8. Connected pieces (for the founder to approve before any is built)

1. **builtiz.com/pricing:** a "Choose Builder" / "Choose Pro" button per plan once `FEATURES.billing` (to sign-up, then the sheet); prices in the visitor's money from Paddle's preview on the server (Register 25 Nov, 4b; until now US dollars only); the founding line while `FEATURES.foundingOpen` ("Founding members: 40% off the first year. 20% in India and Brazil, where prices are already about half."); the tax words (question 4); offers in its structured data at go-live.
2. **The terms:** the founding price (who, how long, what a return within the first year keeps), downgrades applying at the period's end, Paddle's cancellation flow, and that a payment failed for its retries pauses the plan.
3. **The refund policy:** unchanged in substance; one line that Paddle's own buyer terms add rights in the EU and UK (B.6.4). The UK yearly renewal right is Paddle's to honour.
4. **The privacy policy:** Paddle as the seller already; Retain's script on the app's checkout and `/pay`, with what it receives (question 3 decides whether it gets the customer id).
5. **The deletion page:** already says deletion ends a plan; adds that an open checkout is canceled.
6. **Emails from Builtiz:** "Your payment didn't go through" (question 3), "Your plan ended" (built rule, unsent today), "Your plan changes on <date>" a day before a stored downgrade applies. Paddle sends receipts, invoices, the subscription emails and the yearly renewal reminder where the law asks (B.8).
7. **The app:** Settings › Plan, the sheet, `/pay`, the notice, "See plans" on limit messages opening the sheet (today it links to the pricing page).
8. **The MCP server:** no new tool. An assistant's answer about a limit adds "Choose a plan in Builtiz › Settings › Plan." where it names a plan today. Whether assistants should read the plan (`get_plan`) is later.
9. **The self-host guide (`README.md`):** no change: `BILLING=off` has no checkout; one line that `PADDLE_CLIENT_TOKEN` is needed only with billing.
10. **Analytics:** `checkout_started`, `checkout_completed`, `plan_change_scheduled`, the cancel reason as a property; the Revenue dashboard's funnel.
11. **The site and app words:** `apps/web/lib/site-pricing.ts` ("Who takes the payment?" and the cancel answer), `apps/web/PRODUCT.md`, `apps/web/lib/site-claims.ts` (`FEATURES.billing`, `foundingOpen`), `docs/ui-copy.md`, `docs/architecture.md`.
12. **Paddle's dashboard** (the founder's hands, section 9).

## 9. The founder's hands

- In the Paddle sandbox: Pro's prices to $49 and $490 (Register 12 Dec, 5, still owed), the two founding discounts to 40% and two new 20% ones, each with checkout codes off; the IN and BR overrides present on all four prices; the default payment link `https://app.builtiz.com/pay`; the client-side token on Vercel and the API key permissions (transactions, customers, addresses, portal sessions, adjustments read) on Render, by 1Password item name. One Claude in Chrome prompt comes with pull request 1, saved in the notes folder.
- In the Paddle sandbox and later live: the portal's default cancellation flow kept to one confirm (B.4.5); the dunning setting (pause at the end, Register 19 Nov) and Payment Recovery per question 3.
- Live, at go-live: the same catalog, and Paddle's approval of app.builtiz.com (the domain review is already with Paddle, PROGRESS "Next", 1).

## 10. Earlier records this research challenges

- **"Every plan change applies at once"** (8 Dec hand-over, section 3, Claude's call). Paddle never refunds a downgrade's credit: it sits in a credit balance spent on later bills, and nothing says what happens to it at a cancel (B.1.7, B.11 U5). A Pro yearly member moving to Builder would leave about $200 in a balance they may never use. Question 2 asks again.
- **Who sends the payment-failed email** (Register 19 Nov: Paddle, with Retain's recovery on; 8 Dec hand-over: Builtiz). Paddle sends failure emails only with Payment Recovery on, live only, needing Paddle.js verified on a public page (B.5.3, B.5.4). Question 3 settles it.
- **"Plus tax where it applies" on every card** (Register 25 Nov, 4a). EU and UK price rules define a price shown to a consumer as including VAT (C.1; legal reading unverified, no lawyer). Question 4 asks again.
- **The price-talk offer** (Register 4 Dec, 6) was written when the founding discount was 20%; it is 40% since 12 Dec, and Paddle allows one discount per checkout (A.5.2). Question 5.
- **Sandbox catalog** (PROGRESS, Billing): "two 20% founding discounts" is out of date since 12 Dec; four are needed.
- **The 8 Dec study's Paddle facts** that changed are listed in `facts.md`, A.9 and B.10 (for example: the portal now runs Paddle's cancellation flows, even on the sandbox; a 30-minute rule before renewal also blocks cancel and pause).

## 11. Later, not in this slice

- Paddle's portal plan change (early access by waitlist, B.4.4): Builtiz's own dialog does it.
- A pause offered to people who cancel (Paddle's portal cannot pause, B.3.4); no retention offers by design.
- `get_plan` for AI assistants.
- Seats or teams: not in the product.
