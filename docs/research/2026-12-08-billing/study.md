# Billing: facts sheet

As of 8 Dec 2026. Facts only, each with its source, the date read and a quoted line; no recommendations (those are in `handover.md` and `questions.md`). Read by three research passes on 8 Dec 2026 with curl, the vendors' `.md` doc pages and a browser where a page needed one. A page that would not load is named, never filled from memory. "Observed" marks something seen in a file or a registry, not stated in the docs.

Section 1 is Paddle Billing (the provider in use, on its sandbox). Section 2 is Dodo Payments (the fallback), with the same points, so the provider stays behind one small interface. Section 3 is how 12 products handle pricing pages, checkout, limits, billing settings, cancel, refunds and emails. Each provider's acceptable-use review is kept out of this repo (`docs/public-repo.md`) and was sent to the coordinator.


## 1. Paddle Billing

### 1.1 Paddle.js v2 (checkout in the browser)

**1.1 Loading.** https://developer.paddle.com/paddle-js/about/include-paddlejs (read 8 Dec 2026)
- Script tag: `<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>`.
- "Always load Paddle.js directly from `https://cdn.paddle.com/`. This makes sure that you're running with the latest security and feature updates from Paddle."
- The npm option is `@paddle/paddle-js` with `initializePaddle()`. https://developer.paddle.com/sdks/libraries/paddle-js-wrapper (read 8 Dec 2026): "The Paddle.js wrapper (`@paddle/paddle-js`) is a typed ES-module wrapper around Paddle.js." npm (observed with `npm view`, 8 Dec 2026): v1.6.6, Apache-2.0, 94 kB unpacked. I did not check whether the wrapper fetches the CDN script at runtime.
- "You should include and initialize Paddle.js on pages where you open a pricing page or a checkout."

**1.2 Cookies, localStorage and Retain.**
- The docs say nothing about cookies or browser storage. I searched llms-full.txt (1.3 MB, the whole doc set) for "cookie", "localStorage" and "sessionStorage" on 8 Dec 2026 and found no hits.
- Observed in the live file `https://cdn.paddle.com/paddle/v2/paddle.js` (version string `2.13.0`, 58 kB, fetched 8 Dec 2026): no `document.cookie`, `localStorage` or `sessionStorage` strings. The file names these hosts: `buy.paddle.com` (the checkout iframe), `create-checkout.paddle.com`, `api.paddle.com`, `cdn.paddle.com` and `https://public.profitwell.com/js/profitwell.js`.
- Observed in the same file: the Retain loader is called at the end of `Initialize` (`...N.set(t),...,Lt()`), and it checks `if(e!==o.SANDBOX&&...profitwellSnippetBase)`. So on a live (non-sandbox) initialisation that has a token, it injects `<script src="https://public.profitwell.com/js/profitwell.js?auth=paddletoken_<token>">` and calls `profitwell("start", {user_id | user_email})`.
- Observed in `profitwell.js` (52 kB, fetched 8 Dec 2026): no cookie or storage strings either. It calls `retain-api.profitwell.com`, `api.profitwell-events.com` and `retain-widgets(-api).paddle.com`.
- The checkout itself runs in an iframe on `buy.paddle.com`. I did not inspect what that frame stores.
- On turning Retain off: https://developer.paddle.com/paddle-js/methods/paddle-initialize (read 8 Dec 2026) says "Use to initialize Paddle.js and Retain. This is required." and "Paddle Retain is only loaded for live accounts." `pwCustomer`: "Pass an empty object if you don't have a logged-in customer." The page has no documented option to stop Retain loading on live.
- Retain needs Paddle.js on a public page. https://developer.paddle.com/build/retain/configure-payment-recovery-dunning (read 8 Dec 2026): "Paddle.js must be installed and verified as installed on a public page on your site." The include page says the same: "Initialize Paddle.js on a public-facing marketing page that Retain can redirect to, like your homepage or pricing page."
- **Design impact:** this conflicts with the rule that the public site loads nothing from third-party domains (see 6.3).

**1.3 Initialise and sandbox.**
- https://developer.paddle.com/paddle-js/methods/paddle-initialize (read 8 Dec 2026): "You can only call `Paddle.Initialize()` once on a page. You'll get an error if you try to call it more than once. Use `Paddle.Update()` to update `pwCustomer` or pass an updated `eventCallback`."
- https://developer.paddle.com/paddle-js/methods/paddle-environment-set (read 8 Dec 2026): "Only used to set the sandbox environment. If not present, Paddle uses the production environment." and "You should call this method before calling any other Paddle.js methods, ideally just before your `Paddle.Initialize()` call."

**1.4 Client-side tokens.** https://developer.paddle.com/paddle-js/about/client-side-tokens (read 8 Dec 2026)
- "They're limited to opening checkouts, previewing prices, and previewing transactions."
- "They're safe to publish and expose in your code."
- Format: `^(test|live)_[a-zA-Z0-9]{27}$`. Sandbox tokens contain `test_` and live tokens contain `live_`.
- "Never use API keys with Paddle.js."

**1.5 Overlay or inline.**
- https://developer.paddle.com/concepts/sell/overlay-checkout (read 8 Dec 2026): "Overlay checkout is the quickest way to integrate Paddle... Turn any element into a checkout link."
- https://developer.paddle.com/concepts/sell/branded-integrated-inline-checkout (read 8 Dec 2026): "You display information about items and totals, letting Paddle take care of capturing customer and payment details."
- https://developer.paddle.com/paddle-js/methods/paddle-checkout-open (read 8 Dec 2026): `displayMode` defaults to `overlay`. Inline "Requires `settings.frameTarget`." Also: "For compliance, the inline checkout frame must be sized so that the footer message is visible."

**1.6 Prefill and custom data.** Same `paddle-checkout-open` page.
- `customer`: "If passed, must include either `email` or `id`." `customer.id`: "Use if you know the customer, like if they're authenticated and making a change to their subscription. You must pass either `id` or `email`, but not both."
- `customData`: "Passed data is held against the related transaction. If a transaction is for recurring items, custom data is copied to the related subscription when created. Must be valid JSON and contain at least one key."
- Other options: `settings.allowLogout` (lets the person change the customer), `discountId` / `discountCode`, `settings.successUrl` ("URL to redirect to on checkout completion").

**1.7 Success and close: what to trust.**
- https://developer.paddle.com/paddle-js/events/checkout-completed (read 8 Dec 2026): emitted when "payment was taken successfully" for instant methods, or "payment was authorized and is pending capture" for deferred methods.
- https://developer.paddle.com/paddle-js/events/checkout-closed (read 8 Dec 2026): "the customer clicked the close icon on an overlay checkout, or you called `Paddle.Checkout.close()`".
- https://developer.paddle.com/build/subscriptions/provision-access-webhooks (read 8 Dec 2026): "Use webhooks to keep your app in sync with Paddle, then decide what access to grant based on subscription state." "On `subscription.created`, save the `customer_id` against your user and grant access."
- https://developer.paddle.com/webhooks/about/how-webhooks-work (read 8 Dec 2026): "For a subscription, `transaction.paid` is the earliest point at which you can be sure payment has been captured."

