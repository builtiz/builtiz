import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_PAGES } from './site-pages';
import { SITE_SEO } from './site-seo';

describe('the public support page', () => {
  it('is listed for people and directory reviewers, with public search details and a real route', () => {
    expect(SITE_PAGES).toContainEqual({ href: '/support', label: 'Support', group: 'builtiz' });
    expect(SITE_SEO['/support']).toMatchObject({ title: 'Support' });
    expect(existsSync(join(__dirname, '../app/(site)/site/support/page.tsx'))).toBe(true);
  });
});
