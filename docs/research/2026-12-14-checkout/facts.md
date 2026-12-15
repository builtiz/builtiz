# Checkout: facts sheet

As of 14 Dec 2026. Facts only, with sources and dates; no recommendations (those are in `brief.md` and `questions.md`). Read from Paddle's own docs, API reference, changelog, help centre, buyer refund policy, the live `paddle.js`, the `@paddle/paddle-js` package and Paddle's Next.js starter kit, by two research agents on 13 Dec 2026. Nobody signed in to Paddle; no account was touched. It builds on `docs/research/2026-12-08-billing/study.md` (8 Dec) and says where today's docs differ from it.

Labels: "Observed" is seen in a file or code, not stated in docs. "Inference" is the reader's own reading. "UNVERIFIED" is not settled by any page read; each says what would settle it. Part A is the checkout side, Part B managing a paid plan. Part C holds two facts read by this session.

# Part A. Checkout
As of 13 Dec 2026. Facts only, no recommendations. This sheet covers the checkout slice: a signed-in person picks Builder ($29/mo, $290/yr) or Pro ($49/mo, $490/yr) and pays inside app.builtiz.com.

**How it was read.** Each doc page was fetched on 13 Dec 2026 as its `.md` version, `https://developer.paddle.com/<path>.md`, which includes the parameter tables. The sheet gives the page URL without `.md`. Other sources:
- the full doc dump `https://developer.paddle.com/llms-full.txt` (1.3 MB) and the changelog index `https://developer.paddle.com/llms/changelog.txt`;
- the live file `https://cdn.paddle.com/paddle/v2/paddle.js`;
- the npm tarball of `@paddle/paddle-js`;
- the GitHub repos `PaddleHQ/paddle-nextjs-starter-kit` and `PaddleHQ/paddle-js-wrapper`, read with `gh`.

Paddle's docs search (`paddle-docs-retrieval.kapa-paddle.workers.dev`) was used only to find pages. Nothing here relies on its AI summaries. "Observed" means seen in a file or in code, not stated in the docs. "Inference" means my own reading, not a Paddle statement. Every page below was read 13 Dec 2026 unless it says otherwise.

It builds on `docs/research/2026-12-08-billing/study.md` (8 Dec), sections 1.1, 1.2, 1.7, 1.8 and 1.10. Where a fact there still holds, this sheet says "agrees" and does not repeat it.

---

### A.1 Overlay or inline checkout

**1.1 What each one is.**
- Overlay: https://developer.paddle.com/concepts/sell/overlay-checkout
  - The overlay shows everything: the items list, the totals, and options to change what is on the checkout.
  - When the checkout completes, Paddle creates the subscription by itself.
  - It asks for email, country and, in some regions, a ZIP or postal code. In the one-page variant, card, PayPal, Apple Pay, Google Pay and local methods sit on the same screen.
- Inline: https://developer.paddle.com/concepts/sell/branded-integrated-inline-checkout
  - The Paddle frame collects only customer and payment details. Your page shows the items list, the totals and the controls for changing them.
  - Paddle lists what a compliant inline page must show:
    1. if recurring, how often it recurs and the renewal total;
    2. a description of what is being bought;
    3. subtotal, total tax and grand total, with the currency;
    4. the full frame, including its footer about Paddle, its terms of sale and its privacy policy;
    5. a link to your refund policy if it differs from Paddle's.
- https://developer.paddle.com/build/checkout/build-branded-inline-checkout: the inline frame "doesn't include a breakdown of items or totals". The tutorial draws its own table from Paddle.js event data: `data.items`, `data.totals` and `data.recurring_totals`. It advises a currency library, because currencies differ in decimal places.
- https://developer.paddle.com/paddle-js/methods/paddle-checkout-open (`frameInitialHeight`): the frame must be sized so the footer about Paddle as merchant of record stays visible. 450 px is recommended.

