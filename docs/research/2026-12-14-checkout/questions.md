# Checkout: questions for the founder

As of 14 Dec 2026. One batch of five, asked once on 13 Dec and answered by the founder on 14 Dec (each answer below its question, and each a Register row of 14 Dec). Facts and sources are in `facts.md` (A.x checkout, B.x managing a plan, C.x this session's and the review's reading); the design is `brief.md`; the cases are `stress-cases.md`. Already decided and not asked again: the prices, Free with no trial, the 14-day refund, founding members at 40% and 20% (Register 12 Dec, 5; replaced on 14 Dec by answer 1), 7 days of the full plan after a failed payment (8 Dec, 8), payment only in the app (8 Dec, 8), and pause at the end of Paddle's retries with Paddle sending the payment emails (19 Nov). The last one needs Paddle's Payment Recovery turned on, since without it Paddle cancels instead of pausing (C.4); the brief follows it as decided (`brief.md`, section 5). Names of tables and fields are decided in the brief. The connected pieces in `brief.md`, section 8, need your yes too. Each answer becomes its own Register row before code is built on it.

## 1. How does checkout charge 40% or 20% right, on the first payment?

**Why you:** it decides how the founding price is built at Paddle, what the person sees at checkout, and what Builtiz must do at the end of the first year. Your rule since 13 Dec: the person agrees to one price and is charged that price, so the first charge must be right before they pay; a later correction is out.

