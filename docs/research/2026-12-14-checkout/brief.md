# Checkout: brief

As of 14 Dec 2026. The research phase of the Checkout slice (`docs/slice-recipe.md`, steps 1 to 4): a person picks Builder or Pro, monthly or yearly, pays inside app.builtiz.com through Paddle, then changes, cancels, resumes or comes back. Facts with sources are in `facts.md`; how five products do it, screens and code first, in `study.md`; what can go wrong in `stress-cases.md`; the five decisions only the founder can make in `questions.md`, answered on 14 Dec and recorded in the Register (one row each). This brief follows the answers.

It finishes billing pull requests 4 and 5 of the 8 Dec plan (`docs/research/2026-12-08-billing/handover.md`, section 5) and sets up 6 (go live). Built already and not changed here: plans and limits, the webhook and its job, the sweep's read of Paddle, plan holds, alarms, deletion ending a plan.

## 0. The job, as asked (research recipe, step 1)

| Asked for | Where |
|---|---|
| Paddle Checkout overlay vs inline; Paddle.js | `facts.md` A.1, A.2; choice in section 5 |
| Customer portal | B.4; section 5 |
| Proration, upgrade, downgrade | B.1; answer 2 |
| Trials | B.2; Free with no trial is decided; trials only for the price-talk offer (answer 5) |
| Tax, VAT and invoices | B.7, C.1; answer 4; invoices in section 3 |
| Failed payments and dunning | B.5, C.4; section 5 (decided 19 Nov) |
| Refunds | B.6; stress case 27 |
| Discounts for founding members | A.5, C.4, C.5; answers 1 and 3 |
| Sandbox vs live | A.7; section 6 |
| Sources with links and dates | every fact in `facts.md` |
| Postiz and 3 to 4 comparable tools, screens first | `study.md`: Postiz (code), Buffer, Plausible, Linktree (Mobbin screens), Typefully (docs) |
| Stress cases: double clicks, webhook before redirect, closed tab, card fails, plan change mid-month with held posts, cancel then resume | `stress-cases.md` cases 1, 2 to 3, 4, 5, 14 to 16, 22 to 23, and 24 more |
| A brief with data names | sections 1 to 4 |
| Connected pieces | section 8 |
| Up to 5 founder questions in the CLAUDE.md format | `questions.md` |
| Challenge earlier decisions with evidence | section 10 |
| Facts not verified, marked | `facts.md` A.10, B.11, C.1, C.4; eight to settle in the sandbox (section 6) |

Not done in this phase: the saved design boards reached from the Hub were not opened (no access from this session); the build phase reads them before the screens and says where the design follows them. The pricing page's changes need wireframes or previews before code (`docs/site-guide.md`, "Previews before code"): planned in pull request 4.

## 1. What a person can do when it is done

1. **Choose a plan in three clicks from where it matters:** "See plans" on a limit message, "Choose a plan" in Settings › Plan, or "Choose Builder" on builtiz.com/pricing (after sign-up, which lands on the same sheet). The sheet picks the plan and Monthly or Yearly, shows Builtiz's summary beside Paddle's payment form, and pays without leaving the app. Today: impossible.
2. **See it working at once:** "You're on Builder." when Paddle confirms, or "Setting up your plan…" with words after 10 seconds (`docs/ui-copy.md`, Waiting); posts held for the plan go back to waiting, and the sheet says how many.
3. **See and manage the plan in Settings › Plan:** the plan and its price, the next payment and its date, the founding discount and when it ends, this month's X posts used, the last three invoices (PDF), Change plan, Pay yearly, Update card, Cancel.
4. **Change plan with the money said first:** "Due now $X · Next payment $Y on <day, date>", from Paddle's own preview, before Confirm. An upgrade is immediate; a downgrade waits for the period's end (answer 2) and lists what changes then.
5. **Cancel in one question,** with an optional reason that never blocks; the plan runs to its date; "Keep my plan" undoes it until then. Resume after a pause from failed payments. Come back with a new checkout (a founding member inside their 3 months gets the months left, answer 3).
6. **Be told** in the app at once when a payment fails, by Paddle's emails (decided 19 Nov), and by Builtiz when X posts start waiting.

