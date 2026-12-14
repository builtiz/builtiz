# Checkout and plan management: how competitors do it (screens first)

As of 13 Dec 2026. This extends `docs/research/2026-12-08-billing/study.md` section 3, which covered pricing pages and policies for 12 products. This round looks at the **actual checkout, manage-plan, cancel and failed-payment screens and code paths**. It does not repeat refund windows or pricing-page facts from 8 Dec unless a screen contradicts them.

For context, our plans: Free, Builder $29/mo or $290/yr, Pro $49/mo or $490/yr. Paddle is merchant of record and payment happens inside the web app.

## How this was read

Every item below was read on 13 Dec 2026. Evidence labels (the 8 Dec labels plus two new ones):

- **[code @ sha, path:lines]**: open-source code read directly. Postiz `gitroomhq/postiz-app` @ `3319799348ea` (commit of 13 Dec 2026). Plausible `plausible/analytics` @ `9e2c4467f8ca` (commit of 11 Dec 2026). Code shows what the product does, more reliably than its docs.
- **[mobbin, date on screen]**: a real screen captured by Mobbin, read by eye. The date is the one visible inside the screenshot (trial-end date, invoice date), so it approximates when the screen was captured.
- **[doc]**: a help-centre page fetched with WebFetch. WebFetch returns a model summary, not the page text. **Wording from [doc] sources is paraphrased, not quoted.** Only [code] and [mobbin] wording sits in quotation marks.
- **UNVERIFIED**: claimed somewhere or inferred, but not seen on a screen or in code.

Products in this round: **Postiz** (code), **Buffer** (Mobbin screens plus docs), **Plausible** (the verified Paddle product: code plus docs), **Linktree** (the best set of real checkout screens for a creator tool; processor not shown, UNVERIFIED), and **Typefully** (docs only: its Mobbin screens date from the Twitter era and show nothing about billing past an "Upgrade" button). A gallery of generic checkout-summary screens from other SaaS products sits in section 6 for layout reference.

---

## 1. Postiz (open source, Stripe)

Sources: code @ `3319799348ea`. Main files: `libraries/nestjs-libraries/src/services/stripe.service.ts` (2,227 lines), `apps/frontend/src/components/billing/main.billing.component.tsx`, `first.billing.component.tsx`, `embedded.billing.tsx`, `apps/frontend/src/components/layout/check.payment.tsx`, `apps/backend/src/api/routes/billing.controller.ts`, `libraries/nestjs-libraries/src/database/prisma/subscriptions/subscription.service.ts`, `apps/orchestrator/src/activities/post.activity.ts`.

**Where the upgrade starts.** On hosted Postiz a Free-tier user never sees the app. `new-layout/layout.component.tsx:107-110` renders `FirstBillingComponent` **in place of the whole app** whenever `user.tier === 'FREE'` and billing is on. It is a hard paywall: plan cards, a Monthly/Yearly switch, "100% No-Risk Free Trial", "Cancel anytime, from settings" (`first.billing.component.tsx:162-335`). Paying users change plan from Settings → "Billing & Subscription" (`main.billing.component.tsx:~861`).
- Clicks from "I want to pay" to "paid" (first purchase): about 3. Pick plan and period, fill the card form shown next to it, then "Pay Now". Basis: code; not walked on screen.

**Checkout form.** Two paths exist in code:
1. **Embedded (first purchase, from the paywall).** `POST /billing/embedded` → `createEmbeddedCheckout` (`stripe.service.ts:753-827`) creates a Stripe Checkout Session with `ui_mode: 'custom'`, rendered by Postiz with Stripe Elements (`embedded.billing.tsx`). The summary shows "Order Summary", plan name, Monthly/Yearly, "Due today", "Then {amount} on {date}", "Secure payments processed by" Stripe (`embedded.billing.tsx:155-292`). There is a coupon field behind "Have a discount coupon?" with Apply/Remove and "Coupon expires on {date}" (`:547-599`, `:431`). The button reads "Pay Now" (`:649`). A tax line: none seen in this component (UNVERIFIED whether Stripe adds one).
2. **Hosted Stripe Checkout** (`createCheckoutSession`, `:829-876`) is used by `subscribe()` when the organisation has no subscription row (`:1176-1240`). Which screen reaches it, given that Free users only see the paywall, was not traced: UNVERIFIED.
- Promotion codes are **allowed only on monthly** (`allow_promotion_codes: body.period === 'MONTHLY'`, `:813`, `:866`). A promotion code tagged `autoapply` is pre-filled for monthly checkouts (`findAutoApplyPromotionCode`, `:706-751`).
- Monthly or yearly is chosen on the paywall's switch, next to the card form, before the session is created. The session holds one fixed price (`line_items`), so the period cannot change inside the Stripe form itself.
- If the organisation's Stripe customer already has a live subscription, `embedded` returns `blocked` (`:1119`) and the UI says: "Another account with this email already has an active subscription. Please log off and sign in to that account…" (`main.billing.component.tsx:~690-702`).