**1.8 Opening checkout without JavaScript (hosted checkout, payment links).**
- Hosted checkout (search passage from https://developer.paddle.com/get-started/how-paddle-works/digital-products/, read 8 Dec 2026): "Hosted checkout is fully hosted by Paddle, for Mac or iOS apps only."
- https://developer.paddle.com/concepts/sell/hosted-checkout-mobile-apps/ (HTML, read 8 Dec 2026): "Hosted checkout is the quickest way to let mobile app users make purchases outside your app."
- https://developer.paddle.com/paddle-js/about/hosted-checkout/ (HTML, read 8 Dec 2026): "Hosted checkout requires additional approval to use on live accounts. Read the docs to see how it works, then email sellers@paddle.com to request access... You can test it on sandbox in the meantime."
- https://developer.paddle.com/build/transactions/default-payment-link (read 8 Dec 2026):
  - "You must set your default payment link to start selling with Paddle. You can't create transactions without it."
  - "Your default payment link should be a page for an approved website that includes Paddle.js... it automatically opens a checkout for the transaction when the query parameter is present" (`?_ptxn=txn_...`).
  - It is also used for payment-method updates: "It's included automatically in emails sent by Paddle to customers."
- https://developer.paddle.com/sdks/sandbox (read 8 Dec 2026): default payment link in sandbox is "Any domain, no approval needed"; in live, "Verified, approved domain."
- https://www.paddle.com/help/start/account-verification/what-is-domain-verification (read 8 Dec 2026):
  - "all customers using Paddle need to successfully complete website domain review for any domain or subdomain from which they wish to launch a Paddle checkout"
  - "you will only be allowed to sell through the domain(s) that have been approved... subdomain... approved separately."
  - The site must show "Terms and Conditions, Refund Policy, and Privacy Policy (these must be clearly accessible via navigation on your website)", "Pricing details or a pricing page", and be on HTTPS.
  - Review time: "We automatically approve most domain submissions... manual review... estimated 5-7 business days."
- Checkout domains API, added 2026-06-16: https://developer.paddle.com/changelog/2026/checkout-domains-api (read 8 Dec 2026) — "list and inspect the domains approved to serve Paddle Checkout".

### 1.2 Price preview

- `Paddle.PricePreview()`: https://developer.paddle.com/paddle-js/methods/paddle-pricepreview (read 8 Dec 2026)
  - "Accepts the same request body as the preview prices operation... except fields must be formatted as `camelCase`."
  - "When location information is omitted, Paddle.js automatically detects visitor location using their IP address and returns localized prices."
  - It authenticates with the client-side token (see 1.4).
- `POST /pricing-preview`: https://developer.paddle.com/api-reference/pricing-preview/preview-prices (read 8 Dec 2026)
  - "You can provide one of: `customer_ip_address`: Paddle fetches location using the IP address... `address`: Paddle uses the country and ZIP code... `customer_id`, `address_id`, `business_id`: ... Typically used for logged-in customers."
  - "Each line item includes `formatted_unit_totals` and `formatted_totals` objects that return totals formatted for the country or region you're working with, including the currency symbol."
- Auth for the server call: https://developer.paddle.com/api-reference/about/permissions (read 8 Dec 2026) — Pricing preview needs `transaction.read` on an API key. https://developer.paddle.com/api-reference/about/authentication (read 8 Dec 2026): "The API uses Bearer authentication."
- Tax-inclusive or exclusive display: `price.tax_mode` is `account_setting` | `external` ("exclusive of tax") | `internal` ("inclusive of tax") | `location` ("inclusive or exclusive of tax, depending on the country of the transaction"). Source: the preview-prices page. `location` was added in 2025: https://developer.paddle.com/changelog/2025/automatic-tax-inclusive-exclusive-prices (read 8 Dec 2026).
- Pricing-page guide: https://developer.paddle.com/build/checkout/build-pricing-page (read 8 Dec 2026): "We don't recommend including a country selector in real implementations."
- Rate limits: https://developer.paddle.com/api-reference/about/rate-limiting (read 8 Dec 2026)
  - Platform limit: "up to 240 requests per minute" per IP, then a 60-second block.
  - Preview endpoints: "up to 1,000 requests per minute".
  - "You can get localized prices client-side using `Paddle.PricePreview()`... without being rate limited."
  - The preview limit was added 2026-01-19: https://developer.paddle.com/changelog/2026/rate-limits-preview-prices-transactions (read 8 Dec 2026): "Requests from the `Paddle.PricePreview()`... originate from the client IP address."
- **Design impact (my inference, not a Paddle statement):** a server-side preview at build time or on the API keeps the static site free of Paddle.js. The visitor's country then comes from our server, either the request IP passed as `customer_ip_address` or an `address.country_code`.

### 1.3 Webhooks

**3.1 Events relevant here.**
Sources: the event index at https://developer.paddle.com/llms/webhooks.txt and the per-event pages under `https://developer.paddle.com/webhooks/<group>/<event>` (read 8 Dec 2026).
- `subscription.`: activated, canceled, created, imported, past_due, paused, resumed, trialing, updated.
- `transaction.`: billed, canceled, completed, created, paid, past_due, payment_failed, ready, revised, updated.
- `adjustment.`: created, updated.
- `customer.`: created, imported, updated.
- `payment_method.`: saved, deleted.
- There is no `subscription.renewed` event; "subscription renewed" is only a simulator scenario.
- https://developer.paddle.com/build/subscriptions/provision-access-webhooks (read 8 Dec 2026): "You don't need to listen for separate events for renewals, upgrades or downgrades, or status changes. `subscription.updated` covers them all."

**3.2 Payload.** https://developer.paddle.com/webhooks/about/how-webhooks-work (read 8 Dec 2026)
- Top-level fields: `event_id` ("Use this to deduplicate"), `event_type`, `occurred_at`, `notification_id`, `data`.
- No environment field is documented in the payload.

**3.3 Delivery.** Same page.
- "Paddle guarantees at-least-once delivery. If your server doesn't respond with `200` within five seconds, Paddle retries."
- "Because events can arrive out of order, use `occurred_at`."

**3.4 Answer and retries.** https://developer.paddle.com/webhooks/about/respond-to-webhooks (read 8 Dec 2026)
- "Returns `200` within five seconds" and "respond before doing any internal processing."
- "We can't guarantee the order of delivery for webhooks."
- Retries: "For sandbox accounts, we make 3 attempts in total, all within about two minutes. For live accounts, we make up to 60 attempts in total over about two days." The live wait is "`60 × n^1.1` seconds".
- After the last attempt the notification is `failed`. It can be replayed with "replay a notification operation".

**3.5 IP allowlist.** Same page.
- Sandbox: 34.194.127.46, 54.234.237.108, 3.208.120.145, 44.226.236.210, 44.241.183.62, 100.20.172.113.
- Live: 34.232.58.13, 34.195.105.136, 34.237.3.244, 35.155.119.135, 52.11.166.252, 34.212.5.7.
- "match `Paddle` as the user agent string" for WAF rules.
- `GET /ips`: https://developer.paddle.com/api-reference/ip-addresses/get-ip-addresses (read 8 Dec 2026): "Returns Paddle IP addresses. You can add these IP addresses to your allowlist. IP addresses returned are for the environment that you're making the request in." The response is `data.ipv4_cidrs`.

**3.6 Signature.** https://developer.paddle.com/webhooks/about/signature-verification (read 8 Dec 2026)
- Header example: `ts=1671552777;h1=eb4d0dc8...`.
- "Paddle creates a signature by first concatenating the timestamp (`ts`) with the body of the request, joined with a colon (`:`)."
- "Paddle generates signatures using... HMAC with SHA256 and a secret key."
- "Don't transform or process the raw body of the request."
- "Our SDKs have a default tolerance of five seconds between the timestamp and the current time."
- "Signatures contain at least one `h1`... During secret rotation, more than one `h1` is returned."
- Note: the docs' own manual Node sample rejects any header with more than two parts (`if (parts.length !== 2)`). That contradicts the multiple-`h1` statement above.
- Each destination has its own secret key, `endpoint_secret_key` in the format `pdl_ntfset_...`.

**3.7 Per-destination settings.** https://developer.paddle.com/webhooks/about/notification-destinations (read 8 Dec 2026)
- Each destination has its own `subscribed_events`, `api_version`, `include_sensitive_fields` and `traffic_source`.
- `traffic_source`: "Whether this destination receives real platform events, simulation events, or both." Values seen: `all` and `simulation` (simulator page), and `platform` (llms-full.txt: "`traffic_source` to `platform` in the API request").

**3.8 Simulator.** https://developer.paddle.com/webhooks/simulator/test-webhooks (read 8 Dec 2026)
- "send test webhooks for single events or predefined scenarios without triggering real transactions."
- "Only destinations with the Usage type (`traffic_source`) of Platform and simulation (`all`) or Simulation (`simulation`) work with webhook simulator."
- Scenarios include subscription created / renewed / paused / resumed / canceled, and scenarios can be configured, e.g. "Payment fails when renewing".
- "You can verify signatures for simulated events."

**3.9 Telling sandbox from live.** https://developer.paddle.com/sdks/sandbox (read 8 Dec 2026)
- "Sandbox and live accounts have the same features and APIs but separate datasets, credentials, and dashboards. API keys, client-side tokens, notification destinations... aren't shared."
- So a sandbox event differs by its destination secret key and its source IP list (3.5), not by a documented payload field.

### 1.4 Subscriptions

**4.1 Statuses.** https://developer.paddle.com/api-reference/subscriptions/get-subscription (read 8 Dec 2026)
- `active`, `canceled`, `past_due`, `paused`, `trialing`.
- `past_due`: "Automatically set by Paddle when payment fails for an automatically-collected transaction."
- Access guidance from provision-access-webhooks (read 8 Dec 2026):
  - `past_due` keeps "Full" access: "show a banner and link to the customer portal".
  - `paused`: "None or read-only".
  - `canceled`: "If a scheduled change is set, keep access until it takes effect."

**4.2 `scheduled_change`.** Same get-subscription page.
- `action`: `cancel` | `pause` | `resume`, plus `effective_at` and `resume_at`. "`null` if no scheduled changes."
- To undo a scheduled change: https://developer.paddle.com/api-reference/subscriptions/update-subscription (read 8 Dec 2026): "When updating, you may only set to `null` to remove a scheduled change."
- Conflict between pages:
  - provision-access-webhooks: "You can't update items on a subscription when it has a pending scheduled change."
  - https://developer.paddle.com/changelog/2025/update-subscriptions-scheduled-change (read 8 Dec 2026): "Now, you can add or remove items or change quantities for subscriptions with a scheduled change". Such changes "must use `full_immediately`, `prorated_immediately`, or `do_not_bill`".

**4.3 Plan change: `PATCH /subscriptions/{id}`.** Same update-subscription page.
- "Send the complete list of items... If you omit items, they're removed."
- "You can't update a subscription that's `past_due`, except to remove a scheduled change."
- `proration_billing_mode`:
  - `prorated_immediately`
  - `prorated_next_billing_period`
  - `full_immediately`
  - `full_next_billing_period`
  - `do_not_bill`
- `on_payment_failure` is `prevent_change` (the default) or `apply_change`.
- https://developer.paddle.com/concepts/subscriptions/proration (read 8 Dec 2026): "Paddle's subscription billing engine calculates proration to the minute."
- Limits on immediate charges, from rate-limiting (read 8 Dec 2026): "up to 20 chargeable updates to a subscription per hour, with a maximum of 100 per 24-hour period."

**4.4 Preview a change.** https://developer.paddle.com/build/subscriptions/replace-products-prices-upgrade-downgrade (read 8 Dec 2026)
- `PATCH /subscriptions/{subscription_id}/preview`: "Previews include `immediate_transaction`, `next_transaction`, and `recurring_transaction_details`."
- "You can't make changes to a subscription if the next billing period is within 30 minutes, or the subscription status is `past_due`."

**4.5 Monthly to yearly and back.** Same replace page.
- "you'd swap all monthly prices for annual prices"
- "Recurring items on subscription must have the same billing interval."
- "You can use `prorated_immediately`, `full_immediately`, and `do_not_bill` when changing billing frequency."
- `do_not_bill` was added for frequency changes: https://developer.paddle.com/changelog/2024/change-billing-frequency-proration-billing-mode (read 8 Dec 2026).

**4.6 Cancel.** https://developer.paddle.com/api-reference/subscriptions/cancel-subscription (read 8 Dec 2026)
- "By default, active subscriptions are canceled at the end of the billing period... Its `status` remains `active` until after the effective date."
- Cancelling now: "`effective_from`... `immediately`."
- "Paused subscriptions can only be canceled immediately."
- "You can't reinstate a canceled subscription."

**4.7 Pause.** https://developer.paddle.com/api-reference/subscriptions/pause-subscription (read 8 Dec 2026)
- "By default, subscriptions are paused at the end of the billing period."
- "Omit [`resume_at`] to create an open-ended pause."
- https://developer.paddle.com/changelog/2024/past-due-renewal-translations-canceled-pause (read 8 Dec 2026): "When paused subscriptions are resumed, a new billing cycle starts."

**4.8 Discounts.** https://developer.paddle.com/api-reference/discounts/create-discount (read 8 Dec 2026)
- `type`: `percentage` | `flat` | `flat_per_seat`.
- `recur`: "Whether this discount applies for multiple subscription billing periods".
- `maximum_recurring_intervals`: "Number of subscription billing periods that this discount recurs for. Requires `recur`."
- `usage_limit`: "an overall limit for this discount, rather than a per-customer limit".
- Also `expires_at`, `restrict_to` (product or price IDs), `code`, `enabled_for_checkout`, `mode` (`standard` | `custom`), `custom_data`.
- **Design impact for a founding-member "20% off the first year":** the count is in billing periods, so it would be 12 for a monthly price and 1 for a yearly price. That means either two discounts, or one discount restricted per price.
- Applying a discount to an existing subscription: update-subscription `discount: { id, effective_from: next_billing_period | immediately }`.
- https://developer.paddle.com/build/products/offer-discounts-promotions-coupons (read 8 Dec 2026): "a recurring discount set for 4 billing periods applies to the initial transaction and the next 3 renewals."
- Paddle emails the customer before a discount ends; see 6.2, "Discount Period End Reminder".

**4.9 `custom_data`.** https://developer.paddle.com/api-reference/about/custom-data (read 8 Dec 2026)
- "Custom data must be valid JSON, and you must provide at least one key."
- Checkout custom data is copied to the subscription (1.6).

### 1.5 Customer portal

**5.1 Portal sessions.** https://developer.paddle.com/api-reference/customer-portals/create-customer-portal-session (read 8 Dec 2026)
- `POST /customers/{customer_id}/portal-sessions`
- Customers can: "View transaction history; Download invoices; Update payment methods; Manage their subscriptions including making changes or cancellations; Revise details on completed transactions."
- "Customer portal sessions are temporary and shouldn't be cached."
- Link tokens "automatically expire". No lifetime is stated in seconds.
- Per-subscription deep links: `cancel_subscription`, `update_subscription_payment_method`, `view_subscription` (on `customer-portal.paddle.com`).

**5.2 What the portal is.** https://developer.paddle.com/concepts/sell/customer-portal (read 8 Dec 2026)
- "The customer portal is included by default with Paddle."
- "For compliance, you must offer a way for customers to cancel their subscriptions, too."
- "Emails sent by Paddle automatically include links to the customer portal... to update their payment method and cancel their subscription."
- "When customers cancel their subscription, the portal launches your default cancellation flow."

**5.3 Same links on the subscription.** `subscription.management_urls` (get-subscription, read 8 Dec 2026): "Authenticated links are only returned when your API key has Customer portal session (Write) permission."

**5.4 Plan changes in the portal.** From https://developer.paddle.com/build/subscriptions/customer-portal-upgrades-downgrades/ (search passage, read 8 Dec 2026):
- "Early access: Product collections"
- "increases take effect immediately with a prorated charge... decreases take effect at the end of the current billing period".
- I did not open the page as `.md`, so its status beyond "early access" is unconfirmed.

**5.5 Cancelling from emails.** https://developer.paddle.com/build/subscriptions/cancel-subscriptions (search passage, read 8 Dec 2026): "subscription-related emails sent from Paddle to customers include a link to cancel... their subscription remains active until the end of the current billing period."

### 1.6 Dunning and emails

**6.1 Retries.**
- https://developer.paddle.com/changelog/2025/default-dunning-payment-recovery (read 8 Dec 2026):
  - "Failed payments for automatically-collected subscriptions are now automatically retried up to seven times over 30 days."
  - "If customers don't update their payment method, the subscription is automatically canceled after 30 days."
  - "Automatic payment recovery retries are only available on live accounts. No payment retries occur on sandbox accounts."
- https://developer.paddle.com/build/retain/configure-payment-recovery-dunning (read 8 Dec 2026):
  - With Retain on, "When all payment recovery attempts are exhausted, Paddle Retain can automatically pause or cancel subscriptions."
  - Retain "sends up to four payment recovery emails" (Day 1, 3, 5, 7).
  - It also offers in-app notifications (need Paddle.js), Tactical Retries and SMS.
  - "Paddle Retain works with live data... you can't integrate or test with sandbox accounts."
  - "Emails sent from Paddle Retain are designed to look like they come from you."

**6.2 Emails Paddle sends itself.** https://www.paddle.com/help/manage/your-customers/which-emails-will-customers-receive-on-paddle-billing (read 8 Dec 2026)
- "By default, Paddle will email customers with their transaction receipts."
- Invoice emails: Invoice Pending Terms And Conditions, Invoice Confirmed Terms And Conditions, Invoice Updated, Invoice Canceled.
- Subscription emails: Subscription Confirmation, Billing Date Changed, Price Changed, Pause Request, Paused, Resumed, Cancel Request, Canceled, Scheduled Change Canceled, Payment Method Saved.
- Transaction emails: Transaction Receipt, Credit Full/Partial, Refund Full/Partial.
- Recovery and trial emails: Retain Subscription Payment Failed, Checkout Recovery With/Without Discount, Free/Paid Trial Confirmation.
- "Enhanced Billing Notifications" (reminders):
  - Trial End Reminder: "at least 7 days before their trial ends"; not sent for trials of 7 days or less.
  - Discount Period End Reminder: "at least 7 days before a discounted period concludes. Card scheme rules require this."
  - Auto-Renewal Reminder: "only... in locations where it's required by law, and only for subscriptions of 6 months or longer... either 7 days or 30 days before".
- The page lists no emails the seller must send. Anything product-specific (welcome, access lost) is ours to send.
- In sandbox, emails go only to addresses on the account's domain; others are forwarded to the main address (sdks/sandbox page).

**6.3 What is on by default, and what is unresolved.**
- The default-dunning changelog lists, as extras you get by turning on Payment Recovery: "Optimized payment recovery emails... Payment recovery notifications in your web app... messages by SMS... Control over what happens to subscriptions when all payment failure retries are exhausted."
- So the 7 retries over 30 days run by default. Whether a payment-failed email goes to the customer without Payment Recovery turned on is **unresolved**. The help page lists "Retain Subscription Payment Failed" as an email customers "may also receive", but does not say whether it needs Payment Recovery turned on.
- Retain features (in-app notifications, cancellation flows on our site) need Paddle.js on a public page and in the app (1.2).

### 1.7 Merchant of record, currencies, refunds

**7.1 Merchant of record.** https://developer.paddle.com/get-started/how-paddle-works/saas (read 8 Dec 2026): "Paddle is a merchant of record platform... Tax compliance in 200+ countries, including VAT, GST, sales tax, and digital services taxes."

**7.2 Currencies.** https://developer.paddle.com/concepts/sell/supported-currencies (read 8 Dec 2026)
- 30+ payment currencies, including BRL (min. charge 4.00) and INR (min. charge 60.00).
- Balance currencies: USD, EUR, GBP, AUD, CAD.
- "Paddle automatically calculates taxes and handles sales tax liability for all countries and currencies."
- CLP and PEN were added 2026-03-04.

**7.3 Localised prices.** https://developer.paddle.com/build/products/offer-localized-pricing (read 8 Dec 2026)
- Automatic currency conversion: "your base price can be in US Dollar (`USD`), but customers can pay in... Brazilian Real (`BRL`), or Indian Rupee (`INR`)".
- Country-specific pricing: "manually override base prices with custom prices for countries that you choose" (`unit_price_overrides[].country_codes`).
- Local payment methods:
  - UPI in INR, one-time and recurring, from 2026-06-17: https://developer.paddle.com/changelog/2026/upi-autopay
  - Pix Automático, recurring, from 2026-09-03: https://developer.paddle.com/changelog/2026/pix-automatico

**7.4 Refunds through the API.** https://developer.paddle.com/api-reference/adjustments/create-adjustment (read 8 Dec 2026)
- `POST /adjustments` with `action: refund`, `type: full` or `partial` (partial needs `items`).
- "Most refunds for live accounts are created with the status of `pending_approval` until reviewed by Paddle."
- "For sandbox accounts, Paddle automatically approves refunds every ten minutes."
- Needs permission `adjustment.write`.

**7.5 When refunds are auto-approved.** https://developer.paddle.com/build/transactions/create-transaction-adjustments (read 8 Dec 2026)
- Live refunds are auto-approved when the account is verified, the amount "is less than or equal to 400 USD", the amount is below your balance, and the payment was not by bank transfer.
- "You can't create an adjustment for a transaction while it has an existing adjustment that's pending approval."

**7.6 Chargebacks.** Same page.
- "Paddle automatically creates adjustments for chargeback events" (`chargeback`, `chargeback_warning`, `chargeback_reverse`).
- "The Paddle team contests chargebacks for you."

**7.7 Refund window for buyers.** https://www.paddle.com/legal/refund-policy (read 8 Dec 2026; page dated 31 March 2026)
- "Paddle may, at its sole discretion, issue a refund if a request is submitted within 14 days of your Transaction date."
- EU/EEA/CH/UK: "14-day statutory right to withdraw", which "applies to... the first payment under a Subscription contract".
- "If you receive a refund... access to the relevant Product will cease."

### 1.8 Sandbox

All from https://developer.paddle.com/sdks/sandbox (read 8 Dec 2026).

**8.1 Base URLs.** Live `https://api.paddle.com`; Sandbox `https://sandbox-api.paddle.com`. Dashboards: `sandbox-vendors.paddle.com` and `vendors.paddle.com`.

**8.2 Keys.**
- API key "Contains `_sdbx`"; client token "Prefixed with `test_`".
- "Using a sandbox credential against the live API (or vice versa) returns a `forbidden` error."

**8.3 Test cards.**
- `4242 4242 4242 4242`: valid, no 3DS
- `4000 0038 0000 0446`: valid, with 3DS
- `4000 0000 0000 0002`: declined
- `4000 0027 6000 3184`: initial success, later decline
- `4000 0566 5566 5556`: valid Visa debit
- Expiry and name: "any cardholder name and a valid expiry date in the future."

**8.4 Other differences from live.**
- Checkout shows a "Test Mode" watermark.
- Webhooks get 3 retries in about 2 minutes.
- Refunds are auto-approved every 10 minutes.
- Retain offers "Cancellation Flows only".
- No domain approval is needed.

### 1.9 Node SDK `@paddle/paddle-node-sdk`

**9.1 Package.** Observed with `npm view` on 8 Dec 2026:
- Version 3.13.0, published 2026-12-01.
- Licence Apache-2.0.
- `dependencies: {}` (none).
- Unpacked size 1.70 MB.
- `engines.node: ">=20"`. The docs page says "Node.js 18 or later" (https://developer.paddle.com/sdks/libraries/node, read 8 Dec 2026), which disagrees.

**9.2 What it gives.** Same docs page: "It ships with TypeScript definitions, iterator-based pagination, and helpers for webhook signature verification."
- Webhooks: `paddle.webhooks.unmarshal(rawBody, secretKey, signature)` returns a typed event; there is an `EventName` enum.
- Settings: `environment: Environment.sandbox`. The SDK uses camelCase fields.

**9.3 Inside the verifier.** Observed in the package source `dist/cjs/notifications/helpers/webhooks-validator.js`:
- `MAX_VALID_TIME_DIFFERENCE = 5` (seconds).
- It parses `ts` and `h1` by splitting on `;` and `=`, keeping the last `h1`.
- It compares with a constant-time equals.

**9.4 Verifying by hand with `node:crypto`.** My condensation of the docs' manual Node sample. The docs import from `"crypto"`; their steps 3–5 verbatim are `const signedPayload = \`${timestamp}:${bodyRaw}\`;`, then `createHmac("sha256", secretKey).update(signedPayload, "utf8").digest("hex")`, then `timingSafeEqual(Buffer.from(hashedPayload), Buffer.from(signature))`.
```ts
import { createHmac, timingSafeEqual } from "node:crypto";
// header: "ts=1671552777;h1=<hex>"
const signedPayload = `${timestamp}:${rawBodyString}`;
const expected = createHmac("sha256", secretKey).update(signedPayload, "utf8").digest("hex");
timingSafeEqual(Buffer.from(expected), Buffer.from(h1)); // reject if false (check lengths first)
// docs also reject when Date.now() - ts*1000 > 5000
```
The docs mark the timestamp check as "(Optional)". The body must be the raw bytes, not re-serialised JSON.

### 1.10 Changelog in 2026

Source: https://developer.paddle.com/llms/changelog.txt plus each linked page (read 8 Dec 2026). I grepped the 2026 entries for "breaking" and "deprecat". Those that matched call themselves non-breaking. I found no deprecation of an API, webhook or Paddle.js feature. The `estimated_total` entry does ask integrators to update code that relies on exact counts.

Entries that matter here:
- 2026-01-19: preview rate limit set to 1,000/min per IP (see 2).
- 2026-05-18: `estimated_total` in list `meta.pagination` is capped at `100001` (or `-1`); new `Skip-Count: true` header. Paddle recommends using `has_more` and `next`. (https://developer.paddle.com/changelog/2026/estimated-total-change)
- 2026-05-15: the local `@paddle/paddle-mcp-server` npm package is no longer updated: "We'll deprecate it in a future release." This is the only deprecation notice I found. (https://developer.paddle.com/changelog/2026/remote-paddle-mcp-server)
- 2026-06-11: paid trials.
- 2026-06-16: checkout domains API. "Existing API keys don't inherit the new checkout domains permissions." Metrics endpoints added in 2026-03 say the same about their permissions.
- 2026-06-30: subscription history API.
- 2026-09-28: `view_subscription` portal link.
- 2026-10-20: account settings API, including setting the default payment link (`PATCH /settings/checkout-url`, per the go-live checklist).
- 2026-10-26: light/dark styling for inline and hosted checkouts.
- 2026-11-23: `checkout.payment.dismissed` event in Paddle.js.
- 2026-11-25: multiple cancellation flows; pass `cancellationFlowId` to Paddle.js.
- 2026-12-01: payment attempts report.

## 2. Dodo Payments (the fallback)

### 2.1 Merchant of record, tax, currencies, UPI, Pix, fees

#### 2.1.1 Merchant of record
- **Dodo is the legal seller.** https://docs.dodopayments.com/features/mor-introduction.md (read 8 Dec 2026): "We are the legal seller of your digital products, so we take responsibility for payment processing, sales tax, and compliance while you build and sell your product."
- **Statement name.** Same page: "| On Customer Statement | Your Name | Dodo (with your brand name) |"
- **Chargebacks stay with the seller.** Same page: "Chargebacks stay your responsibility with an MoR. When a dispute opens, the disputed amount and a dispute fee are deducted from your balance".
- **Tax filed by Dodo.** Same page: "We file returns and pay the collected taxes to the relevant authorities. You do not file sales tax returns for these sales."
- **B2B reverse charge.** Same page: "EU business customers with a valid VAT number get reverse charge applied."


#### 2.1.3 Local currencies: Adaptive Currency and Localized Pricing
- **What it does.** https://docs.dodopayments.com/features/adaptive-currency.md (read 8 Dec 2026): "When enabled, checkout defaults to the detected local currency for supported countries, with the option to switch back to your base currency."
- **Detection.** Same page: "The system detects the customer's country based on their billing address".
- **FX fee, paid by the buyer by default.** Same page: "4% for orders under \$500", "3% for orders \$500 to \$1,500", "2% for orders over \$1,500" and "By default, these fees are added on top of your displayed price and borne by the customer. With the **Fees Inclusive** setting, you can absorb the fee yourself".
- **Fixed prices per currency are a separate feature.** Same page: "To set your own fixed price per currency or country instead, see [Localized Pricing]".
- **Pricing page (not docs).** https://dodopayments.com/pricing (read 8 Dec 2026): "Accept payments in 80+ Currencies", "You pay 0%", "2-4% Fx Fee is charged to customer".

#### 2.1.4 UPI (India)
- **Supported, including subscriptions.** https://docs.dodopayments.com/features/payment-methods/india.md (read 8 Dec 2026): "Dodo Payments supports subscriptions on UPI and Indian-issued cards through RBI-compliant mandates."
- **Preconditions.** Same page: "1. The **billing country** is India (`IN`). 2. The **billing currency** is INR. 3. For subscriptions from merchants outside India, **Adaptive Currency** is enabled."
- **QR only.** Same page: "Checkout offers UPI only as `upi_intent`."
- **Renewals settle about 48 hours late.** Same page: "A renewal charge on an Indian card or UPI completes about 48 hours after the renewal date." Also: "Dodo Payments sends the `payment.succeeded` webhook after the actual debit, not when the charge is initiated."
- **Mandate ceiling.** Same page: "| **Below the mandate floor** | On-demand mandate | Mandate floor (default ₹15,000) |". On plan changes: "If an upgrade produces a charge above the existing mandate limit, the charge fails and the customer must authorize again."

#### 2.1.5 Pix (Brazil)
- **Supported, including subscriptions.** https://docs.dodopayments.com/features/payment-methods/pix.md (read 8 Dec 2026): "| **Subscriptions** | Yes, through Pix Automático |"
- **Needs Adaptive Currency.** Same page: "Dodo Payments bills in BRL only when [Adaptive Currency](...) is enabled, so enable it before you offer Pix."
- **Monthly or longer plans only.** Same page: "The mandate allows one debit per month, so the subscription's billing interval must be a month or longer."
- **Renewal timing.** Same page: "| **Renewal Confirmation** | 3 days after the billing date, up to 7 days with retries |"
- **Buyer pays IOF.** Same page: "| **IOF** | 3.5%, paid by the customer on top of the amount |"
- **Limit.** Same page: "| **Max Amount** | BRL equivalent of US\$3,000 per payment |"

#### 2.1.6 Fees (pricing page, not docs)
Source: https://dodopayments.com/pricing (read 8 Dec 2026).
- **Base fee.** "Standard Plan" "4% + 40¢" "per transaction"
- **International cards.** "For cards and APMs outside US" "+1.5%"
- **India.** "Domestic (India – INR)" "Local Debit / Credit Cards and UPI payments in India" "4% + 15c" "+international payment fees"
- **Subscriptions.** "Subscriptions, Addons and Usage Based Billing" "+0.5%"
- **Refunds and disputes.** "Refunds" "$1 per refund"; "Disputes" "$30 per dispute"
- **Recovery.** "The 5% fee is only charged on successfully recovered revenue"
- **Fees are charged on the tax-inclusive total.** https://docs.dodopayments.com/features/mor-introduction.md (read 8 Dec 2026): "Transaction fees are calculated on the total amount including tax, using standard pricing. [...] Subscription payments add 0.5%."

---

### 2.2 Checkout

#### 2.2.1 Checkout Sessions API
- **Endpoint.** https://docs.dodopayments.com/api-reference/checkout-sessions/create.md (read 8 Dec 2026): "post /checkouts".
- **Expiry and single use.** https://docs.dodopayments.com/developer-resources/checkout-session.md (read 8 Dec 2026): "Checkout sessions expire after 24 hours by default, or 15 minutes when `confirm: true`." Also: "The `checkout_url` is not reusable. Generate a fresh session for each customer and payment attempt".
- **Response shape.** Same page: `"checkout_url": "https://test.checkout.dodopayments.com/session/cks_Gi6KGJ2zFJo9rq9Ukifwa"`. Also: "Only `session_id` is guaranteed to be present."
- **Customer and email.** Same page: "Customer information. You can either attach an existing customer using their ID or create a new customer record during checkout." The field is `customer: { email: ... }` or `customer: { customer_id }`.
- **Metadata.** Same page: "Custom key-value pairs to store additional information about the session." The API reference says: "Additional metadata associated with the payment. Defaults to empty if not provided."
- **Reading metadata back.** https://docs.dodopayments.com/api-reference/metadata.md (read 8 Dec 2026): "Retrieving a checkout session (`GET /checkouts/{id}`) doesn't return `metadata`. [...] To read the metadata you attached when you created the session, retrieve the resulting payment with the returned `payment_id`." Also: "The API can't search or filter by metadata, but it returns metadata in API responses and webhooks." Limits: "up to 50 metadata key-value pairs per object", keys "up to 40 characters", and string values "up to 500 characters".
- **Not stated:** whether checkout-session metadata is copied onto the resulting *subscription* object. Only "the resulting payment" is named.
- **Return URL.** https://docs.dodopayments.com/developer-resources/checkout-session.md (read 8 Dec 2026): "After payment, customers are redirected to your `return_url` with query parameters". For subscriptions the example is: "https://yoursite.com/return?subscription_id=sub_xxx&status=active&license_key=LK-001,LK-002&email=customer%40example.com".
- **Cancel URL.** Same page: "URL to redirect customers when they click the back button or cancel the checkout session. If not provided, the back button will not be displayed."
- **Trial override per session.** Same page: "`subscription_data.trial_period_days` applies to every subscription in the cart."

#### 2.2.2 Static payment links (hosted, no API)
- **URL format.** https://docs.dodopayments.com/developer-resources/integration-guide.md (read 8 Dec 2026): "https://checkout.dodopayments.com/buy/{product_id}"
- **Redirect parameter.** Same page: "Payment links use `redirect_url`. The Checkout Sessions API uses `return_url` for the same purpose."
- **Metadata on links.** Same page: "Custom metadata fields, for example `metadata_orderId=123`."
- **Prefilled email.** Same page: "https://checkout.dodopayments.com/buy/pdt_123?quantity=1&email=alice@example.com&disableEmail=true&redirect_url=https://example.com/success"

#### 2.2.3 Overlay and inline SDK
- **Package.** https://docs.dodopayments.com/developer-resources/overlay-checkout.md (read 8 Dec 2026): "npm install dodopayments-checkout". The inline page uses the same package: https://docs.dodopayments.com/developer-resources/inline-checkout.md (read 8 Dec 2026).
- **API.** Overlay page: "`displayType` | `"overlay" \| "inline"` | No | Display type: `"overlay"` for modal checkout (default), `"inline"` for embedded checkout". The SDK opens a session with: `DodoPayments.Checkout.open({ checkoutUrl: ... })`.
- **Same session URL for all modes.** https://docs.dodopayments.com/developer-resources/checkout-session.md (read 8 Dec 2026): "Overlay Checkout [...] (modal), Inline Checkout [...] (embedded), or Mobile SDKs [...] (native apps). All consume the same session URL."
- **Manual redirect.** Overlay page: "`options.manualRedirect` | `boolean` | No | When `true`, prevent automatic redirects."
- **CDN script.** Overlay page: `<script src="https://cdn.jsdelivr.net/npm/dodopayments-checkout@latest/dist/index.js"></script>`. The docs example is unpinned (`@latest`).
- **Cookies.** Not stated. Neither page mentions cookies, localStorage or CSP.
- **Package inspection (not docs).** I inspected the npm tarball of `dodopayments-checkout@2.2.0`, read 8 Dec 2026.
  - `dist/index.js` has no `document.cookie`, `localStorage` or `sessionStorage` (count 0 each).
  - The overlay renders an iframe from `https://checkout.dodopayments.com` (`https://test.checkout.dodopayments.com` in test mode).
  - Inline mode also injects a second script, `https://sdk-v2.hs.dodopayments.com/1.1.0/sdk.js`, and calls `https://api.hs.dodopayments.com`. In test mode these hosts carry `custom.hs`.
  - Whether the iframe sets its own cookies is unverified.

---

### 2.3 Webhooks

#### 2.3.1 Events
All quotes in this section are from https://docs.dodopayments.com/developer-resources/webhooks/intents/webhook-events-guide.md (read 8 Dec 2026), unless noted.
- **Payments.** "`payment.succeeded`", "`payment.failed`", "`payment.processing`", "`payment.cancelled`".
- **Refunds.** "`refund.succeeded`", "`refund.failed`".
- **Subscriptions.**
  - "`subscription.active`", "`subscription.updated` | Any subscription field changes (real-time sync without polling)."
  - "`subscription.past_due`", "`subscription.on_hold`", "`subscription.paused`", "`subscription.unpaused`".
  - "`subscription.renewed`", "`subscription.plan_changed`", "`subscription.update_payment_method`".
  - "`subscription.cancelled`", "`subscription.failed` | Subscription creation fails during mandate creation.", "`subscription.expired`".
- **Disputes.** "`dispute.opened`", "`dispute.challenged`", "`dispute.accepted`", "`dispute.cancelled`", "`dispute.expired`", "`dispute.won`", "`dispute.lost`".
- **Also listed:** `invoice.*`, `license_key.created`, `entitlement_grant.*`, `credit.*`, `abandoned_checkout.*`, `dunning.started` / `dunning.recovered`, `payout.*`.
- **Renewal payload.** https://docs.dodopayments.com/developer-resources/webhooks/intents/subscription.md (read 8 Dec 2026): "`subscription.renewed` | A subscription is renewed for the next billing period. The payload includes `payment_id`, the ID of the renewal payment."
- **First-charge order and timing.** https://docs.dodopayments.com/developer-resources/subscription-integration-guide.md (read 8 Dec 2026): "1. `subscription.active`: the mandate is authorized and the subscription is activated. 2. `payment.succeeded`: confirms the first charge. Expect this within **2–10 minutes** of checkout."
- **Renewals.** Same page: "`subscription.renewed`: fires on each billing cycle when the renewal payment is deducted, **always alongside** `payment.succeeded`."
- **Charge types.** Same page: payments carry "`charge_type` | The type of subscription charge: `new` [...], `renewal` [...], `plan_change`".
- **Default subscription is everything.** https://docs.dodopayments.com/developer-resources/webhooks.md (read 8 Dec 2026): "If you deselect all events, your webhook endpoint receives every event type."

#### 2.3.2 Signature (Standard Webhooks)
All quotes from https://docs.dodopayments.com/developer-resources/webhooks.md (read 8 Dec 2026).
- **Headers.** "webhook-id" ("Unique identifier for this webhook event. Use for idempotency checks."), "webhook-signature", and "webhook-timestamp" ("Unix timestamp (in seconds) when the webhook was sent.").
- **Signing scheme.** "Build the signed content by joining `webhook-id`, `webhook-timestamp`, and the raw request body with periods: `{id}.{timestamp}.{body}`."
- **Key.** "If it starts with `whsec_`, remove that prefix, then base64-decode the rest to get the signing key."
- **Signature format.** "each in the form `v1,<base64-signature>`".
- **Replay window.** "The Standard Webhooks libraries allow 5 minutes."
- **SDK helper.** "`unwrap` — Verifies the signature with your webhook secret key, then parses the payload."
- **Body envelope.** The body has `business_id`, `type`, `timestamp` and `data` (with `data.payload_type`).

#### 2.3.3 Retries, ordering, idempotency
All quotes from https://docs.dodopayments.com/developer-resources/webhooks.md (read 8 Dec 2026).
- **Retries.** "Failed deliveries are retried with exponential backoff, up to 8 attempts total". The delays are: immediately, 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, then 10 h (final).
- **Timeout.** "Webhooks have a **30-second timeout** for both connection and read operations."
- **Idempotency.** "Store this ID to detect and skip duplicate events, since retries may deliver the same event multiple times."
- **Ordering.** "Events may arrive out of order due to retries or network conditions. Each webhook includes a `timestamp` field; use it to order events if your application requires it. You always receive the latest payload state at delivery time."
- **Replay.** "Use the dashboard to manually replay failed messages or bulk recover messages from a specific time range."
- **Source IPs.** "Do not rely on IP allowlists for authentication."

---

### 2.4 Subscriptions

#### 2.4.1 Statuses
https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026):
- **The statuses.** `pending`, `active`, `past_due`, `on_hold`, `paused`, `cancelled`, `failed`, `expired`.
- **`past_due` needs a grace period.** "A subscription reaches `past_due` only when you enable a [grace period](#grace-period). Without one, a failed renewal goes straight to `on_hold`."
- **`on_hold` versus `failed`.** "`on_hold` is recoverable for an already-active subscription whose renewal failed. `failed` is terminal and only occurs when initial subscription creation fails."
- **`cancelled` is final.** "| `cancelled` | Cancelled and will not renew | Re-purchase only |"
- **Grace period settings.** "Off by default." Also: "| Number of days of grace period | 1 to 30 days | Window length. Default is 3 days. |"
- **Leaving `on_hold`.** "When a subscription is in `on_hold`, it will not renew automatically. Unless a late renewal payment succeeds, you must update the payment method to reactivate it."

#### 2.4.2 Plan change and proration
- **Endpoint.** https://docs.dodopayments.com/api-reference/subscriptions/change-plan.md (read 8 Dec 2026): "post /subscriptions/{subscription_id}/change-plan".
- **Modes.** https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026) lists `prorated_immediately`, `prorated_immediately_keep_cycle`, `difference_immediately`, `full_immediately` and `do_not_bill`. For example: "| `do_not_bill` | Switch immediately, no charge | Switch immediately, no charge | Stays the same | Free migrations |"
- **Change at renewal.** Same page: "Pass `effective_at: 'next_billing_date'` to schedule the change for the next billing date instead".
- **Failed plan-change charge.** Same page: "Failed charges may move the subscription to `on_hold` status, unless you pass `on_payment_failure: 'prevent_change'`".
- **No plan change while past due.** Same page: "Plan changes are rejected while a subscription is `past_due`".
- **Default failure behaviour.** https://docs.dodopayments.com/developer-resources/subscription-upgrade-downgrade.md (read 8 Dec 2026): "`apply_change` (default): Apply plan change immediately regardless of payment outcome".
- **No idempotency key.** Same page: "The `change-plan` endpoint has no idempotency key."
- **Preview.** There is a preview endpoint: https://docs.dodopayments.com/api-reference/subscriptions/preview-change-plan.md (listed in the API index; page not fetched).

#### 2.4.3 Cancel
- **At period end.** https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026): "Schedule a cancellation that takes effect at the end of the current billing period:" with `cancel_at_next_billing_date: true`.
- **Immediately.** https://docs.dodopayments.com/api-reference/subscriptions/patch-subscriptions.md (read 8 Dec 2026): "Set to `cancelled` to cancel the subscription." This goes through `PATCH /subscriptions/{subscription_id}`.
- **Who cancelled.** https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026): "the subscription records who did it in a `cancelled_by` object."

