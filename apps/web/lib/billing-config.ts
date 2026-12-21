import { PAID_CHECKOUT_READY } from '@builtiz/contracts';

export type PaddleMode = 'sandbox' | 'live';
export type PaddleCheckoutConfig = { mode: PaddleMode; token: string };

interface WebBilling {
  mode: PaddleMode;
  checkout: PaddleCheckoutConfig | null;
  portalHref: string | null;
}

const TOKENS: Record<PaddleMode, RegExp> = {
  sandbox: /^test_[a-zA-Z0-9_]+$/,
  live: /^live_[a-zA-Z0-9_]+$/,
};

const PORTALS: Record<PaddleMode, RegExp> = {
  sandbox: /^https:\/\/sandbox-customer-portal\.paddle\.com\/cpl_[a-z0-9]{26}\/?$/,
  live: /^https:\/\/customer-portal\.paddle\.com\/cpl_[a-z0-9]{26}\/?$/,
};

export function paddleClientToken(mode: PaddleMode, value: string | undefined): string | null {
  return value && value.trim() === value && TOKENS[mode]?.test(value) ? value : null;
}

/** Only a public Paddle portal homepage, which verifies the customer by email. */
export function paddlePortalUrl(mode: PaddleMode, value: string | undefined): string | null {
  return value && value.trim() === value && PORTALS[mode]?.test(value) ? value : null;
}

export function allowsPaddleCheckout(mode: PaddleMode): boolean {
  return mode === 'sandbox' || (mode === 'live' && PAID_CHECKOUT_READY);
}

/** New live purchases require self-service billing. Existing payment links only need the SDK. */
export function checkoutForPurchase(billing: WebBilling | null): PaddleCheckoutConfig | null {
  if (!billing || (billing.mode === 'live' && !billing.portalHref)) return null;
  return billing.checkout;
}

/** Called on the server at request time. Only the validated public config is sent to the browser. */
export function readWebBilling(env: Record<string, string | undefined>): WebBilling | null {
  const mode = env.BILLING?.trim().toLowerCase();
  if (mode === 'live') {
    const token = allowsPaddleCheckout(mode) ? paddleClientToken(mode, env.PADDLE_LIVE_CLIENT_TOKEN) : null;
    // The portal stays available when acquisitions are paused.
    return { mode, checkout: token ? { mode, token } : null, portalHref: paddlePortalUrl(mode, env.PADDLE_LIVE_PORTAL_URL) };
  }
  if (mode && mode !== 'sandbox') return null;

  // Existing web-only sandbox deployments configure the token or portal without setting BILLING.
  const token = paddleClientToken('sandbox', env.PADDLE_SANDBOX_CLIENT_TOKEN);
  const portalHref = paddlePortalUrl('sandbox', env.PADDLE_SANDBOX_PORTAL_URL);
  if (!mode && !token && !portalHref) return null;
  return { mode: 'sandbox', checkout: token ? { mode: 'sandbox', token } : null, portalHref };
}