**Found (read in Paddle's docs on 13 Dec):**
- A country's price lives inside the same Paddle price (`unit_price_overrides`), and checkout re-prices when the person changes the country: "If a customer changes the preselected country, Paddle gets localized prices for the country they selected" (A.1.5). **Verified** in the docs, for a checkout opened with prices.
- A discount has no country field, one discount per checkout, and a percentage applies to whatever price the country gets (A.5.1 to A.5.3). So India's half price with the one 40% discount comes to 30% of the list price, not your 20% off the half price. **Verified.**
- `checkout.customer.updated` carries the billing country (`country_code` in its payload), and `Paddle.Checkout.updateCheckout()` accepts a `discountId` to swap the discount on an open checkout (C.5). **Verified** in the docs. Not documented: whether the person can press Pay while the swap is on its way, and whether it works on a checkout opened from a server-made transaction (A.10, 4).
- Builtiz can fill in the country (with the person's email or Paddle id) and the checkout then skips to the payment screen, but no setting locks the country, in `Paddle.Checkout.open()`, the prefill guide or `updateCheckout()` (C.5). **Not documented**: whether the country can still be changed (A.10, 1; a sandbox check).
- A plan's price can be swapped on a running subscription with no charge (`do_not_bill`, B.1.4). **Verified.**

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Founding prices with country prices inside.** Four more Paddle prices at 60% of the list (Builder $17.40 a month or $174 a year, Pro $29.40 or $294), each with India and Brazil prices at 80% of that country's half price. Paddle picks the price from the country, including a country changed inside checkout, so the first charge is right whatever the person picks. Before the first year ends (a day before the 13th monthly payment or the first yearly renewal; two for UPI), Builtiz swaps the subscription to the normal price with no charge, and emails the person a week before: "From Mon, Dec 13, 2027, Builder is $29 a month." | The first charge is right in every case, with nothing to swap in the browser; checkout shows the founding price as the price; Paddle's one discount stays free for the price-talk offer (question 5); question 3's "follows the person" becomes a swap between founding prices, with no discount periods to count | Four prices and their eight country prices to keep in step with the list prices; Builtiz must make the end-of-year swap (the same worker step as question 2's option A); if it fails, the person keeps paying the founding price (they never pay more), and an alarm says so; checkout shows "$17.40 a month", so the "40% off, then $29" line is Builtiz's own summary beside the form; Paddle's discount-end reminder does not apply, so Builtiz sends its own | About 1 day, sharing question 2's worker step; one sandbox check that a server-made transaction re-prices on a country change (A.10, 11) |
| B. Swap the discount in the browser when the country changes. Builtiz listens for `checkout.customer.updated` and calls `updateCheckout()` with the 20% or 40% discount | Keeps one price per plan and Paddle's discount counting | The browser makes the money decision: a slow network or a blocked script leaves the old discount; whether Pay waits for the swap is not documented; may need checkouts opened from prices rather than server-made transactions; the binding check must accept either discount | About 1 day, plus two sandbox checks |
| C. Ask the country on Builtiz's own page, filled in, and lock Paddle's checkout to it | One question the person answers once | Paddle documents no lock; if the country can still be changed in the frame, the charge can differ from what Builtiz showed. Only possible if the sandbox shows it cannot be changed | Half a day, if the sandbox allows it |
| D. One founding rate everywhere (40%, or 30%) | Nothing to pick; one sentence on the page | Changes your 12 Dec rule; loses money on heavy X users in India and Brazil in year one | None to build |

**Recommendation: A.** It is the only option where Paddle itself prices the first charge from the country the person pays from, so the number they agree to is the number they pay, with no step in the browser that can miss. What would change it: the sandbox showing that a server-made transaction does not re-price on a country change (then A still works with checkouts opened from prices, and the binding check reads the price); or you preferring one sentence on the page (D). **Confidence: 75%.**

**Answer (14 Dec 2026): changed.** The founding offer is 25% off the first 3 months, the same in every country: "If we go more cheaper, we will loose serious audience." Yearly gets the same value: about 7.5% off the first year (Builder about $268, Pro about $453): "Same value on yearly." One Paddle discount per billing interval, on top of Paddle's country prices, so no founding prices and no end-of-year swap. This replaces the 12 Dec "40% / 20%" decision; the options above are kept as asked.

## 2. When someone moves to a smaller plan, or from yearly to monthly, when does it apply?

**Why you:** it decides whether a person can lose money in a credit, what happens to posts already scheduled, and what the terms promise.

**Found:** Paddle has no "change the plan at renewal": a scheduled change can only cancel, pause or resume (B.1.5). A downgrade applied at once with proration puts the difference into a credit balance that pays later bills; no page says it is ever refunded, or what happens to it at a cancel (B.1.7, B.11 U5). Yearly to monthly is a frequency change, allowed only at once (B.1.4): most of a year's difference would go into that balance. A refund to the card is possible as a partial refund, which Paddle approves itself on live unless the account qualifies for automatic approval (B.6.1, B.6.2). Buffer and Typefully apply downgrades at the period's end; Postiz and Plausible at once, Postiz switching off channels it picks itself without warning (`study.md`). The 8 Dec design said "at once" as Claude's call; with these facts Claude no longer recommends it, but the terms and the money make it yours.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. At the end of the period, kept by Builtiz.** Builtiz stores the change and applies it with no charge before the renewal (an hour before; two days before for UPI, whose renewals give 24 hours' notice), so the renewal bills the smaller plan; the person keeps the bigger plan's limits until the period ends; Settings says "Changes to Builder on Wed, Jan 13, 2027" with Keep Pro. If it could not be applied in time (the worker down, a failed payment), it is applied right after the renewal and the difference refunded to the card. Upgrades and monthly to yearly stay immediate | Nobody pays for something and loses it; no credit stuck at Paddle; posts keep going until the date; the calm pattern people know | A stored change, a worker step and a fallback refund to build and test; a Pix payer's bank asks them to approve the smaller amount (B.1.8) | About 1.5 days |
| B. At once, with Paddle's credit (the 8 Dec design) | Nothing more to build | The difference sits in a Paddle balance, possibly lost at a cancel; yearly to monthly locks most of a year there; X limits drop mid-period | None |
| C. At once, then refund the difference to the card | The person gets money back at once; one path | Each refund waits for Paddle's approval on live unless it qualifies; the credit Paddle already made must not also be spent (UNVERIFIED how the two interact); X limits drop mid-period | About 1 day, plus a sandbox check |
| D. At once, with no credit (`do_not_bill`) | Simple | The person loses the rest of what they paid for | None |

**Recommendation: A.** What would change it: the sandbox showing Paddle's "bill next period" mode already keeps the old plan until renewal (B.11 U1), which makes A cheaper, not different. **Confidence: 70%.**

**Answer (14 Dec 2026): A, "End of period".** A downgrade or a move from yearly to monthly takes effect at the end of the paid period, switched by Builtiz, with a refund if the switch is missed. This replaces the 8 Dec "applies at once".

## 3. What does a founding member keep through a plan change, a cancel and a return?

**Why you:** these are money promises written into the terms; the 19 Nov and 12 Dec rows say "the first year" but not what happens when the plan changes inside it.