**Trial and card check.** The trial is 7 days, card required (`trial_period_days: 7`, `:796`, `:857`). On `customer.subscription.created`, `checkValidCard` (`:82-180`) places a **$1 manual-capture authorisation** on the newest card. If that fails, it **cancels the subscription and detaches the card**. "End trial and pay now" lets an admin end the trial early (`finishTrial`, `:944-968`). Some features are blocked during the trial with that same prompt (`layout/layout.context.tsx:102`, `layout/pre-condition.component.tsx:14-26`).

**After payment.** Stripe returns to `/launches?onboarding=true&trialStart=true&check={id}`. `CheckPayment` (`check.payment.tsx:44-81`) blurs the app under a full-screen spinner and polls `/billing/check/{id}` **every 1 second with no timeout and no text**. Outcomes: status 2 → app unlocks; status 1 → modal "Invalid Payment / We could not validate your payment method, please try again". If the webhook never arrives, the spinner runs forever. Afterwards a modal reports whether channels were re-enabled ("Your channels are enabled" / "Your channels are disabled…", `:100-120`).

**Manage plan screen** (`main.billing.component.tsx`):
- It shows: plan cards with a Monthly/Yearly switch and a "20% Off" tag; "billing_cycle" and "Renews on" (`:180-190`); credit usage for AI images, videos and clipping minutes (`:144-154`); "Payment method", described as "Update your card, billing address and tax details in the secure billing portal" (Stripe Customer Portal, `createBillingPortalLink`, `stripe.service.ts:694-699`); and a billing history list (`billing.history.component.tsx`).
- Button per plan: "Current Plan" (disabled), "Upgrade", "Downgrade", "Switch to yearly" / "Switch to monthly", "Purchase", "Start 7 days free trial", or "Reactivate subscription" when a cancel is pending (`:800-840`).
- **Proration preview.** Under each plan, a debounced call to `/billing/prorate` shows "**Pay Today** $X" (`Prorate`, `:40-76`). The figure comes from Stripe `invoices.createPreview` with `proration_behavior: 'always_invoice'` (`stripe.service.ts:464-546`). It shows nothing while loading, and nothing if the call fails.
- **Plan change applies immediately**, upgrade or downgrade: `subscriptions.update(... proration_behavior: 'always_invoice')` (`:1256-1270`). There is no "downgrade at period end" option. If the charge fails, the UI offers the Stripe portal: "We could not charge your credit card, please update your payment method" (`main.billing.component.tsx:~740-750`). 3-D Secure is handled in place (`requiresAction` → `paymentAction`).
- **What a downgrade does** (`subscription.service.ts:206-288`): if active channels exceed the new limit, `disableIntegrations` disables the surplus. The query takes N channels with **no ordering specified** (`integration.repository.ts:1137-1160`), so the user does not choose which ones. Team members are disabled when the new plan has no team seats. A warning names only the team-member loss ("Your team members will be disabled…", `main.billing.component.tsx:~575`). **The channel loss is not warned before confirming.**

**Cancel flow** (`main.billing.component.tsx:586-680`, `stripe.service.ts:575-657`):
1. "Cancel subscription" → confirm dialog "Are you sure you want to cancel your subscription?" with "Yes, cancel" / "No, keep it".
2. If eligible (`checkDiscount`, `:1011-1049`: monthly only, has paid more than $10, no discount yet), a modal "Before you cancel": "Would you accept 50% discount for 3 months instead? 🙏🏻 … Your subscription is still active." with "**Apply 50% discount for 3 months**" (filled) next to "Cancel my subscription" (red). Closing it shows a toast: "Your subscription was not cancelled" (`:395-425`, `:610-630`).
3. Cancel sets `cancel_at_period_end` and the card's button becomes "**Downgrade on {date}**" (disabled), with "Reactivate subscription" to undo.
- **Docs and code disagree:** the 8 Dec docs say a cancellation reason of at least 20 characters is required. In code, `POST /billing/cancel` (`billing.controller.ts:203-217`) takes `BillingCancelDto`, whose only field is an optional boolean `cancel` (`dtos/billing/billing.cancel.dto.ts`). So the server accepts no reason. Searches of `components/billing` for "reason", "feedback" and a 20-character check found nothing. Code wins: **no survey in the current code**.
- If the last payment failed, the confirm text changes to: "Your last payment did not go through, so cancelling takes effect immediately: you will lose access to Postiz as soon as you confirm…". The cancel is then immediate and unpaid invoices are voided (`stripe.service.ts:~615-640`, branch at `:623`).

