import { describe, expect, it } from 'vitest';
import { clientAddress, planCall, type Call } from './proxy-rules';

const ID = '11111111-2222-4333-8444-555555555555';
const own = 'https://app.builtiz.test';
const call = (method: string, path: string, more: Partial<Call> = {}): Call => ({
  method,
  path: path.split('/').filter(Boolean),
  origin: own,
  ownOrigin: own,
  host: 'app.builtiz.test',
  contentType: method === 'GET' || method === 'DELETE' ? null : 'application/json',
  clientHeader: 'web',
  fetchSite: 'same-origin',
  ...more,
});
const forwarded = (method: string, path: string, more: Partial<Call> = {}) => {
  const plan = planCall(call(method, path, more));
  return plan.kind === 'forward' ? plan.path : `refused ${plan.status}`;
};

describe('what the proxy passes on', () => {
  it('passes on the drafts calls, and nothing else under drafts', () => {
    expect(forwarded('GET', 'drafts')).toBe('/api/drafts');
    expect(forwarded('POST', 'drafts')).toBe('/api/drafts');
    expect(forwarded('GET', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('PATCH', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('DELETE', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('POST', `drafts/${ID}/restore`)).toBe(`/api/drafts/${ID}/restore`);
    expect(forwarded('GET', 'drafts/not-an-id')).toBe('refused 404');
    expect(forwarded('GET', `drafts/${ID}/restore`)).toBe('refused 404');
    expect(forwarded('POST', `drafts/${ID}/anything`)).toBe('refused 404');
    expect(forwarded('DELETE', 'drafts')).toBe('refused 404');
  });

  it('passes on the sign-in calls this app uses, by name', () => {
    expect(forwarded('POST', 'auth/sign-in/email')).toBe('/api/auth/sign-in/email');
    expect(forwarded('POST', 'auth/sign-out')).toBe('/api/auth/sign-out');
    expect(forwarded('GET', 'auth/list-sessions')).toBe('/api/auth/list-sessions');
    expect(forwarded('GET', 'auth/callback/google')).toBe('/api/auth/callback/google');
    expect(forwarded('GET', 'auth/reset-password/some-token_1')).toBe('/api/auth/reset-password/some-token_1');
    expect(forwarded('GET', 'me')).toBe('/api/me');
    expect(forwarded('GET', 'sign-in-options')).toBe('/api/sign-in-options');
    expect(forwarded('POST', 'setup')).toBe('/api/setup');
    expect(forwarded('POST', 'password')).toBe('/api/password');
  });

  it("does not pass on the sign-in library's other addresses, or any other API address", () => {
    for (const path of ['auth/update-user', 'auth/delete-user', 'auth/change-email', 'auth/get-access-token', 'auth/admin/list-users', 'auth/callback/google/extra', 'auth/callback/..%2Fme']) {
      expect([path, forwarded('POST', path)]).toEqual([path, 'refused 404']);
      expect([path, forwarded('GET', path)]).toEqual([path, 'refused 404']);
    }
    for (const path of ['posts', 'status', 'healthz', 'me/extra', 'auth', '']) {
      expect([path, forwarded('GET', path)]).toEqual([path, 'refused 404']);
    }
    expect(forwarded('GET', 'auth/sign-in/email')).toBe('refused 404');
    expect(forwarded('POST', 'me')).toBe('refused 404');
  });
});

describe('a call from another site', () => {
  it('is refused when the browser names another site', () => {
    expect(forwarded('POST', 'drafts', { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('GET', 'drafts', { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('POST', 'auth/sign-out', { origin: 'https://evil.example' })).toBe('refused 403');
  });

  it('is refused for a change when the browser calls it cross-site, or the page did not add its header', () => {
    expect(forwarded('POST', 'auth/sign-out', { origin: null, fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'drafts', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('DELETE', `drafts/${ID}`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'auth/sign-in/email', { clientHeader: 'something-else' })).toBe('refused 403');
  });

  it('lets a network send the person back, which is a cross-site visit that changes nothing here by itself', () => {
    expect(forwarded('GET', 'auth/callback/github', { origin: null, fetchSite: 'cross-site', clientHeader: null })).toBe('/api/auth/callback/github');
    expect(forwarded('GET', 'auth/verify-email', { origin: null, fetchSite: 'none', clientHeader: null })).toBe('/api/auth/verify-email');
  });

  it('passes on only JSON bodies', () => {
    expect(forwarded('POST', 'drafts', { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
    expect(forwarded('POST', 'auth/sign-in/email', { contentType: 'text/plain' })).toBe('refused 415');
    expect(forwarded('POST', 'drafts', { contentType: 'application/json; charset=utf-8' })).toBe('/api/drafts');
  });
});

describe("the caller's address", () => {
  it("is the host's own report first, then the first address listed, and nothing that is not an address", () => {
    expect(clientAddress('198.51.100.4', '203.0.113.9, 10.0.0.1')).toBe('198.51.100.4');
    expect(clientAddress(null, '203.0.113.9, 10.0.0.1')).toBe('203.0.113.9');
    expect(clientAddress(null, '2001:db8::1')).toBe('2001:db8::1');
    expect(clientAddress(null, null)).toBeUndefined();
    expect(clientAddress(null, 'not an address; drop table')).toBeUndefined();
  });
});