## 2. The journey, counted

| Job | Clicks today | Clicks in the design |
|---|---|---|
| Free person hits the X limit and pays for Builder monthly | impossible | 3: "See plans" on the message → "Choose Builder" → Paddle's "Pay" (card typed in Paddle's frame) |
| Visitor on builtiz.com/pricing pays for Pro yearly | impossible | sign-up, then 2: the sheet opens on Pro, Yearly → Pay |
| Builder monthly moves to yearly | impossible | 3: Settings › Plan → Pay yearly → Confirm (with "Due now") |
| Pro moves down to Builder | impossible | 3: Change plan → Builder → Confirm (applies on the date shown) |
| Update an expired card | impossible | 2: the notice's Update card → Paddle's card page |
| Cancel, then undo | impossible | 2, then 1: Cancel plan → Cancel plan; later Keep my plan |

## 3. Screens, states and words (draft, for the copy pass)

All from the shared components in `docs/design-system.md`; the sheet is a `Sheet` (`max-w-sheet`, a sheet from the bottom on a phone), one orange button per view. Dates carry the weekday (`docs/ui-copy.md`).

- **The checkout sheet** (`CheckoutSheet`). Left on a wide window, top on a phone: the plan, Monthly | Yearly ("2 months free"), what it covers (from `PLANS`: 150 X posts a month, 25 with links, 2 accounts on each network), and Builtiz's summary drawn from Paddle's checkout events: "Due today $21.75", "Founding discount: 25% off your first 3 months", "Full price from Sat, Mar 13, 2027: $29 a month" (on yearly: "Due today $268.25", "Founding discount: 7.5% off your first year", "Full price from Mon, Dec 13, 2027: $290 a year") (amounts are Paddle's totals with tax, answer 4; the tax line only when there is tax). Right, or under it: Paddle's inline frame (A.1.1), its footer kept visible (450 px). Paddle's inline rules list what the page must show (A.1.1: recurrence and renewal total, what is bought, subtotal, tax and total, the frame's footer, our refund link if it differs from Paddle's): the summary holds each, with "Refunds: a full refund within 14 days" linked. States: loading ("Loading the payment form…"), failed to load (case 12), paying (Paddle's), setting up (case 3), done ("You're on Builder. 3 posts on hold will post at their time." with Close), and an account that already has a plan, where the sheet never opens: Change plan instead.
- **`/pay`** (signed out too): opens a transaction from Paddle's emails (update a card, pay a failed renewal). It shows nothing from the account; a completed transaction says "This payment is done." (case 8).
- **Settings › Plan** (a section of Settings, as AI assistants is). Rows: "Builder · $29 a month · Next payment $21.75 on Wed, Jan 13, 2027" (or "Ends on Wed, Jan 13, 2027" with Keep my plan; "Paused because a payment failed" with Resume; "Changes to Builder on Wed, Jan 13, 2027" with Keep Pro), "Founding discount: 25% off your first 3 months. Full price from Sat, Mar 13, 2027.", "X posts this month: 12 of 150. The count starts again Mon, Dec 14, 9:30 AM.", "Card: Visa ending 4242 · Update card", "Invoices" (three, each a PDF link; "All invoices" opens Paddle's portal), then Change plan, Pay yearly (on monthly), and Cancel plan (a quiet red link at the foot). On Free: "Free · 15 posts a month on networks other than X" and Choose a plan.
- **Change plan dialog:** Builder | Pro and Monthly | Yearly; under the choice, Paddle's preview: "Due now $X" (or "Nothing to pay now. The change applies on Wed, Jan 13, 2027.") and "Next payment $Y on <day, date>"; for a downgrade, a before-and-after table (X posts a month 300 → 150; accounts on each network 5 → 2) and "4 posts scheduled after Jan 13 are past what Builder covers. They wait for a plan. Nothing is deleted." (Buffer's table, study 2; never Postiz's silent stop, study 1). Confirm says the change ("Change to Builder on Jan 13").
- **Cancel dialog:** "Cancel your plan? You keep Pro until Wed, Jan 13, 2027 and pay nothing more. Then you are on Free: your X posts wait for a plan, and 15 posts a month on other networks still post." An optional "Why are you leaving?" (one line, never required). Buttons "Keep my plan" (quiet) and "Cancel plan" (red). Within 30 minutes of a renewal, when Paddle refuses (B.1.6): "Your plan renews in a few minutes. Try again after 9:40 AM."
- **The payment notice:** a banner at the top of every app screen while `past_due`: "Your payment failed. Update your card to keep your plan." with Update card. After 7 days it adds "Your X posts wait until it's paid." (built rule).

## 4. Data in plain words (names picked from the naming rules)

| Name | What it holds |
|---|---|
| `checkouts` (new table) | One row per checkout Builtiz's server made at Paddle: `id`, `account_id`, `provider`, `provider_env`, `provider_transaction_id` (`txn_…`, unique), `provider_customer_id`, `plan`, `billing_interval`, `discount` (`founding`, `founding_rest`, `price_talk` or null: which Builtiz discount the transaction carries; `founding_rest` is one made for this person for the months left of their 3, answer 3; `price_talk` carries the monthly founding discount on the price-talk price), `provider_discount_id` (the `dsc_` id on the transaction, so the binding check compares ids, not kinds), `country_code` (the country Builtiz filled in; Paddle may bill another, and the discount, a percentage, applies to whatever country price Paddle picks), `status` (`open`, `completed`, `canceled`), `provider_subscription_id` (filled once completed), `created_at`, `completed_at`. It proves who a subscription belongs to on live (`checkoutAccountOf`: the row's transaction, read from Paddle, must name this subscription) and what was bought (the subscription's price must be the row's plan and interval, and its discount id the row's `provider_discount_id`: otherwise the subscription is reported and not granted, case 33). It also drives the reuse of an open checkout (case 1), the founding count (case 7) and the sweep's read of unknown payments (case 4). No card or address data |
| `subscriptions.next_plan`, `subscriptions.next_billing_interval` (new columns) | A downgrade or a move to monthly the person chose, applied before `current_period_ends_at` by the worker (answer 2). Empty when none. Cleared by a cancel, by an upgrade or a move to yearly, by Keep, and when Paddle's state already shows another plan. `planOf` keeps the current plan until the period ends |
| `subscriptions.founding_ends_at` (new column) | For a founding member: 3 months after their first payment (after the free months for a price-talk member), set when the first payment lands and copied to a later subscription of the same account. It is what "whatever changes" reads (answer 3): a change to yearly, or a return after a cancel, before this time gets a discount for the months left (`founding_rest`); at or after it, nothing. The months left are the monthly payment dates of the 3 (counted from the first payment) not yet reached: 40 days in, 1 is left. Paddle ends the discount itself by billing periods; this column only answers "how many months are left". Empty for everyone else |
| `subscriptions.payment_method` (new column) | `card`, `paypal`, `apple_pay`, `google_pay`, `upi`, `pix` or `other`, from the last payment: UPI and Pix change how changes are billed (case 20). Not the card's number: Settings reads the last four from Paddle |
| The cancel reason | Not stored: the optional reason goes as a revenue event's property (`subscription_canceled`, `reason`), never with the account |
| `FOUNDING_LIMIT`, `FOUNDING_UNTIL` (setting) | 200 founding members (constant), and the end of the 90 days, an ISO time set at launch on Render (empty: not open; `FEATURES.foundingOpen` follows it on the site) |
| Paddle settings | `PADDLE_CLIENT_TOKEN` (web, `test_` or `live_`, checked against `BILLING` at start-up); the four prices, each with Paddle's country prices; the two founding discounts keep their names (answer 1): `PADDLE_FOUNDING_DISCOUNT_MONTH` (25%, `maximum_recurring_intervals: 3`, restricted to the two monthly prices, so Builder to Pro keeps it) and `PADDLE_FOUNDING_DISCOUNT_YEAR` (7.5%, `maximum_recurring_intervals: 1`, restricted to the two yearly prices), each with checkout codes off. The months-left discounts (`founding_rest`) are made per person through Paddle's API (`mode: custom`, A.5.1), each with `usage_limit: 1` and restricted to the one price: on monthly, 25% for the months left; on yearly, 2.5% a month left (3 months at 25% of a month is 7.5% of a year). The price-talk offer is a fifth price, `PADDLE_PRICE_BUILDER_MONTH_TALK` (Builder monthly with a 3-month free trial), mapped to Builder monthly like `PADDLE_PRICE_BUILDER_MONTH` so the plan is granted and the alarm for an unknown price stays quiet, and added to the monthly founding discount's `restrict_to`; the discount starts after the trial (A.5.2, answer 5) |
| API routes | `GET /api/plan` (the plan, next payment, discount, `next_plan`, X use, card, last three invoices); `POST /api/plan/checkout` (`{ plan, billingInterval }` → `{ checkoutId, transactionId }`); `GET /api/plan/checkout/:checkoutId` (`open`, `setting_up`, `done` with the plan; reads Paddle while the webhook is late; 404 for a checkout of another account); `POST /api/plan/change/preview` and `POST /api/plan/change` (`{ plan, billingInterval }`); `DELETE /api/plan/change` (keep the current plan: clears `next_plan`); `POST /api/plan/cancel`, `DELETE /api/plan/cancel` (keep); `POST /api/plan/resume`; `POST /api/plan/portal` (`{ to: 'card' \| 'invoices' \| 'overview' }` → a fresh portal link, never stored, B.4.2); `GET /api/plan/invoices/:transactionId` (redirects to Paddle's PDF link, valid an hour, B.7.5; only the account's own) |
| Revenue events | `checkout_started` (from `POST /api/plan/checkout`), `checkout_completed` (from the first read or event that finds it completed), `plan_change_scheduled` for a stored downgrade, and the built four. Only with `BILLING=live`, no amounts |
| `BillingProvider` additions | `customer(email)` (create, or the 409's existing id), `startCheckout(...)` (address, then a `ready` transaction with `custom_data` `{ account_id, checkout_id }`, A.3.1), `cancelTransaction`, `transaction(id)` gains `status` and `subscriptionId`, `setDiscount` (a subscription's discount, for the months left after a change to yearly, C.4), `previewChange`, `changePlan`, `cancelAtPeriodEnd`, `keep`, `resume`, `portal(customerId, to)`, `invoices(customerId)`, `invoicePdf(transactionId)` |

`CHECKOUT_READY` becomes true in the last pull request; `BILLING=live` still waits for the go-live pull request and the launch gates.

## 5. Claude's calls (the founder can change any)

- **Inline checkout in Builtiz's sheet, not Paddle's overlay** (keeps the 8 Dec design). Inline lets Builtiz say when the founding discount ends, what the plan covers and what happens to held posts beside the form, in Builtiz's own look; the overlay shows only Paddle's summary (A.1.1). Cost: Builtiz draws the totals from Paddle's events and meets the inline rules, about half a day more than the overlay. Plausible uses the overlay (study 3), so this is a choice of look and words, not of safety.
- **The server makes every transaction** (customer, address with the country Builtiz knows, discount, `custom_data`) and the browser opens it by id. That does not stop a person from opening a checkout of their own with Paddle's public token, another price or a discount id (C.4), so what was bought is checked when a subscription is bound to an account (section 4, `checkouts`; case 33). Paddle's own discount field is hidden (`showAddDiscounts: false`) and the founding discounts have checkout codes off.
- **`allowDiscountRemoval: false`**, so a founding member cannot remove their own discount by a stray click (A.1.3).
- **One open checkout per account:** a new one cancels the account's other open transactions at Paddle, and the sweep cancels any still open after an hour (Paddle sets no expiry, A.3.2), so no old transaction can be paid days later at a price no longer offered.
- **Payment-failed emails follow the 19 Nov row:** Paddle's Payment Recovery on (it is also what makes a subscription pause instead of cancel at the end, C.4), Paddle writes the emails (C.4), Builtiz shows its own banner at once and sends one email when X posts start waiting (day 7). Recovery needs Paddle.js "verified" on a public page (B.5.3): `app.builtiz.com/pay` is public and already loads it; its in-app prompts would need Paddle.js on every app screen and are left off. Retain receives the customer's Paddle id on the two pages that load Paddle.js; the privacy policy says so. Checked only on live, at go-live.
- **No new npm dependency.** `@paddle/paddle-js` (Apache-2.0) only injects the same CDN script (A.2.1, observed), so a script tag on the two pages is the same code. Paddle UI's React components (shadcn, A.1.2 and B.9) fit the web app's base, but their licence is not stated (A.10, item 9): a reference for the summary's layout, not copied, until it is.
- **Invoices in Settings,** the last three with PDF links (Plausible and Buffer show them on the plan page, `study.md`), and "All invoices" through Paddle's portal.
- **Cancel and plan changes in Builtiz's own screens; Paddle's portal for the card and the full invoice list only.** Paddle's portal cannot be turned off and offers cancel (B.4.5), so the founder keeps its cancellation flow to one plain step (his hands).
- **Pay yearly offered on monthly plans** as its own button (Plausible's "Change billing interval", study 3).
- **The optional cancel reason** goes to analytics only.
- **UPI and Pix stay on** where Paddle offers them (Register 2 Dec, 7 named Dodo as the fallback because of them); changes for those payers bill from the next payment (case 20).
- **A Paddle customer found by email** (case 9) is reused only when Builtiz's account has a confirmed email, so a portal link never shows another person's invoices.
- **Monthly to yearly inside the 3 months** is accepted as Paddle prorates it: the unused month is credited as Paddle counts it and the `founding_rest` discount applies to the yearly charge. If check 6 shows Paddle's sums give a few cents more or less than 3 months at 25%, that stands, never correcting a charge after it is made (the founder's rule of 13 Dec); if they give a whole month more or less, the build session brings it to the founder before code.
- **Paddle's checkout recovery emails** do not apply: they cover only transactions a checkout made, not ones Builtiz's server made (A.3.5).

## 6. Sandbox checks first (before code that depends on them)

Each answer is written into `facts.md` before the code that reads it, as `docs/research/2026-12-08-billing/sandbox-checks.md` did. Run by Claude through Paddle's sandbox API and a checkout in the in-app browser with Paddle's test cards, once the founder has made the sandbox catalog changes (section 9).

1. With a `ready` transaction carrying an IN `address_id`, the founding discount and `allowLogout: false`: can the country be changed in the frame; if it is changed to the US, does the total move to the US price with the 25% still on it before Pay; which event fires and does it carry the country (A.10, 1 to 3, 11). If the transaction does not re-price, the same with a checkout opened from prices.
2. Does `updateCheckout` work on a checkout opened by `transactionId`; does a server `PATCH` of the discount show in an open checkout (A.10, 4 and 12).
3. A completed transaction opened again: what Paddle shows (A.10, 5).
4. A downgrade with `prorated_next_billing_period` and with `do_not_bill`: do the items change now or at renewal (B.11, U1). Yearly to monthly with `do_not_bill`: does the billing date move.
5. Monthly to yearly: where the new period starts (B.11, U3).
6. The founding discount through a change (answer 3): Builder to Pro monthly after one payment (does the 3-period count go on, ending after the third payment); monthly to yearly after one payment with the discount replaced by a 5% `founding_rest` (is it on the immediate charge, and only once); Pro to Builder at the period's end (does the count go on); Builder yearly to Pro yearly inside the year (is the 7.5% on the prorated charge, and not again); the price-talk price through its trial (does the discount start at the first charge) and Builder to Pro during the trial; a return checkout carrying a `founding_rest` discount (C.4).
7. The 8 Dec sandbox checks 2 and 3: a refunded first payment and a refunded proration charge.
8. Webhook timing after payment: how long until `subscription.created` lands (A.10, 6), on 5 checkouts.

## 7. Pull requests, in order (after the answers)

| # | Pull request | Holds | About |
|---|---|---|---|
| 1 | Sandbox checks | The eight checks, answers in `facts.md`, the stand-in brought to match | 1 day |
| 2 | Checkout | `checkouts`, the routes for checkout and its read, the binding check of what was bought, the founding count and discount (answer 1), one open checkout per account, the sheet, `/pay`, the setting-up state, the sweep's read and cancel of open checkouts, browser tests (happy path, declined card, late webhook) | 2.5 days |
| 3 | Settings › Plan | `GET /api/plan`, the section, change with preview, `next_plan` with the worker's apply and its fallback (answer 2), the founding discount through changes and returns (answer 3), cancel, keep, resume, portal links, invoices, browser tests (upgrade, downgrade, cancel and keep) | 3.5 days |
| 4 | Pricing page, payment failed, the words around plans | The pricing page's wireframes or previews first, then its buttons, local prices from Paddle's preview and tax shown in the total (answer 4); the banner and Builtiz's day-7 email; the price-talk link and trialing plans (answer 5); the legal lines; `CHECKOUT_READY` true | 2.5 days |

About 9.5 days plus review rounds, against 3.5 days for pull requests 4 and 5 in the 8 Dec plan. The additions: the late-webhook read and sweep (closing a Known gap), the binding check, the founding count and its carry through changes and returns, downgrades at the period's end with a fallback, invoices, resume, local prices and the pricing page's previews, and eight sandbox checks. Go-live (8 Dec pull request 6) is unchanged, about 1 day, and waits on the launch gates (Register 8 Dec, 4). Checkout is first in the order of work (Register 13 Dec, 44), alongside the image slices, which touch none of these files except `docs/PROGRESS.md`.

## 8. Connected pieces (for the founder to approve before any is built)

1. **builtiz.com/pricing:** a "Choose Builder" / "Choose Pro" button per plan once `FEATURES.billing` (to sign-up, then the sheet); prices in the visitor's money from Paddle's preview on the server (Register 25 Nov, 4b; until now US dollars only); the founding line while `FEATURES.foundingOpen` ("Founding members: 25% off your first 3 months. On yearly, 7.5% off your first year."); each visitor's total with tax (answer 4), and "plus tax where it applies" only where the tax needs a postcode (the US); offers in its structured data at go-live. Wireframes or previews first.
2. **The terms:** the founding discount (who, how long, 25% off the first 3 months, or 7.5% off the first year, counted from the first payment whatever changes, a cancel not pausing it: answers 1 and 3), downgrades applying at the period's end (answer 2), and that a plan whose payments keep failing is paused.
3. **The refund policy:** unchanged in substance; one line that Paddle's own buyer terms add rights in the EU and UK (B.6.4).
4. **The privacy policy:** Paddle as the seller already; Retain's script on the app's checkout and `/pay`, and that it receives the customer's Paddle id (section 5).
5. **The deletion page:** already says deletion ends a plan; adds that an open checkout is canceled.
6. **Emails from Builtiz:** "Your X posts are waiting" on day 7 of a failed payment, "Your plan ended" (built rule, unsent today), "Your plan changes tomorrow" before a stored downgrade applies. Paddle sends receipts, invoices, the subscription emails, the payment-failed emails and the yearly renewal reminder where the law asks (B.8, C.4).
7. **The app:** Settings › Plan, the sheet, `/pay`, the banner, "See plans" on limit messages opening the sheet (today it links to the pricing page).
8. **The MCP server:** no new tool. An assistant's answer about a limit adds "Choose a plan in Builtiz › Settings › Plan." where it names a plan today. A `get_plan` tool is later.
9. **The self-host guide (`README.md`):** `BILLING=off` has no checkout; one line that `PADDLE_CLIENT_TOKEN` is needed only with billing.
10. **Analytics:** `checkout_started`, `checkout_completed`, `plan_change_scheduled`, the cancel reason as a property; the Revenue dashboard's funnel.
11. **The site and app words:** `apps/web/lib/site-pricing.ts` ("Who takes the payment?" and the cancel answer), `apps/web/PRODUCT.md`, `apps/web/lib/site-claims.ts` (`FEATURES.billing`, `foundingOpen`), `docs/ui-copy.md`, `docs/architecture.md`.
12. **Paddle's dashboard** (the founder's hands, section 9).