**What happens to scheduled posts.** Once the subscription row is gone, the worker's `getPost` returns `false` and `getPostsList` returns `[]` (`post.activity.ts:162-190`). The publish step throws "No active subscription found for this organization." (`:432-440`). Posts stay on the calendar and do not publish. **No notice to the user was found in the code paths read.** [doc, 8 Dec] adds that posts on a disabled channel do not publish either; not checked in code.

**Failed payment.** The webhook handles only `invoice.payment_succeeded` and `customer.subscription.created/updated/deleted` (`:57-80`). **There is no `invoice.payment_failed` handler.** Retries and dunning emails are left to Stripe's settings. `getRenewalDate` exposes `unpaid` (`:883-898`), but the frontend uses it **only** inside the cancel confirmation (`main.billing.component.tsx:594-650`). **No in-app failed-payment banner exists.** Paying a stale invoice after cancellation re-subscribes the user for one period on the same plan (`resubscribeOnLatePayment`, `:1307+`).

**Notable**
- Good: live "Pay Today" preview before a plan change; same-email duplicate guard; reactivate-in-place; 3-D Secure handled.
- Bad: hard paywall replaces the whole app; spinner with no timeout or words after payment; downgrade disables channels the system picks, without warning; retention offer is the filled button and the cancel button is red; no failed-payment banner; scheduled posts stop with no notice found.

---

## 2. Buffer (Stripe)

Sources: Mobbin flows "Cancelling a plan" (10 screens) https://mobbin.com/flows/ef2f0aee-b2ae-47cb-9092-9145b671310e, "Downgrading a plan" (7 screens) https://mobbin.com/flows/afd742c0-88d1-4315-9003-7cfc660b79e6, "Settings" (17 screens) https://mobbin.com/flows/c8e0b177-b521-48db-b46c-212ec42af9cc. Screens: https://mobbin.com/screens/160b212f-9169-4744-94df-ad999b38232f, https://mobbin.com/screens/15a19cc8-a36a-472b-b50e-930d28427a4c, https://mobbin.com/screens/4151a2e4-eb69-4b90-a694-2c12de988f93, https://mobbin.com/screens/2fdbf690-f959-4cc1-96b8-91780a0e738f, https://mobbin.com/screens/8206f089-99e7-4a40-b63c-33b33b79dd0e, https://mobbin.com/screens/58e7f787-dbf2-46bf-bb99-4dd2f135ae1e. Help: https://support.buffer.com/articles/changing-your-subscription-or-billing-details-QlvXXSaIni [doc].

**Caution on these screens:** the cancel screens are a **trial** account ("Cancel Trial", "Keep My Trial"), in two eras: a one-step survey (on-screen dates: invoice Aug 27, 2025; trial ends Sept 10, 2025) and a three-step modal with a typed "confirm" (trial ends "July 8, 2026"). The paid-plan cancel flow in the 8 Dec help article (7 steps, includes an activity recap) may differ.

**Where the upgrade starts** [mobbin, 2025–2026]:
- A persistent top banner during the trial: "You have 14 days left on your free trial." with "**Start Subscription Now**".
- Avatar menu → "Plans and Billing"; Settings → Billing → "Change Plan".
- A sidebar meter "1/3 channels connected" with a progress bar (a quiet limit cue).
- Clicks to paid: banner → plan picker → "Upgrade to Essentials" → checkout. The checkout form itself is **not on Mobbin** (searched flows pages 1–2 and a named screen search): **UNVERIFIED**. Stripe is the processor (8 Dec).

**In-app plan picker** [mobbin, invoice dated June 24, 2026]:
- Heading "Flexible Pricing for Everyone", with "You're on the **Free** plan with up to 3 channels. Add or remove channels to customize your plan."
- A channel stepper "− 3 channels +" and a "Pay Monthly | **Pay Yearly**" switch, yearly selected.
- Cards: Free "$0 / forever" with a "Current Plan" tag; Essentials "**$180 / year + applicable tax**" and "3 channels • billed yearly (**$36 saved**)"; Team "$360 / year + applicable tax" ("$72 saved").
- Buttons "Upgrade to Essentials" / "Upgrade to Team", a link "Compare All Features", then **"Invoices & Receipts"** with "View All" below the cards.
- Takeaway: the price shows the real total for the chosen quantity and period, says "+ applicable tax" next to it, and states the saving in dollars.