#### 2.4.4 Pause
- **Pausing.** https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026): "Pause and resume run through the `status` field on the update subscription endpoint". Also: "`next_billing_date` and `expires_at` both move forward by the exact length of the pause".

#### 2.4.5 Trials
- **Configuration.** https://docs.dodopayments.com/features/subscription.md (read 8 Dec 2026): "Set **Trial Period Days** in the product's pricing section (use `0` to disable). To override it for one customer, set `subscription_data.trial_period_days` on the checkout session".
- **Paid trials.** Same page: "Paid trials are configured on the product's price, not per subscription or per checkout session".
- **No trial status field.** Same page: "The subscription object has no trial status field."
- **Card-free trials.** Same page: "**If no card is added in time, the subscription goes `on_hold`** when the trial ends".
- **Trial misuse.** Same page: "When enabled, a customer who has already redeemed a trial of a product gets a paid subscription instead of a fresh trial of that product."

#### 2.4.6 Discounts (percentage for N cycles)
- **Types and units.** https://docs.dodopayments.com/features/discount-codes.md (read 8 Dec 2026): "Codes are percentage-based (e.g., 15% off) or flat-amount (e.g., \$5 off)." Also: "Over the API, the same value is in basis points (`1500`)."
- **Cycle limit.** Same page: "**Subscription Cycle Limit** (optional, under **Advanced**): Number of billing cycles the discount applies to. Leave empty for indefinite."
- **Plan changes.** Same page: "**Preserve on Plan Change** (optional): Keep the discount active when a subscription changes plans (`preserve_on_plan_change`)."
- **API field.** https://docs.dodopayments.com/api-reference/discounts/create-discount.md (read 8 Dec 2026), `post /discounts`, field `subscription_cycles`: "Number of subscription billing cycles this discount is valid for. If not provided, the discount will be applied indefinitely to all recurring payments related to the subscription."
- **Applying codes.** https://docs.dodopayments.com/developer-resources/checkout-session.md (read 8 Dec 2026): "`discount_codes: ['WELCOME10', 'BLACKFRIDAY20']`".

