import { describe, expect, it } from 'vitest';
import { supportMessage, supportReference } from './support-message';

describe('support email', () => {
  it('keeps entered content in the email body and escapes special characters', () => {
    const draft = supportMessage('Bug report', 'A & B\nProblem', 'ref #1');
    const url = new URL(draft.href);
    expect(url.pathname).toBe('hello@builtiz.com');
    expect(url.searchParams.get('subject')).toBe('Builtiz Bug report');
    expect(url.searchParams.get('body')).toBe('A & B\nProblem\n\nReference: ref #1');
  });
  it('does not include a reference the customer left blank', () => {
    expect(supportMessage('Help', 'Hello', '').body).toBe('Hello');
  });
});

it('accepts a single public error reference for the support handoff', () => {
  const value = '123e4567-e89b-42d3-a456-426614174000';
  expect(supportReference(value)).toBe(value);
  for (const input of [[value], value + '\n', 'private-canary', undefined]) expect(supportReference(input)).toBeNull();
});

it('pre-fills a validated billing reference for the support page', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: page } = await import('../app/(app)/settings/support/page');
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  const valid = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ ref: reference }) }));
  expect(valid).toContain('<option selected="">Billing</option>');
  expect(valid).toContain(`value="${reference}"`);
  const invalid = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ ref: 'private-canary' }) }));
  expect(invalid).toContain('<option selected="">Help</option>');
  expect(invalid).not.toContain('private-canary');
});