**Billing page during the trial** [mobbin, trial ends July 8, 2026]:
- "Plan: TEAM · TRIAL", with "Your free trial ends in **14 days** on July 8, 2026." and buttons "Change Plan" and ⋮ (the ⋮ menu holds "Cancel Trial").
- Tiles: "**First Bill After Trial** — You won't be charged unless you choose to subscribe" (suggests a no-card trial; inferred from this one sentence); "Channels — Unlimited channels"; "Users 2 / Unlimited".
- "Additional Information" with "Update Information ↗" (opens outside the app), "You haven't added your address yet. Add Your Address", and "Business Status: Are you a business? Add your tax ID".
- Help line: "Need help? Talk to our support team."

**Cancel or downgrade (trial), 2026 version** [mobbin], 3 steps in one modal with a "Step n of 3" counter:
1. "**Here's What Changes on the Free Plan**": a 3-row table (Channels: Up to 3 → Up to 3; Posts: Unlimited → 10 posts; Ideas: Unlimited → 100). Buttons "Keep My Trial" / "Continue Cancelling Trial" (pink).
2. "What's the Main Reason You're Leaving?": 7 radio options, including "Buffer will be too expensive after my trial". "Continue Cancelling Trial" stays disabled until one is picked (**the survey is required**).
3. "Review Your Cancellation": "Your trial will end and your account will move to the Free plan." A checklist: "✓ 3 connected channels stay active on the Free plan" and "⚠ Paid features will no longer be available on the Free plan." Then "**Type "confirm" to cancel your trial**", with "Keep My Trial" / "Cancel Trial".

**2025 version** [mobbin, Aug–Sept 2025]: a single "We Are Sad to See You Go!" survey (6 radios plus "Any other details"), "No, Do Not Cancel" / "Confirm". Then a confetti modal: "Sorry to see you go. You've chosen to downgrade to our Free plan. You will continue to have access to paid features until 10/09/2025." with "Great, Let's Go!".

**Manage plan, proration, downgrade timing** [doc, 8 Dec]: adding channels is prorated and charged now; removals apply at the next billing date; switching monthly/yearly is prorated automatically. No in-app "due now" figure was seen on Mobbin: UNVERIFIED.

**Failed payment** [doc, 8 Dec]: immediate email, 4 retries over 3 weeks, then downgrade to Free. An in-app banner was not seen: UNVERIFIED.

**Notable**
- Good: before/after table of exactly what changes; the trial says plainly "You won't be charged unless you choose to subscribe"; prices carry "+ applicable tax" and the saving in dollars; invoices sit on the same page as the plan picker; tax ID and address are self-serve.
- Questionable: typing "confirm" to cancel a **trial** is friction with no data at risk; the survey is required to proceed; the cancel button is coloured as the strong (pink) action, which actually helps the user.

---

## 3. Plausible Analytics (Paddle Billing; the verified Paddle comparable)

Sources: code @ `9e2c4467f8ca`: `lib/plausible_web/components/billing/billing.ex`, `lib/plausible_web/templates/billing/upgrade_success.html.heex`, `change_plan_preview.html.heex`, `lib/plausible_web/live/subscription_settings.ex`, `lib/plausible_web/components/billing/notice.ex`, `lib/plausible/billing/paddle_billing/api.ex`, `lib/plausible_web/controllers/billing_controller.ex`, `lib/plausible/billing/billing.ex`. Docs [doc]: https://plausible.io/docs/trial-to-paid, https://plausible.io/docs/change-plan. Mobbin: trial header "28 trial days left | Choose a plan" https://mobbin.com/screens/f16ef965-f6cd-4650-8f4f-26736d786355; team settings with a "Subscription" tab https://mobbin.com/screens/dbcea0c8-ea9d-45b9-b9fc-b5b3cd407d9c.

Scope: the code also has a Paddle Classic path. Everything below (overlay, preview, `prorated_immediately`, portal) is the **Paddle Billing** path, which applies to new subscriptions (`Plausible.Teams.Billing.new_subscription_type`).

**Where the upgrade starts:**
- A header pill on every page during the trial: "**28 trial days left | Choose a plan**" [mobbin].
- Settings → Subscription → "Choose a plan" → plan picker (pageview slider, Monthly/Yearly, plan cards) → Upgrade [doc]. The picker greys out plans below current usage with "Your usage exceeds this plan" [doc, 8 Dec].
- Clicks to paid: pill → Choose a plan → Upgrade → Paddle overlay (location, method, details) → Subscribe Now. About 4–5. Basis: doc and code, not walked.

