# Billing: questions for the founder (one batch)

As of 8 Dec 2026. Five questions, asked once. The prices, the plans, the free plan, the founding-member discount and the refund are decided (the 19 Nov, 27 Nov, 2 Dec and 4 Dec rows) and are not asked again. Facts and sources are in `study.md`; which pull request waits on which answer is in `handover.md`, section 5. Each answer becomes its own Register row before code builds on it.

## 1. Which pricing page?

**Why it needs you:** a public page starts from wireframes, and you pick one (`docs/site-guide.md`, "Previews before code").

**Found:** the wireframes canvas (three phone options, A on desktop). Of 12 products studied (`study.md`, 3), the free plan sits first at 5, a word marks one plan at 6 ("Recommended", "Most popular"), and every FAQ is folded. Builtiz keeps its answers open and marks no plan.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Three cards, stacked** on a phone, in a row from 1024 px; monthly or yearly above; the one orange button at the end | The usual shape; each card reads alone | Long on a phone: Pro is two screens down |
| **B. One ruled table:** a row per limit, a column per plan | Shortest; differences side by side, in the brand's ruled look | Three narrow columns on a phone; reads as a spreadsheet |
| **C. Free first, paid side by side** | Makes Free the clear start | Paid cards cramped on a phone |

**Recommendation: A.** What would change it: price conversations showing people compare line by line (then B's rows go under A's cards on a wide screen). **Confidence: 70%.**

## 2. Show the pricing page before billing opens, so Paddle can approve the domains?

**Why it needs you:** it changes what builtiz.com shows before launch, and where the payment script runs.

**Found (`study.md`, 1.1):** Paddle sells only through domains it has reviewed, each subdomain separately (5 to 7 business days when not automatic), and the reviewed site must show its terms, refund policy, privacy policy and "pricing details or a pricing page". Paddle also needs a "default payment link": an approved page that loads Paddle.js, which its emails use to update cards. On a live account Paddle.js also loads Paddle Retain's script, with no documented way to turn it off. Today builtiz.com shows no prices and its terms say there are no paid plans yet. The 25 Nov row already allows plans shown under "Plans start when Builtiz opens."

| Option | Pros | Cons | Cost |
| --- | --- | --- | --- |
| **A. Pricing page now; payment only in the app.** builtiz.com/pricing goes live with the plans under "Plans start when Builtiz opens." and "Email me at launch"; the terms and refund page name Paddle; Paddle.js runs only on the app's checkout and `app.builtiz.com/pay` | Unblocks the review weeks before launch; builtiz.com keeps "no cookies, nothing from another site"; the price talks can point at a real page | Prices are public before the price talks end; a change after is a pull request | Prices visible to competitors earlier |
| **B. Pricing page only at launch** | Prices stay private until the talks end | The domain review waits until then, and launch may wait on it | Possible days of delay at launch |
| **C. Pricing page now, with checkout on builtiz.com too** | One step fewer for an existing account | Breaks the site's no-third-party rule; Retain runs on the site | A rule change |

**Recommendation: A.** What would change it: Paddle answering that `app.builtiz.com` must itself show the terms, refund policy, privacy policy and pricing in its navigation (the sign-in card links only the terms and privacy policy today), which adds those links to the app; or the price conversations moving the numbers a lot, which argues for B. Option A changes the site guide's rule 2 ("decided is not built") for this one page, under "Plans start when Builtiz opens.". **Confidence: 70%.**

## 3. When a plan ends or gets smaller, what happens to posts already scheduled?

**Why it needs you:** it decides whether Builtiz ever holds a post a person scheduled, and what X costs Builtiz.

**Found (`study.md`, 3):** Buffer keeps publishing scheduled posts; Publer deletes them all; Later drops posts beyond the smaller plan's volume; Postiz stops publishing without catching up; Typefully and Hypefury do not say. X charges Builtiz for every post (the 19 Nov row).

| Option | Pros | Cons |
| --- | --- | --- |
| **A. X follows the plan in force; everything else still posts.** At publish, an X post that the current plan does not cover (Free has no X; a smaller plan's month is full) waits on hold with "X needs a plan", and goes out if the plan comes back while its time is ahead. Posts to other networks and to extra accounts go out as scheduled; only new posts follow the smaller plan | Nothing is deleted or failed; Builtiz pays X only under a plan; the person is told in the app and by email | A person who forgets sees held X posts |
| **B. Send everything already scheduled** | Simplest promise | Builtiz pays X after the plan ends: a year of X posts scheduled, then a cancel |
| **C. Hold everything beyond Free's limits** | Strictest | Holds posts that cost Builtiz nothing |

**Recommendation: A.** What would change it: a view that a held post breaks the terms. **Confidence: 75%.**

## 4. A payment fails: how long does the plan keep working?

**Why it needs you:** Paddle retries a failed renewal up to 7 times over 30 days before it cancels (`study.md`, 1.6), and X posts during that time cost Builtiz with nothing paid.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. 7 days of the full plan, then X waits.** Builtiz tells the person at once, in the app and by email, with "Update card"; after 7 days X posts wait (as question 3); other networks keep the plan until Paddle cancels | Most failures are an expired card, fixed in days; the cost on X stops after a week | Two dates to explain |
| **B. The full plan for all 30 days** | Simplest; the kindest | Up to 30 days of X costs unpaid |
| **C. X waits at once** | No unpaid X cost | Punishes an expired card on day one |

**Recommendation: A.** What would change it: Paddle's sandbox showing most retries succeed within 3 days, which would shorten it. **Confidence: 65%.**

## 5. What counts as one post toward a monthly limit?

**Why it needs you:** the plan row gives the numbers, not what one post is.

**Found:** X's link allowance today counts each post to each X account, by the post's time in the UTC month (`docs/connectors.md`, decided 28 Nov). One draft to Bluesky, LinkedIn and Mastodon is three posts out.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Each post to each account counts** | Matches what posts and what X charges; one rule for X and Free | Free's 15 is 5 announcements on three networks |
| **B. Each draft counts once off X** (X still per account) | Free goes further | Two rules to explain |

**Recommendation: A**, said on the page: "15 posts a month, each network counted". The month stays UTC, as X's caps today. What would change it: price conversations showing 15 feels small, which moves the number, not the rule. **Confidence: 65%.**

## Also

- **A yes to drop the 25 Nov country tables** (`country_rules`, `country_plan_limits`) for now: since 2 Dec the limits are the same everywhere, and Paddle holds each country's price. One is added the day a country needs its own limit or a block.
- **The launch gates** are unchanged (detail with the coordinator, not in this repo).
- **The sandbox set-up** (four prices with country overrides, two founding-member discounts, the default payment link, a webhook destination, the keys) comes as a Claude.ai prompt with pull request 3.