---

### 2.5 Customer portal
- **Endpoint.** https://docs.dodopayments.com/api-reference/customers/create-customer-portal-session.md (read 8 Dec 2026): "post /customers/{customer_id}/customer-portal/session". Query parameters are `send_email` ("If true, will send link to user.") and `return_url`. The response field is `link`.
- **Link lifetime.** https://docs.dodopayments.com/features/customer-portal.md (read 8 Dec 2026): "A dynamic link signs one customer straight into the portal, without an email step. It expires 24 hours after it is created."
- **What customers can do.** Same page: "View subscription details, pause and resume, and cancel immediately or at the next billing date, as your settings allow." Also: "Change the payment method on a subscription, or reactivate a subscription that is on hold."
- **Plan switching needs setup.** Same page: "add your subscription products to a Product Collection and turn on **Allow Subscription Updates**."
- **Static link.** Same page: "The static link never expires. A customer opens it, enters their email address, and receives a sign-in link by email."
- **Test mode.** Same page: "Sign-in emails are not sent in test mode."

---

### 2.6 Refunds, receipts and dunning emails

#### 2.6.1 Refunds
- **Endpoint.** https://docs.dodopayments.com/api-reference/refunds/post-refunds.md (read 8 Dec 2026): "post /refunds".
- **Full or partial.** https://docs.dodopayments.com/features/transactions/refunds.md (read 8 Dec 2026): "For a partial refund, pass `items`, each with an `item_id` (the `product_id` or add-on ID) and the `amount` to refund. Omit `amount` to refund the whole item."
- **Refund window.** Same page: "merchants have a longer window of **30 days** from the payment date (default) to process full or partial refunds from the dashboard. After 30 days, refunds are not allowed."
- **One at a time.** Same page: "Only one refund per payment can be in progress."
- **Paid from your balance.** Same page: "Dodo Payments pays a refund from your wallet balance, not from the original payment. If your balance is lower than the refund amount, the refund is denied".
- **Fees are kept.** Same page: "Dodo Payments does not return the transaction fees on the original payment when you refund it."
- **Refund receipt.** Same page: "Dodo Payments emails the customer a receipt when it succeeds."