**Checkout form.** `Paddle.Checkout.open` with `displayMode: "overlay"`, `allowLogout: false`, the customer email pre-filled, and `successUrl: /billing/upgrade-success` (`billing.ex:419-437`). This is the **Paddle Billing overlay**: Paddle's own modal on top of Plausible's page. The docs describe the overlay asking for location, then method (card, PayPal, Apple Pay, Google Pay); a company address and VAT ID can be added, and VAT can be added later from an invoice [doc].
- The overlay's exact summary lines, monthly/yearly switch and discount field inside the overlay: **UNVERIFIED** (not seen on screen). Plausible picks monthly or yearly before opening it, because the price ID is fixed in `items` (`billing.ex:425`).

**After payment.** `upgrade_success.html.heex` shows a focus box: "**Your account is being upgraded...** Thank you for upgrading your subscription! We're still working on upgrading your account, and you'll be automatically redirected in a few seconds." with a loader. It polls `/billing/subscription/ping` every 2 s until the Paddle webhook lands, then redirects to Settings → Subscription. **After 15 s** it reveals: "Your subscription is taking longer than usual to upgrade. If you're not redirected soon, please contact hello@plausible.io." Global notices are turned off on this page (`billing_controller.ex:71-72`).

**Manage plan screen** (`subscription_settings.ex`):
- Tiles: "Current plan" (plan name, a status pill, "Up to N monthly pageviews", "**{currency}{amount} / {interval} • Renews on {date}**", buttons "Billing details" and "Change plan" / "Upgrade"); "Pageview usage"; "Site and team usage" (Owned sites, Team members); "API and MCP usage"; "Invoices" (first 3, "show all"; failure state "We couldn't retrieve your invoices"). There is a "Cancel plan" button (danger style) (`:287-290`).
- **Plan change:** the picker → Upgrade to {plan}, or Change billing interval [doc] → a preview page "**Confirm new subscription plan**" with two small tables: "**Due now** — Your card will be charged a pro-rated amount for the current billing period" (amount, date) and "**Next payment**" (amount, date). Then "Back" / "**Confirm plan change**" and "Questions? Contact us" (`change_plan_preview.html.heex`). The preview comes from Paddle's `PATCH /subscriptions/{id}/preview` (`api.ex:278-289`).
- **Timing:** both upgrades and downgrades use `proration_billing_mode: "prorated_immediately"` (`api.ex:300-306`): the change applies at once, and a downgrade produces a negative "Due now" that is credited against later bills [doc].
- **Card and cancel likely go through Paddle's customer portal**: `/billing/portal/:destination` creates a Paddle portal session and redirects to its `cancel_subscription` or `update_subscription_payment_method` deep link (`billing_controller.ex:150-181`). The route is covered by tests (`test/plausible_web/controllers/billing_controller_test.exs:554+`). How the "Billing details" and "Cancel plan" buttons' `update_url` / `cancel_url` are filled for Paddle Billing subscriptions was not traced: UNVERIFIED that the buttons use this route.

**Cancel flow.** In-app: "Cancel plan" → Paddle portal (UNVERIFIED as above) → confirm there. No survey or retention offer in Plausible's code. Afterwards a red notice "**Subscription cancelled** — You have access to your stats until {date}. Upgrade your subscription to make sure you don't lose access." (`notice.ex:~120-160`, `:489-500`). It can be dismissed, and reappears on the Subscription page.

**Failed payment** (`notice.ex:173-213`, `billing.ex:295-300`):
- While past due: a notice "**Payment failed** — There was a problem with your latest payment. Please update your payment information to keep using Plausible. **Update billing info →**".
- After retries fail: a red notice "**Subscription paused** — Your subscription is paused due to failed payments. Please provide valid payment details to keep using Plausible. Update billing info →".
- Retries at 3, 5 and 7 days with full access meanwhile [doc, 8 Dec].

**Trial:** 30 days, no card [doc, 8 Dec]; the countdown pill is always visible.

**Notable**
- Good: the "being upgraded" screen with a 15 s fallback message; Due now / Next payment preview; a usage-aware plan picker; plain-English failed-payment and paused notices with one link; cancel ends at a stated date.
- Watch: if cancel and card changes do go through Paddle's portal (likely, not fully traced), part of the journey leaves Plausible's look.

---

## 4. Linktree (processor UNVERIFIED; best creator-tool checkout screens)

Sources: Mobbin flows "Subscribing to a plan" (5 screens) https://mobbin.com/flows/989bc815-a9e4-459f-b45b-4818046eea26 and "Change a plan" (3 screens) https://mobbin.com/flows/7cf1d550-ed56-4baf-9aeb-ac5f5f4dfa86. Checkout screen https://mobbin.com/screens/390ccdcf-9891-4698-bd79-5b0fdb04271f. On-screen dates: Jan 2026 (checkout), Feb 2025 (subscription page).

