import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASSISTANT_PAGES } from './site-assistant-pages';
import captureList from './site-captures.json';
import { ADDRESS, ASSISTANTS, ASSISTANTS_HREF, assistantHref, assistantPaths, isShown, pickerChoices, shownAssistants, stepWith, TEST_GOOD_DAYS, type Assistant } from './site-assistants';
import { sitemapXml } from './site-crawl';
import { SHARED_ROUTES } from './site-host';
import { networkPages } from './site-networks';
import { SITE_SEO } from './site-seo';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const one = ASSISTANTS[1]!;
const tested = (lastTested: string | null): Assistant => ({ ...one, lastTested });

describe('which assistants are shown', () => {
  it('names no UNTESTED assistant anywhere: no address, no sitemap line, no step in Settings', () => {
    const untested = ASSISTANTS.filter((assistant) => assistant.lastTested === null);
    const sitemap = sitemapXml('https://builtiz.com');
    const choices = pickerChoices('https://app.builtiz.com/mcp', new Date()).map((choice) => choice.id);
    for (const assistant of untested) {
      expect(shownAssistants().map((one) => one.id), assistant.id).not.toContain(assistant.id);
      expect(sitemap, assistant.id).not.toContain(assistantHref(assistant));
      expect(choices, assistant.id).not.toContain(assistant.id);
    }
    // The list itself is drawn only while one is shown.
    expect(sitemap.includes('<loc>https://builtiz.com/assistants</loc>')).toBe(shownAssistants().length > 0);
  });

  it('shows an assistant from one line, its test day, for 90 days counted by the calendar', () => {
    expect(TEST_GOOD_DAYS).toBe(90);
    expect(isShown(tested('2026-12-08'), day('2026-12-08'))).toBe(true);
    expect(isShown(tested('2026-12-08'), day('2027-03-08'))).toBe(true);
    expect(isShown(tested('2026-12-08'), day('2027-03-09'))).toBe(false);
    expect(isShown(tested('2026-12-08'), day('2026-12-07'))).toBe(false);
    expect(isShown(tested(null), day('2026-12-08'))).toBe(false);
    expect(isShown(tested('not a day'), day('2026-12-08'))).toBe(false);
    expect(isShown(tested('2026-02-31'), day('2026-03-04'))).toBe(false);
  });

  it('draws the list and the page of a shown assistant, and nothing for one that is not', () => {
    const all = [tested('2026-12-08'), { ...ASSISTANTS[0]!, lastTested: null }];
    expect(assistantPaths(day('2026-12-08'), all)).toEqual([{ href: ASSISTANTS_HREF }, { href: '/assistants/claude-code' }]);
    expect(assistantHref(one)).toBe('/assistants/claude-code');
    expect(SITE_SEO).toHaveProperty([ASSISTANTS_HREF]);
  });
});

describe('the step in Settings', () => {
  it('never offers an untested assistant\'s step: Settings keeps the address to paste', () => {
    const all = [tested('2026-12-08'), { ...ASSISTANTS[0]!, lastTested: null }];
    const choices = pickerChoices('https://app.builtiz.com/mcp', day('2026-12-08'), all);
    expect(choices.map((choice) => choice.id)).toEqual(['claude-code']);
    expect(choices[0]!.steps[0]!.copy).toBe('claude mcp add --transport http builtiz https://app.builtiz.com/mcp');
    expect(choices[0]!.steps).toHaveLength(1 + one.steps.length);
    expect(pickerChoices('https://app.builtiz.com/mcp', day('2027-06-01'), all)).toEqual([]);
  });

  it('fills Builtiz\'s address into every step that copies it, and leaves no placeholder', () => {
    for (const assistant of ASSISTANTS) {
      for (const step of [assistant.step, ...assistant.steps]) {
        const filled = stepWith(step, 'https://app.builtiz.com/mcp');
        expect(filled.copy ?? '', assistant.id).not.toContain(ADDRESS);
        expect(filled.words, assistant.id).not.toContain(ADDRESS);
      }
      // The first step always carries the address: it is the one Settings shows with Copy.
      expect(assistant.step.copy, assistant.id).toContain(ADDRESS);
    }
  });
});

