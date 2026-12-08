# Billing: questions for Chintan (one batch)

As of 8 Dec 2026. Five questions, asked once. The prices, the plans, the free plan, the founding-member discount and the refund are decided (the 19 Nov, 27 Nov, 2 Dec and 4 Dec rows) and are not asked again. Facts and sources are in `study.md`; which pull request waits on which answer is in `handover.md`, section 4. Each answer becomes its own Register row before code builds on it.

## 1. Which pricing page?

**Why it needs you:** a public page starts from wireframes, and you pick one (`docs/site-guide.md`, "Previews before code").

**Found:** see the wireframes canvas (three phone options, A on desktop) and `study.md`, section 3, for how other products lay out their plans.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Three cards, stacked** on a phone, in a row from 1024 px; the monthly or yearly choice above; the one orange "Start free" at the end | The usual shape, so nobody has to learn it; each card reads alone; fits the site's cards | Long on a phone: Pro is two screens down |
| **B. One ruled table:** a row per limit, a column per plan | Shortest; the differences sit side by side, in the brand's ruled look | Three narrow columns on a phone; reads as a spreadsheet; harder for a screen reader |
| **C. Free first, paid side by side:** a large Free card with the orange "Start free" near the top, then Builder and Pro half-width | Makes Free the clear start, which is what most visitors should do | The paid cards are cramped on a phone; the price promise and questions are far from Free |

**Recommendation: A**, with the table's rows (B) as the desktop's comparison below the cards if the page feels thin. What would change it: if the price talks show people compare plans line by line, B. **Confidence: 70%.**

## 2. Where does the payment script run?

**Why it needs you:** the site promises no cookies and nothing loaded from another site, and Paddle's rules pull the other way.

**Found (`study.md`, section 1):** Paddle requires a "default payment link": a page on an approved domain that loads Paddle.js, which Paddle's own emails link to for card updates. Every domain or subdomain that opens a checkout needs its own approval, and the site must show its terms, refund policy, privacy policy and pricing. On a live account Paddle.js loads Paddle Retain's script from `public.profitwell.com`, with no documented way to turn it off. Retain's own recovery screens need Paddle.js on a public page.

| Option | Pros | Cons | Cost |
| --- | --- | --- | --- |
| **A. App only:** Paddle.js loads only on the app's checkout sheet and on `app.builtiz.com/pay` (the default payment link). builtiz.com/pricing draws prices on the server and links to sign-up | builtiz.com keeps its promise exactly; the script runs only where a person pays | No Retain screens on the site (Paddle's 7 retries over 30 days still run); `app.builtiz.com` needs its own domain approval | None beyond the approval |
| **B. Site and app:** checkout opens straight from builtiz.com/pricing | One step fewer for someone who already has an account | Breaks "nothing from another site" on builtiz.com, and Retain's script runs there; the privacy policy and the site guide change | A rule change |

**Recommendation: A.** Sign-up comes before paying anyway, so B saves no step for a new person. What would change it: Paddle's approval requiring checkout on the domain it reviews. **Confidence: 80%.**

## 3. When a plan ends, what happens to posts already scheduled?

**Why it needs you:** it decides whether Builtiz ever skips a post a person scheduled, and what it costs Builtiz on X.

**Found (`study.md`, section 3):** the schedulers differ. Buffer keeps publishing posts already scheduled; Publer deletes them all; Later drops the posts beyond the smaller plan's volume; Postiz stops publishing and does not catch up; Typefully and Hypefury do not say. X charges Builtiz for every post (the 19 Nov row), so a canceled plan's X posts are a cost with no plan behind it.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Hold only what Free does not cover:** posts already scheduled go out, except X posts due after the plan ends, which go on hold with "X needs a plan" and go out if the person picks a plan again | Nothing is deleted or failed; the only cost Builtiz carries stops with the plan; matches "posts you scheduled stay" | A person who cancels and forgets sees held X posts |
| **B. Send everything already scheduled** | Simplest promise | Builtiz pays X for posts after the plan ends; a person could schedule a year of X posts and cancel |
| **C. Hold everything beyond Free's limits** (X, extra accounts, past 15 a month) | Strictest on cost | Surprises the person on networks that cost Builtiz nothing |

**Recommendation: A.** Extra accounts stay connected and their scheduled posts still go out; only new posts follow Free's limits. What would change it: a lawyer's view that a held post breaks the terms. **Confidence: 75%.**

## 4. How are the monthly limits counted?

**Why it needs you:** the plan row gives the numbers, not what one "post" is.

**Found:** today X's link allowance counts each post to each X account (`docs/connectors.md`), by the post's own time in UTC. A post to Bluesky, LinkedIn and Mastodon is one draft and three posts out.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Each post to each account counts,** by its time, in the person's own month (their time zone) | Matches what goes out and what X charges; one rule for X and Free | Free's 15 is 5 announcements on three networks |
| **B. Each draft counts once,** however many networks | Free goes further; easy to explain | X's cost is per post, so X still has to count per account; two rules |

**Recommendation: A**, and say it on the page: "15 posts a month, each network counted". The person's own month, not UTC, so the count resets at their midnight. What would change it: price talks showing 15 feels too small, which moves the number, not the rule. **Confidence: 65%.**

## 5. Keep or drop the per-country tables?

**Why it needs you:** the 25 Nov row decided `country_rules` and `country_plan_limits`, edited in Drizzle Studio.

**Found (`study.md`, section 1):** Paddle converts prices into INR and BRL itself, with per-country overrides on each price, and takes UPI and Pix. Since the 2 Dec row the limits are the same in every country, and India and Brazil differ only in price, which lives in Paddle.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Drop both tables for now;** prices per country in Paddle only; add a table the day a country needs a different limit or must be blocked | Less to build and keep in step; one place for money | Blocking a country later needs a pull request |
| **B. Build both now** | Ready for a blocked country or country limits | Two tables nobody edits today |

**Recommendation: A.** What would change it: a country to block at launch (sanctions are Paddle's job as the merchant of record). **Confidence: 70%.**

## Also for your hands (not questions)

- **Paddle's written approval** is still the gate; its acceptable-use answer decides Paddle or Dodo (detail sent to the coordinator, not in this repo).
- **The sandbox set-up:** the prices with country overrides, two founding-member discounts (12 monthly periods; 1 yearly), the default payment link `https://app.builtiz.com/pay`, a webhook destination, and the keys on Render and Vercel. A prompt for Claude.ai comes with pull request 2.