**Found:** Paddle counts a recurring discount in billing periods (A.5.2): 12 on monthly is a year, 1 on yearly is a year. Carried onto a yearly price, a 12-period discount could in principle run 12 years, and a discount restricted to monthly prices would instead drop off (C.4; how Paddle actually carries it is a sandbox check). A subscription's discount can be replaced with another catalog discount (C.4), so Builtiz can make one for exactly the months left. A canceled subscription cannot come back; a return is a new checkout (B.3.3). Today the 200 places count subscriptions marked founding (8 Dec hand-over, section 4).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. The founding price follows the person for their first year, whatever they change.** Builder to Pro, monthly to yearly and back keep the discount until the first year's end (Builtiz rewrites the subscription's discount on each change so it ends on that date; a yearly payment inside the first year gets the discount for the share of the year left, as one price); a member who cancels and returns inside the first year gets it for the months left; a member keeps their place among the 200 once paid, even after a cancel | One promise, easy to say: "40% off your first year"; nobody loses it by upgrading | Builtiz must rewrite the discount on each change (with tests); a yearly payment's share needs a one-off discount made for that person | About 1 day |
| B. The founding price stays only while the person keeps the plan and interval they joined with | Simplest to build | An upgrade or a move to yearly loses the discount: it punishes the changes Builtiz wants | About half a day (removing it on change) |
| C. As A, but a cancel ends it for good, and the place goes back to the 200 | Places go to people who stay | A returning member pays more than they were promised for the first year | About 1 day |

**Recommendation: A.** What would change it: wanting the 200 places to turn over (then C). **Confidence: 65%.**

**Answer (14 Dec 2026): "3 months from first pay".** The discount runs 3 months from the first payment, whatever changes; a cancel does not pause it; a return after it ends pays the full price.

## 4. How are prices shown with tax?

**Why you:** it changes the number people see on builtiz.com and in the app, and a decided row (25 Nov, 4a: "plus tax where it applies").

**Found:** EU and UK price rules define a price shown to a consumer as the final price including VAT (C.1; whether they cover a software subscription's pricing page is not settled; read by Claude, not a lawyer). Standard VAT rates run from about 17% to 27% in the EU and 20% in the UK (general knowledge, not read today). Paddle's price preview returns each country's tax and total (A.6), and a price can be made tax-inclusive by country (`tax_mode: location`, B.7.2). Paddle's checkout always shows the total with tax before payment (A.1.1). Buffer shows "+ applicable tax" beside the price (study 2), Linktree "+ Appl. tax" (study 4).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Show each visitor the total with their tax** (from Paddle's preview, on the pricing page and in the app: "$34.80 a month, incl. $5.80 VAT"), charge as today | What people see is what they pay; Builtiz keeps the same amount everywhere; no catalog change | A European sees a higher number than an American for the same plan; where the tax depends on a postcode (the US), the page still says "plus tax where it applies" | About half a day, with the local prices already planned |
| B. Prices include tax in the EU and the UK (`tax_mode: location`): $29 there has the tax inside | One round number everywhere on the page | Builtiz keeps about 17 to 27% less in those countries unless their prices are raised | Half a day and a catalog change |
| C. "Plus tax where it applies" everywhere (today) | One sentence; nothing to build | May not meet EU and UK rules on the pricing page; Europeans meet a higher total only at checkout | None |

**Recommendation: A.** What would change it: advice that the pricing page is fine as it is (then C, unchanged). **Confidence: 55%.**

**Answer (14 Dec 2026): A, "Total with tax".** Each visitor sees their total with tax; the charge is as today. This replaces the 25 Nov "plus tax where it applies".

## 5. The price-talk offer: how does it work now that the founding discount is 40%?

**Why you:** the offer was set before the founding discount changed, and Paddle allows one discount at a time.

**Found:** Register 4 Dec, 6: people who give a price talk get 3 months of Builder free, then the founding discount for the rest of the first year; it said 20%, and the founding discount is 40% since 12 Dec. One discount per checkout (A.5.2); a recurring discount starts after a trial (A.5.2). A price can carry a 3-month free trial with a card (B.2.1, B.2.2), and Paddle emails a reminder at least 7 days before a trial ends (B.8.2). In the EU and UK, the 14-day right to withdraw starts again when a free trial ends (B.2.8). Builtiz's plan rule reads only `active` and `past_due` today, so a trialing subscription would count as Free until that rule changes.

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. A private Builder price with a 3-month free trial, then the founding rate of their country for 9 months.** Each person gets a Builtiz link that opens that checkout through Builtiz's own route (so it is recorded like any checkout); card at the start, nothing charged for 3 months, Paddle's reminder before the first charge; a trialing plan counts as Builder; they count among the 200 | Paddle runs the free months and the reminder; one checkout | A card is asked at the start; one more price and discount; the 14-day right restarts after the trial in the EU and UK | About 1 day |
| B. The same, at 20% after the free months (the 4 Dec words) | As written then | Price-talk people would pay more than other founding members | About 1 day |
| C. No card: Builder's limits set by hand for 3 months on a Free account, then a normal founding checkout | No card up front | Builtiz must remember to end it; no Paddle reminder | About half a day |

**Recommendation: A.** What would change it: wanting no card for the free months (then C). **Confidence: 60%.**

**Answer (14 Dec 2026): "3 free + 3 at 25%".** The private price-talk offer is 3 free months, then 3 months at 25% off, then the full price.