**1.2 Drawing our own summary next to inline.** https://developer.paddle.com/paddle-js/events
- Most checkout events carry a payload shaped like the transaction in the API, with `items[].product.name`, `price_name`, `billing_cycle`, `totals.total` and `recurring_totals.total`.
- `checkout.loaded` is sent once, when the checkout first loads (https://developer.paddle.com/paddle-js/events/checkout-loaded).
- `checkout.updated`: the docs word it two ways.
  - Its own page ties it to **our code** changing the checkout with `Paddle.Checkout.updateCheckout()` (https://developer.paddle.com/paddle-js/events/checkout-updated).
  - The `checkout.loaded` page says that for any later change, `checkout.updated` "is emitted instead".
- When the person edits their details in the frame, including the address, `checkout.customer.updated` is sent (https://developer.paddle.com/paddle-js/events/checkout-customer-updated).
- **Not settled by the docs:** which event carries new totals after the person changes country in the frame (see Unverified #3).
- Observed: both the inline tutorial and the starter kit redraw their summary from **every** event that has `data`, not from one named event.
- Paddle UI, released 2026-05-20 (https://developer.paddle.com/changelog/2026/paddle-ui), is a set of React components installed with the shadcn CLI, so you own the source. Two matter here:
  - `@paddle/inline-checkout`, "a complete, compliant inline checkout experience" with a live order summary (https://developer.paddle.com/sdks/components/inline-checkout);
  - `@paddle/checkout-summary`, the line items, tax and recurring breakdown (https://developer.paddle.com/sdks/components/checkout-summary).
  - Observed in `https://developer.paddle.com/r/inline-checkout.json`: it pulls in `@paddle/paddle-client`, `@paddle/checkout-summary` and the shadcn `card`.
  - Licence of Paddle UI: not stated on the pages I read (UNVERIFIED).

**1.3 Settings.** Source: the `Paddle.Checkout.open()` parameter table. https://developer.paddle.com/paddle-js/methods/paddle-checkout-open. The same settings can be set as defaults in `Paddle.Initialize({checkout:{settings}})`; see https://developer.paddle.com/paddle-js/methods/paddle-initialize.
- `displayMode`: `overlay` (default) or `inline`. Inline needs `frameTarget`.
- `variant`: `multi-page` (default), `one-page` or `express`.
  - `express` is a mobile-first variant that shows up to four one-click methods. It needs `displayMode: 'inline'`, and it ignores or rejects many other settings.
- `theme`: `light` (default) or `dark`. Inline uses the light and dark styles set on the account. Since 2026-10-26 the two modes have separate colours. The overlay uses only your brand colour (https://developer.paddle.com/changelog/2026/inline-checkout-light-dark-mode).
- `locale`: 19 languages, including `pt-BR`. There is **no Hindi**. If omitted, the browser's language is used.
- `allowLogout` (default true) is worded three ways:
  - the table: whether the person "can change their email";
  - the example on the same page: `false` hides "the option to change the customer";
  - https://developer.paddle.com/build/transactions/pass-transaction-checkout: `false` stops customers "changing their details".
  - Whether it locks the country is not stated.
- `showAddDiscounts` (default true): shows the discount-code field. It also needs "Allow buyers to add a discount code" turned on in the dashboard.
- `allowDiscountRemoval` (default true): whether the person can remove an applied discount.
- `showAddTaxId` (default true).
- `allowedPaymentMethods`: a list that includes `card`, `paypal`, `apple_pay`, `google_pay`, `upi`, `pix` and `saved_payment_methods`.
- `successUrl`: a URL to redirect to on completion. It must start with http(s).
- `frameTarget` (a class name), `frameInitialHeight`, and `frameStyle` (min-width at least 286 px without checkout padding, 312 px with).
- Top-level options besides `settings`:
  - `items` or `transactionId`;
  - `customer` (`email` or `id`, but not both; plus `address` and `business`);
  - `discountCode` or `discountId` (one of the two);
  - `customData`, which must be a JSON object with at least one key and is copied to the subscription;
  - `customerAuthToken` and `savedPaymentMethodId`;
  - `upsell`.

**1.4 Opening from a server-made transaction or from items.** Same page, plus https://developer.paddle.com/build/transactions/pass-transaction-checkout
- Pass either `items` (`priceId` and `quantity`) or `transactionId`. Paddle says to use `transactionId` "instead of an `items` array".
- Opening with items makes Paddle.js create a `draft` transaction by itself.
- Every automatically collected transaction carries `checkout.url`: your default payment link plus `?_ptxn=txn_…`. A page with Paddle.js on it opens that transaction by itself.
  - If the page also calls `Checkout.open()` on load, that call wins over the query parameter (https://developer.paddle.com/build/transactions/default-payment-link).
- To stop people editing items, mark the transaction `billed`.
- Recurring items on one checkout must share a billing interval, so monthly and yearly cannot be mixed.

**1.5 Changing country or address inside checkout.** https://developer.paddle.com/build/products/offer-localized-pricing ("Customer experience")
- Paddle guesses the country from the visitor's location. "If a customer changes the preselected country, Paddle gets localized prices for the country they selected."
- Order used: (1) the country price override, (2) automatic conversion into the local currency, (3) the base price.
- Checkout asks only for country, plus postal code or region where needed (https://developer.paddle.com/concepts/sell/supported-countries-locales). In the table, India (IN) needs a postal code; Brazil (BR) does not.
- Prefill rules (https://developer.paddle.com/build/checkout/prefill-checkout-properties): a country or address can be prefilled only together with an email or customer id. With customer id plus address id, "customers land on the payment screen". Payment details cannot be prefilled.
- Whether the person can still change the country after a prefill (with or without `allowLogout: false`) is not stated in the docs. UNVERIFIED.

**1.6 Mobile.**
- Express checkout is Paddle's mobile option (https://developer.paddle.com/concepts/sell/express-checkout).
  - It shows up to four one-click methods; more appear when email and country are prefilled (changelog 2026-10-06).
  - For Apple Pay one-click, our domain must be verified for Apple Pay.
- Without that verification, Apple Pay still works through a small popup from a Paddle.com domain (https://developer.paddle.com/concepts/payment-methods/apple-pay).
- How the overlay and inline frames themselves behave on small screens is not described in the Billing docs. The only "responsive" claim I found is on the Classic migration page. UNVERIFIED.

**1.7 Quantity.** https://developer.paddle.com/build/checkout/pass-update-checkout-items
- The overlay lets people change quantities and remove items, except the last one. There is no setting to turn that off.
- A price's `quantity` limits default to 1–100 (https://developer.paddle.com/api-reference/prices/create-price). Inference: setting min 1 and max 1 on our prices would stop quantity changes.

### A.2 Paddle.js v2

**2.1 Loading.** https://developer.paddle.com/paddle-js/about/include-paddlejs (agrees with study 1.1)
- Use a script tag pointing at `https://cdn.paddle.com/paddle/v2/paddle.js`, or `pnpm add @paddle/paddle-js` and call `initializePaddle()`.
- Paddle says to always load it from `cdn.paddle.com`.
- `@paddle/paddle-js`, observed with `npm view` and the tarball on 13 Dec:
  - v1.6.6, Apache-2.0, 94 kB unpacked, last modified 2026-11-04.
  - **Observed in `dist/index.esm.js`:** it injects a `<script src="https://cdn.paddle.com/paddle/v2/paddle.js">` at runtime (`injectScript`). So the npm wrapper still loads Paddle's code from the CDN; it does not bundle it. (Study 1.1 left this unchecked.)
- The live `paddle.js` reports version **2.13.1**; on 8 Dec it was 2.13.0. 58 kB.

**2.2 Initialise and sandbox.** Agrees with study 1.1.
- `Paddle.Initialize()` may be called once per page. `Paddle.Update()` changes `pwCustomer` or `eventCallback` afterwards.
- `Paddle.Environment.set('sandbox')` goes before any other call (https://developer.paddle.com/paddle-js/methods/paddle-environment-set). The wrapper takes `environment` as an option instead; observed in the starter kit.
- Client-side token: `^(test|live)_[a-zA-Z0-9]{27}$` (https://developer.paddle.com/paddle-js/about/client-side-tokens).

**2.3 Events.** https://developer.paddle.com/paddle-js/events lists 19:
- `checkout.closed`, `checkout.completed`, `checkout.customer.created`, `checkout.customer.removed`, `checkout.customer.updated`;
- `checkout.discount.applied`, `checkout.discount.removed`, `checkout.error`;
- `checkout.items.removed`, `checkout.items.updated`, `checkout.loaded`;
- `checkout.payment.dismissed` (Apple Pay only, added 2026-11-23), `checkout.payment.error`, `checkout.payment.failed`, `checkout.payment.initiated`, `checkout.payment.selected`;
- `checkout.updated`, `checkout.upsell.canceled`, `checkout.warning`.

Notes on these events:
- `checkout.error`: the data passed stops the checkout from opening at all.
- `checkout.warning`: the data has a problem (for example an invalid prefill) but the checkout still opens.
- `checkout.closed`: the close icon on an overlay, or `Paddle.Checkout.close()`.
- Paddle warns that new events may not follow the usual schema, so filter on `event.name`.

**2.4 What `checkout.completed` carries.** https://developer.paddle.com/paddle-js/events/checkout-completed
- It carries the checkout `id` (`che_`), `transaction_id` (`txn_`), `status`, `customer` (with `id`), `items`, `totals`, `recurring_totals`, `discount` (id and code), `custom_data`, `settings` and `payment`.
- **No subscription id.** The word "subscription" does not appear on the page (grep count 0).
- Meaning: for instant methods the payment was taken; for deferred methods it was authorised and is pending capture.
- `payment.method_details.type` uses snake_case in this one event.

**2.5 Retain and `pwCustomer`.**
- https://developer.paddle.com/paddle-js/methods/paddle-initialize: `pwCustomer.id` takes only a `ctm_` id. Retain loads only on live accounts. On sandbox you can initialise with Retain, but its features do not load.
- Observed in paddle.js 2.13.1: the loader still skips sandbox (`e!==o.SANDBOX&&…profitwellSnippetBase`) and injects `public.profitwell.com/js/profitwell.js?auth=paddletoken_…`. This agrees with study 1.1.

**2.6 Prefill and custom data.** See 1.3 and 1.5. `customData` sits on the transaction and is copied to the subscription when it is created (Checkout.open page).

**2.7 CSP and cookies.**
- Paddle's docs give no CSP guidance. A grep of llms-full.txt for "Content Security", "CSP", "frame-src" and "script-src" found nothing, and a web search found no Paddle page.
- Hosts observed in paddle.js 2.13.1:
  - live: `cdn.paddle.com`, `buy.paddle.com`, `create-checkout.paddle.com`, `api.paddle.com`, `public.profitwell.com`;
  - sandbox: `sandbox-cdn.paddle.com`, `sandbox-buy.paddle.com`, `sandbox-create-checkout.paddle.com`, `sandbox-api.paddle.com`.
  - These are hosts the file names, not a directive list from Paddle.
- GitHub `PaddleHQ/paddle-js-wrapper` issue #22, "Content-Security-Policy blocks access" (open, read with `gh` including its comments):
  - The first report is a COEP error (`NotSameOriginAfterDefaultedToSameOriginByCoep`).
  - In later comments, users post `frame-ancestors` report-only refusals when framing `buy.paddle.com`. A Paddle staff account takes part.
  - The last comment is a user who switched CSP to report-only on the checkout page.
  - No fix from Paddle is recorded in the thread.
- Cookies: paddle.js 2.13.1 contains no `document.cookie`, `localStorage` or `sessionStorage` strings (observed, count 0). What the `buy.paddle.com` frame stores was not inspected. Agrees with study 1.1.

### A.3 Transactions and customers made on our server

**3.1 `POST /transactions`.** https://developer.paddle.com/api-reference/transactions/create-transaction (permission `transaction.write`)
- Body fields: `items` (required), `customer_id`, `address_id`, `business_id`, `custom_data`, `currency_code`, `collection_mode` (default `automatic`), `discount_id` **or** an inline `discount` object, `billing_details`, `billing_period`, and `checkout.url`.
- There is **no inline address**. It takes `address_id`, so the address must be created first with `POST /customers/{customer_id}/addresses`, whose only required field is `country_code` (https://developer.paddle.com/api-reference/addresses/create-address).
- How a server-made transaction picks the override and currency: the price schema says override prices apply to "customers located in the listed countries". Neither transaction page says whether "located" means the `address_id` country or the IP. Inference: the address country (see Unverified #11).
- `PATCH /transactions/{id}` also takes `discount_id` or an inline `discount`, so the server can swap the discount on a `draft` or `ready` transaction (https://developer.paddle.com/api-reference/transactions/update-transaction). The docs do not say whether an open checkout picks up that change.
- Status: `ready` when it has `customer_id`, `address_id` and `items`; otherwise `draft`.
- `checkout.url` is returned for automatically collected transactions. Passing an approved domain as `checkout.url` overrides the default link.
- When an automatically collected transaction is `completed`, Paddle creates the subscription.
- Update (https://developer.paddle.com/api-reference/transactions/update-transaction):
  - `draft` and `ready` can be changed; `billed` and `completed` cannot.
  - The API can cancel `draft`, `ready`, `billed` and `past_due` transactions.
  - Items lists are replaced whole.
- **Inline `discount` object** (a non-catalog discount, made for one transaction): `type` (`flat`, `flat_per_seat` or `percentage`), `amount`, `recur`, `maximum_recurring_intervals`, `restrict_to`, `custom_data` and `description`.
  - A flat custom discount needs the transaction's `currency_code` (error `transaction_requires_currency_code_for_custom_discount`).

**3.2 How long a transaction stays openable; opening or paying it twice.**
- The docs name no expiry for `draft` or `ready` transactions. The error index (https://developer.paddle.com/errors) has no expiry code. Expiry is UNVERIFIED.
- Related error codes that exist: `transaction_not_ready_cannot_process_payment` ("Cannot process payment for non-ready transaction"), `transaction_status_must_be_ready` and `transaction_invalid_status_change`.
- What the person sees when a `completed` transaction is opened again: UNVERIFIED (inference: the not-ready error).

**3.3 Locking the email.**
- With `customer.id` (or a transaction that has `customer_id`) and `allowLogout: false`, the option to change the customer is hidden (Checkout.open page, example text). The table words this as "change their email".
- With a payment link, set `allowLogout: false` in the `Initialize` defaults. The pass-transaction-checkout page says this stops customers "changing their details".

**3.4 Customers.**
- `POST /customers` needs only `email`; `name`, `locale` and `custom_data` are optional (https://developer.paddle.com/api-reference/customers/create-customer).
- A duplicate email returns **409** `customer_already_exists`, whose detail names the existing id: "Customer email conflicts with existing customer ID ctm_…" (https://developer.paddle.com/errors/customers/customer_already_exists).
  - Emails are unique regardless of letter case, and archived customers count.
  - Paddle's fix: read the id from `detail`, or list with `email=…&status=active,archived`.
- When someone types an email at checkout that already belongs to a customer, Paddle reuses that customer (https://developer.paddle.com/build/customers/create-update-customers).

**3.5 Checkout recovery emails.** https://developer.paddle.com/build/checkout/checkout-recovery, https://developer.paddle.com/concepts/sell/checkout-recovery
- **On by default** for accounts that joined after 2 May 2025. The setup steps describe a "Checkout recovery" slider in the dashboard. The page shows turning it on; turning it off is not described (inference: the same slider).
- One email goes out 60 minutes after an abandoned checkout where an email was entered.
- An optional one-time percentage discount can be added to the email. Customers who have not given Paddle marketing consent get the email without the discount.
- **Transactions created with the API or dashboard and passed to checkout are not eligible.** Only transactions created by a checkout are.
- "Discounts can't be stacked": a code the person types replaces the recovery discount.

### A.4 Order of events after a successful payment

- https://developer.paddle.com/webhooks/about/how-webhooks-work ("a typical sequence"): `transaction.created` → `customer.created` → `address.created` → `business.created` → `transaction.paid` → `subscription.created` (if recurring) → `transaction.completed`.
  - `transaction.paid` is the earliest point at which capture is certain.
  - Delivery is at least once, and events can arrive out of order. Use `occurred_at` and dedupe on `event_id`.
- `transaction.paid` (https://developer.paddle.com/webhooks/transactions/transaction-paid): the transaction may not yet have a `subscription_id` or an invoice number.
- `transaction.completed` (https://developer.paddle.com/webhooks/transactions/transaction-completed): processing includes creating the subscription and **adding `subscription_id` to the transaction**. So `subscription_id` is present at `transaction.completed`.
- `subscription.created` (https://developer.paddle.com/webhooks/subscriptions/subscription-created): includes `transaction_id` (only this subscription event does). It is "typically" followed by `subscription.trialing` or `subscription.activated`.
- `subscription.activated` (https://developer.paddle.com/webhooks/subscriptions/subscription-activated): the status becomes `active`. It is not in the typical-sequence diagram.
- Latency:
  - "Transaction processing typically takes less than a second, so you'll rarely see transactions in the `paid` state" (https://developer.paddle.com/build/transactions/create-transaction). That is paid-to-completed inside Paddle.
  - Webhook delivery latency is not stated. UNVERIFIED.
- Provisioning guide (https://developer.paddle.com/build/subscriptions/provision-access-webhooks): grant access on `subscription.created`, then follow `subscription.updated`. Treat `trialing` like `active`.
- Starter kit, `PaddleHQ/paddle-nextjs-starter-kit` (Apache-2.0, last pushed 2026-12-11), observed in code:
  - `src/components/checkout/checkout-contents.tsx`:
    - inline, `one-page`, `theme: 'dark'`, items passed in the browser (`priceId` from the URL);
    - prefills the signed-in email, with `allowLogout: !userEmail`;
    - `successUrl: /checkout/success`;
    - calls `updateItems` throttled to 1 s.
  - `src/app/checkout/success/page.tsx`: a static "Payment successful" page with a button. It **does not wait for or check the webhook**.
  - `process-webhook.ts` stores `subscription.created`/`updated` and `customer.created`/`updated`. It links a user to a Paddle customer **by email** (`get-customer-id.ts`), not by `customData`.

### A.5 Discounts and country prices

**5.1 Discount fields.** https://developer.paddle.com/api-reference/discounts/create-discount
- `type` (`percentage`, `flat` or `flat_per_seat`), `amount` (a percentage from 0.01 to 100), `description` (never shown to customers).
- `enabled_for_checkout` (default true), `code` (up to 32 letters and digits, not case-sensitive).
- `mode`: `standard` or `custom`. Custom discounts are non-catalog and are not listed or shown in the dashboard.
- `recur`, and `maximum_recurring_intervals` (`null` means forever; the maximum is 999 per the error `discount_maximum_recurring_intervals_greater_than_maximum`).
- `usage_limit`, `restrict_to`, `expires_at`, `custom_data`, `discount_group_id`.
- **The create-discount body has no country, region or location field.** I grepped the API page and the guide for country, region and location; the only hit is the guide line below.

**5.2 Rules.** https://developer.paddle.com/build/products/offer-discounts-promotions-coupons
- **Recurring count:** with no trial, "a recurring discount set for 4 billing periods applies to the initial transaction and the next 3 renewals".
  - So `maximum_recurring_intervals: 12` on a monthly price covers the first payment plus 11 renewals, which is 12 months.
  - `1` on a yearly price covers the first year only. A one-time discount (`recur: false`) also covers only the first payment.
- With a trial, the discount starts after the trial.
- Redemption counts when a transaction completes. Renewals do not count.
- `restrict_to` takes **product or price ids only**. The guide's example uses include "only annual plans, or specific regional price points". The discount then applies only to the restricted item.
- `usage_limit` is a total, not per customer. It is checked against `times_used` when the discount is applied, and `times_used` rises only on completion. So several open checkouts can all pass and go over the limit ("can be redeemed more times than its usage limit allows").
- Expired or used-up discounts cannot be redeemed on checkouts, but can still be applied when updating subscriptions.
- `enabled_for_checkout: false`: Paddle makes no code, and the discount can be applied only by passing its `id` to the checkout or transaction.
- Flat discounts work only on transactions in the same currency. Percentage discounts have no currency.
- Only one discount per checkout (no stacking; checkout-recovery page). Open with `discountCode` or `discountId`, not both (error `transaction_cannot_provide_both_discount_code_and_id`).
- Non-catalog discounts can be applied only directly to a transaction; customers cannot add them at checkout.

**5.3 Can a discount differ by country?**
- No field restricts or varies a discount by country (5.1).
- Country prices are `unit_price_overrides[]` (`country_codes` plus `unit_price`) **inside one price entity** (https://developer.paddle.com/build/products/offer-localized-pricing).
- Inference: because `restrict_to` points at a price id, and an override belongs to that same price id, `restrict_to` cannot single out the override for India or Brazil. Separate price entities for India and Brazil would be an option, but the docs do not say Paddle picks between price entities by country; the override mechanism is how it picks by country.
- The only documented ways to set a discount by country are therefore our own code:
  - the server picks `discount_id`, or an inline `discount`, when it creates the transaction;
  - or the browser passes `discountId` to `Checkout.open()` or `updateCheckout()`;
  - in both cases from a country we already know.
- **Which override applies:** Paddle uses the customer country. At checkout the starting guess comes from geolocation, and a change of country re-prices (1.5).
  - Inference: a prefilled address (or `address_id`) sets the starting country. Not stated (Unverified #11).
  - Whether a server-made transaction with `address_id` lets the person change country is UNVERIFIED.
- Locking items by marking the transaction `billed` also blocks discounts: "You can't apply a discount to a transaction that's already been billed" (discounts guide).
- **Does a server-applied discount survive a country change in checkout?** Not stated. UNVERIFIED. Percentage discounts have no currency, so the currency rule in 5.2 would not remove one (inference).
- **Swapping the discount after a country change:** `Paddle.Checkout.updateCheckout({items, discountId|discountCode, customer, customData})` can swap or remove the discount on an open checkout (https://developer.paddle.com/paddle-js/methods/paddle-checkout-updatecheckout). It sends `checkout.updated`.
  - The signal for "the person changed country" would be `checkout.customer.updated`. Whether its payload carries the new country code is not documented in the prose (schema not checked field by field).
  - Whether `updateCheckout` works on a checkout opened by `transactionId` is not stated. UNVERIFIED.
  - Note: with `allowDiscountRemoval` left true, the person can remove whatever discount we set.

### A.6 Price preview

- `POST /pricing-preview` (https://developer.paddle.com/api-reference/pricing-preview/preview-prices, permission `transaction.read`):
  - Location comes from one of: `customer_ip_address`; `address` (`country_code` required, `postal_code` optional); or `customer_id` / `address_id` / `business_id`.
  - It also takes `discount_id` and `currency_code`.
  - Each line returns `formatted_unit_totals` and `formatted_totals`, which include the currency symbol. Tax is calculated only if a location is given.
  - Agrees with study 1.2.
- `Paddle.PricePreview()` (https://developer.paddle.com/paddle-js/methods/paddle-pricepreview): the same body in camelCase. With no location, it uses the visitor's IP.
- Rate limits (https://developer.paddle.com/api-reference/about/rate-limiting):
  - most operations 240 requests per minute per IP; preview operations 1,000 per minute per IP;
  - over the limit returns `429`, with a 60-second block;
  - browser-side `PricePreview()` and `TransactionPreview()` are not rate limited.
  - Agrees with study 1.2.

### A.7 Sandbox and live

All from https://developer.paddle.com/sdks/sandbox unless noted.
- Two separate accounts, with separate keys, tokens, notification destinations, products, prices and customers. Using a key against the other environment returns `forbidden`.
- The API key contains `_sdbx`. The client token starts with `test_`. API base URLs are `sandbox-api.paddle.com` and `api.paddle.com`.
- Test cards (any name, any future expiry):
  - `4242 4242 4242 4242`: works, no 3DS
  - `4000 0038 0000 0446`: works, with 3DS
  - `4000 0000 0000 0002`: declined
  - `4000 0027 6000 3184`: works first, declines later
  - `4000 0566 5566 5556`: Visa debit
- Differences from live:
  - no website approval needed, and the default payment link may be any domain;
  - a "Test Mode" watermark on checkout;
  - webhooks get 3 attempts in total over about 2 minutes (live: up to 60 over about 2 days);
  - refunds are auto-approved every 10 minutes;
  - no payouts.
- **Emails on sandbox go only to addresses on the account's own domain.** Others, including any gmail.com or hotmail.com address, are forwarded to the account's main email.
- Retain on sandbox:
  - Cancellation Flows work, tested through the customer portal (since 2026-09-25, https://developer.paddle.com/changelog/2026/cancellation-flows-sandbox).
  - Payment Recovery and Term Optimization work on live only.
  - Flows launched with `Paddle.Retain.initCancellationFlow()` work on live only.
- Default payment link (https://developer.paddle.com/build/transactions/default-payment-link):
  - it is required, and you "can't create transactions without it";
  - it must be a page on an approved website that includes Paddle.js;
  - Paddle's emails use it for payment-method updates;
  - it can be set by API (2026-10-20 account settings API).
  - Agrees with study 1.1.

### A.8 2026 changelog items about checkout, Paddle.js, discounts and the portal

Source: https://developer.paddle.com/llms/changelog.txt. I read the full entry pages only for paddle-ui, inline-checkout-light-dark-mode, cancellation-flows-sandbox, express-checkout-ordering and checkouts-report. Every other line rests on the one-line index summary.
- 2026-01-09: Cancellation Flows in the customer portal.
- 2026-01-19: preview rate limit of 1,000 per minute per IP (in study).
- 2026-04-27: express checkout for Apple Pay. **Not in study.**
- 2026-05-20: Paddle UI React components, including inline checkout and checkout summary. **Not in study.**
- 2026-06-16: checkout domains API (in study).
- 2026-06-17: UPI one-time and recurring in INR (study 1.7).
- 2026-06-23: checkouts report, conversion per checkout session, filterable by customer country. **Not in study.**
- 2026-06-25: Google Pay in express checkout. **Not in study.**
- 2026-09-03: Pix Automático (study 1.7).
- 2026-09-25: Cancellation Flows on sandbox. **Not in study.**
- 2026-09-28: `view_subscription` portal link (in study).
- 2026-10-06: express checkout shows up to four one-click methods when prefilled. **Not in study.**
- 2026-10-20: account settings API (in study).
- 2026-10-26: separate light and dark colours for inline and hosted checkout; overlay keeps the brand colour (in study).
- 2026-11-23: `checkout.payment.dismissed` (in study).
- 2026-11-25: multiple cancellation flows (in study).
- 2026-12-11 (new since 8 Dec): the Paddle MCP server is listed in the MCP registries. Not checkout-related.
- No 2026 index line mentions discounts. This rests on the index summaries only.

---

### A.9 Disagrees with study.md (8 Dec)

1. **paddle.js version.** The study says 2.13.0. The live file today is **2.13.1**. The Retain loader and sandbox skip are unchanged.
2. **Sandbox webhook retries.** The study (8.4) says "3 retries in about 2 minutes". The sandbox page today says "3 attempts in total". That is 3 tries, not 1 plus 3.
3. **npm wrapper.** The study left open whether it fetches the CDN script. Observed today: it does, by injecting a script tag. This adds to the study rather than contradicting it.
4. **Changelog (study 1.10).** These are omissions, not contradictions. The study left out express checkout (04-27, 06-25, 10-06), Paddle UI (05-20), the checkouts report (06-23) and Cancellation Flows on sandbox (09-25).

Re-checked today and still agreeing:
- the client-token regex;
- `Environment.set` wording;
- the `Initialize` Retain wording;
- the 240 and 1,000 per minute limits with the 60 s block;
- "don't recommend … a country selector";
- the BRL 4.00 and INR 60.00 minimums, and the CLP and PEN currencies;
- refunds: `pending_approval`, auto-approval at 400 USD or less, sandbox every ten minutes, one pending adjustment at a time;
- Retain needs Paddle.js "installed and verified as installed on a public page";
- the default payment link rules;
- the test cards;
- "Retain: Cancellation Flows only" on sandbox;
- hosted checkout. Its `.md` pages now return 404, but the HTML pages (with a trailing slash) still contain "requires additional approval to use on live accounts", "sellers@paddle.com" and "Mac or iOS apps only".

**Not re-checked today**, so the study's 8 Dec reading stands unconfirmed:
- the paddle.com help-centre domain-verification page (review time and required legal pages);
- the Paddle refund policy;
- the `profitwell.js` contents;
- `price.tax_mode` and its 2025 changelog page;
- the API permissions and authentication pages;
- the merchant-of-record page (`saas`);
- balance currencies;
- chargebacks;
- the quoted lines in study 1.10.

### A.10 Unverified

Each item says what would settle it.

1. Can the country be changed in a checkout opened with `customer.id` plus `address.id` (or a `ready` transaction with `address_id`) and `allowLogout: false`? The three wordings of `allowLogout` (email / customer / "details") do not settle it. Settle with a sandbox test: open it that way and look for a country control.
2. Does a discount set by the server (`discount_id` on the transaction, or `discountId` in `open()`) stay after the person changes country in the frame? Settle with a sandbox test on a price that has IN and BR overrides.
3. After a country change in the frame, which event is sent: `checkout.customer.updated`, `checkout.updated` (the `checkout.loaded` page's wording), or both? Does it carry the new totals and the country code? Settle by logging every event in sandbox.
4. Does `Paddle.Checkout.updateCheckout()` work on a checkout opened with `transactionId`? Settle with a sandbox test.
5. How long a `draft` or `ready` transaction stays openable, and what the person sees when opening a `completed` one again. Settle with a sandbox test; no expiry or error is documented.
6. Webhook delivery latency after payment. Not documented; only "less than a second" for paid-to-completed processing is.
7. How the overlay and inline frames behave on phones (full screen? scrolling?). Not documented for Billing.
8. CSP directives Paddle requires. Not documented; only the hosts observed in paddle.js are known.
9. Paddle UI licence. Not stated on the component pages.
10. What the `buy.paddle.com` frame stores in cookies or storage. Not inspected.
11. For a server-made transaction, is the override and currency picked from the `address_id` country or from the payer's IP? Settle by creating a sandbox transaction with an IN address from a non-IN IP and reading its totals.
12. Does an open checkout show a discount swapped on the server with `PATCH /transactions`? Settle with a sandbox test.

# Part B. Managing a paid plan
As of 13 Dec 2026. Docs only: no sign-in, no Paddle account touched. Builds on `docs/research/2026-12-08-billing/study.md` (1.4 to 1.7, 1.10) and `sandbox-checks.md`.

**How it was read.** Every source below was read on 13 Dec 2026.
- **[raw]**: the page's own Markdown (`<url>.md`) or HTML, downloaded with curl. Text in quotation marks comes only from these.
- **[para]**: read through a summarising fetch tool. A paraphrase, not a quote.
- **[search]**: an excerpt returned by Paddle's own docs-search endpoint (`paddle-docs-retrieval.kapa-paddle.workers.dev`), used where the `.md` route returned 404 but the page exists.

Our plans for scale: Builder $29/mo or $290/yr, Pro $49/mo or $490/yr.

---

### B.1 Plan changes

**1.1 The call.** https://developer.paddle.com/api-reference/subscriptions/update-subscription [raw]
- `PATCH /subscriptions/{subscription_id}`. Send the full item list: "If you omit items, they're removed from the subscription."
- `proration_billing_mode` is required when items or `next_billed_at` change.
- "When an update results in an immediate charge, responses may take longer than usual while a payment attempt is processed."
- "You can't update a subscription that's `past_due`, except to remove a scheduled change by setting `scheduled_change` to `null`."
- `on_payment_failure`:
  - `prevent_change` (default): "In case of payment failure, prevent the change to the subscription from applying."
  - `apply_change`: "apply the change and update the subscription."

**1.2 The five billing modes.** https://developer.paddle.com/concepts/subscriptions/proration [para; same wording on the update page, raw]

| Mode | Prorated? | When billed |
|---|---|---|
| `prorated_immediately` | yes | now |
| `prorated_next_billing_period` | yes | next renewal |
| `full_immediately` | no, full price | now |
| `full_next_billing_period` | no, full price | next renewal |
| `do_not_bill` | no | never |

Proration is worked out "to the minute". This was already in study.md.

**1.3 Preview before confirming.** https://developer.paddle.com/api-reference/subscriptions/preview-subscription-update [raw]
- The call is `PATCH /subscriptions/{subscription_id}/preview`, not POST. It takes the same body as the update and needs `subscription.read` only.
- It returns `immediate_transaction`, `next_transaction`, `recurring_transaction_details` and `update_summary`.
- `update_summary.result.action` is `credit` or `charge`. "Where the total of any credit adjustments is greater than the total charge, the result is a prorated credit; otherwise, the result is a prorated charge."
- `update_summary.credit`: "Paddle creates adjustments against existing transactions when prorating."
- A `past_due` subscription can't be previewed either, except to remove a scheduled change.
- Paddle UI (2026-05-20, see 9) ships "Plan change preview" and "Plan change breakdown" React components built on this.

**1.4 Monthly to yearly.** https://developer.paddle.com/build/subscriptions/replace-products-prices-upgrade-downgrade [raw]
- Allowed. Swap every recurring price for its yearly price: "Recurring items on subscription must have the same billing interval."
- For a frequency change, only `prorated_immediately`, `full_immediately` and `do_not_bill` are allowed. The two next-period modes are not, so **a frequency change can't be billed at renewal**.
- How the period resets is shown only in the page's example, not stated as a rule:
  - Before: monthly, `current_billing_period` 2023-03-16 to 2023-04-16.
  - After: yearly, `starts_at` still 2023-03-16, `ends_at` and `next_billed_at` 2024-03-16.
  - The example's change was made minutes after the subscription started, so it can't tell "the period restarts on the day of the change" apart from "the period keeps its old start".
  - Not stated anywhere I read; a sandbox run would settle it.

**1.5 Changing at the next renewal.**
- `scheduled_change` supports only `cancel`, `pause` and `resume` (get-subscription, update-subscription [raw]).
- On update, `scheduled_change` can only be set to `null`: "Use the pause subscription, cancel subscription, and resume subscription operations to create scheduled changes."
- There is no documented "swap items at renewal" action. The next-period modes defer the **billing**. Whether the items themselves change now or at renewal is not stated (see Unverified U1).
- The portal's own plan change (4.4) applies decreases "at the end of the current billing period" [para]. The docs don't say how that shows on the subscription.

**1.6 When a change is refused.**

| Case | Rule | Source |
|---|---|---|
| `past_due` | No update and no preview, except removing a scheduled change. Cancel still works (3.1). | update and preview pages [raw] |
| Within 30 minutes of the next billing date | "You can't make changes to a subscription if the next billing period is within 30 minutes, or the subscription status is `past_due`." | replace page and change-billing-dates page [raw] |
| Within 30 minutes of the next billing date (cancel or pause) | "You can't cancel or pause a subscription within 30 minutes of its next billing date." | cancel and pause guides [raw] |
| Scheduled cancel or pause present | Items can change, but only with `full_immediately`, `prorated_immediately` or `do_not_bill`; otherwise error `subscription_invalid_billing_mode_for_scheduled_change`. | changelog/2025/update-subscriptions-scheduled-change [raw] |
| Scheduled cancel or pause present (conflicting page) | "You can't update items on a subscription when it has a pending scheduled change." Still on the page today. | provision-access-webhooks [raw] |
| `trialing` | Only `items` and `next_billed_at` can change, and only with `do_not_bill`: "proration doesn't apply". | build/trials/update-trials [raw] |
| `paused` | Can only be canceled immediately. Resuming is its own call (3.4). | cancel API [raw] |
| UPI or Pix Automático payer | Immediate modes fail (1.8). | payment-method pages [raw] |
| Rate limit | "up to 20 chargeable updates to a subscription per hour, with a maximum of 100 per 24-hour period". From study.md; not re-read today. | rate-limiting page |

**1.7 What a downgrade does with the money.**
- Sources: https://developer.paddle.com/build/customers/get-customer-credit-balances and https://developer.paddle.com/changelog/2024/proration-improvements [raw].
- A prorated downgrade puts negative line items on the change's transaction. "In cases where negative line items on a transaction completely pay a transaction, the remaining amount is added to a customer credit balance for future transactions."
- The amount shows as `details.totals.credit_to_balance`, and on the invoice.
- "Paddle automatically uses credit balances to pay for future transactions."
- One balance per currency; it can be spent only in that currency.
- "You can't add to a credit balance yourself." It is read with `GET /customers/{customer_id}/credit-balances`.
- **No page says the leftover is refunded to the card.** Nothing I read says what happens to a credit balance when the subscription is canceled.
- Wording differs between pages:
  - The preview page's `update_summary.credit` still says "Paddle creates adjustments against existing transactions when prorating".
  - The 2024 changelog says proration moved from adjustments to negative line items.
  - Both are current pages.
- With `do_not_bill` or a `full_*` mode, no proration credit is worked out.
- The portal's own downgrade: "no proration and no credit" [para].

**1.8 India (UPI) and Brazil (Pix Automático) payers.**
- Sources: https://developer.paddle.com/concepts/payment-methods/upi and https://developer.paddle.com/concepts/payment-methods/pix [raw].
- A mandate "can't make immediate, unscheduled charges". Plan changes should use a next-period mode. "Immediate proration modes attempt a charge that's considered outside of the mandate, so the payment fails."
- UPI:
  - A downgrade works by itself.
  - An upgrade makes the next renewal fail. The subscription goes `past_due` until the customer authorises a new mandate through update-payment-method.
  - Limit: "For subscriptions, the maximum is 15,000 `INR` per renewal." UPI is not offered when a recurring checkout totals more than that.
  - Renewals take at least 24 hours (a pre-debit notice comes first).
- Pix:
  - Any change in amount makes the next renewal fail until a new mandate exists.
  - Mandates are capped at 1.5 times the non-discounted renewal price.
  - Renewals take up to 7 days. After 3 retries over 3 days, the subscription goes `past_due` on day 7.
- Both: one-off charges against the subscription return `payment_declined`.
- Inference, not stated:
  - A monthly-to-yearly switch allows only immediate modes or `do_not_bill` (1.4), so a UPI or Pix payer can't be charged at the moment of the switch.
  - $290/yr at today's rates is well over INR 15,000. The exchange rate was not checked, so treat this as approximate: yearly Builder and Pro would likely not be offered UPI.

### B.2 Trials

- **2.1 A trial belongs to a price.** "Whether a subscription has a trial is determined by whether the prices on the subscription have a trial period."
  - `trial_period` has `interval`, `frequency`, `requires_payment_method` (default `true`) and `unit_price` (null means free).
  - Sources: build/trials/create-trial and update-subscription [raw].
- **2.2 Three kinds.** https://developer.paddle.com/concepts/subscriptions/trials [raw]
  - Card-required free trial.
  - Paid trial: "A real charge is made at signup". Live since 2026-06-11.
  - Cardless: "Cardless trials are always free". It is started by creating a transaction through the API, not by checkout.
  - Cardless trials are "in public early access" (create-trial [raw]).
- **2.3 At trial end.** "When the `next_billed_at` date elapses, Paddle charges the payment method on file and the subscription changes to `active`." (extend-activate-change-date-trials [raw])
  - Cardless trial with no card: "Paddle automatically cancels the subscription. Cardless trials can't be paused" (build/trials/cardless-trials [search]; the `.md` route returned 404).
  - Paddle emails a Trial End Reminder at least 7 days before the end, and none for trials of 7 days or less (8.2).
- **2.4 Managing a trial.**
  - Extend or shorten it by changing `next_billed_at`, which must be at least 30 minutes from now.
  - `POST /subscriptions/{id}/activate` bills now and moves the billing dates to the activation time. Automatic collection only.
  - Changes during a trial aren't prorated (`do_not_bill`), paid trials included.
  - Sources: activate-subscription, update-trials [raw]; changelog/2026/paid-trials [raw].
- **2.5 Events.** Create-trial lists `subscription.created` and `transaction.completed` to listen to [raw]. The subscription starts as `trialing`. No trial-specific event (such as "trial ending") was named in what I read.
- **2.6 A trial for only some people.** Not documented as a feature. Inference: because a trial belongs to a price, the usual way would be a second price with `trial_period`, passed to checkout only for the chosen people. Marked as inference.
- **2.7 South Korea.** Customers in Korea must consent to keep paying when a trial or introductory discount ends.
  - `consent_requirements[].status: pending` means "Subscription is canceled on next renewal."
  - Visible through the API since 2026-03-19 (changelog/2026/subscription-consent-requirements [raw]). Elsewhere the array is empty.
- **2.8 Refund rights after a trial.** EU/EEA/CH/UK: "If a Subscription includes a free trial period, then, as soon as that free trial period ends, you will again have a period of 14 calendar days to exercise your right to withdraw." (refund policy 2.2.2 [raw])

### B.3 Cancel and resume

**3.1 Cancel.** https://developer.paddle.com/api-reference/subscriptions/cancel-subscription [raw]
- `POST /subscriptions/{id}/cancel`. `effective_from` is `next_billing_period` (the default) or `immediately`.
- Default: a `scheduled_change` (`action: cancel`) is created, `next_billed_at` becomes `null`, and the status stays `active` until `effective_at`, then becomes `canceled`.
- "Paused subscriptions can only be canceled immediately."
- "You can cancel subscriptions that are `past_due`. If you cancel at the end of the billing period, the `status` remains `past_due` until the end of the current billing period." Retries go on meanwhile (cancel guide [raw]).
- Changes or one-off charges set to bill next period "are automatically forgiven" on cancel (cancel guide [raw]).
- Unpaid transactions are canceled for automatically-collected subscriptions.

**3.2 Undoing a scheduled cancel.**
- `PATCH /subscriptions/{id}` with `scheduled_change: null`. It is the only change allowed on that field, and it is allowed even when `past_due` (update page [raw]).
- Paddle emails the customer "Subscription will no longer be canceled" (8.1).

**3.3 After cancel.**
- "You can't reinstate a canceled subscription." "Create a new subscription for customers who have canceled if they want to return." (cancel API and guide [raw])
- So a return means a new checkout.

**3.4 Pause and resume.** pause and resume API pages, pause guide [raw]
- Pause: by default at the end of the period. `resume_at` is optional (open-ended if left out).
- "pause isn't supported by the customer portal". Customers can't pause themselves there, so it needs our own screen or the dashboard.
- A paused subscription creates no transactions.
- Resume, `on_resume`:
  - `start_new_billing_period` (default): bills the full amount now; the period starts on the resume date.
  - `continue_existing_billing_period`: no charge if resumed before the old period ends, an error after. Not allowed for subscriptions that were `past_due` when paused.
- Pausing a `past_due` subscription cancels its unpaid renewal transactions.
- "You can't resume a `canceled` subscription."
- Cancellation Flows can offer a pause as the "stay" offer (multiple-cancellation-flows changelog [raw]).

### B.4 Customer portal

**4.1 What it does.** concepts/sell/customer-portal and create-customer-portal-session [raw]
- Customers can see past payments and download PDF invoices, update payment methods (including expired ones), see and manage subscriptions (canceled ones are listed too), and cancel.
- The session API also lists "Revise details on completed transactions".
- "Available in over 17 languages". Included by default, nothing to turn on.
- "don't embed the customer portal in an iframe."
- Customers sign in with an emailed magic link. Authenticated links skip that.

**4.2 Session links.** `POST /customers/{customer_id}/portal-sessions`, with up to 25 `subscription_ids`. Needs `customer_portal_session.write`.
- It returns `urls.general.overview`, plus `cancel_subscription`, `update_subscription_payment_method` and `view_subscription` for each subscription (view since 2026-09-28).
- Tokens "are unique and impossible to guess, restricted to a particular customer, and automatically expire" (integrate-customer-portal [raw]). **No lifetime is stated.**
- "Customer portal sessions are temporary and shouldn't be cached."

**4.3 `management_urls` on the subscription.**
- Fields `update_payment_method` (null for manual collection), `cancel`, and `view_subscription` (never null).
- get-subscription [raw]: "Authenticated links are only returned when your API key has Customer portal session (Write) permission."
- cancel and update-payment guides [raw]: the pregenerated link means "customers need to log in to the portal using their email address". See Disagreements D5.
- "subscription management URLs include a temporary `token` parameter. Don't store these URLs — they expire. The `management_urls` object isn't returned in events for this reason, too."

**4.4 Plan change in the portal.** https://developer.paddle.com/build/subscriptions/customer-portal-upgrades-downgrades/ [para for the page, search excerpt raw]
- **Early access, by waitlist.** It needs "product collections", which can only be made through the API during early access: up to 10 base products and 50 addons.
- Customers can switch base plan, add-ons, quantities, and "Switch billing period, for example from monthly to annual".
- How changes are applied, compared on the recurring total:
  - Increase: now, with a prorated charge.
  - Same total: now, with no charge.
  - Decrease: at the end of the current billing period, "with no proration or credit" [search].
  - In a trial: applied now, nothing charged.
- The link to use is `view_subscription`.
- The docs don't say how a deferred decrease shows on the subscription, or which webhooks fire.

**4.5 Cancel in the portal.**
- The portal opens the default cancellation flow (concepts page [raw]).
- New accounts get a "starter flow" as the default (changelog 2026-11-25 [raw]). Flows work in the portal at no extra cost (2026-01-09) and on sandbox (2026-09-25).
- Portal cancel of an `active` subscription is scheduled for the end of the period. "Subscriptions that are `past_due` or `paused` are canceled immediately." (cancel guide [raw])
- **A person can cancel without going through us**: from the portal, from the cancel link in every Paddle subscription email, or "via Paddle.net" (refund policy 3.1.3 [raw]). We learn of it only through `subscription.updated` (with `scheduled_change`) and later `subscription.canceled`.

**4.6 Limits and branding.**
- Collections and min/max quantities limit what plan changes the portal offers (4.4).
- I found no setting that turns off portal cancel. Cancel must be offered "For compliance".
- I found nothing on portal branding.

### B.5 Failed payments and dunning

- **5.1 Status.** A failed automatic payment sets `past_due`, and `subscription.past_due` fires.
  - On recovery, the status goes back to `active` and `subscription.updated` fires. "If recovery attempts are exhausted, the subscription is paused or canceled, depending on your settings."
  - Source: webhooks/subscriptions/subscription-past-due [raw].
  - Paddle's own advice for `past_due`: keep full access and show a banner with a link to the portal (provision-access [raw]).
- **5.2 Retries on live.**
  - Without Retain set up: "retried up to seven times over a 30-day window before they're canceled" (configure-payment-recovery-dunning [raw]; changelog/2025/default-dunning-payment-recovery [raw]).
  - "No payment retries occur on sandbox accounts."
- **5.3 With Payment Recovery (Retain).**
  - Adds up to 4 recovery emails (about days 1, 3, 5 and 7), in-app prompts, SMS, and Tactical Retries.
  - Lets us choose the number of days and pause-or-cancel at the end.
  - Needs Paddle.js "installed and verified" on a public page. Live only: "you can't integrate or test with sandbox accounts."
  - Emails "look like they come from you".
  - Retain is described as included "at no extra cost" by Paddle marketing pages [search results; not a docs page].
  - After recovery: "The next billing date stays the same, and it renews as normal." (concepts/retain/payment-recovery-dunning [raw])
- **5.4 Is a payment-failed email sent without Payment Recovery?**
  - Not stated outright.
  - The dunning changelog lists "Optimized payment recovery emails" among what you get **by turning on** Payment Recovery.
  - The help page names the email "Retain Subscription Payment Failed": "Retain notifies the buyer" [raw].
  - So it is strong but indirect evidence that no failure email goes out by default.
- **5.5 Updating the card.**
  - `GET /subscriptions/{id}/update-payment-method-transaction` (needs `transaction.write`): returns the latest `past_due` transaction, or a zero-amount one when `active`.
  - Open it with its `checkout.url` or `Paddle.Checkout.open({ transactionId })`. It needs a default payment link on an approved domain.
  - On a `past_due` subscription, the checkout charges the overdue amount. The status becomes `active` "once all past due transactions for it are paid".
  - The portal's `update_subscription_payment_method` link does the same without our UI.
  - Sources: update-payment-details guide and API page [raw].
- **5.6 3DS / SCA.** The card page says only that customers "are asked to authenticate a purchase using 3D Secure 2". I found nothing about re-authentication on renewals or about emails for it.

### B.6 Refunds

- **6.1 Who issues a refund.**
  - We do, in the dashboard or with `POST /adjustments` (`action: refund`, `type: full` or `partial` with `items`). Needs `adjustment.write`.
  - Only `completed` transactions can be refunded.
  - Partial refunds can set `tax_mode` `internal` (amounts include tax) or `external` (amounts exclude tax).
  - Source: create-adjustment, create-transaction-adjustments [raw].
- **6.2 Approval on live.**
  - Most refunds are `pending_approval`, then `approved` or `rejected`, and `adjustment.updated` fires.
  - Auto-approved when: the account is verified and active, the amount is at most 400 USD or equivalent, it is below our balance, and the payment was not by bank transfer.
  - Sandbox approves every ten minutes.
  - Only one pending adjustment per transaction at a time.
  - An approved refund goes to the original payment method; it "may take a few days to process."
- **6.3 Does a refund cancel the subscription?** No docs page says so either way (re-checked today with Paddle's docs search). This is still the open question in sandbox-checks Check 2.
- **6.4 Paddle's buyer refund policy** (https://www.paddle.com/legal/refund-policy, dated 31 March 2026 [raw]):
  - 7.1: "Paddle may, at its sole discretion, issue a refund if a request is submitted within 14 days of your Transaction date." A request in time "does not guarantee a refund".
  - EU/EEA/CH/UK: a 14-day withdrawal right for one-off purchases and "the first payment under a Subscription contract", not later renewals, with these exceptions:
    - After a free trial ends, a new 14 days (2.2.2).
    - "If you completed a Transaction in the UK and have an annual Subscription, you will have a new period of 14 calendar days ... starting the day the Subscription auto-renews for another year." (2.2.3)
  - 1.6: "If you receive a refund in accordance with this Policy, access to the relevant Product will cease."
  - 3.5: a buyer may cancel any time; the cancel takes effect at the end of the billing period.
  - The policy doesn't say whether Paddle refunds without asking the seller. It says requests are reviewed "case-by-case" by Paddle.
- **6.5 Chargebacks.**
  - Paddle creates `chargeback_warning` or `chargeback` adjustments (the amount is refunded) and `chargeback_reverse` if Paddle wins. "The Paddle team contests chargebacks for you."
  - There is a `chargeback_fee` in payout totals.
  - Policy 6.2: access "may be temporarily suspended while the matter is reviewed."
- **6.6 What the customer gets.**
  - A credit note PDF is emailed automatically.
  - `GET /adjustments/{id}/credit-note` returns a link that "expires after an hour".
  - Emails "Transaction Refund - Full/Partial", subject "Refund from Company Name" (8.1).

### B.7 Tax, VAT and invoices

- **7.1 Merchant of record.** Paddle is the seller and handles sales tax "for all countries and currencies" (supported-currencies [raw]).
- **7.2 Tax-inclusive or exclusive.**
  - Price `tax_mode`: `account_setting` (default), `external` (excludes tax), `internal` (includes tax), `location` ("inclusive or exclusive of tax, depending on the country of the transaction").
  - Account default `default_tax_mode`: `exclusive`, `inclusive` or `location`, readable and settable through `GET`/`PATCH /settings/tax` (since 2026-10-20).
  - Sources: create-price, get-tax-settings [raw].
- **7.3 Business tax ID at checkout.**
  - Paddle.js shows an "Add Tax Number" option by default: `showAddTaxId` / `data-show-add-tax-id`, default `true`. It asks for the tax number, business details and full address (changelog/2023/hide-tax-number-option-paddlejs [para]).
  - `Paddle.Checkout.open({ customer: { business: { taxIdentifier } } })` can prefill it (paddle-checkout-open [search]).
  - A valid number added after purchase through `POST /transactions/{id}/revise` makes Paddle "automatically create an adjustment to refund any tax where applicable" [search].
  - The help page lists, for example, Germany and France as "B2C" only, and UK, Japan, Switzerland and Canadian provinces as "B2B & B2C". For the latter, "B2B customers are responsible for reclaiming indirect tax back on their tax returns." (which-countries-does-paddle-charge-sales-tax-or-vat-for, updated 1 Aug 2025 [para]).
  - The exact reverse-charge mechanics aren't on any Paddle page I read.
- **7.4 India and Brazil.**
  - Same help page: India 18% GST, "B2C" [para]. Brazil is not listed.
  - No Paddle page I read covers GSTIN handling or Brazilian tax.
  - UPI and Pix limits are in 1.8.
- **7.5 Invoices and receipts.**
  - "Paddle automatically sends customers an email receipt when a transaction is completed ... Email receipts include a PDF invoice" (revise-transaction-customer-details [search]).
  - `GET /transactions/{id}/invoice` returns a PDF link:
    - For automatic collection, available once `completed`; it "lets your customer know that payment was taken successfully".
    - Not available for zero-value transactions.
    - The link "expires after an hour".
    - Needs `transaction.read`. Source: get-transaction-invoice [raw].
  - Customers can also download invoices in the portal.
- **7.6 Currencies.**
  - 35 payment currencies are listed, including USD, EUR, GBP, INR (min. charge 60.00), BRL (4.00), CLP and PEN (added 2026-03-04).
  - Balance currencies: USD, EUR, GBP, AUD, CAD.
  - `GET /currencies` returns the list. Source: supported-currencies [raw].

### B.8 Emails Paddle sends to the customer

Source: https://www.paddle.com/help/manage/your-customers/which-emails-will-customers-receive-on-paddle-billing [raw HTML]

**8.1 Listed emails.**

| Event | Email (detail-section name) | Subject |
|---|---|---|
| Any paid transaction completed (first payment and each renewal) | Transaction Receipt | "Payment confirmed" |
| Subscription created | Subscription Confirmation | "Subscription confirmed" |
| Items changed and the overall price changed | Subscription Updated | "Subscription updated" |
| Billing date changed | Subscription Billing Date Changed | |
| Cancel scheduled | Subscription Scheduled to Cancel | |
| Canceled | Subscription Canceled | |
| Scheduled cancel removed | Subscription Will No Longer Be Canceled | |
| Pause scheduled, paused, resumed | Subscription Scheduled To Pause / Paused / Resumed | |
| New payment method saved | Subscription Payment Method Saved | "Payment method saved" |
| Refund | Transaction Refund - Full / Partial | "Refund from Company Name" |
| Credit | Transaction Credit - Full / Partial | |
| Payment failed | Retain Subscription Payment Failed: 4 subjects, from "Your 💳 payment for Company Name failed" to "Final notice" | |
| Trial started | Free / Paid Trial Confirmation | |
| Checkout abandoned | Checkout Recovery With / Without Discount: "available on Paddle Billing at no additional cost" | |
| Invoices (manual collection) | Four invoice emails | |

**8.2 Enhanced Billing Notifications.**
- Trial End Reminder: "at least 7 days before their trial ends"; not sent for trials of 7 days or less.
- Discount Period End Reminder: at least 7 days before.
- Auto-Renewal Reminder: "only ... in locations where it's required by law, and only for subscriptions of 6 months or longer (i.e. 180 days or longer)", sent "either 7 days or 30 days before". Yearly plans qualify where the law applies; monthly plans never get it.

**8.3 Other facts.**
- Emails go out in 16 checkout languages.
- Every Paddle subscription email carries portal links to update the card and to cancel (portal concept, cancel guide [raw]).
- Not found: a card-expiring email; any setting to turn Paddle's emails off.
- In sandbox, emails go only to addresses on the account's domain (study.md 6.2; not re-read).

### B.9 2026 changelog items for this slice

Source: https://developer.paddle.com/llms/changelog.txt and each entry [raw].

| Date | Change |
|---|---|
| 2026-01-08 | `grand_total_tax`: tax actually charged after credits (matters when a credit balance pays part of a renewal). |
| 2026-01-09 | Cancellation Flows in the customer portal, at no extra cost. Also opened from the cancel links in Paddle emails. |
| 2026-02-17 | Adjustment webhooks carry `tax_rates_used`. |
| 2026-03-19 | `consent_requirements` on subscriptions (South Korea). `subscription.updated` also fires when consent is created or granted. |
| 2026-05-20 | **Paddle UI**: shadcn/ui React components, including subscription status card, payment card, status alert, plan change preview, plan change breakdown and billing interval toggle. The source is copied into the project. |
| 2026-06-11 | Paid trials. |
| 2026-06-30 | Subscription history API, `GET /subscriptions/{id}/history`: who changed what and from where (customer, dashboard, API). Recorded from 29 June 2026. |
| 2026-09-22 | Subscriptions reports filter by scheduled change. |
| 2026-09-25 | Cancellation Flows work on sandbox, through the portal; `Paddle.Retain.initCancellationFlow()` is still live only. Payment Recovery is still live only. |
| 2026-09-28 | `view_subscription` portal link. |
| 2026-10-20 | Account settings API, including tax mode. |
| 2026-11-09 | Cancellation flow sessions report. |
| 2026-11-25 | Multiple cancellation flows, `cancellationFlowId`; new accounts get a default starter flow. |
| 2026-12-01 | Payment attempts report: why each payment failed. |
| 2026-12-11 | Paddle MCP server in public MCP registries (no billing effect). |

Also seen in the update-subscription reference, not in the changelog: price `allowances` (usage credit per period), marked "early access". Prices with allowances "can't use prorated billing modes when they change".

No 2026 entry changes proration rules, dunning retries or refund approval.

---

### B.10 Disagrees with study.md / sandbox-checks.md

- **D1. Study 1.4 / 4.4, preview method.** Study says `PATCH .../preview`, which is correct. This research task's brief said `POST /subscriptions/{id}/preview`; the docs say PATCH.
- **D2. Study 4.2, the scheduled-change conflict is still live.** provision-access-webhooks still says items can't be updated with a pending scheduled change. The 2025 changelog says they can, with immediate or `do_not_bill` modes. Both pages are unchanged today.
- **D3. Study 1.4 has no 30-minute cancel/pause rule.** Today's cancel and pause guides say you can't cancel or pause within 30 minutes of the next billing date. Study recorded the 30-minute rule only for item changes.
- **D4. Study 1.5 / portal and pause.** The pause guide says "pause isn't supported by the customer portal". provision-access says the portal lets customers "pause or cancel". Docs disagree with each other; study recorded neither.
- **D5. Study 5.3, `management_urls`.** Study says they are authenticated when the key has portal-session write permission (get-subscription, still true). The cancel and update-payment guides say the pregenerated link needs the customer to log in by email. Docs disagree; the difference is probably the key permission, but no page says so.
- **D6. Study 5.4, portal plan changes.** Study left the status "beyond early access" unconfirmed. Today:
  - Still early access, by waitlist.
  - The `.md` route 404s, but the HTML page loads.
  - New detail: decreases apply at period end "with no proration or credit"; billing-period switch is included; collections are created by API only.
- **D7. Study 6.3, payment-failed email "unresolved".** It is still not explicit, but stronger now. The dunning changelog lists recovery emails among what you get by turning on Payment Recovery, and the help page says Retain sends the failure email. The leaning is "no failure email by default"; not proven.
- **D8. Study 6.2, email names.** Study used the names from the page's summary list (Price Changed, Pause Request, Cancel Request, Scheduled Change Canceled). The same page's detail sections, read raw today, use other names: Subscription Updated, Scheduled To Pause, Scheduled to Cancel, Will No Longer Be Canceled. This is an inconsistency inside Paddle's page, not a change since 8 Dec. "6 months" and "180 days" both appear on the page.
- **D9. Study 7.7, refund policy.** It misses two clauses of the same 31 March 2026 policy:
  - A new 14-day withdrawal period after a free trial ends.
  - UK annual subscriptions get a new 14 days at each yearly renewal.
- **D10. Study 1.10, the 2026 changelog list.** It misses these entries: 01-08 `grand_total_tax`, 01-09 Cancellation Flows in the portal, 03-19 consent requirements, 05-20 Paddle UI, 09-25 Cancellation Flows on sandbox, the starter flow in the 11-25 entry, and 12-11 MCP registries.
- **D11. Study 6.1 vs today, Retain on sandbox.** Study says Retain can't be tested in sandbox. Since 2026-09-25, Cancellation Flows can, through the portal. Payment Recovery still can't.
- **D12. Study 7.2, currencies.** "30+" is right. The table lists 35 payment currencies today.
- **sandbox-checks.md table.**
  - The refund-approval row is re-confirmed: "automatically approves all refunds every ten minutes".
  - The "full refund cancels the subscription?" row is re-confirmed: no docs page says so.
  - The other four rows were **not re-checked today**: signature tolerance, retry counts, `billing_period` on first payment, notification logs.

### B.11 Unverified

- **U1. Next-period modes.** When `prorated_next_billing_period` / `full_next_billing_period` is used for a downgrade, do the items (and `subscription.items[].price`) change now or at renewal? The UPI and Pix pages say the change "applies ... at the next renewal instead of charging immediately", which is ambiguous between billing and items. A third-party forum (RevenueCat community) says items change at once; not a Paddle source. This bears directly on mid-month plan limits. Only a sandbox run would tell.
- **U2. Portal deferred downgrade.** How the portal's end-of-period decrease shows on the subscription (a field? a scheduled change?), and which webhooks fire. Not documented.
- **U3. Monthly to yearly.** Whether the new yearly period starts on the day of the switch or keeps the old start. Only an example exists (1.4).
- **U4. Refund and cancel.** Whether a refund (full or partial) cancels the subscription. No docs statement; sandbox Check 2 is open.
- **U5. Credit balance at cancel.** What happens to a customer credit balance when the subscription is canceled, and whether it is ever paid out.
- **U6. Payment-failed email.** Whether any failure email is sent without Payment Recovery turned on (D7).
- **U7. Expiring cards and 3DS.** A card-expiring email, and 3DS/SCA re-authentication on renewal (emails or flow). Not found.
- **U8. Turning emails off.** Whether any Paddle customer email can be turned off by the seller. Not found.
- **U9. Portal token lifetime.** Only "temporary" or "automatically expire" is stated. Invoice and credit-note PDF links are stated: one hour.
- **U10. Portal branding and limits.** Portal branding options, and any way to hide portal actions (beyond product collections). Not found.
- **U11. Reverse charge.** Exact reverse-charge behaviour for EU B2B with a valid VAT ID. Only Paddle.js `showAddTaxId` and third-party seller help pages describe tax being removed.
- **U12. India and Brazil tax.** GSTIN handling for Indian businesses, and Brazil tax. Not on any Paddle page I read.
- **U13. Refunds without us.** Whether Paddle issues buyer refunds without the seller's agreement. The policy says Paddle decides "case-by-case"; it doesn't say whether the seller is asked.
- **U14. Retain cost.** "At no extra cost" comes from Paddle marketing pages, not a docs or pricing page I read.
- **U15. UPI and yearly.** Yearly plans exceeding UPI's INR 15,000 renewal cap is my arithmetic at an unchecked exchange rate.
- **U16. Failed charge at the end of a card-required trial.** Not read. Presumably the normal `past_due` path; not confirmed.
- **Pages that would not load as Markdown.** `build/subscriptions/customer-portal-upgrades-downgrades.md` and `build/trials/cardless-trials.md` returned 404; they were read through the HTML page or docs-search excerpts instead.

# Part C. Read by this session (13 and 14 Dec 2026)

### C.1 Prices shown to consumers in the EU and the UK

- EU Directive 98/6/EC (price indication) defines the selling price as "the final price … including VAT and all other taxes", for products a trader offers a consumer; member states may leave out products supplied in the course of a service. https://eur-lex.europa.eu/eli/dir/1998/6/oj/eng, read 13 Dec 2026.
- The UK's Price Marking Order 2004 (SI 2004/102) defines the selling price the same way, including VAT. https://www.legislation.gov.uk/uksi/2004/102/note/made/data.pdf, read 13 Dec 2026 (its explanatory note).
- UNVERIFIED: whether either applies to a software subscription advertised on a pricing page (the directive allows member states to leave services out), and how the Consumer Rights Directive's "total price inclusive of taxes" before a distance contract applies. Read by Claude, not a lawyer. Paddle's checkout shows the total with tax before payment (A.1.1); the question is the pricing page and the in-app plan picker.
- Paddle's side: a price's `tax_mode` can be `location`, "inclusive or exclusive of tax, depending on the country of the transaction" (B.7.2).

### C.2 Our own records it touches

- Register 25 Nov (4a): "plus tax where it applies" on every card. Register 11 Dec, 2: US dollars on the pricing page until checkout brings each country's price.
- Register 12 Dec, 5: founding members get 40% off the first year at the full price, 20% where the local price is already about half (India, Brazil); "Checkout picks which of the two applies."
- Register 4 Dec, 6: people who give a price talk get 3 months of Builder free, then the founding discount for the rest of the first year.
- Register 19 Nov (question 6): when a renewal fails, Paddle is set to pause, not cancel, at the end of its retries, so a returning person resumes; Paddle sends the payment emails with Retain's recovery on, and Builtiz sends only "posts on hold". Amended 8 Dec, 8: the full plan lasts 7 days, then only X posts wait; the person is told at once. The 8 Dec hand-over (`docs/research/2026-12-08-billing/handover.md`, section 1) instead says Builtiz sends its own "Your payment didn't go through". The two records differ on who sends the payment-failed email.
- Register 27 Nov: a Free plan, no trial; paid plans start at once with the 14-day full refund.

### C.3 India and Brazil arithmetic (estimates)

- UPI's renewal cap is INR 15,000 (B.1.8). At about INR 85 to the US dollar (rate not checked), half of Builder's $290 a year is about INR 12,300, under the cap, and half of Pro's $490 a year is about INR 20,800, over it. The real INR prices are the overrides in Paddle's catalog, not these. Estimate.

### C.4 Three Paddle facts found by the independent review (read 13 Dec 2026, raw `.md` pages)

- **A subscription's discount can be changed.** `PATCH /subscriptions/{id}` takes `discount: { id, effective_from }` (`id` a `dsc_` id, so a catalog discount, not an inline one) or `null` to remove it; the subscription answers `discount.starts_at`, `ends_at` ("the date of the last billing period where this discount applies") and `type` (`recurring` or `one-off`). https://developer.paddle.com/api-reference/subscriptions/update-subscription. How `maximum_recurring_intervals` is counted after a discount is changed on a running subscription, or after a monthly subscription moves to yearly with its discount, is not stated: UNVERIFIED (a sandbox check, `brief.md` section 6). Discounts are counted in billing periods (A.5.2), so a 12-period discount carried onto a yearly price could in principle run 12 years.
- **Without Payment Recovery, a subscription whose retries run out is canceled**; choosing pause or cancel is a Retain setting: "When all payment recovery attempts are exhausted, Paddle Retain can automatically pause or cancel subscriptions for you. You can choose whether subscriptions should pause or cancel." https://developer.paddle.com/build/retain/configure-payment-recovery-dunning (with B.5.2: "retried up to seven times over a 30-day window before they're canceled").
- **Payment Recovery's emails are written by Paddle:** "You can preview messages, but we handle the content for you." Same page.
- Anyone with the public client-side token can open a checkout with any `items` and any `discountId` (A.1.3, A.5.2: a discount with `enabled_for_checkout: false` still applies when its id is passed), and `updateCheckout` swaps items, discount and custom data (A.5.3). So what a subscription was paid with must be checked on the server, not assumed from the transaction Builtiz made.

### C.5 Getting the first charge right by country (read 13 Dec 2026, raw `.md` pages, for question 1)

- **`checkout.customer.updated` carries the country.** "Emitted when customer information is updated … This includes business and address information." Its payload schema has `customer.address.country_code`, "Two-letter ISO 3166 country code". https://developer.paddle.com/paddle-js/events/checkout-customer-updated. VERIFIED in the schema; not yet seen in a sandbox.
- **`updateCheckout()` takes a discount.** "Use `Paddle.Checkout.updateCheckout()` to dynamically update the items list, discount, and customer information for an open checkout", with `discountId` or `discountCode`, and the full items list each time. https://developer.paddle.com/paddle-js/methods/paddle-checkout-updatecheckout. VERIFIED. Not stated: whether Pay is held while an update is on its way, and whether it works on a checkout opened by `transactionId` (A.10, 4). UNVERIFIED.
- **No country lock.** The prefill guide, `Paddle.Checkout.open()` and `updateCheckout()` let Builtiz fill in the country only with an email or customer id ("You can't prefill only a country or address"), and with everything filled in "customers land on a screen where all they need to do is enter their payment details". None names a setting that stops the person changing the country. https://developer.paddle.com/build/checkout/prefill-checkout-properties. Whether the country can be changed after a prefill: UNVERIFIED (A.10, 1).
- **Country prices re-price inside checkout.** "When opening a checkout, Paddle uses geolocation to estimate where a customer is buying from. If a customer changes the preselected country, Paddle gets localized prices for the country they selected." Order: the country price override, then automatic conversion, then the base price. https://developer.paddle.com/build/products/offer-localized-pricing. VERIFIED for a checkout opened with prices; for a server-made transaction with an `address_id`, UNVERIFIED (A.10, 11).
- **Arithmetic (ours, for the 13 Dec options; superseded by C.6):** founding prices at 60% of the list would have been $17.40 and $174 (Builder), $29.40 and $294 (Pro). A single 40% discount on India's half price would give 30% of the list price.

### C.6 The founding offer the founder chose (14 Dec 2026), worked out

- **Answer 1:** 25% off the first 3 months, the same everywhere; yearly gets the same value. Monthly: Builder $21.75 for 3 payments, then $29; Pro $36.75, then $49. Yearly: 3 x 25% x $29 = $21.75 off $290, which is 7.5%: $268.25; Pro 3 x 25% x $49 = $36.75 off $490, also 7.5%: $453.25. Because both are percentages, Paddle applies them to whatever country price it picks (A.1.5, A.5.2), so the first charge is what checkout showed in every country.
- **At Paddle:** two discounts, 25% with `maximum_recurring_intervals: 3` (restricted to the two monthly prices) and 7.5% with `maximum_recurring_intervals: 1` (the two yearly prices) (A.5.1, A.5.2). Paddle ends each by billing periods; no swap or correction by Builtiz.
- **The months left** after a move to yearly or a return inside the 3 months: 2.5% of a yearly price for each month left (one month at 25% of a monthly price is 2.5% of the yearly price, since the yearly price is 10 monthly prices). How Paddle counts a discount after an item change, and whether a replaced discount applies to the immediate charge, is UNVERIFIED (C.4; `brief.md` section 6, check 6).