#### 2.6.2 Who sends emails
- **Dodo sends them.** https://docs.dodopayments.com/features/email-logs.md (read 8 Dec 2026): "Dodo Payments sends transactional email to your customers on your behalf: receipts, refund notices, subscription notices, dunning and recovery emails, entitlement grants, and Customer Portal login links."
- **Receipts and invoices.** https://docs.dodopayments.com/features/invoice-generation.md (read 8 Dec 2026): "Customers receive a payment confirmation email with a link to download the invoice after each payment."
- **Dunning is off by default.** https://docs.dodopayments.com/features/recovery/subscription-dunning.md (read 8 Dec 2026): "Dunning is off by default." When on, "Dodo Payments sends up to 4 dunning emails at the delays you configure."
- **Payment retries are off by default.** https://docs.dodopayments.com/features/recovery/payment-retries.md (read 8 Dec 2026): "| **Payment retries** | Automatically retry failed subscription renewal payments to recover revenue. | Off |". When on: "Dodo Payments makes up to **8 attempts**, as long as each one fits in your recovery window." The default window is "13 days".
- **Not stated in the pages read:** whether transactional receipt emails can be turned off or rebranded. `features/communication-preferences.md` was not fetched.

---

### 2.7 Sandbox and test mode
- **Base URLs.** https://docs.dodopayments.com/api-reference/introduction.md (read 8 Dec 2026): "**Test Mode**: `https://test.dodopayments.com`" and "**Live Mode**: `https://live.dodopayments.com`".
- **Key prefixes.** Same page: "test mode keys start with `dodo_test_`, and live mode keys start with `dodo_live_`."
- **Rate limits.** Same page: "| Per Second (Burst) | 40 requests |" and "| Per Minute (Sustained) | 240 requests |".
- **Separate data per mode.** https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode.md (read 8 Dec 2026): "Each mode has its own API keys, products, and webhooks."
- **Test emails are real.** Same page: "Test mode sends real customer emails to the real recipient address, so use addresses you control. [...] A business can send up to 100 test mode emails per week."
- **Test cards.** https://docs.dodopayments.com/miscellaneous/testing-process.md (read 8 Dec 2026):
  - "| US | Visa | `4242424242424242` | 06/32 | 123 |"
  - Declines: "| US | Visa | `4000000000000002` | Generic decline | `GENERIC_DECLINE` |"
  - Renewal failure: "`4000000000000341` | 12/34 | 123".
  - India: "| India | Visa | `4576238912771450` | 06/32 | 123 |"
- **Forcing a renewal.** Same page: "use the Update Subscription API to set `next_billing_date` to a time slightly in the future".
- **UPI testing.** Same page: "| Success | `success@upi` |", "| Failure | `failure@upi` |". The preconditions are "Billing country must be set to `IN`", "Currency must be `INR`" and "For non-Indian merchants: Adaptive Currency must be enabled".
- **Pix testing.** Same page: "| CPF | `00000000000` (11 zeros) |". From https://docs.dodopayments.com/features/payment-methods/pix.md (read 8 Dec 2026): "Checkout shows a test QR code. [...] The QR code opens a test page where you can simulate a successful or failed payment."
- **Test-mode refunds need balance.** https://docs.dodopayments.com/features/transactions/refunds.md (read 8 Dec 2026): "The balance rule also applies in test mode."

---

### 2.8 Node SDK (`dodopayments`)
- **Registry facts (not docs).** https://registry.npmjs.org/dodopayments/latest (read 8 Dec 2026):
  - `"version": "2.63.1"` (published 2026-11-19T21:19:28Z)
  - `"license": "Apache-2.0"`
  - `"dependencies": {"standardwebhooks": "^1.0.0"}`
  - Repository: `github.com/dodopayments/dodopayments-typescript`.
- **`standardwebhooks`.** https://registry.npmjs.org/standardwebhooks/latest (read 8 Dec 2026): `"version": "1.4.2"`, `"license": "MIT"`, with no dependencies.
- **`dodopayments-checkout`.** https://registry.npmjs.org/dodopayments-checkout/latest (read 8 Dec 2026): `"version": "2.2.0"`, `"license": "Apache-2.0"`, no dependencies, `"engines": {"node": ">=18.0.0"}`.
- **Runtime.** https://docs.dodopayments.com/developer-resources/sdks/typescript.md (read 8 Dec 2026): "Node.js 20 LTS or later ([non-EOL](https://endoflife.date/nodejs)) versions".
- **Mode setting.** Same page: "If you omit `environment`, the client connects to live mode."
- **Retries.** Same page: "The SDK retries connection errors and responses with status 408, 409, 429, or 500 and above. It retries twice by default, with exponential backoff."
- **Webhook verification.** Same page: "To verify a webhook, pass the raw request body and headers to `client.webhooks.unwrap(rawBody, { headers })`."

---


## 3. How other products handle billing

### How this was read

Every fact comes from the product's own pages on 8 Dec 2026. Each one carries a label for how it was read:

- **[html]**: raw page fetched with curl, text pulled from the HTML.
- **[dom]**: page rendered in headless Chrome, text pulled from the rendered page.
- **[shot]**: headless Chrome screenshot at 1400 px wide, read by eye. This is the strongest evidence for layout, defaults and highlights.
- **[md]**: the help centre's own Markdown version of an article (Buffer, Publer, Postiz docs).
- **[markup]**: a guess from HTML structure (`<details>`, `aria-expanded`), not seen on screen. FAQ "accordion" calls are mostly this.
- **Not found**: I searched the product's public pages and help centre and found nothing. That is not proof the thing does not exist.

Quotes are copied exactly from what I fetched. I left out any line I only saw in a search-engine or WebFetch summary.

Pages that would not load as plain HTML: typefully.com/pricing (client-rendered; read through [dom] and [shot]); hypefury.com/pricing (bot check on curl; read through [dom] and [shot]); publer.com/plans (prices client-rendered and WebFetch hit "too many redirects"; read through [shot]); usefathom.com/docs/account/locked (404); plausible.io/pricing (404; pricing lives on the home page). Some help-centre answers load only with JavaScript (the Raycast manual FAQ, the Publer pricing FAQ), so I did not read them.

---

### 3.1 Buffer

Sources: https://buffer.com/pricing [html][shot]; https://buffer.com/pricing.md (machine-readable pricing, linked from the page) [md]; support articles in Markdown [md]: cancel https://support.buffer.com/articles/how-to-cancel-your-subscription-or-delete-your-account-r8sTTNZuVW, refund https://support.buffer.com/articles/refund-policy-d1GbglDfJa, change plan https://support.buffer.com/articles/changing-your-subscription-or-billing-details-QlvXXSaIni, downgrade https://support.buffer.com/articles/what-happens-when-you-downgrade-to-the-free-plan-s6ayRdRtQ6, tax https://support.buffer.com/articles/why-was-i-charged-that-your-bill-taxes-and-vat-explained-YMilE1mo8m, receipts https://support.buffer.com/articles/where-to-find-your-buffer-receipts-and-invoices-WeGRBCd3yT, payment methods https://support.buffer.com/articles/buffers-accepted-payment-methods-PQpO40rDXV. All read 8 Dec 2026.

**1. Pricing page**
- Switch: a "Monthly / Yearly" radio, **Yearly checked by default** ([html] `id="yearly" ... checked`; [shot] shows Yearly selected). A channel counter (− 1 +) sits beside it.
- Discount on the cards: "1 channel · $60 billed yearly (save 2 months)". The FAQ says something different: "By selecting annual billing, you'll receive a 20% discount." (Recorded as found. $6 to $5 a month is 16.7%.)
- 3 plans: Free, Essentials, Team. Free is the **first card on the left**: "Free forever · Connect up to 3 channels".
- Highlight: Essentials carries a green **"Recommended"** tag [shot]. All three cards have the same dark button.
- Limits per channel: "10 scheduled posts per channel - refill anytime" (Free); "Unlimited scheduled posts per channel" (paid), and the FAQ adds "fair use policy, which caps usage to 5000 posts per channel. We describe this as 'unlimited' because no one has ever exceeded this cap."
- Buttons: Free "Let's go"; Essentials and Team "Start 14-day free trial". Header: "Get started for free".
- Tax: FAQ "Does Buffer charge Value-Added Tax (VAT) to customers?" ("…B2B customers may be eligible for VAT exclusion through reverse charge…"). Currency is USD only (tax article: "All Buffer subscriptions are billed in U.S. dollars (USD), regardless of your location.").
- FAQ: on the page, **accordion** ([markup] `<details>` elements). It includes "When were the prices of Buffer's plans last updated? Our pricing was last updated in November 2025."
- Comparison table: yes ("Feature comparison", grouped into collapsible `<details>` sections). There is also a link "See machine-readable pricing (for AI agents)".

**2. Checkout**: the card buttons go to `login.buffer.com/signup?...plan=...&cycle=year` [html], so **you sign up first**. The processor is Stripe ("Buffer's Payment Processor (Stripe)" in the payment-methods table). Whether checkout is hosted or an overlay: not visible without an account.

