import { CHOICES } from './assistants';
import { ASSISTANT_PAGES, connectionGuide } from './site-assistant-pages';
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

describe('assistant guides', () => {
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
    expect(visible).toContain(assistant === 'codex' ? 'Check your connection' : 'Save your first draft');
    expect(visible).not.toContain('What happens');
    expect(article).toContain('What happens');
    expect(visible).not.toContain('Check step 1');
    if (assistant !== 'codex') expect(article).toContain('Check step 1');
    expect(article).toContain('Last tested in');
  });

  it('opts in only Codex and keeps all four examples separate from setup', async () => {
    expect(Object.keys(ASSISTANT_PAGES).filter((id) => ASSISTANT_PAGES[id]?.connect?.guide)).toEqual(['codex']);
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'codex' }) }));
    const example = html.split('<fieldset')[1]!.split('</fieldset>')[0]!;
    expect(example.match(/type="radio"/g)).toHaveLength(4);
    expect(example).toMatch(/checked=""[^>]*value="event"|value="event"[^>]*checked=""/);
    expect(example).toContain('/site/calendar-week-phone.webp');
    expect(example.replace(/<[^>]*>/g, '')).toContain('Friday at 2 PM');
    expect(example).toContain('The time is a suggestion. Nothing is scheduled.');
    expect(example).toContain('Join us for a free photo walk');
    expect(example).toContain('Saturday’s photo walk is on.');
    expect(example).toContain('Launch');
    expect(example).toContain('Upcoming');
    expect(example).not.toMatch(/<button|<form/);
    expect(html).toContain('href="/assistants#draft-example"');
  });

  it('can render a form client from data alone without enabling it for visitors', async () => {
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const source = ASSISTANT_PAGES.chatgpt!;
    const original = source.connect!;
    try {
      source.connect = { ...original, ...connectionGuide('Choose @Builtiz in the chat.') };
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'chatgpt' }) }));
      expect(html).toContain('Connect ChatGPT to Builtiz');
      expect(html).toContain('Connect in 3 steps');
      expect(html).toContain('Show the setup screen');
      expect(html).toContain('Choose @Builtiz in the chat.');
      expect(html).not.toContain('codex mcp add');
    } finally {
      source.connect = original;
    }
  });

  it.each(['open', 'closed'])('starts Codex with setup and a read-only check when registration is %s', async (mode) => {
    vi.stubEnv('SIGNUPS', mode);
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant: 'codex' }) }));
    const main = html.split('<article')[1]!;
    expect(html).toContain('"name":"Connect Codex to Builtiz"');
    expect(main).toContain('Connect Codex to Builtiz');
    expect(main).toContain('turn one idea into posts for each network');
    expect(main).toContain('Save them as drafts or schedule them in Builtiz.');
    expect(html).not.toMatch(/pull request|what you ship|bug fix/i);
    expect(main).toContain('No extra AI fees from Builtiz.');
    expect(main.includes('Builtiz is not open to new accounts yet.')).toBe(mode === 'closed');
    expect(main).toContain('You need a Builtiz account.');
    expect(main).toContain('0.147 or later');
    expect(main).toContain('Already connected in ChatGPT');
    expect(main.indexOf('href="#check"')).toBeLessThan(main.indexOf('codex mcp add'));
    const sections = ['id="connect"', 'codex mcp add', CHOICES[0].label, CHOICES[1].label, 'Successfully logged in.', 'id="check"', 'Which social accounts do I have connected to Builtiz?', 'id="prompts"', 'id="help"'];
    let previous = -1;
    for (const part of sections) {
      expect(main.indexOf(part), part).toBeGreaterThan(previous);
      previous = main.indexOf(part);
    }
    expect(main).toContain('Existing connections use your saved choice.');
    expect(main).toContain('haven’t connected any yet');
    expect(main).not.toContain('Save a draft in Builtiz that says');
    expect(main).not.toContain('20 minutes');
    expect(main).not.toContain('id="questions"');
    const help = main.split('id="help"')[1]!;
    expect(help).toContain('~/.codex/config.toml');
    expect(help.replace(/<details[\s\S]*?<\/details>/g, '')).not.toContain('config.toml');
    expect(help).toContain('Builtiz can’t see your chat');
  });

  it.each(['open', 'closed'])('finishes the local example before offering another when registration is %s', async (mode) => {
    vi.stubEnv('SIGNUPS', mode);
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    for (const [assistant, count] of [['claude', 3], ['claude-code', 3], ['chatgpt', 3]] as const) {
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
      expect(visibleSetup).toContain('Choose &quot;Drafts only&quot;, then press Allow');
      expect(visibleSetup).toContain('Existing connections use your saved choice.');
      expect(visibleSetup).toContain('can’t schedule or post');
      expect(html).toContain('without a social account');
      expect(html).not.toContain('Delete app');
      expect(html).not.toContain('id="check"');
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