**Where the upgrade starts:** during onboarding, "Claim a free 7-day Pro trial" (feature list, "Trusted by 70M+ businesses", "Continue with free trial", with "Skip" top right). Later: Settings → Billing → "Billing settings".

**Checkout** (one page in the app, card fields on the left, summary card on the right; no processor named on screen) [mobbin, Jan 2026]:
- Left: "Start your free trial", with ✓ "Free 7 day trial, cancel any time", ✓ "**We'll email you 2 days before trial ends**", ✓ "After the trial ends, you'll be charged". Then card fields, "We'll pre-authorize $1 on your card and refund it automatically. Learn more", and billing details (email, ZIP, country).
- Right, "Your trial plan": **Billing cycle radios inside the checkout**, "Annual [Save 20%]" / "Monthly"; "Linktree Pro ~~$144.00~~ + Appl. tax, Free for 7 days!"; "**Add coupon code**" (a link, collapsed); "Due on Jan 29th, 2026 $144/year", "+Tax $0", "**Due today $0 USD**"; button "Start your free trial"; under it "Your plan will start on Jan 29th, unless you cancel. You can cancel any time."
- Clicks to paid: about 3 (continue with trial → pick cycle and fill card → start). Card required.

**Manage plan** [mobbin, Feb 2025]:
- "Your Subscription" card: "Linktree Pro", "~~$9 USD billed monthly~~", "Trial applied: 31 days trial - (29 days remaining)", "Next billing date: Feb. 20, 2025", buttons "Change plan" / "Cancel Pro plan", and an "Apply coupon" link. Below sits "Billing details" (contact and address).
- "Change Your Plans" modal: Annual/Monthly tabs, 3 cards with struck-through monthly prices, a "Recommended" tag on Pro, and "Continue" / "Nevermind". No proration figure seen at this step: UNVERIFIED.

**Cancel and failed payment:** not captured. UNVERIFIED.

**Notable:** the trial-reminder promise stated in the checkout itself; "Due today" next to "Due on {date}"; the cycle switch inside the checkout; the coupon field collapsed to a link.

---

## 5. Typefully (Stripe likely; docs only)

Sources [doc]: https://support.typefully.com/en/articles/12918923-understanding-subscription-prorations, https://support.typefully.com/en/articles/9155017-how-to-use-a-coupon-code (Apr 16, 2026), https://support.typefully.com/en/articles/8717716-manage-billing-invoices, collection https://support.typefully.com/en/collections/7472142-account-billing (3 articles in total). Mobbin: settings modal "Billing — You're on our Free plan. [Upgrade]" and "Upgrade to enable Zapier" https://mobbin.com/screens/92d8c35a-ce94-4568-94c7-fd50cc4c95b7 (Twitter era, old).

- **Start:** an "Upgrade" link in the sidebar; feature-gated buttons like "Upgrade to enable Zapier" [mobbin, old]. The docs name the entry as Upgrade or Start free trial, so a trial exists; whether it needs a card is UNVERIFIED.
- **Checkout:** a coupon via an Add Code step during checkout, or pre-applied from a link with the code in the URL [doc]. That wording (paraphrased) suggests Stripe Checkout, but the processor is not named: UNVERIFIED.
- **Plan change:** upgrades are charged a prorated amount now, with the billing date unchanged; downgrades give a prorated credit and usually apply at the end of the period; there is no refund on downgrade [doc]. What is shown before confirming: not documented.
- **Billing management:** a "Customer Portal" at `typefully.com/manage-billing` (8 Dec).
- Cancel, failed payment, after-payment screen: not found.

---

## 6. Generic checkout-summary patterns (layout references, not competitors)

These are real screens of other SaaS products on Mobbin. **None is verified as Paddle**; several show "Powered by Stripe". Use them for layout, not for facts about our competitors.