**3. Limit moment**: Free is 10 scheduled posts per channel at any one time, and a slot frees up once a post goes out. On downgrade: "new posts can't be scheduled until the total number of scheduled posts in the queue for that channel is below 10." No in-app wording or 80% warning was found in public docs.

**4. Billing settings** ("Plans & Billing"): Change Plan; Add or Remove Channels; Cancel Plan; payment method; name, address and tax ID; billing email; "Invoices & Receipts" (download invoice or receipt). Proration: "Whenever you add a new social channel, you'll immediately be charged a prorated amount…". Removing a channel takes effect "at your next billing date". FAQ: "If you switch billing frequencies, any necessary prorations or refunds will be automatically applied."

**5. Cancel flow** (7 steps): avatar → Billing → ⋮ → Cancel Plan → "Review the channels that will lock" → "Tell us why you're leaving" (survey) → "Review your Buffer activity… in case you'd like to stay" → confirm. The plan stays active to the end of the period. "Keep My Plan" banner to undo. No retention discount and no pause found. After cancel you are on Free: channels above 3 are locked (you pick which to keep). "If a channel has more than 10 scheduled posts in the queue at the time of downgrading, all scheduled posts will continue to publish (unless it is a locked account)." Past-due accounts end at once.

**6. Refund**: "Monthly plans: Within 7 days of starting a subscription · Annual plans: Within 30 days of starting a subscription." Self-serve: "If your refund request is within our refund policy, you can request it yourself from your billing page and we'll process it right away." A refund cancels the plan and moves the account to Free.

**7. Emails**: receipt: "Once your payment goes through, we'll send you an automated email with a link to download your invoice." Dunning: "we'll send an email notice of that payment failure immediately, and we'll retry processing the payment four times over a three-week period", then downgrade to Free. Refund confirmation email. No yearly renewal reminder found.

---

### 3.2 Typefully

Sources: https://typefully.com/pricing [dom][shot] (plain HTML has no prices); help articles [html]: https://support.typefully.com/en/articles/9531239-cancel-your-subscription (dated May 11, 2026), https://support.typefully.com/en/articles/8717716-manage-billing-invoices (April 16, 2026), https://support.typefully.com/en/articles/12918923-understanding-subscription-prorations (Nov 25, 2025). Read 8 Dec 2026.

**1. Pricing page** [shot]
- 3 plans: Free $0 ("Free for everyone"), Creator **"$99 / year · Annual billing only"**, Business **"$18 / mo per social set"** with its own per-card switch "Billed yearly" (on). There is no page-wide monthly/yearly switch, no discount is shown, and Creator has no monthly price at all.
- Free is the first card on the left.
- Highlight: Business has a blue border, a tinted background and the only filled blue button. No label.
- Limits as posts a month: "10 posts/month" (Free), and in the table "1000 posts/month" (Creator) and "1500 posts/month" (Business). Also "1 social set", "1 user", "Limited media uploads".
- Buttons: "Get started" on all three. Header: "Try Typefully now".
- Tax and currency: none on the page. FAQ: none on the pricing page [dom]. Comparison table: yes ("Compare plans and features", with a checkmark grid by platform: X, Bluesky, LinkedIn, Threads, Mastodon, Substack).

**2. Checkout**: "Get started" leads to sign-up. Billing management is a "Customer Portal" (`typefully.com/manage-billing`) where you "Update your billing details… Download your updated past invoices… Change the email where you receive invoices". The processor is not named on the pages read.

**3. Limit moment**: Not found in public docs.

**4. Billing settings**: "To manage your subscription plan (switch between monthly and yearly billing) go to in-app in Settings > Billing." Proration: "Upgrading your plan: You'll be charged a prorated amount… Downgrading your plan: You'll receive a prorated credit that will be applied to your next invoice." Also: "Will I get a refund if I downgrade? Instead of a direct refund, you'll receive a credit…". The help doc talks about monthly billing even though Creator is "Annual billing only" on the page (recorded as found).

**5. Cancel flow**: Settings → Billing → "Cancel Subscription" at the bottom → "You'll be asked a few questions to understand why you're cancelling". No retention offer or pause found. After: "You will be put onto the free plan. You will be able to still access your analytics and any historical data." Cancelling a trial: "You'll lose access to paid features immediately".

**6. Refund**: "Refunds are available for requests made within 14 days of purchase. Outside this window, eligibility depends on specific conditions and is subject to approval." There is a self-serve "Typefully Refund Page". "Canceling a subscription does not automatically trigger a refund."

**7. Emails**: "We automatically send invoices/receipts for all payments to the email you choose". Dunning and renewal reminder: not found.

---

### 3.3 Hypefury

Sources: https://hypefury.com/pricing [dom][shot] (curl gets a bot check); https://hypefury.com/terms-of-service/ [dom]. No help centre found. Read 8 Dec 2026.

**1. Pricing page** [shot][dom]
- Headline: "6 platforms. 3 plans. 1 app." Then: "3 plans. Each one starts with a 7-day free trial of the Creator plan. Pay yearly and get 12 months for the price of 10."
- **No switch.** Each card shows the monthly price large and the yearly price under it: Flexible "$6 /month per platform · $60/year per platform"; Creator "$19 /month · $190 billed yearly"; Pro "$39 /month · $390 billed yearly".
- No free plan.
- Highlight: Creator has a blue border, a "Most picked" tag and the only filled button.
- Limits: AI posts a month (20 / 300 / 1,000, "a carousel counts 3"), workspaces, short links. The 6 platforms are Instagram, Facebook, Threads, LinkedIn, TikTok and Bluesky (FAQ "What counts as a platform?"). **X is not in the list.**
- Buttons: "Start your 7-day free trial" on all three. Header has the same.
- Tax and currency, under the cards: "Prices in US dollars, excluding VAT. Yearly plans: 12 months for the price of 10. Creator is the cheapest flat price for all 6 platforms, and costs less than Flexible from 4 platforms." FAQ: "Prices are in US dollars and exclude VAT. Tax is added at checkout based on your billing address."
- FAQ ("Questions"): 10 items, **accordion** ([markup] `<details>`). "Will I be charged by surprise? No. You don't need a credit card to start a free trial, so nothing is charged when your trial ends unless you pick a plan. You can cancel from the app anytime, no email needed."
- Comparison table: yes ("Every feature, by plan").
- Sale data: the rendered page's data includes a "Black Friday" offer ("40% off", "Creator or Pro, 2 months", "25% off", "Creator yearly"), but **no banner was visible** in my 8 Dec render [shot].

**2. Checkout**: the CTA goes to `new.hypefury.com/login`, so you sign up first and there is no card for the trial. Processor: not named. Terms: "Sales tax will be added to the price of purchases as deemed required by us… All payments shall be in U.S. dollars."

**3. Limit moment**: Not found in public docs.

**4. Billing settings**: FAQ: "Move between Flexible, Creator and Pro, or between monthly and yearly billing, all from the billing page." Proration wording: not found.

**5. Cancel**: FAQ "Cancel from the billing page in a few clicks." Terms: "Your cancellation will take effect at the end of the current paid term." What happens to scheduled posts: not found.

**6. Refund**: the only refund line in the Terms is "We may stop providing services at any time provided we offer a full refund of the remaining subscription credit." No refund policy for customers who cancel was found.

**7. Emails**: not found.

---

### 3.4 Postiz

Sources: https://postiz.com/pricing [html][shot]; https://postiz.com/terms [html]; docs in Markdown [md]: https://docs.postiz.com/cloud/subscription, /cloud/limits, /cloud/trial, /cloud/downgrades. Read 8 Dec 2026.

**1. Pricing page**
- Switch "Monthly | Yearly", **Monthly selected** [shot]. The comparison block says "Save with yearly billing!". FAQ: "On annual billing the same plans cost $23, $31, $39 and $79 per month, which saves about 20%."
- 4 plans: Standard $29, Team $39, Pro $49, Ultimate $99 (per month). No free plan ("Postiz has a 7-day free trial on every plan").
- Highlight: Pro has a purple filled card and a "Popular" tag [shot].
- Limits: channels (5/10/30/100), "Unlimited posts per month", AI images, videos and clipping minutes per month.
- Buttons: "**Start for $0**" on every card and in the header. The trial needs a card (see Checkout). Both recorded as found.
- Tax: none on the page. Terms: "Fees are exclusive of taxes, duties and similar government charges".
- FAQ: 21 questions, **accordion** ([markup] clickable rows with an arrow button). Comparison table: yes.

**2. Checkout**: CTA goes to `platform.postiz.com/auth`, so you sign up first. Trial: "Starting a trial requires a payment method, and Postiz places a small authorisation on it". Processor: Terms say "for example Stripe". Card and invoices: "Both live in the payment portal, reachable from the billing page."

**3. Limit moment**: each cap is listed with the exact message, e.g. "You have reached the maximum number of channels", "No clipping minutes are left on this account for this month". Fixes are offered in place ("Free a slot by disabling a channel… Or raise the cap by upgrading"). No early warning found.

**4. Billing settings**: "Before you confirm, Postiz shows a **Pay Today** figure: a live calculation of what the change costs right now". Upgrades charge the prorated difference now. Downgrades credit the unused part, and "the new limits apply at once". Monthly and yearly switch: "The same mechanism."

**5. Cancel flow**: "Cancelling asks for a reason, and requires a real one: at least 20 characters." "Before the form, you may be offered a retention discount, currently **50% off for three months**" (monthly plans only). No pause. At the end of the period: "**Publishing stops.** Scheduled posts stay on your calendar but are not published… and they are not published retroactively when you subscribe again." Downgrade: "Postiz enforces the new limits immediately and picks for you"; "Scheduled posts on a disabled channel do not publish."

**6. Refund** (Terms): "A refund is limited to a maximum of one (1) month's subscription fee per account." "Charges for annual subscriptions are not refundable." "A refund can only be issued if the account's last charge was made within the 120 days before the refund request." Request by email.

**7. Emails**: Terms: price changes "on at least 30 days' notice by email or in-product notice". Receipts, dunning and renewal reminders: not found.

---

### 3.5 Publer

Sources: https://publer.com/plans [shot][html partial]; help in Markdown [md]: https://publer.com/help/en/article/how-to-cancel-my-subscription-w1gd5i, /can-i-downgrade-or-upgrade-my-subscriptiontrial-at-anytime-1wclnn2, /how-to-pause-my-publer-subscription-1la5h9j, /what-is-the-refund-policy-lflgew, /what-are-publers-plans-and-pricing-15h4yqh, /what-is-included-in-publer-free-dliovh. Read 8 Dec 2026.

**1. Pricing page** [shot]
- Controls above the cards: "Social Accounts" (− 1 +), "Additional Members" (− 0 +), "Billing Frequency: Monthly | **Yearly** [2 months free]". **Yearly is selected.**
- Prices: Professional shows ~~$5.00~~ / month, then **$4.00** / month billed yearly. Business shows ~~$10.00~~ then **$8.00**. The help doc says "Yearly billing includes a 20% discount" while the badge says "2 months free" (recorded as found).
- 4 plans: Free (first, "$0.00 · Free forever"), Professional, Business, Enterprise ("Custom").
- Highlight: Professional, orange "Most Popular" tag and a dark filled button. The other buttons are teal or cyan, so 3 colours of button sit in one row.
- Limits: "3 social accounts (except 𝕏)", "10 scheduled posts per account", "25 saved drafts", "24-hour post history" (Free).
- Buttons: "Sign up for free" / "Start a free 7-day trial" / "Start a free 14-day trial" / "Get a quote".
- Under the cards: "Payments handled securely by PayPro Global and Paddle. VAT not included. 14 days money back guarantee!"
- FAQ: the heading "Frequently Asked Questions" exists, but its content was not in the server HTML. Not verified. Comparison table: feature lists only (no grid observed).

**2. Checkout**: **Paddle and PayPro Global** (both merchants of record). Help: "When upgrading the plan with Paddle, the pro-rated difference will be charged immediately." Web also takes "credit/debit cards, PayPal, purchase orders, and bank transfers".

**3. Limit moment**: Free: "you can only have up to 10 scheduled posts at once for each social account. Once a scheduled post is published, you can proceed with scheduling another one". "All paid features can be tried for free a couple of times. To view the remaining trials for the paid features go to Settings > Billing." In-app wording: not found.

**4. Billing settings**: change plan, account and member counts, and frequency are all on one Billing page, then "proceed to checkout". Downgrade with Paddle: "the pro-rated difference will be subtracted from your next payment". With PayPro: "converted into free days".

**5. Cancel flow**: Settings → Billing → "Cancel or pause subscription" → "Cancel Subscription" → tick a box → "Confirm Cancellation". Optional "Leave Feedback" and "Chat with Support". **Pause** for 1, 2 or 3 months (can be scheduled; "You will receive a reminder 7 days before your subscription restarts"). **Warning: "If you cancel your paid subscription and downgrade to the FREE plan, all your scheduled posts will be lost."** "After canceling, you have 24 hours to resubscribe without losing any data."

