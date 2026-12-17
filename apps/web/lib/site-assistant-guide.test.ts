import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Next supplies dimensions when importing a picture. Vitest normally returns only a URL.
vi.mock('../app/(site)/site/assistants/[assistant]/pictures', () => {
  const pictures = Object.fromEntries(['claude', 'claude-code', 'codex', 'chatgpt'].map((id) => [id, { src: '/' + id + '.webp', width: 800, height: 600 }]));
  return { ASSISTANT_PICTURES: pictures, APPROVALS_PHONE_PICTURES: pictures, CHAT_PICTURES: pictures, ALLOW_PICTURES: pictures, FORM_PICTURES: pictures };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the first draft in each assistant guide', () => {
  it.each(['open', 'closed'])('finishes the local example before offering another when registration is %s', async (mode) => {
    vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') });
    vi.stubEnv('SIGNUPS', mode);
    vi.stubEnv('SITE_HOST', 'builtiz.test');
    vi.stubEnv('APP_URL', 'https://app.builtiz.test');
    const { default: guide } = await import('../app/(site)/site/assistants/[assistant]/page');
    for (const [assistant, count] of [['claude', 3], ['claude-code', 3], ['chatgpt', 3], ['codex', 2]] as const) {
      const html = renderToStaticMarkup(await guide({ params: Promise.resolve({ assistant }) }));
      expect(html, assistant).toContain(`Connect in ${count} steps`);
      const prompt = html.indexOf('Save a draft in Builtiz that says');
      const result = html.indexOf('Nothing was scheduled.', prompt);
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