## 9. The founder's hands

- In the Paddle sandbox: Pro's prices to $49 and $490 (Register 12 Dec, 5, still owed), the two founding discounts changed to 25% for 3 monthly periods (on both monthly prices) and 7.5% for 1 yearly period (on both yearly prices), checkout codes off; the IN and BR country prices on all four prices; the price-talk price (`PADDLE_PRICE_BUILDER_MONTH_TALK`, Builder monthly with a 3-month trial) added to the monthly discount's prices; the default payment link `https://app.builtiz.com/pay`; the client-side token on Vercel and the API key's permissions (transactions, customers, addresses, discounts, subscriptions read and write, portal sessions, adjustments read and write for the refund of a missed downgrade) on Render, by 1Password item name. One Claude in Chrome prompt comes with pull request 1, saved in the notes folder.
- In the Paddle sandbox and later live: the portal's default cancellation flow kept to one confirm (B.4.5); Payment Recovery on with "pause" at the end (section 5).
- Live, at go-live: the same catalog, and Paddle's approval of app.builtiz.com.

## 10. Earlier records this research challenges

- **"Every plan change applies at once"** (8 Dec hand-over, section 3, Claude's call). A downgrade's credit goes to a credit balance spent on later bills; no page says it is ever refunded or what happens to it at a cancel (B.1.7, B.11 U5). A Pro yearly member moving to Builder would leave about $200 in that balance. Answered 14 Dec: at the period's end (answer 2).
- **Who sends the payment-failed email.** The 8 Dec hand-over said Builtiz; Register 19 Nov says Paddle with Retain's recovery on. The Register wins, and the facts support it: pause at the end needs Payment Recovery, without which Paddle cancels (C.4). The 8 Dec line is dropped (section 5).
- **"Plus tax where it applies" on every card** (Register 25 Nov, 4a). EU and UK price rules define a price shown to a consumer as including VAT (C.1; legal reading unverified, no lawyer). Answered 14 Dec: each visitor's total with tax (answer 4).
- **The founding discount through changes** was never written down; Paddle counts it in billing periods, so a monthly discount on a yearly price could run far past a year (C.4). Answered 14 Dec: 3 months from the first payment, whatever changes (answer 3).
- **The price-talk offer** (Register 4 Dec, 6) was written when the founding discount was 20%; it was 40% from 12 to 14 Dec, and Paddle allows one discount per checkout (A.5.2). Answered 14 Dec: 3 free months, then 3 at 25% (answer 5).
- **Sandbox catalog** (PROGRESS, Billing): "two 20% founding discounts" is out of date; they become 25% for 3 monthly periods and 7.5% for 1 yearly period (answer 1).
- **How the founding rate is picked** (Register 12 Dec, 5: "Checkout picks which of the two applies"): a discount cannot follow the country, and the founder ruled out correcting it after the first payment (13 Dec). Answered 14 Dec: one rate everywhere, 25% off the first 3 months (7.5% off the first year on yearly), a percentage on top of Paddle's country prices, so nothing is picked and the first charge is what checkout showed (answer 1; replaces 12 Dec, 5).
- **The 8 Dec study's Paddle facts** that changed are in `facts.md`, A.9 and B.10 (for example: the portal now runs Paddle's cancellation flows, even on the sandbox; a 30-minute rule before renewal also blocks cancel and pause).

## 11. Later, not in this slice

- Paddle's portal plan change (early access by waitlist, B.4.4): Builtiz's own dialog does it.
- A pause offered to people who cancel (Paddle's portal cannot pause, B.3.4); no retention offers by design.
- `get_plan` for AI assistants.
- Seats or teams: not in the product.