| Pattern | Seen at (Mobbin) |
|---|---|
| Summary card on the right: plan, cycle switch with a "Save N%" tag, subtotal, tax, "Due today", "Then $X on {date}" | Linktree https://mobbin.com/screens/390ccdcf-9891-4698-bd79-5b0fdb04271f; Perplexity "Billed annually [Save 17%]" toggle, "Apply code", Subtotal/Tax/"Total due today" https://mobbin.com/screens/c0162180-8cc6-487f-9c33-c85e915c0c5d; Zendesk "Monthly ◯ Annual [Save 24% with annual]", "Apply promo code" https://mobbin.com/screens/c2e9741e-dbea-411b-919f-ebbf41b08993 |
| Plan dropdown plus Monthly/Annually tiles inside the checkout, promo code inline, "We'll process your payment immediately… renew monthly starting {date}" | Descript https://mobbin.com/screens/0679f8fc-5125-429f-80a3-2769f94083b6 |
| Proration and renewal said in plain bullets under the total ("You'll pay 35.40 USD now, which is prorated…", "will renew for… on Oct 18", "You can cancel any time before this date") | Typeform https://mobbin.com/screens/89134775-ead3-4953-8a69-70823051b08d |
| In-app modal checkout over the pricing page: yearly toggle, "Due today $0", "Then $156 USD per month", "Next payment {date}", "I have a coupon code" | Relume https://mobbin.com/screens/0454dbb6-c386-499d-bcbf-bd357a05ce87 |
| Two radio tiles "12 months $3.99/mo, Save $12" vs "1 month $4.99", currency switcher, "Amount due", "Pay $4.99 now" | Proton https://mobbin.com/screens/59311a7b-7d4e-41aa-bc3c-b0eb6d0f420a |
| "Billed every month on the 18th" plus "We will bill you $28 + applicable taxes… unless you cancel"; button shows the amount ("Pay $28.00 USD now") | Webflow https://mobbin.com/screens/4889ec50-c1e8-478c-abf3-46e2ef0b4851 |
| Trial checkout that states the reminder: "We'll remind you before your trial ends", "Today's total $0.00 / After trial $199.99 (Billed Sep 1)" | Monarch https://mobbin.com/screens/cdf04221-3afa-421d-82a2-d681f16bf72e |
| Plan-change confirm: "Current plan… billing cycle will end on Monday, April 21" / "New plan… billed yearly at $40" | Amie https://mobbin.com/screens/c1d3936b-207b-49c9-b18b-0a70ab8b8841 |
| Plan-change confirm with "Today's Payment (pre-tax) $4.52 — Prorated for the current month" | Mercury https://mobbin.com/screens/c1de2ee2-0e37-4a82-babd-4d389f40a7c5 |
| Payment-failed message in place, one action: "We couldn't process your payment… Use a different payment method" | Proton https://mobbin.com/screens/26ca8fec-8d59-45a9-a8ce-a5d485df172a; Pitch "Your card was declined. Check with your bank or try another payment method." https://mobbin.com/screens/c3db6d97-b791-486b-b18e-483b37f65d14 |

---

## 7. Cross-product pattern table

✓ = seen on a screen or in code · d = docs only · ? = unverified or not found · — = not applicable

