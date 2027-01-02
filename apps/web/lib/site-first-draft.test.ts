import { renderedText } from './rendered-text.test-helper';
import { GuideList, matchingGuides } from '../app/(site)/site/assistants/guide-list';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MCP_CHECK } from './assistant-step';
import { ASSISTANTS, shownAssistants } from './site-assistants';
import { CLOSED_WORDS } from './site-claims';
import { sampleTopics } from './site-draft-examples';
import { liveNetworkNames, networksSentence } from './site-claims';
import { pageMetadata } from './site-map';
import { assistantsStructuredData } from './site-structured-data';

const walked = new Date('2026-12-12T12:00:00Z');

async function directory(phase: 'open' | 'closed' | 'first-person' | undefined, now = walked) {
  vi.useFakeTimers({ now });
  vi.stubEnv('SIGNUPS', phase);
  vi.stubEnv('SITE_HOST', 'builtiz.test');
  vi.stubEnv('APP_URL', 'https://app.builtiz.test');
  const { default: AssistantsPage } = await import('../app/(site)/site/assistants/page');
  return renderToStaticMarkup(createElement(AssistantsPage));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('finding a setup guide', () => {
  it.each([walked, new Date('2027-01-01T12:00:00Z'), new Date('2027-01-02T12:00:00Z')])('lists the same public names in the grid and structured data before the demo on %s', async (now) => {
    const html = await directory('open', now);
    const names = shownAssistants(now).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const setup = html.split('id="assistants"')[1]!.split('</ul>')[0]!;
    expect(html.indexOf('id="assistants"')).toBeLessThan(html.indexOf('id="first-draft-title"'));
    expect(html.indexOf('id="assistants"')).toBeLessThan(html.indexOf('id="draft-example"'));
    expect(setup).not.toContain('type="search"');
    const hero = html.split('id="assistants"')[0]!;
    expect(hero).toContain('data-assistant-mascot');
    const featured = [...hero.matchAll(/href="\/assistants\/([^"]+)"/g)].map((match) => match[1]);
    expect(featured).toHaveLength(Math.min(4, names.length));
    expect(new Set(featured).size).toBe(featured.length);
    expect(names.map((one) => one.id)).toEqual(expect.arrayContaining(featured));
    const labels = renderedText(setup);
    for (const { name } of names) expect(labels).toContain(name);
    expect([...setup.matchAll(/href="\/assistants\/([^"]+)"/g)].map((match) => match[1])).toEqual(names.map((one) => one.id));
    const graph = JSON.parse(html.split('application/ld+json">')[1]!.split('</script>')[0]!)['@graph'];
    const list = graph.find((entry: { '@type': string }) => entry['@type'] === 'CollectionPage').mainEntity;
    expect(list.itemListElement).toEqual(names.map(({ id, name }, i) => ({
      '@type': 'ListItem', position: i + 1, name, url: `https://builtiz.test/assistants/${id}`,
    })));
  });

  it('keeps 16 links available without scripts and filters locally above eight guides', () => {
    const guides = Array.from({ length: 16 }, (_, index) => {
      const name = ['ChatGPT', 'Claude', 'Claude Code', 'VS Code'][index] ?? `Example ${index}`;
      return { id: String(index), name, link: createElement('a', { href: `/assistants/${index}` }, name) };
    });
    const render = (size: number) => renderToStaticMarkup(createElement(GuideList, { guides: guides.slice(0, size) }));
    expect(render(8)).not.toContain('type="search"');
    expect(render(9)).toContain('type="search"');
    expect(render(16).match(/<a href/g)).toHaveLength(16);
    expect(matchingGuides(guides, '  CLAUDE ')).toEqual(guides.slice(1, 3));
    expect(matchingGuides(guides, 'chat gpt')).toEqual([guides[0]]);
    expect(matchingGuides(guides, 'VS-Code')).toEqual([guides[3]]);
    const successor = { id: 'antigravity', name: 'Google Antigravity', link: null };
    expect(matchingGuides([...guides, successor], 'Gemini CLI')).toEqual([successor]);
    expect(matchingGuides(guides, 'Gemini CLI')).toEqual([]);
    const chat = { ...successor, id: 'grok', name: 'Grok' };
    const work = { ...successor, id: 'notion', name: 'Notion Custom Agents' };
    const catalog = [chat, work, successor];
    expect(matchingGuides(catalog, '', 'Chat')).toEqual([chat]);
    expect(matchingGuides(catalog, '', 'Work apps')).toEqual([work]);
    expect(matchingGuides(catalog, '', 'Coding')).toEqual([successor]);
    expect(matchingGuides(guides, 'unknown')).toEqual([]);
    expect(matchingGuides(guides, '')).toEqual(guides);
  });
});

describe('the first private draft', () => {
  it.each([
    ['closed', '', 'https://app.builtiz.test/mcp'],
    ['open', 'https://mcp.builtiz.test/custom', 'https://mcp.builtiz.test/custom'],
  ] as const)('offers generic setup separately from verified guides when signup is %s', async (phase, configured, expected) => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', configured);
    const html = await directory(phase);
    const setup = html.split('id="other-assistants"')[1]!.split('id="first-draft-title"')[0]!;
    expect(setup).toContain(expected);
    expect(setup).toContain('remote MCP');
    expect(setup).toContain('the Builtiz MCP address');
    expect(setup).toContain(MCP_CHECK);
    expect(setup).toContain('Nothing is saved or posted.');
    expect(html).toContain('Use Builtiz to preview the post ‘Hello’.');
    expect(html.indexOf('id="other-assistants"')).toBeGreaterThan(html.indexOf('</ul>'));
    for (const assistant of ASSISTANTS.filter((a) => !a.lastTested)) {
      expect(html).not.toContain(`/assistants/${assistant.id}`);
    }
  });

  it.each(['open', 'closed'] as const)('separates free writing skills and previews from saving a draft with signup %s', async (phase) => {
    const html = await directory(phase);
    const answer = html.split('Can I try it without a Builtiz account?')[1]!.split(/<\/(?:dd|details)>/)[0]!;
    expect(answer).toContain('href="/tools/social-media-bio-generator#skills"');
    expect(answer).not.toContain('Connecting an assistant to Builtiz requires an account.');
    expect(answer).toContain('preview a post without signing in to Builtiz');
    expect(answer).toContain('Sign in to Builtiz to save drafts or schedule posts.');
  });

  it('omits generic setup when the configured address is incomplete', async () => {
    vi.stubEnv('NEXT_PUBLIC_MCP_URL', 'https://');
    expect(await directory('open')).not.toContain('id="other-assistants"');
  });

  it.each(['open', 'closed'] as const)('explains AI costs up front with signup %s', async (phase) => {
    const html = await directory(phase);
    const header = html.split('</header>')[0]!;
    expect(renderedText(header)).toContain('Use your own AI assistant to draft posts for each network.');
    expect(header).toContain('No extra AI fees from Builtiz.');
    expect(html).toContain('your usual AI plan limits apply');
    expect(html).toContain(`Free covers ${networksSentence(liveNetworkNames().filter((name) => name !== 'X'))}.`);
    expect(html).toContain('X requires a paid plan.');
    expect(html).toContain('href="/networks"');
  });

  it.each(['closed', 'first-person', undefined] as const)('keeps signup and app links out of the example when SIGNUPS is %s', async (phase) => {
    const html = await directory(phase);
    expect(html).toContain('You need a Builtiz account to save drafts.');
    expect(html).toContain('Choose your assistant');
    expect(html).toContain(CLOSED_WORDS);
    expect(html).toContain('Example only. Nothing is saved or posted.');
    expect(html).not.toContain('Choose Create account');
    expect(html).not.toContain('href="https://app.builtiz.test/approvals"');
    for (const assistant of shownAssistants(walked)) {
      const link = html.indexOf(`href="/assistants/${assistant.id}"`);
      expect(link).toBeGreaterThan(html.indexOf(CLOSED_WORDS));
    }
  });

  it('shows a complete example to copy and a way to find the saved draft', async () => {
    const html = await directory('open');
    expect(html).not.toContain(CLOSED_WORDS);
    expect(html).toContain('No social account needed.');
    expect(html).toContain('One draft, two versions');
    const demo = html.split('id="draft-topics"')[1]!.split('</section>')[0]!;
    const [visible, optional] = demo.split(/<details(?![^>]*\bopen\b)[^>]*>/);
    const release = sampleTopics(liveNetworkNames())[0]!;
    expect(visible).toContain('Your update');
    expect(visible).toContain(release.news);
    expect(visible).toContain(release.bluesky);
    expect(visible).toContain(release.discord);
    expect(visible).not.toMatch(/Save both|Don’t schedule|<button/);
    expect(optional).toContain('See what to ask your assistant');
    expect(optional).toContain('Write a Bluesky post and a Discord message');
    expect(optional).toContain('Save both in one Builtiz draft and show me each version.');
    expect(optional).toContain('Don’t schedule or post.');
    expect(optional).toContain('the message for your assistant');
    expect(html).toContain('href="https://app.builtiz.test/approvals"');
    expect(html).toContain('Choose “Drafts only” when you connect.');
    expect(html).toContain('read posts and drafts in Builtiz and edit drafts.');
    expect(html).toContain('your assistant can’t schedule or post');
    expect(html).toContain('If you allow scheduling, your assistant can post to the accounts you select.');
    expect(html).toContain('Choose Create account');
    expect(html).toContain('Builtiz can’t see what you agreed to in chat.');
    expect(html).toContain('Choose a sample topic');
    expect(html).toContain('id="draft-example"');
  });

  it('renders the complete interactive discovery guide and links to pricing without duplicating its plan table', async () => {
    const html = await directory('open');
    for (const id of ['example', 'draft-example', 'draft-topics', 'first-draft-title', 'setup', 'features', 'networks', 'prompts', 'journey', 'permissions', 'how', 'questions', 'finish']) {
      expect(html.match(new RegExp(`\\sid="${id}"`, 'g')), id).toHaveLength(1);
    }
    expect(html).toContain('href="/pricing"');
    expect(html).not.toMatch(/id="(?:pricing|plans)"|<table\b|\$29\b|\$49\b/);
  });

  it('keeps a usable setup when no client is currently verified', async () => {
    await directory('open');
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const { default: page } = await import('../app/(site)/site/assistants/page');
    const html = renderToStaticMarkup(createElement(page));
    expect(html).toContain('https://app.builtiz.test/mcp');
    expect(html).toContain('id="check"');
    expect(html).toContain('id="draft-example"');
    expect(html).not.toContain('data-assistant-mascot');
    expect(html).not.toContain('Choose your assistant');
    expect(html).not.toMatch(/href="\/assistants\/|ItemList|ChatGPT|Claude Code|Codex/);
  });

  it('gives both audiences the same facts, with a different voice', () => {
    const examples = sampleTopics(liveNetworkNames());
    expect(examples.map((sample) => sample.name)).toEqual(['A release', 'A fix', 'Launch day', 'A milestone']);
    const facts = [[/Telegram/, /Discord/], [/twice/i, /schedule posts/], [/Mastodon/, /free/i], [/Builtiz/, new RegExp(`${liveNetworkNames().length} networks`)]];
    for (const [index, sample] of examples.entries()) {
      expect(new Set([sample.news, sample.bluesky, sample.discord]).size).toBe(3);
      for (const words of [sample.news, sample.bluesky, sample.discord]) {
        expect(words).not.toMatch(/save .*draft|show me both|don’t schedule|write a .*post/i);
      }
      for (const fact of facts[index]!) {
        expect(sample.bluesky).toMatch(fact);
        expect(sample.discord).toMatch(fact);
      }
    }
    const limited = sampleTopics(['Bluesky', 'Discord']);
    expect(limited.map((sample) => sample.name)).toEqual(['A fix', 'A milestone']);
    expect(limited.at(-1)?.news).toContain('2 networks');
  });

  it('answers the account question consistently in search, social cards and structured data', () => {
    const description = 'Connect your AI assistant to Builtiz to draft and schedule social posts. You need a Builtiz account. No social account is needed to draft.';
    expect(pageMetadata('/assistants', walked)).toMatchObject({ description, openGraph: { description }, twitter: { description } });
    expect(assistantsStructuredData('https://builtiz.test', shownAssistants(walked))['@graph']).toContainEqual(expect.objectContaining({ '@type': 'CollectionPage', description }));
  });

  it('explains what a stats check saves alongside the X limits for both access levels', async () => {
    const html = await directory('open', walked);
    const permissions = html.split('id="permissions"')[1]!.split('</section>')[0]!;
    expect(permissions).toContain('<dt>Public stats</dt>');
    expect(permissions).toContain('When your assistant checks stats on Bluesky or Mastodon, Builtiz can save the public counts and time.');
    expect(permissions).toContain('If you include X, review and confirm all destinations in Builtiz.');
  });

  it('lets people verify access without saving a draft', async () => {
    const html = await directory('open');
    expect(MCP_CHECK).toBe('Which social accounts do I have connected to Builtiz?');
    expect(html).toContain(MCP_CHECK);
    expect(html.indexOf('id="draft-example"')).toBeLessThan(html.indexOf(MCP_CHECK));
    expect(html.indexOf(MCP_CHECK)).toBeLessThan(html.indexOf('id="draft-topics"'));
  });
});
