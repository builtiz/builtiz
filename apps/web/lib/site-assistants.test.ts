import { describe, expect, it } from 'vitest';
import { ASSISTANTS, ASSISTANTS_HREF, assistantPaths, shownAssistants, TEST_GOOD_DAYS, type Assistant } from './site-assistants';
import { sitemapXml } from './site-crawl';
import { SITE_SEO } from './site-seo';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const tested = (lastTested: string | null, state: Assistant['state'] = 'shown'): Assistant => ({ id: 'claude-code', name: 'Claude Code', state, lastTested });

describe('the list of AI assistants', () => {
  it('is hidden today: no assistant is shown, so no address, no sitemap line', () => {
    expect(shownAssistants()).toEqual([]);
    expect(assistantPaths()).toEqual([]);
    expect(sitemapXml('https://builtiz.com')).not.toContain('/assistants');
    for (const one of ASSISTANTS) expect(one.state, one.id).toBe('hidden');
  });

  it('shows an assistant only while it is marked shown and was tested in the last 90 days', () => {
    expect(TEST_GOOD_DAYS).toBe(90);
    expect(shownAssistants(day('2026-12-08'), [tested('2026-12-08')])).toHaveLength(1);
    expect(shownAssistants(day('2027-03-08'), [tested('2026-12-08')])).toHaveLength(1);
    expect(shownAssistants(day('2027-03-09'), [tested('2026-12-08')])).toHaveLength(0);
    expect(shownAssistants(day('2026-12-07'), [tested('2026-12-08')])).toHaveLength(0);
    expect(shownAssistants(day('2026-12-08'), [tested('2026-12-08', 'hidden')])).toHaveLength(0);
    expect(shownAssistants(day('2026-12-08'), [tested(null)])).toHaveLength(0);
    expect(shownAssistants(day('2026-12-08'), [tested('not a day')])).toHaveLength(0);
  });

  it('is drawn at /assistants, with its search fields ready, once one is shown', () => {
    expect(assistantPaths(day('2026-12-08'), [tested('2026-12-08')])).toEqual([{ href: ASSISTANTS_HREF }]);
    expect(ASSISTANTS_HREF).toBe('/assistants');
    expect(SITE_SEO).toHaveProperty(['/assistants']);
  });

  it('lists the first six decided on 2 Dec 2026, each at its own address', () => {
    expect(ASSISTANTS.map((one) => one.id)).toEqual(['claude', 'claude-code', 'codex', 'cursor', 'vs-code', 'antigravity']);
    for (const one of ASSISTANTS) expect(one.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});
