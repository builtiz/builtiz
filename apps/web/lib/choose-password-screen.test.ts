import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ChoosePasswordLinkRecovery } from '../components/sign-in/screens';

it.each(['dead', 'taken', 'closed'] as const)('gives a private invitation with %s a way to recover without public signup', (kind) => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind, privateLink: true, canSignUp: false }));
  expect(html).toContain('role="alert"');
  expect(html).toContain('href="/sign-in"');
  expect(html).not.toMatch(/href="\/create-account"|Set-up code|Continue with/);
  if (kind === 'taken') expect(html).toContain('Forgot password?');
  else expect(html).toContain('person who invited you');
});

it('explains that a used invitation may already have made an account', () => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind: 'dead', privateLink: true, canSignUp: false }));
  expect(html).toContain('already have been used');
  expect(html).toContain('If you chose a password, sign in.');
});

it('offers a reload and a way back to sign in after an unreachable invitation check', () => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind: 'unreachable', privateLink: true, canSignUp: false }));
  expect(html).toContain('Reload this page');
  expect(html).toContain('href="/sign-in"');
  expect(html).not.toContain('/create-account');
});

it.each([true, false])('offers another public signup only when available (%s)', (canSignUp) => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind: 'dead', privateLink: false, canSignUp }));
  expect(html.includes('href="/create-account"')).toBe(canSignUp);
  expect(html.includes('create your account again')).toBe(canSignUp);
  expect(html).toContain('href="/sign-in"');
});

it('stops offering account creation after a confirmed private signup with a lost session', () => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind: 'made', privateLink: true, canSignUp: false }));
  expect(html).toContain('Your account is made');
  expect(html).toContain('href="/sign-in"');
  expect(html).not.toContain('href="/create-account"');
});

it('asks for a sign-in check before retrying an uncertain private signup', () => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind: 'uncertain', privateLink: true, canSignUp: false }));
  expect(html).toContain('href="/sign-in"');
  expect(html).toContain('Reload this page');
  expect(html).not.toContain('href="/create-account"');
  expect(html.indexOf('href="/sign-in"')).toBeLessThan(html.indexOf('Reload this page'));
});

it.each(['made', 'taken', 'uncertain', 'closed'] as const)('gives a public email link a sign-in path after %s even if signup was open', (kind) => {
  const html = renderToStaticMarkup(createElement(ChoosePasswordLinkRecovery, { kind, privateLink: false, canSignUp: true }));
  expect(html).toContain('href="/sign-in"');
  expect(html).not.toMatch(/href="\/create-account"|invitation|invited you|Set-up code/);
  expect(html.includes('Reload this page')).toBe(kind === 'uncertain');
  if (kind === 'closed') expect(html).toContain('No account was created');
});
