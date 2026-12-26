import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CANCEL_CONSEQUENCES,
  CANCEL_FALLBACK,
  CANCEL_PLAN_PATH,
  CANCEL_ROUTE_LABEL,
  CANCEL_ROUTE_PREFIX,
  CANCEL_ROUTE_SUFFIX,
  CANCEL_TIMING,
  cancellationAnswer,
} from './site-cancellation';

const page = (path: string) => readFileSync(new URL(`../app/(site)/site/${path}/page.tsx`, import.meta.url), 'utf8');
const publicPages = ['pricing', 'terms', 'refunds', 'support'].map(page);

describe('the public cancellation path', () => {
  it('uses one plain, complete answer', () => {
    expect(CANCEL_PLAN_PATH).toBe('/settings/plan');
    expect(cancellationAnswer()).toBe(
      `${CANCEL_ROUTE_PREFIX}${CANCEL_ROUTE_LABEL}${CANCEL_ROUTE_SUFFIX} ${CANCEL_FALLBACK} ${CANCEL_TIMING} ${CANCEL_CONSEQUENCES}`,
    );
    expect(cancellationAnswer()).toContain('Manage billing in Paddle');
    expect(cancellationAnswer()).toContain('hello@builtiz.com');
    expect(cancellationAnswer()).toContain('Nothing is deleted.');
  });

  it('keeps the route, fallback, timing and result on every public page', () => {
    for (const source of publicPages) {
      expect(source).toContain('CANCEL_PLAN_PATH');
      expect(source).toContain('CANCEL_ROUTE_LABEL');
      expect(source).toContain('CANCEL_FALLBACK');
      expect(source).toContain('CANCEL_TIMING');
      expect(source).toContain('CANCEL_CONSEQUENCES');
      expect(source).not.toContain('/sign-in');
    }
  });

  it('keeps every cancellation sentence to 20 words', () => {
    for (const sentence of cancellationAnswer().split(/(?<=[.?])\s+/)) {
      expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(20);
    }
  });
});
