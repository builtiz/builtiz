import { describe, expect, it } from 'vitest';
import { supportMessage } from './support-message';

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
