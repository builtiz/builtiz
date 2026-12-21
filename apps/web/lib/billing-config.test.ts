import { describe, expect, it } from 'vitest';
import { FEATURES } from './site-claims';
import { paddleClientToken, paddlePortalUrl, readWebBilling } from './billing-config';

const portalId = 'cpl_' + 'a'.repeat(26);
const sandboxPortal = 'https://sandbox-customer-portal.paddle.com/' + portalId;
const livePortal = 'https://customer-portal.paddle.com/' + portalId;
const sandboxEnv = { PADDLE_SANDBOX_CLIENT_TOKEN: 'test_checkout_1', PADDLE_SANDBOX_PORTAL_URL: sandboxPortal };
const liveEnv = { BILLING: 'live', PADDLE_LIVE_CLIENT_TOKEN: 'live_checkout_1', PADDLE_LIVE_PORTAL_URL: livePortal };

describe('web billing configuration', () => {
  it('closes live checkout even with valid live and sandbox settings', () => {
    expect(FEATURES.billing).toBe(false);
    expect(readWebBilling({ ...sandboxEnv, ...liveEnv })).toEqual({ mode: 'live', checkout: null, portalHref: livePortal });
  });

  it('preserves existing sandbox configuration and supplies only sandbox checkout settings', () => {
    expect(readWebBilling(sandboxEnv)).toEqual({
      mode: 'sandbox', checkout: { mode: 'sandbox', token: 'test_checkout_1' }, portalHref: sandboxPortal,
    });
    expect(readWebBilling({ BILLING: 'sandbox' })).toEqual({ mode: 'sandbox', checkout: null, portalHref: null });
  });

  it('ignores config when explicitly off or given an unknown mode, and never infers live billing', () => {
    expect(readWebBilling({ ...sandboxEnv, ...liveEnv, BILLING: 'off' })).toBeNull();
    expect(readWebBilling({ ...sandboxEnv, ...liveEnv, BILLING: 'production' })).toBeNull();
    expect(readWebBilling({ ...liveEnv, BILLING: undefined })).toBeNull();
    expect(readWebBilling({ BILLING: 'live', ...sandboxEnv })).toEqual({ mode: 'live', checkout: null, portalHref: null });
  });

  it('accepts only the client token class for the selected mode', () => {
    for (const [mode, matching, other] of [
      ['sandbox', 'test_checkout_1', 'live_checkout_1'],
      ['live', 'live_checkout_1', 'test_checkout_1'],
    ] as const) {
      expect(paddleClientToken(mode, matching)).toBe(matching);
      for (const value of [other, matching + '\n', matching + ' ', matching.split('_')[0] + '_', 'pdl_sdbx_apikey_fake', undefined]) {
        expect(paddleClientToken(mode, value)).toBeNull();
      }
    }
  });

  it('accepts only the public portal homepage in the hosted environment', () => {
    expect(paddlePortalUrl('sandbox', sandboxPortal)).toBe(sandboxPortal);
    expect(paddlePortalUrl('live', livePortal + '/')).toBe(livePortal + '/');
    expect(paddlePortalUrl('live', sandboxPortal)).toBeNull();
    expect(paddlePortalUrl('sandbox', livePortal)).toBeNull();
    for (const value of [livePortal + '?token=abc', livePortal + '#abc', livePortal + '\n', livePortal + '/session',
      livePortal.replace('.com/', '.com.example.test/'), livePortal.replace('https:', 'http:'),
      livePortal.replace('.com/', '.com:443/'), livePortal.replace('https://', 'https://name@')]) {
      expect(paddlePortalUrl('live', value)).toBeNull();
    }
  });
});
