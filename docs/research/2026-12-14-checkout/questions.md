# Checkout: questions for the founder

As of 13 Dec 2026. One batch of five, asked once. Facts and sources are in `facts.md` (A.x checkout, B.x managing a plan, C.x this session's reading); the design is `brief.md`; the cases are `stress-cases.md`. Already decided and not asked again: the prices, Free with no trial, the 14-day refund, founding members at 40% and 20% (Register 12 Dec, 5), 7 days of the full plan after a failed payment (8 Dec, 8), pause at the end of Paddle's retries (19 Nov), payment only in the app (8 Dec, 8). Names of tables and fields are decided in the brief. The connected pieces in `brief.md`, section 8, need your yes too. Each answer becomes its own Register row before code is built on it.

## 1. How does checkout pick 40% or 20% for a founding member?

**Why you:** Paddle cannot do it, so the choice is how much money and friction the rule is worth.

**Found:** Paddle's discounts have no country field, and a country's price lives inside the same price, so a discount cannot be tied to India or Brazil (A.5.1, A.5.3). Paddle picks the price from the country the person is in, and re-prices if they change the country inside checkout (A.1.5); whether a country can still be changed after Builtiz fills it in is not documented (A.10, item 1: a sandbox check). One discount per checkout (A.5.2). By your 12 Dec numbers, a heavy X user in India on Pro at 40% off the half price costs Builtiz about $2 a month (Register 12 Dec, 5).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Builtiz picks by the country it knows, and corrects after.** The server reads the visitor's country, fills it into the checkout and applies the matching discount; after the first payment, if Paddle's billing country is India or Brazil and the 40% discount was used, the job moves the subscription to the 20% discount from the next payment and reports it | The rule you decided, for almost everyone; a VPN or a changed country costs at most one month (or one year on yearly) at 40% | One extra correction path to build and test; a person can see the discount drop at the second payment (the confirm and the terms say so) | About half a day; on yearly, a wrong first year at 40% is not corrected (one payment) |
| B. One founding rate everywhere (for example 40%, or 30%) | Nothing to pick; simplest to say on the page | Changes your 12 Dec rule; at 40% a heavy Pro user in India or Brazil costs about $2 a month in year one | None to build |
| C. Separate India and Brazil prices, each with its own discount | Paddle ties each discount to a price | Builtiz still picks the price by country, so a changed country gets the wrong price, not only the wrong discount; four more prices to keep | About a day, plus catalog work |

**Recommendation: A.** It keeps your rule and puts the risk on the rare case. What would change it: the sandbox showing the country cannot be changed once filled in (then A needs no correction path), or you preferring one plain sentence on the page (then B). **Confidence: 70%.**

## 2. When someone moves to a smaller plan, or from yearly to monthly, when does it apply?

**Why you:** it decides whether a person loses money in a credit they may never use, and what happens to posts already scheduled.

**Found:** Paddle has no "change the plan at renewal": a scheduled change can only cancel, pause or resume (B.1.5). A downgrade applied at once with proration puts the difference into a credit balance that pays later bills; no page says it is ever refunded, or what happens to it at a cancel (B.1.7, B.11 U5). Yearly to monthly is a frequency change, which Paddle allows only at once (B.1.4): about a year's difference into that balance. Buffer and Typefully apply downgrades at the period's end; Postiz and Plausible at once, Postiz switching off channels it picks itself without warning (study 1 to 5). Today's Builtiz design (8 Dec, Claude's call) is "at once".

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. At the end of the period, kept by Builtiz.** The person keeps what they paid for; Builtiz stores the change and applies it an hour before the renewal, so the renewal bills the smaller plan; Settings says "Changes to Builder on Jan 13" with Keep Pro. Upgrades and monthly to yearly stay immediate | Nobody pays for something and loses it; no credit stuck at Paddle; posts keep going until the date; the calm pattern people know | One more column and a worker step to test; the plan's limits stay higher until the date | About 1 day |
| B. At once, with Paddle's credit (today's design) | Nothing more to build | A downgrade's money sits in a Paddle balance, possibly lost at a cancel; yearly to monthly locks most of a year there; X limits drop mid-period | None |
| C. At once, with no credit (`do_not_bill`) | Simple | The person loses the rest of what they paid for | None |

**Recommendation: A.** What would change it: the sandbox showing Paddle's "bill next period" mode already keeps the old plan until renewal (B.11 U1), which would make A cheaper, not different. **Confidence: 75%.**

## 3. When a renewal payment fails, who emails the person?

**Why you:** it decides whether Paddle's recovery tool (Retain) runs on the app's pay pages with the customer's id, and two of our records disagree.