describe('what every assistant needs before it can be shown', () => {
  it('lists the first six decided on 2 Dec 2026 and the four added on 8 Dec, each at its own address, none shared with the app', () => {
    expect(ASSISTANTS.map((assistant) => assistant.id)).toEqual(['claude', 'claude-code', 'codex', 'grok-build', 'vs-code', 'antigravity', 'chatgpt', 'devin-desktop', 'gemini-cli', 'zed']);
    for (const assistant of ASSISTANTS) {
      expect(assistant.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(SHARED_ROUTES.assistants).not.toContain(assistant.id);
    }
  });

  it('has its own picture: Approvals with a draft "From {its name}", taken by the capture job and imported for its page', () => {
    const pictures = readFileSync(join(__dirname, '..', 'app/(site)/site/assistants/[assistant]/pictures.ts'), 'utf8');
    for (const assistant of ASSISTANTS) {
      const capture = (captureList.captures as { id: string; assistant?: string; alt: string }[]).find((one) => one.id === `approvals-${assistant.id}`);
      expect(capture?.assistant, assistant.id).toBe(assistant.name);
      expect(capture?.alt, assistant.id).toContain(`From ${assistant.name}`);
      expect(pictures, assistant.id).toContain(`'${assistant.id}':`);
    }
  });

  it('has its steps from its maker\'s own page, with the day they were read', () => {
    for (const assistant of ASSISTANTS) {
      expect(assistant.source.url, assistant.id).toMatch(/^https:\/\//);
      expect(assistant.source.readOn, assistant.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const step of [assistant.step, ...assistant.steps]) expect(step.words, assistant.id).toMatch(/^[A-Z].*[.?]$/);
    }
  });

  it('has its page written: limits, 3 to 5 prompts, how to disconnect, and 4 questions or more', () => {
    for (const assistant of ASSISTANTS) {
      const page = ASSISTANT_PAGES[assistant.id];
      expect(page, assistant.id).toBeDefined();
      expect(page!.limits.length, assistant.id).toBeGreaterThan(0);
      expect(page!.prompts.length, assistant.id).toBeGreaterThanOrEqual(3);
      expect(page!.prompts.length, assistant.id).toBeLessThanOrEqual(5);
      expect(page!.faq.length, assistant.id).toBeGreaterThanOrEqual(4);
      expect(new Set(page!.faq.map((item) => item.q)).size, assistant.id).toBe(page!.faq.length);
    }
    expect(Object.keys(ASSISTANT_PAGES).sort()).toEqual(ASSISTANTS.map((assistant) => assistant.id).sort());
  });

  it('shares no more than half its runs of 5 words with another assistant page or a network page', () => {
    const runs = (text: string) => {
      const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
      const all = new Set<string>();
      for (let i = 0; i + 5 <= words.length; i += 1) all.add(words.slice(i, i + 5).join(' '));
      return all;
    };
    const assistantText = (assistant: Assistant) => {
      const page = ASSISTANT_PAGES[assistant.id]!;
      return [page.lead, assistant.step.words, ...assistant.steps.map((step) => step.words), ...page.limits, ...page.prompts, page.disconnect, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ');
    };
    const pages = [
      ...ASSISTANTS.map((assistant) => ({ id: assistant.id, runs: runs(assistantText(assistant)) })),
      ...networkPages().map((page) => ({ id: page.slug, runs: runs([...page.steps, ...page.limits, ...page.access, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ')) })),
    ];
    for (const a of pages.slice(0, ASSISTANTS.length)) {
      for (const b of pages) {
        if (a === b) continue;
        const shared = [...a.runs].filter((run) => b.runs.has(run)).length;
        expect(shared / a.runs.size, `${a.id} against ${b.id}`).toBeLessThan(0.5);
      }
    }
  });
});
