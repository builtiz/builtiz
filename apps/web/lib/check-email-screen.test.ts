import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { CheckEmailScreen } from '../components/sign-in/screens';
import { SETUP_CODE_GONE, UNREACHABLE } from './sign-in-words';
import { signUpLinkProblem } from './sign-up-link-problem';
import * as pieces from '../components/sign-in/pieces';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ email: 'sample@builtiz.test', next: '/drafts' }),
}));

afterEach(() => vi.restoreAllMocks());

it.each([undefined, null])('does not promise a link before options are known (%s)', (options) => {
  vi.spyOn(pieces, 'useSignInOptions').mockReturnValue(options);
  const html = renderToStaticMarkup(createElement(CheckEmailScreen));
  expect(html).not.toMatch(/We sent|Resend email|choose your password|sample@builtiz.test/);
  if (options === null) {
    expect(html).toMatch(/<button[^>]*>Check again<\/button>/);
    expect(html).toContain('/sign-in?next=%2Fdrafts');
  }
});

it.each([
  { signUps: 'closed', email: true },
  { signUps: 'open', email: false },
  { signUps: 'set_up', email: false },
  { signUps: 'closed', email: false },
] as const)('offers no sign-up link or resend when signUps=$signUps and email=$email', ({ signUps, email }) => {
  vi.spyOn(pieces, 'useSignInOptions').mockReturnValue({ signUps, email, networks: [] });
  const html = renderToStaticMarkup(createElement(CheckEmailScreen));
  expect(html).not.toMatch(/We sent|Resend email|choose your password|sample@builtiz.test/);
  expect(html).not.toContain('Check your email');
  expect(html).toContain('/sign-in?next=%2Fdrafts');
});

it.each(['open', 'set_up'] as const)('describes a possible link without promising delivery on %s', (signUps) => {
  vi.spyOn(pieces, 'useSignInOptions').mockReturnValue({ signUps, email: true, networks: [] });
  const html = renderToStaticMarkup(createElement(CheckEmailScreen));
  expect(html).not.toContain('We sent a link');
  expect(html).toContain('sample@builtiz.test');
  expect(html).toContain('24 hours');
  expect(html).toContain('Resend email');
  expect(html.includes('/set-up')).toBe(signUps === 'set_up');
});

it('distinguishes an expired set-up code from an outage when requesting or resending a link', () => {
  const email = 'test@builtiz.test';
  expect(signUpLinkProblem({ kind: 'refused', needsSetupCode: true }, email)).toBe(SETUP_CODE_GONE);
  expect(signUpLinkProblem({ kind: 'unreachable' }, email)).toBe(UNREACHABLE);
  expect(signUpLinkProblem({ kind: 'too_many', seconds: 60 }, email)).toContain('1 minute');
  expect(signUpLinkProblem({ kind: 'ok' }, email)).toBeNull();
});