**6. Refund**: "For each payment that you make on the web, you have **14 days** to request a full refund. After the 14 days, you're still eligible for a refund for the remaining of the subscription, but a pro-rated refund and the discount for paying yearly (where applicable) will be waived." Also: "we will never play it dirty and take advantage of you forgetting to cancel your subscription". Refunds are manual (email or chat).

**7. Emails**: dunning (pause article): "First failure: You will receive an email warning, but no action will be taken at this stage. Second failure: A second email will be sent to you, and the paid features will be locked. Third failure: Your subscription will be marked as paused…" The pause-restart reminder comes 7 days before. Yearly renewal reminder: not found.

---

### 3.6 Later

Sources: https://later.com/pricing [html][shot]; help: https://help.later.com/hc/en-us/articles/360042991873-Later-s-Refund-Policy, …/360042992233-Cancel-Your-Later-Plan, …/360060127733-FAQ-About-Trials [html]. Read 8 Dec 2026.

**1. Pricing page** [shot]
- Switch "Bill Monthly ◯ **Bill Yearly**", **yearly on** ([html] `aria-checked="true"`). Badge: "3 months free | 25% off", repeated on every card.
- 3 plans: Starter $18.75, Growth $37.50, Scale $82.50 "USD/month*", each "Billed yearly". No Free card on the page, although help docs mention "customers on a Free plan".
- Highlight: Growth has a purple border, a black "Most popular" tag and the only orange filled button.
- Limits: "Schedule up to 30 posts per profile" / "180 posts per profile" / "Unlimited posts". The FAQ adds: "Posts count when they're scheduled — not when they're published."
- Buttons: "Start 14-day free trial" on all three. Header: "Get Later".
- Tax and currency: "*Prices are billed in USD, applicable taxes are extra".
- FAQ: **accordion** ([markup] `aria-expanded="false"`). "How do the annual plans work? Save 25% when you choose an annual subscription… billed once per year and renewed automatically." Comparison table: yes.

**2. Checkout**: card first for the trial ("Enter the credit card details · Select monthly or yearly billing · Select Start 14-Day Free Trial"). Processor: not found.

**3. Limit moment**: not found, apart from what happens after a downgrade (below).

**4. Billing settings**: Settings > Subscription. Downgrades "take effect at the start of your next billing cycle".

**5. Cancel flow**: Settings > Subscription > Cancel Plan > "Follow the prompts" (the iOS flow says "Answer each question"). After the period ends: "**Existing posts over the permitted volume won't be published after your paid plan ends.**" "You will also lose access to any analytics beyond the Free plan level immediately." Pause and retention offers: not found.

**6. Refund**: "**Later plans are non-refundable.** … Exceptions are reviewed on a case-by-case basis and may be subject to early termination fees."

**7. Emails**: not found.

---

### 3.7 Plausible Analytics

Sources: https://plausible.io/ (pricing section; plausible.io/pricing is a 404) [html][dom]; docs [html]: https://plausible.io/docs/billing (Billing FAQ), /docs/cancel-subscription (updated Dec 1, 2026), /docs/change-plan, /docs/trial, /docs/trial-to-paid, /docs/subscription-plans; https://plausible.io/terms. Read 8 Dec 2026.

**1. Pricing page**
- "Traffic based plans that match your growth · Sign up for 30-day free trial. No credit card required." Switch "2 months free · Monthly · Yearly", **Monthly by default** ([html] `yearlyBilling: false`). A pageview slider ("Up to 10k monthly pageviews").
- 4 plans: Starter $9, Growth $14, Business $19 per month (at 10k), Enterprise "Custom". No free plan.
- Highlight: none found on the public page. The docs say the in-app plan picker "marks the plan that fits your usage and the features you've been using as **Recommended**".
- Currency: local. The page fetches `/api/paddle/currency` [html].
- Buttons: "Start free trial" (Enterprise: "Contact us").
- FAQ: none in the pricing section. Comparison table: none; feature lists only.

**2. Checkout**: "Billing is handled by Paddle, our payment processor. In Paddle's checkout, choose your location, then pick a payment method." You sign up first (CTA `/register`) and there is no card for the trial.

**3. Limit moment** (the clearest example found): "No surprise fees. An occasional traffic spike won't trigger extra charges or stop your stats from being counted. A single month over your limit requires no action." Early notice: "we'll show an early notice when you exceed your monthly pageview limit, even if you use the whole month's allowance in a single day." After 2 months in a row: "we'll notify you to upgrade… If you don't upgrade within a week, your dashboards are temporarily locked. Even while locked, stats continue to be collected". The plan picker greys out plans that are too small: "Your usage exceeds this plan".

**4. Billing settings** ("Subscription" section): Change plan shows "**Due now** - a pro-rated amount… **Next payment** - the date and amount of your next regular payment", then "Confirm plan change". Invoices open from Paddle.

**5. Cancel**: "Go to the Subscription section and click Cancel plan." Full access to the end of the period, then the dashboard is locked; "You can export your collected data at any time"; "One month after locking, Plausible stops collecting data." Before deleting: "We'll email you before that happens". Survey, retention offer and pause: none mentioned.

**6. Refund**: Terms: "**Fees paid hereunder are non-refundable.**" The Billing FAQ still covers timing: "Refunds are processed by Paddle and can take a few business days… Paddle can refund payments up to 120 days old for card payments" (both recorded as found).

**7. Emails**: "Paddle (our payment processor) emails you an invoice automatically after each payment." Dunning: "If a renewal payment fails, Paddle retries it 3, 5 and 7 days after the first failure. You keep full access to your stats in the meantime… If all the retries fail, your subscription is paused and your dashboards are locked". Trial end and deletion emails ("We'll email you before deletion"). Yearly renewal reminder: not found.

---

### 3.8 Linear

Sources: https://linear.app/pricing [html][shot]; https://linear.app/docs/billing-and-plans [html]. Read 8 Dec 2026.

**1. Pricing page** [shot]
- 4 plans: Free $0 ("Free for everyone"), Basic "$10 per user/month", Business "$16 per user/month", Enterprise "Custom · Annual billing only".
- Switch: a **per-card switch "Billed yearly"**, on by default, on Basic and Business. No page-wide switch, and the yearly saving is not shown.
- Free is the first column.
- Highlight: Business's "Get started" is the only light (filled) button. No label.
- Limits: "250 issues", "2 teams", "10MB" file upload (Free).
- Buttons: "Get started" (Free, Basic, Business); "Contact sales" (Business, Enterprise).
- Tax, currency and FAQ on the page: none. Comparison table: yes.

**2. Checkout**: Basic and Business CTAs go to `/signup` or `/settings/plans`, so you sign up first and upgrade in the app. Docs: "choose the **I'm purchasing as a business** option on the checkout page". Processor: not named.

**3. Limit moment**: docs, on cancelling: "If you have over 250 issues, you will no longer be able to create new issues." Nothing is deleted.

**4. Billing settings**: "Settings > Administration > Billing… View and change your plan. Update your payment information. Update the billing email. View billing history… We will also show if a charge is failed or past due." Monthly: "Adding users mid-month will not result in a charge until the following month." Yearly: automated pro-rated true-ups each month ("Invoices are final once issued.").

**5. Cancel**: "Subscription updates take effect at the end of the subscription period". "When cancelling a subscription: Nothing will be deleted." Survey, retention and pause: none found.

**6. Refund**: "We do not provide refunds for cancellations mid-subscription. If you are uncertain you are ready to commit to a full year, we recommend starting on a monthly plan first."

**7. Emails**: "a true-up invoice is created and charged automatically or sent by email." Dunning and renewal reminder: not found. Sales-tax states are listed "as of November 2026".

---

### 3.9 Fathom Analytics

Sources: https://usefathom.com/pricing [html][shot]; docs [html]: https://usefathom.com/docs/account/faq, /docs/account/close, /docs/account/limits, /docs/account/upgrade-downgrade, /docs/start/trials. Read 8 Dec 2026.

**1. Pricing page**
- "Simple and sustainable pricing · Choose the monthly pageviews you need across all your sites. Every plan includes every feature, unlimited team members, and a 7-day free trial."
- **One plan with a pageview selector** ($15/month for 100k up to $470/month for 25M; "Custom" above that). "Billed monthly" by default, with the link "**Get 2 months free (switch to yearly)**".
- Under the button: "7-day free trial. Card required, and we'll email you before your plan starts billing. Cancel anytime in your account settings."
- Footnote: "Prices are in USD and renew automatically unless cancelled. Yearly plans cost 10 times the monthly price."
- No free plan, with the reason given openly in the FAQ ("Do you offer a free plan? Nope, and here's why…").
- FAQ: an **exclusive accordion** ([markup] `<details name="pricing-faq">`, first item open). "How do I cancel my account or trial? We're not interested in having someone's money if they aren't happy… You don't have to call or email us". Comparison table: not needed (one plan; an "Every plan includes" list).

**2. Checkout**: CTA goes to `app.usefathom.com/register?plan=price_…`, so you sign up and add a card in one flow. Card details are held "in Stripe" (close doc).

**3. Limit moment**: pricing FAQ: "We'll never turn your analytics off for occasional traffic spikes. If you stay well over your limit, we'll email you about a larger plan, and you decide whether to upgrade or cancel (no hard feelings either way)." Docs: "Going over your plan does not automatically change your subscription… Before dashboard and API access is locked, we'll send one more email and give you extra time".

**4. Billing settings**: Settings → Billing, with Plan, Payment and Invoices tabs ("a list of every invoice you've ever paid us… download as PDFs"; "Additional invoice emails"). Switching: "if you pay $150 for the year and switch to monthly after the first month, you'll have about $137.50 credited to your account and then applied at $15 increments". You can't pick a plan well under recent usage.

**5. Cancel**: Settings → Billing → "Cancel subscription" on the Plan tab. It ends at the end of the period. "I changed my mind" to undo. Data deletion queues "up to 60 days" and is reinstated if you come back. "Note: at this time, accounts cannot be paused or suspended." No survey or retention offer mentioned.

**6. Refund**: "Per our terms, we don't offer refunds (except where required by law)."

**7. Emails**: trial: "We also send you an email before charging you on the 7th day". **Yearly renewal**: "We even send you a reminder email that we're processing your payment a few days before we collect the funds so that you know it's happening (we find it rude that other software companies don't do this)." Unpaid invoice: locked "15 days after it was issued". On sales: "We don't run sales or offer public discount codes… new customers pay the same price for the same thing."

---

### 3.10 Basecamp

Sources: https://basecamp.com/pricing [html]; https://basecamp.com/about/policies/refund, https://basecamp.com/about/policies/cancellation (Last updated July 18, 2022) [html]. Read 8 Dec 2026.

**1. Pricing page**
- Two paths at the top: "Basecamp Personal · One project, free forever… **Get one project free**" and "Basecamp Business · …**Start a 30-day free trial.** Unlimited use."
- 5 packages: Free, Freelancer $29/mo, Pro $79/mo, Pro Plus $99/mo, Pro Unlimited "$199 /mo, billed annually". No monthly/yearly switch. The FAQ asks "…still just pay $329/month total on Pro Unlimited?", which does not match the $199 card (recorded as found).
- Highlight: text tags in the plan row: Pro "**Not sure? Start here**", Pro Plus "**The sweet spot**" ([html]; not screenshotted).
- Limits: active projects, storage and users ("Up to 3 active projects… Archived or deleted projects don't count against your total").
- Buttons: "Get one project free" / "Sign up free" and "Start a 30-day free trial".
- FAQ "I have pricing questions…": **accordion** ([markup] `<details id="…">`, none open). "Will I automatically be charged when my free trial is up? No. We don't ask for a credit card to try Basecamp, so we couldn't charge you even if we wanted to." Comparison table: per-plan lists with "?" tooltips.
- Also on the page: "cancellation is entirely self-serve, no questions asked, no retention specialists trying to talk you out of it."

**2. Checkout**: CTA goes to `app.basecamp.com/signup/account/new?plan=…`, so you sign up first and give a card only at the end of the trial. Processor: not found.

**3. Limit moment**: not found (the FAQ covers downgrade rules: "you can downgrade… as long as your usage fits on the lower package").

**4. Billing settings**: not read (help centre category page fetched, articles not opened). The FAQ says you can't move a paid account down to Free: "you'll need to sign up for another free account."

**5. Cancel**: "Yes, you can cancel any time, no questions asked, no forms to fill out, no person to talk to. If you cancel an annual package, the difference will be prorated back to your credit card." The policy says: "We want satisfied customers, not hostages." Content is deleted "30 days after cancellation".