**Found:** Paddle retries up to 7 times over 30 days on live, none on the sandbox (B.5.2). Its payment-failed emails (four, about days 1, 3, 5 and 7, "from you") come only with Payment Recovery turned on, live only, and it needs Paddle.js verified on a public page (B.5.3, B.5.4; strong evidence, not stated outright). Paddle's marketing says it costs nothing extra (B.11 U14, not a docs page). On live, Paddle.js loads Retain's script anyway on the pages that load Paddle.js (A.2.5). Register 19 Nov said Paddle sends the payment emails with Retain on and Builtiz sends only "posts on hold"; the 8 Dec plan says Builtiz sends its own (C.2). Plausible shows its own in-app notice and leaves emails to Paddle (study 3); Postiz shows nothing (study 1).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. Paddle's Payment Recovery on, plus Builtiz's notice in the app and one Builtiz email when X posts start waiting (day 7)** | Paddle's four emails and its timed retries recover more cards, at no build cost; Builtiz only says what Builtiz does to posts | Retain gets the customer's Paddle id on the checkout and `/pay` (named in the privacy policy); can only be checked on live | Half a day; a privacy line |
| B. Builtiz sends its own "Your payment didn't go through" at once and again at day 7; Payment Recovery off | Builtiz controls every word; nothing more goes to Retain | One email where Paddle would send four; no timed retries | Half a day |
| C. Both | Most reminders | Two senders about one payment, likely confusing | Half a day |

**Recommendation: A**, matching your 19 Nov row, with the in-app notice either way. What would change it: Paddle confirming that Payment Recovery is a paid add-on, or that its emails cannot carry Builtiz's words; then B. **Confidence: 60%.**

## 4. Prices with or without tax?

**Why you:** it changes the number people see on builtiz.com and in the app, and a decided row (25 Nov, 4a: "plus tax where it applies").

**Found:** EU and UK price rules define a price shown to a consumer as the final price including VAT (C.1; whether they cover a software subscription's pricing page is not settled, read by Claude, not a lawyer). Paddle can make each price tax-inclusive or exclusive by the buyer's country (`tax_mode: location`, B.7.2), and its price preview returns the tax for a country (A.6). Paddle's checkout always shows the total with tax before payment (A.1.1). Buffer shows "+ applicable tax" beside the price (study 2); Linktree "+ Appl. tax" (study 4).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. By country: tax included in the EU, the UK and other places where prices are shown with tax; "plus tax where it applies" elsewhere (the US)** | Matches what people expect where they are; what they see is what they pay there | With tax inside the price shown, Builtiz keeps less in those countries unless their prices are raised; the page shows "incl. VAT" or "plus tax" by country | About half a day (the page and the preview); a catalog setting |
| B. Plus tax everywhere (today) | One sentence; Builtiz keeps the same amount everywhere | May not meet EU and UK rules on the pricing page; Europeans meet a higher total only at checkout | None |
| C. Tax included everywhere | One number for everyone | Builtiz keeps less in every taxed country, the US included where tax applies | A price change |

**Recommendation: A.** What would change it: advice that the pricing page is fine as it is (then B, unchanged). **Confidence: 55%.**

## 5. The price-talk offer: how does it work now that the founding discount is 40%?

**Why you:** the offer was set before the founding discount changed, and Paddle allows one discount at a time.

**Found:** Register 4 Dec, 6: people who give a price talk get 3 months of Builder free, then the founding discount for the rest of the first year. It said 20%; the founding discount is 40% since 12 Dec. Paddle applies one discount per checkout (A.5.2), and a recurring discount starts after a trial when there is one (A.5.2, "With a trial, the discount starts after the trial"). A price can carry a 3-month free trial with a card (B.2.1, B.2.2), and Paddle emails a reminder at least 7 days before a trial ends (B.8.2).

| Option | Pros | Cons | Cost |
|---|---|---|---|
| **A. A private Builder price with a 3-month free trial, then the founding rate of their country for 9 months.** Each price-talk person gets a link that opens that checkout; card at the start, nothing charged for 3 months, Paddle's reminder before the first charge | Paddle runs the free months and the reminder; one checkout | A card is asked at the start; one more price and discount to keep | Half a day |
| B. The same, at 20% after the free months (the 4 Dec words) | As written then | Price-talk people would pay more than other founding members | Half a day |
| C. A 100% discount for 3 months, then Builtiz swaps it for the founding discount | No trial price | Builtiz must change the discount at month 3, and a missed swap is a full price or a free year | About a day |

**Recommendation: A.** What would change it: wanting no card for the free months (then a Free account with Builder's limits set by hand for 3 months, and a normal checkout after). **Confidence: 65%.**
