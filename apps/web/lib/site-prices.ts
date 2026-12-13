/**
 * The plans as the public pages read them (`docs/site-guide.md`). One list for the page, the app and the API: the
 * limits and the US dollar prices live in `packages/contracts`; each country's own price lives at the payment
 * provider and reaches the page with checkout.
 */
export { PLAN_NAMES, PLAN_PRICES_USD, PLANS, type PlanLimits, type PlanName } from '@builtiz/contracts';