**6. Refund** (policy page): "If you tried one of our products for a couple months and you just weren't happy with it, you can have your money back." "If you were just charged for your next month of service but you meant to cancel, we're happy to refund that extra charge." Cancellation policy: "We don't automatically prorate any unused time… contact us for a fair refund. We'll treat you right."

**7. Emails**: not found.

---

### 3.11 Tally

Sources: https://tally.so/pricing [html][dom][shot]; help [html]: https://tally.so/help/billing-and-payment-info, https://tally.so/help/refund-policy, https://tally.so/help/tally-pro. Read 8 Dec 2026.

**1. Pricing page**
- The page opens with the free plan as the main offer: "Build beautiful forms for free… unlimited forms and submissions, completely free" and a free feature grid. Paid plans come below under "Do more with Tally".
- Switch "Pay monthly ◉ **Pay yearly** [2 months off]". **Yearly appears selected** [shot: "Pay yearly" bold], which matches Pro "$24 per month" on the page against "$29/month or $290/year" in the help doc.
- 2 paid plans: Pro $24, Business $74 (per month, yearly). Button "Get started". Highlight: none observed.
- FAQ "Questions & answers": **accordion** ([markup] title row with icon). Tax and currency: not on the page. Help: "You will be billed in USD or EUR, based on your IP location."

**2. Checkout**: you sign up first (CTA `/signup`), then upgrade in the app. Processor: "Stripe (our payment processor)". "If you purchase one of the paid plans as a business, you can add your company details during the upgrade flow." "Do you offer free trials? We don't offer free trials".

**3. Limit moment**: not applicable in the same way (fair-use, no counted limit). Not found.

**4. Billing settings**: Settings → Billing → "Manage subscription": "Change or cancel your plan · Add a payment method · Update your billing information · Download your invoices". Upgrade mid-period: "charged immediately… reduced by a prorated credit". "Yearly billing gives you 17% off — equal to 2 months free." "Can I pause my subscription? No".

**5. Cancel**: the owner cancels from Manage subscription. Access runs to the end of the prepaid period. "Cancelling stops future charges only… If you cancel on or after your renewal date, that period has already been charged and is not refunded". No survey or retention offer mentioned.

**6. Refund**: "we have a no-refund policy… We do not provide refunds for reasons such as: Failure to cancel your subscription before renewal · Claims of unused time · Change of mind · Testing of paid features. Our free plan enables you to try out our form builder". The only exception is a long technical outage.

**7. Emails**: "After each successful payment, you will immediately receive an email with the invoice." Dunning and renewal reminder: not found.

---

### 3.12 Raycast

Sources: https://www.raycast.com/pricing [html][dom][shot]; https://manual.raycast.com/billing [html]; https://www.raycast.com/terms-of-service [html]. Read 8 Dec 2026.

**1. Pricing page** [shot]
- Switch "Monthly | **Yearly -20%**", **Yearly selected**. Cards show the yearly saving with a strikethrough: "$16 / month · ~~$240~~ $192 billed annually".
- 3 columns: Raycast Free "$0 / month", Raycast Pro+ (inner tabs Pro / Plus / Max), Teams Pro+ (inner tabs Free / Pro / Plus / Max).
- Highlight: Pro+ card is taller, centred and has the only white (filled) button, plus a badge icon.
- Limits: "3,000 credits of AI usage Included every month".
- Buttons: "Download" (Free), "Choose Pro+", "Choose Teams Pro+".
- FAQ: **accordion** ([markup] `aria-expanded="false"` buttons). Comparison table: yes. Tax and currency on the page: none found.

**2. Checkout**: Stripe (Terms: "we use Stripe, Inc. and its affiliates"). Manual: "You can either create an account first or start a new subscription right away" (both orders allowed). Pro+ and Max "don't include a trial and start billing right away"; Pro has a 7-day trial.

**3. Limit moment**: AI credits; "Unused monthly credits roll over for one extra billing cycle"; top-ups available. In-app wording: not found.

**4. Billing settings** (Account Settings): "Review available plan changes. Change your billing cycle from Monthly to Yearly. View and update your billing card/method. View your invoices. Cancel your subscription." "Upgrades take effect immediately. Downgrades take effect at your next billing renewal date". "You cannot make changes to a subscription if you have an invoice that is currently open."

**5. Cancel**: "You'll continue to receive your plan's benefits right up until your renewal date and will then revert to a Free account." Survey, retention and pause: not found.

**6. Refund** (Terms): "Subject to certain consumer rights to cancel during the cooling off period…, all payments are non-refundable and there are no refunds or credits for partially used subscription periods."

**7. Emails**: renewal (Terms): "**You will receive an email prior to the end of the then-current subscription period notifying you that your subscription will be automatically renewed**". The answer to "What happens if a payment fails?" did not load (it needs JavaScript).

---

### Patterns seen across products (12; "?" means not verified)

**Pricing page**
- **Default billing period:** yearly 7 of 12 (Buffer, Typefully, Publer, Later, Linear, Tally, Raycast); monthly 3 (Postiz, Plausible, Fathom); no switch, both shown or fixed 2 (Hypefury, Basecamp). Tally's default comes from a screenshot plus a price match.
- **How the yearly saving is said:** in months ("save 2 months", "2 months free", "12 months for the price of 10", "2 months off") 6 of 12 (Buffer, Hypefury, Publer, Plausible, Fathom, Tally); in percent 2 (Raycast "-20%", Later "3 months free | 25% off", which does both); generic 1 (Postiz "Save with yearly billing!"); not shown 3 (Typefully, Linear, Basecamp). Months and percent disagree between page and help centre at 2 (Buffer, Publer). A struck-through monthly price sits next to the yearly one at 2 (Publer, Raycast).
- **Free plan on the pricing page:** 7 of 12 (Buffer, Typefully, Publer, Linear, Basecamp, Tally, Raycast). The free card comes first, on the left, at 5 (Buffer, Typefully, Publer, Linear, Raycast). Basecamp and Tally lead with the free path above the paid cards. No free plan at 5 (Hypefury, Postiz, Plausible, Fathom, and Later on the page, although its help docs mention a Free plan).
- **Highlighted plan:** a named tag at 6 of 12 ("Recommended" Buffer, "Most picked" Hypefury, "Popular" Postiz, "Most Popular" Publer, "Most popular" Later, "Not sure? Start here" / "The sweet spot" Basecamp). Visual only, no words, at 3 (Typefully, Linear, Raycast). None at 3 (Plausible, Fathom, Tally?). Of the 9 that highlight, 6 pick the cheapest paid plan or the middle card (Buffer, Hypefury, Publer, Later, Basecamp, Raycast). Typefully picks its most expensive plan; Postiz and Linear pick the second most expensive.
- **One filled main button in the card row:** 5 (Hypefury, Typefully, Later, Linear, Raycast). Every paid card filled at 2 (Buffer, Publer, which has 3 button colours). Not judged at 5 (Postiz, whose buttons sit below long lists, and the pages not screenshotted).
- **Limits expressed as posts a month:** Typefully (10 / 1000 / 1500 posts/month), Later (30 / 180 per profile per month). As scheduled posts in the queue at one time: Buffer and Publer (10 per channel). As "unlimited posts": Postiz and Buffer's paid plans (Buffer's fair-use cap is 5000 per channel, stated in its FAQ). As AI posts: Hypefury. 4 of the 6 schedulers cap posts by channel or account, not per person.
- **Tax line on the page:** 4 of 12 (Buffer FAQ on VAT, Hypefury "excluding VAT", Publer "VAT not included", Later "applicable taxes are extra"). Fathom states the currency only ("Prices are in USD"). Local currency on the page: Plausible (Paddle lookup). Tally bills USD or EUR by IP. Everyone else is USD.
- **FAQ on the pricing page:** 9 of 12 have one; all 8 whose format could be checked are **accordions** (Buffer, Hypefury, Postiz, Later, Fathom, Basecamp, Tally, Raycast; every one from markup, none confirmed by eye); Publer's did not load. **Open FAQ: 0 of 12.** No FAQ on the page: Typefully, Plausible, Linear.
- **Comparison table:** 8 of 12 (Buffer, Typefully, Hypefury, Postiz, Later, Linear, Raycast, plus Basecamp's tooltip lists in part).
- **Trial:** 10 of 12 offer one (7 to 30 days). Only Tally runs no trial with a free plan instead, the same model as Builtiz. Card needed for the trial: Postiz, Later, Fathom (3). No card: Hypefury, Plausible, Basecamp (3). Not verified: Buffer, Typefully, Publer, Raycast.

**Checkout**
- Provider named: Stripe 5 (Buffer, Postiz (example in Terms), Fathom, Tally, Raycast); Paddle 2 (Plausible; Publer with PayPro Global); not named 5 (Typefully, Hypefury, Later, Linear, Basecamp).
- Sign up first: 11 of 12 (the CTAs go to signup or login). Raycast allows either order. No product sends a visitor straight to payment from the pricing page.
- Hosted vs overlay: not observable without an account (0 verified).

**Limits and upgrade**
- A clear written policy for going over a limit: 4 (Plausible, Fathom, Postiz, Buffer). The two calmest (Plausible, Fathom) **never stop collecting**: they warn early, wait two cycles, email several times, give a week, then lock only the view. An "80% warning" was not found at any product.

**Billing settings and cancelling**
- Self-serve plan change with proration explained: 8 of 12 (Buffer, Typefully, Postiz, Publer, Plausible, Linear, Fathom, Tally). A live "due now" figure before you confirm: Plausible ("Due now / Next payment") and Postiz ("Pay Today").
- Self-serve cancel: 12 of 12. Exit survey: 5 (Buffer, Typefully, Publer optional, Later, Postiz with 20 characters required). Retention discount: 1 (Postiz, 50% for 3 months). "Here is what you've done with us" screen: 1 (Buffer). Pause: 1 (Publer). Undo before the period ends: 3 (Buffer "Keep My Plan", Fathom "I changed my mind", Postiz).
- **What happens to scheduled posts on downgrade or cancel (schedulers only):** they still publish at Buffer (unless the channel is locked); not published or lost at Publer ("all your scheduled posts will be lost"), Later (posts over the volume) and Postiz ("Publishing stops"); not documented at Typefully and Hypefury.

**Refunds**
- A stated window: 4 (Buffer 7 days monthly / 30 days annual; Typefully 14 days; Publer 14 days on every payment; Postiz 1 month within 120 days, annual excluded). Non-refundable: 6 (Later, Plausible, Linear, Fathom, Tally, Raycast; Raycast and Fathom add an exception for consumer law). Generous at discretion: Basecamp. None stated: Hypefury.
- Self-serve refund button: 2 (Buffer, Typefully).

**Emails**
- Receipt or invoice email documented: 6 (Buffer, Typefully, Plausible, Tally, Linear, Fathom). Dunning documented: 4 (Buffer: 4 retries in 3 weeks; Plausible/Paddle: retries at 3, 5 and 7 days; Publer: 3 steps; Fathom: lock after 15 days). **Yearly renewal reminder documented: 2 (Fathom, Raycast).** Trial-ending email before the first charge: Fathom.

### Anti-patterns seen

1. **Lost work on downgrade.** Publer deletes every scheduled post when you drop to Free. Postiz quietly stops publishing and won't catch up. Later drops posts over the volume. All three are documented only in help articles, not on the pricing page.
2. **The product picks for you.** Postiz: "Postiz enforces the new limits immediately and picks for you" which channels to disable.
3. **Friction to leave.** Postiz requires a cancellation reason of "at least 20 characters" and shows a 50%-off retention offer first. Buffer's cancel flow has 7 steps, including an activity recap "in case you'd like to stay".
4. **Page and docs disagree on the discount.** Buffer: cards say "save 2 months", the FAQ says "20% discount". Publer: badge "2 months free", help says "20% discount". Basecamp: card $199, FAQ "$329/month". Tally: page $24, help $29 a month (same plan, different billing period, not labelled on the help page).
5. **"$0" wording on a card that needs a card.** Postiz's "Start for $0" on every paid plan, while the trial "requires a payment method".
6. **Sale code shipped to the page after the sale.** Hypefury's page data still holds the "Black Friday" 40%/25% offer on 8 Dec (not visible in my render).
7. **No monthly option, or the yearly saving hidden.** Typefully Creator is "Annual billing only". Linear shows yearly by default with no saving stated.
8. **Too many highlighted buttons.** Publer's row has 3 differently coloured filled buttons plus a tag, and a "Get started now" header button.
9. **Every FAQ is an accordion** (8 of 8 checked). Builtiz's open-FAQ rule has no peer here, which makes it a real difference.
10. **Refund policies that read as traps.** Tally lists "Change of mind" and "Testing of paid features" as refusals. Later's "may be subject to early termination fees".