| | Postiz | Buffer | Plausible (Paddle) | Linktree | Typefully |
|---|---|---|---|---|---|
| Upgrade entry | Hard paywall replaces app ✓ | Trial banner, Billing, channel meter ✓ | Trial pill on every page ✓ | Onboarding trial offer ✓ | Sidebar "Upgrade", feature gates ✓(old) |
| Clicks to paid (approx.) | ~3 (code) | ? (form unseen) | ~4–5 (doc+code) | ~3 ✓ | ? |
| Checkout form | Embedded Stripe Elements (custom UI) ✓; hosted path also in code | ? (Stripe) | **Paddle overlay** ✓ | Inline page in the app ✓ (processor ?) | ? (Add Code step, d) |
| Cycle switch inside checkout | On the paywall next to the card form; fixed once the session exists ✓ | ? | No (chosen before) ✓ | Yes ✓ | ? |
| Summary: due today / then on date | ✓ | ? | ? (Paddle's overlay) | ✓ | ? |
| Tax line | ? | "+ applicable tax" on cards ✓ | Paddle adds VAT; VAT ID field d | "+ Appl. tax", "+Tax $0" ✓ | ? |
| Coupon field | Behind a link, monthly only ✓ | ? | ? | Behind a link ✓ | Add Code step d |
| After-payment screen | Spinner, 1 s poll, **no timeout, no words** ✓ | ? | "Being upgraded…" + 15 s fallback ✓ | ? | ? |
| Manage: plan, renewal, invoices | ✓ (+ credits) | ✓ (+ channels, users, tax ID) | ✓ (+ usage tiles) | ✓ (trial days left) | Portal d |
| Proration preview before confirm | "Pay Today $X" ✓ | ? | "Due now" + "Next payment" ✓ | ? | ? |
| Downgrade timing | **Immediate**, channels auto-disabled ✓ | Next billing date d | Immediate, credited ✓ | ? | End of period d |
| Monthly → yearly self-serve | ✓ | d | ✓ (button label d) | ✓ | d |
| Card update | Stripe portal ✓ | ? ("Update Information ↗" covers address and tax ID) | Paddle portal ? (route exists, link not traced) | ? (billing details form seen; card not seen) | Portal d |
| Cancel steps | 2–3 (confirm, maybe offer) ✓ | 3 (table, survey, type "confirm") ✓ trial only | Portal ? | ? | Survey d |
| Survey | None in code; API takes no reason (docs say 20 chars) ✓ | Required ✓ | None ✓ | ? | d |
| Retention offer | 50% × 3 months, filled button ✓ | None seen | None | ? | None found |
| Undo cancel | "Reactivate subscription" ✓ | "Keep My Plan" d | Resubscribe | ? | ? |
| Says what happens to data/posts | Team loss only; posts stop, no notice found ✓ | Before/after table ✓ | "Access until {date}" ✓ | ? | Keeps history d |
| Failed-payment banner | **None** ✓ | ? | "Payment failed" / "Subscription paused" ✓ | ? | ? |
| Trial | 7 d, card + $1 auth ✓ | 14 d, no card (inferred from one line) ✓ | 30 d, no card d | 7 d, card + $1 pre-auth ✓ | Yes, card ? |

## 8. Anti-patterns seen (to avoid)

1. **Scheduled posts stop without warning.** Postiz: no subscription → the worker skips posts (`post.activity.ts:162-190, 432-440`), and no notice was found in the code paths read. The cancel and downgrade dialogs don't mention posts. For a scheduler this is the worst failure.
2. **The system picks what to switch off.** Postiz disables surplus channels with no ordering and no choice, and warns only about team members.
3. **Waiting with no words and no end.** Postiz's post-payment spinner polls every second forever with no message. Plausible shows the fix: words, plus a fallback after 15 s.
4. **No failed-payment banner.** Postiz computes `unpaid` but shows it only inside the cancel dialog. The user learns only from the processor's emails, if those are set up.
5. **Retention offer styled as the main action.** Postiz's "Apply 50% discount" is the filled button, while "Cancel my subscription" is red. Closing the modal leaves the plan active with only a toast.
6. **Friction for nothing.** Buffer makes a trial user type "confirm" and requires a survey answer to cancel a trial that holds no money.
7. **Hard paywall before any value.** Postiz replaces the whole app with the plan picker for Free users.
8. **Coupon only on monthly.** Postiz allows promotion codes only on monthly checkouts (`stripe.service.ts:813, 866`), so a person holding a code gets no field on yearly.
9. **Docs that drift from code.** Postiz's docs describe a 20-character cancel reason that the code does not have, and its API does not accept one.
10. **Downgrade applied immediately.** Postiz and Plausible apply downgrades at once. For a scheduler this cuts features in the middle of a paid period. Buffer and Typefully wait for the period end, which is gentler.

## 9. Patterns worth copying (design-relevant)

- **Inline plan picker with the real total:** "$290 / year + applicable tax · billed yearly ($58 saved)" (the Buffer model). The saving in dollars, the tax said next to the price.
- **A summary that answers three questions:** what I pay today, what I pay next, and on what date (Linktree, Plausible's preview, Relume, Webflow). Show it before any confirm, including plan changes ("Due now / Next payment").
- **"Setting up" screen after Paddle's overlay closes:** words, a poll on our own webhook state, and a fallback message with a contact after ~15 s (Plausible). This matters with Paddle because the overlay closes before our webhook lands.
- **Before/after table on downgrade or cancel,** naming our own limits (for example scheduled posts or networks), and **saying what happens to queued posts** (Buffer's table; the opposite of Postiz).
- **A plain failed-payment notice with one link** ("Payment failed … Update billing info →"), then a stronger "paused" notice (Plausible).
- **Cancel = end of period, with a date and a one-click undo** (Postiz "Downgrade on {date}" + "Reactivate"; Plausible "access until {date}").
- **Trial reminder promised in the checkout** ("We'll email you 2 days before trial ends", Linktree), if we ever add a trial. Today we have none, just a Free plan, as at Tally.

## 10. Gaps (not checked)

- The inside of the Paddle Billing overlay (fields, summary, discount, cycle switch): not seen on any screen this round. Check it in Paddle sandbox before designing around it.
- Buffer's paid checkout form, card-update path and paid-plan cancel screens; Typefully's entire in-app billing UI; Linktree's cancel and failed-payment screens.
- Which Postiz screen reaches the hosted Stripe Checkout path; how Plausible's "Cancel plan" and "Billing details" buttons map to the Paddle portal route; Linktree's processor.
- All click counts are approximate. Only Linktree's and Buffer's trial-cancel steps were seen end to end on screens.
