import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/public/site/calendar-week-phone.webp', () => ({ default: { src: '/site/calendar-week-phone.webp', width: 940, height: 700 } }));

// Next supplies dimensions when importing a picture. Vitest normally returns only a URL.
vi.mock('../app/(site)/site/assistants/[assistant]/pictures', () => {
  const pictures = Object.fromEntries(['claude', 'claude-code', 'codex', 'chatgpt'].map((id) => [id, { src: '/' + id + '.webp', width: 800, height: 600 }]));
  return { ASSISTANT_PICTURES: pictures, APPROVALS_PHONE_PICTURES: pictures, CHAT_PICTURES: pictures, ALLOW_PICTURES: pictures, FORM_PICTURES: pictures };
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') });
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  vi.stubEnv('NEXT_PUBLIC_MCP_URL', 'https://app.builtiz.test/mcp');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the first draft in each assistant guide', () => {
  it.each<[string, string]>([
    ['claude', 'https://app.builtiz.test/mcp'],
    ['chatgpt', 'https://app.builtiz.test/mcp'],
    ['claude-code', 'claude mcp add --transport http --scope user builtiz https://app.builtiz.test/mcp'],
    ['codex', 'codex mcp add builtiz --url https://app.builtiz.test/mcp'],
  ])('offers the %s setup text once and keeps the checks optional', async (assistant, setupText) => {
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
    const article = html.split('<article')[1]!;
    const visible = article.replace(/<details(?![^>]*\bopen\b)[\s\S]*?<\/details>/g, '');
    // Terminal flags have their own spans to keep them together on a phone.
    expect(visible.replace(/<[^>]+>/g, '').split(setupText)).toHaveLength(2);
    expect(visible).toContain('Save your first draft');
    expect(visible).not.toContain('What happens');
    expect(article).toContain('What happens');
    expect(visible).not.toContain('Check step 1');
    expect(article).toContain('Check step 1');
    expect(article).toContain('Last tested in');
  });

  it('shows the Calendar and Approvals as separate examples without taking any action', async () => {
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'codex' }) }));
    const example = html.split('<fieldset')[1]!.split('</fieldset>')[0]!;
    expect(example.match(/type="radio"/g)).toHaveLength(2);
    expect(example).toMatch(/checked=""[^>]*value="schedule"|value="schedule"[^>]*checked=""/);
    expect(example).toContain('/site/calendar-week-phone.webp');
    expect(example.replace(/<[^>]*>/g, '')).toContain('Friday at 2 PM');
    expect(example).toContain('In Approvals, the time is a suggestion. Nothing is scheduled.');
    expect(example).not.toMatch(/<button|<form/);
    expect(example.match(/href="[^"]+\.webp"/g)).toHaveLength(2);
  });

  it.each(['open', 'closed'])('finishes the local example before offering another when registration is %s', async (mode) => {
    vi.stubEnv('SIGNUPS', mode);
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    for (const [assistant, count] of [['claude', 3], ['claude-code', 3], ['chatgpt', 3], ['codex', 2]] as const) {
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      expect(html, assistant).toContain(`Connect in ${count} steps`);
      const prompt = html.indexOf('Save a draft in Builtiz that says');
      const result = html.indexOf('confirms it saved the draft', prompt);
      const header = html.split(/<header[^>]*>/)[1]!.split('</header>')[0]!;
      expect(header).toContain('You need a Builtiz account.');
      expect(header).toContain('No extra AI fees from Builtiz.');
      expect(header).toContain('href="#first-draft"');
      expect(header).not.toContain('<button');
      const setup = html.split('id="connect"')[1]!.split('</section>')[0]!;
      const first = setup.split('</li>')[0]!;
      expect(first.match(/<button/g)).toHaveLength(1);
      expect(first).toContain('https://app.builtiz.test/mcp');
      const visibleSetup = setup.replace(/<details[\s\S]*?<\/details>/g, '');
      if (assistant === 'codex') {
        expect(header).toContain('Schedule social posts from Codex');
        expect(visibleSetup).toContain('Schedule after you confirm in the chat');
        expect(visibleSetup).toContain('Select the accounts Codex can post to');
        expect(visibleSetup).toContain('or choose &quot;Drafts only&quot;');
        expect(setup).toContain('Existing connections use your saved choice.');
        expect(html).not.toContain('Choose “Drafts only” for this guide.');
        expect(html).toContain('Ready to schedule?');
      } else {
        expect(visibleSetup).toContain('Choose &quot;Drafts only&quot;, then press Allow');
        expect(visibleSetup).toContain('Existing connections use your saved choice.');
        expect(visibleSetup).toContain('can’t schedule or post');
      }
      expect(html).toContain('without a social account');
      expect(html).not.toContain('Delete app');
      if (assistant === 'codex') {
        expect(header).toContain('0.147 or later');
        expect(setup).toContain('Already connected in ChatGPT?');
        expect(setup.indexOf('Already connected in ChatGPT?')).toBeLessThan(setup.indexOf('codex mcp add'));
      }
      if (assistant === 'chatgpt') expect(header).toContain('web browser');
      if (assistant === 'claude') expect(header).toContain('Team or Enterprise');
      if (assistant === 'claude-code') expect(first).toContain('all your projects');
      const next = 'href="/assistants#draft-example"';
      expect(prompt, assistant).toBeGreaterThan(0);
      expect(result, assistant).toBeGreaterThan(prompt);
      expect(html.split(next), assistant).toHaveLength(2);
      const prompts = html.indexOf('id="prompts"');
      expect(prompts, assistant).toBeGreaterThan(result);
      expect(html.indexOf(next), assistant).toBeGreaterThan(prompts);
      expect(html.includes('href="https://app.builtiz.test/approvals"'), assistant).toBe(mode === 'open');
      expect(html, assistant).not.toContain('Added an MCP server before?');
      expect(html, assistant).not.toContain('To check that it works');
    }
  });
});
