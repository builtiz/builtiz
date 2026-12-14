# Checkout: hand-over to the build session

As of 14 Dec 2026. The research phase is done; the founder answered the five questions on 14 Dec, each recorded as its own Register row (14 Dec, 2 to 6). The build session reads this note, then `brief.md` (the design, already following the answers), `stress-cases.md` (35 cases, each with its guard) and `facts.md` (Paddle facts with sources; C.6 works out the founding offer). `study.md` holds how Postiz, Buffer, Plausible, Linktree and Typefully do it.

## The answers, as the build uses them

| # | Answer (14 Dec) | What it means in the build |
|---|---|---|
| 1 | Founding members: 25% off the first 3 months, everywhere; yearly 7.5% off the first year | Two Paddle discounts on top of Paddle's country prices: `PADDLE_FOUNDING_DISCOUNT_MONTH` (25%, 3 periods, both monthly prices) and `PADDLE_FOUNDING_DISCOUNT_YEAR` (7.5%, 1 period, both yearly prices). Same env names as today. Nothing picked by country; no founding prices; no swap. Builder $21.75 then $29, Pro $36.75 then $49; yearly $268.25 and $453.25 |
| 2 | Downgrades and yearly to monthly at the end of the paid period | `subscriptions.next_plan`, `next_billing_interval`; the worker applies with `do_not_bill` an hour before renewal (two days for UPI); missed window → applied after, difference refunded, reported (case 16) |
| 3 | The discount runs 3 months from the first payment, whatever changes | `subscriptions.founding_ends_at` (first payment + 3 months; trial end + 3 for price talk). Builder ↔ Pro keeps the monthly discount. Monthly to yearly, or a return, before that time: a per-person `founding_rest` discount (`usage_limit: 1`, one price; 25% for the months left on monthly; 2.5% per month left on yearly; months left = the 3 monthly payment dates not yet reached). After it: none. A cancel does not pause it (cases 18, 23, 34) |
| 4 | Show each visitor the total with tax; charge as today | Paddle's price preview on the pricing page and in the app; "plus tax where it applies" only where tax needs a postcode |
| 5 | Price talk: 3 free months, then 3 at 25%, then full | A fifth price, `PADDLE_PRICE_BUILDER_MONTH_TALK` (Builder monthly, 3-month trial), mapped to Builder monthly and in the monthly discount's `restrict_to`, plus the monthly founding discount (starts after the trial); `planOf` reads `trialing`; the link goes through `POST /api/plan/checkout` (case 29) |

Unchanged and decided earlier: Free with no trial, the 14-day refund, 200 founding places in the first 90 days, 7 days of the full plan after a failed payment, payment only in the app, pause at the end of Paddle's retries with Paddle's Payment Recovery emails.

## The order of work

`brief.md` section 7, four pull requests, about 9.5 days plus reviews:

1. **Sandbox checks** (section 6): the eight checks, answers written into `facts.md` first, the stand-in (`apps/api/test/paddle-stand-in.ts`) brought to match. Check 6 (how Paddle counts the discount through a change, the trial start and yearly upgrades) decides how `founding_rest` is applied; `brief.md` section 5 says which outcomes are accepted.
2. **Checkout:** `checkouts` table (with `provider_discount_id`), routes, binding check by price and discount id (case 33), founding count under an advisory lock (case 7), one open checkout per account, the sheet, `/pay`, late-webhook read.
3. **Settings › Plan:** change with preview, stored downgrades and the worker, the founding discount through changes and returns, cancel, keep, resume, portal, invoices.
4. **Pricing page and words:** wireframes or previews first (`docs/site-guide.md`), totals with tax, founding line ("Founding members: 25% off your first 3 months. On yearly, 7.5% off your first year."), payment banner and day-7 email, price-talk link, legal lines, `CHECKOUT_READY` true.

## Before code

- **Connected pieces** (`brief.md` section 8, twelve items) need the founder's yes before any is built; ask once, with the first build pull request.
- **The founder's hands** (section 9): in Paddle's sandbox, Pro to $49 and $490, the two founding discounts changed to 25% × 3 monthly and 7.5% × 1 yearly with checkout codes off, the India and Brazil country prices, the price-talk price, the default payment link, the client-side token and the API key's permissions (subscriptions and adjustments write included). One Claude in Chrome prompt for these, saved in the notes folder, comes with pull request 1.
- `FEATURES.foundingOpen` stays false until launch; `FEATURES.billing` until go-live.

## Not verified

- Every item in `facts.md` A.10 and B.11 marked UNVERIFIED, eight of them settled by the sandbox checks.
- Whether a server-made transaction re-prices on a country change inside checkout (A.10, 11; check 1).
- The EU and UK price rules' reach to a pricing page (C.1; read by Claude, not a lawyer).
